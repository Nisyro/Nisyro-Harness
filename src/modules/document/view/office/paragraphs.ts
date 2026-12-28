import {
  add,
  all,
  child,
  drawing,
  fieldKey,
  invalid,
  presentation,
  word,
  type Changes,
  type Field,
  type Section,
} from './xml';

const value = (el?: Element) => el?.getAttributeNS(word, 'val') ?? undefined;
function flag(el?: Element) {
  return el && !['false', '0', 'off'].includes(value(el) ?? '');
}
function paragraphs(doc: XMLDocument, ns: string) {
  return all(doc, ns, 'p').filter((p) => !all(p, ns, 'p').length);
}
function runs(p: Element) {
  return all(p, p.namespaceURI!, 'r');
}
function textNodes(p: Element) {
  return all(p, p.namespaceURI!, 't');
}
function read(p: Element): Field {
  const ns = p.namespaceURI!;
  const props = child(runs(p)[0], 'rPr');
  const pp = child(p, 'pPr');
  const text = textNodes(p)
    .map((node) => node.textContent)
    .join('');
  const locked = [
    'fld',
    'fldChar',
    'instrText',
    'br',
    'tab',
    'delText',
    'drawing',
    'object',
    'pict',
    'sectPr',
  ].some((name) => all(p, ns, name).length > 0);
  if (ns === word)
    return {
      text,
      locked,
      bold: flag(child(props, 'b')),
      italic: flag(child(props, 'i')),
      size: Number(value(child(props, 'sz'))) / 2 || undefined,
      align: value(child(pp, 'jc')),
    };
  const align = pp?.getAttribute('algn');
  return {
    text,
    locked,
    bold: props?.getAttribute('b') === '1',
    italic: props?.getAttribute('i') === '1',
    size: Number(props?.getAttribute('sz')) / 100 || undefined,
    align: align === 'ctr' ? 'center' : align === 'r' ? 'right' : 'left',
  };
}

export function readParagraphs(doc: XMLDocument, ns: string, path: string, label: string): Section {
  const fields: Changes = new Map();
  paragraphs(doc, ns).forEach((p, index) => fields.set(fieldKey(path, index), read(p)));
  fields.set(fieldKey(path, 'new'), { text: '' });
  return { path, label, fields };
}

function replaceText(p: Element, text: string) {
  const nodes = textNodes(p);
  if (!nodes.length) {
    const run = runs(p)[0] ?? add(p, 'r', child(p, 'endParaRPr') ?? null);
    nodes.push(add(run, 't'));
  }
  const original = nodes.map((node) => node.textContent).join('');
  let start = 0,
    end = original.length;
  while (start < Math.min(original.length, text.length) && original[start] === text[start]) start++;
  let tail = text.length;
  while (end > start && tail > start && original[end - 1] === text[tail - 1]) {
    end--;
    tail--;
  }
  let offset = 0,
    inserted = false;
  for (const node of nodes) {
    const raw = node.textContent ?? '';
    const stop = offset + raw.length;
    if (stop >= start && offset <= end) {
      const insert = inserted ? '' : text.slice(start, tail);
      inserted = true;
      node.textContent =
        raw.slice(0, Math.max(0, start - offset)) + insert + raw.slice(Math.max(0, end - offset));
      if (p.namespaceURI === word)
        node.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    }
    offset = stop;
  }
}

