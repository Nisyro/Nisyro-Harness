import type { fieldAssertion } from './read-fields';
import type { regionPath } from './locator';
import { hasSemanticField } from './locator-filter';
import { wheelEvent, wheelPoint, verifyWheelPoint } from './wheel';
import { confirmControlState } from './control-state';
import { checkControl } from './check-control';
import { preparedSelection, type SelectValue } from './select-options';
import { inspectionGeneration } from './pending-write';
import { sendKey, editingKey, validateEditingKey, type SelectionGuard } from './typing';
import { visualPoint, visualViewport, rememberCapture, mapCapture } from './visual-target';
import { waitForPaint } from './paint';
import type { requestWait } from './network';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { Tab } from './tab';
import pageWorld from './page-world.js?raw';

const point = z.object({ x: z.number(), y: z.number() });
export function pageCode(request: object, generation: number) {
  const nonce = randomUUID().slice(0, 12);
  const code =
    '(() => {try {return {ok:true, value:(' +
    pageWorld.replace('export default ', '') +
    ')(' +
    JSON.stringify(request) +
    ',' +
    JSON.stringify(nonce) +
    ',' +
    JSON.stringify(generation) +
    ')}} catch (error) {return {ok:false,message:String(error.message).slice(0,500)}}})()';
  return code;
}
export async function page(tab: Pick<Tab, 'contents'>, request: object) {
  const code = pageCode(request, inspectionGeneration(tab));
  return pageResult(await tab.contents.executeJavaScriptInIsolatedWorld(1001, [{ code }]));
}
export function pageResult(raw: unknown) {
  const result = z
    .discriminatedUnion('ok', [
      z.object({ ok: z.literal(true), value: z.unknown() }),
      z.object({ ok: z.literal(false), message: z.string() }),
    ])
    .parse(raw);
  if (!result.ok) throw new Error(result.message);
  return result.value;
}

export async function waitFor(
  tab: Tab,
  input: {
    selector?: string;
    text?: string;
    timeout: number;
    state?: string;
    urlIncludes?: string;
    network?: z.output<typeof requestWait>;
    stableMs?: number;
    role?: string;
    name?: string;
    within?: string | z.output<typeof regionPath>;
    fields?: z.output<typeof fieldAssertion.fields>;
    count?: number;
  },
  signal: AbortSignal,
) {
  const until = Date.now() + input.timeout;
  if (input.count !== undefined && input.state === 'hidden')
    throw new Error('Use count: 0 for no visible matches.');
  if (input.stableMs && input.stableMs >= input.timeout)
    throw new Error('stableMs must be shorter than timeout.');
  const event = input.network
    ? await tab.network.wait(input.network, input.timeout, signal)
    : undefined;
  const matched = event
    ? { matched: true, cursor: event.cursor, untrusted: { request: event.requests[0] } }
    : { matched: true };
  if (
    event &&
    !hasSemanticField(input) &&
    !input.fields &&
    !input.selector &&
    !input.text &&
    !input.role &&
    !input.name &&
    !input.within &&
    !input.urlIncludes &&
    !input.stableMs &&
    input.count === undefined &&
    (!input.state || input.state === 'visible')
  )
    return matched;
  let stableSince = 0;
  let missingRegion: number | undefined;
  let pendingFields: string[] | undefined;
  let previous = '';
  do {
    signal.throwIfAborted();
    if (!tab.state.loading && (!input.urlIncludes || tab.state.url?.includes(input.urlIncludes))) {
      const result = await page(tab, { ...input, action: 'wait' });
      const sample = z
        .object({
          matched: z.boolean(),
          signature: z.string(),
          missingRegion: z.int().positive().max(6).optional(),
          pendingFields: z.array(z.string().max(40)).max(20).optional(),
        })
        .parse(result);
      missingRegion = sample.missingRegion;
      pendingFields = sample.pendingFields;
      if (sample.matched) {
        if (!input.stableMs) return matched;
        const signature = tab.revision + '-' + sample.signature;
        if (!stableSince || signature !== previous) {
          stableSince = Date.now();
          previous = signature;
        }
        if (Date.now() - stableSince >= input.stableMs) return matched;
      } else stableSince = 0;
    } else {
      stableSince = 0;
    }
    await delay(120, undefined, { signal });
  } while (Date.now() < until);
  if (pendingFields?.length)
    throw new Error('Wait timed out. Check fields: ' + pendingFields.join(', ') + '.');
  if (missingRegion)
    throw new Error(
      'Wait timed out. Missing region at level ' +
        missingRegion +
        '. Inspect the enclosing region before retrying.',
    );
  throw new Error('Wait timed out. Inspect the page before retrying.');
}

