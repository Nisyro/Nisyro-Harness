export default function pageAction(input, nonce) {
  const { document, window, getComputedStyle, innerWidth, innerHeight, scrollX, scrollY, Event } =
    globalThis;
  const state = (globalThis.nisyroInspection ??= {
    nodes: new Map(),
    references: new WeakMap(),
    count: 0,
  });
  function reference(element) {
    let ref = state.references.get(element);
    if (!ref) {
      ref = nonce + '-' + ++state.count;
      state.references.set(element, ref);
    }
    state.nodes.set(ref, element);
    if (state.nodes.size > 2000) state.nodes.delete(state.nodes.keys().next().value);
    return ref;
  }
  function* roots() {
    const queue = [document];
    let visited = 0;
    for (const root of queue) {
      yield root;
      for (const node of root.querySelectorAll('*')) {
        if (++visited > 50000) return;
        if (node.shadowRoot) queue.push(node.shadowRoot);
        if (node.localName === 'iframe' && node.contentDocument && visible(node))
          queue.push(node.contentDocument);
      }
    }
  }
  function* query(selector) {
    for (const root of roots()) yield* root.querySelectorAll(selector);
  }
  function connected(el) {
    if (!el?.isConnected) return false;
    let owner = el.ownerDocument;
    while (owner !== document) {
      const frame = owner.defaultView?.frameElement;
      if (!frame?.isConnected || frame.contentDocument !== owner) return false;
      owner = frame.ownerDocument;
    }
    return true;
  }
  function position(el) {
    const rect = el.getBoundingClientRect();
    let left = rect.left,
      top = rect.top,
      width = rect.width,
      height = rect.height;
    let owner = el.ownerDocument;
    while (owner !== document) {
      const frame = owner.defaultView.frameElement;
      const box = frame.getBoundingClientRect();
      const scaleX = box.width / frame.offsetWidth;
      const scaleY = box.height / frame.offsetHeight;
      left = box.left + (left + frame.clientLeft) * scaleX;
      top = box.top + (top + frame.clientTop) * scaleY;
      width *= scaleX;
      height *= scaleY;
      owner = frame.ownerDocument;
    }
    return { left, top, right: left + width, bottom: top + height };
  }
  function hit(x, y) {
    let root = document;
    let target = root.elementFromPoint(x, y);
    for (let depth = 0; target && depth < 20; depth++) {
      if (target.shadowRoot) root = target.shadowRoot;
      else if (target.localName === 'iframe' && target.contentDocument) {
        const box = target.getBoundingClientRect();
        x = ((x - box.left) * target.offsetWidth) / box.width - target.clientLeft;
        y = ((y - box.top) * target.offsetHeight) / box.height - target.clientTop;
        root = target.contentDocument;
      } else break;
      const inner = root.elementFromPoint(x, y);
      if (inner === target || !inner) break;
      target = inner;
    }
    return target;
  }
  function visible(el) {
    if (!el.getClientRects().length || el.closest('[hidden],[inert],[aria-hidden="true"]'))
      return false;
    const css = getComputedStyle(el);
    return css.visibility !== 'hidden' && css.display !== 'none' && css.opacity !== '0';
  }
  const compact = (value) => (value || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const secret = (el) =>
    el.matches(
      'input[type=password],input[autocomplete*=password],input[autocomplete=one-time-code],input[autocomplete^="cc-"]',
    );
  function describe(el) {
    const ids = el.getAttribute('aria-labelledby')?.split(/\s+/) ?? [];
    const labels =
      ids.map((id) => el.getRootNode().getElementById(id)?.innerText).join(' ') ||
      Array.from(el.labels ?? [], (label) => label.innerText).join(' ');
    const name = compact(
      el.getAttribute('aria-label') ||
        labels ||
        el.alt ||
        el.placeholder ||
        el.title ||
        el.innerText ||
        el.name,
    );
    const type = el.localName === 'input' ? el.type : el.localName;
    const rect = position(el);
    return {
      role: el.getAttribute('role') || type,
      name,
      disabled: el.matches(':disabled,[aria-disabled=true]') || undefined,
      checked: el.matches('[type=radio],[type=checkbox]')
        ? el.checked
        : (el.getAttribute('aria-checked') ?? undefined),
      expanded: el.getAttribute('aria-expanded') ?? undefined,
      selected: el.getAttribute('aria-selected') ?? undefined,
      href: el.localName === 'a' && /^https?:/.test(el.href) ? el.href.slice(0, 1024) : undefined,
      frame: el.ownerDocument !== document || undefined,
      focused: el === el.getRootNode().activeElement || undefined,
      offscreen:
        rect.bottom < 0 ||
        rect.right < 0 ||
        rect.left > innerWidth ||
        rect.top > innerHeight ||
        undefined,
      options:
        el.localName === 'select'
          ? Array.from(el.options)
              .slice(0, 50)
              .map((o) => ({
                value: compact(o.value),
                label: compact(o.label),
                selected: o.selected,
              }))
          : undefined,
    };
  }
  function target() {
    if (input.ref && input.selector) throw Error('Use just one target: ref or selector.');
    if (input.ref) {
      const element = state.nodes.get(input.ref);
      if (!connected(element)) throw Error('Stale element. Inspect the page again.');
      return element;
    }
    if (input.selector) {
      const matches = Array.from(query(input.selector));
      if (matches.length !== 1)
        throw Error('Expected exactly one element, matched ' + matches.length);
      return matches[0];
    }
    throw Error('Supply one ref or selector.');
  }
  const viewport = {
    width: innerWidth,
    height: innerHeight,
    scrollX,
    scrollY,
    documentHeight: document.documentElement.scrollHeight,
  };
  if (input.action === 'inspect') {
    const selector =
      input.selector ||
      'a[href],button,input:not([type=hidden]),select,textarea,summary,[role],[contenteditable=true],[tabindex],h1,h2,h3,[onclick]';
    const elements = [];
    let count = 0;
    for (const el of query(selector)) {
      if (!visible(el)) continue;
      const item = describe(el);
      if (input.text && !item.name.toLowerCase().includes(input.text.toLowerCase())) continue;
      if (count++ < input.offset) continue;
      if (elements.length >= input.limit) break;
      elements.push({ ref: reference(el), ...item });
    }
    return {
      viewport,
      elements,
      more: count > input.offset + input.limit,
      nextOffset: count > input.offset + input.limit ? input.offset + input.limit : null,
    };
  }
  if (input.action === 'wait') {
    const element = input.selector ? query(input.selector).find(visible) : document.body;
    return {
      matched: Boolean(
        element && visible(element) && (!input.text || element.innerText?.includes(input.text)),
      ),
    };
  }
  if (input.action === 'text') {
    const root = input.ref || input.selector ? target() : document.body;
    const value = secret(root) ? '' : (root.innerText ?? root.textContent ?? '');
    const end = input.offset + input.limit;
    return {
      viewport,
      text: value.slice(input.offset, end),
      nextOffset: value.length > end ? end : null,
    };
  }
  if (input.action === 'rows') {
    const matches = Array.from(query(input.selector));
    const rows = [];
    for (let i = input.offset; i < Math.min(matches.length, input.offset + input.limit); i++) {
      const el = matches[i];
      const cells = Array.from(el.querySelectorAll('td,th'))
        .slice(0, 25)
        .map((cell) => compact(cell.innerText));
      const link = el.matches('a[href]') ? el : el.querySelector('a[href]');
      rows.push({
        ref: reference(el),
        text: compact(el.innerText),
        cells: cells.length ? cells : undefined,
        href: link && /^https?:/.test(link.href) ? link.href.slice(0, 2048) : undefined,
      });
    }
    return {
      rows,
      total: matches.length,
      nextOffset: input.offset + rows.length < matches.length ? input.offset + rows.length : null,
    };
  }
  if (input.action === 'scroll') {
    const root = input.ref || input.selector ? target() : window;
    root.scrollBy({ top: input.dy, left: input.dx, behavior: 'instant' });
    return { x: root.scrollLeft ?? window.scrollX, y: root.scrollTop ?? window.scrollY };
  }
  function ensureOrdinaryField(element) {
    const field = element?.closest('label')?.control ?? element;
    if (field && (secret(field) || field.matches('input[type=file]')))
      throw Error('Ask the user to take over sensitive fields and file selection.');
  }
  if (input.action === 'keyboard') {
    let active = document.activeElement;
    for (let level = 0; level < 20 && active; level++) {
      ensureOrdinaryField(active);
      active = active.shadowRoot?.activeElement ?? active.contentDocument?.activeElement;
    }
    return true;
  }
  if (input.action === 'point') {
    if (input.x < 0 || input.y < 0 || input.x >= innerWidth || input.y >= innerHeight)
      throw Error('Point outside viewport');
    ensureOrdinaryField(hit(input.x, input.y));
    return { x: input.x, y: input.y };
  }
  const el = target();
  if (!visible(el) || el.matches(':disabled,[aria-disabled=true]'))
    throw Error('Target is hidden or disabled.');
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const rect = position(el);
  const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
  const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
  if (!el.contains(hit(x, y))) throw Error('Target is obscured. Inspect again.');
  ensureOrdinaryField(el);
  ensureOrdinaryField(hit(x, y));
  if (input.action === 'focus') {
    if (
      (!el.isContentEditable && !el.matches('input,textarea')) ||
      el.readOnly ||
      secret(el) ||
      el.type === 'file'
    )
      throw Error('Cannot edit this field. Ask the user to take over sensitive fields.');
    el.focus();
    if (el.getRootNode().activeElement !== el) throw Error('Focus failed');
    if (!input.append) {
      if (el.isContentEditable) {
        const selection = el.ownerDocument.getSelection();
        selection.selectAllChildren(el);
      } else el.select();
    } else if (el.isContentEditable) {
      const selection = el.ownerDocument.getSelection();
      selection.selectAllChildren(el);
      selection.collapseToEnd();
    } else if (el.selectionEnd !== null) el.setSelectionRange(el.value.length, el.value.length);
  }
  if (input.action === 'select') {
    if (el.localName !== 'select') throw Error('Expected a select element');
    const option = Array.from(el.options).find((o) => o.value === input.value && !o.disabled);
    if (!option) throw Error('Option unavailable');
    el.value = option.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return { x, y };
}
