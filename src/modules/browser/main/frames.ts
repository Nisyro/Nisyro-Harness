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
    childFrames: z.array(z.object({ frame: descriptor })).optional(),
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
    await send('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
    });
    const { frameTree } = tree.parse(await send('Page.getFrameTree'));
    const parent = frameTree.frame;
    const children: Child[] = [...(frameTree.childFrames ?? [])];
    for (const session of [...sessions].slice(0, 40)) {
      const child = tree.safeParse(await send('Page.getFrameTree', {}, session).catch(() => null));
      if (child.success) children.push({ frame: child.data.frameTree.frame, session });
    }
    const parentContext = await world({ frame: parent });
    const handle = (frame: z.output<typeof descriptor>) =>
      createHash('sha256')
        .update(JSON.stringify([tab.id, input.revision, frame.id, frame.loaderId, frame.url]))
        .digest('hex')
        .slice(0, 32);
    const frames = children
      .filter(
        ({ frame }) =>
          frame.parentId === parent.id &&
          frame.securityOrigin !== parent.securityOrigin &&
          /^https?:\/\//.test(frame.securityOrigin) &&
          /^https?:\/\//.test(frame.url),
      )
      .slice(0, 40);
    async function owner(child: Child) {
      const node = z
        .object({ backendNodeId: z.number() })
        .parse(await send('DOM.getFrameOwner', { frameId: child.frame.id }));
      const resolved = z.object({ object: z.object({ objectId: z.string() }) }).parse(
        await send('DOM.resolveNode', {
          backendNodeId: node.backendNodeId,
          executionContextId: parentContext,
        }),
      );
      return async (point?: z.output<typeof location>, scroll = false) => {
        const raw = remote.parse(
          await send('Runtime.callFunctionOn', {
            objectId: resolved.object.objectId,
            functionDeclaration: frameOwner.replace('export default ', ''),
            arguments: [{ value: point ?? null }, { value: scroll }],
            returnByValue: true,
          }),
        );
        const result = placement.safeParse(raw.result.value);
        if (!result.success)
          throw new Error('The frame is hidden or transformed. Ask the user to take over.');
        return result.data;
      };
    }
    if (input.action === 'list') {
      const items = [];
      for (const child of frames) {
        const box = await owner(child)
          .then((read) => read())
          .catch(() => null);
        check();
        if (box)
          items.push({
            frameId: handle(child.frame),
            origin: child.frame.securityOrigin,
            title: box.title,
            exposed: box.exposed,
          });
      }
      return { untrusted: { frames: items } };
    }
    const child = frames.find((item) => handle(item.frame) === input.frameId);
    if (!child) throw new Error('Frame changed. List embedded pages again before continuing.');
    const bounds = await owner(child);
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
    if (input.action === 'inspect' || input.action === 'text' || input.action === 'form') {
      if (!viewport.exposed)
        throw new Error('Frame is offscreen or obscured. Scroll the page and check for overlays.');
      const untrusted = await evaluate(input);
      if (!(await bounds()).exposed) throw new Error('Frame visibility changed. Inspect again.');
      return { ...info, untrusted };
    }
    const first = await bounds(undefined, true);
    if (!first.exposed) throw new Error('Frame is obscured. Check for overlays.');
    const point = location.parse(await evaluate({ action: 'locate', ref: input.ref }));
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
