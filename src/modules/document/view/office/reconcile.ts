import { zipSync } from 'fflate';
import type { OfficeDocumentFormat } from '../../contract';
import { openPackage } from './package';
import { encode, parse } from './xml';

function equal(a?: Uint8Array, b?: Uint8Array) {
  return a === b || (!!a && a.length === b?.length && a.every((v, i) => v === b[i]));
}

function combine(base: Element, mine: Element, disk: Element): boolean {
  if (disk.isEqualNode(base) || disk.isEqualNode(mine)) return true;
  if (base.isEqualNode(mine)) {
    mine.replaceWith(mine.ownerDocument.importNode(disk, true));
    return true;
  }
  if (
    !base.cloneNode(false).isEqualNode(mine.cloneNode(false)) ||
    !base.cloneNode(false).isEqualNode(disk.cloneNode(false))
  )
    return false;
  const initial = Array.from(base.children);
  const local = Array.from(mine.children);
  const incoming = Array.from(disk.children);
  if (!initial.length || initial.length !== incoming.length || initial.length !== local.length)
    return false;
  if (
    [base, mine, disk].some((node) =>
      Array.from(node.childNodes).some((n) => n.nodeType !== 1 && n.textContent?.trim()),
    )
  )
    return false;
  return initial.every((child, i) => combine(child, local[i]!, incoming[i]!));
}

export function reconcile(
  format: OfficeDocumentFormat,
  base: Uint8Array,
  mine: Uint8Array,
  disk: Uint8Array,
) {
  const before = openPackage(base, format).parts;
  const result = openPackage(mine, format).parts;
  const incoming = openPackage(disk, format).parts;
  for (const path of new Set([...Object.keys(before), ...Object.keys(incoming)])) {
    const prev = before[path];
    const local = result[path];
    const other = incoming[path];
    if (equal(prev, other) || equal(local, other)) continue;
    if (equal(prev, local)) {
      if (other) result[path] = other;
      else delete result[path];
    } else {
      if (!prev || !local || !other || !path.endsWith('.xml')) return;
      const doc = parse(result, path);
      if (
        !combine(
          parse(before, path).documentElement,
          doc.documentElement,
          parse(incoming, path).documentElement,
        )
      )
        return;
      result[path] = encode(doc);
    }
  }
  return new Uint8Array(zipSync(result, { level: 4 }));
}
