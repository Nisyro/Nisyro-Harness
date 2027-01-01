import { domStep, singleDomRoot, domScopeMessage } from './dom';
import { fieldsStep, fieldAssertion, clickGuards } from './read-fields';
import { wheelAction, hasDistance, wheelEvent, wheelPoint, verifyWheelPoint } from './wheel';
import { formAssertion } from './form-assertion';
import { programTarget, resolveLocator, regionPath } from './locator';
import { locatorFilter, hasSemanticField } from './locator-filter';
import { confirmControlState } from './control-state';
import { checkControl } from './check-control';
import { preparedSelection, selectValue, optionQuery } from './select-options';
import { inspectionGeneration } from './pending-write';
import { findOptions, findScope, oneScope } from './find-text';
import {
  pageTest,
  conditionResult,
  outcomeOptions,
  timing,
  validTiming,
  stopOn,
  waitForOutcome,
  OutcomeMismatch,
} from './outcomes';
import {
  selectText,
  selectionGuard,
  rangeEdit,
  key,
  sendKey,
  editingKey,
  validateEditingKey,
} from './typing';
import { collection, collectRows } from './collection';
import { pagination as pagePlan, paginate } from './pagination';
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
export const frameId = z.string().regex(/^[0-9a-f]{32}$/);
const ref = z.string().min(1).max(80);
const selector = z.string().trim().min(1).max(500);
const scope = { ...frameScope, frameId };
const offset = z.int().min(0).max(1000000).default(0);
const pagination = { offset, limit: z.int().min(1).max(40).default(20) };
const verify = z
  .strictObject({ condition: pageTest, stopOn: stopOn.optional(), ...timing })
  .refine(validTiming, 'Verification timeout must exceed stableMs.')
  .optional();
const binding = { ref: ref.optional(), target: programTarget.optional() };
function validReadScope(input: object) {
  if (!('action' in input)) return false;
  const targeted = 'target' in input && !!input.target;
  if (input.action === 'options' || input.action === 'selection')
    return targeted !== ('ref' in input && !!input.ref);
  if (input.action === 'form' || input.action === 'text')
    return !targeted || !('selector' in input && input.selector);
  return true;
}
function readActions<T extends z.ZodRawShape>(scope: T) {
  return [
    z.strictObject({ ...scope, ...domStep }).refine(singleDomRoot, domScopeMessage),
    z.strictObject({ ...scope, ...formAssertion }),
    z.strictObject({ ...scope, ...fieldAssertion }),
    z.strictObject({ ...scope, ...fieldsStep }),
    z
      .strictObject({ ...scope, action: z.literal('find'), ...findOptions, ...findScope })
      .refine((value) => oneScope(value), 'Use one search region.'),
    z.strictObject({
      ...scope,
      action: z.literal('probe'),
      tests: z.array(pageTest).min(1).max(20),
    }),
    z
      .strictObject({
        ...scope,
        action: z.literal('locate'),
        selector: selector.optional(),
        role: z.string().trim().min(1).max(512).optional(),
        name: z.string().trim().min(1).max(512).optional(),
        within: z.union([ref, regionPath]).optional(),
        exact: z.boolean().default(true),
        inViewport: z.boolean().optional(),
        ...locatorFilter,
        ...pagination,
      })
      .refine(
        (value) =>
          ('selector' in value && !!value.selector) ||
          ('name' in value && !!value.name) ||
          ('role' in value && !!value.role) ||
          hasSemanticField(value),
        'Supply a selector, role, name, visibleText, label, placeholder or anyOf.',
      ),
    z.strictObject({ ...scope, action: z.literal('datasets'), ...datasetQuery }),
    z.strictObject({ ...scope, action: z.literal('rows'), ...rowQuery }),
    z.strictObject({ ...scope, action: z.literal('selection'), ...binding }),
    z.strictObject({ ...scope, action: z.literal('options'), ...binding, ...optionQuery }),
    z.strictObject({
      ...scope,
      action: z.literal('assertText'),
      target: programTarget,
      expected: z.string().trim().min(1).max(2000),
    }),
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
      target: programTarget.optional(),
      selector: selector.optional(),
      role: z.string().max(120).optional(),
      text: z.string().max(200).optional(),
      ...pagination,
    }),
    z.strictObject({
      ...scope,
      action: z.literal('form'),
      target: programTarget.optional(),
      selector: selector.optional(),
      ...pagination,
    }),
    z.strictObject({
      ...scope,
      action: z.literal('text'),
      target: programTarget.optional(),
      selector: selector.optional(),
      offset,
      limit: z.int().positive().max(10000).default(4000),
    }),
  ] as const;
}
export const frameRead = z
  .discriminatedUnion('action', [
    z.strictObject({ ...frameScope, action: z.literal('list') }),
    z
      .strictObject({ ...scope, action: z.literal('outcome'), ...outcomeOptions })
      .refine(validTiming, 'Timeout must exceed stableMs.'),
    ...readActions(scope),
  ])
  .refine(
    validReadScope,
    'For options or selection supply one ref or target. For form or text choose at most one selector or target.',
  );
