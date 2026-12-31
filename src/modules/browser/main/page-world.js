export default function pageAction(input, nonce, generation) {
  const { document, window, getComputedStyle, innerWidth, innerHeight, scrollX, scrollY, Event } =
    globalThis;
  const state = (globalThis.nisyroInspection ??= {
    generation,
    nodes: new Map(),
    references: new WeakMap(),
    count: 0,
    snapshots: new Map(),
  });
  if (state.generation !== generation) {
    if (state.generation > generation)
      throw Error('Stale browser operation. Inspect the page again.');
    state.generation = generation;
    state.nodes.clear();
    state.references = new WeakMap();
    state.snapshots.clear();
    state.searchCursors?.clear();
    state.domCursors?.clear();
    state.editRange = undefined;
    state.selectionProof = undefined;
  }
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
        if (
          !input.documentOnly &&
          node.localName === 'iframe' &&
          node.contentDocument &&
          visible(node)
        )
          queue.push(node.contentDocument);
      }
    }
  }
  function* query(selector) {
    try {
      for (const root of roots()) yield* root.querySelectorAll(selector);
    } catch (error) {
      if (error.name === 'SyntaxError')
        throw Error('Invalid CSS selector. Use browser_inspect and an element ref.');
      throw error;
    }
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
  const sensitive = (el) =>
    secret(el) ||
    el.matches(
      'input[type=file],input[type=hidden],[autocomplete~=one-time-code],[autocomplete*=cc-],[autocomplete*=password]',
    );
  function rendered(el) {
    if (!el || !visible(el) || sensitive(el) || el.matches('script,style,template,noscript'))
      return '';
    return el.innerText ?? '';
  }
  function semanticRole(el) {
    const explicit = el.getAttribute('role')?.trim().split(/\s+/)[0];
    if (explicit) return explicit;
    if (el.matches('a[href],area[href]')) return 'link';
    if (el.matches('h1,h2,h3,h4,h5,h6')) return 'heading';
    if (el.matches('button,summary,input[type=submit],input[type=button],input[type=reset]'))
      return 'button';
    if (el.matches('select')) return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
    if (el.matches('textarea,[contenteditable=true]')) return 'textbox';
    if (el.matches('input')) {
      if (el.list) return 'combobox';
      if (['text', 'email', 'url', 'tel'].includes(el.type)) return 'textbox';
      if (el.type === 'search') return 'searchbox';
      if (el.type === 'range') return 'slider';
      if (el.type === 'number') return 'spinbutton';
      return el.type;
    }
    const roles = {
      tr: 'row',
      td: 'cell',
      li: 'listitem',
      ul: 'list',
      ol: 'list',
      img: 'img',
      nav: 'navigation',
      aside: 'complementary',
      output: 'status',
    };
    return roles[el.localName] ?? el.localName;
  }
  function optionText(text) {
    return text.replace(/\s+/g, ' ').trim();
  }
  function optionGroup(option) {
    return option.parentElement?.localName === 'optgroup'
      ? optionText(option.parentElement.label)
      : undefined;
  }
  function optionInfo(option, preview = false) {
    const tooLong = option.value.length > (preview ? 200 : 1000);
    return {
      index: option.index,
      value: tooLong ? null : option.value,
      tooLong: tooLong || undefined,
      label: compact(option.label),
      labelTruncated: optionText(option.label).length > 200 || undefined,
      groupTruncated: (optionGroup(option)?.length ?? 0) > 200 || undefined,
      selected: option.selected,
      disabled: option.matches(':disabled') || !!option.closest('[aria-disabled=true]'),
      group:
        option.parentElement?.localName === 'optgroup'
          ? compact(option.parentElement.label)
          : undefined,
    };
  }
  function checkedState(el) {
    if (el.matches('input[type=checkbox],input[type=radio]'))
      return el.type === 'checkbox' && el.indeterminate ? 'mixed' : el.checked;
    return el.getAttribute('aria-checked') ?? undefined;
  }
  function describe(el) {
    const ids = el.getAttribute('aria-labelledby')?.split(/\s+/) ?? [];
    const labels =
      ids.map((id) => el.getRootNode().getElementById(id)?.innerText).join(' ') ||
      Array.from(el.labels ?? [], (label) => label.innerText).join(' ');
    const name = compact(
      el.getAttribute('aria-label') ||
        labels ||
        el.alt ||
        (el.matches('input[type=submit],input[type=button],input[type=reset]') && el.value) ||
        el.placeholder ||
        el.title ||
        el.innerText ||
        el.name,
    );

    const rect = position(el);
    return {
      role: semanticRole(el),
      name,
      required: el.matches(':required,[aria-required=true]') || undefined,
      readOnly: el.readOnly || el.matches('[aria-readonly=true]') || undefined,
      invalid: el.matches(':invalid,[aria-invalid=true]') || undefined,
      sensitive: sensitive(el) || undefined,
      disabled: el.matches(':disabled,[aria-disabled=true]') || undefined,
      checked: checkedState(el),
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
      ...(el.localName === 'select' && !sensitive(el)
        ? {
            multiple: el.multiple,
            optionCount: el.options.length,
            selectedCount: el.selectedOptions.length,
            optionsTruncated: el.options.length > 50,
            options: Array.from({ length: Math.min(50, el.options.length) }, (_, i) =>
              optionInfo(el.options[i], true),
            ),
          }
        : {}),
    };
  }
  const controls =
    'a[href],button,input:not([type=hidden]),select,textarea,summary,[role],[contenteditable=true],[tabindex],h1,h2,h3,h4,h5,h6,[onclick],dialog,output';
  function resolveRef(ref) {
    const element = state.nodes.get(ref);
    if (!connected(element)) throw Error('Stale element. Inspect the page again.');
    return element;
  }
  function normalized(value) {
    return value.replace(/\s+/g, ' ').trim().toLowerCase();
  }
  function matchesText(value, query, exact) {
    const term = normalized(query);
    const content = normalized(value);
    return exact ? content === term : content.includes(term);
  }
  function labelText(node) {
    if (
      !node ||
      sensitive(node) ||
      node.matches('input,textarea,select,[contenteditable],script,style')
    )
      return '';
    const parts = [];
    const walker = node.ownerDocument.createTreeWalker(node, globalThis.NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (!text.parentElement?.closest('input,textarea,select,[contenteditable],script,style'))
        parts.push(text.data);
    }
    return parts.join('');
  }
  function matchesLabel(el, label, exact) {
    const named = el.getAttribute('aria-label');
    if (named && matchesText(named, label, exact)) return true;
    const ids = el.getAttribute('aria-labelledby')?.trim().split(/\s+/) ?? [];
    if (
      ids.length &&
      matchesText(
        ids.map((id) => labelText(el.getRootNode().getElementById(id))).join(' '),
        label,
        exact,
      )
    )
      return true;
    return Array.from(el.labels ?? []).some((node) => matchesText(labelText(node), label, exact));
  }
  function matchesFilters(filter) {
    const cache = new Map();
    function hasChild(el, child) {
      if (!cache.has(child)) {
        const ancestors = new Set();
        for (const match of findSemantic(child)) {
          if (child.text && !matchesText(rendered(match), child.text, child.exact !== false))
            continue;
          let parent = match.parentElement ?? match.getRootNode().host;
          while (parent && !ancestors.has(parent)) {
            ancestors.add(parent);
            parent = parent.parentElement ?? parent.getRootNode().host;
          }
        }
        cache.set(child, ancestors);
      }
      return cache.get(child).has(el);
    }
    return (el) => {
      if (
        filter.visibleText &&
        !matchesText(rendered(el), filter.visibleText, filter.exact !== false)
      )
        return false;
      if (filter.label && !matchesLabel(el, filter.label, filter.exact !== false)) return false;
      if (
        filter.placeholder &&
        !matchesText(
          el.getAttribute('placeholder') ?? el.getAttribute('aria-placeholder') ?? '',
          filter.placeholder,
          filter.exact !== false,
        )
      )
        return false;
      if (filter.hasText || filter.hasNotText) {
        const text = rendered(el);
        if (filter.hasText && !matchesText(text, filter.hasText, false)) return false;
        if (filter.hasNotText && matchesText(text, filter.hasNotText, false)) return false;
      }
      if (filter.has && !hasChild(el, filter.has)) return false;
      if (filter.hasNot && hasChild(el, filter.hasNot)) return false;
      return true;
    };
  }
  function* candidates(filter) {
    if (filter.anyOf) {
      const matches = new Set();
      for (const branch of filter.anyOf) {
        for (const node of findSemantic({ ...branch, exact: branch.exact ?? filter.exact }))
          matches.add(node);
      }
      if (!matches.size) return;
      for (const node of query(filter.selector || '*')) if (matches.has(node)) yield node;
      return;
    }
    if (
      filter.visibleText &&
      !filter.selector &&
      !filter.role &&
      !filter.label &&
      !filter.placeholder
    ) {
      yield* query('*');
      return;
    }
    const selector =
      filter.selector ||
      (filter.label || filter.placeholder
        ? controls +
          ',[aria-label],[aria-labelledby],[placeholder],[aria-placeholder],meter,progress'
        : filter.role
          ? controls + ',tr,td,li,ol,ul,img,nav,aside,article,section,main,form,table,option'
          : controls);
    yield* query(selector);
  }
  function* findSemantic(filter = input) {
    if (!filter.visibleText) {
      yield* matchingElements(filter);
      return;
    }
    const matches = [];
    const ancestors = new Set();
    for (const element of matchingElements(filter)) {
      matches.push(element);
      let parent = element.parentElement ?? element.getRootNode().host;
      while (parent && !ancestors.has(parent)) {
        ancestors.add(parent);
        parent = parent.parentElement ?? parent.getRootNode().host;
      }
    }
    for (const element of matches) if (!ancestors.has(element)) yield element;
  }
  function* matchingElements(filter) {
    const accepts = matchesFilters(filter);
    const scope = filter.within ? resolveRef(filter.within) : null;
    const term = filter.name?.toLowerCase();
    for (const el of candidates(filter)) {
      if (!visible(el)) continue;
      if (scope) {
        if (filter.strictWithin && el === scope) continue;
        let node = el;
        while (node && !scope.contains(node))
          node = node.getRootNode().host ?? node.ownerDocument.defaultView?.frameElement;
        if (!node) continue;
      }
      if (filter.role && semanticRole(el) !== filter.role) continue;
      if (term) {
        const name = describe(el).name.toLowerCase();
        if (filter.exact !== false ? term !== name : !name.includes(term)) continue;
      }
      if (filter.inViewport && describe(el).offscreen) continue;
      if (!accepts(el)) continue;
      yield el;
    }
  }
  function target(spec = input) {
    if (spec.ref && spec.selector) throw Error('Use just one target: ref or selector.');
    if (spec.ref) {
      const element = resolveRef(spec.ref);
      if (input.documentOnly && element.ownerDocument !== document)
        throw Error('Target belongs to another document. Inspect that frame first.');
      return element;
    }
    if (spec.selector) {
      const matches = Array.from(query(spec.selector));
      if (matches.length !== 1)
        throw Error(
          'Expected exactly one element, matched ' +
            matches.length +
            '. Use browser_locate with this selector and choose a visible ref.',
        );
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
  function uniqueSelectors(el) {
    const parts = [];
    const tag = globalThis.CSS.escape(el.localName);
    if (el.id) parts.push('#' + globalThis.CSS.escape(el.id));
    for (const attribute of [
      'data-testid',
      'data-test',
      'aria-label',
      'name',
      'title',
      'placeholder',
    ]) {
      const value = el.getAttribute(attribute);
      if (!value || value.length > 100) continue;
      parts.push(tag + '[' + attribute + '=' + globalThis.CSS.escape(value) + ']');
    }
    const selectors = [];
    for (const selector of parts) {
      if (selector.length > 500) continue;
      let found = false,
        duplicate = false;
      for (const node of query(selector)) {
        if (node !== el) {
          duplicate = true;
          break;
        }
        found = true;
      }
      if (found && !duplicate) selectors.push(selector);
      if (selectors.length === 2) break;
    }
    return selectors;
  }
  function ancestors(el) {
    const result = [];
    let node = el;
    for (let depth = 0; node && depth < 60 && result.length < 5; depth++) {
      node =
        node.parentElement ??
        node.getRootNode().host ??
        node.ownerDocument.defaultView?.frameElement;
      if (
        !node ||
        !node.matches(
          'article,main,form,dialog,nav,header,footer,fieldset,section,li,tr,table,iframe,[role]',
        )
      )
        continue;
      const label = node.querySelector(':scope > :is(legend,caption,h1,h2,h3,h4,h5,h6)');
      const name = compact(
        node.getAttribute('aria-label') ||
          node.title ||
          label?.innerText ||
          (node.matches('li,tr') ? rendered(node) : ''),
      );
      result.push({ ref: reference(node), role: semanticRole(node), name });
    }
    return result;
  }
  function elementInfo(el) {
    const rect = position(el);
    const shown = visible(el);
    const data = describe(el);
    const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
    const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
    const blocker = shown && !data.offscreen ? hit(x, y) : null;
    const obscured = shown && !data.offscreen && (!blocker || !el.contains(blocker));
    const reason = !shown
      ? 'hidden'
      : data.sensitive
        ? 'user-required'
        : data.disabled
          ? 'disabled'
          : data.offscreen
            ? 'offscreen'
            : obscured
              ? 'obscured'
              : 'ready';
    return {
      ref: reference(el),
      ...data,
      tag: el.localName,
      text: compact(rendered(el)),
      bounds: rect,
      reason,
      blocker: obscured && blocker ? { ref: reference(blocker), ...describe(blocker) } : undefined,
      value:
        shown && !sensitive(el) && el.matches('textarea,input,select')
          ? compact(el.value)
          : undefined,
    };
  }
  function snapshot(elements, key) {
    const result = [];
    let total = 0;
    let size = 0;
    for (const el of elements) {
      const index = total++;
      if (index < input.offset || result.length >= input.limit || size >= 24000) continue;
      const item = elementInfo(el);
      result.push(item);
      size += JSON.stringify(item).length;
    }
    const end = input.offset + result.length;
    return { viewport, [key]: result, total, nextOffset: end < total ? end : null };
  }
  if (input.action === 'region') {
    const node = target();
    if (!visible(node)) throw Error('Target is not visible.');
    const bounds = position(node);
    if (
      bounds.right <= 0 ||
      bounds.bottom <= 0 ||
      bounds.left >= innerWidth ||
      bounds.top >= innerHeight
    )
      throw Error('Target outside viewport. Scroll into view before capturing.');
    return { ref: reference(node), viewport, bounds };
  }
  if (input.action === 'context') {
    const node = target();
    if (!visible(node)) throw Error('Target is hidden.');
    const data = elementInfo(node);
    const ids = (node.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    const descriptions = ids
      .slice(0, 4)
      .map((id) => compact(rendered(node.getRootNode().getElementById(id))))
      .filter(Boolean);
    const icons = [];
    for (const icon of node.querySelectorAll('svg,img,[role=img]')) {
      if (icons.length >= 5) break;
      const hint = compact(
        icon.getAttribute('aria-label') ||
          icon.getAttribute('alt') ||
          icon.querySelector('title')?.textContent ||
          icon.getAttribute('data-icon'),
      );
      if (hint) icons.push(hint);
    }
    const siblings = [];
    for (const sibling of [node.previousElementSibling, node.nextElementSibling]) {
      if (!sibling || !visible(sibling) || sensitive(sibling)) continue;
      siblings.push({
        ref: reference(sibling),
        role: semanticRole(sibling),
        name: describe(sibling).name,
      });
    }
    return {
      target: data,
      selectors: sensitive(node) ? [] : uniqueSelectors(node),
      ancestors: ancestors(node),
      descriptions,
      icons,
      siblings,
    };
  }
  if (input.action === 'dialogs') {
    const dialogs = [];
    for (const dialog of query('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]')) {
      if (!visible(dialog)) continue;
      const actions = [];
      for (const control of dialog.querySelectorAll(controls)) {
        if (!visible(control)) continue;
        actions.push({
          ref: reference(control),
          role: semanticRole(control),
          name: describe(control).name,
          disabled: control.matches(':disabled,[aria-disabled=true]'),
        });
        if (actions.length >= 15) break;
      }
      dialogs.push({ ref: reference(dialog), text: rendered(dialog).slice(0, 1000), actions });
      if (dialogs.length >= 5) break;
    }
    return { dialogs };
  }
  if (input.action === 'frames') {
    const all = Array.from(query('iframe,frame')).filter(visible);
    const frames = all.slice(input.offset, input.offset + input.limit).map((el) => ({
      ref: reference(el),
      name: compact(el.title || el.name),
      bounds: position(el),
      accessible: !!el.contentDocument,
      parent: el.ownerDocument.defaultView?.frameElement
        ? reference(el.ownerDocument.defaultView.frameElement)
        : null,
    }));
    return {
      frames,
      total: all.length,
      nextOffset: input.offset + frames.length < all.length ? input.offset + frames.length : null,
    };
  }
  if (input.action === 'uploadInfo' || input.action === 'upload') {
    const el = target();
    if (
      !el.matches('input[type=file]') ||
      el.disabled ||
      el.webkitdirectory ||
      !visible(el) ||
      el.ownerDocument !== document
    )
      throw Error('Choose a visible top-level file input in the active browser tab.');
    if (input.action === 'uploadInfo') return { multiple: el.multiple };
    if (!el.multiple && input.files.length !== 1)
      throw Error('The file input accepts only one file.');
    const transfer = new globalThis.DataTransfer();
    for (const item of input.files) {
      const bytes = Uint8Array.from(globalThis.atob(item.data), (letter) => letter.charCodeAt(0));
      transfer.items.add(new globalThis.File([bytes], item.name, { type: item.type }));
    }
    el.files = transfer.files;
    const count = el.files.length;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { count };
  }
  function resolvePath(regions) {
    const references = [];
    let within;
    for (const [index, query] of regions.entries()) {
      let region;
      let total = 0;
      for (const match of findSemantic({ ...query, within, strictWithin: true })) {
        region = match;
        total++;
      }
      if (!total) return { missingRegion: index + 1 };
      if (total > 1)
        throw Error(
          'Matched ' +
            total +
            ' regions at level ' +
            (index + 1) +
            '. Narrow that region before continuing.',
        );
      if (input.documentOnly && region.ownerDocument !== document)
        throw Error('Region belongs to another document.');
      within = reference(region);
      references.push(within);
    }
    return { within, references };
  }
  if (input.action === 'locateAll') {
    if (Array.isArray(input.within)) {
      const region = resolvePath(input.within);
      if (region.missingRegion)
        return { ...snapshot([], 'matches'), missingRegion: region.missingRegion };
      return snapshot(
        findSemantic({ ...input, within: region.within, strictWithin: true }),
        'matches',
      );
    }
    const matches = input.ref
      ? [target()]
      : input.role ||
          input.name ||
          input.label ||
          input.placeholder ||
          input.visibleText ||
          input.anyOf ||
          input.within ||
          input.inViewport ||
          input.hasText ||
          input.hasNotText ||
          input.has ||
          input.hasNot
        ? findSemantic()
        : query(input.selector);
    return snapshot(matches, 'matches');
  }
  if (input.action === 'checkedState') {
    const field = target();
    if (
      !visible(field) ||
      !field.matches(
        'input[type=checkbox],input[type=radio],[role=checkbox],[role=switch],[role=radio]',
      )
    )
      throw Error('Control changed after input. Inspect before continuing.');
    const checked = String(checkedState(field));
    return {
      ref: reference(field),
      checked: checked === 'true' ? true : checked === 'false' ? false : null,
    };
  }
  function optionSignature(option) {
    return JSON.stringify([option.value, optionText(option.label), optionGroup(option)]);
  }
  if (input.action === 'selectionState') {
    const field = target();
    const proof = state.selectionProof;
    if (
      !proof ||
      proof.ref !== input.ref ||
      !visible(field) ||
      field.localName !== 'select' ||
      field.multiple !== proof.multiple
    )
      throw Error('Selection changed after input. Inspect the field again.');
    const selected = new Set(field.selectedOptions);
    for (const [index, id] of proof.options.entries()) {
      const option = resolveRef(id);
      if (option.closest('select') !== field || optionSignature(option) !== proof.expected[index])
        throw Error('Selection changed after input. Inspect the options again.');
      if (!selected.has(option)) return false;
    }
    return selected.size === proof.options.length;
  }
  function resolveChoices(el, values, writing) {
    const byValue = new Map();
    const byLabel = new Map();
    const add = (map, key, index) => {
      const entries = map.get(key) ?? [];
      entries.push(index);
      map.set(key, entries);
    };
    values.forEach((item, index) => {
      if (typeof item === 'string') add(byValue, item, index);
      else add(byLabel, optionText(item.label), index);
    });
    const selected = Array.from({ length: values.length }, () => null);
    for (const option of el.options) {
      const disabled = option.matches(':disabled') || option.closest('[aria-disabled=true]');
      if (writing && el.multiple && option.selected && disabled)
        throw Error('Cannot change a disabled option.');
      const matches = byValue.get(option.value) ?? [];
      const labels = byLabel.size ? (byLabel.get(optionText(option.label)) ?? []) : [];
      for (const index of [...matches, ...labels]) {
        const item = values[index];
        if (typeof item !== 'string') {
          if (item.value !== undefined && item.value !== option.value) continue;
          if (item.group !== undefined && optionText(item.group) !== optionGroup(option)) continue;
        }
        if (selected[index])
          throw Error(
            'Ambiguous option. Inspect browser_options and specify a unique label, group or value.',
          );
        selected[index] = option;
      }
    }
    if (selected.some((item) => !item)) throw Error('Option unavailable. Inspect browser_options.');
    if (new Set(selected).size !== selected.length)
      throw Error('Choose distinct options. Two choices resolve to the same option.');
    if (
      writing &&
      selected.some(
        (option) => option.matches(':disabled') || option.closest('[aria-disabled=true]'),
      )
    )
      throw Error('Cannot change a disabled option.');

    return selected;
  }
  function uniqueField(spec, allowMissing = false) {
    if (spec.ref) return target(spec);
    const unique = (query, kind) => {
      let found;
      for (const candidate of findSemantic(query)) {
        if (found) throw Error('Ambiguous ' + kind + '.');
        found = candidate;
      }
      if (!found && !allowMissing) throw Error('Missing ' + kind + '.');
      return found;
    };
    if (Array.isArray(spec.within)) {
      const region = resolvePath(spec.within);
      if (allowMissing && region.missingRegion) return;
      if (region.missingRegion)
        throw Error('Missing region at level ' + region.missingRegion + '.');
      return unique({ ...spec, within: region.within, strictWithin: true }, 'control');
    }
    let within = spec.within;
    if (typeof within === 'object') {
      const region = unique(within, 'region');
      if (!region) return;
      within = reference(region);
    }
    if (within && resolveRef(within).ownerDocument !== document)
      throw Error('Region belongs to another document.');
    return unique({ ...spec, within }, 'control');
  }
  function readProperty(el, read) {
    if (el.ownerDocument !== document || !visible(el))
      throw Error('Expected a visible target in this document.');
    if (
      sensitive(el) ||
      el.closest(
        'input[type=password],input[type=file],[autocomplete*=password],[autocomplete*=one-time-code],[autocomplete*=cc-]',
      )
    )
      throw Error('Cannot read sensitive controls.');
    switch (read) {
      case 'text':
        return rendered(el);
      case 'role':
        return semanticRole(el);
      case 'ref':
        return reference(el);
      case 'enabled':
        return !el.matches(':disabled') && !el.closest('[aria-disabled=true]');
      case 'expanded': {
        if (el.localName === 'details') return el.open;
        const state = el.getAttribute('aria-expanded');
        if (state === 'true' || state === 'false') return state === 'true';
        throw Error('Expected details or an explicit expanded state.');
      }
      case 'checked': {
        if (
          !el.matches(
            'input[type=checkbox],input[type=radio],[role=checkbox],[role=switch],[role=radio]',
          )
        )
          throw Error('Expected a checkbox, switch or radio.');
        const state = String(checkedState(el));
        if (state === 'mixed') return state;
        if (state === 'true' || state === 'false') return state === 'true';
        throw Error('Missing checked state.');
      }
      case 'datetime': {
        const value = el.getAttribute('datetime');
        if (!value || !el.matches('time,ins,del'))
          throw Error('Expected a date or time with a datetime attribute.');
        return value;
      }
      case 'value':
        if (!el.matches('input,textarea,select')) throw Error('Expected a native form control.');
        ensureOrdinaryField(el);
        if (el.matches('select[multiple]'))
          throw Error('Use selected to read a multiple selection.');
        return el.value;
      case 'selected':
        if (el.localName !== 'select') throw Error('Expected a native select.');
        ensureOrdinaryField(el);
        if (el.selectedOptions.length > 50) throw Error('Too many selected options. Use options.');
        return Array.from(el.selectedOptions, (option) => option.label);
      default:
        throw Error('Unsupported field property.');
    }
  }
  function snapshotFields(requested, compare) {
    let size = 0;
    const fields = requested.map((field) => {
      try {
        const element = uniqueField(field.target);
        const value = readProperty(element, field.read);
        if (
          (typeof value === 'string' && value.length > 4000) ||
          (Array.isArray(value) && value.some((item) => item.length > 4000))
        )
          throw Error('Field exceeds 4000 characters. Narrow the target or use paginated reads.');
        if (compare && JSON.stringify(value) !== JSON.stringify(field.expected))
          throw Error('Value changed. Read the fields again before continuing.');
        const result = { name: field.name, read: field.read, value };
        size += JSON.stringify(result).length;
        if (size > 20000) throw Error('Snapshot exceeds 20000 characters. Request fewer fields.');
        return result;
      } catch (error) {
        throw Error('Field ' + field.name + ': ' + error.message);
      }
    });
    return compare ? { matched: true, count: fields.length } : { fields };
  }
  if (input.action === 'readFields' || input.action === 'assertFields')
    return snapshotFields(input.fields, input.action === 'assertFields');
  function checkGuards() {
    if (input.requireForm) assertForm(input.requireForm);
    if (input.requireFields) snapshotFields(input.requireFields, true);
    return { matched: true };
  }
  if (input.action === 'checkGuards') return checkGuards();
  function assertForm(fields) {
    const seen = new Set();
    for (const [index, field] of fields.entries()) {
      try {
        const control = uniqueField(field.target);
        if (control.ownerDocument !== document || !visible(control))
          throw Error('Expected a visible control in this document.');
        if (seen.has(control)) throw Error('Duplicate control.');
        seen.add(control);
        if (sensitive(control)) throw Error('Cannot check sensitive controls.');
        ensureOrdinaryField(control);
        const expected = field.expected;
        if ('checked' in expected) {
          if (
            !control.matches(
              'input[type=checkbox],input[type=radio],[role=checkbox],[role=switch],[role=radio]',
            )
          )
            throw Error('Expected a checkbox, switch or radio.');
          if (String(checkedState(control)) !== String(expected.checked))
            throw Error('Checked state did not match.');
        } else if ('selected' in expected) {
          if (control.localName !== 'select') throw Error('Expected a native select.');
          const choices = expected.selected;
          if (Array.isArray(choices) && !control.multiple)
            throw Error('Arrays require a multiple select.');
          const resolved = resolveChoices(
            control,
            Array.isArray(choices) ? choices : [choices],
            false,
          );
          if (
            control.selectedOptions.length !== resolved.length ||
            resolved.some((option) => !option.selected)
          )
            throw Error('Selection did not match.');
        } else {
          if (
            !control.matches('input,textarea') ||
            control.matches(
              'input[type=checkbox],input[type=radio],input[type=button],input[type=submit],input[type=reset],input[type=image]',
            )
          )
            throw Error('Expected an ordinary text or value field.');
          if (control.value !== expected.value) throw Error('Value did not match.');
        }
      } catch (error) {
        throw Error('Form check ' + (index + 1) + ' failed. ' + error.message);
      }
    }
    return { matched: true, checked: seen.size };
  }
  if (input.action === 'assertForm') return assertForm(input.fields);
  if (input.action === 'options') {
    const field = target();
    if (field.localName !== 'select' || !visible(field))
      throw Error('Choose one visible native select.');
    ensureOrdinaryField(field);
    const source = input.selectedOnly ? field.selectedOptions : field.options;
    const options = [];
    let size = 0;
    for (let i = input.offset; i < source.length && options.length < input.limit; i++) {
      const item = optionInfo(source[i]);
      size += JSON.stringify(item).length;
      if (size > 18000) break;
      options.push(item);
    }
    const end = input.offset + options.length;
    return {
      ref: reference(field),
      multiple: field.multiple,
      disabled: field.matches(':disabled,[aria-disabled=true]'),
      selectedCount: field.selectedOptions.length,
      optionCount: field.options.length,
      total: source.length,
      options,
      nextOffset: end < source.length ? end : null,
    };
  }
  if (input.action === 'form') {
    const scope = input.ref || input.selector ? target() : null;
    const fields =
      'input:not([type=hidden]),textarea,select,[role=checkbox],[role=radio],[role=switch],[contenteditable=true]';
    const matches = scope
      ? scope.matches(fields)
        ? [scope]
        : scope.querySelectorAll(fields)
      : query(fields);
    return snapshot(Array.from(matches).filter(visible), 'fields');
  }
  if (input.action === 'changes') {
    const key = JSON.stringify([
      input.revision,
      input.selector,
      input.role,
      input.within,
      input.inViewport,
    ]);
    const prior = input.since ? state.snapshots.get(input.since) : undefined;
    if (input.since && (!prior || prior.key !== key))
      throw Error(
        'Snapshot expired or query, tab or page changed. Take a new browser_changes baseline.',
      );
    const nodes = new Map();
    const events = [];
    let size = 0;
    for (const element of findSemantic()) {
      const ref = reference(element);
      const d = describe(element);
      const item = {
        ref,
        role: d.role,
        name: d.name,
        disabled: d.disabled,
        expanded: d.expanded,
        selected: d.selected,
        checked: d.checked,
        invalid: d.invalid,
        required: d.required,
        offscreen: d.offscreen,
      };
      size += JSON.stringify(item).length;
      if (nodes.size >= 500 || size > 100000)
        throw Error(
          'Too many controls for an accurate comparison. Use within, selector or role to narrow the snapshot.',
        );
      nodes.set(ref, item);
      if (!prior) continue;
      const before = prior.nodes.get(ref);
      if (!before) events.push({ kind: 'added', current: item });
      else {
        const fields = Object.keys(item).filter((k) => before[k] !== item[k]);
        if (fields.length)
          events.push({ kind: 'changed', fields, previous: before, current: item });
      }
    }
    if (prior)
      for (const [ref, previous] of prior.nodes)
        if (!nodes.has(ref)) events.push({ kind: 'removed', previous });
    const snapshotId = nonce + '-snapshot';
    state.snapshots.set(snapshotId, { key, nodes });
    if (state.snapshots.size > 8) state.snapshots.delete(state.snapshots.keys().next().value);
    return {
      snapshotId,
      baseline: !prior,
      controls: nodes.size,
      changes: events.slice(0, input.limit),
      total: events.length,
      truncated: events.length > input.limit,
    };
  }
  if (input.action === 'dom') {
    const root = input.ref || input.selector ? target() : document.body;
    const blocked =
      'script,style,template,noscript,head,meta,link,object,embed,canvas,svg,math,[hidden],[inert],[aria-hidden="true" i],[contenteditable]:not([contenteditable="false" i]),[role="textbox" i],[role="searchbox" i]';
    const leaf = 'input,textarea,select,option,iframe,audio,video';
    function allowed(el) {
      if (
        el.matches(blocked) ||
        sensitive(el) ||
        el.isContentEditable ||
        el.matches(
          '[autocomplete*="password" i],[autocomplete*="cc-" i],[autocomplete~="one-time-code" i]',
        )
      )
        return false;
      const style = getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility !== 'visible' ||
        style.opacity === '0' ||
        style.contentVisibility === 'hidden'
      )
        return false;
      return style.display === 'contents' || el.getClientRects().length > 0;
    }
    if (!root || root.ownerDocument !== document)
      throw Error('Choose a root in the current document.');
    let ancestry = 0;
    for (let el = root; el; el = el.assignedSlot ?? el.parentElement ?? el.getRootNode().host) {
      if (++ancestry > 250 || !allowed(el) || (el !== root && el.matches(leaf)))
        throw Error('This DOM region is unavailable. Choose a visible, non-sensitive region.');
    }
    const cursors = (state.domCursors ??= new Map());
    for (const [id, entry] of cursors) if (Date.now() - entry.created > 120000) cursors.delete(id);
    const prior = input.cursor ? cursors.get(input.cursor) : undefined;
    function changed() {
      throw Error('DOM cursor expired or the region changed. Restart without cursor.');
    }
    if (input.cursor && (!prior || prior.root.deref() !== root || prior.depth !== input.depth))
      changed();
    const start = prior?.offset ?? 0;
    const prefix = [];
    const nodes = [];
    let offset = 0,
      visited = 0,
      bytes = 0,
      nextCursor = null,
      truncated = false;
    function* children(el) {
      if (el.matches(leaf)) return;
      if (el.localName === 'slot') {
        const assigned = el.assignedNodes();
        if (assigned.length) {
          yield* assigned;
          return;
        }
      }
      yield* (el.shadowRoot ?? el).childNodes;
    }
    function collect(el, depth, parent) {
      if (offset >= 5000) {
        truncated = true;
        return false;
      }
      const index = offset++;
      const nested = [];
      let text = '',
        textTruncated = false;
      for (const child of children(el)) {
        if (++visited > 15000) {
          truncated = true;
          break;
        }
        if (child.nodeType === 1) {
          if (allowed(child)) nested.push(child);
          continue;
        }
        if (child.nodeType !== 3 || textTruncated) continue;
        const raw = child.data;
        const part = raw.slice(0, 2048).replace(/\s+/g, ' ').trim();
        if (part) text += (text ? ' ' : '') + part;
        if (raw.length > 2048 || text.length > 240) {
          textTruncated = true;
          text = text.slice(0, 240).replace(/[\ud800-\udbff]$/, '');
        }
      }
      const ref = reference(el);
      {
        const role = semanticRole(el);
        const node = {
          index,
          depth,
          ref,
          tag: el.localName.slice(0, 64),
          ...(parent ? { parent } : {}),
          ...(role && role !== el.localName ? { role: role.slice(0, 64) } : {}),
          ...(text ? { text } : {}),
          ...(textTruncated ? { textTruncated: true } : {}),
          ...(el.shadowRoot ? { shadow: true } : {}),
          ...(nested.length && depth === input.depth ? { deeper: true } : {}),
          ...(el.matches(':disabled,[aria-disabled="true"]') ? { disabled: true } : {}),
        };
        const snapshot = JSON.stringify(node);
        if (prior && index <= start && prior.prefix[index] !== snapshot) changed();
        prefix.push(snapshot);
        if (index >= start) {
          bytes += snapshot.length + 1;
          if (nodes.length >= input.limit || bytes > 18000) {
            if (!truncated) {
              nextCursor = nonce;
              cursors.set(nonce, {
                root: new WeakRef(root),
                depth: input.depth,
                offset: index,
                prefix,
                created: Date.now(),
              });
              while (cursors.size > 3) cursors.delete(cursors.keys().next().value);
            }
            return false;
          }
          nodes.push(node);
        }
      }
      if (truncated) return false;
      if (depth < input.depth)
        for (const child of nested) if (!collect(child, depth + 1, ref)) return false;
      return true;
    }
    collect(root, 0);
    if (prior && (offset <= start || (truncated && nodes.length === 0))) changed();
    return { root: reference(root), nodes, nextCursor, truncated };
  }
  if (input.action === 'outline') {
    const groupSelector =
      'main,nav,form,fieldset,section,article,aside,header,footer,dialog,table,thead,tbody,tr,li,ul,ol,details,iframe,[role=dialog],[role=alertdialog],[role=region],[role=group],[role=toolbar],[role=navigation],[role=main],[role=treeitem],[role=row],[role=listitem],[role=menu],[role=tablist]';
    const explicitRoot = input.within ? resolveRef(input.within) : undefined;
    const tree = [];
    const groups = new Map();
    const parentOf = (element) =>
      element.parentElement ??
      element.getRootNode().host ??
      element.ownerDocument.defaultView?.frameElement;
    const pathTo = (element) => {
      const path = [];
      for (let parent = parentOf(element); parent && path.length < 12; parent = parentOf(parent)) {
        if (parent.matches(groupSelector) || parent === explicitRoot) path.unshift(parent);
        if (parent === explicitRoot) break;
      }
      return path;
    };
    const groupName = (element) => {
      const label = element.getAttribute('aria-labelledby');
      const labelled = label
        ?.split(/\s+/)
        .slice(0, 5)
        .map((id) => compact(rendered(element.getRootNode().getElementById(id))))
        .filter(Boolean)
        .join(' ');
      const heading = element.querySelector(
        ':scope > :is(legend,summary,caption,h1,h2,h3,h4,h5,h6,[role=heading])',
      );
      const row = element.matches('tr,li,[role=row],[role=listitem]') ? rendered(element) : '';
      return compact(
        element.getAttribute('aria-label') || labelled || rendered(heading) || element.title || row,
      );
    };
    let visited = 0;
    let emitted = 0;
    let size = 0;
    let more = false;
    const candidates = findSemantic({ within: input.within, inViewport: input.inViewport });
    for (const element of candidates) {
      if (
        element.matches(groupSelector) &&
        !element.matches(
          'button,a,input,select,textarea,[tabindex],[onclick],[contenteditable=true]',
        )
      )
        continue;
      if (visited++ < input.offset) continue;
      if (emitted >= input.limit) {
        more = true;
        break;
      }
      const info = describe(element);
      const item = {
        ref: reference(element),
        role: info.role,
        name: info.sensitive ? '' : info.name,
        disabled: info.disabled,
        required: info.required,
        checked: info.checked,
        invalid: info.invalid,
        expanded: info.expanded,
        selected: info.selected,
        sensitive: info.sensitive,
        focused: info.focused,
        offscreen: info.offscreen,
      };
      const path = pathTo(element);
      const additions = path
        .filter((parent) => !groups.has(parent))
        .map((parent) => [
          parent,
          {
            ref: reference(parent),
            role: semanticRole(parent),
            name: groupName(parent),
            children: [],
          },
        ]);
      const bytes =
        JSON.stringify(item).length +
        additions.reduce((total, pair) => total + JSON.stringify(pair[1]).length, 0);
      if (emitted && size + bytes > 20000) {
        more = true;
        break;
      }
      size += bytes;
      for (const [parent, node] of additions) groups.set(parent, node);
      let children = tree;
      for (const parent of path) {
        const branch = groups.get(parent);
        if (!children.includes(branch)) children.push(branch);
        children = branch.children;
      }
      children.push(item);
      emitted++;
    }
    return { tree, controls: emitted, viewport, nextOffset: more ? input.offset + emitted : null };
  }
  if (input.action === 'inspect') {
    const elements = [];
    let count = 0;
    for (const el of findSemantic()) {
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
  function evaluateFields(fields) {
    const pendingFields = [];
    const refs = [];
    for (const field of fields) {
      try {
        const element = uniqueField(field.target, true);
        if (!element || !visible(element)) {
          pendingFields.push(field.name);
          continue;
        }
        const value = readProperty(element, field.read);
        if (JSON.stringify(value) !== JSON.stringify(field.expected))
          pendingFields.push(field.name);
        else refs.push(reference(element));
      } catch (error) {
        throw Error('Field ' + field.name + ': ' + error.message);
      }
    }
    return {
      matched: !pendingFields.length,
      count: refs.length,
      pendingFields,
      signature: JSON.stringify(refs),
    };
  }
  function evaluate(condition, all) {
    const region = Array.isArray(condition.within) ? resolvePath(condition.within) : undefined;
    if (region?.missingRegion)
      return { matched: false, count: 0, signature: '', missingRegion: region.missingRegion };
    const test = region ? { ...condition, within: region.within, strictWithin: true } : condition;
    if (test.urlIncludes && !window.location.href.includes(test.urlIncludes))
      return { matched: false, count: 0, signature: '' };
    if (test.fields) return evaluateFields(test.fields);
    const candidates =
      test.role ||
      test.name ||
      test.label ||
      test.placeholder ||
      test.visibleText ||
      test.anyOf ||
      test.within
        ? findSemantic(test)
        : test.selector
          ? query(test.selector)
          : [document.body];
    const samples = [];
    let count = 0;
    for (const element of candidates) {
      if (!element || !visible(element)) continue;
      if (test.text && !rendered(element).includes(test.text)) continue;
      if (test.state === 'enabled' && element.matches(':disabled,[aria-disabled=true]')) continue;
      if (
        test.state === 'checked' &&
        !element.matches('option:checked') &&
        String(checkedState(element)) !== 'true'
      )
        continue;
      if (test.state === 'focused' && element.getRootNode().activeElement !== element) continue;
      if (test.state === 'disabled' && !element.matches(':disabled,[aria-disabled=true]')) continue;
      if (test.state === 'unchecked' && String(checkedState(element)) !== 'false') continue;
      if (test.state === 'expanded' && !element.matches('details[open],[aria-expanded=true]'))
        continue;
      if (
        test.state === 'collapsed' &&
        !element.matches('details:not([open]),[aria-expanded=false]')
      )
        continue;
      if (test.state === 'invalid' && !element.matches(':invalid,[aria-invalid=true]')) continue;
      if (test.state === 'selected' && !element.matches('option:checked,[aria-selected=true]'))
        continue;
      count++;
      if (test.stableMs && count <= 50) {
        const box = position(element);
        const content = rendered(element);
        samples.push([
          reference(element),
          box,
          content.length,
          content.slice(0, 500),
          content.slice(-100),
        ]);
      }
      if (!all && test.count === undefined && !test.stableMs) break;
    }
    const matched = test.count === undefined ? count > 0 : count === test.count;
    return {
      count,
      matched: test.state === 'hidden' ? !matched : matched,
      signature: JSON.stringify([count, samples, region?.references]),
    };
  }
  if (input.action === 'probe') return input.tests.map((test) => evaluate(test, true));
  if (input.action === 'wait') return evaluate(input, false);
  if (input.action === 'watchDraft' || input.action === 'draftStatus') {
    const install = input.action === 'watchDraft';
    if (!install && state.edited) return 'edited';
    const watched = (state.draftRoots ??= new WeakSet());
    const mark = () => {
      state.edited = true;
    };
    const scan = (root) => {
      const queue = [root];
      let documents = 0;
      let visited = 0;
      let incomplete = false;
      for (const current of queue) {
        if (current.nodeType === 9) documents++;
        if (!watched.has(current)) {
          if (!install) incomplete = true;
          else {
            watched.add(current);
            for (const event of ['input', 'change', 'compositionstart', 'paste', 'cut', 'drop'])
              current.addEventListener(event, mark, { capture: true, once: true });
            current.addEventListener(
              'load',
              (event) => {
                const frame = event.target;
                if (
                  (frame?.localName === 'iframe' || frame?.localName === 'frame') &&
                  frame.contentDocument
                )
                  scan(frame.contentDocument);
              },
              true,
            );
          }
        }
        for (const node of current.querySelectorAll('*')) {
          if (++visited > 50000) return null;
          if (node.shadowRoot) queue.push(node.shadowRoot);
          if (node.localName === 'iframe' || node.localName === 'frame') {
            if (node.contentDocument) queue.push(node.contentDocument);
            else incomplete = true;
          }
        }
      }
      return { queue, documents, incomplete };
    };
    const coverage = scan(document);
    if (install) return true;
    if (!coverage) return 'unknown';
    let visited = 0;
    for (const root of coverage.queue)
      for (const field of root.querySelectorAll('input,textarea,select')) {
        if (++visited > 2000) return 'unknown';
        if (field.localName === 'select') {
          const options = Array.from(field.options);
          if (options.length > 2000) return 'unknown';
          const implicit =
            !field.multiple && field.size <= 1 && !options.some((option) => option.defaultSelected)
              ? options.find((option) => !option.matches(':disabled'))
              : undefined;
          if (
            options.some(
              (option) => option.selected !== (option.defaultSelected || option === implicit),
            )
          )
            return 'edited';
        } else if (field.type === 'checkbox' || field.type === 'radio') {
          if (field.checked !== field.defaultChecked) return 'edited';
        } else if (field.type === 'file') {
          if (field.files?.length) return 'edited';
        } else if (field.type !== 'hidden' && field.value !== field.defaultValue) return 'edited';
      }
    return coverage.incomplete || coverage.documents !== input.documents ? 'unknown' : 'clean';
  }
  if (input.action === 'find') {
    const root = input.ref || input.selector ? target() : document.body;
    if (!root || !visible(root)) throw Error('Choose a visible search region.');
    const excluded =
      'input,textarea,select,option,script,style,template,noscript,[contenteditable],[role=textbox],[hidden],[inert],[aria-hidden=true]';
    const reject = (element) => sensitive(element) || element.matches(excluded);
    const host = (element) => element.parentElement ?? element.getRootNode().host;
    let ancestor = root;
    while (ancestor) {
      const css = getComputedStyle(ancestor);
      if (
        reject(ancestor) ||
        css.opacity === '0' ||
        css.display === 'none' ||
        css.visibility === 'hidden'
      )
        throw Error('Choose visible non-editable page text.');
      ancestor = host(ancestor);
    }
    const blocks = [];
    let container;
    let content = '';
    let visited = 0;
    let length = 0;
    let truncated = false;
    const flush = () => {
      const text = content.replace(/\s+/gu, ' ').trim();
      if (text) blocks.push({ element: container, text });
      content = '';
    };
    const stack = [{ node: root, block: root }];
    while (stack.length) {
      const { node, block } = stack.pop();
      if (++visited > 50000 || length >= 1000000) {
        truncated = true;
        break;
      }
      if (node.nodeType === 3) {
        if (container !== block) {
          flush();
          container = block;
        }
        const value = node.nodeValue || '';
        content += value.slice(0, 1000000 - length);
        length += value.length;
        if (length > 1000000) {
          truncated = true;
          break;
        }
        continue;
      }
      if (node.nodeType !== 1 || reject(node) || node.localName === 'iframe') continue;
      const style = getComputedStyle(node);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.opacity === '0' ||
        style.contentVisibility === 'hidden'
      )
        continue;
      if (node.localName === 'br') {
        content += ' ';
        continue;
      }
      const region = style.display === 'inline' || style.display === 'contents' ? block : node;
      const children =
        node.localName === 'slot'
          ? node.assignedNodes({ flatten: true })
          : (node.shadowRoot ?? node).childNodes;
      const capacity = Math.max(0, 50000 - visited - stack.length);
      if (children.length > capacity) truncated = true;
      for (let index = Math.min(children.length, capacity) - 1; index >= 0; index--)
        stack.push({ node: children[index], block: region });
    }
    flush();
    const queryText = input.query.replace(/\s+/gu, ' ');
    const key = JSON.stringify([queryText, input.caseSensitive]);
    const cursors = (state.searchCursors ??= new Map());
    for (const [id, entry] of cursors) if (Date.now() - entry.created > 120000) cursors.delete(id);
    const previous = input.cursor ? cursors.get(input.cursor) : undefined;
    if (
      input.cursor &&
      (!previous ||
        previous.key !== key ||
        previous.root.deref() !== root ||
        previous.truncated !== truncated ||
        previous.blocks.length !== blocks.length ||
        blocks.some(
          ({ text, element }, i) =>
            previous.blocks[i].text !== text || previous.blocks[i].element.deref() !== element,
        ))
    )
      throw Error('Search expired or text changed. Start again without cursor.');
    const escaped = Array.from(queryText, (ch) =>
      '\\^$.*+?()[]{}|'.includes(ch) ? '\\' + ch : ch,
    ).join('');
    const pattern = new RegExp(escaped, input.caseSensitive ? 'gu' : 'giu');
    const offset = previous?.offset ?? 0;
    const matches = [];
    let total = 0;
    for (const { text, element } of blocks) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const index = total++;
        if (index < offset || matches.length >= input.limit) continue;
        const start = match.index,
          end = pattern.lastIndex;
        let left = Math.max(0, start - input.context),
          right = Math.min(text.length, end + input.context);
        if (left > 0 && /[\uDC00-\uDFFF]/u.test(text[left])) left--;
        if (right < text.length && /[\uDC00-\uDFFF]/u.test(text[right])) right++;
        matches.push({
          index,
          ref: reference(element),
          role: semanticRole(element).slice(0, 80),
          before: text.slice(left, start),
          match: match[0],
          after: text.slice(end, right),
          moreBefore: left > 0,
          moreAfter: right < text.length,
        });
      }
    }
    let nextCursor = null;
    if (offset + matches.length < total) {
      nextCursor = nonce;
      cursors.set(nextCursor, {
        key,
        root: new WeakRef(root),
        blocks: blocks.map(({ element, text }) => ({ element: new WeakRef(element), text })),
        offset: offset + matches.length,
        created: Date.now(),
        truncated,
      });
      if (cursors.size > 3) cursors.delete(cursors.keys().next().value);
    }
    return { matches, total, offset, nextCursor, truncated };
  }
  if (input.action === 'resultText') {
    const node = target();
    const excluded =
      'input,textarea,select,option,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=searchbox],[autocomplete]';
    if (
      !visible(node) ||
      sensitive(node) ||
      node.isContentEditable ||
      node.closest(excluded) ||
      node.querySelector(excluded) ||
      node.getRootNode() !== document ||
      node.shadowRoot
    )
      throw Error('Choose a visible, non-editable text element in the main document.');
    let visited = 0;
    for (const descendant of node.querySelectorAll('*'))
      if (
        ++visited > 5000 ||
        descendant.shadowRoot ||
        descendant.isContentEditable ||
        sensitive(descendant)
      )
        throw Error('Choose a smaller plain text element.');
    const value = rendered(node);
    if (!value.trim() || value.length > input.limit)
      throw Error('Saving and comparing requires complete, nonempty text within the limit.');
    return { text: value, nextOffset: null };
  }
  if (input.action === 'text') {
    const root = input.ref || input.selector ? target() : document.body;
    const value = rendered(root);
    const end = input.offset + input.limit;
    return {
      viewport,
      text: value.slice(input.offset, end),
      nextOffset: value.length > end ? end : null,
    };
  }
  if (input.action === 'compare') {
    function extract(field) {
      let match;
      let count = 0;
      try {
        for (const element of query(field.selector)) {
          if (!visible(element)) continue;
          match = element;
          count++;
        }
      } catch {
        return { status: 'invalid-selector', count: 0 };
      }
      if (!match) return { status: 'missing', count: 0 };
      if (count !== 1) return { status: 'ambiguous', count };
      if (sensitive(match)) return { status: 'unavailable', count };
      let value;
      if (field.read === 'text') value = rendered(match).replace(/\s+/g, ' ').trim();
      if (field.read === 'name') {
        value = describe(match).name;
        if (value.length >= 200) return { status: 'too-long', count };
      }
      if (field.read === 'datetime') value = match.getAttribute('datetime');
      if (field.read === 'href' && match.matches('a[href]') && /^https?:/.test(match.href))
        value = match.href;
      if (field.read === 'checked') {
        if (match.matches('input[type=checkbox],input[type=radio]') && !match.indeterminate)
          value = match.checked;
        else if (match.matches('[aria-checked=true],[aria-checked=false]'))
          value = match.getAttribute('aria-checked') === 'true';
      }
      if (value == null || value === '') return { status: 'unavailable', count };
      if (typeof value === 'string' && value.length > 512) return { status: 'too-long', count };
      return { status: 'ok', value };
    }
    return Object.fromEntries(
      Object.entries(input.fields).map(([name, field]) => [name, extract(field)]),
    );
  }
  if (input.action === 'datasets') {
    const scope = input.within ? resolveRef(input.within) : document;
    if (scope !== document && scope.getRootNode() !== document)
      throw Error('Choose a region in the main document.');
    const rowTypes = 'tbody > tr,[role=row],li,[role=listitem],article,[role=article]';
    const cellTypes = ':scope > :is(td,th,[role=cell],[role=gridcell],[role=rowheader])';
    function locator(node) {
      const path = [];
      for (let part = node; part && path.length < 18; part = part.parentElement) {
        const tag = globalThis.CSS.escape(part.localName);
        if (part.id && part.id.length <= 80) {
          const anchor = '#' + globalThis.CSS.escape(part.id);
          if (document.querySelectorAll(anchor).length === 1) {
            path.unshift(anchor);
            break;
          }
        }
        let index = 1;
        for (
          let sibling = part.previousElementSibling;
          sibling;
          sibling = sibling.previousElementSibling
        )
          if (sibling.localName === part.localName) index++;
        path.unshift(tag + ':nth-of-type(' + index + ')');
      }
      const result = path.join(' > ');
      if (
        result.length > 440 ||
        document.querySelectorAll(result).length !== 1 ||
        document.querySelector(result) !== node
      )
        return null;
      return result;
    }
    const groups = new Map();
    let scanned = 0;
    let truncated = false;
    for (const row of scope.querySelectorAll(rowTypes)) {
      if (++scanned > 3000) {
        truncated = true;
        break;
      }
      if (
        !visible(row) ||
        row.closest('thead,tfoot') ||
        row.querySelector(':scope > [role=columnheader]')
      )
        continue;
      const parent = row.parentElement;
      if (!parent) continue;
      const type = row.matches('tr,[role=row]')
        ? 'table'
        : row.matches('li,[role=listitem]')
          ? 'list'
          : 'articles';
      let kinds = groups.get(parent);
      if (!kinds) {
        kinds = new Map();
        groups.set(parent, kinds);
      }
      if (!kinds.has(type)) kinds.set(type, []);
      kinds.get(type).push(row);
    }
    const cards = new Map();
    const excluded =
      'nav,form,aside,header,footer,table,ul,ol,li,article,[role=navigation],[role=menu],[role=toolbar],[role=grid],[role=list],[role=table],[role=row],[role=listitem],[role=article],[contenteditable=true]';
    const cardElements = 'div:not([role]),section:not([role])';
    const cardParents = new Set();
    for (const node of scope.querySelectorAll(cardElements)) {
      if (++scanned > 6000) {
        truncated = true;
        break;
      }
      const parent = node.parentElement;
      if (
        !parent ||
        parent.childElementCount < 3 ||
        parent.childElementCount > 1000 ||
        parent === document.body ||
        parent.closest(excluded) ||
        node.childElementCount === 0
      )
        continue;
      cardParents.add(parent);
    }
    function cardFields(rows) {
      const first = rows[0];
      const fields = [];
      const paths = new Set();
      const walk = (node, path, depth) => {
        if (depth > 4 || fields.length >= 10 || paths.size >= 48) return;
        for (const child of Array.from(node.children).slice(0, 16)) {
          if (fields.length >= 10 || paths.size >= 48) break;
          if (
            !visible(child) ||
            child.matches(
              'button,textarea,input,select,script,style,svg,form,[role=button],[contenteditable=true]',
            )
          )
            continue;
          const tag = globalThis.CSS.escape(child.localName);
          const siblings = node.querySelectorAll(':scope > ' + tag);
          const token = Array.from(child.classList)
            .slice(0, 6)
            .find((value) => {
              if (value.length > 48) return false;
              const match = path + ' > ' + tag + '.' + globalThis.CSS.escape(value);
              return rows.every((row) => row.querySelectorAll(match).length === 1);
            });
          const index = Array.from(siblings).indexOf(child) + 1;
          const positional = !token && siblings.length > 1;
          if (
            positional &&
            !rows.every(
              (row) => row.querySelectorAll(path + ' > ' + tag).length === siblings.length,
            )
          )
            continue;
          const part = token
            ? tag + '.' + globalThis.CSS.escape(token)
            : positional
              ? tag + ':nth-of-type(' + index + ')'
              : tag;
          const selector = path + ' > ' + part;
          if (paths.has(selector) || selector.length > 450) continue;
          paths.add(selector);
          if (child.childElementCount && !child.matches('time[datetime]')) {
            walk(child, selector, depth + 1);
            continue;
          }
          const nodes = [];
          for (const row of rows) {
            const matches = row.querySelectorAll(selector);
            const match = matches[0];
            if (
              matches.length !== 1 ||
              !visible(match) ||
              sensitive(match) ||
              match.childElementCount ||
              match.closest('form,button,[contenteditable=true],[role=button]') ||
              !compact(rendered(match))
            )
              break;
            nodes.push(match);
          }
          if (nodes.length !== rows.length) continue;
          const date = nodes.every((item) => item.matches('time[datetime]') && item.dateTime);
          const title = child.matches('h1,h2,h3,h4,h5,h6,[role=heading]');
          const name = date ? 'date' : title ? 'heading' : 'field' + (fields.length + 1);
          if (fields.some((field) => field.name === name)) continue;
          fields.push({
            name,
            label: token ?? child.localName,
            spec: { selector, read: date ? 'datetime' : 'text' },
            nodes,
          });
        }
      };
      walk(first, ':scope', 0);
      return fields;
    }
    let candidates = 0;
    let work = 0;
    for (const parent of cardParents) {
      if (++candidates > 200 || work > 12000) {
        truncated = true;
        break;
      }
      if (groups.has(parent)) continue;
      const siblings = Array.from(parent.children).filter(
        (node) => node.matches(cardElements) && visible(node),
      );
      if (siblings.length < 3) continue;
      const patterns = new Map();
      for (const row of siblings) {
        const tag = row.localName;
        for (const suffix of [
          tag,
          ...Array.from(row.classList)
            .filter((value) => value.length <= 48)
            .slice(0, 4)
            .map((value) => tag + '.' + globalThis.CSS.escape(value)),
        ]) {
          if (!patterns.has(suffix)) patterns.set(suffix, []);
          patterns.get(suffix).push(row);
        }
      }
      const choices = Array.from(patterns)
        .filter(([, rows]) => rows.length >= 3)
        .sort(
          (a, b) =>
            b[1].length - a[1].length || Number(b[0].includes('.')) - Number(a[0].includes('.')),
        );
      const tried = new Set();
      for (const [suffix, rows] of choices.slice(0, 6)) {
        const sample = rows.slice(0, 100);
        const signature = sample.map((row) => siblings.indexOf(row)).join(',');
        if (tried.has(signature)) continue;
        tried.add(signature);
        work += sample.length * 12;
        if (work > 12000) {
          truncated = true;
          break;
        }
        if (
          sample.some(
            (row) =>
              row.matches(excluded) ||
              row.querySelector('table,form,ul,ol,article,[role=grid],[role=list]'),
          )
        )
          continue;
        const layout = cardFields(sample);
        if (
          layout.length < 2 ||
          !layout.some(
            (field) => new Set(field.nodes.map((node) => compact(rendered(node)))).size > 1,
          )
        )
          continue;
        cards.set(parent, { suffix, layout });
        groups.set(parent, new Map([['cards', rows]]));
        break;
      }
    }
    const entries = [];
    let index = 0;
    let size = 0;
    for (const [parent, kinds] of groups) {
      for (const [type, rows] of kinds) {
        if (type !== 'table' && rows.length < 2) continue;
        if (index++ < input.offset) continue;
        if (entries.length >= input.limit || size >= 18000)
          return { datasets: entries, nextOffset: index - 1, truncated };
        const base = locator(parent);
        const suffix =
          type === 'cards'
            ? cards.get(parent).suffix
            : type === 'table'
              ? ':is(tr,[role=row]):not(:has(> [role=columnheader]))'
              : type === 'list'
                ? ':is(li,[role=listitem])'
                : ':is(article,[role=article])';
        const selector = base && base + ' > ' + suffix;
        const warnings = type === 'cards' ? ['inferred-layout'] : [];
        if (
          type === 'cards' &&
          cards.get(parent).layout.some((field) => field.spec.selector.includes(':nth-of-type('))
        )
          warnings.push('positional-fields');
        const valid =
          selector &&
          selector.length <= 500 &&
          Array.from(document.querySelectorAll(selector)).filter(visible).length === rows.length;
        if (!valid) warnings.push('unstable-selector');
        let container;
        for (
          let node = parent;
          node && node !== document.scrollingElement;
          node = node.parentElement
        ) {
          if (
            node.clientHeight > 0 &&
            node.scrollHeight > node.clientHeight &&
            ['auto', 'scroll', 'overlay'].includes(getComputedStyle(node).overflowY)
          ) {
            container = locator(node);
            if (!container) warnings.push('unstable-container');
            break;
          }
        }
        const region =
          type === 'cards'
            ? parent
            : (parent.closest('table,[role=table],[role=grid],ul,ol,[role=list],section,main') ??
              parent);
        const title = compact(
          region.getAttribute('aria-label') ||
            region.querySelector(':scope > caption,:scope > h1,:scope > h2')?.innerText,
        );
        const headers =
          type === 'table'
            ? Array.from(
                region.querySelectorAll('thead tr:last-child > :is(th,td),[role=columnheader]'),
              ).filter(
                (el) => visible(el) && el.closest('table,[role=table],[role=grid]') === region,
              )
            : [];
        const inspected = rows.slice(0, 100);
        const cells = inspected.map((row) => Array.from(row.querySelectorAll(cellTypes)));
        const width = cells[0]?.length ?? 0;
        const irregular =
          type === 'table' &&
          (!width ||
            cells.some(
              (line) =>
                line.length !== width ||
                line.some(
                  (cell, i) =>
                    (cell.cellIndex >= 0 && cell.cellIndex !== i) ||
                    cell.colSpan > 1 ||
                    (cell.rowSpan !== undefined && cell.rowSpan !== 1) ||
                    cell.getAttribute('aria-colspan') > 1 ||
                    cell.getAttribute('aria-rowspan') > 1,
                ),
            ) ||
            (headers.length > 0 && headers.length !== width));
        if (irregular) warnings.push('irregular-cells');
        if (width > 12) warnings.push('column-limit');
        if (rows.length > inspected.length) warnings.push('sampled-keys');
        const fields = {};
        const labels = {};
        const candidateKeys = [];
        const samples = inspected.slice(0, input.sample).map(() => ({}));
        function add(field, label, spec, nodes) {
          if (Object.keys(fields).length >= 12) return;
          fields[field] = spec;
          labels[field] = label;
          const values = nodes.map((node) => {
            if (
              !node ||
              !visible(node) ||
              sensitive(node) ||
              node.querySelector('input,textarea,select,[contenteditable=true]')
            )
              return null;
            if (spec.read === 'datetime') return compact(node.getAttribute('datetime')) || null;
            if (spec.read === 'href')
              return /^https?:/.test(node.href) && node.href.length < 1024 ? node.href : null;
            return compact(rendered(node)) || null;
          });
          samples.forEach((sample, i) => {
            sample[field] = values[i]?.slice(0, 100) ?? null;
          });
          if (
            nodes.length > 1 &&
            values.every((value) => value && value.length < (spec.read === 'href' ? 1024 : 200)) &&
            new Set(values).size === values.length
          )
            candidateKeys.push(field);
        }
        if (type === 'table' && !irregular) {
          for (let i = 0; i < Math.min(width, 12); i++) {
            const nodes = cells.map((line) => line[i]);
            if (nodes.some((node) => node !== node.parentElement.children[i])) {
              warnings.push('irregular-cells');
              break;
            }
            if (!nodes.some(visible)) continue;
            add(
              'column' + (i + 1),
              compact(rendered(headers[i])),
              { selector: ':scope > :nth-child(' + (i + 1) + ')', read: 'text' },
              nodes,
            );
          }
        } else if (type === 'cards') {
          for (const field of cards.get(parent).layout)
            add(field.name, field.label, field.spec, field.nodes);
        } else add('text', '', { read: 'text' }, inspected);
        if (inspected.every((row) => row.querySelectorAll('a[href]').length === 1))
          add(
            'link',
            '',
            { selector: 'a[href]', read: 'href' },
            inspected.map((row) => row.querySelector('a[href]')),
          );
        const entry = {
          type,
          title,
          ref: reference(region),
          matched: rows.length,
          checked: inspected.length,
          selector: valid ? selector : null,
          container,
          fields,
          labels,
          candidateKeys,
          samples,
          warnings,
        };
        size += JSON.stringify(entry).length;
        entries.push(entry);
      }
    }
    return { datasets: entries, nextOffset: null, truncated };
  }
  if (input.action === 'rows' || input.action === 'collect' || input.action === 'paginate') {
    function extract(row, spec) {
      const node = spec.selector ? row.querySelector(spec.selector) : row;
      if (!node || !visible(node) || sensitive(node)) return null;
      switch (spec.read) {
        case 'href':
          return node.matches('a[href]') && /^https?:/.test(node.href)
            ? node.href.slice(0, 1024)
            : null;
        case 'name':
          return describe(node).name;
        case 'ref':
          return reference(node);
        case 'checked':
          return describe(node).checked ?? null;
        case 'datetime':
          return compact(node.getAttribute('datetime'));
        default:
          return compact(rendered(node));
      }
    }
    if (input.action === 'paginate') {
      const waiting = { rows: [], next: 'missing', busy: true };
      if (
        input.busy &&
        Array.from(document.querySelectorAll(input.busy)).some((node) => visible(node))
      )
        return waiting;
      const rows = [];
      let size = 0;
      for (const row of document.querySelectorAll(input.selector)) {
        if (!visible(row)) continue;
        if (row.closest('[aria-busy=true]')) return waiting;
        const data = Object.fromEntries(
          Object.entries(input.fields).map(([name, spec]) => {
            if (spec.selector && row.querySelectorAll(spec.selector).length !== 1)
              return [name, null];
            const value = extract(row, spec);
            if (
              name === input.key &&
              typeof value === 'string' &&
              value.length >= (spec.read === 'href' ? 1024 : 200)
            )
              return [name, null];
            return [name, value];
          }),
        );
        size += JSON.stringify(data).length;
        if (rows.length >= 200 || size > 40000) return { rows: [], next: 'overflow' };
        rows.push(data);
      }
      const buttons = Array.from(document.querySelectorAll(input.next.selector)).filter(visible);
      if (!buttons.length) return { rows, next: 'missing' };
      const button = buttons[0];
      if (buttons.length !== 1) return { rows, next: 'ambiguous' };
      if (
        !button.matches('a[href],button,[role=button],[role=link]') ||
        sensitive(button) ||
        button.matches('a[download],a[target=_blank]') ||
        (button.closest('form') && button.matches('button:not([type=button])'))
      )
        return { rows, next: 'unsupported' };
      if (button.closest('[aria-busy=true]')) return waiting;
      if (describe(button).name !== input.next.name) return { rows, next: 'changed' };
      if (button.closest('[inert]') || button.parentElement?.closest('[aria-disabled=true]'))
        return { rows, next: 'unsupported' };
      if (button.matches(':disabled,[aria-disabled=true]')) {
        if (!input.endMarker) return { rows, next: 'disabled' };
        const markers = Array.from(document.querySelectorAll(input.endMarker)).filter((node) =>
          visible(node),
        );
        return {
          rows,
          next: 'disabled',
          endConfirmed: markers.length === 1 && !markers[0].closest('[aria-busy=true]'),
        };
      }
      return { rows, next: 'ready', ref: reference(button) };
    }
    if (input.action === 'collect') {
      let container = document.scrollingElement;
      if (input.container) {
        const all = Array.from(
          input.documentOnly ? document.querySelectorAll(input.container) : query(input.container),
        );
        if (all.length !== 1 || !visible(all[0]) || all[0].ownerDocument !== document)
          throw Error('Choose one visible list container in this document.');
        container = all[0];
      }
      if (!container || !container.clientHeight) throw Error('No visible scrolling area.');
      const containerRef = reference(container);
      if (input.containerRef && input.containerRef !== containerRef)
        throw Error('The list container was replaced. Inspect again.');
      const pending = (state.pendingScrolls ??= new WeakSet());
      const stateOfList = () => ({
        containerRef,
        pendingScroll: pending.has(container),
        y: container.scrollTop,
        height: container.clientHeight,
        maxY: Math.max(0, container.scrollHeight - container.clientHeight),
      });
      const waiting = () => ({
        ...stateOfList(),
        busy: true,
        deferred: input.advance,
        rows: [],
        overflow: false,
      });
      if (
        container.closest('[aria-busy=true]') ||
        (input.busy && Array.from(document.querySelectorAll(input.busy)).some(visible))
      )
        return waiting();
      const markers = input.endMarker
        ? Array.from(document.querySelectorAll(input.endMarker)).filter(visible)
        : [];
      const endConfirmed = markers.length === 1 && !markers[0].closest('[aria-busy=true]');
      const area = input.container
        ? position(container)
        : { top: 0, bottom: innerHeight, left: 0, right: innerWidth };
      const rows = [];
      let size = 0;
      let overflow = false;
      const queryRows = input.container
        ? container.querySelectorAll(input.selector)
        : input.documentOnly
          ? document.querySelectorAll(input.selector)
          : query(input.selector);
      const inView = [];
      for (const row of queryRows) {
        if (row.ownerDocument !== document || !visible(row)) continue;
        const box = position(row);
        if (
          box.top >= area.bottom ||
          box.bottom <= area.top ||
          box.left >= area.right ||
          box.right <= area.left
        )
          continue;
        if (row.closest('[aria-busy=true]')) return waiting();
        inView.push(row);
      }
      if (input.advance && !pending.has(container)) {
        const before = container.scrollTop;
        container.scrollBy({
          top: Math.max(1, Math.floor(container.clientHeight * 0.65)),
          behavior: 'instant',
        });
        if (container.scrollTop !== before) {
          pending.add(container);
          const source = container === document.scrollingElement ? document : container;
          source.addEventListener('scroll', () => pending.delete(container), {
            once: true,
            passive: true,
          });
          return { ...stateOfList(), rows: [], overflow: false };
        }
      }

      if (
        pending.has(container) ||
        (input.endMarker &&
          !endConfirmed &&
          container.scrollTop >= container.scrollHeight - container.clientHeight - 1)
      )
        return { ...stateOfList(), endConfirmed, rows: [], overflow: false };
      for (const row of inView) {
        const data = Object.fromEntries(
          Object.entries(input.fields).map(([name, spec]) => {
            if (
              input.summaryFields?.includes(name) &&
              spec.selector &&
              row.querySelectorAll(spec.selector).length !== 1
            )
              return [name, null];
            const value = extract(row, spec);
            if (name === input.key) {
              if (spec.selector && row.querySelectorAll(spec.selector).length !== 1)
                return [name, null];
              if (typeof value === 'string' && value.length >= (spec.read === 'href' ? 1024 : 200))
                return [name, null];
            }
            return [name, value];
          }),
        );
        size += JSON.stringify(data).length;
        if (rows.length >= 200 || size > 40000) {
          overflow = true;
          break;
        }
        rows.push(data);
      }
      return { ...stateOfList(), endConfirmed, rows, overflow };
    }
    const matches = Array.from(
      input.documentOnly ? document.querySelectorAll(input.selector) : query(input.selector),
    ).filter(visible);
    let size = 0;
    const rows = [];
    for (let i = input.offset; i < Math.min(matches.length, input.offset + input.limit); i++) {
      const el = matches[i];
      if (size >= 24000) break;
      if (input.fields) {
        const fields = Object.fromEntries(
          Object.entries(input.fields).map(([key, spec]) => [key, extract(el, spec)]),
        );
        size += JSON.stringify(fields).length;
        rows.push({ ref: reference(el), fields });
        continue;
      }
      const cells = Array.from(el.querySelectorAll('td,th'))
        .slice(0, 25)
        .map((cell) => compact(rendered(cell)));
      size += JSON.stringify(cells).length;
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
  if (input.action === 'scroll' || input.action === 'scrollContext') {
    const node = input.ref || input.selector ? target() : document.scrollingElement;
    if (!node) throw Error('No scrollable document.');
    const doc = node.ownerDocument;
    const viewport = doc.scrollingElement;
    function geometry(element) {
      const style = getComputedStyle(element);
      const rangeX = Math.max(0, element.scrollWidth - element.clientWidth);
      const rangeY = Math.max(0, element.scrollHeight - element.clientHeight);
      const enabled = (value) =>
        element === viewport
          ? !['hidden', 'clip'].includes(value)
          : ['scroll', 'auto', 'overlay'].includes(value);
      const horizontal = enabled(style.overflowX) && rangeX > 0;
      const vertical = enabled(style.overflowY) && rangeY > 0;
      const rtl = style.direction === 'rtl';
      const minX = rtl ? -rangeX : 0;
      const maxX = rtl ? 0 : rangeX;
      const reversed = style.display.includes('flex') && style.flexDirection === 'column-reverse';
      const minY = reversed ? -rangeY : 0;
      const maxY = reversed ? 0 : rangeY;
      const x = element.scrollLeft,
        y = element.scrollTop;
      return {
        containerRef: reference(element),
        document: element === viewport,
        horizontal,
        vertical,
        rtl,
        x,
        y,
        minX,
        minY,
        maxX,
        maxY,
        atLeft: x <= minX + 0.5,
        atRight: x >= maxX - 0.5,
        atTop: y <= minY + 0.5,
        atBottom: y >= maxY - 0.5,
        remainingX: Math.max(0, maxX - x),
        remainingY: Math.max(0, maxY - y),
        width: element.clientWidth,
        height: element.clientHeight,
      };
    }
    const ancestors = [];
    if (input.action === 'scrollContext' || input.nearest) {
      for (let item = node, depth = 0; item && depth < 128; depth++) {
        const info = geometry(item);
        if (info.horizontal || info.vertical || info.document) ancestors.push({ item, info });
        if (item === viewport) break;
        item = item.assignedSlot ?? item.parentElement ?? item.getRootNode().host;
      }
    }
    if (input.action === 'scrollContext')
      return { targetRef: reference(node), containers: ancestors.map((entry) => entry.info) };
    const element = input.nearest
      ? ancestors.find(({ info }) => (!input.dx || info.horizontal) && (!input.dy || info.vertical))
          ?.item
      : node;
    if (!element)
      throw Error('No scrollable ancestor for the requested axes. Inspect browser_scroll_context.');
    const before = geometry(element);
    const left = before.horizontal ? input.dx : 0;
    const top = before.vertical ? input.dy : 0;
    if (left || top) element.scrollBy({ top, left, behavior: 'instant' });
    const after = geometry(element);
    const deltaX = after.x - before.x,
      deltaY = after.y - before.y;
    const outcome = (amount, available, delta, start, end) =>
      !amount
        ? 'idle'
        : !available
          ? 'not-scrollable'
          : delta
            ? 'moved'
            : (amount < 0 ? start : end)
              ? 'boundary'
              : 'blocked';
    return {
      ...after,
      deltaX,
      deltaY,
      moved: !!(deltaX || deltaY),
      resultX: outcome(input.dx, before.horizontal, deltaX, after.atLeft, after.atRight),
      resultY: outcome(input.dy, before.vertical, deltaY, after.atTop, after.atBottom),
    };
  }
  function ensureOrdinaryField(element) {
    const field = element?.closest('label')?.control ?? element;
    if (field && sensitive(field))
      throw Error('Ask the user to take over sensitive fields and file selection.');
  }
  if (input.action === 'links' || input.action === 'verifyLinks') {
    const readLink = (element) => {
      if (
        element.ownerDocument !== document ||
        !element.matches('a[href]') ||
        element.hasAttribute('download') ||
        !element.getAttribute('href')?.trim() ||
        !visible(element) ||
        typeof element.href !== 'string' ||
        element.href.length > 4096
      )
        return null;
      let parent = element;
      while (parent) {
        if (
          parent.matches(
            '[aria-disabled=true],[inert],[hidden],[aria-hidden=true],[contenteditable]',
          ) ||
          getComputedStyle(parent).opacity === '0'
        )
          return null;
        parent = parent.parentElement ?? parent.getRootNode().host;
      }
      let url;
      try {
        url = new globalThis.URL(element.href);
      } catch {
        return null;
      }
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        !url.hostname ||
        url.href.split('#')[0] === window.location.href.split('#')[0]
      )
        return null;
      if (input.sameOrigin && url.origin !== window.location.origin) return null;
      const name = describe(element).name;
      if (input.name && !name.toLowerCase().includes(input.name.toLowerCase())) return null;
      return { name, href: url.href };
    };
    if (input.action === 'verifyLinks') {
      for (const expected of input.links) {
        const actual = readLink(resolveRef(expected.ref));
        if (!actual || actual.name !== expected.name || actual.href !== expected.href)
          throw Error(
            'Link changed or unavailable. Refresh browser_links before opening any pages.',
          );
      }
      return true;
    }
    const scope = input.within ? resolveRef(input.within) : null;
    if (scope && scope.ownerDocument !== document) throw Error('Choose a region in this document.');
    let seen = 0,
      size = 0,
      scanned = 0;
    const links = [];
    for (const element of query('a[href]')) {
      if (++scanned > 50000) return { links, truncated: true, nextOffset: null };
      if (scope) {
        let node = element;
        while (node && !scope.contains(node)) node = node.getRootNode().host;
        if (!node) continue;
      }
      const data = readLink(element);
      if (!data || seen++ < input.offset) continue;
      const cost = JSON.stringify(data).length + 128;
      if (links.length === input.limit || size + cost > 24000)
        return { links, truncated: false, nextOffset: input.offset + links.length };
      size += cost;
      links.push({ ref: reference(element), ...data });
    }
    return { links, truncated: false, nextOffset: null };
  }
  if (input.action === 'verifyPopupLink') {
    const link = target();
    if (input.button) {
      if (
        !link.matches('button,[role=button],input[type=button]') ||
        link.closest('a[href],[inert],[aria-disabled=true]') ||
        link.matches(':disabled') ||
        !visible(link) ||
        sensitive(link) ||
        (link.form && link.type !== 'button') ||
        describe(link).name !== input.button
      )
        throw Error(
          'Expected an enabled, non-submit button with the exact name. Inspect the control again.',
        );
      return true;
    }
    if (
      link.localName !== 'a' ||
      !visible(link) ||
      link.target?.toLowerCase() !== '_blank' ||
      link.hasAttribute('download') ||
      link.href !== input.url
    )
      throw Error(
        'Expected a visible new-tab link with the exact destination. Inspect the link again.',
      );
    return true;
  }
  if (input.guardPoint && ['verifyFocus', 'keyboard', 'verifyRange'].includes(input.action)) {
    const node = target();
    if (focusedElement() !== node) throw Error('Frame focus changed. No input sent.');
    const { x, y } = input.guardPoint;
    const bounds = position(node);
    const rectX = (Math.max(0, bounds.left) + Math.min(innerWidth, bounds.right)) / 2;
    const rectY = (Math.max(0, bounds.top) + Math.min(innerHeight, bounds.bottom)) / 2;
    const top = hit(x, y);
    if (!top || !node.contains(top) || x !== rectX || y !== rectY)
      throw Error('Frame target moved or became obscured. No input sent.');
    ensureOrdinaryField(top);
  }
  if (input.action === 'verifyFocus') {
    const el = target();
    ensureOrdinaryField(el);
    if (
      focusedElement() !== el ||
      !visible(el) ||
      el.readOnly ||
      el.matches('[aria-readonly=true]')
    )
      throw Error('Focus changed. Inspect before entering text.');
    if (input.richValue !== undefined || el.isContentEditable) {
      if (!el.isContentEditable) throw Error('Editor changed. No text entered.');
      const editor = editableRange(el);
      editor.verify();
      if (
        editor.info.readOnly ||
        input.richValue !== editor.info.value ||
        editor.info.start !== (input.append ? input.richValue.length : 0) ||
        editor.info.end !== input.richValue.length
      )
        throw Error('Editor selection changed. No text entered.');
    }
    return true;
  }
  function focusedElement() {
    let active = document.activeElement;
    for (let depth = 0; depth < 20 && active; depth++) {
      ensureOrdinaryField(active);
      const nested = active.shadowRoot?.activeElement ?? active.contentDocument?.activeElement;
      if (!nested) {
        if (
          active.localName === 'iframe' ||
          !connected(active) ||
          !visible(active) ||
          active.matches(':disabled,[aria-disabled=true]')
        )
          break;
        return active;
      }
      active = nested;
    }
    throw Error('No accessible keyboard focus. Inspect the page again.');
  }
  function editableRange(host) {
    const doc = host.ownerDocument;
    const selection = doc.getSelection();
    if (
      !selection ||
      !visible(host) ||
      host.parentElement?.isContentEditable ||
      host.getRootNode() !== doc ||
      host.closest('[aria-disabled=true]')
    )
      throw Error('Choose one visible editing host in the document.');
    const leaves = [];
    const positions = new Map();
    const spans = [];
    let value = '';
    let count = 0;
    const append = (node, text, marks) => {
      if (value.length + text.length > 12000)
        throw Error('Field exceeds the selection limit. Inspect a smaller field.');
      const start = value.length;
      value += text;
      leaves.push({ node, start, end: value.length });
      if (text.length && marks.length) spans.push({ start, end: value.length, marks });
    };
    function walk(node, depth, marks) {
      if (++count > 1200 || depth > 32)
        throw Error('Editor layout is too complex. Ask the user to take over.');
      if (node.nodeType === 3) {
        positions.set(node, value.length);
        append(node, node.data, marks);
        return;
      }
      if (node.nodeType !== 1) return;
      if (node !== host) {
        if (
          !node.isContentEditable ||
          node.hasAttribute('contenteditable') ||
          node.matches(
            'input,textarea,select,button,iframe,object,embed,script,style,template,svg,video,audio,img,canvas,[hidden],[inert],[aria-hidden=true],[aria-readonly=true],[aria-disabled=true]',
          ) ||
          sensitive(node) ||
          node.shadowRoot ||
          !visible(node)
        )
          throw Error(
            'Editor contains protected, hidden or unsupported content. Ask the user to take over.',
          );
        if (node.localName === 'br') {
          positions.set(node, [value.length]);
          if (node.parentNode.childNodes.length > 1) append(node, '\n', []);
          return;
        }
        if (node.matches('strong,b,i,em,u,s,strike,code,a,sub,sup,mark'))
          marks = [...new Set([...marks, node.localName])];
      }
      const boundaries = [];
      positions.set(node, boundaries);
      let previousBlock = false;
      let previousContent = false;
      for (const child of node.childNodes) {
        const block =
          child.nodeType === 1 && child.matches('p,div,li,h1,h2,h3,h4,h5,h6,pre,blockquote,ul,ol');
        const content = child.nodeType === 1 || (child.nodeType === 3 && child.data.length);
        if (content && previousContent && (previousBlock || block)) {
          if (value.length >= 12000) throw Error('Field exceeds the selection limit.');
          value += '\n';
        }
        boundaries.push(value.length);
        walk(child, depth + 1, marks);
        if (content) {
          previousBlock = block;
          previousContent = true;
        }
      }
      boundaries.push(value.length);
      if (
        !node.childNodes.length ||
        (node.childNodes.length === 1 && node.firstChild?.localName === 'br')
      )
        leaves.push({ node, start: value.length, end: value.length });
    }
    walk(host, 0, []);
    function offset(node, index) {
      const point = positions.get(node);
      if (typeof point === 'number') return point + index;
      return point?.[index] ?? null;
    }
    const anchor = offset(selection.anchorNode, selection.anchorOffset);
    const focus = offset(selection.focusNode, selection.focusOffset);
    const inside = anchor !== null && focus !== null;
    const info = {
      ref: reference(host),
      value,
      start: inside ? Math.min(anchor, focus) : null,
      end: inside ? Math.max(anchor, focus) : null,
      direction: !inside || anchor === focus ? 'none' : anchor < focus ? 'forward' : 'backward',
      focused: doc.activeElement === host,
      readOnly: !!host.closest('[aria-readonly=true]'),
      kind: 'contenteditable',
      spans: spans.slice(0, 80),
      spansTruncated: spans.length > 80,
    };
    function endpoint(index, backward) {
      const candidates = leaves.filter((part) => part.start <= index && index <= part.end);
      const part = backward ? candidates[0] : candidates.at(-1);
      if (!part) throw Error('Editor boundary is unavailable. Inspect the field again.');
      if (part.node.localName === 'br')
        return [
          part.node.parentNode,
          Array.from(part.node.parentNode.childNodes).indexOf(part.node) +
            (index === part.end ? 1 : 0),
        ];
      return [part.node, index - part.start];
    }
    return {
      info,
      select(start, end) {
        const a = endpoint(start, false);
        const b = start === end ? a : endpoint(end, true);
        selection.setBaseAndExtent(a[0], a[1], b[0], b[1]);
        state.editRange = {
          host,
          anchor: selection.anchorNode,
          focus: selection.focusNode,
          anchorOffset: selection.anchorOffset,
          focusOffset: selection.focusOffset,
        };
      },
      verify() {
        const old = state.editRange;
        state.editRange = undefined;
        if (
          !old ||
          old.host !== host ||
          old.anchor !== selection.anchorNode ||
          old.focus !== selection.focusNode ||
          old.anchorOffset !== selection.anchorOffset ||
          old.focusOffset !== selection.focusOffset
        )
          throw Error('Editor selection changed. No text entered.');
      },
    };
  }
  function selectionInfo(node) {
    ensureOrdinaryField(node);
    if (node.isContentEditable) return editableRange(node).info;
    if (
      !node.matches('input,textarea') ||
      !visible(node) ||
      node.matches(':disabled,[aria-disabled=true]') ||
      node.selectionStart === null ||
      node.selectionEnd === null
    )
      throw Error('Expected a visible text input or textarea with selection support.');
    if (node.value.length > 12000)
      throw Error('Field exceeds the selection limit. Inspect a smaller field.');
    return {
      ref: reference(node),
      value: node.value,
      start: node.selectionStart,
      end: node.selectionEnd,
      direction: node.selectionDirection,
      focused: node.getRootNode().activeElement === node,
      readOnly: node.readOnly,
    };
  }
  function verifyRange(node) {
    const current = selectionInfo(node);
    if (current.readOnly || node.matches('[aria-readonly=true]'))
      throw Error('This field is read only.');
    if (current.value !== input.expected)
      throw Error('Field value changed. Read browser_selection again.');
    const boundary = (offset) =>
      Number.isInteger(offset) &&
      offset >= 0 &&
      offset <= current.value.length &&
      !(offset > 0 && current.value.codePointAt(offset - 1) > 65535);
    if (!boundary(input.start) || !boundary(input.end) || input.start > input.end)
      throw Error('Invalid UTF-16 range. Check browser_selection.');
    return current;
  }
  if (input.action === 'selection') return selectionInfo(target());
  if (input.action === 'checkRange') {
    verifyRange(target());
    return true;
  }
  if (input.action === 'verifyRange') {
    const node = target();
    const current = verifyRange(node);
    if (node.isContentEditable) editableRange(node).verify();
    if (focusedElement() !== node || current.start !== input.start || current.end !== input.end)
      throw Error('Focus or selection changed. No text entered.');
    return true;
  }
  function verifyEditingTarget(node) {
    if (!input.edit) return;
    if (
      !node ||
      !connected(node) ||
      !visible(node) ||
      sensitive(node) ||
      node.readOnly ||
      node.matches(':disabled') ||
      node.closest('[inert],[aria-disabled=true],[aria-readonly=true]')
    )
      throw Error('Editing shortcuts require an ordinary editable control.');
    const rich = node.isContentEditable;
    if (
      !rich &&
      !node.matches(
        'textarea,input:not([type]),input[type=text],input[type=search],input[type=url],input[type=tel]',
      )
    )
      throw Error('Editing shortcuts require a text input, textarea or rich editor.');
    if (
      ['Bold', 'Italic', 'Underline'].includes(input.edit) &&
      (!rich || node.closest('[contenteditable=plaintext-only]'))
    )
      throw Error('Formatting requires a rich editor.');
    if (rich && input.edit !== 'SelectAll' && input.action === 'keyboard') {
      const selection = node.ownerDocument.getSelection();
      if (
        !selection ||
        !selection.rangeCount ||
        !node.contains(selection.anchorNode) ||
        !node.contains(selection.focusNode)
      )
        throw Error('Editor selection changed. Inspect again.');
    }
  }
  if (input.action === 'keyboard') {
    const active = focusedElement();
    if (input.ref && target() !== active) throw Error('Keyboard focus changed. No key sent.');
    verifyEditingTarget(active);
    if (input.requireSelection) {
      const expected = input.requireSelection;
      const current = selectionInfo(active);
      if (
        current.value !== expected.value ||
        current.start !== expected.start ||
        current.end !== expected.end
      )
        throw Error(
          'Editable value or selection changed. No key sent. Inspect the selection again.',
        );
    }
    return { ref: reference(active) };
  }
  if (input.action === 'visualViewport') {
    if (!state.visual) {
      state.visual = { id: nonce, changes: 0 };
      const changed = () => {
        state.visual.changes++;
      };
      window.addEventListener('scroll', changed, true);
      window.addEventListener('resize', changed);
    }
    return {
      width: innerWidth,
      height: innerHeight,
      scrollX,
      scrollY,
      ratio: window.devicePixelRatio,
      generation: state.visual.id + '-' + state.visual.changes,
    };
  }
  if (input.action === 'visualTarget') {
    const { x, y } = input;
    const node = hit(x, y);
    if (!node || !visible(node) || node.closest('iframe,[inert],:disabled,[aria-disabled=true]'))
      throw Error('No usable target at this point. Inspect the visible page.');
    ensureOrdinaryField(node);
    const control = node.closest('a[href],button,input,select,textarea,label,[role]') ?? node;
    ensureOrdinaryField(control);
    const item = describe(control);
    return {
      x,
      y,
      ref: reference(control),
      hitRef: reference(node),
      role: item.role,
      name: item.name,
      bounds: position(control),
    };
  }
  if (input.action === 'dragEndpoints') {
    function endpoint(spec) {
      let { x, y } = spec;
      let el;
      if (x !== undefined || y !== undefined) {
        if (spec.ref || spec.selector || x === undefined || y === undefined)
          throw Error('Use one drag ref, selector or coordinate pair.');
      } else {
        el = target(spec);
        const box = position(el);
        x = (Math.max(0, box.left) + Math.min(innerWidth, box.right)) / 2;
        y = (Math.max(0, box.top) + Math.min(innerHeight, box.bottom)) / 2;
      }
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight)
        throw Error('Both drag endpoints must be in the viewport. Scroll and inspect again.');
      const node = hit(x, y);
      if (!node || (el && !el.contains(node)))
        throw Error('Drag endpoint is obscured. Inspect again.');
      el ??= node;
      if (!visible(el) || !visible(node) || node.closest(':disabled,[aria-disabled=true],[inert]'))
        throw Error('Drag endpoint is hidden or disabled.');
      ensureOrdinaryField(el);
      ensureOrdinaryField(node);
      return { x, y, ref: reference(el), hitRef: reference(node) };
    }
    const start = endpoint(input.source),
      end = endpoint(input.to);
    if (Math.round(start.x) === Math.round(end.x) && Math.round(start.y) === Math.round(end.y))
      throw Error('Choose distinct drag endpoints.');
    return { start, end };
  }
  if (input.action === 'wheelPoint') {
    const control = input.ref || input.selector ? target() : null;
    let { x, y } = input;
    if (control) {
      if (!visible(control)) throw Error('Wheel target is hidden. Inspect the page again.');
      const box = position(control);
      const left = Math.max(0, box.left),
        top = Math.max(0, box.top),
        right = Math.min(innerWidth, box.right),
        bottom = Math.min(innerHeight, box.bottom);
      if (left >= right || top >= bottom)
        throw Error('Wheel target is outside the viewport. Scroll it into view first.');
      x = (left + right) / 2;
      y = (top + bottom) / 2;
    }
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      y < 0 ||
      x >= innerWidth ||
      y >= innerHeight
    )
      throw Error('Wheel point outside viewport.');
    const node = hit(x, y);
    if (
      !node ||
      !visible(node) ||
      node.ownerDocument !== document ||
      node.matches('iframe,frame,webview,object,embed') ||
      (control && !control.contains(node))
    )
      throw Error('Wheel target is obscured or in another document. Inspect it again.');
    ensureOrdinaryField(control ?? node);
    ensureOrdinaryField(node);
    return { x, y, ref: reference(control ?? node), hitRef: reference(node) };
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
  if (input.action === 'keyboardFocus' || input.action === 'selectRange') {
    verifyEditingTarget(el);
    if (input.action === 'selectRange') verifyRange(el);
    el.focus({ preventScroll: true });
    if (focusedElement() !== el) throw Error('Keyboard focus changed. No key sent.');
    if (input.action === 'selectRange') {
      verifyRange(el);
      if (el.isContentEditable) editableRange(el).select(input.start, input.end);
      else el.setSelectionRange(input.start, input.end);
    }
    return { ref: reference(el) };
  }
  if (input.action === 'activateControl') {
    if (x !== input.x || y !== input.y)
      throw Error('Target moved before activation. Inspect again.');
    if (
      !el.matches(
        'button,input[type=button],input[type=submit],input[type=reset],input[type=checkbox],input[type=radio],summary',
      )
    )
      return { activated: false };
    el.focus({ preventScroll: true });
    if (
      !connected(el) ||
      !visible(el) ||
      el.matches(':disabled,[aria-disabled=true]') ||
      !el.contains(hit(x, y))
    )
      throw Error('Control changed while taking focus. Inspect again.');
    ensureOrdinaryField(el);
    if (input.next) {
      const candidates = Array.from(document.querySelectorAll(input.next.selector)).filter(visible);
      if (
        candidates.length !== 1 ||
        candidates[0] !== el ||
        describe(el).name !== input.next.name ||
        el.closest('[inert],[aria-disabled=true]') ||
        (el.form && el.type !== 'button')
      )
        throw Error('Pagination control changed before activation. Inspect again.');
    }
    checkGuards();
    el.click();
    return { activated: true };
  }
  if (input.action === 'check') {
    if (
      !el.matches(
        'input[type=checkbox],input[type=radio],[role=checkbox],[role=switch],[role=radio]',
      )
    )
      throw Error('Expected a checkbox, switch or radio.');
    const state = checkedState(el);
    if (state === 'mixed')
      throw Error('Mixed checked state. Inspect the control before proceeding.');
    if (![true, false, 'true', 'false'].includes(state))
      throw Error('Control has no boolean checked state.');
    const checked = String(state) === 'true';
    if (checked !== input.checked && !input.checked && el.matches('input[type=radio],[role=radio]'))
      throw Error('Select a different radio instead.');
    if (el.closest('[inert],[aria-disabled=true],[aria-readonly=true]'))
      throw Error('Control is disabled or read only.');
    return { x, y, ref: reference(el), checked };
  }
  if (input.action === 'focus') {
    if (
      (!el.isContentEditable && !el.matches('input,textarea')) ||
      el.readOnly ||
      secret(el) ||
      el.type === 'file'
    )
      throw Error('Cannot edit this field. Ask the user to take over sensitive fields.');
    const original = el.isContentEditable ? editableRange(el).info : undefined;
    if (original?.readOnly) throw Error('This field is read only.');
    el.focus();
    if (focusedElement() !== el) throw Error('Focus failed');
    if (original) {
      const editor = editableRange(el);
      if (editor.info.readOnly || editor.info.value !== original.value)
        throw Error('Editor changed on focus. No text entered.');
      const end = original.value.length;
      editor.select(input.append ? end : 0, end);
      return { ref: reference(el), richValue: original.value };
    }
    if (!input.append) el.select();
    else if (el.selectionEnd !== null) el.setSelectionRange(el.value.length, el.value.length);
    return { ref: reference(el) };
  }
  if (input.action === 'prepareSelect' || input.action === 'select') {
    if (input.guardPoint && (x !== input.guardPoint.x || y !== input.guardPoint.y))
      throw Error('Select moved before input. Inspect the frame again.');
    if (el.localName !== 'select') throw Error('Expected a select element');
    if (el.closest('[aria-disabled=true],[aria-readonly=true]'))
      throw Error('Select is disabled or read only.');
    if (Array.isArray(input.value) && !el.multiple)
      throw Error('Arrays require a multiple select.');
    const values = Array.isArray(input.value) ? input.value : [input.value];
    const selected = resolveChoices(el, values, true);
    const expected = selected.map(optionSignature);
    const options = selected.map(reference);
    if (input.action === 'prepareSelect') {
      const ref = reference(el);
      state.selectionProof = { ref, multiple: el.multiple, options, expected };
      return { ref, multiple: el.multiple, options };
    }
    if (
      state.selectionProof?.ref !== input.ref ||
      expected.some((item, index) => item !== state.selectionProof.expected[index])
    )
      throw Error('Options changed before selection. Inspect the field again.');
    if (el.multiple !== input.multiple || options.some((id, i) => id !== input.options[i]))
      throw Error('Options changed before selection. Inspect the field again.');
    const chosen = new Set(selected);
    if (el.multiple) {
      for (const option of el.options) option.selected = chosen.has(option);
    } else el.selectedIndex = selected[0].index;
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    if (
      !connected(el) ||
      el.multiple !== input.multiple ||
      el.selectedOptions.length !== selected.length ||
      selected.some(
        (option, i) =>
          !option.selected ||
          optionSignature(option) !== expected[i] ||
          option.closest('select') !== el,
      )
    )
      throw Error('Selection changed during input. Inspect the page before continuing.');
  }
  return { x, y };
}
