import { tabIdSchema, type GroupNode, type TabId } from '../../../core/protocol/workbench';

export const tabDragType = 'application/x-nisyro-tab';

export interface TabDragPayload {
  tabId: TabId;
  fromGroup: string;
}

export function encodeTabDrag(payload: TabDragPayload): string {
  return JSON.stringify(payload);
}

export function parseTabDrag(raw: string | null | undefined): TabDragPayload | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<TabDragPayload>;
    const tabId = tabIdSchema.safeParse(value.tabId);
    if (!tabId.success || typeof value.fromGroup !== 'string' || !value.fromGroup) return null;
    return { tabId: tabId.data, fromGroup: value.fromGroup };
  } catch {
    return null;
  }
}

export function hasTabDrag(dataTransfer: { types: readonly string[] }): boolean {
  return dataTransfer.types.includes(tabDragType);
}

const edgeZones = ['left', 'right', 'top', 'bottom'] as const;
export type EdgeZone = (typeof edgeZones)[number];

const EDGE_DROP_BAND = 0.1;

export function tabDropZone(x: number, y: number): EdgeZone | null {
  const horizontal = Math.min(x, 1 - x);
  const vertical = Math.min(y, 1 - y);
  if (Math.min(horizontal, vertical) > EDGE_DROP_BAND) return null;
  if (horizontal <= vertical) return x < 0.5 ? 'left' : 'right';
  return y < 0.5 ? 'top' : 'bottom';
}

let currentTabDrag: TabDragPayload | null = null;

export function setCurrentTabDrag(payload: TabDragPayload | null): void {
  currentTabDrag = payload;
}

export function getCurrentTabDrag(): TabDragPayload | null {
  return currentTabDrag;
}

export function tabReorder(
  group: GroupNode,
  tabId: TabId,
  elements: ReadonlyMap<TabId, HTMLElement>,
  x: number,
) {
  const from = group.tabs.indexOf(tabId);
  const source = elements.get(tabId);
  if (from < 0 || !source) return null;
  const pinned = group.pinned?.length ?? 0;
  const first = from < pinned ? 0 : pinned;
  const last = from < pinned ? pinned - 1 : group.tabs.length - 1;
  let to = first;
  for (let index = first; index <= last; index++) {
    if (index === from) continue;
    const tab = elements.get(group.tabs[index]!);
    if (!tab) return null;
    if (x <= tab.offsetLeft + tab.offsetWidth / 2) break;
    to++;
  }
  const neighbor = elements.get(group.tabs[from + (to > from ? 1 : -1)]!);
  const shift =
    !neighbor || to === from
      ? 0
      : to > from
        ? source.offsetLeft - neighbor.offsetLeft
        : source.offsetLeft + source.offsetWidth - neighbor.offsetLeft - neighbor.offsetWidth;
  return { from, to, shift };
}
