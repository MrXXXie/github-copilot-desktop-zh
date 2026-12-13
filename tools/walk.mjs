// 走一遍界面,逐屏采集文案 + 截图
import fs from 'node:fs';
import path from 'node:path';

const PORT = process.env.CDP_PORT || '9333';
const BASE = `http://127.0.0.1:${PORT}`;

const list = await (await fetch(`${BASE}/json/list`)).json();
const page = list.filter((t) => t.type === 'page').find((p) => /tauri/i.test(p.url)) || list.find((t) => t.type === 'page');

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
      close: () => ws.close(),
    }));
    ws.addEventListener('error', (e) => reject(new Error('ws error ' + (e.message || ''))));
    ws.addEventListener('message', (ev) => {
      let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : ''); } catch { return; }
      if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); }
    });
  });
}

const cdp = await connect(page.webSocketDebuggerUrl);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function evaluate(expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result?.value;
}

const probeFile = process.env.PROBE || 'tools/probe.js';
const probeSrc = fs.readFileSync(path.resolve(probeFile), 'utf8');

async function shoot(outPng) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(path.dirname(path.resolve(outPng)), { recursive: true });
  fs.writeFileSync(outPng, Buffer.from(r.data, 'base64'));
}

async function press(key, code, vk) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}

const VK = { ',': 188, '.': 190, '/': 191, 'Escape': 27, 'Enter': 13, 'Tab': 9, ' ': 32, 'Backspace': 8 };
async function hotkey(spec) {
  const parts = spec.split('+').map((s) => s.trim());
  const key = parts.pop();
  let modifiers = 0;
  for (const m of parts) {
    if (/^ctrl$/i.test(m)) modifiers |= 2;
    else if (/^shift$/i.test(m)) modifiers |= 8;
    else if (/^alt$/i.test(m)) modifiers |= 1;
    else if (/^meta|cmd$/i.test(m)) modifiers |= 4;
  }
  const vk = VK[key] || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}

async function clickLabel(label, scope) {
  const expr = `(() => {
    const want = ${JSON.stringify(label)};
    const root = ${scope ? `document.querySelector(${JSON.stringify(scope)})` : 'document'};
    if (!root) return 'NO_SCOPE';
    const isVisible = (el) => { const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none'; };
    const cands = [...root.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [role="link"]')];
    const exact = cands.filter(isVisible).filter(el => ((el.getAttribute('aria-label') || el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ')) === want);
    const partial = cands.filter(isVisible).filter(el => ((el.getAttribute('aria-label') || el.innerText || el.textContent || '').trim()).includes(want));
    const el = exact[0] || partial[0];
    if (!el) return 'NOT_FOUND';
    el.scrollIntoView({ block: 'center' });
    el.click();
    return 'CLICKED:' + ((el.getAttribute('aria-label') || el.innerText || el.textContent || '').trim().slice(0, 40));
  })()`;
  return evaluate(expr);
}

const steps = JSON.parse(fs.readFileSync(process.argv[2] || '_check/steps.json', 'utf8').replace(/^\uFEFF/, ''));
const outDir = process.env.OUT_DIR || 'preview/screens';
const dataDir = '_check/screens';
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

for (let i = 0; i < steps.length; i++) {
  const step = steps[i];
  const tag = `${String(i + 1).padStart(2, '0')}-${step.name}`;
  if (step.click) {
    const res = await clickLabel(step.click, step.scope);
    console.log(`[${tag}] click "${step.click}" -> ${res}`);
    if (String(res).startsWith('NOT_FOUND') && step.optional) { continue; }
  }
  if (step.press) {
    for (const k of step.press) await press(k, k, k === 'Escape' ? 27 : k === 'Backspace' ? 8 : 0);
  }
  if (step.hotkey) await hotkey(step.hotkey);
  if (step.eval) {
    const r = await evaluate(step.eval);
    console.log(`[${tag}] eval -> ${JSON.stringify(r).slice(0, 80)}`);
  }
  if (step.wait !== 0) await sleep(step.wait || 900);
  const raw = await evaluate(probeSrc);
  fs.writeFileSync(path.join(dataDir, tag + '.json'), raw);
  if (step.shot !== false) await shoot(path.join(outDir, tag + '.png'));
  const parsed = JSON.parse(raw);
  const n = parsed.leftovers ? parsed.leftovers.length : (parsed.texts ? parsed.texts.length : 0);
  console.log(`[${tag}] url=${parsed.url} items=${n}`);
}

cdp.close();
