// 极简 CDP 客户端:连接 GitHub Copilot 桌面版 (WebView2) 的调试端口
// 用法:
//   node cdp.mjs targets
//   node cdp.mjs eval "<expression>"      -> 打印 JSON 结果
//   node cdp.mjs shot <out.png>
//   node cdp.mjs scripts <outDir>          -> 导出页面加载的所有脚本/样式
import fs from 'node:fs';
import path from 'node:path';

const PORT = process.env.CDP_PORT || '9333';
const BASE = `http://127.0.0.1:${PORT}`;

async function targets() {
  const r = await fetch(`${BASE}/json/list`);
  return r.json();
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    let id = 0;
    ws.addEventListener('open', () => resolve({
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const msgId = ++id;
          pending.set(msgId, { res, rej });
          ws.send(JSON.stringify({ id: msgId, method, params }));
        });
      },
      close() { ws.close(); },
      ws,
    }));
    ws.addEventListener('error', (e) => reject(new Error('ws error: ' + (e.message || 'unknown'))));
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ''); } catch { return; }
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
  });
}

async function pickPage() {
  const list = await targets();
  const pages = list.filter((t) => t.type === 'page');
  if (!pages.length) throw new Error('no page targets; list=' + JSON.stringify(list));
  // 主界面通常是 tauri:// 或 http://tauri.localhost 且 url 最短
  const main = pages.find((p) => /tauri|githubapp|index\.html/i.test(p.url)) || pages[0];
  return main;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === 'targets') {
    console.log(JSON.stringify(await targets(), null, 2));
    return;
  }
  const page = await pickPage();
  const c = await connect(page.webSocketDebuggerUrl);

  if (cmd === 'eval') {
    const expr = rest.join(' ');
    const r = await c.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      console.error('EXCEPTION: ' + JSON.stringify(r.exceptionDetails, null, 2));
      process.exitCode = 2;
    } else {
      console.log(typeof r.result?.value === 'string' ? r.result.value : JSON.stringify(r.result?.value ?? r.result, null, 2));
    }
  } else if (cmd === 'evalfile') {
    const expr = fs.readFileSync(rest[0], 'utf8');
    const r = await c.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      console.error('EXCEPTION: ' + JSON.stringify(r.exceptionDetails, null, 2));
      process.exitCode = 2;
    } else {
      const v = r.result?.value;
      console.log(typeof v === 'string' ? v : JSON.stringify(v ?? r.result, null, 2));
    }
  } else if (cmd === 'shot') {
    const out = rest[0] || 'shot.png';
    const r = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
    console.log('saved ' + out + ' (' + fs.statSync(out).size + ' bytes)');
  } else if (cmd === 'scripts') {
    const outDir = rest[0] || '_check/bundles';
    fs.mkdirSync(outDir, { recursive: true });
    const r = await c.send('Runtime.evaluate', {
      expression: `JSON.stringify({
        scripts: Array.from(document.scripts).map(s => s.src).filter(Boolean),
        links: Array.from(document.querySelectorAll('link[rel=stylesheet]')).map(l => l.href).filter(Boolean),
        location: location.href, title: document.title
      })`,
      returnByValue: true,
    });
    const info = JSON.parse(r.result.value);
    console.log('location: ' + info.location + '  title: ' + info.title);
    let n = 0;
    for (const url of [...info.scripts, ...info.links]) {
      const kind = /\.css($|\?)/.test(url) ? 'css' : 'js';
      n++;
      const base = (url.split('?')[0].split('/').pop() || `asset-${n}`).replace(/[^\w.\-]/g, '_');
      const dst = path.join(outDir, `${String(n).padStart(2, '0')}-${base}`);
      const rr = await c.send('Runtime.evaluate', {
        expression: `fetch(${JSON.stringify(url)}).then(r => r.text())`,
        awaitPromise: true,
        returnByValue: true,
      });
      const text = rr.result?.value ?? '';
      fs.writeFileSync(dst, text);
      console.log(`${kind} ${text.length.toString().padStart(8)} bytes  ${dst}`);
    }
  } else if (cmd === 'html') {
    const r = await c.send('Runtime.evaluate', { expression: 'document.documentElement.outerHTML', returnByValue: true });
    const out = rest[0] || 'page.html';
    fs.writeFileSync(out, r.result.value || '');
    console.log('saved ' + out + ' (' + (r.result.value || '').length + ' chars)');
  } else {
    throw new Error('unknown cmd: ' + cmd);
  }
  c.close();
}

main().catch((e) => { console.error('FAIL: ' + e.message); process.exit(1); });