export const embeddedRead = z
  .discriminatedUnion('action', [
    ...readActions({}),
    z
      .strictObject({ action: z.literal('outcome'), ...outcomeOptions, expect: z.string() })
      .refine(validTiming, 'Timeout must exceed stableMs.')
      .refine(
        (input) => input.outcomes.some((item) => item.label === input.expect),
        'Choose an expected outcome label.',
      ),
  ])
  .refine(
    validReadScope,
    'For options or selection supply one ref or target. For form or text choose at most one selector or target.',
  );

function oneBinding(input: { ref?: string; target?: unknown }) {
  return Boolean(input.ref) !== Boolean(input.target);
}
function inputActions<T extends z.ZodRawShape>(scope: T) {
  return [
    z
      .strictObject({ ...scope, ...binding, ...wheelAction, verify })
      .refine(hasDistance, 'Supply a nonzero deltaX or deltaY.'),
    z.strictObject({ ...scope, ...binding, action: z.literal('hover') }),
    z.strictObject({
      ...scope,
      ...binding,
      action: z.literal('check'),
      checked: z.boolean(),
      verify,
    }),
    z.strictObject({
      ...scope,
      ...binding,
      action: z.literal('select'),
      value: selectValue,
      verify,
    }),
    z.strictObject({
      ...scope,
      ...binding,
      action: z.literal('click'),
      verify,
      requireForm: formAssertion.fields.optional(),
      requireFields: fieldAssertion.fields.optional(),
    }),
    z.strictObject({
      ...scope,
      ...binding,
      action: z.literal('press'),
      requireSelection: selectionGuard.optional(),
      verify,
      key,
      shift: z.boolean().optional(),
    }),
    z.strictObject({ ...scope, ...binding, ...rangeEdit, verify }),
    z.strictObject({ ...scope, ...binding, ...selectText, verify }),
    z.strictObject({
      ...scope,
      ...binding,
      action: z.literal('fill'),
      verify,
      text: z.string().max(4000),
      append: z.boolean().default(false),
    }),
  ] as const;
}
export const frameAct = z
  .discriminatedUnion('action', inputActions(scope))
  .refine(oneBinding, 'Supply either a frame ref or a target.');
export const embeddedInput = z
  .discriminatedUnion('action', inputActions({}))
  .refine(oneBinding, 'Supply either a frame ref or a target.');
type Scope = { tabId: string; revision: number; frameId: string; signal: AbortSignal };
type Input =
  | z.output<typeof frameRead>
  | z.output<typeof frameAct>
  | (Scope & { action: 'collect'; plan: z.output<typeof collection> })
  | (Scope & {
      action: 'paginate';
      plan: z.output<typeof pagePlan>;
      recordClick: () => (status: 'ok' | 'verify') => void;
    });
