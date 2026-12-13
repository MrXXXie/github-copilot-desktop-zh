// 找出页面上仍然残留的英文界面文案(已注入翻译层之后)
(() => {
  const ALLOW = /^(GitHub|Copilot|GitHub Copilot|MCP|MCP Apps|Azure|Azure DevOps|WSL|WebView2|Chrome|Edge|Microsoft 365|Microsoft Teams|Nemotron|git|Git|JSON|URL|JSONL|CLI|API|OAuth|PR|PRs|Ctrl|Shift|Alt|Cmd|Esc|Enter|Tab|SCORE|AI|ID|HTTP|HTTPS|Tauri|Windows|macOS|Linux|VS Code|Notion|Slack|Figma|Excel|Word|PowerPoint|PDF|CSV|HTML|CSS|JS|TS|TSX|JSX|XML|SQL|PHP|Ruby|Rust|Go|Java|C\+\+|C#|YAML|TOML|SCSS|Less|Swift|Kotlin|Docker|Kubernetes|npm|npx|pnpm|yarn|GitHub\.com|@[\w.-]+|#\d+)$/;
  const SKIP = /(^[\s\d.,:%+\-–—·•|/\\()[\]{}<>=*&^~`"']+$)/;
  const isVisible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };
  const out = { url: location.href, leftovers: [] };
  const seen = new Set();
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = tw.nextNode())) {
    const raw = (n.nodeValue || '').replace(/\s+/g, ' ').trim();
    if (!raw || raw.length > 160) continue;
    const p = n.parentElement;
    if (!p || !isVisible(p)) continue;
    if (/^(SCRIPT|STYLE|OPTION|CODE|PRE|KBD)$/.test(p.tagName)) continue;
    if (p.closest('pre, code, [contenteditable="true"], .monaco-editor')) continue;
    if (SKIP.test(raw)) continue;
    // 只看含拉丁字母、且不是纯中文的
    if (!/[A-Za-z]{2,}/.test(raw)) continue;
    if (ALLOW.test(raw)) continue;
    // 允许 "GitHub Copilot uses AI. Check for mistakes." 这种已译的不该出现; 但产品名组合允许
    if (/^[\w\s.@#'’-]+$/.test(raw) && ALLOW.test(raw)) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.leftovers.push({ t: raw, tag: p.tagName, testid: p.closest('[data-testid]')?.getAttribute('data-testid') || '' });
  }
  return JSON.stringify(out, null, 1);
})()
