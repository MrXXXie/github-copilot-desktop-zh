// 通过 CDP 把中文词典 + 翻译层注入 GitHub Copilot 桌面版(WebView2)
//
// 用法:
//   node src/inject.mjs            注入一次(应用需已带 --remote-debugging-port 启动)
//   node src/inject.mjs --watch    常驻守护:页面重载/应用重启/词典变化时自动重装
//
// 环境变量:
//   CDP_PORT  调试端口,默认 9333
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = process.env.CDP_PORT || '9333';
const BASE = `http://127.0.0.1:${PORT}`;

const translatorSrc = fs.readFileSync(path.join(HERE, 'translator.js'), 'utf8');
const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'dict', 'zh_dict.json'), 'utf8'));
const extraPath = path.join(ROOT, 'dict', 'extra.zh.json');
const extra = fs.existsSync(extraPath) ? JSON.parse(fs.readFileSync(extraPath, 'utf8')) : {};
const dict = { ...base, ...extra };

// 动态文案规则(词典外的数字/数量句)
const rules = [
  ['^(\\d+) sessions?$', 'i', '$1 个会话'],
  ['^(\\d+) chats?$', 'i', '$1 个聊天'],
  ['^(\\d+) files?$', 'i', '$1 个文件'],
  ['^(\\d+) commits?$', 'i', '$1 次提交'],
  ['^(\\d+) days? ago$', 'i', '$1 天前'],
  ['^(\\d+) hours? ago$', 'i', '$1 小时前'],
  ['^(\\d+) minutes? ago$', 'i', '$1 分钟前'],
  ['^Search (\\d+) skills?\\.{2,3}$', 'i', '搜索 $1 个技能…'],
  ['^Up to date\\. Last checked on (.+)$', '', '已是最新。上次检查:$1'],
];

const BUILD = crypto.createHash('sha1').update(translatorSrc + '\n' + JSON.stringify(dict)).digest('hex').slice(0, 10);
const payload = `window.__ZH = ${JSON.stringify({ dict, rules })};\nwindow.__zhBuildTarget = ${JSON.stringify(BUILD)};\n` + translatorSrc;

async function targets() {
  const r = await fetch(`${BASE}/json/list`);
  return r.json();
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    let id = 0;
    const api = {
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const msgId = ++id;
          pending.set(msgId, { res, rej });
          ws.send(JSON.stringify({ id: msgId, method, params }));
        });
      },
      close: () => ws.close(),
      on: (fn) => ws.addEventListener('message', (ev) => {
        let m;
        try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : ''); } catch { return; }
        if (m.method) fn(m);
      }),
    };
    ws.addEventListener('open', () => resolve(api));
    ws.addEventListener('error', (e) => reject(new Error('ws error ' + (e.message || ''))));
    ws.addEventListener('message', (ev) => {
      let m;
      try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : ''); } catch { return; }
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      }
    });
  });
}

async function installOnPage(target) {
  const cdp = await connect(target.webSocketDebuggerUrl);
  cdp.on((m) => {
    if (m.method === 'Page.frameNavigated' && !m.params?.frame?.parentId) {
      setTimeout(() => cdp.send('Runtime.evaluate', { expression: payload, returnByValue: true }).catch(() => {}), 800);
    }
  });
  await cdp.send('Page.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: payload });

  // 页面里可能是旧版本注入层(没有卸载钩子),整页重载保证干净
  try {
    const probe = await cdp.send('Runtime.evaluate', {
      expression: 'JSON.stringify({i: !!window.__zhInstalled, b: window.__zhBuild || null})',
      returnByValue: true,
    });
    const info = JSON.parse(probe.result?.value || '{}');
    if (info.i && info.b !== BUILD) {
      console.log(`[inject] 重建页面(旧版本 ${info.b} -> ${BUILD})`);
      await cdp.send('Page.reload', { ignoreCache: false });
      await new Promise((r) => setTimeout(r, 2500));
    }
  } catch {}

  await cdp.send('Runtime.evaluate', { expression: 'window.__zhUninstall && window.__zhUninstall(); 1', returnByValue: true }).catch(() => {});
  const r = await cdp.send('Runtime.evaluate', { expression: payload, returnByValue: true });
  return { cdp, result: r.result?.value };
}

async function findPage() {
  try {
    const list = await targets();
    return list.find((t) => t.type === 'page' && /tauri/i.test(t.url)) || null;
  } catch {
    return null;
  }
}

if (!process.argv.includes('--watch')) {
  const target = await findPage();
  if (!target) {
    console.error(`未找到 GitHub Copilot 页面。请确认应用已启动,且调试端口为 ${PORT}(见 README 的“启动”部分)。`);
    process.exit(1);
  }
  const out = await installOnPage(target);
  await new Promise((r) => setTimeout(r, 1500));
  const stats = await out.cdp.send('Runtime.evaluate', {
    expression: 'JSON.stringify(window.__zhStats ? window.__zhStats() : null)',
    returnByValue: true,
  });
  console.log(`[inject] ${target.url} -> ${out.result}`);
  console.log('[inject] stats: ' + stats.result?.value);
  process.exit(0);
} else {
  const dictSize = Object.keys(dict).length;
  let connectedFor = null;
  let cdp = null;
  let lastLog = 0;

  const reconnect = async (target) => {
    if (cdp) { try { cdp.close(); } catch {} cdp = null; }
    const out = await installOnPage(target);
    cdp = out.cdp;
    connectedFor = target.id;
    console.log(`[watch] 已注入 ${target.url} -> ${out.result}`);
  };

  for (;;) {
    const target = await findPage();
    if (!target) {
      connectedFor = null;
      if (cdp) { try { cdp.close(); } catch {} cdp = null; }
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    try {
      if (!cdp || connectedFor !== target.id) {
        await reconnect(target);
      } else {
        const st = await cdp.send('Runtime.evaluate', {
          expression: 'JSON.stringify({i: !!window.__zhInstalled, b: window.__zhBuild || null, d: (window.__zhStats ? window.__zhStats().dict : 0)})',
          returnByValue: true,
        });
        let info = {};
        try { info = JSON.parse(st.result?.value || '{}'); } catch {}
        if (!info.i || info.d !== dictSize || info.b !== BUILD) {
          await reconnect(target);
        } else {
          // 每轮补扫:窗口藏在托盘时 rAF 会被停止、定时器被限流,只能主动兜底
          await cdp.send('Runtime.evaluate', {
            expression: 'window.__zhEnsureObserve && window.__zhEnsureObserve(); window.__zhRetranslate && window.__zhRetranslate(); 1',
            returnByValue: true,
          }).catch(() => {});
          if (Date.now() - lastLog > 60000) {
            lastLog = Date.now();
            console.log(`[watch] 运行中 dict=${info.d} ${new Date().toLocaleTimeString()}`);
          }
        }
      }
    } catch {
      connectedFor = null;
      if (cdp) { try { cdp.close(); } catch {} cdp = null; }
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
}
