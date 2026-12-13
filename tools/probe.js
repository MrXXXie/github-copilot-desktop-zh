// 采集当前屏幕:可见文本节点 + 可点击元素
(() => {
  const out = { url: location.href, title: document.title, clickables: [], texts: [] };
  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };
  const seenClick = new Set();
  for (const el of document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [role="link"]')) {
    if (!isVisible(el)) continue;
    const label = (el.getAttribute('aria-label') || el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
    const key = label + '|' + (el.getAttribute('data-testid') || '');
    if (!label || seenClick.has(key)) continue;
    seenClick.add(key);
    out.clickables.push({ label: label.slice(0, 60), testid: el.getAttribute('data-testid') || '' });
  }
  // 文本节点
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seenText = new Set();
  while (walker.nextNode()) {
    const n = walker.currentNode;
    const t = (n.nodeValue || '').trim().replace(/\s+/g, ' ');
    if (!t || t.length > 120) continue;
    const p = n.parentElement;
    if (!p || !isVisible(p)) continue;
    if (/^(SCRIPT|STYLE|OPTION)$/.test(p.tagName)) continue;
    if (seenText.has(t)) continue;
    seenText.add(t);
    out.texts.push(t);
  }
  return JSON.stringify(out, null, 1);
})()
