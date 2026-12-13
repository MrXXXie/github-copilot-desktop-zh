// 在页面里生效的翻译层(MutationObserver 方式)。
// 注入前需要先设置 window.__ZH = { dict: {英文:中文}, rules: [[正则源, flags, 替换]], attrs: {...} }
(() => {
  const ZH = window.__ZH;
  if (!ZH || !ZH.dict) return 'no-dict';
  if (window.__zhInstalled) { try { window.__zhRetranslate && window.__zhRetranslate(); } catch {} return 'already'; }
  window.__zhInstalled = true;
  window.__zhBuild = window.__zhBuildTarget || 'dev';
  const dict = ZH.dict;
  const MONTHS = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };
  const MONTH_RE = /(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})(?:,?\s*at\s*(\d{1,2}:\d{2})\s*(AM|PM)?)?/g;

  // 译文后处理:英文日期、数量单位等
  function decorate(text) {
    if (!text) return text;
    let out = text.replace(MONTH_RE, (m, mon, day, year, time, ampm) => {
      let s = `${year}年${MONTHS[mon]}月${day}日`;
      if (time) {
        let [h, min] = time.split(':');
        let hour = Number(h);
        if (ampm) hour = (hour % 12) + (ampm === 'PM' ? 12 : 0);
        s += ` ${String(hour).padStart(2, '0')}:${min}`;
      }
      return s;
    });
    out = out.replace(/\bNot installed · ([\d.,]+ (?:KB|MB|GB))\b/g, '未安装 · $1');
    out = out.replace(/\bMCP Servers · /g, 'MCP 服务器 · ');
    return out;
  }
  const values = new Set(Object.keys(dict).map((k) => dict[k]));
  const rules = (ZH.rules || []).map(([src, flags, repl]) => [new RegExp(src, flags), repl]);
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'label', 'value'];

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'CODE', 'PRE', 'KBD', 'SAMP', 'SVG', 'PATH']);
  const SKIP_SELECTOR = [
    '[contenteditable="true"]',
    '.monaco-editor',
    '.cm-editor',
    '[data-zh-skip]',
    '[data-testid*="diff"]',
    '[class*="monaco"]',
    '[class*="diff-view"]',
  ].join(',');

  function skipElement(el) {
    if (!el || el.nodeType !== 1) return true;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.closest(SKIP_SELECTOR)) return true;
    return false;
  }

  function translateString(raw) {
    if (!raw) return null;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
    const core = m[2];
    if (!core) return null;
    if (values.has(core)) return null;          // 已经是译文
    // 省略号可能有 … / ... 两种写法,两种都试
    const variants = [core];
    if (core.includes('…')) variants.push(core.replace(/…/g, '...'));
    if (core.includes('...')) variants.push(core.replace(/\.\.\./g, '…'));
    let hit = null;
    for (const v of variants) { if (dict[v]) { hit = dict[v]; break; } }
    if (hit) return m[1] + decorate(hit) + m[3];

    // 右键菜单等:"Paste Ctrl V" / "Paste as text Ctrl Shift V"
    // 拆成"文案 + 快捷键",只翻译文案部分,快捷键原样保留
    const kb = /^(.*?)\s{1,}((?:Ctrl|Control|Shift|Alt|Cmd|Command|Option|⌘|⇧|⏎|←|→|↑|↓)(?:\s*\+\s*[\w\.,\[\]\\'/\-⌘⇧⏎←→↑↓]+)*)\s*$/.exec(core);
    if (kb) {
      const label = kb[1].trim();
      const shortcut = kb[2];
      let zh = null;
      const lv = [label];
      if (label.includes('…')) lv.push(label.replace(/…/g, '...'));
      if (label.includes('...')) lv.push(label.replace(/\.\.\./g, '…'));
      for (const v of lv) { if (dict[v]) { zh = dict[v]; break; } }
      if (!zh) {
        for (const [re, repl] of rules) {
          re.lastIndex = 0;
          if (re.test(label)) { const o = label.replace(re, repl); if (o !== label) { zh = o; break; } }
        }
      }
      if (zh) return m[1] + decorate(zh) + ' ' + shortcut + m[3];
    }

    for (const [re, repl] of rules) {
      if (re.test(core)) {
        const out = core.replace(re, repl);
        if (out !== core) return m[1] + decorate(out) + m[3];
      }
      re.lastIndex = 0;
    }
    return null;
  }

  const stats = { text: 0, attr: 0 };
  const translatedNodes = new WeakSet();

  function doText(node) {
    if (!node.isConnected) return;
    const parent = node.parentElement;
    if (!parent || skipElement(parent)) return;
    const next = translateString(node.nodeValue);
    if (next !== null) {
      node.nodeValue = next;
      translatedNodes.add(node);
      stats.text++;
    }
  }

  function doElement(el) {
    if (!el.isConnected) return;
    // 输入框本身不翻译文本节点,但它的 placeholder/aria-label 需要翻译
    const isField = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
    if (!isField && skipElement(el)) return;
    if (isField && el.closest(SKIP_SELECTOR)) return;
    for (const name of ATTRS) {
      const v = el.getAttribute && el.getAttribute(name);
      if (!v) continue;
      const next = translateString(v);
      if (next !== null) {
        el.setAttribute(name, next);
        stats.attr++;
      }
    }
  }

  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1) return;
    if (root.tagName === 'INPUT' || root.tagName === 'TEXTAREA') { doElement(root); return; }
    if (!skipElement(root)) doElement(root);
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = tw.nextNode())) doText(n);
    for (const el of root.querySelectorAll('[placeholder],[aria-label],[title],[alt]')) doElement(el);
  }

  window.__zhRetranslate = () => walk(document.body);
  window.__zhStats = () => ({ ...stats, dict: Object.keys(dict).length });
  window.__zhHeartbeat = 0;

  const mo = new MutationObserver((records) => {
    window.__zhHeartbeat = Date.now();
    // 隐藏窗口(托盘)下 rAF 会被停止、定时器会被限流,所以同步翻译。
    // 译文不会命中词典,因此不会造成无限循环。
    const seen = new Set();
    for (const r of records) {
      const targets = r.type === 'childList' ? [...r.addedNodes] : [r.target];
      for (const n of targets) {
        if (seen.has(n)) continue;
        seen.add(n);
        try { walk(n); } catch (e) { /* 单个节点失败不影响整体 */ }
      }
    }
  });

  function startObserving() {
    const root = document.documentElement || document.body;
    if (!root) return false;
    mo.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS,
    });
    return true;
  }
  window.__zhEnsureObserve = () => startObserving();

  walk(document.body);
  if (!startObserving()) {
    // 文档还没就绪(在 document-start 注入时可能 documentElement 为 null)
    window.__zhInstalled = false;
    const retry = () => {
      if (window.__zhInstalled) return;
      if (startObserving()) {
        window.__zhInstalled = true;
        walk(document.body);
      } else {
        setTimeout(retry, 50);
      }
    };
    document.addEventListener('readystatechange', retry);
    setTimeout(retry, 50);
  }

  // 允许热替换词典:先卸载旧实例再重新注入
  window.__zhUninstall = () => {
    try { mo.disconnect(); } catch {}
    delete window.__zhInstalled;
    delete window.__zhRetranslate;
    delete window.__zhStats;
    // 保留 __ZH,新实例会覆盖
  };

  // 语言环境:让日期/数字/相对时间按中文格式化
  try {
    const lang = 'zh-CN';
    Object.defineProperty(navigator, 'language', { get: () => lang, configurable: true });
    Object.defineProperty(navigator, 'languages', { get: () => [lang, 'zh'], configurable: true });
    const patch = (name, fallback) => {
      const Orig = Intl[name];
      if (!Orig) return;
      const Wrapped = function (locales, options) {
        const use = locales === undefined ? lang : locales;
        return new Orig(use, options);
      };
      Wrapped.prototype = Orig.prototype;
      Wrapped.supportedLocalesOf = Orig.supportedLocalesOf.bind(Orig);
      Intl[name] = Wrapped;
    };
    ['DateTimeFormat', 'NumberFormat', 'RelativeTimeFormat', 'ListFormat', 'DisplayNames', 'PluralRules'].forEach((n) => patch(n));
    const origToLocale = Date.prototype.toLocaleString;
    Date.prototype.toLocaleString = function (locales, options) {
      return origToLocale.call(this, locales === undefined ? lang : locales, options);
    };
    const origDate = Date.prototype.toLocaleDateString;
    Date.prototype.toLocaleDateString = function (locales, options) {
      return origDate.call(this, locales === undefined ? lang : locales, options);
    };
    const origTime = Date.prototype.toLocaleTimeString;
    Date.prototype.toLocaleTimeString = function (locales, options) {
      return origTime.call(this, locales === undefined ? lang : locales, options);
    };
  } catch (e) {
    console.warn('[zh] locale patch failed', e);
  }

  return 'installed:' + Object.keys(dict).length;
})()
