import { zipSync } from 'fflate';
import { openPackage } from './package';
import { all, encode, parse, presentation } from './xml';

function childElements(parent: Element, localName: string) {
  return Array.from(parent.children).filter((node) => node.localName === localName);
}

function syncSections(doc: XMLDocument, slideIds: string[], movedId: string) {
  const sectionLst = Array.from(doc.getElementsByTagName('*')).find(
    (node) => node.localName === 'sectionLst',
  );
  if (!sectionLst) return;
  const sections = childElements(sectionLst, 'section');
  if (!sections.length) return;
  const owner = new Map<string, Element>();
  for (const section of sections) {
    const lst = childElements(section, 'sldIdLst')[0];
    if (!lst) continue;
    for (const entry of childElements(lst, 'sldId')) {
      const id = entry.getAttribute('id');
      if (id && id !== movedId && !owner.has(id)) owner.set(id, section);
    }
  }
  const assigned: Element[] = [];
  for (let i = 0; i < slideIds.length; i++) {
    const id = slideIds[i]!;
    const mapped = owner.get(id);
    if (mapped) {
      assigned[i] = mapped;
      continue;
    }
    const prev = i > 0 ? assigned[i - 1] : undefined;
    const next = slideIds
      .slice(i + 1)
      .map((candidate) => owner.get(candidate))
      .find((candidate): candidate is Element => Boolean(candidate));
    assigned[i] = prev ?? next ?? sections[0]!;
  }
  for (const section of sections) {
    const ns = section.namespaceURI;
    const prefix = section.prefix ? `${section.prefix}:` : '';
    const lst =
      ns !== null ? doc.createElementNS(ns, `${prefix}sldIdLst`) : doc.createElement('sldIdLst');
    for (let i = 0; i < slideIds.length; i++) {
      if (assigned[i] !== section) continue;
      const entry =
        ns !== null ? doc.createElementNS(ns, `${prefix}sldId`) : doc.createElement('sldId');
      entry.setAttribute('id', slideIds[i]!);
      lst.appendChild(entry);
    }
    const existing = childElements(section, 'sldIdLst')[0];
    if (existing) section.replaceChild(lst, existing);
    else section.insertBefore(lst, section.firstChild);
  }
}

export function reorderSlides(bytes: Uint8Array, fromIndex: number, toIndex: number): Uint8Array {
  const { parts } = openPackage(bytes, 'pptx');
  const doc = parse(parts, 'ppt/presentation.xml');
  const lst = all(doc, presentation, 'sldIdLst')[0];
  if (!lst) throw new RangeError('Missing slide list');
  const slides = childElements(lst, 'sldId');
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    fromIndex >= slides.length ||
    toIndex < 0 ||
    toIndex >= slides.length
  ) {
    throw new RangeError('Slide index out of range');
  }
  if (fromIndex === toIndex) return bytes;
  const moved = slides[fromIndex]!;
  lst.removeChild(moved);
  const remaining = childElements(lst, 'sldId');
  lst.insertBefore(moved, remaining[toIndex] ?? null);
  const orderedIds = childElements(lst, 'sldId').map((node) => node.getAttribute('id') ?? '');
  syncSections(doc, orderedIds, moved.getAttribute('id') ?? '');
  parts['ppt/presentation.xml'] = encode(doc);
  return zipSync(parts, { level: 6 });
}
