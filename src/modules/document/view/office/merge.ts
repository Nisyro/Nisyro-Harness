import { lookup, orderKey, type OfficePackage } from './package';
import type { Changes, Field } from './xml';

export function same(a?: Field, b?: Field) {
  return (
    a?.text === b?.text &&
    a?.bold === b?.bold &&
    a?.italic === b?.italic &&
    a?.size === b?.size &&
    a?.align === b?.align
  );
}
export type Conflict = { key: string; mine: Field; disk?: Field; canKeep: boolean };

export function mergeChanges(
  base: OfficePackage,
  saved: Changes,
  local: Changes,
  disk: OfficePackage,
) {
  const changes: Changes = new Map();
  const conflicts: Conflict[] = [];
  const structural = new Set(
    Array.from(saved)
      .filter(([key, value]) => key.endsWith('#new') || value.text.includes('\n'))
      .map(([key]) => key.split('#')[0]),
  );
  for (const key of new Set([...saved.keys(), ...local.keys()])) {
    const before = saved.get(key) ?? lookup(base, key);
    const mine = local.get(key) ?? lookup(base, key);
    if (!mine || same(mine, before)) continue;
    const remote = lookup(disk, key);
    const path = key.split('#')[0];
    const original = base.sections.find((item) => item.path === path);
    const incoming = disk.sections.find((item) => item.path === path);
    const moved =
      base.format !== 'xlsx' &&
      key !== orderKey &&
      (structural.has(path) || original?.fields.size !== incoming?.fields.size);
    const canKeep =
      !!remote &&
      !remote.locked &&
      !moved &&
      key !== orderKey &&
      original?.label === incoming?.label;
    if (!moved && same(mine, remote)) continue;
    if (!same(before, remote) || moved || remote?.locked || original?.label !== incoming?.label) {
      conflicts.push({ key, mine, disk: remote, canKeep });
    } else changes.set(key, mine);
  }
  return { changes, conflicts };
}