export async function capture(tab: Pick<Tab, 'contents'>) {
  const options = { stayHidden: true, stayAwake: true };
  for (let attempt = 0; attempt < 10; attempt++) {
    if (tab.contents.isDestroyed()) throw new Error('Tab closed.');
    const image = await tab.contents.capturePage(undefined, options).catch(() => null);
    if (image && !image.isEmpty()) return image;
    await delay(100);
  }
  throw new Error('Page has no visible pixels. Show the browser tab, then retry.');
}

const region = z.object({
  ref: z.string(),
  viewport: z.object({
    width: z.number().positive(),
    height: z.number().positive(),
    scrollX: z.number(),
    scrollY: z.number(),
  }),
  bounds: z.object({ left: z.number(), right: z.number(), top: z.number(), bottom: z.number() }),
});
type VisibleTab = Pick<Tab, 'contents' | 'revision'>;
async function screen(tab: VisibleTab) {
  return visualViewport.parse(await page(tab, { action: 'visualViewport' }));
}
export async function screenshot(
  tab: VisibleTab,
  input?: { ref?: string; selector?: string; padding?: number },
) {
  await waitForPaint(tab.contents);
  const initial = await screen(tab);
  let target =
    input?.ref || input?.selector
      ? region.parse(await page(tab, { ...input, action: 'region' }))
      : undefined;
  let image = await capture(tab);
  let clip;
  let crop;
  let original = image;
  if (target) {
    for (let attempt = 0; ; attempt++) {
      const after = region.parse(await page(tab, { ref: target.ref, action: 'region' }));
      if (JSON.stringify(target) === JSON.stringify(after)) break;
      if (attempt >= 3)
        throw new Error('Target moved during capture. Wait for the page to stabilize.');
      target = after;
      image = await capture(tab);
    }
    const { bounds, viewport } = target;
    const padding = input?.padding ?? 8;
    const left = Math.max(0, bounds.left - padding);
    const top = Math.max(0, bounds.top - padding);
    const right = Math.min(viewport.width, bounds.right + padding);
    const bottom = Math.min(viewport.height, bounds.bottom + padding);
    const size = image.getSize();
    const x = Math.floor((left * size.width) / viewport.width);
    const y = Math.floor((top * size.height) / viewport.height);
    const width = Math.ceil((right * size.width) / viewport.width) - x;
    const height = Math.ceil((bottom * size.height) / viewport.height) - y;
    if (width < 1 || height < 1) throw new Error('Empty screenshot region.');
    original = image;
    crop = { x, y, width, height };
    image = image.crop(crop);
    clip = { ref: target.ref, left, top, width: right - left, height: bottom - top, viewport };
  }
  const { width, height } = image.getSize();
  const frame =
    Math.max(width, height) > 1800
      ? image.resize(width >= height ? { width: 1800 } : { height: 1800 })
      : image;
  const current = await screen(tab);
  if (JSON.stringify(current) !== JSON.stringify(initial))
    throw new Error('Viewport changed during capture. Capture the tab again.');
  const source = original.getSize();
  const captureId =
    source.width * source.height <= 16000000
      ? rememberCapture(
          tab,
          current,
          source,
          crop ?? { x: 0, y: 0, ...source },
          frame.getSize(),
          original.toBitmap(),
        )
      : undefined;
  return {
    captureId,
    ...(clip ? { clip } : {}),
    pageImages: 1,
    images: [{ page: 1, dataUrl: 'data:image/jpeg;base64,' + frame.toJPEG(82).toString('base64') }],
    pixels: frame.getSize(),
  };
}

