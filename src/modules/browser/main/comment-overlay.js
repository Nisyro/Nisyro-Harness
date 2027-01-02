export default function commentOverlay(request) {
  const { document, window, location, getComputedStyle } = globalThis;
  const key = '__nisyroComment';
  const overlayId = '__nisyro-comment-overlay';
  const dimensions = {
    width: 'width',
    height: 'height',
    borderWidth: 'border-top-width',
    paddingTop: 'padding-top',
    paddingRight: 'padding-right',
    paddingBottom: 'padding-bottom',
    paddingLeft: 'padding-left',
    marginTop: 'margin-top',
    marginRight: 'margin-right',
    marginBottom: 'margin-bottom',
    marginLeft: 'margin-left',
  };
  const styleProps = [
    'color',
    'font-family',
    'font-size',
    'font-weight',
    'line-height',
    'text-align',
    'background-color',
    'opacity',
    'border-radius',
    'visibility',
    ...Object.values(dimensions),
    ...['top', 'right', 'bottom', 'left'].flatMap((side) =>
      ['color', 'width', 'style'].map((prop) => 'border-' + side + '-' + prop),
    ),
  ];

  function parseRgba(input) {
    if (!input || input === 'transparent') return { hex: '#000000', alpha: 0 };
    const match = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(
      input,
    );
    if (!match) return { hex: '#000000', alpha: 100 };
    const clamp = (value) => Math.max(0, Math.min(255, Math.round(Number(value) || 0)));
    const hex = (value) => clamp(value).toString(16).padStart(2, '0').toUpperCase();
    const alpha =
      match[4] === undefined ? 100 : Math.max(0, Math.min(100, Math.round(Number(match[4]) * 100)));
    return {
      hex: '#' + hex(match[1]) + hex(match[2]) + hex(match[3]),
      alpha,
    };
  }

  function hexToRgba(hex, alpha) {
    const clean = String(hex || '#000000').replace(/^#/, '');
    const full =
      clean.length === 3
        ? clean
            .split('')
            .map((ch) => ch + ch)
            .join('')
        : clean.padEnd(6, '0').slice(0, 6);
    const r = parseInt(full.slice(0, 2), 16) || 0;
    const g = parseInt(full.slice(2, 4), 16) || 0;
    const b = parseInt(full.slice(4, 6), 16) || 0;
    const a = Math.max(0, Math.min(100, Math.round(Number(alpha) || 0))) / 100;
    if (a <= 0) return 'transparent';
    if (a >= 1) return 'rgb(' + r + ', ' + g + ', ' + b + ')';
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + Number(a.toFixed(2)) + ')';
  }

  function primaryFont(family) {
    if (!family) return 'sans-serif';
    const first = family.split(',')[0] || '';
    return first.trim().replace(/^["']|["']$/g, '') || 'sans-serif';
  }

  function compactSelector(el) {
    const tag = el.tagName ? el.tagName.toLowerCase() : 'div';
    if (el.id) return (tag + '#' + el.id).slice(0, 256);
    const classes =
      typeof el.className === 'string'
        ? el.className
            .trim()
            .split(/\s+/)
            .filter((name) => name && !name.startsWith('__nisyro'))
            .slice(0, 2)
        : [];
    return (classes.length ? tag + '.' + classes.join('.') : tag).slice(0, 256);
  }

  function elementPath(el) {
    const parts = [];
    for (let node = el; node && parts.length < 12; node = node.parentElement) {
      const tag = node.localName;
      if (node.id && globalThis.CSS?.escape && document.getElementById(node.id) === node) {
        parts.unshift(tag + '#' + window.CSS.escape(node.id));
        break;
      }
      let index = 1;
      for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling)
        if (prev.localName === tag) index++;
      parts.unshift(node.parentElement ? tag + ':nth-of-type(' + index + ')' : tag);
    }
    const path = parts.join(' > ');
    return path.length <= 2048 ? path : undefined;
  }

  function excerptOf(el) {
    const parts = [
      typeof el.innerText === 'string' ? el.innerText : '',
      typeof el.textContent === 'string' ? el.textContent : '',
      el.getAttribute ? el.getAttribute('placeholder') || '' : '',
      el.getAttribute ? el.getAttribute('alt') || '' : '',
      el.getAttribute ? el.getAttribute('aria-label') || '' : '',
    ];
    for (const part of parts) {
      const cleaned = part.replace(/\s+/g, ' ').trim();
      if (cleaned) return cleaned.slice(0, 400);
    }
    return '';
  }

  function readStyles(el, unitHint) {
    const cs = getComputedStyle(el);
    const fg = parseRgba(cs.color);
    const bg = parseRgba(cs.backgroundColor);
    const fontSize = Math.max(1, Math.round((parseFloat(cs.fontSize) || 14) * 10) / 10);
    const rawWeight = cs.fontWeight;
    const parsedWeight =
      rawWeight === 'bold' ? 700 : rawWeight === 'normal' ? 400 : parseInt(rawWeight, 10) || 400;
    const fontWeight = Math.max(100, Math.min(900, Math.round(parsedWeight / 100) * 100));
    const rawLh = cs.lineHeight;
    const lhPx =
      rawLh === 'normal' || !rawLh
        ? Math.round(fontSize * 1.4 * 10) / 10
        : Math.max(0, Math.round(parseFloat(rawLh) * 10) / 10);
    const lineHeightUnit = unitHint === 'unitless' ? 'unitless' : 'px';
    const lineHeight =
      lineHeightUnit === 'unitless' ? Math.round((lhPx / fontSize) * 100) / 100 : lhPx;
    const rawAlign = cs.textAlign;
    const textAlign =
      rawAlign === 'center' || rawAlign === 'right' || rawAlign === 'justify'
        ? rawAlign
        : rawAlign === 'end'
          ? 'right'
          : 'left';
    const opacity = Math.max(
      0,
      Math.min(100, Math.round((cs.opacity ? parseFloat(cs.opacity) : 1) * 100)),
    );
    const borderRadius = Math.max(
      0,
      Math.round((parseFloat(cs.borderTopLeftRadius) || 0) * 10) / 10,
    );
    return {
      ...Object.fromEntries(
        Object.entries(dimensions).map(([name, prop]) => {
          const raw = parseFloat(cs.getPropertyValue(prop));
          const value = Number.isFinite(raw)
            ? raw
            : name === 'width' || name === 'height'
              ? el.getBoundingClientRect()[name]
              : 0;
          return [
            name,
            Math.min(
              65536,
              Math.max(name.startsWith('margin') ? -65536 : 0, Math.round(value * 10) / 10),
            ),
          ];
        }),
      ),
      visible: cs.visibility !== 'hidden' && cs.visibility !== 'collapse',
      borderColor: parseRgba(cs.borderTopColor || cs.color).hex,
      color: fg.hex,
      fontFamily: primaryFont(cs.fontFamily).slice(0, 256),
      fontSize: Math.min(512, fontSize),
      fontWeight,
      lineHeight: Math.min(512, lineHeight),
      lineHeightUnit,
      textAlign,
      backgroundColor: bg.hex,
      backgroundAlpha: bg.alpha,
      opacity,
      borderRadius: Math.min(512, borderRadius),
    };
  }

  function formatStyleMap(styles) {
    return {
      ...Object.fromEntries(
        Object.entries(dimensions).map(([name, prop]) => [
          name === 'borderWidth' ? 'border-width' : prop,
          styles[name] + 'px',
        ]),
      ),
      visibility: styles.visible ? 'visible' : 'hidden',
      'border-color': styles.borderColor,
      color: styles.color,
      'font-family': styles.fontFamily,
      'font-size': styles.fontSize + 'px',
      'font-weight': String(styles.fontWeight),
      'line-height':
        styles.lineHeightUnit === 'unitless' ? String(styles.lineHeight) : styles.lineHeight + 'px',
      'text-align': styles.textAlign,
      'background-color':
        styles.backgroundAlpha === 0
          ? 'transparent'
          : styles.backgroundAlpha === 100
            ? styles.backgroundColor
            : hexToRgba(styles.backgroundColor, styles.backgroundAlpha),
      opacity: styles.opacity + '%',
      'border-radius': styles.borderRadius + 'px',
    };
  }

  function computeDiff(baseline, current) {
    const baseMap = formatStyleMap(baseline);
    const currMap = formatStyleMap(current);
    const items = [];
    for (const prop of Object.keys(currMap)) {
      if (baseMap[prop] !== currMap[prop]) {
        items.push({ property: prop, before: baseMap[prop], after: currMap[prop] });
      }
    }
    return items;
  }

  function positionBox(box, el, locked) {
    if (!box) return;
    if (!el || !el.isConnected) {
      box.style.display = 'none';
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'block';
    box.style.left = rect.left + 'px';
    box.style.top = rect.top + 'px';
    box.style.width = rect.width + 'px';
    box.style.height = rect.height + 'px';
    box.style.background = locked ? 'rgba(30, 110, 244, 0.14)' : 'rgba(30, 110, 244, 0.08)';
  }

  function ensureState() {
    let state = window[key];
    if (!state) {
      state = {
        enabled: false,
        locked: false,
        hoverEl: null,
        pickedEl: null,
        editingCommentId: null,
        initialComment: '',
        ancestors: [],
        selectedIndex: 0,
        selectionId: '',
        originalInline: {},
        baselineStyles: null,
        lineHeightUnit: 'px',
        lastPointer: null,
        overlay: null,
        box: null,
        savedLayer: null,
        saved: [],
        hoveredSavedId: null,
        onMove: null,
        onLeave: null,
        onScroll: null,
      };
      window[key] = state;
    }
    return state;
  }

  function mountOverlay(state) {
    if (state.overlay && state.overlay.isConnected) return;
    const existing = document.getElementById(overlayId);
    if (existing) existing.remove();
    const overlay = document.createElement('div');
    overlay.id = overlayId;
    overlay.style.cssText =
      'position:fixed;inset:0;pointer-events:none;z-index:2147483647;margin:0;padding:0;border:0;';
    const savedLayer = document.createElement('div');
    savedLayer.style.cssText = 'position:fixed;inset:0;pointer-events:none;';
    const box = document.createElement('div');
    box.style.cssText =
      'position:fixed;display:none;box-sizing:border-box;border:2px solid #1e6ef4;border-radius:4px;background:rgba(30,110,244,0.08);pointer-events:none;';
    overlay.appendChild(savedLayer);
    overlay.appendChild(box);
    (document.documentElement || document.body).appendChild(overlay);
    state.overlay = overlay;
    state.savedLayer = savedLayer;
    state.box = box;
    if (!state.onScroll) {
      state.onScroll = () => {
        renderSavedMarkers(state);
        if (state.locked && state.pickedEl) positionBox(state.box, state.pickedEl, true);
        else if (state.hoverEl) positionBox(state.box, state.hoverEl, false);
      };
      window.addEventListener('scroll', state.onScroll, true);
      state.onResize = () => {
        if (state.locked)
          state.pickedEl?.scrollIntoView?.({
            block: 'nearest',
            inline: 'nearest',
            behavior: 'instant',
          });
        state.onScroll();
      };
      window.addEventListener('resize', state.onResize, true);
    }
  }

  function unmountOverlay(state) {
    if (state.onScroll) {
      window.removeEventListener('scroll', state.onScroll, true);
      window.removeEventListener('resize', state.onResize, true);
      state.onScroll = null;
      state.onResize = null;
    }
    state.overlay?.remove();
    state.overlay = null;
    state.savedLayer = null;
    state.box = null;
  }

  function renderSavedMarkers(state) {
    if (!state.savedLayer) return;
    state.savedLayer.innerHTML = '';
    state.saved.forEach((entry, index) => {
      if (!entry.el || !entry.el.isConnected) return;
      const rect = entry.el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const emphasized = state.hoveredSavedId === entry.id;
      const frame = document.createElement('div');
      frame.style.cssText =
        'position:fixed;box-sizing:border-box;pointer-events:none;border-radius:4px;' +
        'left:' +
        rect.left +
        'px;top:' +
        rect.top +
        'px;width:' +
        rect.width +
        'px;height:' +
        rect.height +
        'px;' +
        'border:' +
        (emphasized ? '3px solid #1e6ef4;' : '1.5px solid #1e6ef4;') +
        'background:' +
        (emphasized ? 'rgba(30,110,244,0.18);' : 'rgba(30,110,244,0.05);');
      const badge = document.createElement('div');
      badge.textContent = String(index + 1);
      badge.style.cssText =
        'position:absolute;top:-10px;left:-10px;min-width:20px;height:20px;padding:0 5px;' +
        'border-radius:9999px;background:#1e6ef4;color:#ffffff;font:500 11px/20px -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;' +
        'text-align:center;box-shadow:0 2px 6px rgba(0,0,0,0.18);';
      frame.appendChild(badge);
      state.savedLayer.appendChild(frame);
    });
  }

  function captureInline(el) {
    const values = {};
    for (const prop of styleProps) {
      values[prop] = {
        value: el.style.getPropertyValue(prop),
        priority: el.style.getPropertyPriority(prop),
      };
    }
    return values;
  }

  function restoreInline(el, originalInline) {
    if (!el || !originalInline) return;
    for (const prop of styleProps) {
      const original = originalInline[prop];
      if (original.value) el.style.setProperty(prop, original.value, original.priority);
      else el.style.removeProperty(prop);
    }
  }

  function revertInline(state) {
    restoreInline(state.pickedEl, state.beforeEdit);
  }

  function selectedRect(el, zoom) {
    const rect = el.getBoundingClientRect();
    const scale = zoom > 0 ? zoom : 1;
    return {
      x: Math.round(rect.left * scale),
      y: Math.round(rect.top * scale),
      width: Math.round(rect.width * scale),
      height: Math.round(rect.height * scale),
    };
  }

  function buildSelection(state, zoom) {
    const el = state.pickedEl;
    if (!el) return null;
    const styles = readStyles(el, state.lineHeightUnit);
    const diff = state.baselineStyles ? computeDiff(state.baselineStyles, styles) : [];
    const result = {
      id: state.selectionId,
      selector: compactSelector(el),
      path: elementPath(el),
      tag: el.tagName ? el.tagName.toLowerCase() : 'div',
      text: excerptOf(el),
      url: (location.href || '').slice(0, 8192),
      title: (document.title || '').slice(0, 512),
      rect: selectedRect(el, zoom),
      ancestors: state.ancestors.map((item, index) => ({
        index,
        selector: compactSelector(item),
        text: state.excerpts[index],
        tag: item.tagName ? item.tagName.toLowerCase() : 'div',
      })),
      selectedIndex: state.selectedIndex,
      styles,
      diff,
    };
    if (state.editingCommentId) result.commentId = state.editingCommentId;
    if (state.initialComment) result.initialComment = state.initialComment;
    return result;
  }

  function collectAncestors(el) {
    const ancestors = [];
    let cursor = el;
    while (cursor && cursor !== document.documentElement && ancestors.length < 8) {
      ancestors.push(cursor);
      cursor = cursor.parentElement;
    }
    return ancestors;
  }

  function lockElement(state, index, zoom, savedEntry) {
    const el = state.ancestors[index];
    if (!el || !el.isConnected) return null;
    state.selectedIndex = index;
    state.pickedEl = el;
    state.hoverEl = null;
    state.locked = true;
    state.beforeEdit = captureInline(el);
    if (savedEntry) {
      state.editingCommentId = savedEntry.id;
      state.initialComment = savedEntry.commentText || '';
      state.lineHeightUnit = savedEntry.lineHeightUnit || 'px';
      state.originalInline = { ...savedEntry.originalInline };
      state.baselineStyles = { ...savedEntry.baselineStyles };
    } else {
      state.editingCommentId = null;
      state.initialComment = '';
      state.lineHeightUnit = 'px';
      state.originalInline = state.beforeEdit;
      state.baselineStyles = readStyles(el, 'px');
    }
    mountOverlay(state);
    state.overlay.style.display = '';
    positionBox(state.box, el, true);
    renderSavedMarkers(state);
    return buildSelection(state, zoom);
  }

  const state = ensureState();
  const action = request && request.action;

  if (action === 'enable') {
    mountOverlay(state);
    renderSavedMarkers(state);
    if (!state.enabled) {
      state.enabled = true;
      state.onMove = (event) => {
        state.lastPointer = { x: event.clientX, y: event.clientY, time: Date.now() };
        if (state.locked) return;
        const target = document.elementFromPoint(event.clientX, event.clientY);
        if (!target || target === document.documentElement || target.id === overlayId) {
          state.hoverEl = null;
          positionBox(state.box, null, false);
          return;
        }
        state.hoverEl = target;
        positionBox(state.box, target, false);
      };
      state.onLeave = () => {
        if (!state.locked) {
          state.hoverEl = null;
          positionBox(state.box, null, false);
        }
      };
      window.addEventListener('mousemove', state.onMove, true);
      document.addEventListener('mouseleave', state.onLeave, true);
    }
    return { ok: true };
  }

  if (action === 'disable') {
    if (request.revert) revertInline(state);
    state.enabled = false;
    state.locked = false;
    state.hoverEl = null;
    state.pickedEl = null;
    state.editingCommentId = null;
    state.initialComment = '';
    state.ancestors = [];
    if (state.onMove) window.removeEventListener('mousemove', state.onMove, true);
    if (state.onLeave) document.removeEventListener('mouseleave', state.onLeave, true);
    state.onMove = null;
    state.onLeave = null;
    if (state.box) state.box.style.display = 'none';
    if (!state.saved.length) unmountOverlay(state);
    return { ok: true };
  }

  if (action === 'pick') {
    const scale = request.zoom && request.zoom > 0 ? request.zoom : 1;
    let cx = request.x / scale;
    let cy = request.y / scale;
    if (
      state.lastPointer &&
      Date.now() - state.lastPointer.time < 500 &&
      Math.abs(state.lastPointer.x - cx) < 40 &&
      Math.abs(state.lastPointer.y - cy) < 40
    ) {
      cx = state.lastPointer.x;
      cy = state.lastPointer.y;
    }
    let target = document.elementFromPoint(cx, cy);
    if (!target || target === document.documentElement || target.id === overlayId) {
      target = document.body;
    }
    if (!target) return null;
    const matchedSaved = state.saved.find((entry) => entry.el === target);
    state.ancestors = collectAncestors(target);
    state.excerpts = state.ancestors.map((item) => excerptOf(item).slice(0, 80));
    state.selectionId = request.selectionId || String(Date.now());
    return lockElement(state, 0, scale, matchedSaved || null);
  }

  if (action === 'selectAncestor') {
    if (!state.ancestors.length) return null;
    const index = Math.max(0, Math.min(state.ancestors.length - 1, Number(request.index) || 0));
    if (index === state.selectedIndex) return buildSelection(state, request.zoom);
    revertInline(state);
    const saved = state.saved.find((entry) => entry.el === state.ancestors[index]);
    return lockElement(state, index, request.zoom, saved);
  }

  if (action === 'applyStyle') {
    const el = state.pickedEl;
    if (!el || !el.isConnected) return null;
    const patch = request.patch || {};
    const current = readStyles(el, state.lineHeightUnit);
    const next = { ...current, ...patch };
    if (patch.lineHeightUnit) state.lineHeightUnit = patch.lineHeightUnit;
    const set = (property, value) => el.style.setProperty(property, value, 'important');
    for (const [name, prop] of Object.entries(dimensions)) {
      if (patch[name] === undefined) continue;
      if (name === 'borderWidth') {
        if (
          patch.borderWidth > 0 &&
          ['none', 'hidden', ''].includes(getComputedStyle(el).borderTopStyle)
        )
          set('border-style', 'solid');
        set('border-width', patch.borderWidth + 'px');
      } else set(prop, patch[name] + 'px');
    }
    if (patch.borderColor !== undefined) set('border-color', patch.borderColor);
    if (patch.visible !== undefined) set('visibility', patch.visible ? 'visible' : 'hidden');
    if (patch.color !== undefined) set('color', patch.color);
    if (patch.fontFamily !== undefined) set('font-family', patch.fontFamily);
    if (patch.fontSize !== undefined) set('font-size', patch.fontSize + 'px');
    if (patch.fontWeight !== undefined) set('font-weight', String(patch.fontWeight));
    if (patch.lineHeight !== undefined || patch.lineHeightUnit !== undefined) {
      set(
        'line-height',
        next.lineHeightUnit === 'unitless' ? String(next.lineHeight) : next.lineHeight + 'px',
      );
    }
    if (patch.textAlign !== undefined) set('text-align', patch.textAlign);
    if (patch.backgroundColor !== undefined || patch.backgroundAlpha !== undefined) {
      set('background-color', hexToRgba(next.backgroundColor, next.backgroundAlpha));
    }
    if (patch.opacity !== undefined) set('opacity', String(patch.opacity / 100));
    if (patch.borderRadius !== undefined) set('border-radius', patch.borderRadius + 'px');
    positionBox(state.box, el, true);
    renderSavedMarkers(state);
    return buildSelection(state, request.zoom);
  }

  if (action === 'inspect') {
    if (!state.pickedEl || !state.pickedEl.isConnected) return null;
    return buildSelection(state, request.zoom);
  }

  if (action === 'commitCurrent') {
    const el = state.pickedEl;
    if (!el || !el.isConnected) return null;
    const commentId = request.commentId || state.editingCommentId || state.selectionId;
    const existing = state.saved.find((entry) => entry.id === commentId);
    if (existing) {
      existing.el = el;
      existing.commentText = request.commentText || '';
      existing.lineHeightUnit = state.lineHeightUnit;
      existing.originalInline = { ...state.originalInline };
      existing.baselineStyles = { ...state.baselineStyles };
    } else {
      state.saved.push({
        id: commentId,
        el,
        commentText: request.commentText || '',
        lineHeightUnit: state.lineHeightUnit,
        originalInline: { ...state.originalInline },
        baselineStyles: { ...state.baselineStyles },
      });
    }
    state.editingCommentId = commentId;
    state.initialComment = request.commentText || '';
    const selection = buildSelection(state, request.zoom);
    mountOverlay(state);
    state.overlay.style.display = '';
    state.locked = false;
    state.pickedEl = null;
    state.editingCommentId = null;
    state.initialComment = '';
    positionBox(state.box, null, false);
    renderSavedMarkers(state);
    return { commentId, selection };
  }

  if (action === 'openSaved') {
    const entry = state.saved.find((item) => item.id === request.commentId);
    if (!entry || !entry.el || !entry.el.isConnected) return null;
    if (typeof entry.el.scrollIntoView === 'function') {
      entry.el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    }
    if (state.locked) revertInline(state);
    state.ancestors = collectAncestors(entry.el);
    state.excerpts = state.ancestors.map((item) => excerptOf(item).slice(0, 80));
    state.selectionId = request.selectionId || entry.id;
    return lockElement(state, 0, request.zoom, entry);
  }

  if (action === 'hoverSaved') {
    state.hoveredSavedId = request.commentId || null;
    if (state.saved.length) {
      mountOverlay(state);
      renderSavedMarkers(state);
    }
    return { ok: true };
  }

  if (action === 'removeSaved') {
    const index = state.saved.findIndex((item) => item.id === request.commentId);
    if (index >= 0) {
      const [removed] = state.saved.splice(index, 1);
      if (request.revert && removed) restoreInline(removed.el, removed.originalInline);
    }
    if (state.editingCommentId === request.commentId) {
      state.locked = false;
      state.pickedEl = null;
      state.editingCommentId = null;
      state.initialComment = '';
      positionBox(state.box, null, false);
    }
    if (state.hoveredSavedId === request.commentId) state.hoveredSavedId = null;
    renderSavedMarkers(state);
    if (!state.enabled && !state.saved.length && !state.locked) unmountOverlay(state);
    return { ok: true };
  }

  if (action === 'clearSavedMarkers') {
    state.saved = [];
    state.hoveredSavedId = null;
    renderSavedMarkers(state);
    if (!state.enabled && !state.locked) unmountOverlay(state);
    return { ok: true };
  }

  if (action === 'captureSelection') {
    if (state.savedLayer) state.savedLayer.style.display = request.active ? 'none' : '';
    if (state.pickedEl) {
      positionBox(state.box, state.pickedEl, true);
      if (request.active) state.box.style.background = 'transparent';
    }
    return { ok: true };
  }

  if (action === 'clear') {
    if (request.revert) revertInline(state);
    state.locked = false;
    state.pickedEl = null;
    state.editingCommentId = null;
    state.initialComment = '';
    state.ancestors = [];
    state.baselineStyles = null;
    if (state.overlay) state.overlay.style.display = '';
    positionBox(state.box, null, false);
    renderSavedMarkers(state);
    return { ok: true };
  }

  return null;
}
