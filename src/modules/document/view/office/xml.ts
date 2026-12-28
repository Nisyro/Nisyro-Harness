import { strFromU8, strToU8, type Unzipped } from 'fflate';
import { t } from '../../../../core/protocol/i18n';

export type Field = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  size?: number;
  align?: string;
  locked?: boolean;
};
export type Changes = Map<string, Field>;
export interface Section {
  path: string;
  label: string;
  fields: Changes;
}

export const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const drawing = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export const presentation = 'http://schemas.openxmlformats.org/presentationml/2006/main';
export const sheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function invalid(): never {
  throw new Error(t('document.office_invalid'));
}
export function parse(parts: Unzipped, path: string) {
  const raw = strFromU8(parts[path] ?? invalid());
  if (raw.includes('<!DOCTYPE')) invalid();
  const doc = new DOMParser().parseFromString(raw, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) invalid();
  return doc;
}
export function encode(doc: XMLDocument) {
  const text = new XMLSerializer().serializeToString(doc);
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (
      (code < 32 && code !== 9 && code !== 10 && code !== 13) ||
      (code >= 55296 && code <= 57343) ||
      code === 65534 ||
      code === 65535
    )
      invalid();
  }
  return strToU8(text);
}
export function all(parent: XMLDocument | Element, ns: string, name: string) {
  return Array.from(parent.getElementsByTagNameNS(ns, name));
}
export function child(parent: Element | undefined, name: string, ns = parent?.namespaceURI) {
  return (
    parent &&
    Array.from(parent.children).find((el) => el.namespaceURI === ns && el.localName === name)
  );
}
export function add(
  parent: Element,
  name: string,
  before: Element | null = null,
  ns = parent.namespaceURI,
  prefix = parent.prefix,
) {
  const el = parent.ownerDocument.createElementNS(ns, prefix ? prefix + ':' + name : name);
  parent.insertBefore(el, before);
  return el;
}
export function targets(parts: Unzipped, root: string) {
  const directory = root.slice(0, root.lastIndexOf('/') + 1);
  const xml = parse(parts, directory + '_rels/' + root.slice(directory.length) + '.rels');
  const paths = new Map<string, string>();
  for (const node of Array.from(xml.documentElement.children)) {
    const target = node.getAttribute('Target');
    if (!target || node.getAttribute('TargetMode') === 'External') continue;
    paths.set(
      node.getAttribute('Id') ?? '',
      target.startsWith('/') ? target.slice(1) : directory + target,
    );
  }
  return (el: Element) => paths.get(el.getAttributeNS(rel, 'id') ?? '') ?? invalid();
}
export function fieldKey(path: string, index: string | number) {
  return path + '#' + index;
}
