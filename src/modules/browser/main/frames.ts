import { datasetQuery, rowQuery } from './row-query';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { pageCode, pageResult } from './automation';
import type { Tab } from './tab';
import frameOwner from './frame-owner.js?raw';

const descriptor = z.object({
  id: z.string(),
  loaderId: z.string(),
  parentId: z.string().optional(),
  url: z.string(),
  securityOrigin: z.string(),
});
const tree = z.object({
  frameTree: z.object({
    frame: descriptor,
    childFrames: z.array(z.unknown()).optional(),
  }),
});
const sessionInfo = z.object({
  sessionId: z.string(),
  targetInfo: z.object({ type: z.literal('iframe') }),
});
const remote = z.object({
  result: z.object({ value: z.unknown() }),
  exceptionDetails: z.unknown().optional(),
});
const location = z.object({ x: z.number(), y: z.number() });
const placement = location.extend({
  exposed: z.boolean(),
  focused: z.boolean(),
  title: z.string(),
});
const frameScope = { tabId: z.uuid(), revision: z.int().nonnegative() };
const frameId = z.string().regex(/^[0-9a-f]{32}$/);
const ref = z.string().min(1).max(80);
const selector = z.string().trim().min(1).max(500);
const scope = { ...frameScope, frameId };
const offset = z.int().min(0).max(1000000).default(0);
const pagination = { offset, limit: z.int().min(1).max(40).default(20) };
export const frameRead = z.discriminatedUnion('action', [
  z.strictObject({ ...frameScope, action: z.literal('list') }),
  z.strictObject({ ...scope, action: z.literal('datasets'), ...datasetQuery }),
  z.strictObject({ ...scope, action: z.literal('rows'), ...rowQuery }),
  z.strictObject({
    ...scope,
    action: z.literal('wait'),
    selector,
    text: z.string().min(1).max(512).optional(),
    state: z
      .enum([
        'visible',
        'hidden',
        'enabled',
        'disabled',
        'focused',
        'checked',
        'unchecked',
        'expanded',
        'collapsed',
        'invalid',
        'selected',
      ])
      .default('visible'),
    timeout: z.int().min(100).max(15000).default(5000),
  }),
  z.strictObject({
    ...scope,
    action: z.literal('inspect'),
    selector: selector.optional(),
    role: z.string().max(120).optional(),
    text: z.string().max(200).optional(),
    ...pagination,
  }),
  z.strictObject({
    ...scope,
    action: z.literal('form'),
    selector: selector.optional(),
    ...pagination,
  }),
  z.strictObject({
    ...scope,
    action: z.literal('text'),
    selector: selector.optional(),
    offset,
    limit: z.int().positive().max(10000).default(4000),
  }),
]);
export const frameAct = z.discriminatedUnion('action', [
  z.strictObject({ ...scope, ref, action: z.enum(['click', 'hover']) }),
  z.strictObject({
    ...scope,
    ref,
    action: z.literal('fill'),
    text: z.string().max(4000),
    append: z.boolean().default(false),
  }),
]);
type Input = z.output<typeof frameRead> | z.output<typeof frameAct>;
type Child = { frame: z.output<typeof descriptor>; session?: string };
const worldName = 'nisyro-frame-inspection';
export async function visitFrame(tab: Tab, input: Input, check: () => void) {
  check();
  if (tab.source) throw new Error('Frame commands require a web tab.');
  const debug = tab.contents.debugger;
  if (debug.isAttached()) throw new Error('Close developer tools before operating embedded pages.');
  const sessions = new Set<string>();
  const listen = (_event: unknown, method: string, payload: unknown) => {
    if (method !== 'Target.attachedToTarget') return;
    const info = sessionInfo.safeParse(payload);
    if (info.success) sessions.add(info.data.sessionId);
  };
  const send = async (method: string, params: object = {}, session?: string): Promise<unknown> => {
    check();
    const result: unknown = await debug.sendCommand(method, params, session);
    check();
    return result;
  };
  const world = async (child: Child) =>
    z
      .object({ executionContextId: z.number() })
      .parse(
        await send(
          'Page.createIsolatedWorld',
          { frameId: child.frame.id, worldName },
          child.session,
        ),
      ).executionContextId;
  debug.attach('1.3');
  debug.on('message', listen);
  try {
    const attach = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true };
    await send('Target.setAutoAttach', attach);
    const nodes = new Map<string, Child>();
    let truncated = false;
    function collect(branch: unknown, session?: string) {
      const node = tree.shape.frameTree.parse(branch);
      if (nodes.size >= 81) {
        truncated = true;
        return;
      }
      nodes.set(node.frame.id, { frame: node.frame, session });
      for (const item of node.childFrames ?? []) collect(item, session);
    }
    const root = tree.parse(await send('Page.getFrameTree')).frameTree;
    collect(root);
    let processed = 0;
    for (const session of sessions) {
      if (++processed > 40) {
        truncated = true;
        break;
      }
      await send('Target.setAutoAttach', attach, session).catch(() => null);
      const child = tree.safeParse(await send('Page.getFrameTree', {}, session).catch(() => null));
      check();
      if (child.success) collect(child.data.frameTree, session);
    }
    const lineage = (child: Child) => {
      const path: Child[] = [];
      let current: Child | undefined = child;
      while (current && current.frame.id !== root.frame.id) {
        if (path.length >= 8) {
          truncated = true;
          return [];
        }
        if (
          !/^https?:\/\//.test(current.frame.securityOrigin) ||
          !/^https?:\/\//.test(current.frame.url)
        )
          return [];
        path.unshift(current);
        current = current.frame.parentId ? nodes.get(current.frame.parentId) : undefined;
      }
      return current ? path : [];
    };
    const handle = (path: Child[]) =>
      createHash('sha256')
        .update(
          JSON.stringify([
            tab.id,
            input.revision,
            ...path.map(({ frame }) => [frame.id, frame.loaderId, frame.url]),
          ]),
        )
        .digest('hex')
        .slice(0, 32);
    const frames = [...nodes.values()]
      .map(lineage)
      .filter((path) =>
        path.some(({ frame }) => frame.securityOrigin !== root.frame.securityOrigin),
      )
      .sort((a, b) => a.length - b.length);
    const contexts = new Map<string, number>();
    async function owner(child: Child) {
      const parent = nodes.get(child.frame.parentId ?? '');
      if (!parent) throw new Error('Parent frame changed. List embedded pages again.');
      const parentContext = contexts.get(parent.frame.id) ?? (await world(parent));
      contexts.set(parent.frame.id, parentContext);
      const node = z
        .object({ backendNodeId: z.number() })
        .parse(await send('DOM.getFrameOwner', { frameId: child.frame.id }, parent.session));
      const resolved = z
        .object({ object: z.object({ objectId: z.string() }) })
        .parse(
          await send(
            'DOM.resolveNode',
            { backendNodeId: node.backendNodeId, executionContextId: parentContext },
            parent.session,
          ),
        );
      return async (point?: z.output<typeof location>, scroll = false) => {
        const raw = remote.parse(
          await send(
            'Runtime.callFunctionOn',
            {
              objectId: resolved.object.objectId,
              functionDeclaration: frameOwner.replace('export default ', ''),
              arguments: [{ value: point ?? null }, { value: scroll }],
              returnByValue: true,
            },
            parent.session,
          ),
        );
        const result = placement.safeParse(raw.result.value);
        if (!result.success)
          throw new Error(
            'The frame is hidden or its geometry is unsupported. Ask the user to take over.',
          );
        return result.data;
      };
    }
    const owners = new Map<string, Awaited<ReturnType<typeof owner>>>();
    async function route(path: Child[]) {
      const chain: Awaited<ReturnType<typeof owner>>[] = [];
      for (const child of path) {
        const resolve = owners.get(child.frame.id) ?? (await owner(child));
        owners.set(child.frame.id, resolve);
        chain.unshift(resolve);
      }
      const [leaf, ...parents] = chain;
      if (!leaf) throw new Error('Frame path no longer exists.');
      return async (point?: z.output<typeof location>, scroll = false) => {
        let box = await leaf(point, scroll);
        for (const resolve of parents) {
          const next = await resolve({ x: box.x, y: box.y }, scroll);
          box = {
            ...next,
            title: box.title,
            exposed: next.exposed && box.exposed,
            focused: next.focused && box.focused,
          };
        }
        return box;
      };
    }
    if (input.action === 'list') {
      const items = [];
      for (const path of frames.slice(0, 40)) {
        const child = path.at(-1);
        if (!child) continue;
        const box = await route(path)
          .then((read) => read())
          .catch(() => null);
        check();
        if (box)
          items.push({
            frameId: handle(path),
            depth: path.length,
            ancestors: path.slice(0, -1).map(({ frame }) => frame.securityOrigin),
            origin: child.frame.securityOrigin,
            title: box.title,
            exposed: box.exposed,
          });
      }
      return { untrusted: { frames: items, truncated: truncated || frames.length > 40 } };
    }
    const path = frames.find((item) => handle(item) === input.frameId);
    const child = path?.at(-1);
    if (!path || !child)
      throw new Error('Frame changed. List embedded pages again before continuing.');
    const bounds = await route(path);
    const viewport = await bounds();
    const contextId = await world(child);
    const evaluate = async (request: object) => {
      const result = remote.parse(
        await send(
          'Runtime.evaluate',
          { contextId, expression: pageCode(request), returnByValue: true },
          child.session,
        ),
      );
      if (result.exceptionDetails) throw new Error('The embedded page changed. Inspect it again.');
      return pageResult(result.result.value);
    };
    const info = { frameId: input.frameId, origin: child.frame.securityOrigin };
    if (input.action === 'wait') {
      const deadline = Date.now() + input.timeout;
      do {
        check();
        if (!(await bounds()).exposed)
          throw new Error('Frame is offscreen or obscured. Inspect the containing page.');
        const result = z.object({ matched: z.boolean() }).parse(await evaluate(input));
        if (result.matched) return { ...info, matched: true };
        await delay(75);
      } while (Date.now() < deadline);
      throw new Error(
        'Frame wait timed out. Check its current document before repeating any action.',
      );
    }
    if (
      input.action === 'datasets' ||
      input.action === 'rows' ||
      input.action === 'inspect' ||
      input.action === 'text' ||
      input.action === 'form'
    ) {
      if (!viewport.exposed)
        throw new Error('Frame is offscreen or obscured. Scroll the page and check for overlays.');
      const untrusted = await evaluate(
        input.action === 'rows' ? { ...input, documentOnly: true } : input,
      );
      if (input.action === 'datasets' || input.action === 'rows') {
        const latest = tree.parse(await send('Page.getFrameTree', {}, child.session)).frameTree;
        const currentFrames = new Map<string, z.output<typeof descriptor>>();
        function index(node: unknown) {
          const branch = tree.parse({ frameTree: node }).frameTree;
          currentFrames.set(branch.frame.id, branch.frame);
          for (const nested of branch.childFrames ?? []) index(nested);
        }
        index(latest);
        const current = currentFrames.get(child.frame.id);
        if (
          !current ||
          current.loaderId !== child.frame.loaderId ||
          current.url !== child.frame.url ||
          current.securityOrigin !== child.frame.securityOrigin
        )
          throw new Error('Frame changed during data extraction. List embedded pages again.');
      }
      if (!(await bounds()).exposed) throw new Error('Frame visibility changed. Inspect again.');
      return { ...info, untrusted };
    }
    const first = await bounds(undefined, true);
    if (!first.exposed) throw new Error('Frame is obscured. Check for overlays.');
    const point = location.parse(await evaluate({ action: 'locate', ref: input.ref }));
    const settled = await send(
      'Runtime.evaluate',
      {
        contextId,
        expression:
          'new Promise(resolve=>{const id=setTimeout(()=>resolve(false),1500);requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(id);resolve(true)}))})',
        awaitPromise: true,
        returnByValue: true,
      },
      child.session,
    );
    if (remote.parse(settled).result.value !== true)
      throw new Error('Frame did not finish rendering. Inspect again.');
    const stable = location.parse(await evaluate({ action: 'locate', ref: input.ref }));
    if (stable.x !== point.x || stable.y !== point.y)
      throw new Error('Target moved before input. Inspect again.');
    const before = await bounds(point);
    if (!before.exposed) throw new Error('The target is obscured by the containing page.');
    if (input.action === 'fill') {
      await evaluate({ action: 'focus', ref: input.ref, append: input.append });
      await evaluate({ action: 'verifyFocus', ref: input.ref });
      const after = await bounds(point);
      if (!after.exposed || !after.focused)
        throw new Error('Frame focus changed. No text entered.');
      await send('Input.insertText', { text: input.text });
    } else {
      const mouse = (type: string) =>
        send('Input.dispatchMouseEvent', {
          x: before.x,
          y: before.y,
          type,
          button: type === 'mouseMoved' ? 'none' : 'left',
          clickCount: type === 'mouseMoved' ? 0 : 1,
        });
      await mouse('mouseMoved');
      if (input.action === 'click') {
        const next = location.parse(await evaluate({ action: 'locate', ref: input.ref }));
        const after = await bounds(next);
        if (!after.exposed || after.x !== before.x || after.y !== before.y)
          throw new Error('Target moved during hover. Inspect again.');
        const activation = z
          .object({ activated: z.boolean() })
          .parse(
            await evaluate({ action: 'activateControl', ref: input.ref, x: next.x, y: next.y }),
          );
        if (activation.activated) return { ...info, dispatched: true, method: 'control' };
        await mouse('mousePressed');
        await mouse('mouseReleased');
      }
    }
    return { ...info, dispatched: true };
  } finally {
    debug.removeListener('message', listen);
    if (!tab.contents.isDestroyed() && debug.isAttached()) debug.detach();
  }
}