type ImagePoint = z.output<typeof visualPoint>;
type Target = { ref?: string; selector?: string; x?: number; y?: number; imagePoint?: ImagePoint };
const visualHit = point.extend({
  ref: z.string(),
  hitRef: z.string(),
  name: z.string(),
  role: z.string(),
  bounds: region.shape.bounds,
});
export async function visualTarget(tab: VisibleTab, input: ImagePoint, verify = true) {
  const viewport = await screen(tab);
  const mapped = mapCapture(tab, input, viewport);
  if (verify) {
    const image = await capture(tab);
    mapped.verify(image.getSize(), image.toBitmap());
  }
  const result = visualHit.parse(
    await page(tab, { action: 'visualTarget', x: mapped.x, y: mapped.y }),
  );
  mapCapture(tab, input, await screen(tab));
  return result;
}
type Interaction = Target & {
  action:
    | 'wheel'
    | 'hover'
    | 'click'
    | 'doubleClick'
    | 'fill'
    | 'select'
    | 'press'
    | 'drag'
    | 'check'
    | 'paste'
    | 'selectText'
    | 'replaceText';
  range?: SelectionGuard;
  deltaX?: number;
  deltaY?: number;
  start?: number;
  end?: number;
  expected?: string;
  checked?: boolean;
  requireSelection?: SelectionGuard;
  shift?: boolean;
  key?: string;
  text?: string;
  append?: boolean;
  to?: Target;
  value?: SelectValue;
};
async function locate(tab: VisibleTab, target: Target) {
  if (target.imagePoint) {
    if (target.ref || target.selector || target.x !== undefined || target.y !== undefined)
      throw new Error('Do not mix imagePoint with other target fields.');
    return visualTarget(tab, target.imagePoint);
  }
  const coordinate = target.x !== undefined || target.y !== undefined;
  if (
    coordinate &&
    (target.ref || target.selector || target.x === undefined || target.y === undefined)
  )
    throw new Error('Use a single ref, selector or both x and y.');
  if (target.x !== undefined && target.y !== undefined)
    return point.parse(await page(tab, { action: 'point', x: target.x, y: target.y }));
  return point.parse(
    await page(tab, { action: 'locate', ref: target.ref, selector: target.selector }),
  );
}
const endpoint = point.extend({ ref: z.string(), hitRef: z.string() });
const dragPoints = z.object({ start: endpoint, end: endpoint });
async function dragEndpoints(tab: VisibleTab, source: Target, to: Target) {
  const bind = async ({ ref, selector, x, y, imagePoint }: Target) => {
    if (!imagePoint) return { ref, selector, x, y };
    const mapped = await locate(tab, { ref, selector, x, y, imagePoint });
    return { x: mapped.x, y: mapped.y };
  };
  const request = { action: 'dragEndpoints', source: await bind(source), to: await bind(to) };
  const read = async () => dragPoints.parse(await page(tab, request));
  const points = await read();
  return {
    ...points,
    verify: async () => {
      if (source.imagePoint) await visualTarget(tab, source.imagePoint, false);
      if (to.imagePoint) await visualTarget(tab, to.imagePoint, false);
      if (JSON.stringify(await read()) !== JSON.stringify(points))
        throw new Error(
          'Drag source or destination changed during hover. Inspect both endpoints again.',
        );
    },
  };
}
export async function interact(
  tab: Pick<Tab, 'contents' | 'revision'>,
  input: Interaction,
  check: () => void,
  beforePress?: () => Promise<void>,
  dispatched?: () => void,
  validate?: () => Promise<void>,
) {
  check();
  const revision = tab.revision;
  const debug = tab.contents.debugger;
  if (debug.isAttached()) throw new Error('Close developer tools to resume browser input.');
  debug.attach('1.3');
  let focusedRef: string | undefined;
  const send = async (method: string, args: object) => {
    check();
    if (tab.revision !== revision)
      throw new Error('The page changed. Inspect before repeating any action.');
    if (
      method === 'insertText' ||
      ('type' in args &&
        (args.type === 'keyDown' || args.type === 'mouseWheel' || args.type === 'mousePressed'))
    ) {
      if (validate) {
        await validate();
        check();
        if (tab.revision !== revision) throw new Error('Page changed before input. Inspect again.');
      }
      if (focusedRef && input.requireSelection) {
        await page(tab, {
          action: 'keyboard',
          ref: focusedRef,
          edit: input.key,
          requireSelection: input.requireSelection,
        });
        check();
        if (tab.revision !== revision)
          throw new Error('Page changed before sending key. Inspect again.');
      }
      dispatched?.();
    }
    await debug.sendCommand('Input.' + method, args);
  };
  try {
    if (input.action === 'press' && input.key) {
      validateEditingKey(input.key, input.shift);
      const edit = editingKey(input.key) ? input.key : undefined;
      if (edit && !input.selector && !input.ref)
        throw new Error('Supply an explicit editable target for editing shortcuts.');
      if (input.ref && input.selector) throw new Error('Specify one keyboard target.');
      const focus = z.object({ ref: z.string() }).parse(
        await page(tab, {
          action: input.ref || input.selector ? 'keyboardFocus' : 'keyboard',
          edit: input.requireSelection ? input.key : edit,
          ref: input.ref,
          selector: input.selector,
        }),
      );
      await waitForPaint(tab.contents);
      check();
      focusedRef = focus.ref;
      if (!input.requireSelection) await page(tab, { action: 'keyboard', ref: focus.ref, edit });
      await sendKey({ key: input.key, shift: input.shift }, send);
      return;
    }
    if (input.action === 'replaceText' || input.action === 'selectText') {
      const selectionOnly = input.action === 'selectText';
      if (selectionOnly && !input.range) throw new Error('Supply a complete selection range.');
      const span = selectionOnly
        ? { expected: input.range?.value, start: input.range?.start, end: input.range?.end }
        : { expected: input.expected, start: input.start, end: input.end };
      if (selectionOnly) {
        if (validate) await validate();
        await page(tab, { action: 'checkRange', ref: input.ref, ...span });
        check();
        if (tab.revision !== revision)
          throw new Error('Page changed before selection. Inspect again.');
        dispatched?.();
      }
      const { ref } = z
        .object({ ref: z.string() })
        .parse(await page(tab, { action: 'selectRange', ref: input.ref, ...span }));
      await waitForPaint(tab.contents);
      check();
      if (selectionOnly && validate) await validate();
      if (tab.revision !== revision)
        throw new Error('Page changed during selection. Inspect again.');
      await page(tab, { action: 'verifyRange', ref, ...span });
      if (selectionOnly) return { dispatched: true, ref, start: span.start, end: span.end };
      await send('insertText', { text: input.text });
      return;
    }
    if (input.action === 'select') {
      const prepared = preparedSelection.parse(
        await page(tab, {
          action: 'prepareSelect',
          selector: input.selector,
          ref: input.ref,
          value: input.value,
        }),
      );
      check();
      if (tab.revision !== revision) throw new Error('The page changed. Inspect the select again.');
      if (validate) {
        await validate();
        check();
      }
      dispatched?.();
      await page(tab, { action: 'select', ...prepared, value: input.value });
      await confirmControlState(async () => {
        check();
        if (tab.revision !== revision)
          throw new Error('Page changed after selection. Inspect before continuing.');
        const result = await page(tab, { action: 'selectionState', ref: prepared.ref });
        check();
        if (tab.revision !== revision)
          throw new Error('Page changed after selection. Inspect before continuing.');
        return z.boolean().parse(result);
      }, 'Select did not retain the requested selection. Inspect before further input.');
      return;
    }
    if (input.action === 'fill' || input.action === 'paste') {
      const { ref, richValue } = z
        .object({ ref: z.string(), richValue: z.string().optional() })
        .parse(
          await page(tab, {
            action: 'focus',
            ref: input.ref,
            selector: input.selector,
            append: input.append,
          }),
        );
      if (richValue !== undefined) await waitForPaint(tab.contents);
      check();
      await page(tab, { action: 'verifyFocus', ref, richValue, append: input.append });
      await send('insertText', { text: input.text });
      return;
    }
    await waitForPaint(tab.contents);
    check();
    if (tab.revision !== revision)
      throw new Error('Page changed while preparing input. Inspect again.');
    const drag =
      input.action === 'drag' && input.to ? await dragEndpoints(tab, input, input.to) : undefined;
    if (input.action === 'drag' && !drag) throw new Error('Supply a drag destination.');
    const mouse = (type: string, position: z.output<typeof point>, count = 0, held = false) =>
      send('dispatchMouseEvent', {
        type,
        x: position.x,
        y: position.y,
        button: count || held ? 'left' : 'none',
        clickCount: count,
        buttons: held || type === 'mousePressed' ? 1 : 0,
      });
    if (input.action === 'check')
      return await checkControl(input, {
        read: async (request) => {
          check();
          if (tab.revision !== revision) throw new Error('Page changed. Inspect again.');
          return page(tab, request);
        },
        settle: async () => {
          await waitForPaint(tab.contents);
        },
        move: (point) => mouse('mouseMoved', point),
        press: async (point) => {
          await mouse('mousePressed', point, 1);
          await mouse('mouseReleased', point, 1);
        },
        preflight: beforePress,
      });
    if (input.action === 'wheel') {
      const read = async () => {
        const { x, y } = input.imagePoint ? await visualTarget(tab, input.imagePoint) : input;
        return wheelPoint.parse(
          await page(tab, {
            action: 'wheelPoint',
            ref: input.ref,
            selector: input.selector,
            x,
            y,
            documentOnly: true,
          }),
        );
      };
      const initial = await read();
      await mouse('mouseMoved', initial);
      await waitForPaint(tab.contents);
      check();
      await beforePress?.();
      verifyWheelPoint(initial, await read());
      await send('dispatchMouseEvent', wheelEvent(initial, input));
      await waitForPaint(tab.contents);
      check();
      return { dispatched: true, ref: initial.ref, deltaX: input.deltaX, deltaY: input.deltaY };
    }
    const start = drag?.start ?? (await locate(tab, input));
    await mouse('mouseMoved', start);
    if (input.action === 'hover') return;
    const end = drag?.end ?? start;
    const verifyHit = async (target: ImagePoint, expected: object) => {
      if (JSON.stringify(await visualTarget(tab, target, false)) !== JSON.stringify(expected))
        throw new Error('Target changed during hover. Capture the visible tab again.');
    };
    if (drag) {
      await waitForPaint(tab.contents);
      check();
      await beforePress?.();
      await drag.verify();
    } else if (input.imagePoint) await verifyHit(input.imagePoint, start);
    if (!drag && validate) await waitForPaint(tab.contents);
    if (!drag && (beforePress || validate)) {
      const current = await locate(tab, input);
      if (current.x !== start.x || current.y !== start.y)
        throw new Error('Control moved before click. Inspect the page again.');
      await beforePress?.();
    }
    await mouse('mousePressed', start, 1);
    if (input.action === 'drag') {
      for (let i = 1; i <= 12; i++) {
        await mouse(
          'mouseMoved',
          { x: start.x + ((end.x - start.x) * i) / 12, y: start.y + ((end.y - start.y) * i) / 12 },
          0,
          true,
        );
      }
    }
    await mouse('mouseReleased', end, 1);
    if (input.action === 'doubleClick') {
      await mouse('mousePressed', start, 2);
      await mouse('mouseReleased', end, 2);
    }
  } finally {
    if (!tab.contents.isDestroyed() && debug.isAttached()) debug.detach();
  }
}