function format(p: Element, before: Field, after: Field) {
  const isWord = p.namespaceURI === word;
  if (after.align && after.align !== before.align) {
    const pp = child(p, 'pPr') ?? add(p, 'pPr', p.firstElementChild);
    if (isWord)
      (child(pp, 'jc') ?? add(pp, 'jc', child(pp, 'rPr') ?? null)).setAttributeNS(
        word,
        'w:val',
        after.align,
      );
    else
      pp.setAttribute(
        'algn',
        after.align === 'center' ? 'ctr' : after.align === 'right' ? 'r' : 'l',
      );
  }
  for (const run of runs(p)) {
    for (const [name, key] of [
      ['b', 'bold'],
      ['i', 'italic'],
      ['sz', 'size'],
    ] as const) {
      const current = after[key];
      if (current === undefined || current === before[key]) continue;
      const props = child(run, 'rPr') ?? add(run, 'rPr', run.firstElementChild);
      const str =
        typeof current === 'number'
          ? String(Math.round(current * (isWord ? 2 : 100)))
          : current
            ? '1'
            : '0';
      if (isWord) {
        const order = [
          'rStyle',
          'rFonts',
          'b',
          'bCs',
          'i',
          'iCs',
          'caps',
          'smallCaps',
          'strike',
          'dstrike',
          'outline',
          'shadow',
          'emboss',
          'imprint',
          'noProof',
          'snapToGrid',
          'vanish',
          'webHidden',
          'color',
          'spacing',
          'w',
          'kern',
          'position',
          'sz',
        ];
        const next = Array.from(props.children).find(
          (el) =>
            order.indexOf(el.localName) > order.indexOf(name) || !order.includes(el.localName),
        );
        (child(props, name) ?? add(props, name, next ?? null)).setAttributeNS(word, 'w:val', str);
      } else props.setAttribute(name, str);
    }
  }
}

function write(p: Element, before: Field, after: Field) {
  if (before.locked) invalid();
  const [first, ...rest] = after.text.split(/\r?\n/);
  if (first !== before.text) replaceText(p, first ?? '');
  format(p, before, after);
  let previous = p;
  for (const line of rest) {
    const next = add(p.parentElement!, 'p', previous.nextElementSibling, p.namespaceURI, p.prefix);
    const props = child(p, 'pPr');
    if (props) next.append(props.cloneNode(true));
    const run = add(next, 'r');
    const style = child(runs(p)[0], 'rPr');
    if (style) run.append(style.cloneNode(true));
    replaceText(next, line);
    previous = next;
  }
}

function newParagraph(doc: XMLDocument, ns: string) {
  if (ns === word) {
    const body = all(doc, word, 'body')[0] ?? invalid();
    return add(body, 'p', child(body, 'sectPr') ?? null);
  }
  const tree = all(doc, presentation, 'spTree')[0] ?? invalid();
  const shape = add(tree, 'sp', child(tree, 'extLst') ?? null);
  const nv = add(shape, 'nvSpPr');
  const info = add(nv, 'cNvPr');
  const id =
    all(doc, presentation, 'cNvPr').reduce(
      (max, x) => Math.max(max, Number(x.getAttribute('id'))),
      0,
    ) + 1;
  info.setAttribute('id', String(id));
  info.setAttribute('name', 'TextBox ' + id);
  add(nv, 'cNvSpPr').setAttribute('txBox', '1');
  add(nv, 'nvPr');
  const props = add(shape, 'spPr');
  const xfrm = add(props, 'xfrm', null, drawing, 'a');
  const off = add(xfrm, 'off');
  off.setAttribute('x', '457200');
  off.setAttribute('y', '457200');
  const ext = add(xfrm, 'ext');
  ext.setAttribute('cx', '7620000');
  ext.setAttribute('cy', '914400');
  const geom = add(props, 'prstGeom', null, drawing, 'a');
  geom.setAttribute('prst', 'rect');
  add(geom, 'avLst');
  add(props, 'noFill', null, drawing, 'a');
  const body = add(shape, 'txBody');
  add(body, 'bodyPr', null, drawing, 'a');
  add(body, 'lstStyle', null, drawing, 'a');
  return add(body, 'p', null, drawing, 'a');
}
export function applyParagraphs(doc: XMLDocument, ns: string, section: Section, changes: Changes) {
  const list = paragraphs(doc, ns);
  for (const [key, field] of changes) {
    const original = section.fields.get(key) ?? invalid();
    const index = key.slice(section.path.length + 1);
    if (index === 'new' && !field.text) continue;
    const p = index === 'new' ? newParagraph(doc, ns) : (list[Number(index)] ?? invalid());
    write(p, original, field);
  }
}
