import { sameOwner, type TabId, type WorkbenchOwner } from '../../../core/protocol/workbench';
import type { BrowserAction } from '../../../modules/browser/contract';
import { browserPage, browserAction, connectBrowser } from '../../../modules/browser/view';
import { ownerOf, useNavigationStore } from '../navigation/view';
import { useWorkbenchLayout, closeTabEverywhere } from './layout-store';
import { openTarget } from './open-target';
import { walkGroups, findGroup } from './layout-schema';

function scopeOf(id: TabId | null) {
  if (!id) return null;
  if (id.startsWith('chat:')) return id.slice(5);
  if (id.startsWith('browser:')) return browserPage(id)?.scope;
  return null;
}
export function scopeForOwner(owner: WorkbenchOwner) {
  const { focus, root, owner: current, ready } = useWorkbenchLayout.getState();
  if (!ready || !sameOwner(current, owner))
    return owner.kind === 'session' ? owner.id : 'project-' + owner.id;
  const group = findGroup(root, focus);
  return (
    scopeOf(group?.active ?? null) ??
    (owner.kind === 'session'
      ? owner.id
      : (group?.tabs.map(scopeOf).find(Boolean) ??
        walkGroups(root)
          .map((group) => scopeOf(group.active))
          .find(Boolean) ??
        'project-' + owner.id))
  );
}
async function open(action: BrowserAction) {
  const nav = useNavigationStore.getState();
  let owner = ownerOf(nav);
  if (!owner) {
    const last = useWorkbenchLayout.getState().owner;
    if (last?.kind === 'project') nav.openProject(last.id);
    else if (last) nav.openChat(last.id, null);
    else await nav.newChat(null);
    owner = ownerOf(useNavigationStore.getState()) ?? last;
  }
  if (owner) browserAction(action, scopeForOwner(owner));
}
function belongs(scope: string) {
  const { owner, root, ready } = useWorkbenchLayout.getState();
  if (!owner || !ready) return false;
  if (owner.kind === 'session' && owner.id === scope) return true;
  if (owner.kind === 'project' && 'project-' + owner.id === scope) return true;
  return walkGroups(root).some((group) => group.tabs.some((tab) => scopeOf(tab) === scope));
}
export function connectBrowserTabs() {
  const pending = new Map<string, { scope: string; aside: boolean; background: boolean }>();
  function present(scope: string, id: string, aside: boolean, background = false) {
    const tab: TabId = `browser:${id}`;
    if (!belongs(scope)) {
      pending.set(id, { scope, aside, background });
      return;
    }
    const layout = useWorkbenchLayout.getState();
    const existing = walkGroups(layout.root).find((group) => group.tabs.includes(tab));
    const emptyTarget =
      !existing && !aside && !background
        ? (() => {
            const focused = findGroup(layout.root, layout.focus);
            if (focused && focused.tabs.length === 0) return focused;
            return walkGroups(layout.root).find((group) => group.tabs.length === 0);
          })()
        : undefined;
    const target =
      existing ??
      emptyTarget ??
      walkGroups(layout.root).find(
        (group) => scopeOf(group.active) === scope && group.id === layout.focus,
      );
    if (!background && layout.maximized && existing && layout.maximized !== existing.id)
      layout.setMaximized(null);
    if (background) {
      const group =
        target ??
        walkGroups(layout.root).find(
          (group) => group.active && group.tabs.some((item) => scopeOf(item) === scope),
        );
      layout.openTab(tab, group?.id, { background: true });
    } else if (
      aside &&
      !existing &&
      findGroup(layout.root, layout.focus)?.active === 'chat:' + scope
    ) {
      if (layout.maximized) layout.setMaximized(null);
      openTarget(tab, { aside: true });
    } else layout.openTab(tab, target?.id);
    if (!walkGroups(useWorkbenchLayout.getState().root).some((group) => group.tabs.includes(tab)))
      browserAction({ type: 'close', id }, scope);
  }
  useWorkbenchLayout.subscribe((state, previous) => {
    if (!state.ready) return;
    if (state.root === previous.root && state.focus === previous.focus && previous.ready) return;
    for (const [id, { scope, aside, background }] of pending)
      if (belongs(scope)) {
        pending.delete(id);
        present(scope, id, aside, background);
      }
    const active = findGroup(state.root, state.focus)?.active;
    if (!active?.startsWith('browser:')) return;
    const page = browserPage(active);
    const id = active.slice(8);
    if (page && page.active !== id) browserAction({ type: 'focus', id }, page.scope);
  });
  return connectBrowser({
    open: (action) => void open(action),
    present,
    close: (id) => {
      pending.delete(id);
      closeTabEverywhere(`browser:${id}`);
    },
    focus: (id) => {
      const layout = useWorkbenchLayout.getState();
      if (findGroup(layout.root, layout.focus)?.tabs.length === 0) return;
      const group = walkGroups(layout.root).find((group) => group.active === 'browser:' + id);
      if (group) layout.focusGroup(group.id);
    },
  });
}
