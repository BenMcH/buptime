(function () {
  'use strict';

  const app = document.getElementById('app');
  const modalRoot = document.getElementById('modal-root');
  const toastRoot = document.getElementById('toast-root');
  const state = {
    auth: null,
    pollTimer: null,
    poll: null,
    pollKey: null,
    pollInterval: 0,
    detailRange: '24h',
    publicTimer: null,
    pendingDeletes: {
      monitors: new Set(),
      channels: new Set(),
      pages: new Set(),
    },
    route: '',
    navPuddle: null,
    modal: null,
    modalSeq: 0,
    routeSeq: 0,
    scrollLockY: null,
    routeScroll: null,
  };

  // ---------- escaping & formatting ----------
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  function attr(value) { return esc(value); }
  function withoutPending(items, pendingSet) {
    if (!Array.isArray(items)) return [];
    if (!pendingSet || pendingSet.size === 0) return items;
    return items.filter((item) => item && !pendingSet.has(Number(item.id)));
  }
  function num(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : (fallback || 0);
  }
  function fmtMs(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return '—';
    if (n < 1000) return (n < 10 ? n.toFixed(1) : Math.round(n)) + ' ms';
    return (n / 1000).toFixed(2) + ' s';
  }
  function fmtPct(v, samples) {
    if (samples === 0) return '—';
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    if (n === 100 || n === 0) return n.toFixed(0) + '%';
    return n.toFixed(2) + '%';
  }
  function fmtNullablePct(v) {
    if (v == null) return '—';
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    if (n === 100 || n === 0) return n.toFixed(0) + '%';
    return n.toFixed(2) + '%';
  }
  function fmtTime(ts) {
    if (!ts) return '—';
    try { return new Date(ts * 1000).toLocaleString(); } catch (_) { return String(ts); }
  }
  function fmtRelative(ts) {
    if (!ts) return 'never';
    const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    if (diff < 5) return 'just now';
    if (diff < 60) return diff + 's ago';
    if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
    return Math.floor(diff / 86400) + 'd ago';
  }
  function statusPill(status) {
    if (status === 'paused' || status === 'stale' || status === 'maintenance') return '<span class="pill badge">' + status.toUpperCase() + '</span>';
    const s = status === 'up' || status === 'down' ? status : 'pending';
    const label = s === 'up' ? 'UP' : s === 'down' ? 'DOWN' : 'PENDING';
    return '<span class="pill ' + s + '">' + label + '</span>';
  }
  function kindLabel(kind) {
    if (kind === 'http' || kind === 'https') return 'HTTP' + (kind === 'https' ? 'S' : '');
    if (kind === 'ping') return 'PING';
    if (kind === 'dns') return 'DNS';
    if (kind === 'group') return 'GROUP';
    if (kind === 'push') return 'PUSH';
    return String(kind || '').toUpperCase();
  }
  function memberIds(m) {
    if (!m || !Array.isArray(m.member_ids)) return [];
    return m.member_ids.map(Number).filter((id) => Number.isFinite(id) && id > 0);
  }
  function monitorTarget(m) {
    if (!m) return '';
    if (m.kind === 'tcp') return (m.target || '') + ':' + (m.port || '');
    if (m.kind === 'ping') return 'PING ' + (m.target || '');
    if (m.kind === 'dns') {
      const type = (m.dns_type || 'A').toUpperCase();
      const server = m.dns_server ? ' @ ' + m.dns_server : '';
      return 'DNS ' + type + ' ' + (m.target || '') + server;
    }
    if (m.kind === 'group') {
      const ids = memberIds(m);
      return 'Group · ' + ids.length + ' monitor' + (ids.length === 1 ? '' : 's');
    }
    if (m.kind === 'push') {
      const grace = Number(m.push_grace_sec) > 0 ? ' + ' + m.push_grace_sec + 's grace' : '';
      return 'Push · every ' + (m.interval_sec || 60) + 's' + grace;
    }
    return m.target || '';
  }

  // ---------- api ----------
  async function api(path, options) {
    const opts = Object.assign({ credentials: 'same-origin', headers: {} }, options || {});
    if (opts.body && typeof opts.body !== 'string') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(path, opts);
    if (res.status === 204) return null;
    let data = null;
    const text = await res.text();
    if (text) { try { data = JSON.parse(text); } catch (_) { data = null; } }
    if (!res.ok) {
      const err = new Error((data && data.error) || ('request failed (' + res.status + ')'));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function toast(message, isError) {
    const el = document.createElement('div');
    el.className = 'toast' + (isError ? ' err' : '');
    el.textContent = message;
    toastRoot.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(6px)'; }, 3200);
    setTimeout(() => { el.remove(); }, 3600);
  }

  // ---------- in-place DOM updates (no flash, no lost focus) ----------
  function nodeKey(node) {
    if (!node || node.nodeType !== 1) return null;
    if (node.id) return '#' + node.id;
    const key = node.getAttribute('data-key');
    return key ? 'k:' + key : null;
  }
  function sameNodeShape(a, b) {
    if (!a || !b || a.nodeType !== b.nodeType) return false;
    if (a.nodeType === 1) return a.tagName === b.tagName;
    return true;
  }
  function syncAttributes(fromEl, toEl) {
    const focused = document.activeElement === fromEl;
    const tag = fromEl.tagName;
    const control = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    const protect = focused && control;
    for (const attrNode of Array.from(toEl.attributes)) {
      if (protect && (attrNode.name === 'value' || attrNode.name === 'checked')) continue;
      if (fromEl.getAttribute(attrNode.name) !== attrNode.value) {
        try { fromEl.setAttribute(attrNode.name, attrNode.value); } catch (_) {}
      }
    }
    for (const attrNode of Array.from(fromEl.attributes)) {
      if (toEl.hasAttribute(attrNode.name)) continue;
      if (protect && (attrNode.name === 'value' || attrNode.name === 'checked')) continue;
      fromEl.removeAttribute(attrNode.name);
    }
    if (!control || focused) return;
    if (tag === 'INPUT') {
      const type = (toEl.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') {
        const next = toEl.hasAttribute('checked');
        if (fromEl.checked !== next) fromEl.checked = next;
      } else if (type !== 'file') {
        const next = toEl.getAttribute('value');
        const val = next == null ? '' : next;
        if (fromEl.value !== val) fromEl.value = val;
      }
    } else if (tag === 'TEXTAREA') {
      if (fromEl.value !== toEl.value) fromEl.value = toEl.value;
    }
  }
  function morphElement(fromEl, toEl) {
    syncAttributes(fromEl, toEl);
    morphChildren(fromEl, toEl);
    if (fromEl.tagName === 'SELECT' && document.activeElement !== fromEl) {
      if (fromEl.selectedIndex !== toEl.selectedIndex) fromEl.selectedIndex = toEl.selectedIndex;
    } else if (fromEl.tagName === 'TEXTAREA' && document.activeElement !== fromEl) {
      if (fromEl.value !== toEl.value) fromEl.value = toEl.value;
    }
  }
  function morphChildren(fromParent, toParent) {
    const oldNodes = Array.prototype.slice.call(fromParent.childNodes);
    const newNodes = Array.prototype.slice.call(toParent.childNodes);
    const keyedOld = new Map();
    for (const node of oldNodes) {
      const key = nodeKey(node);
      if (key && !keyedOld.has(key)) keyedOld.set(key, node);
    }
    const used = new Set();
    for (let i = 0; i < newNodes.length; i++) {
      const next = newNodes[i];
      const key = nodeKey(next);
      let old = null;
      if (key && keyedOld.has(key)) {
        const keyed = keyedOld.get(key);
        if (!used.has(keyed) && sameNodeShape(keyed, next)) old = keyed;
      }
      if (!old && !key) {
        for (let j = 0; j < oldNodes.length; j++) {
          const candidate = oldNodes[j];
          if (used.has(candidate) || nodeKey(candidate)) continue;
          if (sameNodeShape(candidate, next)) { old = candidate; break; }
        }
      }
      if (old) {
        used.add(old);
        const current = fromParent.childNodes[i] || null;
        if (current !== old) fromParent.insertBefore(old, current);
        if (old.nodeType === 1) morphElement(old, next);
        else if ((old.nodeType === 3 || old.nodeType === 8) && old.nodeValue !== next.nodeValue) {
          old.nodeValue = next.nodeValue;
        }
      } else {
        const clone = next.cloneNode(true);
        const current = fromParent.childNodes[i] || null;
        fromParent.insertBefore(clone, current);
      }
    }
    for (const node of oldNodes) {
      if (!used.has(node) && node.parentNode === fromParent) fromParent.removeChild(node);
    }
  }
  function morphHtml(container, html) {
    if (!container) return;
    const template = document.createElement('template');
    template.innerHTML = html;
    morphChildren(container, template.content);
  }
  function bind(el, type, handler) {
    if (!el) return;
    const store = el.__buptimeBind || (el.__buptimeBind = Object.create(null));
    if (!store['bound:' + type]) {
      store['bound:' + type] = true;
      el.addEventListener(type, (event) => {
        const fn = el.__buptimeBind && el.__buptimeBind[type];
        if (typeof fn === 'function') fn.call(el, event);
      });
    }
    store[type] = handler;
  }
  function isEditableElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }
  function hasPendingEdits(root) {
    if (!root || root.querySelector('#dash-root')) return false;
    const active = document.activeElement;
    if (active && root.contains(active) && isEditableElement(active)) return true;
    const controls = root.querySelectorAll('input, textarea, select');
    for (let i = 0; i < controls.length; i++) {
      const el = controls[i];
      if (el.type === 'hidden') continue;
      if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
        if (el.checked !== el.defaultChecked) return true;
      } else if (el.tagName === 'SELECT') {
        for (let j = 0; j < el.options.length; j++) {
          if (el.options[j].selected !== el.options[j].defaultSelected) return true;
        }
      } else if (el.value !== el.defaultValue) {
        return true;
      }
    }
    return false;
  }

  // ---------- mobile keyboard / visual viewport ----------
  const viewportState = { raf: 0, activeInput: null };
  function syncViewport() {
    const vv = window.visualViewport;
    const height = vv ? vv.height : window.innerHeight;
    const top = vv ? vv.offsetTop : 0;
    const layoutHeight = window.innerHeight || document.documentElement.clientHeight || height;
    const keyboardInset = Math.max(0, layoutHeight - (height + top));
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--vv-height', Math.round(height) + 'px');
    rootStyle.setProperty('--vv-top', Math.round(top) + 'px');
    rootStyle.setProperty('--kb-inset', Math.round(keyboardInset) + 'px');
    if (keyboardInset > 80) document.documentElement.classList.add('keyboard-open');
    else document.documentElement.classList.remove('keyboard-open');
  }
  function scheduleViewportSync() {
    if (viewportState.raf) return;
    viewportState.raf = requestAnimationFrame(() => {
      viewportState.raf = 0;
      syncViewport();
    });
  }
  function revealField(el) {
    if (!el || !document.contains(el) || document.activeElement !== el) return;
    try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); }
    catch (_) { try { el.scrollIntoView(); } catch (__) {} }
  }
  function scheduleReveal(el) {
    if (!el) return;
    viewportState.activeInput = el;
    const run = () => {
      if (viewportState.activeInput !== el) return;
      syncViewport();
      requestAnimationFrame(() => revealField(el));
    };
    setTimeout(run, 60);
    setTimeout(run, 320);
    setTimeout(run, 640);
  }

  // ---------- modal ----------
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function lockBodyScroll() {
    if (state.scrollLockY !== null) return;
    const y = window.scrollY || window.pageYOffset || 0;
    state.scrollLockY = y;
    document.body.style.top = '-' + y + 'px';
    document.documentElement.classList.add('modal-open');
    document.body.classList.add('modal-open');
  }
  function unlockBodyScroll() {
    if (state.scrollLockY === null) return;
    const y = state.scrollLockY;
    state.scrollLockY = null;
    document.documentElement.classList.remove('modal-open');
    document.body.classList.remove('modal-open');
    document.body.style.top = '';
    window.scrollTo(0, y);
  }
  function fallbackForPath(path) {
    const clean = canonicalPath(path);
    if (/^\/monitors\/[^/]+\/edit$/.test(clean)) return clean.replace(/\/edit$/, '');
    if (clean === '/monitors/new') return '/monitors';
    if (clean.indexOf('/notifications/') === 0) return '/notifications';
    if (clean.indexOf('/status-pages/') === 0) return '/status-pages';
    return '/monitors';
  }
  function modalStillOpen(modalId) {
    return !!(modalId && state.modal && state.modal.id === modalId);
  }
  function beginModalSave(button) {
    if (!button) return;
    if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Saving…';
  }
  function endModalSave(button) {
    if (!button) return;
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (button.dataset.idleLabel) {
      button.textContent = button.dataset.idleLabel;
      delete button.dataset.idleLabel;
    }
  }
  function clearModalDom(opts) {
    if (!state.modal) { modalRoot.innerHTML = ''; return; }
    const modal = state.modal;
    state.modal = null;
    document.removeEventListener('keydown', modal.keyHandler, true);
    unlockBodyScroll();
    modalRoot.innerHTML = '';
    syncViewport();
    if (opts && opts.restoreFocus && modal.previousFocus && document.contains(modal.previousFocus)) {
      try { modal.previousFocus.focus({ preventScroll: true }); } catch (_) {}
    }
  }
  function dismissModal() {
    if (!state.modal) return;
    const hs = history.state;
    const fallback = (hs && hs.buptimeModal && hs.fallback) || state.modal.fallback || fallbackForPath(location.pathname);
    const shouldBack = !!(hs && hs.buptimeModal && history.length > 1);
    clearModalDom({ restoreFocus: true });
    if (shouldBack) {
      history.back();
    } else {
      history.replaceState({ buptime: true, scrollY: 0 }, '', fallback);
      state.routeScroll = 0;
      handleRoute();
    }
  }
  function openModal(title, bodyHtml, options) {
    const opts = options || {};
    if (state.modal) clearModalDom({ restoreFocus: false });
    const previousFocus = document.activeElement;
    modalRoot.innerHTML =
      '<div class="modal-overlay" id="modal-overlay">' +
        '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1">' +
          '<div class="modal-head"><h2 id="modal-title">' + esc(title) + '</h2>' +
          '<button type="button" class="modal-close" aria-label="Close">×</button></div>' +
          '<div id="modal-body">' + bodyHtml + '</div>' +
        '</div>' +
      '</div>';
    const overlay = document.getElementById('modal-overlay');
    const dialog = overlay.querySelector('.modal');
    let downOnOverlay = false;
    overlay.querySelector('.modal-close').addEventListener('click', dismissModal);
    overlay.addEventListener('pointerdown', (e) => { downOnOverlay = e.target === overlay; });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay && downOnOverlay) dismissModal();
      downOnOverlay = false;
    });
    const keyHandler = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); dismissModal(); return; }
      if (e.key !== 'Tab') return;
      const focusables = Array.prototype.slice.call(dialog.querySelectorAll(FOCUSABLE))
        .filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) { e.preventDefault(); dialog.focus(); return; }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog || !dialog.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', keyHandler, true);
    state.modal = {
      id: ++state.modalSeq,
      previousFocus: previousFocus,
      keyHandler: keyHandler,
      fallback: opts.fallback || fallbackForPath(location.pathname)
    };
    lockBodyScroll();
    syncViewport();
    try { dialog.focus({ preventScroll: true }); } catch (_) { dialog.focus(); }
    return document.getElementById('modal-body');
  }

  // ---------- routing ----------
  function canonicalPath(path) {
    let p = path || '/';
    if (p.length > 1) p = p.replace(/\/+$/, '');
    return p || '/';
  }
  function parseRoute() {
    const path = canonicalPath(location.pathname);
    const parts = path.split('/').filter(Boolean).map((part) => {
      try { return decodeURIComponent(part); } catch (_) { return part; }
    });
    return { path: path, parts: parts, query: new URLSearchParams(location.search || '') };
  }
  function normalizeRange(value) {
    return value === '7d' || value === '14d' ? value : '24h';
  }
  function isAppPath(path) {
    return path === '/' || path === '/incidents' || path === '/monitors' || path.startsWith('/monitors/') ||
      path === '/notifications' || path.startsWith('/notifications/') ||
      path === '/status-pages' || path.startsWith('/status-pages/') ||
      path === '/settings' || path.startsWith('/settings/');
  }
  function rememberScroll() {
    const hs = history.state || {};
    if (hs.buptimeModal) return;
    try {
      history.replaceState(
        Object.assign({}, hs, { buptime: true, scrollY: window.scrollY || window.pageYOffset || 0 }),
        '',
        location.pathname + location.search + location.hash
      );
    } catch (_) {}
  }
  function applyRouteScroll() {
    if (typeof state.routeScroll !== 'number') return;
    const y = state.routeScroll;
    state.routeScroll = null;
    window.scrollTo(0, y);
  }
  function navigate(url, options) {
    const opts = options || {};
    const target = new URL(url, location.origin);
    if (target.origin !== location.origin) { location.href = url; return; }
    const next = target.pathname + target.search + target.hash;
    const cur = location.pathname + location.search + location.hash;
    if (next === cur) { handleRoute(); return; }
    if (opts.replace) {
      history.replaceState(Object.assign({ buptime: true, scrollY: window.scrollY || 0 }, opts.state || {}), '', next);
      state.routeScroll = null;
    } else {
      rememberScroll();
      history.pushState(Object.assign({ buptime: true, scrollY: 0 }, opts.state || {}), '', next);
      state.routeScroll = 0;
    }
    handleRoute();
  }
  function migrateLegacyHash() {
    const h = location.hash;
    if (!h || h.indexOf('#/') !== 0) return false;
    const legacy = new URL(h.slice(1), location.origin);
    history.replaceState({ buptime: true }, '', legacy.pathname + legacy.search);
    return true;
  }
  function openModalRoute(path, fallback, mount) {
    const stateObj = { buptime: true, buptimeModal: true, fallback: fallback || fallbackForPath(path), scrollY: 0 };
    if (location.pathname + location.search !== path) {
      rememberScroll();
      history.pushState(stateObj, '', path);
    } else {
      history.replaceState(stateObj, '', path);
    }
    state.routeScroll = null;
    mount();
  }
  function startPolling(fn, ms, key) {
    const interval = ms || 10000;
    const pollKey = key || fn || null;
    state.poll = fn || null;
    if (!fn) {
      if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
      state.pollKey = null;
      state.pollInterval = 0;
      return;
    }
    if (state.pollTimer && state.pollKey === pollKey && state.pollInterval === interval) return;
    if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
    state.pollKey = pollKey;
    state.pollInterval = interval;
    let inFlight = false;
    state.pollTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (state.modal || modalRoot.innerHTML.trim() !== '') return;
      if (!state.poll || inFlight) return;
      const root = viewRoot();
      if (root && hasPendingEdits(root)) return;
      inFlight = true;
      let result;
      try { result = state.poll(); } catch (_) { inFlight = false; return; }
      Promise.resolve(result).catch(() => {}).finally(() => { inFlight = false; });
    }, interval);
  }

  // ---------- shell ----------
  function brandMarkup() {
    return '<svg class="brand-mark" viewBox="0 0 64 64" aria-hidden="true">' +
      '<defs><linearGradient id="bm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5573"/><stop offset="1" stop-color="#8a0f28"/></linearGradient></defs>' +
      '<path d="M32 5c-6.5 10.5-16 19-16 30.5a16 16 0 0 0 32 0C48 24 38.5 15.5 32 5z" fill="url(#bm)"/>' +
      '<ellipse cx="26.5" cy="38" rx="4" ry="7.5" fill="#ffe1e6" opacity=".42" transform="rotate(-18 26.5 38)"/>' +
      '<path class="brand-drip" d="M32 47c0 5-2.6 7.5-2.6 10.2a2.6 2.6 0 0 0 5.2 0C34.6 54.5 32 52 32 47z" fill="#ff4767"/></svg>';
  }
  function positionNavPuddle(animate) {
    const nav = document.querySelector('.topnav');
    const puddle = nav && nav.querySelector('.nav-puddle');
    const link = nav && nav.querySelector('.navlink.active');
    if (!nav || !puddle || !link) return;
    if (nav.scrollWidth > nav.clientWidth + 1) {
      const target = link.offsetLeft - (nav.clientWidth - link.offsetWidth) / 2;
      nav.scrollLeft = Math.max(0, Math.min(nav.scrollWidth - nav.clientWidth, target));
    }
    const nr = nav.getBoundingClientRect();
    const lr = link.getBoundingClientRect();
    const x = lr.left - nr.left + nav.scrollLeft;
    const w = lr.width;
    const y = lr.top - nr.top + 2;
    const h = Math.max(20, lr.height - 4);
    const prev = state.navPuddle;
    const move = () => {
      puddle.style.width = w + 'px';
      puddle.style.height = h + 'px';
      puddle.style.top = y + 'px';
      puddle.style.transform = 'translate3d(' + x + 'px,0,0)';
    };
    if (animate && prev && Number.isFinite(prev.x)) {
      puddle.style.transition = 'none';
      puddle.style.width = prev.w + 'px';
      puddle.style.height = h + 'px';
      puddle.style.top = y + 'px';
      puddle.style.transform = 'translate3d(' + prev.x + 'px,0,0)';
      void puddle.offsetWidth;
      puddle.style.transition = '';
      requestAnimationFrame(() => {
        move();
        puddle.classList.add('is-moving');
        setTimeout(() => puddle.classList.remove('is-moving'), 640);
      });
    } else {
      move();
    }
    state.navPuddle = { x: x, w: w };
  }
  function navIcon(key) {
    if (key === 'monitors') return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3.5 12h4l2.4-6 4.2 12 2.3-6h4.1" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    if (key === 'incidents') return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 4 3.6 19h16.8L12 4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 9.5v4.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><circle cx="12" cy="16.5" r="1" fill="currentColor"/></svg>';
    if (key === 'notifications') return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6.5 17h11l-1.6-2.6V10a3.9 3.9 0 0 0-7.8 0v4.4L6.5 17z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9.8 19.2a2.3 2.3 0 0 0 4.4 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    if (key === 'status-pages') return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3.5" y="4.5" width="17" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 20.5h8M12 17.5v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h9M18 7h2M4 17h2M11 17h9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="15.5" cy="7" r="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8.5" cy="17" r="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  }
  function navLink(active, key, href, label) {
    const on = active === key;
    return '<a class="navlink' + (on ? ' active' : '') + '" href="' + href + '" data-nav="' + attr(key) + '"' + (on ? ' aria-current="page"' : '') + '>' +
      '<span class="nav-ico" aria-hidden="true">' + navIcon(key) + '</span>' +
      '<span class="nav-label">' + label + '</span></a>';
  }
  function shell(active) {
    if (canonicalPath(location.pathname) !== '/monitors') resetDashSelection();
    app.innerHTML =
      '<header class="topbar">' +
        '<a class="brand" href="/monitors">' + brandMarkup() + '<span>bup<b>time</b></span></a>' +
        '<nav class="topnav" aria-label="Main">' +
          '<span class="nav-puddle" aria-hidden="true"></span>' +
          navLink(active, 'monitors', '/monitors', 'Monitors') +
          navLink(active, 'incidents', '/incidents', 'Incidents') +
          navLink(active, 'notifications', '/notifications', 'Notifications') +
          navLink(active, 'status-pages', '/status-pages', 'Status pages') +
          navLink(active, 'settings', '/settings', 'Settings') +
        '</nav>' +
        '<button class="btn ghost sm" id="logout-btn" type="button">Log out</button>' +
      '</header>' +
      '<main id="view-root"></main>';
    positionNavPuddle(true);
    const logout = document.getElementById('logout-btn');
    if (logout) logout.addEventListener('click', async () => {
      try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
      state.auth = null;
      state.navPuddle = null;
      startPolling(null);
      clearModalDom({ restoreFocus: false });
      history.replaceState({ buptime: true, scrollY: 0 }, '', '/monitors');
      window.scrollTo(0, 0);
      await boot();
    });
  }
  function viewRoot() { return document.getElementById('view-root'); }

  // ---------- auth ----------
  async function boot() {
    if (state.publicTimer) { clearInterval(state.publicTimer); state.publicTimer = null; }
    const path = location.pathname;
    if (path.startsWith('/status/') || path.startsWith('/s/')) {
      startPolling(null);
      clearModalDom({ restoreFocus: false });
      let slug = '';
      try { slug = decodeURIComponent(path.replace(/^\/s(tatus)?\//, '').split('/')[0] || ''); } catch (_) { slug = ''; }
      await renderPublicStatus(slug);
      return;
    }
    try {
      state.auth = await api('/api/auth/status');
    } catch (err) {
      document.title = 'buptime — uptime monitor';
      setMetaDescription('Lightweight self-hosted uptime monitoring');
      app.innerHTML = '<div class="auth-wrap"><div class="auth-card glass"><h1 class="auth-title">buptime</h1><div class="form-error">Unable to reach server: ' + esc(err.message) + '</div></div></div>';
      return;
    }
    if (!state.auth.authenticated) {
      startPolling(null);
      clearModalDom({ restoreFocus: false });
      renderAuth(state.auth.needs_setup);
      return;
    }
    await renderAdminRoute();
  }

  function renderAuth(needsSetup) {
    const title = needsSetup ? 'Create admin password' : 'Welcome back';
    const sub = needsSetup ? 'Set a password to protect your buptime dashboard.' : 'Sign in to manage your monitors.';
    document.title = (needsSetup ? 'Set up' : 'Sign in') + ' — buptime';
    setMetaDescription('Lightweight self-hosted uptime monitoring');
    app.innerHTML =
      '<div class="auth-wrap"><div class="auth-card glass">' +
        '<div class="auth-brand">' + brandMarkup() + '</div>' +
        '<h1 class="auth-title">' + title + '</h1>' +
        '<p class="auth-sub">' + sub + '</p>' +
        '<div id="auth-error"></div>' +
        '<form id="auth-form" autocomplete="on">' +
          '<div class="field"><label for="auth-password">Password</label>' +
            '<div class="token-row"><input id="auth-password" type="password" required minlength="' + (needsSetup ? '6' : '1') + '" autocomplete="' + (needsSetup ? 'new-password' : 'current-password') + '" class="grow">' +
            '<button type="button" class="pwd-toggle" id="pwd-toggle">Show</button></div>' +
            (needsSetup ? '<span class="hint">At least 6 characters. Stored as a salted hash in the database.</span>' : '') +
          '</div>' +
          '<button class="btn primary" type="submit" style="width:100%">' + (needsSetup ? 'Set password & continue' : 'Sign in') + '</button>' +
        '</form>' +
        '<p class="muted small" style="margin:16px 0 0;text-align:center">Or set <span class="mono">BUPTIME_ADMIN_PASSWORD</span> in the environment.</p>' +
      '</div></div>';
    const pwd = document.getElementById('auth-password');
    document.getElementById('pwd-toggle').addEventListener('click', () => {
      pwd.type = pwd.type === 'password' ? 'text' : 'password';
      document.getElementById('pwd-toggle').textContent = pwd.type === 'password' ? 'Show' : 'Hide';
    });
    document.getElementById('auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('auth-error');
      errBox.innerHTML = '';
      const password = pwd.value;
      try {
        if (needsSetup) await api('/api/auth/setup', { method: 'POST', body: { password } });
        else await api('/api/auth/login', { method: 'POST', body: { password } });
        state.auth = null;
        await boot();
      } catch (err) {
        errBox.innerHTML = '<div class="form-error">' + esc(err.message) + '</div>';
      }
    });
    if (!window.matchMedia || window.matchMedia('(pointer: fine)').matches) pwd.focus();
  }

  async function renderAdminRoute() {
    const seq = ++state.routeSeq;
    startPolling(null);
    clearModalDom({ restoreFocus: false });
    if (dashMenuState) closeDashMenu(false);
    const route = parseRoute();
    const parts = route.parts;
    const section = parts[0] || 'monitors';
    document.title = 'buptime — uptime monitor';
    setMetaDescription('Lightweight self-hosted uptime monitoring');
    if (section === 'monitors') {
      if (parts.length === 1) {
        shell('monitors');
        await loadDashboard(seq);
      } else if (parts.length === 2 && parts[1] === 'new') {
        shell('monitors');
        await loadDashboard(seq);
        if (seq !== state.routeSeq) return;
        openMonitorForm(null, { fallback: '/monitors' });
      } else {
        const id = Number(parts[1]);
        if (!Number.isFinite(id) || id <= 0) { navigate('/monitors', { replace: true }); return; }
        if (parts.length === 3 && parts[2] === 'edit') {
          shell('monitors');
          const m = await loadMonitorDetail(id, { routeSeq: seq });
          if (seq !== state.routeSeq || !m) return;
          await editFromDetail(m, seq, '/monitors/' + id);
        } else if (parts.length === 2) {
          shell('monitors');
          await loadMonitorDetail(id, { routeSeq: seq });
        } else {
          navigate('/monitors/' + id, { replace: true });
        }
      }
    } else if (section === 'incidents') {
      shell('incidents');
      await loadIncidents(seq);
    } else if (section === 'notifications') {
      shell('notifications');
      const ok = await loadNotifications(seq);
      if (seq !== state.routeSeq || !ok) return;
      if (parts.length === 1) return;
      if (parts.length === 2 && parts[1] === 'new') {
        openChannelForm(null, { fallback: '/notifications' });
      } else if (parts.length === 3 && parts[2] === 'edit') {
        const id = Number(parts[1]);
        const ch = (state.channels || []).find((c) => Number(c.id) === id);
        if (!ch) { navigate('/notifications', { replace: true }); return; }
        openChannelForm(ch, { fallback: '/notifications' });
      } else {
        navigate('/notifications', { replace: true });
      }
    } else if (section === 'status-pages') {
      shell('status-pages');
      const ok = await loadStatusPages(seq);
      if (seq !== state.routeSeq || !ok) return;
      if (parts.length === 1) return;
      if (parts.length === 2 && parts[1] === 'new') {
        openStatusPageForm(null, { fallback: '/status-pages' });
      } else if (parts.length === 3 && parts[2] === 'edit') {
        const id = Number(parts[1]);
        const p = (state.pages || []).find((x) => Number(x.id) === id);
        if (!p) { navigate('/status-pages', { replace: true }); return; }
        openStatusPageForm(p, { fallback: '/status-pages' });
      } else {
        navigate('/status-pages', { replace: true });
      }
    } else if (section === 'settings') {
      if (parts.length > 1) { navigate('/settings', { replace: true }); return; }
      shell('settings');
      await loadSettings(seq);
    } else {
      navigate('/monitors', { replace: true });
    }
  }

  async function loadIncidents(seq) {
    const root = viewRoot();
    try {
      const events = await api('/api/incidents');
      if (seq !== state.routeSeq) return;
      const now = Math.floor(Date.now() / 1000);
      const detailStates = new Map();
      root.querySelectorAll('details[data-incident-id]').forEach(d => detailStates.set(String(d.dataset.incidentId), d.open));
      const rows = (events.incidents || []).map(i => {
        const id = Number(i.id);
        const monitorName = i.monitor_name || ('Monitor #' + i.monitor_id);
        const label = i.end ? 'Resolved' : i.acknowledged_at ? 'Acknowledged' : 'Open';
        const firstFailure = Number(i.first_failure_at) || Number(i.start) || 0;
        const failedChecks = Number(i.failed_checks) || 0;
        const reason = i.failure_reason || '';
        const notes = i.notes || '';
        const resolution = i.resolution || '';
        const publicUpdate = i.public_update || '';
        const deliveries = Array.isArray(i.deliveries) ? i.deliveries : [];
        const duration = fmtDuration(Math.max(0, (i.end || now) - i.start));
        const isOpen = detailStates.has(String(id)) ? detailStates.get(String(id)) : (!i.end && !i.acknowledged_at);
        const deliveryRows = deliveries.length
          ? deliveries.map(d => {
              const channel = d.channel_name || ('Channel #' + d.channel_id);
              return '<div class="incident-sub" data-key="delivery-' + attr(d.id) + '" style="display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap;margin-top:4px">' +
                '<span class="pill ' + (d.ok ? 'up' : 'down') + '">' + (d.ok ? 'Delivered' : 'Failed') + '</span>' +
                '<span><strong>' + esc(channel) + '</strong> · ' + esc(d.event || 'alert') + ' · ' + esc(fmtTime(d.created_at)) + '</span>' +
                (d.error ? '<span class="form-error" style="margin:0;padding:2px 7px">' + esc(d.error) + '</span>' : '') +
                '</div>';
            }).join('')
          : '<div class="hint" style="margin-top:6px">No alert deliveries recorded during this incident.</div>';
        const metaBits = [];
        metaBits.push('<span>Started ' + esc(fmtTime(i.start)) + '</span>');
        if (i.end) metaBits.push('<span>Resolved ' + esc(fmtTime(i.end)) + '</span>');
        metaBits.push('<span>Lasted ' + esc(duration) + '</span>');
        if (firstFailure && firstFailure !== Number(i.start)) metaBits.push('<span>First failed check ' + esc(fmtTime(firstFailure)) + '</span>');
        if (failedChecks > 0) metaBits.push('<span>' + failedChecks + ' failed check' + (failedChecks === 1 ? '' : 's') + '</span>');
        if (i.acknowledged_at) metaBits.push('<span>Acknowledged ' + esc(fmtTime(i.acknowledged_at)) + '</span>');
        return '<article class="incident-row ' + (i.end ? 'resolved' : 'ongoing') + '" data-key="event-' + id + '" style="display:block">' +
          '<div style="display:flex;align-items:center;gap:11px;flex-wrap:wrap">' +
            '<span class="incident-dot" aria-hidden="true"></span>' +
            '<div class="incident-main">' +
              '<a class="incident-title" href="/monitors/' + attr(i.monitor_id) + '">' + esc(monitorName) + '</a>' +
              '<div class="incident-sub" style="display:flex;gap:4px 12px;flex-wrap:wrap;margin-top:3px">' + metaBits.join('') + '</div>' +
              (reason ? '<div class="incident-sub" style="margin-top:4px"><strong style="color:#e7c9ce">Reason:</strong> ' + esc(reason) + '</div>' : '') +
            '</div>' +
            '<span class="pill ' + (i.end ? 'up' : 'down') + '">' + label + '</span>' +
            (!i.end && !i.acknowledged_at ? '<button class="btn sm" data-ack="' + id + '">Acknowledge</button>' : '') +
          '</div>' +
          (publicUpdate ? '<div style="margin-top:9px;padding:9px 11px;border:1px solid var(--border);border-radius:11px;background:rgba(255,255,255,.025)">' +
            '<div style="font-size:.68rem;font-weight:750;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)">Public update</div>' +
            '<div style="margin-top:3px;white-space:pre-wrap;overflow-wrap:anywhere">' + esc(publicUpdate) + '</div></div>' : '') +
          '<details data-incident-id="' + id + '" data-key="incident-manage-' + id + '"' + (isOpen ? ' open' : '') + ' style="margin-top:9px">' +
            '<summary style="cursor:pointer;font-size:.8rem;font-weight:650;color:var(--muted)">Notes, resolution, public update' + (deliveries.length ? ' &amp; deliveries (' + deliveries.length + ')' : '') + '</summary>' +
            '<form data-incident-update="' + id + '" data-key="incident-form-' + id + '" style="margin-top:10px">' +
              '<div class="field"><label for="inc-notes-' + id + '">Operator notes (private)</label>' +
                '<textarea id="inc-notes-' + id + '" data-field="notes" maxlength="4000" placeholder="Internal context. Never shown on public pages.">' + esc(notes) + '</textarea></div>' +
              '<div class="field"><label for="inc-resolution-' + id + '">Resolution summary (private)</label>' +
                '<textarea id="inc-resolution-' + id + '" data-field="resolution" maxlength="4000" placeholder="What fixed the outage and any follow-up.">' + esc(resolution) + '</textarea></div>' +
              '<div class="field"><label for="inc-public-' + id + '">Public update</label>' +
                '<textarea id="inc-public-' + id + '" data-field="public_update" maxlength="4000" placeholder="Customer-facing update shown on status pages.">' + esc(publicUpdate) + '</textarea>' +
                '<span class="hint">Only this text is public. Notes and resolution stay private to admins.</span></div>' +
              '<div class="row" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                '<button class="btn primary sm" type="submit">Save update</button>' +
                '<span class="hint">Clearing a field removes that text from future public responses.</span>' +
              '</div>' +
            '</form>' +
            '<div style="margin-top:10px"><div class="field-label" style="margin-bottom:2px">Related delivery history</div>' + deliveryRows + '</div>' +
          '</details>' +
        '</article>';
      }).join('');
      document.title = 'Incidents — buptime';
      morphHtml(root, '<div class="page-head"><div><h1>Incidents</h1><p class="subtitle">Up to 100 outages. Add private notes, a public update, and review alert delivery history.</p></div></div>' +
        (rows ? '<div class="incident-list">' + rows + '</div>' : '<div class="empty">No incidents recorded.</div>'));
      root.querySelectorAll('[data-ack]').forEach(b => bind(b, 'click', async () => {
        b.disabled = true;
        try {
          await api('/api/incidents/acknowledge?id=' + b.dataset.ack, { method: 'POST' });
          if (seq === state.routeSeq) await loadIncidents(seq);
        } catch (err) { b.disabled = false; toast(err.message, true); }
      }));
      root.querySelectorAll('form[data-incident-update]').forEach(form => bind(form, 'submit', async (event) => {
        event.preventDefault();
        const btn = form.querySelector('button[type="submit"]');
        const field = (name) => {
          const el = form.querySelector('[data-field="' + name + '"]');
          return el ? el.value : '';
        };
        if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
        try {
          await api('/api/incidents/update', {
            method: 'POST',
            body: {
              id: Number(form.dataset.incidentUpdate),
              notes: field('notes'),
              resolution: field('resolution'),
              public_update: field('public_update'),
            },
          });
          toast('Incident updated');
          if (seq === state.routeSeq) await loadIncidents(seq);
        } catch (err) {
          if (btn) { btn.disabled = false; btn.textContent = 'Save update'; }
          toast(err.message, true);
        }
      }));
    } catch (err) {
      if (seq !== state.routeSeq) return;
      if (err.status === 401) return boot();
      if (!root.querySelector('[data-sync-error]')) root.insertAdjacentHTML('afterbegin', '<p class="form-error" data-sync-error role="alert">Incident sync failed. Retrying automatically.</p>');
    }
    startPolling(() => loadIncidents(seq), 15000, 'incidents');
  }

  // ---------- dashboard ----------
  const DASH_PREFS_KEY = 'buptime.dashboard.prefs.v1';
  const DASH_FILTERS = ['all', 'down', 'up', 'pending', 'stale', 'paused'];
  const DASH_SORTS = ['incident', 'name', 'latency', 'uptime24', 'next'];
  let dashPrefs = null;
  let dashSync = { error: '', lastOk: 0, loaded: false };
  let dashMenuState = null;
  let dashSelectMode = false;
  let dashBulkBusy = false;
  let dashBulkBusyAction = '';
  let dashBulkResult = null;
  const dashSelection = new Set();
  const dashCardCache = new Map();
  let dashRenderedSig = '';

  function resetDashSelection() {
    if (dashSelectMode || dashSelection.size || dashBulkResult) {
      dashSelectMode = false;
      dashSelection.clear();
      dashBulkResult = null;
      dashCardCache.clear();
    }
  }
  function dashMonitorById(id) {
    return (state.monitors || []).find((m) => Number(m.id) === Number(id));
  }
  function dashSelectedMonitors() {
    return (state.monitors || []).filter((m) => dashSelection.has(Number(m.id)));
  }
  function dashErrorText(err) {
    return err && err.message ? err.message : 'request failed';
  }
  function dashCardDataSig(m, st) {
    return JSON.stringify([
      m.id, m.name, m.kind, m.target, m.port, m.enabled, m.last_status,
      m.last_checked_at, m.interval_sec, m.next_check_at, m.last_latency_ms,
      m.dns_type, m.dns_server, m.member_ids, m.stats,
      st.key, st.stale, st.raw,
      dashSelectMode, dashSelection.has(Number(m.id))
    ]);
  }
  function dashViewSignature() {
    const prefs = loadDashPrefs();
    const now = Math.floor(Date.now() / 1000);
    const monitors = (state.monitors || []).map((m) => {
      const st = dashMonitorState(m, now);
      return [Number(m.id), dashCardDataSig(m, st), st.key];
    });
    return JSON.stringify({
      view: prefs.view, filter: prefs.filter, sort: prefs.sort, search: prefs.search,
      selectMode: dashSelectMode,
      selection: dashSelectMode ? Array.from(dashSelection).sort((a, b) => a - b) : [],
      busy: dashBulkBusy, busyAction: dashBulkBusyAction, result: dashBulkResult,
      error: dashSync.error, monitors: monitors
    });
  }
  function updateDashSyncUi(root) {
    const el = root && root.querySelector('[data-sync-state]');
    if (!el) return;
    if (dashSync.error) {
      el.className = 'sync-state bad';
      el.setAttribute('data-sync-state', 'failed');
      el.textContent = 'Sync failed';
    } else if (dashSync.lastOk) {
      el.className = 'sync-state';
      el.setAttribute('data-sync-state', 'ok');
      el.textContent = 'Synced ' + fmtRelative(dashSync.lastOk);
    } else {
      el.className = 'sync-state';
      el.setAttribute('data-sync-state', 'pending');
      el.textContent = 'Syncing…';
    }
  }

  function loadDashPrefs() {
    if (dashPrefs) return dashPrefs;
    let saved = {};
    try {
      const raw = localStorage.getItem(DASH_PREFS_KEY);
      if (raw) saved = JSON.parse(raw) || {};
    } catch (_) { saved = {}; }
    const view = saved.view === 'cards' || saved.view === 'wallboard' ? saved.view : 'list';
    const filter = DASH_FILTERS.indexOf(saved.filter) >= 0 ? saved.filter : 'all';
    const sort = DASH_SORTS.indexOf(saved.sort) >= 0 ? saved.sort : 'incident';
    const search = typeof saved.search === 'string' ? saved.search.slice(0, 120) : '';
    dashPrefs = { view: view, filter: filter, sort: sort, search: search };
    return dashPrefs;
  }
  function saveDashPrefs() {
    if (!dashPrefs) return;
    try { localStorage.setItem(DASH_PREFS_KEY, JSON.stringify(dashPrefs)); } catch (_) {}
  }
  function dashMonitorEnabled(m) {
    return !(m && (m.enabled === false || m.enabled === 0 || m.enabled === '0'));
  }
  function dashIsStale(m, now) {
    if (!dashMonitorEnabled(m)) return false;
    const interval = Math.max(1, Number(m.interval_sec) || 60);
    const last = Number(m.last_checked_at) || 0;
    const next = Number(m.next_check_at) || 0;
    const grace = Math.max(30, Math.min(120, Math.round(interval * 0.5)));
    if (next > 0) return next + grace < now;
    if (last > 0) return now - last > interval * 2 + grace;
    return false;
  }
  function dashMonitorState(m, now) {
    const enabled = dashMonitorEnabled(m);
    const stale = dashIsStale(m, now);
    const raw = m && (m.last_status === 'up' || m.last_status === 'down') ? m.last_status : 'pending';
    let key = 'pending';
    if (!enabled) key = 'paused';
    else if (raw === 'down') key = 'down';
    else if (stale) key = 'stale';
    else if (raw === 'up') key = 'up';
    return { enabled: enabled, stale: stale, raw: raw, key: key };
  }
  function dashDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return s + 's';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h';
    return Math.floor(s / 86400) + 'd';
  }
  function dashMeta(m, st, now) {
    const bits = [];
    if (!st.enabled) bits.push('Paused');
    else if (st.stale) bits.push('Stale');
    bits.push('checked ' + fmtRelative(m.last_checked_at));
    const interval = Number(m.interval_sec) > 0 ? Number(m.interval_sec) : 0;
    if (st.enabled) {
      const next = Number(m.next_check_at) || 0;
      if (st.stale && next > 0 && next <= now) bits.push('overdue ' + dashDuration(now - next));
      else if (next > now) bits.push('next ' + dashDuration(next - now));
    }
    if (interval > 0) bits.push('every ' + dashDuration(interval));
    return bits.join(' · ');
  }
  function dashLatencyVal(m) {
    const n = Number(m && m.last_latency_ms);
    return Number.isFinite(n) && n > 0 ? n : Infinity;
  }
  function dashUptimeVal(m) {
    const s = m && m.stats && m.stats['24h'];
    if (!s || !(Number(s.samples) > 0)) return Infinity;
    const n = Number(s.uptime_pct);
    return Number.isFinite(n) ? n : Infinity;
  }
  function dashNextVal(m) {
    const n = Number(m && m.next_check_at);
    return Number.isFinite(n) && n > 0 ? n : Infinity;
  }
  function sortDashMonitors(list, sort, now) {
    const rank = { down: 0, stale: 1, pending: 2, up: 3, paused: 4 };
    const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }) || (Number(a.id) - Number(b.id));
    const arr = list.slice();
    if (sort === 'incident') {
      arr.sort((a, b) => {
        const ra = rank[dashMonitorState(a, now).key];
        const rb = rank[dashMonitorState(b, now).key];
        if (ra !== rb) return ra - rb;
        return byName(a, b);
      });
    } else if (sort === 'name') {
      arr.sort(byName);
    } else if (sort === 'latency') {
      arr.sort((a, b) => {
        const va = dashLatencyVal(a), vb = dashLatencyVal(b);
        if (va === vb) return byName(a, b);
        if (va === Infinity) return 1;
        if (vb === Infinity) return -1;
        return vb - va;
      });
    } else if (sort === 'uptime24') {
      arr.sort((a, b) => {
        const va = dashUptimeVal(a), vb = dashUptimeVal(b);
        if (va === vb) return byName(a, b);
        if (va === Infinity) return 1;
        if (vb === Infinity) return -1;
        return va - vb;
      });
    } else if (sort === 'next') {
      arr.sort((a, b) => {
        const va = dashNextVal(a), vb = dashNextVal(b);
        if (va === vb) return byName(a, b);
        if (va === Infinity) return 1;
        if (vb === Infinity) return -1;
        return va - vb;
      });
    }
    return arr;
  }
  function dashStatusPill(st) {
    if (!st.enabled) return '<span class="pill paused">PAUSED</span>';
    const label = st.raw === 'up' ? 'UP' : st.raw === 'down' ? 'DOWN' : 'PENDING';
    let html = '<span class="pill ' + st.raw + '">' + label + '</span>';
    if (st.stale) html += '<span class="pill stale-flag">STALE</span>';
    return html;
  }
  function dashMetricHtml(label, value) {
    return '<div class="metric"><div class="k">' + label + '</div><div class="v">' + value + '</div></div>';
  }
  function hourlyStrip(stats) {
    if (!stats || !(stats.up_hours || stats.down_hours)) return '';
    let failures = 0, checked = 0;
    const paths = ['', '', ''];
    for (let i = 0; i < 24; i++) {
      const bit = 1 << i;
      const status = stats.down_hours & bit ? 2 : stats.up_hours & bit ? 1 : 0;
      if (status) checked++;
      if (status === 2) failures++;
      paths[status] += 'M' + (70 - i * 3) + ' 9v-' + [2, 6, 9][status];
    }
    const label = 'Last 24 clock hours, newest at right. ' + checked + ' with checks, ' + failures + ' with failures.';
    return '<svg role="img" aria-label="' + label + '" width="72" height="10" viewBox="0 0 72 10"><title>' + label + '</title>' +
      paths.map((d, i) => d ? '<path stroke="' + ['#836e73', '#48cda0', '#ff5573'][i] + '" stroke-width="2" d="' + d + '"/>' : '').join('') + '</svg>';
  }
  function dashCardHtml(m, st, now) {
    const s24 = (m.stats && m.stats['24h']) || { uptime_pct: 100, samples: 0 };
    const s7 = (m.stats && m.stats['7d']) || { uptime_pct: 100, samples: 0 };
    const id = attr(m.id);
    const name = attr(m.name);
    const canCheck = m.kind !== 'group' && m.kind !== 'push';
    const checkDisabled = !st.enabled;
    const selected = dashSelection.has(Number(m.id));
    const selectMode = dashSelectMode;
    const cardAttrs = selectMode
      ? ' data-selectable="true" aria-label="' + name + '"'
      : ' role="link" tabindex="0" aria-label="View details for ' + name + '"';
    return '<article class="monitor-card glass dash-card st-' + st.key + (st.stale ? ' is-stale' : '') + (st.enabled ? '' : ' is-paused') + (selected ? ' is-selected' : '') + '" data-key="monitor-' + id + '" data-monitor-card data-id="' + id + '" data-status="' + st.key + '"' + cardAttrs + '>' +
      (selectMode ? '<label class="dash-select-box" title="Select ' + name + '"><input type="checkbox" data-action="select" data-id="' + id + '" aria-label="Select ' + name + '"' + (selected ? ' checked' : '') + '><span class="dash-select-ui" aria-hidden="true"></span></label>' : '') +
      '<div class="mon-top">' +
        '<div class="mon-main">' +
          '<h3 class="mon-name">' + esc(m.name) + ' <span class="kind-badge">' + esc(kindLabel(m.kind)) + '</span></h3>' +
          '<div class="mon-sub"><span class="mon-target">' + esc(monitorTarget(m)) + '</span><span class="mon-meta">' + esc(dashMeta(m, st, now)) + '</span></div>' +
        '</div>' +
        '<div class="mon-status"><div class="mon-signal">' + dashStatusPill(st) + hourlyStrip(m.stats) + '</div></div>' +
      '</div>' +
      '<div class="mon-metrics">' +
        dashMetricHtml('Latency', fmtMs(m.last_latency_ms)) +
        dashMetricHtml('Uptime 24h', fmtPct(s24.uptime_pct, s24.samples)) +
        dashMetricHtml('Uptime 7d', fmtPct(s7.uptime_pct, s7.samples)) +
      '</div>' +
      '<div class="mon-actions">' +
        '<button type="button" class="btn sm ghost icon-btn" data-action="view" data-id="' + id + '" aria-label="View details for ' + name + '" title="View details"><span class="ico" aria-hidden="true">↗</span></button>' +
        (canCheck ? '<button type="button" class="btn sm ghost icon-btn" data-action="check" data-id="' + id + '" aria-label="Check now for ' + name + '" title="Check now"' + (checkDisabled ? ' disabled' : '') + '><span class="ico" aria-hidden="true">↻</span></button>' : '') +
        '<button type="button" class="btn sm ghost icon-btn" data-action="edit" data-id="' + id + '" aria-label="Edit ' + name + '" title="Edit"><span class="ico" aria-hidden="true">✎</span></button>' +
        '<button type="button" class="btn sm ghost icon-btn mon-more-btn" data-action="menu" data-id="' + id + '" aria-label="More actions for ' + name + '" aria-haspopup="menu" aria-expanded="false" title="More actions"><span class="ico" aria-hidden="true">⋯</span></button>' +
      '</div>' +
    '</article>';
  }
  function dashCardHtmlCached(m, st, now) {
    const key = String(m.id);
    const sig = dashCardDataSig(m, st) + dashMeta(m, st, now);
    const hit = dashCardCache.get(key);
    if (hit && hit.sig === sig) return hit.html;
    const html = dashCardHtml(m, st, now);
    dashCardCache.set(key, { sig: sig, html: html });
    return html;
  }
  function dashBulkResultHtml() {
    if (!dashBulkResult) return '';
    const r = dashBulkResult;
    const total = r.ok.length + r.failed.length;
    const verb = r.action === 'pause' ? 'Paused' : r.action === 'resume' ? 'Resumed' : 'Assigned channels to';
    const noun = total === 1 ? 'monitor' : 'monitors';
    let summary = verb + ' ' + r.ok.length + ' of ' + total + ' ' + noun;
    if (r.failed.length) summary += ' · ' + r.failed.length + ' failed';
    let html = '<div class="dash-bulk-result' + (r.failed.length ? ' has-errors' : '') + '" id="dash-bulk-results" data-key="dash-bulk-results" tabindex="-1" role="' + (r.failed.length ? 'alert' : 'status') + '">' +
      '<div class="dash-bulk-result-head"><strong>' + esc(summary) + '</strong><button type="button" class="btn sm ghost" id="dash-bulk-result-dismiss" aria-label="Dismiss bulk action results">Dismiss</button></div>';
    if (r.note) html += '<p class="muted small dash-bulk-note">' + esc(r.note) + '</p>';
    if (r.failed.length) {
      html += '<ul class="dash-bulk-errors">' + r.failed.map((item) => '<li><strong>' + esc(item.name) + '</strong>: ' + esc(item.error) + '</li>').join('') + '</ul>';
    }
    html += '</div>';
    return html;
  }
  function dashBulkHtml(visible, hiddenSelected) {
    if (!dashSelectMode) return '';
    const selectedCount = dashSelection.size;
    const allVisibleSelected = visible.length > 0 && visible.every((m) => dashSelection.has(Number(m.id)));
    const someVisibleSelected = visible.some((m) => dashSelection.has(Number(m.id)));
    const busy = dashBulkBusy;
    const disabled = busy || selectedCount === 0 ? ' disabled' : '';
    let scope = selectedCount === 0
      ? 'Select monitors below to pause, resume, or assign notification channels.'
      : 'Scope: ' + selectedCount + ' selected ' + (selectedCount === 1 ? 'monitor' : 'monitors') + '. Actions affect only selected monitors; unselected monitors and their settings are untouched.';
    if (hiddenSelected > 0) scope += ' ' + hiddenSelected + ' selected ' + (hiddenSelected === 1 ? 'is' : 'are') + ' outside the current view.';
    if (selectedCount > 0) scope += ' Pause and resume update only the enabled flag, preserving monitor settings and notification links.';
    const labelFor = (action, idle) => busy && dashBulkBusyAction === action ? 'Working…' : idle;
    return '<div class="dash-bulk glass" data-key="dash-bulk" id="dash-bulk" role="region" aria-label="Bulk actions" aria-describedby="dash-bulk-scope"' + (busy ? ' aria-busy="true"' : '') + '>' +
      '<div class="dash-bulk-main">' +
        '<label class="checkbox-line dash-bulk-all"><input type="checkbox" id="dash-select-all"' + (allVisibleSelected ? ' checked' : '') + (busy || visible.length === 0 ? ' disabled' : '') + '> <span>Select all shown (' + visible.length + ')</span></label>' +
        '<span class="dash-bulk-count" aria-live="polite">' + selectedCount + ' selected</span>' +
        '<div class="dash-bulk-buttons">' +
          '<button type="button" class="btn sm" data-bulk="pause"' + disabled + '>' + labelFor('pause', 'Pause') + '</button>' +
          '<button type="button" class="btn sm" data-bulk="resume"' + disabled + '>' + labelFor('resume', 'Resume') + '</button>' +
          '<button type="button" class="btn sm" data-bulk="channels"' + disabled + '>' + labelFor('channels', 'Assign channels…') + '</button>' +
          '<button type="button" class="btn sm ghost" id="dash-bulk-clear"' + (busy || selectedCount === 0 ? ' disabled' : '') + '>Clear</button>' +
          '<button type="button" class="btn sm ghost" id="dash-bulk-done"' + (busy ? ' disabled' : '') + '>Done</button>' +
        '</div>' +
      '</div>' +
      '<p class="dash-bulk-scope muted small" id="dash-bulk-scope">' + esc(scope) + '</p>' +
      dashBulkResultHtml() +
    '</div>';
  }
  function closeDashMenu(restoreFocus) {
    if (!dashMenuState) return;
    const st = dashMenuState;
    dashMenuState = null;
    try { st.cleanup(); } catch (_) {}
    if (st.trigger) st.trigger.setAttribute('aria-expanded', 'false');
    if (st.card) st.card.classList.remove('has-menu');
    if (st.menu && st.menu.parentNode) st.menu.parentNode.removeChild(st.menu);
    if (st.directEdit && st.placeholder && st.placeholder.parentNode) {
      st.placeholder.parentNode.replaceChild(st.directEdit, st.placeholder);
    }
    if (restoreFocus && st.trigger && document.contains(st.trigger)) {
      try { st.trigger.focus({ preventScroll: true }); } catch (_) { try { st.trigger.focus(); } catch (__) {} }
    }
  }
  function openDashMenu(card, trigger) {
    closeDashMenu(false);
    const id = trigger.dataset.id || card.dataset.id;
    const m = (state.monitors || []).find((x) => String(x.id) === String(id));
    if (!m) return;
    const actions = card.querySelector('.mon-actions');
    if (!actions) return;
    const directEdit = actions.querySelector('[data-action="edit"]');
    let placeholder = null;
    if (directEdit) {
      placeholder = document.createComment('dash-edit');
      directEdit.parentNode.insertBefore(placeholder, directEdit.nextSibling);
      directEdit.remove();
    }
    const menu = document.createElement('div');
    menu.className = 'mon-overflow-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Actions for ' + (m.name || 'monitor'));
    menu.innerHTML =
      '<button type="button" class="menu-item" role="menuitem" data-action="edit" data-id="' + attr(m.id) + '">Edit</button>' +
      '<button type="button" class="menu-item" role="menuitem" data-action="duplicate" data-id="' + attr(m.id) + '">Duplicate</button>' +
      '<button type="button" class="menu-item danger" role="menuitem" data-action="delete" data-id="' + attr(m.id) + '">Delete</button>';
    card.appendChild(menu);
    card.classList.add('has-menu');
    trigger.setAttribute('aria-expanded', 'true');
    const cleanups = [];
    const onPointer = (ev) => {
      if (menu.contains(ev.target) || trigger.contains(ev.target)) return;
      closeDashMenu(false);
    };
    const onKey = (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); closeDashMenu(true); return; }
      if (ev.key === 'Tab') { closeDashMenu(false); return; }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        const items = Array.prototype.slice.call(menu.querySelectorAll('[role="menuitem"]'));
        if (!items.length) return;
        ev.preventDefault();
        let idx = items.indexOf(document.activeElement);
        if (idx === -1) idx = ev.key === 'ArrowDown' ? -1 : 0;
        idx = (idx + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        try { items[idx].focus({ preventScroll: true }); } catch (_) { items[idx].focus(); }
      }
    };
    const onDocClick = (ev) => {
      if (menu.contains(ev.target) || trigger.contains(ev.target)) return;
      closeDashMenu(false);
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    cleanups.push(() => document.removeEventListener('pointerdown', onPointer, true));
    cleanups.push(() => document.removeEventListener('keydown', onKey, true));
    cleanups.push(() => document.removeEventListener('click', onDocClick, true));
    setTimeout(() => {
      if (dashMenuState && dashMenuState.menu === menu) document.addEventListener('click', onDocClick, true);
    }, 0);
    dashMenuState = {
      menu: menu,
      trigger: trigger,
      card: card,
      directEdit: directEdit,
      placeholder: placeholder,
      cleanup: () => cleanups.forEach((fn) => fn())
    };
    const editBtn = menu.querySelector('[data-action="edit"]');
    const dupBtn = menu.querySelector('[data-action="duplicate"]');
    const delBtn = menu.querySelector('[data-action="delete"]');
    if (editBtn) editBtn.addEventListener('click', () => { closeDashMenu(false); openDashboardEdit(Number(id)); });
    if (dupBtn) dupBtn.addEventListener('click', () => { closeDashMenu(false); openDashboardEdit(Number(id), true); });
    if (delBtn) delBtn.addEventListener('click', () => { closeDashMenu(false); deleteMonitor(Number(id)); });
    const first = menu.querySelector('[role="menuitem"]');
    if (first) { try { first.focus({ preventScroll: true }); } catch (_) { first.focus(); } }
  }
  async function openDashboardEdit(id, duplicate = false) {
    const seq = state.routeSeq;
    try {
      const { monitor } = await api('/api/monitors/' + id);
      if (seq !== state.routeSeq || state.modal) return;
      if (!duplicate) return showMonitorForm(monitor, '/monitors');
      const copy = { ...monitor, id: undefined, name: monitor.name.slice(0, 193) + ' (copy)' };
      openModalRoute('/monitors/new', '/monitors', () => openMonitorForm(copy, { fallback: '/monitors' }));
    } catch (err) {
      if (err.status === 401) return boot();
      toast('Could not load monitor: ' + err.message, true);
    }
  }
  function renderDashboardError(root, message) {
    const html = '<div class="dash" id="dash-root" data-key="dash-root">' +
      '<div class="page-head dash-head" data-key="dash-head"><div><h1>Monitors</h1><p class="subtitle">Select a status to filter your monitors.</p></div>' +
        '<div class="row dash-head-actions"><button class="btn ghost" id="refresh-btn" type="button">Refresh</button><button class="btn primary" id="add-monitor-btn" type="button">+ Add monitor</button></div></div>' +
      '<div class="empty dash-empty" data-key="dash-items" role="alert"><h3>Could not sync monitors</h3><p>' + esc(message) + '</p><button class="btn primary" id="retry-btn" type="button">Retry</button></div>' +
    '</div>';
    morphHtml(root, html);
    bind(document.getElementById('retry-btn'), 'click', () => loadDashboard());
    bind(document.getElementById('refresh-btn'), 'click', () => loadDashboard());
    bind(document.getElementById('add-monitor-btn'), 'click', () => showMonitorForm(null, '/monitors'));
  }

  let dashboardRequest = 0;
  let dashboardLimit = 50;
  async function loadDashboard(routeSeq, options) {
    const seq = routeSeq == null ? state.routeSeq : routeSeq;
    const opts = options || {};
    const root = viewRoot();
    if (!root) return;
    if (opts.auto && dashBulkBusy) return;
    let data;
    const request = ++dashboardRequest;
    const incremental = opts.auto && dashSync.seq === seq && Date.now() - dashSync.fullAt < 60000;
    try { data = await api('/api/dashboard' + (incremental ? '?since=' + dashSync.since : '')); } catch (err) {
      if (seq !== state.routeSeq || request !== dashboardRequest) return;
      if (err && err.status === 401) { await boot(); return; }
      if (opts.auto && hasPendingEdits(root)) return;
      const message = err && err.message ? err.message : 'request failed';
      dashSync.error = message;
      if (dashSync.loaded) renderDashboardView(root);
      else renderDashboardError(root, message);
      return;
    }
    if (seq !== state.routeSeq || request !== dashboardRequest) return;
    if (opts.auto && hasPendingEdits(root)) return;
    document.title = 'Monitors — buptime';
    const wasLoaded = dashSync.loaded;
    if (data.delta) {
      const byId = new Map(state.monitors.map(m => [m.id, m]));
      if (byId.size !== data.total || data.monitors.some(m => !byId.has(m.id))) return loadDashboard(seq);
      for (const update of data.monitors) Object.assign(byId.get(update.id), update);
    } else {
      state.monitors = withoutPending(data.monitors, state.pendingDeletes.monitors);
      dashSync.fullAt = Date.now();
      dashSync.seq = seq;
    }
    dashSync.since = data.generated_at;
    dashSync.error = '';
    dashSync.lastOk = Math.floor(Date.now() / 1000);
    dashSync.loaded = true;
    if (opts.auto && wasLoaded && root.querySelector('#dash-root') && dashViewSignature() === dashRenderedSig) {
      updateDashSyncUi(root);
      const now = Math.floor(Date.now() / 1000);
      const current = new Map(state.monitors.map(m => [m.id, m]));
      root.querySelectorAll('[data-monitor-card]').forEach(card => {
        const m = current.get(Number(card.dataset.id));
        if (!m) return;
        const el = card.querySelector('.mon-meta');
        const text = dashMeta(m, dashMonitorState(m, now), now);
        if (el.textContent !== text) el.textContent = text;
      });
      startPolling(() => loadDashboard(null, { auto: true }), 10000, 'dashboard');
      return;
    }
    renderDashboardView(root);
    startPolling(() => loadDashboard(null, { auto: true }), 10000, 'dashboard');
  }

  function renderDashboardView(root) {
    if (dashMenuState) closeDashMenu(false);
    const prefs = loadDashPrefs();
    const monitors = state.monitors || [];
    const now = Math.floor(Date.now() / 1000);
    const monitorIds = new Set(monitors.map((m) => Number(m.id)));
    for (const selectedId of Array.from(dashSelection)) {
      if (!monitorIds.has(selectedId)) dashSelection.delete(selectedId);
    }
    for (const cachedId of Array.from(dashCardCache.keys())) {
      if (!monitorIds.has(Number(cachedId))) dashCardCache.delete(cachedId);
    }
    const counts = { all: monitors.length, down: 0, up: 0, pending: 0, stale: 0, paused: 0 };
    const states = {};
    for (const m of monitors) {
      const st = dashMonitorState(m, now);
      states[String(m.id)] = st;
      if (Object.prototype.hasOwnProperty.call(counts, st.key)) counts[st.key] += 1;
    }
    const query = prefs.search.trim().toLowerCase();
    let visible = monitors.filter((m) => {
      const st = states[String(m.id)];
      if (prefs.filter !== 'all' && st.key !== prefs.filter) return false;
      if (query) {
        const hay = [m.name, m.target, kindLabel(m.kind), monitorTarget(m), st.key, st.raw].join(' ').toLowerCase();
        if (hay.indexOf(query) === -1) return false;
      }
      return true;
    });
    visible = sortDashMonitors(visible, prefs.sort, now);
    const limit = prefs.view === 'wallboard' ? visible.length : dashboardLimit;
    const shown = visible.slice(0, limit);
    const visibleIds = new Set(shown.map((m) => Number(m.id)));
    let hiddenSelected = 0;
    for (const selectedId of dashSelection) {
      if (!visibleIds.has(selectedId)) hiddenSelected += 1;
    }

    const statDefs = [
      ['all', 'Total', counts.all],
      ['down', 'Down', counts.down],
      ['up', 'Up', counts.up],
      ['pending', 'Pending', counts.pending],
      ['stale', 'Stale', counts.stale],
      ['paused', 'Paused', counts.paused]
    ];
    let statsHtml = '<div class="summary-strip dash-stats" data-key="dash-stats" role="group" aria-label="Filter by status">';
    for (const def of statDefs) {
      const active = prefs.filter === def[0];
      statsHtml += '<button type="button" class="stat-tile glass dash-stat dash-stat-' + def[0] + (active ? ' active' : '') + '" data-filter="' + def[0] + '" aria-pressed="' + (active ? 'true' : 'false') + '" title="Show ' + def[1].toLowerCase() + ' monitors">' +
        '<span class="k">' + def[1] + '</span><span class="v">' + def[2] + '</span></button>';
    }
    statsHtml += '</div>';

    const syncNote = dashSync.error
      ? '<span class="sync-state bad" data-sync-state="failed">Sync failed</span>'
      : (dashSync.lastOk ? '<span class="sync-state" data-sync-state="ok">Synced ' + esc(fmtRelative(dashSync.lastOk)) + '</span>' : '<span class="sync-state" data-sync-state="pending">Syncing…</span>');
    const syncBanner = dashSync.error
      ? '<div class="sync-banner" data-key="dash-sync" role="alert" data-sync-error><strong>Sync failed</strong><span class="grow">Showing last known data' + (dashSync.lastOk ? ' from ' + esc(fmtRelative(dashSync.lastOk)) : '') + ' · ' + esc(dashSync.error) + '</span><button type="button" class="btn sm ghost" id="sync-retry-btn">Retry sync</button></div>'
      : '';
    const totalLabel = monitors.length === 1 ? '1 monitor' : monitors.length + ' monitors';
    const countText = monitors.length === 0 ? '0 monitors' : (visible.length === monitors.length ? totalLabel : 'Showing ' + visible.length + ' of ' + monitors.length);

    let html = '<div class="dash' + (dashSelectMode ? ' is-selecting' : '') + '" id="dash-root" data-key="dash-root" data-dash-view="' + attr(prefs.view) + '" data-dash-filter="' + attr(prefs.filter) + '" data-dash-selecting="' + (dashSelectMode ? 'true' : 'false') + '">' +
      '<div class="page-head dash-head" data-key="dash-head"><div><h1>Monitors</h1><p class="subtitle">Select a status to filter your monitors.</p></div>' +
        '<div class="row dash-head-actions">' + syncNote + '<button class="btn ghost" id="refresh-btn" type="button">Refresh</button><button class="btn primary" id="add-monitor-btn" type="button">+ Add monitor</button></div></div>' +
      syncBanner +
      statsHtml;

    if (monitors.length === 0) {
      html += '<div class="empty dash-empty" data-key="dash-items"><h3>No monitors yet</h3><p>Add your first HTTP(S), TCP, ICMP ping or DNS monitor to start collecting heartbeats.</p><button class="btn primary" id="empty-add-btn" type="button">+ Add monitor</button></div></div>';
      morphHtml(root, html);
      dashRenderedSig = dashViewSignature();
      bind(document.getElementById('refresh-btn'), 'click', () => loadDashboard());
      bind(document.getElementById('add-monitor-btn'), 'click', () => showMonitorForm(null, '/monitors'));
      bind(document.getElementById('empty-add-btn'), 'click', () => showMonitorForm(null, '/monitors'));
      bind(document.getElementById('sync-retry-btn'), 'click', () => loadDashboard());
      return;
    }

    html += '<div class="dash-toolbar" data-key="dash-toolbar">' +
      '<div class="dash-search-wrap">' +
        '<input id="dash-search" type="search" autocomplete="off" spellcheck="false" placeholder="Search name, target, type…" aria-label="Search monitors" value="' + attr(prefs.search) + '">' +
        '<button type="button" class="dash-search-clear" id="dash-search-clear" aria-label="Clear search" title="Clear search"' + (prefs.search ? '' : ' hidden') + '>×</button>' +
      '</div>' +
      '<select id="dash-sort" aria-label="Sort monitors">' +
        [['incident', 'Incident first'], ['name', 'Name A–Z'], ['latency', 'Slowest latency'], ['uptime24', 'Lowest 24h uptime'], ['next', 'Next check']].map((o) => '<option value="' + o[0] + '"' + (prefs.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') +
      '</select>' +
      '<div class="seg dash-view-seg" role="group" aria-label="View mode">' +
        [['list', 'List'], ['cards', 'Cards'], ['wallboard', 'Wallboard']].map((v) => '<button type="button" data-view="' + v[0] + '" class="' + (prefs.view === v[0] ? 'active' : '') + '" aria-pressed="' + (prefs.view === v[0] ? 'true' : 'false') + '">' + v[1] + '</button>').join('') +
      '</div>' +
      '<button type="button" class="btn ghost sm dash-select-toggle' + (dashSelectMode ? ' active' : '') + '" id="dash-select-toggle" aria-pressed="' + (dashSelectMode ? 'true' : 'false') + '" title="Select monitors for bulk actions">' + (dashSelectMode ? 'Done selecting' : 'Select') + '</button>' +
      '<span class="dash-count muted small" aria-live="polite">' + countText + '</span>' +
    '</div>' +
    dashBulkHtml(shown, hiddenSelected);

    if (visible.length === 0) {
      html += '<div class="empty dash-no-match" data-key="dash-items"><h3>No monitors match</h3><p>Try a different status filter or search term.</p><button class="btn" id="dash-clear-filters" type="button">Clear filters</button></div>';
    } else {
      html += '<div class="monitor-grid dash-' + prefs.view + '" data-key="dash-items">';
      for (const m of shown) {
        html += dashCardHtmlCached(m, states[String(m.id)], now);
      }
      html += '</div>';
      if (visible.length > limit) html += '<button class="btn ghost" id="dash-more">Show more · ' + limit + ' of ' + visible.length + '</button>';
    }
    html += '</div>';
    morphHtml(root, html);
    const selectAllEl = document.getElementById('dash-select-all');
    if (selectAllEl) {
      const allVisibleSelected = shown.length > 0 && shown.every((m) => dashSelection.has(Number(m.id)));
      const someVisibleSelected = shown.some((m) => dashSelection.has(Number(m.id)));
      selectAllEl.indeterminate = someVisibleSelected && !allVisibleSelected;
    }
    dashRenderedSig = dashViewSignature();
    bind(document.getElementById('dash-more'), 'click', () => {
      dashboardLimit += 50;
      renderDashboardView(root);
    });

    bind(document.getElementById('refresh-btn'), 'click', () => loadDashboard());
    bind(document.getElementById('add-monitor-btn'), 'click', () => showMonitorForm(null, '/monitors'));
    bind(document.getElementById('empty-add-btn'), 'click', () => showMonitorForm(null, '/monitors'));
    bind(document.getElementById('sync-retry-btn'), 'click', () => loadDashboard());
    bind(document.getElementById('dash-select-toggle'), 'click', () => {
      if (dashBulkBusy) return;
      dashSelectMode = !dashSelectMode;
      dashSelection.clear();
      dashBulkResult = null;
      renderDashboardView(root);
    });
    bind(selectAllEl, 'change', () => {
      if (dashBulkBusy) return;
      const ids = shown.map((m) => Number(m.id));
      if (selectAllEl.checked) ids.forEach((id) => dashSelection.add(id));
      else ids.forEach((id) => dashSelection.delete(id));
      dashBulkResult = null;
      renderDashboardView(root);
    });
    bind(document.getElementById('dash-bulk-clear'), 'click', () => {
      if (dashBulkBusy) return;
      dashSelection.clear();
      dashBulkResult = null;
      renderDashboardView(root);
    });
    bind(document.getElementById('dash-bulk-done'), 'click', () => {
      if (dashBulkBusy) return;
      dashSelectMode = false;
      dashSelection.clear();
      dashBulkResult = null;
      renderDashboardView(root);
    });
    root.querySelectorAll('[data-bulk]').forEach((b) => bind(b, 'click', () => {
      runBulkAction(b.dataset.bulk, root);
    }));
    bind(document.getElementById('dash-bulk-result-dismiss'), 'click', () => {
      dashBulkResult = null;
      renderDashboardView(root);
    });
    root.querySelectorAll('[data-action="select"]').forEach((cb) => bind(cb, 'change', () => {
      if (dashBulkBusy) { cb.checked = !cb.checked; return; }
      const id = Number(cb.dataset.id);
      if (cb.checked) dashSelection.add(id);
      else dashSelection.delete(id);
      dashBulkResult = null;
      renderDashboardView(root);
    }));
    root.querySelectorAll('.dash-stat[data-filter]').forEach((b) => bind(b, 'click', () => {
      const next = b.dataset.filter;
      if (next === 'all') dashPrefs.filter = 'all';
      else dashPrefs.filter = dashPrefs.filter === next ? 'all' : next;
      saveDashPrefs();
      renderDashboardView(root);
    }));
    const searchEl = document.getElementById('dash-search');
    if (searchEl) {
      bind(searchEl, 'input', () => {
        dashPrefs.search = searchEl.value.slice(0, 120);
        saveDashPrefs();
        renderDashboardView(root);
      });
    }
    bind(document.getElementById('dash-search-clear'), 'click', () => {
      dashPrefs.search = '';
      saveDashPrefs();
      renderDashboardView(root);
      const nextSearch = document.getElementById('dash-search');
      if (nextSearch) { try { nextSearch.focus(); } catch (_) {} }
    });
    bind(document.getElementById('dash-sort'), 'change', (e) => {
      dashPrefs.sort = e.target.value;
      saveDashPrefs();
      renderDashboardView(root);
    });
    root.querySelectorAll('.dash-view-seg [data-view]').forEach((b) => bind(b, 'click', () => {
      dashPrefs.view = b.dataset.view;
      saveDashPrefs();
      renderDashboardView(root);
    }));
    bind(document.getElementById('dash-clear-filters'), 'click', () => {
      dashPrefs.filter = 'all';
      dashPrefs.search = '';
      saveDashPrefs();
      renderDashboardView(root);
    });
    root.querySelectorAll('[data-action="view"]').forEach((b) => bind(b, 'click', (e) => {
      e.preventDefault();
      navigate('/monitors/' + b.dataset.id);
    }));
    root.querySelectorAll('[data-action="check"]').forEach((b) => bind(b, 'click', async (e) => {
      e.preventDefault();
      if (b.disabled) return;
      b.disabled = true;
      try { await probeNow(Number(b.dataset.id)); } finally { if (document.contains(b)) b.disabled = false; }
    }));
    root.querySelectorAll('.mon-actions [data-action="edit"]').forEach((b) => bind(b, 'click', (e) => {
      e.preventDefault();
      openDashboardEdit(Number(b.dataset.id));
    }));
    root.querySelectorAll('.mon-more-btn').forEach((b) => bind(b, 'click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const card = b.closest ? b.closest('[data-monitor-card]') : null;
      if (!card) return;
      if (dashMenuState && dashMenuState.trigger === b) { closeDashMenu(true); return; }
      openDashMenu(card, b);
    }));
    root.querySelectorAll('[data-monitor-card]').forEach((card) => {
      const openDetails = () => navigate('/monitors/' + card.dataset.id);
      bind(card, 'click', (e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (e.target && e.target.closest && e.target.closest('button, a, input, select, textarea, label')) return;
        if (dashSelectMode) {
          if (dashBulkBusy) return;
          const id = Number(card.dataset.id);
          if (dashSelection.has(id)) dashSelection.delete(id);
          else dashSelection.add(id);
          dashBulkResult = null;
          renderDashboardView(root);
          return;
        }
        openDetails();
      });
      bind(card, 'keydown', (e) => {
        if (e.target !== card) return;
        if (dashSelectMode) return;
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault();
          openDetails();
        }
      });
    });
  }

  async function applyToSelection(targets, apply) {
    let next = 0;
    async function worker() {
      while (next < targets.length) await apply(targets[next++]);
    }
    await Promise.all(Array.from({ length: Math.min(targets.length, 4) }, worker));
  }

  async function runBulkAction(action, root) {
    if (dashBulkBusy || dashSelection.size === 0) return;
    if (action === 'pause') return runBulkEnabled(false, root);
    if (action === 'resume') return runBulkEnabled(true, root);
    if (action === 'channels') return openBulkChannelsModal();
  }

  async function runBulkEnabled(enable, root) {
    const targets = dashSelectedMonitors();
    if (!targets.length || dashBulkBusy) return;
    const seq = state.routeSeq;
    dashBulkBusy = true;
    dashBulkBusyAction = enable ? 'resume' : 'pause';
    dashBulkResult = null;
    renderDashboardView(root);
    const ok = [];
    const failed = [];
    await applyToSelection(targets, async (m) => {
      const id = Number(m.id);
      try {
        const res = await api('/api/monitors/' + id, { method: 'PUT', body: { enabled: !!enable } });
        if (res && res.monitor) {
          const current = dashMonitorById(id);
          if (current) Object.assign(current, res.monitor);
        }
        ok.push({ id: id, name: m.name });
      } catch (err) {
        failed.push({ id: id, name: m.name, error: dashErrorText(err) });
      }
    });
    dashBulkBusy = false;
    dashBulkBusyAction = '';
    if (seq !== state.routeSeq) return;
    ok.sort((a, b) => a.id - b.id);
    failed.sort((a, b) => a.id - b.id);
    dashBulkResult = {
      action: enable ? 'resume' : 'pause',
      ok: ok,
      failed: failed,
      note: 'Only the enabled flag changed; monitor settings and notification links were preserved.'
    };
    if (parseRoute().path === '/monitors' && viewRoot()) renderDashboardView(viewRoot());
    const verb = enable ? 'Resumed' : 'Paused';
    if (failed.length) toast(verb + ' ' + ok.length + ' of ' + targets.length + '; ' + failed.length + ' failed', true);
    else toast(verb + ' ' + ok.length + ' monitor' + (ok.length === 1 ? '' : 's'));
  }

  async function openBulkChannelsModal() {
    const targets = dashSelectedMonitors();
    if (!targets.length || dashBulkBusy) return;
    const seq = state.routeSeq;
    const body = openModal('Assign notification channels', '<p class="muted small">Loading channels…</p>', { fallback: '/monitors' });
    const thisModal = state.modal ? state.modal.id : 0;
    let channels;
    try {
      const res = await api('/api/notifications');
      channels = (res && res.channels) || [];
    } catch (err) {
      if (!modalStillOpen(thisModal)) return;
      body.innerHTML = '<div class="form-error" role="alert">Could not load channels: ' + esc(dashErrorText(err)) + '</div>' +
        '<div class="modal-actions"><button type="button" class="btn ghost" id="bulk-channels-close">Close</button></div>';
      bind(body.querySelector('#bulk-channels-close'), 'click', () => {
        if (modalStillOpen(thisModal)) clearModalDom({ restoreFocus: true });
      });
      return;
    }
    if (!modalStillOpen(thisModal)) return;
    const channelCount = channels.length;
    const scopeNames = targets.map((m) => '<li>' + esc(m.name) + '</li>').join('');
    const channelsHtml = channelCount === 0
      ? '<p class="muted small">No notification channels are configured yet. Create a channel on the Notifications page first.</p>'
      : channels.map((ch) => '<label class="notify-assoc-row bulk-channel-row">' +
          '<input type="checkbox" class="bulk-ch" value="' + attr(ch.id) + '">' +
          '<span class="name">' + esc(ch.name) + '</span>' +
          '<span class="kind-badge">' + esc(kindLabel(ch.kind)) + '</span>' +
          (ch.enabled ? '' : '<span class="pill pending">disabled</span>') +
        '</label>').join('');
    body.innerHTML = '<form id="bulk-channels-form">' +
      '<div class="bulk-scope-box">' +
        '<strong>Scope: ' + targets.length + ' selected ' + (targets.length === 1 ? 'monitor' : 'monitors') + '</strong>' +
        '<p class="muted small">Adds channel links only to these monitors. Existing links, down/up trigger choices and monitor settings are preserved; channels you do not choose here stay linked.</p>' +
        '<ul class="bulk-scope-list">' + scopeNames + '</ul>' +
      '</div>' +
      '<fieldset class="fieldset-plain"><legend>Channels to add</legend><div class="notify-assoc bulk-channels-list">' + channelsHtml + '</div></fieldset>' +
      '<fieldset class="fieldset-plain"><legend>Triggers for newly added links</legend><div class="row">' +
        '<label class="checkbox-line"><input type="checkbox" id="bulk-on-down" checked> On down</label>' +
        '<label class="checkbox-line"><input type="checkbox" id="bulk-on-up" checked> On up</label>' +
      '</div><span class="hint">Already-linked channels keep their existing trigger choices.</span></fieldset>' +
      '<div class="form-error" id="bulk-channels-error" role="alert" hidden></div>' +
      '<div class="modal-actions"><button type="button" class="btn ghost" id="bulk-channels-cancel">Cancel</button>' +
        '<button type="submit" class="btn primary"' + (channelCount === 0 ? ' disabled' : '') + '>Add channels to ' + targets.length + ' ' + (targets.length === 1 ? 'monitor' : 'monitors') + '</button></div>' +
    '</form>';
    const form = body.querySelector('#bulk-channels-form');
    const errorBox = body.querySelector('#bulk-channels-error');
    const submitBtn = form.querySelector('button[type="submit"]');
    bind(body.querySelector('#bulk-channels-cancel'), 'click', () => {
      if (modalStillOpen(thisModal)) clearModalDom({ restoreFocus: true });
    });
    bind(form, 'submit', async (e) => {
      e.preventDefault();
      errorBox.hidden = true;
      errorBox.textContent = '';
      const picked = Array.from(body.querySelectorAll('.bulk-ch:checked')).map((cb) => Number(cb.value)).filter((id) => id > 0);
      const onDown = body.querySelector('#bulk-on-down').checked;
      const onUp = body.querySelector('#bulk-on-up').checked;
      if (!picked.length) {
        errorBox.textContent = 'Choose at least one channel to add.';
        errorBox.hidden = false;
        return;
      }
      if (!onDown && !onUp) {
        errorBox.textContent = 'Choose at least one trigger for newly added links.';
        errorBox.hidden = false;
        return;
      }
      if (submitBtn.disabled) return;
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      if (!submitBtn.dataset.idleLabel) submitBtn.dataset.idleLabel = submitBtn.textContent;
      submitBtn.textContent = 'Assigning…';
      dashBulkBusy = true;
      dashBulkBusyAction = 'channels';
      dashBulkResult = null;
      const ok = [];
      const failed = [];
      await applyToSelection(targets, async (m) => {
        const id = Number(m.id);
        try {
          const current = await api('/api/monitors/' + id + '/notifications');
          const merged = new Map();
          for (const row of (current && current.notifications) || []) {
            const cid = Number(row.channel_id || row.id);
            if (!cid) continue;
            merged.set(cid, { channel_id: cid, on_down: !!row.on_down, on_up: !!row.on_up });
          }
          for (const cid of picked) {
            if (!merged.has(cid)) merged.set(cid, { channel_id: cid, on_down: onDown, on_up: onUp });
          }
          await api('/api/monitors/' + id + '/notifications', { method: 'PUT', body: { channels: Array.from(merged.values()) } });
          ok.push({ id: id, name: m.name });
        } catch (err) {
          failed.push({ id: id, name: m.name, error: dashErrorText(err) });
        }
      });
      dashBulkBusy = false;
      dashBulkBusyAction = '';
      if (seq !== state.routeSeq) {
        if (modalStillOpen(thisModal)) clearModalDom({ restoreFocus: false });
        return;
      }
      ok.sort((a, b) => a.id - b.id);
      failed.sort((a, b) => a.id - b.id);
      dashBulkResult = {
        action: 'channels',
        ok: ok,
        failed: failed,
        note: picked.length + ' channel' + (picked.length === 1 ? '' : 's') + ' requested. Existing links and triggers were preserved; already-linked channels kept their original triggers.'
      };
      if (modalStillOpen(thisModal)) clearModalDom({ restoreFocus: true });
      if (parseRoute().path === '/monitors' && viewRoot()) renderDashboardView(viewRoot());
      if (failed.length) toast('Assigned channels to ' + ok.length + ' of ' + targets.length + '; ' + failed.length + ' failed', true);
      else toast('Assigned ' + picked.length + ' channel' + (picked.length === 1 ? '' : 's') + ' to ' + ok.length + ' monitor' + (ok.length === 1 ? '' : 's'));
    });
  }

  function deleteMonitor(id, options) {
    const opts = options || {};
    if (!confirm('Delete this monitor and all of its heartbeats?')) return;
    const idNum = Number(id);
    const pending = state.pendingDeletes.monitors;
    if (pending.has(idNum)) return;
    pending.add(idNum);
    state.monitors = (state.monitors || []).filter((m) => Number(m.id) !== idNum);
    toast('Monitor deleted');
    const current = parseRoute();
    const root = viewRoot();
    if (opts.navigate) {
      navigate('/monitors', { replace: true });
    } else if (root && current.path === '/monitors') {
      renderDashboardView(root);
    }
    api('/api/monitors/' + idNum, { method: 'DELETE', keepalive: true }).then(() => {
      pending.delete(idNum);
    }).catch((err) => {
      pending.delete(idNum);
      if (err && err.status === 404) return;
      toast('Delete failed: ' + err.message, true);
      const route = parseRoute();
      if (route.path === '/monitors') {
        loadDashboard();
      } else if (route.parts[0] === 'monitors') {
        handleRoute();
      }
    });
  }

  const checking = new Set();
  async function probeNow(id) {
    id = Number(id);
    if (checking.has(id)) return;
    checking.add(id);
    const seq = state.routeSeq;
    const url = '/api/monitors/' + id;
    try {
      const before = (await api(url)).monitor;
      await api(url + '/check', { method: 'POST' });
      toast('Check scheduled for ' + before.name);
      const until = Date.now() + before.timeout_ms + 10000;
      while (seq === state.routeSeq && Date.now() < until) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (seq !== state.routeSeq) return;
        const current = (await api(url)).monitor;
        if (current.last_checked_at > before.last_checked_at) {
          toast(current.name + ' · ' + current.last_status + ' · ' + fmtMs(current.last_latency_ms), current.last_status === 'down');
          if (state.poll && !state.modal) state.poll();
          return;
        }
      }
      if (seq === state.routeSeq) toast('Still waiting for ' + before.name + '. Results will refresh automatically.');
    } catch (err) { toast(err.message, true); }
    finally { checking.delete(id); }
  }

  // ---------- monitor form ----------
  function showMonitorForm(monitor, baseUrl) {
    const base = baseUrl || (monitor ? '/monitors/' + monitor.id : '/monitors');
    const modalPath = monitor ? '/monitors/' + monitor.id + '/edit' : '/monitors/new';
    openModalRoute(modalPath, base, () => openMonitorForm(monitor, { fallback: base }));
  }
  function openMonitorForm(monitor, modalOpts) {
    const m = monitor || { name: '', kind: 'http', target: '', port: 0, interval_sec: 60, timeout_ms: 10000, retries: 0, enabled: true, method: 'GET', expected_status: 0, keyword: '', dns_type: 'A', dns_server: '', headers: [], push_grace_sec: 60, cert_warn_days: 14, notes: '', member_ids: [] };
    const isEdit = !!(monitor && monitor.id);
    const opts = modalOpts || {};
    const kinds = [
      ['http', 'HTTP'], ['https', 'HTTPS'], ['tcp', 'TCP port'], ['ping', 'ICMP ping'], ['dns', 'DNS query'], ['group', 'Group'], ['push', 'Push heartbeat']
    ];
    const dnsTypes = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'PTR'];
    const initialHeaders = Array.isArray(m.headers) ? m.headers.filter((h) => h && typeof h.name === 'string') : [];
    function headerRowHtml(h) {
      const name = h && typeof h.name === 'string' ? h.name : '';
      const value = h && typeof h.value === 'string' ? h.value : '';
      return '<div class="header-row">' +
        '<input type="text" class="mf-header-name" maxlength="128" placeholder="Header name (e.g. Host)" aria-label="Header name" value="' + attr(name) + '">' +
        '<input type="text" class="mf-header-value" maxlength="4096" placeholder="Value" aria-label="Header value" value="' + attr(value) + '">' +
        '<button type="button" class="btn ghost sm mf-header-remove" aria-label="Remove header">Remove</button>' +
      '</div>';
    }
    const headerRowsHtml = initialHeaders.map(headerRowHtml).join('');
    const selectedMembers = new Set(memberIds(m));
    const candidates = (state.monitors || []).filter((x) => !monitor || Number(x.id) !== Number(monitor.id));
    const memberRows = candidates.length === 0
      ? '<div class="picker-empty muted small">No other monitors yet. Create a monitor first, then add it to a group.</div>'
      : candidates.map((x) => {
          const checked = selectedMembers.has(Number(x.id));
          return '<label class="picker-row">' +
            '<input type="checkbox" class="mf-member" value="' + x.id + '"' + (checked ? ' checked' : '') + '>' +
            '<span class="picker-main"><span class="name">' + esc(x.name) + '</span>' +
              '<span class="muted small">' + esc(kindLabel(x.kind)) + ' · ' + esc(monitorTarget(x)) + '</span></span>' +
            statusPill(x.last_status) +
          '</label>';
        }).join('');
    const body = openModal(isEdit ? 'Edit monitor' : 'Add monitor',
      '<form id="monitor-form">' +
        '<div class="field"><label for="mf-name">Name</label><input id="mf-name" type="text" required maxlength="200" value="' + attr(m.name) + '"></div>' +
        '<div class="grid-2">' +
          '<div class="field"><label for="mf-kind">Type</label><select id="mf-kind">' +
            kinds.map((k) => '<option value="' + k[0] + '"' + (m.kind === k[0] ? ' selected' : '') + '>' + k[1] + '</option>').join('') +
          '</select></div>' +
          '<div class="field" id="mf-port-wrap"' + (m.kind === 'tcp' ? '' : ' style="display:none"') + '><label for="mf-port">TCP port</label><input id="mf-port" type="number" min="1" max="65535" value="' + (m.port ? m.port : '') + '"></div>' +
        '</div>' +
        '<div class="field" id="mf-target-wrap"' + (m.kind === 'group' || m.kind === 'push' ? ' style="display:none"' : '') + '><label for="mf-target">Target</label><input id="mf-target" type="text" required maxlength="2048" value="' + attr(m.target) + '">' +
          '<span class="hint" id="mf-target-hint">Full URL for HTTP(S).</span></div>' +
        '<div class="field" id="mf-push-wrap"' + (m.kind === 'push' ? '' : ' style="display:none"') + '>' +
          '<span class="hint">Push monitors do not probe the network. Save the monitor, then POST to its secret push URL from your scheduled job. The URL is shown on the monitor detail page and only on authenticated admin responses.</span>' +
        '</div>' +
        '<div id="mf-dns-wrap"' + (m.kind === 'dns' ? '' : ' style="display:none"') + '>' +
          '<div class="grid-2">' +
            '<div class="field"><label for="mf-dns-type">DNS record type</label><select id="mf-dns-type">' +
              dnsTypes.map((t) => '<option value="' + t + '"' + (String(m.dns_type || 'A').toUpperCase() === t ? ' selected' : '') + '>' + t + '</option>').join('') +
            '</select></div>' +
            '<div class="field"><label for="mf-dns-server">Resolver (optional)</label><input id="mf-dns-server" type="text" maxlength="255" placeholder="default from /etc/resolv.conf" value="' + attr(m.dns_server || '') + '">' +
              '<span class="hint">IP or hostname, optionally with :port (e.g. 1.1.1.1 or 127.0.0.53:53).</span></div>' +
          '</div>' +
        '</div>' +
        '<div class="field" id="mf-group-wrap"' + (m.kind === 'group' ? '' : ' style="display:none"') + '>' +
          '<span class="field-label">Group members</span>' +
          '<span class="hint">The group is down if any selected monitor is down. An empty group stays pending. Tap rows to select.</span>' +
          '<div class="picker-list" id="mf-group-members" role="group" aria-label="Group members">' + memberRows + '</div>' +
        '</div>' +
        '<div class="grid-3">' +
          '<div class="field"><label for="mf-interval" id="mf-interval-label">Interval (s)</label><input id="mf-interval" type="number" min="5" max="86400" required value="' + attr(m.interval_sec) + '"></div>' +
          '<div class="field" id="mf-timeout-field"><label for="mf-timeout">Timeout (ms)</label><input id="mf-timeout" type="number" min="200" max="60000" required value="' + attr(m.timeout_ms) + '"></div>' +
          '<div class="field" id="mf-grace-field"' + (m.kind === 'push' ? '' : ' style="display:none"') + '><label for="mf-grace">Grace period (s)</label><input id="mf-grace" type="number" min="0" max="86400" value="' + attr(Number.isFinite(Number(m.push_grace_sec)) ? Number(m.push_grace_sec) : 60) + '"><span class="hint">Allowed lateness after the interval.</span></div>' +
          '<div class="field"><label for="mf-retries" id="mf-retries-label">Retries before down</label><input id="mf-retries" type="number" min="0" max="10" required value="' + attr(m.retries) + '"></div>' +
        '</div>' +
        '<div id="mf-http-wrap">' +
          '<div class="grid-2">' +
            '<div class="field"><label for="mf-method">HTTP method</label><select id="mf-method">' +
              ['GET', 'HEAD', 'POST'].map((x) => '<option value="' + x + '"' + (String(m.method || 'GET').toUpperCase() === x ? ' selected' : '') + '>' + x + '</option>').join('') +
            '</select></div>' +
            '<div class="field"><label for="mf-status">Expected status (0 = any 2xx/3xx)</label><input id="mf-status" type="number" min="0" max="599" value="' + attr(m.expected_status || 0) + '"></div>' +
          '</div>' +
          '<div class="field" id="mf-headers-wrap">' +
            '<span class="field-label">Request headers (optional)</span>' +
            '<span class="hint">Sent with each HTTP(S) probe. Use Host to override the Host header while still connecting and validating TLS against the URL host. Authorization, Cookie and other secrets are never shown on public status pages.</span>' +
            '<div class="header-rows" id="mf-headers">' + headerRowsHtml + '</div>' +
            '<div class="header-actions"><button type="button" class="btn ghost sm" id="mf-add-header">+ Add header</button></div>' +
          '</div>' +
          '<div class="field" id="mf-cert-wrap"><label for="mf-cert-warn">TLS certificate warning days</label><input id="mf-cert-warn" type="number" min="0" max="3650" value="' + attr(Number.isFinite(Number(m.cert_warn_days)) ? Number(m.cert_warn_days) : 14) + '">' +
            '<span class="hint">Warn when an HTTPS certificate has this many days left. 0 disables pre-expiry warnings; expired certificates still alert. Certificate alerts use channels with on down enabled.</span></div>' +
        '</div>' +
        '<div class="field" id="mf-keyword-wrap"><label for="mf-keyword" id="mf-keyword-label">Keyword in body (optional)</label><input id="mf-keyword" type="text" maxlength="500" value="' + attr(m.keyword || '') + '"></div>' +
        '<div class="field"><label for="mf-notes">Notes (optional)</label><textarea id="mf-notes" maxlength="4000">' + esc(m.notes || '') + '</textarea></div>' +
        '<label class="checkbox-line"><input id="mf-enabled" type="checkbox"' + (m.enabled ? ' checked' : '') + '> Enabled</label>' +
        '<div class="modal-actions"><button type="button" class="btn ghost" id="mf-cancel">Cancel</button><button type="submit" class="btn primary">' + (isEdit ? 'Save changes' : 'Create monitor') + '</button></div>' +
      '</form>', { fallback: opts.fallback });
    const modalId = state.modal ? state.modal.id : 0;
    let saving = false;
    const submitBtn = body.querySelector('#monitor-form button[type="submit"]');
    const kindEl = body.querySelector('#mf-kind');
    const portWrap = body.querySelector('#mf-port-wrap');
    const targetWrap = body.querySelector('#mf-target-wrap');
    const targetEl = body.querySelector('#mf-target');
    const hintEl = body.querySelector('#mf-target-hint');
    const dnsWrap = body.querySelector('#mf-dns-wrap');
    const httpWrap = body.querySelector('#mf-http-wrap');
    const keywordWrap = body.querySelector('#mf-keyword-wrap');
    const keywordLabel = body.querySelector('#mf-keyword-label');
    const groupWrap = body.querySelector('#mf-group-wrap');
    const pushWrap = body.querySelector('#mf-push-wrap');
    const pushGraceField = body.querySelector('#mf-grace-field');
    const timeoutField = body.querySelector('#mf-timeout-field');
    const intervalLabel = body.querySelector('#mf-interval-label');
    const retriesLabel = body.querySelector('#mf-retries-label');
    const headersList = body.querySelector('#mf-headers');
    body.querySelector('#mf-add-header').addEventListener('click', () => {
      headersList.insertAdjacentHTML('beforeend', headerRowHtml({ name: '', value: '' }));
      const rows = headersList.querySelectorAll('.header-row');
      const last = rows[rows.length - 1];
      if (last) last.querySelector('.mf-header-name').focus();
    });
    headersList.addEventListener('click', (ev) => {
      const btn = ev.target && ev.target.closest ? ev.target.closest('.mf-header-remove') : null;
      if (!btn) return;
      const row = btn.closest('.header-row');
      if (row) row.remove();
    });
    function syncKind() {
      const kind = kindEl.value;
      const tcp = kind === 'tcp';
      const isHttp = kind === 'http' || kind === 'https';
      const isDns = kind === 'dns';
      const isPing = kind === 'ping';
      const isGroup = kind === 'group';
      const isPush = kind === 'push';
      portWrap.style.display = tcp ? '' : 'none';
      targetWrap.style.display = (isGroup || isPush) ? 'none' : '';
      targetEl.required = !isGroup && !isPush;
      dnsWrap.style.display = isDns ? '' : 'none';
      httpWrap.style.display = isHttp ? '' : 'none';
      keywordWrap.style.display = (isPing || isGroup || isPush) ? 'none' : '';
      groupWrap.style.display = isGroup ? '' : 'none';
      pushWrap.style.display = isPush ? '' : 'none';
      pushGraceField.style.display = isPush ? '' : 'none';
      timeoutField.style.display = isPush ? 'none' : '';
      intervalLabel.textContent = isPush ? 'Expected heartbeat interval (s)' : 'Interval (s)';
      retriesLabel.textContent = isPush ? 'Missed checks before down' : 'Retries before down';
      keywordLabel.textContent = isDns ? 'Expected answer substring (optional)' : 'Keyword in body (optional)';
      if (isHttp) {
        targetEl.placeholder = kind === 'https' ? 'https://example.com/health' : 'http://example.com/health';
        hintEl.textContent = 'Full URL for HTTP(S); https is supported via the HTTP client.';
      } else if (tcp) {
        targetEl.placeholder = '127.0.0.1 or hostname';
        hintEl.textContent = 'Hostname or IP address to open a TCP connection to.';
      } else if (isPing) {
        targetEl.placeholder = 'example.com or 127.0.0.1';
        hintEl.textContent = 'Hostname or IP address to send one ICMP echo request to.';
      } else if (isDns) {
        targetEl.placeholder = 'example.com';
        hintEl.textContent = 'Hostname to resolve with the DNS query.';
      }
    }
    kindEl.addEventListener('change', syncKind);
    syncKind();
    body.querySelector('#mf-cancel').addEventListener('click', dismissModal);
    body.querySelector('#monitor-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (saving) return;
      const kind = kindEl.value;
      const isHttp = kind === 'http' || kind === 'https';
      const isDns = kind === 'dns';
      const isGroup = kind === 'group';
      const isPush = kind === 'push';
      const pickedMembers = [];
      body.querySelectorAll('.mf-member').forEach((cb) => {
        if (cb.checked) pickedMembers.push(Number(cb.value));
      });
      const headers = [];
      if (isHttp) {
        headersList.querySelectorAll('.header-row').forEach((row) => {
          const name = row.querySelector('.mf-header-name').value.trim();
          const value = row.querySelector('.mf-header-value').value;
          if (name) headers.push({ name, value });
        });
      }
      const payload = {
        name: body.querySelector('#mf-name').value.trim(),
        kind,
        target: (isGroup || isPush) ? '' : targetEl.value.trim(),
        port: kind === 'tcp' ? Number(body.querySelector('#mf-port').value || 0) : 0,
        interval_sec: Number(body.querySelector('#mf-interval').value || 60),
        timeout_ms: isPush ? 10000 : Number(body.querySelector('#mf-timeout').value || 10000),
        retries: Number(body.querySelector('#mf-retries').value || 0),
        push_grace_sec: Number(body.querySelector('#mf-grace').value || 0),
        enabled: body.querySelector('#mf-enabled').checked,
        method: isHttp ? body.querySelector('#mf-method').value : 'GET',
        expected_status: isHttp ? Number(body.querySelector('#mf-status').value || 0) : 0,
        keyword: (isHttp || isDns) ? body.querySelector('#mf-keyword').value : '',
        dns_type: isDns ? body.querySelector('#mf-dns-type').value : 'A',
        dns_server: isDns ? body.querySelector('#mf-dns-server').value.trim() : '',
        cert_warn_days: Number((body.querySelector('#mf-cert-warn').value || '') === '' ? 14 : body.querySelector('#mf-cert-warn').value),
        headers,
        notes: body.querySelector('#mf-notes').value,
        member_ids: isGroup ? pickedMembers : [],
      };
      saving = true;
      beginModalSave(submitBtn);
      try {
        if (isEdit) await api('/api/monitors/' + monitor.id, { method: 'PUT', body: payload });
        else await api('/api/monitors', { method: 'POST', body: payload });
        if (modalStillOpen(modalId)) {
          dismissModal();
          toast(isEdit ? 'Monitor updated' : 'Monitor created');
        }
      } catch (err) {
        if (modalStillOpen(modalId)) {
          saving = false;
          endModalSave(submitBtn);
          toast(err.message, true);
        }
      }
    });
  }

  // ---------- monitor detail ----------

  function maintenanceNotice(m) {
    if (!m.maintenance_end) return '';
    return '<p class="muted small">Maintenance · ' + esc(fmtTime(m.maintenance_start)) + ' – ' +
      esc(fmtTime(m.maintenance_end)) + (m.maintenance_message ? ' · ' + esc(m.maintenance_message) : '') + '</p>';
  }

  function availabilityStrip(days, now) {
    const today = Math.floor(now / 86400) * 86400;
    const byDay = new Map((days || []).map(d => [d.ts, d]));
    let bars = '';
    for (let i = 89; i >= 0; i--) {
      const ts = today - i * 86400;
      const d = byDay.get(ts);
      const date = new Date(ts * 1000).toISOString().slice(0, 10);
      const status = !d || !d.up && !d.down ? 'unknown' : d.down ? 'down' : 'up';
      const title = date + ' UTC · ' + (status === 'unknown' ? 'No completed checks' :
        fmtPct(100 * d.up / (d.up + d.down), d.up + d.down) + ' · ' + d.down + ' failed of ' + (d.up + d.down));
      bars += '<span class="bar ' + status + '" data-key="day-' + ts + '" title="' + attr(title) + '"></span>';
    }
    return '<div class="pub-history"><div class="bars-head"><span>90 days of availability</span><span>Today</span></div>' +
      '<div class="bars" tabindex="0" role="slider" aria-label="Daily availability in UTC" aria-valuemin="1" aria-valuemax="90" aria-valuenow="90">' + bars + '</div>' +
      '<div class="muted small day-value">Red marks days with failed checks. Gray means no data.</div></div>';
  }

  function bindDays(root) {
    root.querySelectorAll('.bars[role="slider"]').forEach(el => {
      const show = n => {
        n = Math.max(1, Math.min(90, n));
        const bar = el.children[n-1];
        if (!bar) return;
        el.querySelector('.selected')?.classList.remove('selected');
        bar.classList.add('selected');
        el.setAttribute('aria-valuenow', n);
        el.setAttribute('aria-valuetext', bar.title);
        el.nextElementSibling.textContent = bar.title;
      };
      bind(el, 'focus', () => show(Number(el.getAttribute('aria-valuenow'))));
      bind(el, 'keydown', e => {
        const n = Number(el.getAttribute('aria-valuenow'));
        const next = { ArrowLeft: n-1, ArrowDown: n-1, ArrowRight: n+1, ArrowUp: n+1, Home: 1, End: 90 }[e.key];
        if (next !== undefined) { e.preventDefault(); show(next); }
      });
      const select = e => {
        const rect = el.getBoundingClientRect();
        show(Math.floor(90 * (e.clientX - rect.left) / rect.width) + 1);
      };
      bind(el, 'pointermove', select);
      bind(el, 'click', select);
    });
  }

  function chartSvg(points, range, now) {
    const span = { '24h': 86400, '7d': 604800, '14d': 1209600 }[range];
    const step = { '24h': 300, '7d': 1800, '14d': 3600 }[range];
    const start = now - span;
    const samples = points.filter(p => p.up + p.down > 0);
    if (!samples.length) return '<p class="muted">No completed checks in this range.</p>';
    const max = Math.max(1, ...samples.map(p => p.max_ms));
    const x = t => 48 + 732 * Math.max(0, Math.min(1, (t - start) / span));
    const y = ms => 161 - 145 * ms / max;
    let svg = '<svg class="chart-svg" viewBox="0 0 800 190" role="img" aria-label="Average latency and min–max range over ' + range + '">';
    for (let i = 0; i <= 3; i++) {
      const value = max * i / 3;
      svg += '<path stroke="#bb9aa033" d="M48 ' + y(value) + 'h732"/><text fill="#bb9aa0" font-size="11" text-anchor="end" x="43" y="' + (y(value)+4) + '">' + Math.round(value) + '</text>';
    }
    let prev;
    for (const p of samples) {
      const cx = (x(p.ts) + x(p.ts + step)) / 2, cy = y(p.latency_ms);
      const color = p.down ? '#ff5069' : '#ffa2b1';
      const label = fmtTime(Math.max(start, p.ts)) + ' · avg ' + fmtMs(p.latency_ms) + ' · min ' + fmtMs(p.min_ms) + ' · max ' + fmtMs(p.max_ms) + ' · ' + p.down + ' down of ' + (p.up+p.down);
      svg += '<g><title>' + esc(label) + '</title>';
      if (p.down) svg += '<rect x="' + x(p.ts) + '" width="' + Math.max(2, x(p.ts+step)-x(p.ts)) + '" y="16" height="145" fill="#ff204566"/>';
      if (prev && p.ts - prev.ts === step) svg += '<path stroke="' + color + '" fill="none" stroke-width="1.6" d="M' + prev.cx + ' ' + prev.cy + 'L' + cx + ' ' + cy + '"/>';
      svg += '<path stroke="' + color + '" opacity=".45" d="M' + cx + ' ' + y(p.min_ms) + 'V' + y(p.max_ms) + '"/><circle cx="' + cx + '" cy="' + cy + '" r="1.6" fill="' + color + '"/></g>';
      prev = { cx, cy, ts: p.ts };
    }
    return svg + '<text x="48" y="184" font-size="12" fill="#bb9aa0">' + esc(fmtShortStamp(start)) + '</text><text text-anchor="end" x="780" y="184" font-size="12" fill="#bb9aa0">' + esc(fmtShortStamp(now)) + '</text></svg>';
  }

  let detailCache;
  let detailRequest = 0;
  async function editFromDetail(m, seq, fallback) {
    try {
      const options = await api('/api/monitors/options');
      if (seq !== state.routeSeq) return;
      state.monitors = options.monitors;
      if (fallback) openMonitorForm(m, { fallback });
      else showMonitorForm(m, location.pathname + location.search);
    } catch (err) { toast(err.message, true); }
  }

  async function loadMonitorDetail(id, opts) {
    const options = opts || {};
    const seq = options.routeSeq == null ? state.routeSeq : options.routeSeq;
    const root = viewRoot();
    if (!root) return null;
    if (!Number.isFinite(id) || id <= 0) { navigate('/monitors', { replace: true }); return null; }
    const route = parseRoute();
    const range = options.range || normalizeRange(route.query.get('range'));
    state.detailRange = range;
    const request = ++detailRequest;
    let detail, hbData, chanData, monData, chart;
    const url = '/api/monitors/' + id;
    try {
      detail = await api(url);
      if (seq !== state.routeSeq || request !== detailRequest) return null;
      const stamp = detail.monitor.last_checked_at;
      const cache = options.auto && detailCache && detailCache.id === id && detailCache.seq === seq && detailCache.range === range && Date.now() - detailCache.at < 60000 ? detailCache : null;
      const unchanged = cache && cache.stamp === stamp;
      [hbData, chart, chanData, monData] = await Promise.all([
        unchanged ? cache.hbData : api(url + '/heartbeats?range=' + range + '&limit=60'),
        unchanged ? cache.chart : api(url + '/history?range=' + range),
        cache ? cache.chanData : api('/api/notifications'),
        detail.monitor.kind === 'group' ? (cache && cache.monData || api('/api/monitors/options')) : { monitors: [] }
      ]);
      if (seq !== state.routeSeq || request !== detailRequest) return null;
      detailCache = { id, seq, stamp, range, at: cache ? cache.at : Date.now(), hbData, chart, chanData, monData };
    } catch (err) {
      if (seq !== state.routeSeq || request !== detailRequest) return null;
      if (err.status === 401) { await boot(); return null; }
      if (options.auto) {
        if (!root.querySelector('[data-sync-error]')) root.insertAdjacentHTML('afterbegin', '<p role="alert" class="form-error" data-sync-error>Refresh failed. Showing the last known result.</p>');
        return null;
      }
      morphHtml(root, '<div class="empty"><h3>Could not load monitor</h3><p>' + esc(err.message) + '</p><a class="btn" href="/monitors">Back to monitors</a></div>');
      return null;
    }
    if (seq !== state.routeSeq) return null;
    if (options.auto && hasPendingEdits(root)) return null;
    document.title = detail.monitor.name + ' — buptime';
    const m = detail.monitor;
    const allMonitors = monData.monitors || [];
    state.monitors = allMonitors;
    const stats = detail.stats || {};
    const analytics = detail.analytics || {};
    const an = analytics[range] || null;
    const links = detail.notifications || [];
    const channels = chanData.channels || [];
    const heartbeats = hbData.heartbeats || [];
    const linkMap = {};
    for (const l of links) linkMap[l.channel_id] = l;
    const ids = memberIds(m);
    const memberMap = {};
    for (const mon of allMonitors) memberMap[Number(mon.id)] = mon;
    let groupHtml = '';
    if (m.kind === 'group') {
      const rows = ids.length === 0
        ? '<p class="muted small">No member monitors selected.</p>'
        : '<div class="group-members">' + ids.map((mid) => {
            const mem = memberMap[mid];
            if (!mem) {
              return '<div class="group-member-row"><span class="muted small">Monitor #' + esc(mid) + ' is not available</span></div>';
            }
            return '<a class="group-member-row" href="/monitors/' + mem.id + '" data-key="group-member-' + attr(mem.id) + '">' +
              '<span class="picker-main"><span class="name">' + esc(mem.name) + '</span>' +
                '<span class="muted small">' + esc(kindLabel(mem.kind)) + ' · ' + esc(monitorTarget(mem)) + '</span></span>' +
              statusPill(mem.last_status) +
            '</a>';
          }).join('') + '</div>';
      groupHtml = '<section class="card glass">' +
        '<div class="row" style="justify-content:space-between;margin-bottom:10px">' +
          '<h2 class="section-title" style="margin:0">Group members</h2>' +
          '<span class="muted small">' + ids.length + ' monitor' + (ids.length === 1 ? '' : 's') + '</span>' +
        '</div>' + rows +
      '</section>';
    }
    let pushHtml = '';
    if (m.kind === 'push') {
      const tokenPath = m.push_url || (m.push_token ? '/api/push/' + m.push_token : '');
      const fullUrl = tokenPath ? ((location.origin && location.origin !== 'null' ? location.origin : '') + tokenPath) : '';
      const grace = Number(m.push_grace_sec) || 0;
      const lastHeartbeat = Number(m.push_last_heartbeat_at) > 0 ? fmtRelative(m.push_last_heartbeat_at) : 'never';
      pushHtml = '<section class="card glass push-card" aria-labelledby="md-push-title">' +
        '<div class="row" style="justify-content:space-between;margin-bottom:6px">' +
          '<h2 class="section-title" id="md-push-title" style="margin:0">Heartbeat endpoint</h2>' +
          '<span class="pill pending">SECRET</span>' +
        '</div>' +
        '<p class="muted small">Have your scheduled job send an HTTP <span class="mono">POST</span> to this URL on each run. buptime expects a heartbeat at least every ' + esc(m.interval_sec) + 's' +
          (grace > 0 ? ' plus a ' + esc(grace) + 's grace period' : '') + '. Missing it triggers the normal down incident and alerts; the next valid heartbeat recovers the monitor.</p>' +
        (fullUrl
          ? '<div class="push-url-row"><code class="push-url" id="md-push-url">' + esc(fullUrl) + '</code>' +
            '<button class="btn sm" id="md-copy-push" type="button">Copy URL</button></div>'
          : '<p class="form-error">No push token is available for this monitor.</p>') +
        '<div class="row" style="margin-top:10px">' +
          '<button class="btn ghost sm" id="md-rotate-push" type="button">Regenerate token</button>' +
          '<span class="muted small">Last heartbeat: ' + esc(lastHeartbeat) + '</span>' +
        '</div>' +
        '<p class="muted small" style="margin:10px 0 0">Anyone with this URL can send heartbeats. Keep it secret, use HTTPS when jobs run over a network, and regenerate it if it may have leaked. The token is stored in SQLite and returned only on authenticated admin requests.</p>' +
      '</section>';
    }
    let certHtml = '';
    const usesTls = m.kind === 'https' || /^https:\/\//i.test(String(m.target || ''));
    if (usesTls) {
      const cs = String(m.cert_expiry_state || 'unavailable');
      const rawDays = m.cert_days_remaining;
      const days = rawDays == null ? null : Number(rawDays);
      const certPill = cs === 'expired'
        ? '<span class="pill down">EXPIRED</span>'
        : cs === 'warning'
          ? '<span class="pill warn">WARNING</span>'
          : cs === 'valid'
            ? '<span class="pill up">VALID</span>'
            : '<span class="pill badge">UNAVAILABLE</span>';
      let certDetail = '<span class="muted small">No certificate expiry collected yet. Reachable HTTPS probes report the leaf certificate expiry; unreachable probes keep the last known value.</span>';
      if (cs !== 'unavailable' && Number(m.cert_not_after) > 0) {
        const dayWord = days != null && Math.abs(days) === 1 ? 'day' : 'days';
        const daysText = days == null || !Number.isFinite(days)
          ? 'days remaining unavailable'
          : days < 0
            ? 'expired ' + esc(Math.abs(days)) + ' ' + dayWord + ' ago'
            : esc(days) + ' ' + dayWord + ' remaining';
        certDetail = 'Expires ' + esc(fmtTime(m.cert_not_after)) + ' · ' + daysText;
      }
      const warnDays = Number.isFinite(Number(m.cert_warn_days)) ? Number(m.cert_warn_days) : 14;
      certHtml = '<section class="card glass cert-card" aria-labelledby="md-cert-title">' +
        '<div class="row" style="justify-content:space-between;margin-bottom:6px">' +
          '<h2 class="section-title" id="md-cert-title" style="margin:0">TLS certificate</h2>' + certPill +
        '</div>' +
        '<p class="muted small" style="margin:0">' + certDetail + '</p>' +
        '<p class="muted small" style="margin:6px 0 0">Warning threshold: ' + esc(warnDays) + ' day' + (warnDays === 1 ? '' : 's') + '. Certificate alerts use channels with “on down” enabled.</p>' +
      '</section>';
    }
    let analyticsHtml = '';
    if (an) {
      const sel = stats[range] || {};
      const slowest = Array.isArray(an.slowest_checks) ? an.slowest_checks : [];
      const tile = (k, v, cls) => '<div class="analytics-tile' + (cls ? ' ' + cls : '') + '"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div></div>';
      const outages = Number(an.outages || 0) + (Number(an.ongoing_outages || 0) ? ' (' + Number(an.ongoing_outages) + ' ongoing)' : '');
      analyticsHtml = '<section class="card glass" aria-labelledby="md-analytics-title">' +
        '<div class="row" style="justify-content:space-between;margin-bottom:4px">' +
          '<h2 class="section-title" id="md-analytics-title" style="margin:0">Monitoring analytics</h2>' +
          '<span class="muted small">Last ' + esc(range) + '</span>' +
        '</div>' +
        '<div class="analytics-grid">' +
          tile('Completed checks', String(an.completed_checks || 0)) +
          tile('Failed checks', String(an.failed_checks || 0), Number(an.failed_checks || 0) > 0 ? 'bad' : '') +
          tile('Pending checks', String(an.pending_checks || 0)) +
          tile('Failure rate', fmtNullablePct(an.failure_rate_pct)) +
          tile('Pending rate', fmtNullablePct(an.pending_rate_pct)) +
          tile('Latency samples', String(an.latency_samples || 0)) +
          tile('Outages', outages) +
          tile('Downtime', fmtDuration(an.downtime_sec)) +
          tile('Longest outage', fmtDuration(an.longest_outage_sec)) +
        '</div>' +
        '<div class="analytics-grid analytics-pcts" aria-label="Latency distribution">' +
          tile('p50', fmtMs(sel.p50_ms)) +
          tile('p90', fmtMs(sel.p90_ms)) +
          tile('p95', fmtMs(sel.p95_ms)) +
          tile('p99', fmtMs(sel.p99_ms)) +
        '</div>' +
        '<h3 class="section-title" style="margin:14px 0 8px;font-size:.9rem">Slowest completed checks</h3>' +
        (slowest.length === 0
          ? '<p class="muted small">No completed checks in this range.</p>'
          : '<div class="table-wrap"><table><thead><tr><th scope="col">Time</th><th scope="col">Status</th><th scope="col">Latency</th><th scope="col">Code</th></tr></thead><tbody>' +
            slowest.map((h) =>
              '<tr><td class="muted small">' + esc(fmtTime(h.ts)) + '</td><td>' + statusPill(h.status) + '</td><td>' + esc(fmtMs(h.latency_ms)) + '</td><td class="mono">' + (h.status_code ? esc(h.status_code) : '—') + '</td></tr>'
            ).join('') +
            '</tbody></table></div>') +
        '<p class="muted small">Pending checks are excluded from uptime, failure rate and latency. Percentiles use retained raw completed checks, so pruning can show fewer samples than total checks. Missing values display as —.</p>' +
      '</section>';
    }
    let html =
      '<div class="row" style="margin-bottom:12px"><a class="navlink" href="/monitors">← All monitors</a></div>' +
      '<div class="detail-head">' +
        '<div><h1 style="margin:0 0 4px">' + esc(m.name) + ' ' + statusPill(dashMonitorState(m, Math.floor(Date.now()/1000)).key) + ' <span class="kind-badge">' + esc(kindLabel(m.kind)) + '</span></h1>' +
          '<div class="muted small mono">' + esc(monitorTarget(m)) + '</div>' +
          '<div class="muted small" style="margin-top:4px">' +
            (m.kind === 'group'
              ? 'Aggregates ' + ids.length + ' monitor' + (ids.length === 1 ? '' : 's') + ' · down if any member is down'
              : m.kind === 'push'
                ? 'Heartbeat every ' + esc(m.interval_sec) + 's' + (Number(m.push_grace_sec) > 0 ? ' + ' + esc(m.push_grace_sec) + 's grace' : '') + ' · retries ' + esc(m.retries) +
                  ' · last heartbeat ' + esc(Number(m.push_last_heartbeat_at) > 0 ? fmtRelative(m.push_last_heartbeat_at) : 'never')
                : 'Every ' + esc(m.interval_sec) + 's · timeout ' + esc(m.timeout_ms) + 'ms · retries ' + esc(m.retries) +
                  (m.kind === 'dns' ? ' · record ' + esc((m.dns_type || 'A').toUpperCase()) + (m.dns_server ? ' · resolver ' + esc(m.dns_server) : ' · system resolver') : '') +
                  (m.keyword ? (m.kind === 'dns' ? ' · expected answer "' : ' · keyword "') + esc(m.keyword) + '"' : '') + (m.expected_status ? ' · expect HTTP ' + esc(m.expected_status) : '')) +
            ' · last checked ' + esc(fmtRelative(m.last_checked_at)) + '</div>' +
          (m.notes ? '<p class="muted small" style="white-space:pre-wrap;margin:8px 0 0">' + esc(m.notes) + '</p>' : '') +
        '</div>' +
        '<div class="row">' +
          (!m.enabled || m.kind === 'group' || m.kind === 'push' ? '' : '<button class="btn ghost" id="md-check">Check now</button>') +
          '<button class="btn" id="md-maintenance">' + (detail.maintenance_end ? 'Cancel maintenance' : 'Maintenance') + '</button>' +
          '<button class="btn" id="md-silence">' + (detail.silence_end ? 'Cancel silence' : 'Silence alerts') + '</button>' +
          '<button class="btn" id="md-edit">Edit</button>' +
          '<button class="btn danger" id="md-delete">Delete</button>' +
        '</div>' +
      '</div>' +
      maintenanceNotice(detail) +
      (detail.silence_end ? '<p class="muted">Alerts silenced from ' + esc(fmtTime(detail.silence_start)) + ' until ' + esc(fmtTime(detail.silence_end)) + '</p>' : '') +
      groupHtml +
      pushHtml +
      certHtml +
      ((detail.incidents || []).length ? '<section class="card glass"><h2 class="section-title">Incidents</h2>' +
        detail.incidents.slice(0, 5).map(i => '<div class="incident-row ' + (i.end ? 'resolved' : 'ongoing') + '">' +
          '<div class="incident-main">' + esc(fmtShortStamp(i.start)) + ' · ' + esc(fmtDuration((i.end || Math.floor(Date.now()/1000)) - i.start)) +
          (i.end ? ' · Resolved ' + esc(fmtShortStamp(i.end)) : ' · Recovery unconfirmed') + '</div>' +
          (i.acknowledged_at ? '<span class="muted small">Acknowledged ' + esc(fmtShortStamp(i.acknowledged_at)) + '</span>' :
            i.end ? '' : '<button class="btn sm" data-ack="' + i.id + '">Acknowledge</button>') + '</div>').join('') + '</section>' : '') +
      '<div class="stat-grid">';
    for (const statRange of ['24h', '7d', '14d']) {
      const s = stats[statRange] || { uptime_pct: 100, samples: 0, avg_ms: 0, min_ms: 0, max_ms: 0, up: 0, down: 0, pending: 0, latency_samples: 0, p50_ms: null, p90_ms: null, p95_ms: null, p99_ms: null };
      const hasPercentiles = Number(s.latency_samples) > 0;
      html += '<div class="stat-box"><h4>Last ' + statRange + '</h4>' +
        '<div class="big">' + fmtPct(s.uptime_pct, s.up + s.down) + ' <span class="muted small" style="font-weight:500">uptime</span></div>' +
        '<div class="sub">' + esc(s.up) + ' up · ' + esc(s.down) + ' down' + (s.pending ? ' · ' + esc(s.pending) + ' pending' : '') + '</div>' +
        '<div class="sub">avg ' + fmtMs(s.avg_ms) + ' · min ' + fmtMs(s.min_ms) + ' · max ' + fmtMs(s.max_ms) + '</div>' +
        '<div class="sub">' + (hasPercentiles
          ? 'p50 ' + fmtMs(s.p50_ms) + ' · p90 ' + fmtMs(s.p90_ms) + ' · p95 ' + fmtMs(s.p95_ms) + ' · p99 ' + fmtMs(s.p99_ms)
          : 'Percentiles unavailable (no retained completed checks)') + '</div></div>';
    }
    html += '</div>' +
      '<section class="card glass">' +
        '<div class="row" style="justify-content:space-between;margin-bottom:10px">' +
          '<h2 class="section-title" style="margin:0">Latency</h2>' +
          '<div class="seg" role="group" aria-label="Time range">' +
            ['24h', '7d', '14d'].map((r) => '<button type="button" data-range="' + r + '" class="' + (state.detailRange === r ? 'active' : '') + '">' + r + '</button>').join('') +
          '</div>' +
        '</div>' +
        '<div class="chart-wrap">' + chartSvg(chart.points, range, Math.floor(Date.now()/1000)) + '</div>' +
        '<div class="chart-legend"><span><span class="legend-dot" style="background:#ff5573"></span>mean and min–max (ms)</span><span><span class="legend-dot" style="background:#ff4d6d"></span>interval with failures</span><span>' + chart.points.length + ' populated intervals</span></div>' +
      '</section>' +
      analyticsHtml +
      '<section class="card glass">' +
        '<h2 class="section-title">Availability</h2>' +
        availabilityStrip(detail.days, Math.floor(Date.now()/1000)) +
        '<p class="muted small">' + (detail.days || []).filter(d => d.up + d.down > 0).length + ' days with completed checks in the last year · ' +
          (detail.days || []).filter(d => d.down > 0).length + ' days with failures</p>' +
      '</section><section class="card glass">' +
        '<div class="row" style="justify-content:space-between;margin-bottom:12px"><h2 class="section-title" style="margin:0">Notifications for this monitor</h2><button class="btn sm" id="md-policy">Alert rules</button></div>' +
        (channels.length === 0
          ? '<p class="muted small">No notification channels configured yet. Create one in <a href="/notifications">Notifications</a>.</p>'
          : '<div class="notify-assoc" id="md-notify">' + channels.map((ch) => {
              const link = linkMap[ch.id] || { on_down: false, on_up: false };
              return '<div class="notify-assoc-row" data-key="assoc-' + attr(ch.id) + '" data-ch="' + ch.id + '">' +
                '<label class="checkbox-line"><input type="checkbox" class="nc-enabled"' + (link.on_down || link.on_up ? ' checked' : '') + '> <span class="name">' + esc(ch.name) + '</span></label>' +
                '<span class="kind-badge">' + esc(ch.kind) + '</span>' +
                '<label class="checkbox-line small"><input type="checkbox" class="nc-down"' + (link.on_down ? ' checked' : '') + '> on down</label>' +
                '<label class="checkbox-line small"><input type="checkbox" class="nc-up"' + (link.on_up ? ' checked' : '') + '> on up</label>' +
              '</div>';
            }).join('') + '</div>' +
            '<div class="row" style="margin-top:12px"><button class="btn primary sm" id="md-notify-save" type="button">Save associations</button></div>') +
      '</section>' +
      '<section class="card glass">' +
        '<h2 class="section-title">Recent heartbeats</h2>' +
        '<div class="table-wrap"><table><thead><tr><th>Time</th><th>Status</th><th>Latency</th><th>Code</th><th>Message</th></tr></thead><tbody>' +
        (heartbeats.length === 0 ? '<tr><td colspan="5" class="muted">No heartbeats yet. Click “Check now” or wait for the scheduler.</td></tr>' :
          heartbeats.slice().reverse().slice(0, 60).map((h) =>
            '<tr><td class="muted small">' + esc(fmtTime(h.ts)) + '</td><td>' + statusPill(h.status) + '</td><td>' + esc(fmtMs(h.latency_ms)) + '</td><td class="mono">' + (h.status_code ? esc(h.status_code) : '—') + '</td><td class="small">' + esc(h.message || '') + '</td></tr>'
          ).join('')) +
        '</tbody></table></div>' +
      '</section>';
    morphHtml(root, html);
    root.querySelectorAll('[data-ack]').forEach(b => bind(b, 'click', async () => {
      try {
        await api('/api/incidents/acknowledge?id=' + b.dataset.ack, { method: 'POST' });
        if (seq === state.routeSeq) await loadMonitorDetail(id, { routeSeq: seq, auto: true });
      } catch (err) { toast(err.message, true); }
    }));
    bindDays(root);
    bind(document.getElementById('md-copy-push'), 'click', async () => {
      const el = document.getElementById('md-push-url');
      const text = el ? (el.textContent || '') : '';
      if (!text) return;
      let copied = false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch (_) {}
      if (!copied) {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          copied = document.execCommand('copy');
          ta.remove();
        } catch (_) { copied = false; }
      }
      toast(copied ? 'Push URL copied' : 'Could not copy push URL', !copied);
    });
    bind(document.getElementById('md-rotate-push'), 'click', async () => {
      if (!confirm('Regenerate this push token? The old push URL will stop working immediately.')) return;
      try {
        await api(url + '/push/rotate', { method: 'POST' });
        toast('Push token regenerated');
        if (seq === state.routeSeq) await loadMonitorDetail(id, { routeSeq: seq });
      } catch (err) { toast(err.message, true); }
    });
    bind(document.getElementById('md-policy'), 'click', async () => {
      try {
        const { monitors } = await api('/api/monitors/options');
        if (seq !== state.routeSeq || state.modal) return;
        const rule = detail.policy || {};
        const choices = (items, selected) => '<option value="0">None</option>' +
          items.map(item => '<option value="' + Number(item.id) + '"' +
            (item.id === selected ? ' selected' : '') + '>' + esc(item.name) + '</option>').join('');
        const panel = openModal('Alert rules', '<form id="policy-form">' +
          '<div class="field"><label for="dependency">Only alert when this monitor is up</label>' +
          '<select id="dependency">' + choices(monitors.filter(x => x.id !== m.id), rule.dependency) + '</select>' +
          '<span class="hint">Checks and incident recording continue during dependency outages.</span></div>' +
          '<div class="field"><label for="channel">Escalate unacknowledged incidents to</label>' +
          '<select id="channel">' + choices(channels, rule.channel) + '</select></div>' +
          '<div class="field"><label for="delay_sec">Escalation delay in seconds</label>' +
          '<input type="number" id="delay_sec" min="1" max="604800" required value="' + (rule.delay_sec || 900) + '"></div>' +
          '<div class="field"><label for="cooldown_sec">Repeat outage cooldown in seconds</label>' +
          '<input type="number" id="cooldown_sec" min="0" max="604800" required value="' + (rule.cooldown_sec || 0) + '">' +
          '<span class="hint">Suppress repeated down alerts and summarize them on recovery. Zero disables this rule.</span></div>' +
          '<div class="modal-actions"><button type="submit" class="btn primary">Save rules</button></div></form>',
          { fallback: location.pathname + location.search });
        const form = panel.querySelector('form');
        const value = key => Number(form.querySelector('#' + key).value);
        const sync = () => { form.querySelector('#delay_sec').disabled = !value('channel'); };
        bind(form.querySelector('#channel'), 'change', sync);
        sync();
        bind(form, 'submit', async event => {
          event.preventDefault();
          const channel = value('channel');
          const body = { channel, dependency: value('dependency'), delay_sec: channel ? value('delay_sec') : 0, cooldown_sec: value('cooldown_sec') };
          try {
            await api(url + '/policy', { method: 'POST', body });
            if (panel.isConnected) dismissModal();
            toast('Alert rules saved');
          } catch (err) { toast(err.message, true); }
        });
      } catch (err) { toast(err.message, true); }
    });
    for (const kind of ['silence', 'maintenance']) {
      bind(document.getElementById('md-' + kind), 'click', async () => {
        const maintenance = kind === 'maintenance';
        const title = maintenance ? 'Schedule maintenance' : 'Silence alerts';
        async function saveWindow(body) {
          try {
            await api(url + '/' + kind, { method: 'POST', body });
            if (seq !== state.routeSeq) return;
            if (body.end && state.modal) dismissModal();
            else await loadMonitorDetail(id, { routeSeq: seq });
            toast(body.end ? 'Schedule saved' : 'Schedule cancelled');
          } catch (err) { toast(err.message, true); }
        }
        if (detail[kind + '_end']) return saveWindow({ end: 0 });
        const panel = openModal(title, '<form id="silence-form">' +
          '<p>Checks and incident recording continue. Only new alerts for this monitor are muted. Existing deliveries and parent groups are unaffected.</p>' +
          (maintenance ? '<div class="field"><label for="maintenance-message">Public maintenance notice</label><textarea maxlength="250" id="maintenance-message"></textarea><span class="hint">Shown on public pages. Availability still reflects actual checks.</span></div>' : '') +
          '<div class="field"><label for="silence-start">Start in local time (blank for now)</label><input id="silence-start" type="datetime-local"></div>' +
          '<div class="field"><label for="silence-duration">Duration</label><select id="silence-duration"><option value="900">15 minutes</option><option selected value="3600">1 hour</option><option value="14400">4 hours</option><option value="86400">24 hours</option></select></div>' +
          '<div class="modal-actions"><button class="btn primary" type="submit">' + title + '</button></div></form>', { fallback: location.pathname + location.search });
        bind(panel.querySelector('form'), 'submit', e => {
          e.preventDefault();
          const value = panel.querySelector('#silence-start').value;
          const start = Math.floor((value ? new Date(value).getTime() : Date.now()) / 1000);
          saveWindow({ start, end: start + Number(panel.querySelector('select').value), message: maintenance ? panel.querySelector('textarea').value : '' });
        });
      });
    }
    const checkBtn = document.getElementById('md-check');
    bind(checkBtn, 'click', () => probeNow(id));
    bind(document.getElementById('md-edit'), 'click', () => editFromDetail(m, seq));
    bind(document.getElementById('md-delete'), 'click', () => deleteMonitor(id, { navigate: true }));
    root.querySelectorAll('[data-range]').forEach((b) => bind(b, 'click', () => {
      const next = b.dataset.range;
      if (next === range) return;
      const url = '/monitors/' + id + '?range=' + encodeURIComponent(next);
      history.replaceState({ buptime: true }, '', url);
      loadMonitorDetail(id, { range: next, routeSeq: seq });
    }));
    const saveBtn = document.getElementById('md-notify-save');
    bind(saveBtn, 'click', async () => {
      const rows = [];
      root.querySelectorAll('#md-notify .notify-assoc-row').forEach((row) => {
        const enabled = row.querySelector('.nc-enabled').checked;
        const onDown = enabled && row.querySelector('.nc-down').checked;
        const onUp = enabled && row.querySelector('.nc-up').checked;
        if (onDown || onUp) rows.push({ channel_id: Number(row.dataset.ch), on_down: onDown, on_up: onUp });
      });
      try {
        await api('/api/monitors/' + id + '/notifications', { method: 'PUT', body: { channels: rows } });
        toast('Associations saved');
        loadMonitorDetail(id, { routeSeq: seq });
      } catch (err) { toast(err.message, true); }
    });
    startPolling(() => loadMonitorDetail(id, { auto: true }), 10000, 'monitor-detail:' + id);
    return m;
  }

  // ---------- notifications ----------
  async function loadNotifications(routeSeq, options) {
    const seq = routeSeq == null ? state.routeSeq : routeSeq;
    const opts = options || {};
    const root = viewRoot();
    if (!root) return false;
    let chData, evData, monData;
    try {
      const results = await Promise.all([
        api('/api/notifications'),
        api('/api/notifications/events?limit=50'),
        api('/api/monitors/options')
      ]);
      chData = results[0]; evData = results[1]; monData = results[2];
    } catch (err) {
      if (seq !== state.routeSeq) return false;
      if (err.status === 401) { await boot(); return false; }
      if (opts.auto) return false;
      morphHtml(root, '<div class="empty"><h3>Error</h3><p>' + esc(err.message) + '</p></div>');
      return false;
    }
    if (seq !== state.routeSeq) return false;
    if (opts.auto && hasPendingEdits(root)) return false;
    document.title = 'Notifications — buptime';
    state.channels = withoutPending(chData.channels || [], state.pendingDeletes.channels);
    state.deliveries = evData.deliveries || [];
    state.events = (evData.events || []).filter((ev) => !state.pendingDeletes.channels.has(Number(ev.channel_id)));
    state.monitors = withoutPending(monData.monitors || [], state.pendingDeletes.monitors);
    renderNotificationsView(root);
    startPolling(() => loadNotifications(null, { auto: true }), 15000, 'notifications');
    return true;
  }

  function renderNotificationsView(root) {
    const chNames = {}; (state.channels || []).forEach((c) => { chNames[c.id] = c.name; });
    const monNames = {}; (state.monitors || []).forEach((m) => { monNames[m.id] = m.name; });
    let html =
      '<div class="page-head"><div><h1>Notifications</h1><p class="subtitle">Alert on state transitions through Discord, ntfy or a generic webhook.</p></div>' +
      '<button class="btn primary" id="add-channel-btn" type="button">+ Add channel</button></div>';
    if (state.channels.length === 0) {
      html += '<div class="empty"><h3>No notification channels</h3><p>Connect Discord, ntfy (first-class for homelab) or any webhook endpoint.</p><button class="btn primary" id="empty-channel-btn" type="button">+ Add channel</button></div>';
    } else {
      for (const ch of state.channels) {
        const cfg = ch.config || {};
        let summary = '';
        if (ch.kind === 'discord') summary = 'Webhook ' + (cfg.webhook_url || '') + (cfg.username ? ' · as ' + cfg.username : '') + (cfg.embed ? ' · embed' : '');
        else if (ch.kind === 'ntfy') summary = (cfg.server_url || '') + '/' + (cfg.topic || '') + ' · priority ' + (cfg.priority || 3);
        else if (ch.kind === 'webhook') summary = (cfg.method || 'POST') + ' ' + (cfg.url || '');
        html += '<div class="channel-row" data-key="channel-' + attr(ch.id) + '">' +
          '<div style="min-width:0"><div class="row" style="gap:8px"><strong>' + esc(ch.name) + '</strong><span class="kind-badge">' + esc(ch.kind) + '</span>' + (ch.enabled ? '<span class="pill up">enabled</span>' : '<span class="pill pending">disabled</span>') + '</div>' +
          '<div class="muted small mono" style="margin-top:4px;word-break:break-all">' + esc(summary) + '</div></div>' +
          '<div class="row">' +
            '<button class="btn sm" data-action="test" data-id="' + ch.id + '">Test</button>' +
            '<button class="btn sm ghost" data-action="edit" data-id="' + ch.id + '">Edit</button>' +
            '<button class="btn sm ghost" data-action="delete" data-id="' + ch.id + '">Delete</button>' +
          '</div></div>';
      }
    }
    if (state.deliveries?.length) {
      html += '<section class="card glass" style="margin-top:20px"><h2 class="section-title">Delivery queue</h2>' +
        state.deliveries.map(job => {
          const label = job.state === 'dead' ? 'Failed' : job.state === 'in_flight' ? 'Sending' : 'Scheduled ' + fmtTime(job.next_attempt_at);
          const canRetry = job.state === 'dead' && monNames[job.monitor_id] && state.channels.some(ch => ch.id === job.channel_id && ch.enabled);
          return '<div class="channel-row" data-key="job-' + job.id + '"><div><strong>' +
            esc(monNames[job.monitor_id] || 'Deleted monitor') + ' · ' + esc(job.event) + ' → ' + esc(chNames[job.channel_id] || 'Deleted channel') + '</strong>' +
            '<div class="muted small">' + esc(fmtTime(job.event_ts)) + ' · ' + esc(label) + ' · Attempts ' + job.attempts +
            (job.last_error ? ' · ' + esc(job.last_error) : '') + '</div></div>' +
            (canRetry ? '<button class="btn sm" data-retry="' + job.id + '">Retry</button>' : '') + '</div>';
        }).join('') + '</section>';
    }
    html += '<section class="card glass" style="margin-top:20px"><h2 class="section-title">Recent delivery attempts</h2>' +
      '<div class="table-wrap"><table><thead><tr><th>Time</th><th>Channel</th><th>Monitor</th><th>Event</th><th>Result</th><th>Error</th></tr></thead><tbody>' +
      (state.events.length === 0 ? '<tr><td colspan="6" class="muted">No notification attempts logged yet.</td></tr>' :
        state.events.map((ev) =>
          '<tr><td class="muted small">' + esc(fmtTime(ev.created_at)) + '</td>' +
          '<td class="small">' + esc(chNames[ev.channel_id] || ('#' + ev.channel_id)) + '</td>' +
          '<td class="small">' + (ev.monitor_id ? esc(monNames[ev.monitor_id] || ('#' + ev.monitor_id)) : '—') + '</td>' +
          '<td><span class="pill badge">' + esc(ev.event) + '</span></td>' +
          '<td>' + (ev.ok ? '<span class="pill up">sent</span>' : '<span class="pill down">failed</span>') + '</td>' +
          '<td class="small">' + esc(ev.error || '') + '</td></tr>'
        ).join('')) +
      '</tbody></table></div></section>';
    morphHtml(root, html);
    root.querySelectorAll('[data-retry]').forEach(b => bind(b, 'click', async () => {
      if (!confirm('Send this historical alert again using the current channel configuration?')) return;
      const seq = state.routeSeq;
      b.disabled = true;
      try {
        await api('/api/notifications/retry?id=' + b.dataset.retry, { method: 'POST' });
        if (seq === state.routeSeq) await loadNotifications(seq);
      } catch (err) { toast(err.message, true); }
      finally { b.disabled = false; }
    }));
    bind(document.getElementById('add-channel-btn'), 'click', () => showChannelForm(null, '/notifications'));
    bind(document.getElementById('empty-channel-btn'), 'click', () => showChannelForm(null, '/notifications'));
    root.querySelectorAll('[data-action="test"]').forEach((b) => bind(b, 'click', async () => {
      b.disabled = true;
      try {
        const res = await api('/api/notifications/' + b.dataset.id + '/test', { method: 'POST' });
        if (res.ok) toast('Test notification sent');
        else toast('Test failed: ' + (res.error || 'unknown error'), true);
        await loadNotifications();
      } catch (err) { toast(err.message, true); b.disabled = false; }
    }));
    root.querySelectorAll('[data-action="edit"]').forEach((b) => bind(b, 'click', () => {
      const ch = state.channels.find((c) => String(c.id) === b.dataset.id);
      if (ch) showChannelForm(ch, '/notifications');
    }));
    root.querySelectorAll('[data-action="delete"]').forEach((b) => bind(b, 'click', () => deleteChannel(b.dataset.id)));
  }

  function deleteChannel(id) {
    if (!confirm('Delete this notification channel?')) return;
    const idNum = Number(id);
    const pending = state.pendingDeletes.channels;
    if (pending.has(idNum)) return;
    pending.add(idNum);
    state.channels = (state.channels || []).filter((c) => Number(c.id) !== idNum);
    state.events = (state.events || []).filter((ev) => Number(ev.channel_id) !== idNum);
    toast('Channel deleted');
    const root = viewRoot();
    if (root && parseRoute().path === '/notifications') renderNotificationsView(root);
    api('/api/notifications/' + idNum, { method: 'DELETE', keepalive: true }).then(() => {
      pending.delete(idNum);
    }).catch((err) => {
      pending.delete(idNum);
      if (err && err.status === 404) return;
      toast('Delete failed: ' + err.message, true);
      if (parseRoute().path === '/notifications') loadNotifications();
    });
  }

  function channelConfigFields(kind, cfg) {
    const c = cfg || {};
    if (kind === 'discord') {
      return '<div class="field"><label for="cf-webhook">Discord webhook URL</label><input id="cf-webhook" type="text" required placeholder="https://discord.com/api/webhooks/..." value="' + attr(c.webhook_url || '') + '">' +
        '<span class="hint">Use the webhook URL from Discord channel settings → Integrations.</span></div>' +
        '<div class="grid-2"><div class="field"><label for="cf-username">Username override</label><input id="cf-username" type="text" value="' + attr(c.username || '') + '"></div>' +
        '<div class="field"><label for="cf-avatar">Avatar URL</label><input id="cf-avatar" type="text" value="' + attr(c.avatar_url || '') + '"></div></div>' +
        '<div class="field"><label for="cf-message">Message template (optional)</label><input id="cf-message" type="text" placeholder="{{text}}" value="' + attr(c.message || '') + '"><span class="hint">Placeholders: {{event}} {{monitor}} {{status}} {{message}} {{latency_ms}} {{timestamp}} {{text}}</span></div>' +
        '<label class="checkbox-line"><input id="cf-embed" type="checkbox"' + (c.embed ? ' checked' : '') + '> Send as rich embed</label>';
    }
    if (kind === 'ntfy') {
      return '<div class="grid-2"><div class="field"><label for="cf-server">Server URL</label><input id="cf-server" type="text" required value="' + attr(c.server_url || 'https://ntfy.sh') + '"></div>' +
        '<div class="field"><label for="cf-topic">Topic</label><input id="cf-topic" type="text" required placeholder="buptime-alerts" value="' + attr(c.topic || '') + '"></div></div>' +
        '<div class="field"><label for="cf-token">Access token (optional)</label><input id="cf-token" type="password" autocomplete="off" value="' + attr(c.token || '') + '"></div>' +
        '<div class="grid-2"><div class="field"><label for="cf-nt-user">Basic auth username (optional)</label><input id="cf-nt-user" type="text" value="' + attr(c.username || '') + '"></div>' +
        '<div class="field"><label for="cf-nt-pass">Basic auth password (optional)</label><input id="cf-nt-pass" type="password" autocomplete="off" value="' + attr(c.password || '') + '"></div></div>' +
        '<div class="grid-3"><div class="field"><label for="cf-priority">Priority (1–5)</label><input id="cf-priority" type="number" min="1" max="5" value="' + attr(c.priority || 3) + '"></div>' +
        '<div class="field"><label for="cf-tags">Tags</label><input id="cf-tags" type="text" placeholder="rotating_light" value="' + attr(c.tags || '') + '"></div>' +
        '<div class="field"><label for="cf-click">Click URL</label><input id="cf-click" type="text" value="' + attr(c.click || '') + '"></div></div>' +
        '<div class="field"><label for="cf-title">Title template (optional)</label><input id="cf-title" type="text" placeholder="{{event}} {{monitor}}" value="' + attr(c.title || '') + '"></div>';
    }
    let headersText = '';
    if (c.headers && typeof c.headers === 'object') {
      headersText = Object.keys(c.headers).map((k) => k + ': ' + c.headers[k]).join('\n');
    }
    return '<div class="field"><label for="cf-url">Webhook URL</label><input id="cf-url" type="text" required placeholder="https://example.com/hook" value="' + attr(c.url || '') + '"></div>' +
      '<div class="grid-2"><div class="field"><label for="cf-method">Method</label><select id="cf-method">' +
        ['POST', 'PUT', 'PATCH', 'GET'].map((m) => '<option value="' + m + '"' + (String(c.method || 'POST').toUpperCase() === m ? ' selected' : '') + '>' + m + '</option>').join('') +
      '</select></div><div class="field"><label for="cf-content-type">Content-Type (optional)</label><input id="cf-content-type" type="text" placeholder="application/json" value="' + attr(c.content_type || '') + '"></div></div>' +
      '<div class="field"><label for="cf-headers">Headers (one per line, Name: value)</label><textarea id="cf-headers" placeholder="Authorization: Bearer ...">' + esc(headersText) + '</textarea></div>' +
      '<div class="field"><label for="cf-template">JSON/text body template (optional)</label><textarea id="cf-template" placeholder=\'{"event":"{{event}}","monitor":"{{monitor}}"}\'>' + esc(c.body_template || '') + '</textarea>' +
        '<span class="hint">Leave empty for the default JSON payload. Placeholders: {{event}} {{monitor}} {{monitor_id}} {{status}} {{message}} {{latency_ms}} {{timestamp}} {{text}}</span></div>';
  }

  function readChannelConfig(kind, body) {
    if (kind === 'discord') {
      return {
        webhook_url: body.querySelector('#cf-webhook').value.trim(),
        username: body.querySelector('#cf-username').value.trim(),
        avatar_url: body.querySelector('#cf-avatar').value.trim(),
        message: body.querySelector('#cf-message').value,
        embed: body.querySelector('#cf-embed').checked,
      };
    }
    if (kind === 'ntfy') {
      return {
        server_url: body.querySelector('#cf-server').value.trim(),
        topic: body.querySelector('#cf-topic').value.trim(),
        token: body.querySelector('#cf-token').value,
        username: body.querySelector('#cf-nt-user').value,
        password: body.querySelector('#cf-nt-pass').value,
        priority: Number(body.querySelector('#cf-priority').value || 3),
        tags: body.querySelector('#cf-tags').value.trim(),
        click: body.querySelector('#cf-click').value.trim(),
        title: body.querySelector('#cf-title').value,
      };
    }
    const headers = {};
    const rawHeaders = body.querySelector('#cf-headers').value || '';
    for (const line of rawHeaders.split('\n')) {
      const idx = line.indexOf(':');
      if (idx > 0) {
        const k = line.slice(0, idx).trim();
        const v = line.slice(idx + 1).trim();
        if (k) headers[k] = v;
      }
    }
    return {
      url: body.querySelector('#cf-url').value.trim(),
      method: body.querySelector('#cf-method').value,
      content_type: body.querySelector('#cf-content-type').value.trim(),
      headers,
      body_template: body.querySelector('#cf-template').value,
    };
  }

  function showChannelForm(channel, baseUrl) {
    const base = baseUrl || '/notifications';
    const modalPath = channel ? '/notifications/' + channel.id + '/edit' : '/notifications/new';
    openModalRoute(modalPath, base, () => openChannelForm(channel, { fallback: base }));
  }
  function openChannelForm(channel, modalOpts) {
    const ch = channel || { name: '', kind: 'ntfy', enabled: true, config: {} };
    const isEdit = !!channel;
    const opts = modalOpts || {};
    const body = openModal(isEdit ? 'Edit channel' : 'Add notification channel',
      '<form id="channel-form">' +
        '<div class="grid-2">' +
          '<div class="field"><label for="cf-name">Name</label><input id="cf-name" type="text" required maxlength="100" value="' + attr(ch.name) + '"></div>' +
          '<div class="field"><label for="cf-kind">Provider</label><select id="cf-kind">' +
            ['ntfy', 'discord', 'webhook'].map((k) => '<option value="' + k + '"' + (ch.kind === k ? ' selected' : '') + '>' + (k === 'webhook' ? 'Generic webhook' : k === 'ntfy' ? 'ntfy' : 'Discord') + '</option>').join('') +
          '</select></div>' +
        '</div>' +
        '<div id="cf-fields">' + channelConfigFields(ch.kind, ch.config) + '</div>' +
        '<label class="checkbox-line" style="margin-top:6px"><input id="cf-enabled" type="checkbox"' + (ch.enabled ? ' checked' : '') + '> Enabled</label>' +
        '<div class="modal-actions"><button type="button" class="btn ghost" id="cf-cancel">Cancel</button><button type="submit" class="btn primary">' + (isEdit ? 'Save channel' : 'Create channel') + '</button></div>' +
      '</form>', { fallback: opts.fallback });
    const modalId = state.modal ? state.modal.id : 0;
    let saving = false;
    const submitBtn = body.querySelector('#channel-form button[type="submit"]');
    const kindEl = body.querySelector('#cf-kind');
    const fieldsEl = body.querySelector('#cf-fields');
    let currentCfg = ch.config || {};
    kindEl.addEventListener('change', () => {
      // capture currently entered config if kind unchanged? simplest reset with empty cfg
      currentCfg = {};
      fieldsEl.innerHTML = channelConfigFields(kindEl.value, currentCfg);
    });
    body.querySelector('#cf-cancel').addEventListener('click', dismissModal);
    body.querySelector('#channel-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (saving) return;
      const kind = kindEl.value;
      const payload = {
        name: body.querySelector('#cf-name').value.trim(),
        kind,
        enabled: body.querySelector('#cf-enabled').checked,
        config: readChannelConfig(kind, body),
      };
      saving = true;
      beginModalSave(submitBtn);
      try {
        if (isEdit) await api('/api/notifications/' + channel.id, { method: 'PUT', body: payload });
        else await api('/api/notifications', { method: 'POST', body: payload });
        if (modalStillOpen(modalId)) {
          dismissModal();
          toast(isEdit ? 'Channel updated' : 'Channel created');
        }
      } catch (err) {
        if (modalStillOpen(modalId)) {
          saving = false;
          endModalSave(submitBtn);
          toast(err.message, true);
        }
      }
    });
  }

  // ---------- status pages ----------
  async function loadStatusPages(routeSeq, options) {
    const seq = routeSeq == null ? state.routeSeq : routeSeq;
    const opts = options || {};
    const root = viewRoot();
    if (!root) return false;
    let pgData, monData;
    try {
      const results = await Promise.all([api('/api/status-pages'), api('/api/monitors/options')]);
      pgData = results[0]; monData = results[1];
    } catch (err) {
      if (seq !== state.routeSeq) return false;
      if (err.status === 401) { await boot(); return false; }
      if (opts.auto) return false;
      morphHtml(root, '<div class="empty"><h3>Error</h3><p>' + esc(err.message) + '</p></div>');
      return false;
    }
    if (seq !== state.routeSeq) return false;
    if (opts.auto && hasPendingEdits(root)) return false;
    document.title = 'Status pages — buptime';
    state.pages = withoutPending(pgData.status_pages || [], state.pendingDeletes.pages);
    state.monitors = withoutPending(monData.monitors || [], state.pendingDeletes.monitors);
    renderStatusPagesView(root);
    startPolling(() => loadStatusPages(null, { auto: true }), 20000, 'status-pages');
    return true;
  }

  function renderStatusPagesView(root) {
    let html =
      '<div class="page-head"><div><h1>Status pages</h1><p class="subtitle">Public read-only pages served without authentication.</p></div>' +
      '<button class="btn primary" id="add-page-btn" type="button">+ New status page</button></div>';
    if (state.pages.length === 0) {
      html += '<div class="empty"><h3>No status pages</h3><p>Publish a responsive public page showing selected monitors and uptime bars.</p><button class="btn primary" id="empty-page-btn" type="button">+ New status page</button></div>';
    } else {
      for (const p of state.pages) {
        html += '<div class="page-row" data-key="page-' + attr(p.id) + '">' +
          '<div style="min-width:0"><div class="row" style="gap:8px"><strong>' + esc(p.title) + '</strong>' +
            (p.visible ? '<span class="pill up">visible</span>' : '<span class="pill pending">hidden</span>') +
            '<span class="kind-badge">' + esc(p.slug) + '</span></div>' +
            (p.description ? '<div class="muted small" style="margin-top:3px">' + esc(p.description) + '</div>' : '') +
            '<div class="muted small mono" style="margin-top:3px">/status/' + esc(p.slug) + ' · ' + (p.monitor_ids || []).filter((mid) => !state.pendingDeletes.monitors.has(Number(mid))).length + ' monitor(s)</div></div>' +
          '<div class="row">' +
            '<a class="btn sm" href="/status/' + encodeURIComponent(p.slug) + '" target="_blank" rel="noopener">View</a>' +
            '<button class="btn sm ghost" data-action="edit" data-id="' + p.id + '">Edit</button>' +
            '<button class="btn sm ghost" data-action="delete" data-id="' + p.id + '">Delete</button>' +
          '</div></div>';
      }
    }
    morphHtml(root, html);
    bind(document.getElementById('add-page-btn'), 'click', () => showStatusPageForm(null, '/status-pages'));
    bind(document.getElementById('empty-page-btn'), 'click', () => showStatusPageForm(null, '/status-pages'));
    root.querySelectorAll('[data-action="edit"]').forEach((b) => bind(b, 'click', () => {
      const p = state.pages.find((x) => String(x.id) === b.dataset.id);
      if (p) showStatusPageForm(p, '/status-pages');
    }));
    root.querySelectorAll('[data-action="delete"]').forEach((b) => bind(b, 'click', () => deleteStatusPage(b.dataset.id)));
  }

  function deleteStatusPage(id) {
    if (!confirm('Delete this status page?')) return;
    const idNum = Number(id);
    const pending = state.pendingDeletes.pages;
    if (pending.has(idNum)) return;
    pending.add(idNum);
    state.pages = (state.pages || []).filter((p) => Number(p.id) !== idNum);
    toast('Status page deleted');
    const root = viewRoot();
    if (root && parseRoute().path === '/status-pages') renderStatusPagesView(root);
    api('/api/status-pages/' + idNum, { method: 'DELETE', keepalive: true }).then(() => {
      pending.delete(idNum);
    }).catch((err) => {
      pending.delete(idNum);
      if (err && err.status === 404) return;
      toast('Delete failed: ' + err.message, true);
      if (parseRoute().path === '/status-pages') loadStatusPages();
    });
  }

  function showStatusPageForm(page, baseUrl) {
    const base = baseUrl || '/status-pages';
    const modalPath = page ? '/status-pages/' + page.id + '/edit' : '/status-pages/new';
    openModalRoute(modalPath, base, () => openStatusPageForm(page, { fallback: base }));
  }
  function openStatusPageForm(page, modalOpts) {
    const p = page || { title: '', slug: '', description: '', logo_url: '', accent_color: '#c8102e', visible: true, monitor_ids: [] };
    const isEdit = !!page;
    const opts = modalOpts || {};
    const order = new Map((p.monitor_ids || []).map((id, index) => [Number(id), index]));
    const selected = new Set(order.keys());
    const monitorsHtml = (state.monitors || []).length === 0
      ? '<p class="muted small">No monitors yet — create monitors first.</p>'
      : state.monitors.map((m, idx) => {
          const on = selected.has(Number(m.id));
          return '<div class="notify-assoc-row" data-mid="' + m.id + '">' +
            '<label class="checkbox-line grow"><input type="checkbox" class="sp-mon"' + (on ? ' checked' : '') + '> ' + esc(m.name) + ' <span class="muted small">(' + esc(kindLabel(m.kind)) + ')</span></label>' +
            '<label class="muted small">order <input type="number" class="sp-order" min="0" value="' + (on ? order.get(Number(m.id)) : order.size + idx) + '" style="width:74px;display:inline-block;margin-left:4px"></label>' +
          '</div>';
        }).join('');
    const body = openModal(isEdit ? 'Edit status page' : 'New status page',
      '<form id="page-form">' +
        '<div class="grid-2">' +
          '<div class="field"><label for="pf-title">Title</label><input id="pf-title" type="text" required maxlength="200" value="' + attr(p.title) + '"></div>' +
          '<div class="field"><label for="pf-slug">Slug (optional)</label><input id="pf-slug" type="text" maxlength="64" placeholder="homelab" value="' + attr(p.slug) + '"><span class="hint">Public URL: /status/&lt;slug&gt;</span></div>' +
        '</div>' +
        '<div class="field"><label for="pf-desc">Description</label><textarea id="pf-desc" maxlength="2000">' + esc(p.description || '') + '</textarea></div>' +
        '<div class="grid-2">' +
          '<div class="field"><label for="pf-logo">Logo URL (optional)</label><input id="pf-logo" type="text" maxlength="500" placeholder="https://… or /logo.png" value="' + attr(p.logo_url || '') + '"></div>' +
          '<div class="field"><label for="pf-accent">Accent color</label><input id="pf-accent" type="color" value="' + attr(p.accent_color || '#c8102e') + '"></div>' +
        '</div>' +
        '<label class="checkbox-line"><input id="pf-visible" type="checkbox"' + (p.visible ? ' checked' : '') + '> Visible publicly</label>' +
        '<div class="field" style="margin-top:14px"><span class="field-label">Monitors shown (edit order numbers to sort)</span>' +
          '<div class="notify-assoc" id="pf-monitors">' + monitorsHtml + '</div></div>' +
        '<div class="modal-actions"><button type="button" class="btn ghost" id="pf-cancel">Cancel</button><button type="submit" class="btn primary">' + (isEdit ? 'Save page' : 'Create page') + '</button></div>' +
      '</form>', { fallback: opts.fallback });
    const modalId = state.modal ? state.modal.id : 0;
    let saving = false;
    const submitBtn = body.querySelector('#page-form button[type="submit"]');
    body.querySelector('#pf-cancel').addEventListener('click', dismissModal);
    body.querySelector('#page-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (saving) return;
      const picked = [];
      body.querySelectorAll('#pf-monitors .notify-assoc-row').forEach((row) => {
        const cb = row.querySelector('.sp-mon');
        if (cb && cb.checked) {
          picked.push({ id: Number(row.dataset.mid), order: Number(row.querySelector('.sp-order').value || 0), idx: picked.length });
        }
      });
      picked.sort((a, b) => (a.order - b.order) || (a.idx - b.idx));
      const payload = {
        title: body.querySelector('#pf-title').value.trim(),
        slug: body.querySelector('#pf-slug').value.trim(),
        description: body.querySelector('#pf-desc').value,
        logo_url: body.querySelector('#pf-logo').value.trim(),
        accent_color: body.querySelector('#pf-accent').value,
        visible: body.querySelector('#pf-visible').checked,
        monitor_ids: picked.map((x) => x.id),
      };
      saving = true;
      beginModalSave(submitBtn);
      try {
        if (isEdit) await api('/api/status-pages/' + page.id, { method: 'PUT', body: payload });
        else await api('/api/status-pages', { method: 'POST', body: payload });
        if (modalStillOpen(modalId)) {
          dismissModal();
          toast(isEdit ? 'Status page updated' : 'Status page created');
        }
      } catch (err) {
        if (modalStillOpen(modalId)) {
          saving = false;
          endModalSave(submitBtn);
          toast(err.message, true);
        }
      }
    });
  }

  // ---------- settings ----------
  const LOW_EFFECTS_KEY = 'buptime.low-effects.v1';
  function loadLowEffects() {
    try { return localStorage.getItem(LOW_EFFECTS_KEY) === '1'; } catch (_) { return false; }
  }
  function applyLowEffects(on) {
    document.documentElement.classList.toggle('low-effects', !!on);
  }
  function saveLowEffects(on) {
    try { localStorage.setItem(LOW_EFFECTS_KEY, on ? '1' : '0'); } catch (_) {}
    applyLowEffects(on);
  }
  applyLowEffects(loadLowEffects());
  async function loadSettings(routeSeq) {
    const seq = routeSeq == null ? state.routeSeq : routeSeq;
    const root = viewRoot();
    if (!root) return;
    let s;
    try { s = await api('/api/settings'); } catch (err) {
      if (seq !== state.routeSeq) return;
      if (err.status === 401) { await boot(); return; }
      morphHtml(root, '<div class="empty"><h3>Error</h3><p>' + esc(err.message) + '</p></div>');
      return;
    }
    if (seq !== state.routeSeq) return;
    document.title = 'Settings — buptime';
    const health = s.scheduler || {};
    const age = Math.floor(Date.now() / 1000) - health.last_tick_at;
    const ready = age >= 0 && age <= 20;
    morphHtml(root,
      '<div class="page-head"><div><h1>Settings</h1><p class="subtitle">Retention, authentication and maintenance.</p></div></div>' +
      '<section class="card glass">' +
        '<h2 class="section-title">Scheduler ' + statusPill(ready ? 'up' : 'stale') + '</h2>' +
        '<p>Last update ' + esc(fmtTime(health.last_tick_at)) + '</p>' +
        (health.last_tick_at ? '<p class="muted">Probes in flight ' + esc(health.probes_in_flight) + ' / ' + esc(health.probe_capacity) +
          (health.oldest_due_sec >= 0 ? ' · Oldest overdue probe ' + esc(health.oldest_due_sec) + 's' : '') +
          ' · Notifications waiting ' + esc(health.outbox_pending) + ' · Delivering ' + esc(health.outbox_in_flight) +
          ' · Failed permanently ' + esc(health.outbox_dead) + '</p>' : '') +
      '</section><section class="card glass">' +
        '<h2 class="section-title">Heartbeat retention</h2>' +
        '<p class="muted small">Raw heartbeats older than this are pruned automatically by the scheduler and during maintenance. Default is 14 days.</p>' +
        '<form id="settings-form" class="row" style="align-items:flex-end">' +
          '<div class="field" style="margin-bottom:0"><label for="st-days">Retention days</label><input id="st-days" type="number" min="1" max="3650" required value="' + attr(s.retention_days) + '"></div>' +
          '<button class="btn primary" type="submit">Save</button>' +
        '</form>' +
      '</section>' +
      '<section class="card glass">' +
        '<h2 class="section-title">Display</h2>' +
        '<label class="checkbox-line"><input id="st-low-effects" type="checkbox"' + (loadLowEffects() ? ' checked' : '') + '> Low effects mode</label>' +
        '<p class="muted small" style="margin:8px 0 0">Reduces background motion, glow and blur for lower-power devices. Saved in this browser.</p>' +
      '</section>' +
      '<section class="card glass">' +
        '<h2 class="section-title">Maintenance</h2>' +
        '<p class="muted small">Run retention pruning immediately. The scheduler also prunes on startup and every few minutes.</p>' +
        '<button class="btn" id="prune-btn" type="button">Prune old data now</button>' +
      '</section>' +
      '<section class="card glass">' +
        '<h2 class="section-title">About</h2>' +
        '<div class="row" style="justify-content:space-between"><span class="muted">Version</span><span class="mono">' + esc(s.version) + '</span></div>' +
        '<div class="row" style="justify-content:space-between;margin-top:6px"><span class="muted">Authentication mode</span><span class="mono">' + esc(s.auth_mode) + '</span></div>' +
        (s.auth_mode === 'env' ? '<p class="muted small" style="margin:10px 0 0">Password is supplied by <span class="mono">BUPTIME_ADMIN_PASSWORD</span>.</p>' : '') +
        '<p class="muted small" style="margin:10px 0 0">buptime is a single-binary Blood application with an embedded-style PWA UI and SQLite (WAL) storage.</p>' +
      '</section>');
    bind(document.getElementById('settings-form'), 'submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/settings', { method: 'PUT', body: { retention_days: Number(document.getElementById('st-days').value) } });
        toast('Retention updated');
        await loadSettings();
      } catch (err) { toast(err.message, true); }
    });
    bind(document.getElementById('prune-btn'), 'click', async () => {
      try {
        const res = await api('/api/maintenance/prune', { method: 'POST' });
        toast('Pruned ' + res.deleted + ' heartbeats (keeping ' + res.retention_days + ' days)');
      } catch (err) { toast(err.message, true); }
    });
    const lowEffectsToggle = document.getElementById('st-low-effects');
    bind(lowEffectsToggle, 'change', () => {
      saveLowEffects(!!(lowEffectsToggle && lowEffectsToggle.checked));
      toast(lowEffectsToggle && lowEffectsToggle.checked ? 'Low effects enabled' : 'Low effects disabled');
    });
    startPolling(null);
  }

  function fmtDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    if (m < 60) return (s % 60 ? m + 'm ' + (s % 60) + 's' : m + 'm');
    const h = Math.floor(m / 60);
    return (m % 60 ? h + 'h ' + (m % 60) + 'm' : h + 'h');
  }
  function fmtShortStamp(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n * 1000);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const opts = d.toDateString() === now.toDateString()
      ? { hour: 'numeric', minute: '2-digit' }
      : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
    if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return d.toLocaleString([], opts);
  }
  function setMetaDescription(text) {
    let meta = document.querySelector('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'description');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', text);
  }
  function pctTone(pct, samples) {
    if (!samples) return '';
    const n = Number(pct);
    if (!Number.isFinite(n)) return '';
    if (n >= 99) return 'good';
    if (n >= 95) return 'warn';
    return 'bad';
  }
  function overallGlyph(overall) {
    if (overall === 'up') return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6.5 9.4 17.1 4 11.7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    if (overall === 'down') return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v9" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/><circle cx="12" cy="19" r="1.6" fill="currentColor"/></svg>';
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.7" fill="currentColor"/><circle cx="12" cy="12" r="1.7" fill="currentColor" opacity=".7"/><circle cx="18" cy="12" r="1.7" fill="currentColor" opacity=".4"/></svg>';
  }
  function publicErrorHtml(title, message) {
    return '<div class="status-shell">' +
      '<header class="status-header"><div class="status-top"><div class="status-brand">' + brandMarkup() + '</div></div></header>' +
      '<div class="empty glass status-error"><h3>' + esc(title) + '</h3><p>' + esc(message) + '</p></div>' +
      '</div>';
  }

  async function renderPublicStatus(slug) {
    if (state.publicTimer) { clearInterval(state.publicTimer); state.publicTimer = null; }
    startPolling(null);
    const publicSeq = ++state.routeSeq;
    document.title = 'Status — buptime';
    let lastPublicUpdate = 0;
    let drawing = false;
    const draw = async () => {
      if (drawing) return;
      drawing = true;
      try {
        let data;
        try {
          const res = await fetch('/api/public/status/' + encodeURIComponent(slug) + '?history=daily', { headers: { 'Accept': 'application/json' } });
          if (publicSeq !== state.routeSeq) return;
          if (res.status === 404) {
            lastPublicUpdate = 0;
            document.title = 'Status page not found — buptime';
            setMetaDescription('Status page not found');
            morphHtml(app, publicErrorHtml('Status page not found', 'This status page does not exist or is hidden.'));
            return;
          }
          if (!res.ok) throw new Error('request failed (' + res.status + ')');
          data = await res.json();
          if (publicSeq !== state.routeSeq) return;
        } catch (err) {
          if (publicSeq !== state.routeSeq) return;
          if (lastPublicUpdate && app.querySelector('.overall')) {
            const live = app.querySelector('.status-live');
            live.textContent = 'Stale';
            live.title = 'Automatic refresh failed';
            const overall = app.querySelector('.overall');
            overall.className = 'overall pending';
            overall.querySelector('.overall-icon').innerHTML = overallGlyph('pending');
            overall.querySelector('.overall-title').textContent = 'Current status unavailable';
            overall.querySelector('.overall-sub').textContent = 'Showing the last update from ' + fmtTime(lastPublicUpdate) + '. Retrying in 30 seconds.';
            return;
          }
          document.title = 'Unable to load status — buptime';
          setMetaDescription('Unable to load status');
          morphHtml(app, publicErrorHtml('Unable to load status', err.message));
          return;
        }
        const page = data.page || {};
        const monitors = Array.isArray(data.monitors) ? data.monitors : [];
        const overall = data.overall_status === 'up' || data.overall_status === 'down' ? data.overall_status : 'pending';
        const nowSec = Math.floor(Date.now() / 1000);
        const generatedAt = Number(data.generated_at) || nowSec;
        document.title = (page.title || 'Status') + ' — buptime';
        setMetaDescription(page.description || ((page.title || 'Service') + ' status page'));
        const accent = /^#[0-9a-fA-F]{6}$/.test(page.accent_color || '') ? page.accent_color : '#c8102e';
        const total = monitors.length;
        const serviceWord = (n) => n === 1 ? 'service' : 'services';
        const counts = { up: 0, down: 0, pending: 0 };
        for (const m of monitors) {
          const st = m.status === 'up' || m.status === 'down' ? m.status : 'pending';
          counts[st] += 1;
        }
        let overallText = 'Checking systems…';
        let overallSub = 'Waiting for the next check';
        if (overall === 'up') {
          overallText = 'All systems operational';
          overallSub = counts.up + ' of ' + total + ' ' + serviceWord(total) + ' responding normally';
        } else if (overall === 'down') {
          overallText = 'Some systems are down';
          overallSub = counts.down + ' of ' + total + ' ' + serviceWord(total) + ' currently down' + (counts.pending ? ' · ' + counts.pending + ' pending' : '');
        } else if (monitors.some(m => m.status === 'maintenance')) {
          overallText = 'Maintenance in progress';
          overallSub = monitors.filter(m => m.status === 'maintenance').length + ' of ' + total + ' ' + serviceWord(total) + ' under maintenance';
        } else if (total > 0) {
          overallText = 'Monitoring incomplete';
          overallSub = counts.pending + ' of ' + total + ' ' + serviceWord(total) + ' awaiting a current result' + (counts.up ? ' · ' + counts.up + ' operational' : '');
        }

        let html = '<div class="status-shell" style="--page-accent:' + attr(accent) + '">';
        html += '<header class="status-header">' +
          '<div class="status-top">' +
            '<div class="status-brand">' + (page.logo_url ? '<img class="status-logo" src="' + attr(page.logo_url) + '" alt="">' : brandMarkup()) + '</div>' +
            '<span class="status-live" title="Refreshes automatically every 30 seconds"><span class="status-live-dot" aria-hidden="true"></span>Live</span>' +
          '</div>' +
          '<h1 class="status-title">' + esc(page.title || 'Status') + '</h1>' +
          (page.description ? '<p class="status-desc">' + esc(page.description) + '</p>' : '') +
        '</header>';

        if (total === 0) {
          html += '<div class="empty glass status-error"><h3>No services listed</h3><p>This status page has no monitors assigned yet.</p></div>';
        } else {
          html += '<section class="overall ' + overall + '" role="status" aria-live="polite">' +
            '<span class="overall-icon">' + overallGlyph(overall) + '</span>' +
            '<div class="overall-copy">' +
              '<div class="overall-title">' + esc(overallText) + '</div>' +
              '<div class="overall-sub">' + esc(overallSub) + '</div>' +
            '</div>' +
          '</section>';

          let sumUp = 0, sumTotal = 0, latSum = 0, latWeight = 0;
          for (const m of monitors) {
            const s24 = (m.stats && m.stats['24h']) || {};
            const up = num(s24.up, 0), down = num(s24.down, 0);
            const checks = up + down;
            sumUp += up;
            sumTotal += checks;
            const avgMs = Number(s24.avg_ms);
            if (checks > 0 && Number.isFinite(avgMs) && avgMs > 0) {
              latSum += avgMs * checks;
              latWeight += checks;
            }
          }
          const overallUptime = sumTotal > 0 ? (sumUp / sumTotal) * 100 : NaN;
          const overallAvgMs = latWeight > 0 ? latSum / latWeight : NaN;
          html += '<div class="status-summary" aria-label="Status summary">' +
            '<div class="summary-tile"><div class="k">Services up</div><div class="v">' + counts.up + ' / ' + total + '</div><div class="s">' + (counts.down ? counts.down + ' down' : counts.pending ? counts.pending + ' pending' : 'all operational') + '</div></div>' +
            '<div class="summary-tile"><div class="k">24h uptime</div><div class="v ' + pctTone(overallUptime, sumTotal) + '">' + esc(fmtPct(overallUptime, sumTotal)) + '</div><div class="s">weighted across services</div></div>' +
            '<div class="summary-tile"><div class="k">Avg response</div><div class="v">' + esc(latWeight > 0 ? fmtMs(overallAvgMs) : '—') + '</div><div class="s">24h average latency</div></div>' +
          '</div>';

          const byId = new Map();
          for (const m of monitors) {
            if (m && m.id != null) byId.set(Number(m.id), m);
          }

          for (const m of monitors) {
            const st = m.status === 'up' || m.status === 'down' ? m.status : 'pending';
            const s24 = (m.stats && m.stats['24h']) || {};
            const s7 = (m.stats && m.stats['7d']) || {};
            const s14 = (m.stats && m.stats['14d']) || {};
            const barsSection = availabilityStrip(m.days, generatedAt);
            let groupHtml = '';
            if (m.kind === 'group') {
              const ids = memberIds(m);
              if (ids.length) {
                const shown = ids.map((id) => byId.get(Number(id))).filter(Boolean);
                const names = shown.map((x) => esc(x.name));
                const missing = ids.length - shown.length;
                if (missing > 0) names.push('+' + missing + ' more');
                if (names.length) groupHtml = '<div class="pub-members"><span>Includes</span> <b>' + names.join('</b>, <b>') + '</b></div>';
              }
            }
            const avg24 = num(s24.samples, 0) > 0 ? Number(s24.avg_ms) : NaN;
            let certPublicHtml = '';
            if (m.cert_expiry_state && m.cert_expiry_state !== 'unavailable') {
              const cs = String(m.cert_expiry_state);
              const rawDays = m.cert_days_remaining;
              const days = rawDays == null ? null : Number(rawDays);
              const certLabel = cs === 'expired' ? 'TLS certificate expired' : cs === 'warning' ? 'TLS certificate warning' : 'TLS certificate valid';
              let daysText = '';
              if (days != null && Number.isFinite(days)) {
                const dayWord = Math.abs(days) === 1 ? 'day' : 'days';
                daysText = days < 0 ? ' · expired ' + Math.abs(days) + ' ' + dayWord + ' ago' : ' · ' + days + ' ' + dayWord + ' remaining';
              }
              certPublicHtml = '<div class="pub-cert ' + esc(cs) + '">' + esc(certLabel + daysText) + '</div>';
            }
            const cardClass = 'pub-monitor glass' + (st === 'down' ? ' down' : st === 'pending' ? ' pending' : '');
            html += '<article class="' + cardClass + '" data-key="pub-monitor-' + attr(m.id || m.name || '') + '">' +
              '<div class="pub-mon-head">' +
                '<div class="pub-mon-id">' +
                  '<span class="status-dot ' + st + '" aria-hidden="true"></span>' +
                  '<div class="pub-mon-info">' +
                    '<div class="pub-mon-name">' + esc(m.name) + ' <span class="kind-badge">' + esc(kindLabel(m.kind)) + '</span></div>' +
                  '</div>' +
                '</div>' +
                '<div class="pub-mon-side">' +
                  (Number(m.latency_ms) > 0 ? '<span class="pub-latency">' + esc(fmtMs(m.latency_ms)) + '</span>' : '') +
                  statusPill(m.status) +
                '</div>' +
              '</div>' +
              groupHtml +
              certPublicHtml +
              '<div class="pub-metrics">' +
                '<div class="pub-uptime-main">' +
                  '<div class="pub-uptime-label">24h uptime</div>' +
                  '<div class="pub-uptime-value ' + pctTone(s24.uptime_pct, s24.up + s24.down) + '">' + esc(fmtPct(s24.uptime_pct, s24.up + s24.down)) + '</div>' +
                '</div>' +
                '<div class="pub-metric-grid">' +
                  '<div><span>7 days</span><b>' + esc(fmtPct(s7.uptime_pct, s7.up + s7.down)) + '</b></div>' +
                  '<div><span>14 days</span><b>' + esc(fmtPct(s14.uptime_pct, s14.up + s14.down)) + '</b></div>' +
                  '<div><span>Avg response</span><b>' + esc(Number.isFinite(avg24) && avg24 > 0 ? fmtMs(avg24) : '—') + '</b></div>' +
                  '<div><span>Last checked</span><b>' + esc(fmtRelative(m.last_checked_at)) + '</b></div>' +
                '</div>' +
              '</div>' +
              maintenanceNotice(m) + barsSection +
            '</article>';
          }

          const incidents = (data.incidents || []).map(i => ({
            ...i,
            monitor: byId.get(i.monitor_id),
            ongoing: !i.end,
            update: typeof i.public_update === 'string' ? i.public_update.trim() : ''
          })).filter(i => i.monitor);
          html += '<section class="incidents-section" aria-label="Recent incidents">' +
            '<div class="incidents-head"><h2>Recent incidents</h2><span class="muted">Confirmed outages and public updates</span></div>';
          if (incidents.length === 0) {
            html += '<div class="incidents-empty glass"><span class="tick" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 6.5 9.4 17.1 4 11.7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span>No confirmed incidents recorded.</span></div>';
          } else {
            const shownIncidents = incidents.slice(0, 6);
            html += '<div class="incident-list">';
            for (const inc of shownIncidents) {
              const m = inc.monitor;
              const end = inc.ongoing ? nowSec : inc.end;
              const dur = Math.max(0, end - inc.start);
              const when = inc.ongoing
                ? 'Ongoing for ' + fmtDuration(dur) + ' · started ' + fmtShortStamp(inc.start)
                : 'Started ' + fmtShortStamp(inc.start) + ' · resolved ' + fmtShortStamp(inc.end) + ' · lasted ' + fmtDuration(dur);
              const updateHtml = inc.update
                ? '<div style="margin-top:7px;padding:8px 10px;border-left:3px solid var(--page-accent, #c8102e);background:rgba(255,255,255,.035);border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.84rem">' +
                    '<strong style="display:block;font-size:.66rem;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin-bottom:2px">Public update</strong>' +
                    esc(inc.update) +
                  '</div>'
                : '';
              html += '<div class="incident-row ' + (inc.ongoing ? 'ongoing' : 'resolved') + '" data-key="incident-' + attr(m.id || m.name || '') + '-' + attr(inc.start) + '" style="align-items:flex-start">' +
                '<span class="incident-dot" aria-hidden="true"></span>' +
                '<div class="incident-main">' +
                  '<div class="incident-title">' + esc(m.name) + (inc.ongoing ? ' · recovery unconfirmed' : ' experienced downtime') + '</div>' +
                  '<div class="incident-sub">' + esc(when) + '</div>' +
                  updateHtml +
                '</div>' +
                '<span class="incident-status">' + (inc.ongoing ? '<span class="pill down">Ongoing</span>' : '<span class="pill badge">Resolved</span>') + '</span>' +
              '</div>';
            }
            html += '</div>';
            if (incidents.length > shownIncidents.length) {
              html += '<div class="incidents-more muted">Showing the 6 most recent of ' + incidents.length + ' recorded incidents.</div>';
            }
          }
          html += '</section>';
        }

        html += '<footer class="status-footer">' +
          '<span>Powered by <a href="/">buptime</a></span>' +
          '<span>Updated ' + esc(fmtShortStamp(generatedAt)) + ' · auto-refreshes every 30s</span>' +
        '</footer></div>';
        morphHtml(app, html);
        lastPublicUpdate = generatedAt;
        bindDays(app);
      } finally {
        drawing = false;
      }
    };
    await draw();
    state.publicTimer = setInterval(() => { if (document.visibilityState === 'visible') draw(); }, 30000);
  }

  // ---------- startup ----------
  async function handleRoute() {
    migrateLegacyHash();
    if (location.pathname.startsWith('/status/') || location.pathname.startsWith('/s/')) {
      await boot();
      applyRouteScroll();
      return;
    }
    if (state.publicTimer) { clearInterval(state.publicTimer); state.publicTimer = null; }
    if (!state.auth) { await boot(); applyRouteScroll(); return; }
    if (!state.auth.authenticated) {
      clearModalDom({ restoreFocus: false });
      startPolling(null);
      renderAuth(state.auth.needs_setup);
      applyRouteScroll();
      return;
    }
    await renderAdminRoute();
    applyRouteScroll();
  }
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const target = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!target || (target.target && target.target !== '_self') || target.hasAttribute('download')) return;
    const url = new URL(target.href, location.href);
    if (url.origin !== location.origin || !isAppPath(url.pathname)) return;
    e.preventDefault();
    if (url.pathname + url.search === location.pathname + location.search && location.hash === url.hash) {
      handleRoute();
      return;
    }
    rememberScroll();
    history.pushState({ buptime: true, scrollY: 0 }, '', url.pathname + url.search + url.hash);
    state.routeScroll = 0;
    handleRoute();
  });
  window.addEventListener('popstate', () => {
    const hs = history.state;
    state.routeScroll = hs && typeof hs.scrollY === 'number' ? hs.scrollY : 0;
    handleRoute();
  });
  window.addEventListener('hashchange', () => { if (migrateLegacyHash()) handleRoute(); });
  window.addEventListener('resize', () => {
    if (document.querySelector('.nav-puddle')) positionNavPuddle(false);
  });
  window.addEventListener('beforeunload', () => { if (state.pollTimer) clearInterval(state.pollTimer); if (state.publicTimer) clearInterval(state.publicTimer); });

  // Keep focused form fields above the soft keyboard and keep fixed overlays
  // fitted to the visible viewport while typing on mobile.
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!isEditableElement(el)) return;
    syncViewport();
    scheduleReveal(el);
  });
  document.addEventListener('focusout', (e) => {
    if (!isEditableElement(e.target)) return;
    viewportState.activeInput = null;
    setTimeout(syncViewport, 80);
  });
  const onViewportChange = () => {
    scheduleViewportSync();
    const active = document.activeElement;
    if (active && isEditableElement(active)) setTimeout(() => revealField(active), 60);
  };
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('orientationchange', onViewportChange);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', onViewportChange);
    window.visualViewport.addEventListener('scroll', scheduleViewportSync);
  }
  syncViewport();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((reg) => {
        const check = () => { reg.update().catch(() => {}); };
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
        window.addEventListener('online', check);
      }).catch(() => {});
    });
  }
  migrateLegacyHash();
  boot();
})();