type Child = { frame: z.output<typeof descriptor>; session?: string };
const worldName = 'nisyro-frame-inspection';
export async function visitFrame(
  tab: Tab,
  input: Input,
  check: () => void,
  dispatched?: () => void,
  options: { requireSameDocument?: boolean; signal?: AbortSignal } = {},
) {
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
    await bounds();
    const contextId = await world(child);
    const childSession = child.session;
    const evaluate = async (request: object) => {
      const result = remote.parse(
        await send(
          'Runtime.evaluate',
          {
            contextId,
            expression: pageCode(request, inspectionGeneration(tab)),
            returnByValue: true,
          },
          childSession,
        ),
      );
      if (result.exceptionDetails) throw new Error('The embedded page changed. Inspect it again.');
      return pageResult(result.result.value);
    };
    const info = { frameId: input.frameId, origin: child.frame.securityOrigin };
    let changed = false;
    const verifyDocument = async () => {
      check();
      const sessions = new Map<string | undefined, Map<string, z.output<typeof descriptor>>>();
      for (const item of path) {
        let currentFrames = sessions.get(item.session);
        if (!currentFrames) {
          currentFrames = new Map();
          const pending: unknown[] = [
            tree.parse(await send('Page.getFrameTree', {}, item.session)).frameTree,
          ];
          while (pending.length) {
            const branch = tree.parse({ frameTree: pending.pop() }).frameTree;
            currentFrames.set(branch.frame.id, branch.frame);
            pending.push(...(branch.childFrames ?? []));
          }
          sessions.set(item.session, currentFrames);
        }
        const current = currentFrames.get(item.frame.id);
        if (
          !current ||
          current.loaderId !== item.frame.loaderId ||
          current.url !== item.frame.url ||
          current.securityOrigin !== item.frame.securityOrigin
        ) {
          changed = true;
          throw new Error('Frame changed during data extraction. List embedded pages again.');
        }
      }
      if (!(await bounds()).exposed)
        throw new Error('Frame is offscreen or obscured. Inspect the containing page.');
      check();
    };
    const readDocument = async (request: object) => {
      await verifyDocument();
      const result = await evaluate({ ...request, documentOnly: true });
      await verifyDocument();
      return result;
    };
    const probe = async (tests: z.output<typeof pageTest>[]) =>
      z
        .array(conditionResult)
        .length(tests.length)
        .parse(await readDocument({ action: 'probe', tests }));
    const wait = async (
      plan: Pick<
        Extract<z.output<typeof frameRead>, { action: 'outcome' }>,
        'outcomes' | 'timeout' | 'stableMs'
      >,
    ) => {
      if (!options.signal) throw new Error('A cancellable frame operation is required.');
      const { outcome } = await waitForOutcome(
        tab,
        plan,
        options.signal,
        check,
        undefined,
        readDocument,
      );
      return outcome;
    };
    if (
      input.action === 'assertForm' ||
      input.action === 'readFields' ||
      input.action === 'assertFields'
    )
      return { ...info, untrusted: await readDocument(input) };
    if (input.action === 'locate')
      return { ...info, untrusted: await readDocument({ ...input, action: 'locateAll' }) };
    if (
      input.action === 'options' ||
      input.action === 'selection' ||
      input.action === 'form' ||
      input.action === 'text' ||
      input.action === 'inspect' ||
      input.action === 'assertText'
    ) {
      const { target, ...request } = input;
      const pinned = target
        ? await resolveLocator(target, readDocument, check, options.signal, 'frame')
        : undefined;
      const operation =
        input.action === 'assertText'
          ? { action: 'text', ref: pinned, offset: 0, limit: 10000 }
          : pinned
            ? { ...request, ...(input.action === 'inspect' ? { within: pinned } : { ref: pinned }) }
            : request;
      const untrusted = await readDocument(operation);
      if (target) {
        const current = await resolveLocator(
          'ref' in target ? target : { ...target, waitMs: 0 },
          readDocument,
          check,
          options.signal,
          'frame',
        );
        if (current !== pinned)
          throw new Error('Frame target changed during reading. Inspect this frame again.');
      }
      if (input.action === 'assertText') {
        const result = z
          .object({ text: z.string(), nextOffset: z.number().nullable() })
          .parse(untrusted);
        if (result.nextOffset !== null)
          throw new Error('Frame text is incomplete. Choose a smaller target.');
        const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
        if (normalize(result.text) !== normalize(input.expected))
          throw new Error(
            'Frame text did not match the expected text. Inspect the frame before continuing.',
          );
        return { ...info, untrusted: { matched: true, ref: pinned } };
      }
      return { ...info, untrusted };
    }
    if (input.action === 'find') return { ...info, untrusted: await readDocument(input) };
    if (input.action === 'probe')
      return { ...info, untrusted: { tests: await probe(input.tests) } };
    if (input.action === 'outcome') {
      const outcome = await wait(input);
      if ('expect' in input && (outcome.status !== 'matched' || outcome.label !== input.expect))
        throw new OutcomeMismatch(outcome);
      return { ...info, outcome };
    }
    if (input.action === 'wait') {
      const deadline = Date.now() + input.timeout;
      do {
        check();
        const result = z.object({ matched: z.boolean() }).parse(await readDocument(input));
        if (result.matched) return { ...info, matched: true };
        await delay(75);
      } while (Date.now() < deadline);
      throw new Error(
        'Frame wait timed out. Check its current document before repeating any action.',
      );
    }
    if (input.action === 'dom' || input.action === 'datasets' || input.action === 'rows')
      return { ...info, untrusted: await readDocument(input) };
    if (input.action === 'collect' || input.action === 'paginate') {
      const read = readDocument;
      const result =
        input.action === 'collect'
          ? await collectRows(input.plan, read, input.signal)
          : await paginate(input.plan, {
              signal: input.signal,
              check,
              read,
              navigated: () => {
                check();
                return changed;
              },
              click: async (ref, confirm) => {
                await verifyDocument();
                const finish = input.recordClick();
                try {
                  await perform(
                    {
                      action: 'click',
                      ref,
                      tabId: input.tabId,
                      revision: input.revision,
                      frameId: input.frameId,
                    },
                    confirm,
                    input.plan.next,
                  );
                  await verifyDocument();
                  finish('ok');
                } catch (error) {
                  finish('verify');
                  throw error;
                }
              },
            });
      return { ...result, ...info };
    }
    const proof = input.action === 'hover' ? undefined : input.verify;
    const outcomes = proof
      ? [{ label: 'success', condition: proof.condition }, ...(proof.stopOn ?? [])]
      : [];
    const preflight = async () => {
      if (!proof) return;
      if (!options.signal) throw new Error('A cancellable frame operation is required.');
      const initial = await probe(outcomes.map((item) => item.condition));
      if (initial.some((item) => item.matched))
        throw new Error(
          'A frame verification condition already holds. No input sent. Inspect the frame before continuing.',
        );
    };
    await preflight();
    const response = await perform(input);
    if (
      options.requireSameDocument ||
      proof ||
      input.action === 'select' ||
      input.action === 'check'
    )
      await verifyDocument();
    if (!proof) return response;
    const outcome = await wait({ outcomes, timeout: proof.timeout, stableMs: proof.stableMs });
    if (outcome.status !== 'matched' || outcome.label !== 'success')
      throw new OutcomeMismatch(outcome);
    return { ...response, verified: true, outcome };
    async function perform(
      act: z.output<typeof frameAct>,
      confirm?: () => Promise<void>,
      nextControl?: { name: string; selector: string },
    ) {
      const locator = act.target;
      const boundRef = locator
        ? await resolveLocator(locator, readDocument, check, options.signal, 'frame')
        : act.ref;
      if (!boundRef) throw new Error('Supply a frame ref or target.');
      const validate = async () => {
        if (!locator || 'ref' in locator) return;
        const current = await resolveLocator(
          { ...locator, waitMs: 0 },
          readDocument,
          check,
          options.signal,
          'frame',
        );
        if (current !== boundRef)
          throw new Error('Frame target changed before input. Inspect the frame again.');
      };
      const required = act.action === 'click' ? clickGuards(act) : undefined;
      const verifyGuards = async () => {
        if (required) await readDocument(required);
      };
      if (required) await verifyGuards();
      const first = await bounds(undefined, !confirm);
      if (!first.exposed) throw new Error('Frame is obscured. Check for overlays.');
      const readWheel = async () =>
        wheelPoint.parse(await readDocument({ action: 'wheelPoint', ref: boundRef }));
      const initialWheel = act.action === 'wheel' ? await readWheel() : undefined;
      const point =
        initialWheel ??
        location.parse(await evaluate({ action: 'locate', ref: boundRef, documentOnly: true }));
      const rendered = async () => {
        const settled = await send(
          'Runtime.evaluate',
          {
            contextId,
            expression:
              'new Promise(resolve=>{const id=setTimeout(()=>resolve(false),1500);requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(id);resolve(true)}))})',
            awaitPromise: true,
            returnByValue: true,
          },
          childSession,
        );
        if (remote.parse(settled).result.value !== true)
          throw new Error('Frame did not finish rendering. Inspect again.');
      };
      await rendered();
      if (act.action === 'wheel' && initialWheel) {
        verifyWheelPoint(initialWheel, await readWheel());
        const before = await bounds(point);
        if (!before.exposed) throw new Error('Wheel target is obscured by the containing page.');
        await send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          button: 'none',
          x: before.x,
          y: before.y,
        });
        await rendered();
        await preflight();
        await validate();
        verifyWheelPoint(initialWheel, await readWheel());
        const after = await bounds(point);
        if (!after.exposed || after.x !== before.x || after.y !== before.y)
          throw new Error('Frame moved or became obscured before wheel input. Inspect it again.');
        check();
        dispatched?.();
        await send('Input.dispatchMouseEvent', wheelEvent(after, act));
        await rendered();
        await verifyDocument();
        return { ...info, dispatched: true, ref: boundRef, deltaX: act.deltaX, deltaY: act.deltaY };
      }
      const stable = location.parse(
        await evaluate({ action: 'locate', ref: boundRef, documentOnly: true }),
      );
      if (stable.x !== point.x || stable.y !== point.y)
        throw new Error('Target moved before act. Inspect again.');
      await validate();
      const before = await bounds(point);
      if (!before.exposed) throw new Error('The target is obscured by the containing page.');
      if (act.action === 'select') {
        const target = { documentOnly: true, ref: boundRef, value: act.value, guardPoint: point };
        const prepared = preparedSelection.parse(
          await readDocument({ ...target, action: 'prepareSelect' }),
        );
        await preflight();
        await validate();
        const after = await bounds(point);
        if (!after.exposed || after.x !== before.x || after.y !== before.y)
          throw new Error('Frame position or visibility changed before selection. Inspect again.');
        check();
        dispatched?.();
        await evaluate({ ...target, ...prepared, action: 'select' });
        await confirmControlState(
          async () =>
            z.boolean().parse(await readDocument({ action: 'selectionState', ref: prepared.ref })),
          'Select did not retain the requested selection. Inspect before further input.',
        );
      } else if (act.action === 'selectText') {
        const { value: expected, start, end } = act.range;
        const request = {
          ref: boundRef,
          documentOnly: true,
          guardPoint: point,
          expected,
          start,
          end,
        };
        await readDocument({ ...request, action: 'checkRange' });
        await preflight();
        await validate();
        check();
        dispatched?.();
        await evaluate({ ...request, action: 'selectRange' });
        await rendered();
        await validate();
        const after = await bounds(point);
        if (!after.exposed || !after.focused || after.x !== before.x || after.y !== before.y)
          throw new Error('Frame focus or position changed during selection. Inspect again.');
        await readDocument({ ...request, action: 'verifyRange' });
        return { ...info, dispatched: true, ref: boundRef, start, end };
      } else if (act.action === 'fill' || act.action === 'replaceText' || act.action === 'press') {
        await verifyDocument();
        if (act.action === 'press') validateEditingKey(act.key, act.shift);
        const edit =
          act.action === 'press' && (act.requireSelection || editingKey(act.key))
            ? act.key
            : undefined;
        const target = { ref: boundRef, documentOnly: true, guardPoint: point, edit };
        const request =
          act.action === 'replaceText'
            ? { ...target, expected: act.expected, start: act.start, end: act.end }
            : target;
        const focused = z
          .object({ richValue: z.string().optional() })
          .parse(
            await evaluate(
              act.action === 'fill'
                ? { ...target, action: 'focus', append: act.append }
                : act.action === 'press'
                  ? { ...target, action: 'keyboardFocus' }
                  : { ...request, action: 'selectRange' },
            ),
          );
        await rendered();
        await verifyDocument();
        if (!confirm) await preflight();
        await validate();
        const after = await bounds(point);
        if (!after.exposed || !after.focused || after.x !== before.x || after.y !== before.y)
          throw new Error('Frame focus or position changed. No input sent.');
        await evaluate(
          act.action === 'fill'
            ? { ...target, action: 'verifyFocus', richValue: focused.richValue, append: act.append }
            : act.action === 'press'
              ? { ...target, action: 'keyboard', requireSelection: act.requireSelection }
              : { ...request, action: 'verifyRange' },
        );
        check();
        dispatched?.();
        if (act.action === 'press')
          await sendKey(act, (method, args) => send('Input.' + method, args));
        else await send('Input.insertText', { text: act.text });
      } else {
        const mouse = (type: string) =>
          send('Input.dispatchMouseEvent', {
            x: before.x,
            y: before.y,
            type,
            button: type === 'mouseMoved' ? 'none' : 'left',
            clickCount: type === 'mouseMoved' ? 0 : 1,
          });
        if (act.action === 'check') {
          const ensurePosition = async (position: { x: number; y: number }) => {
            if (position.x !== point.x || position.y !== point.y)
              throw new Error('Control moved in frame. Inspect again.');
            const now = await bounds(position);
            if (!now.exposed || now.x !== before.x || now.y !== before.y)
              throw new Error('Frame moved or became obscured. Inspect again.');
            check();
          };
          const result = await checkControl(
            { ref: boundRef, checked: act.checked },
            {
              read: (request) => readDocument({ ...request, documentOnly: true }),
              move: async (position) => {
                await ensurePosition(position);
                await mouse('mouseMoved');
              },
              settle: rendered,
              preflight: async () => {
                await preflight();
                await validate();
              },
              press: async (position) => {
                await ensurePosition(position);
                dispatched?.();
                await mouse('mousePressed');
                await mouse('mouseReleased');
              },
            },
          );
          if (proof && !result.dispatched)
            throw new Error(
              'No input was dispatched. Inspect the control state before continuing.',
            );
          return { ...info, ...result };
        }
        await mouse('mouseMoved');
        if (act.action === 'click') {
          if (locator || required) await rendered();
          if (!confirm) await preflight();
          await validate();
          const next = location.parse(
            await evaluate({ action: 'locate', ref: boundRef, documentOnly: true }),
          );
          const after = await bounds(next);
          if (!after.exposed || after.x !== before.x || after.y !== before.y)
            throw new Error('Target moved during hover. Inspect again.');
          if (confirm) await confirm();
          if (required) await verifyGuards();
          check();
          dispatched?.();
          const activation = z.object({ activated: z.boolean() }).parse(
            await evaluate({
              action: 'activateControl',
              requireForm: required?.requireForm,
              requireFields: required?.requireFields,
              documentOnly: true,
              ref: boundRef,
              next: nextControl,
              x: next.x,
              y: next.y,
            }),
          );
          if (activation.activated) return { ...info, dispatched: true, method: 'control' };
          await mouse('mousePressed');
          await mouse('mouseReleased');
        }
      }
      return { ...info, dispatched: true };
    }
  } finally {
    debug.removeListener('message', listen);
    if (!tab.contents.isDestroyed() && debug.isAttached()) debug.detach();
  }
}
