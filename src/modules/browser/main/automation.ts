import type { requestWait } from './network';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { Tab } from './tab';
import pageWorld from './page-world.js?raw';

const point = z.object({ x: z.number(), y: z.number() });
export async function page(tab: Pick<Tab, 'contents'>, request: object) {
  const nonce = randomUUID().slice(0, 12);
  const code =
    '(() => {try {return {ok:true, value:(' +
    pageWorld.replace('export default ', '') +
    ')(' +
    JSON.stringify(request) +
    ',' +
    JSON.stringify(nonce) +
    ')}} catch (error) {return {ok:false,message:String(error.message).slice(0,500)}}})()';
  const result = z
    .discriminatedUnion('ok', [
      z.object({ ok: z.literal(true), value: z.unknown() }),
      z.object({ ok: z.literal(false), message: z.string() }),
    ])
    .parse(await tab.contents.executeJavaScriptInIsolatedWorld(1001, [{ code }]));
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
    within?: string;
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
  let previous = '';
  do {
    signal.throwIfAborted();
    if (!tab.state.loading && (!input.urlIncludes || tab.state.url?.includes(input.urlIncludes))) {
      const result = await page(tab, { ...input, action: 'wait' });
      const sample = z.object({ matched: z.boolean(), signature: z.string() }).parse(result);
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

export async function screenshot(tab: Pick<Tab, 'contents'>) {
  const image = await capture(tab);
  const { width, height } = image.getSize();
  const frame =
    Math.max(width, height) > 1800
      ? image.resize(width >= height ? { width: 1800 } : { height: 1800 })
      : image;
  return {
    pageImages: 1,
    images: [{ page: 1, dataUrl: 'data:image/jpeg;base64,' + frame.toJPEG(82).toString('base64') }],
    pixels: frame.getSize(),
  };
}

type Target = { ref?: string; selector?: string; x?: number; y?: number };
type Interaction = Target & {
  action:
    'hover' | 'click' | 'doubleClick' | 'fill' | 'select' | 'press' | 'drag' | 'check' | 'paste';
  checked?: boolean;
  shift?: boolean;
  key?: string;
  text?: string;
  append?: boolean;
  to?: Target;
  value?: string;
};
async function locate(tab: Pick<Tab, 'contents'>, target: Target) {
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
export async function interact(
  tab: Pick<Tab, 'contents' | 'revision'>,
  input: Interaction,
  check: () => void,
) {
  check();
  const revision = tab.revision;
  const debug = tab.contents.debugger;
  if (debug.isAttached()) throw new Error('Close developer tools to resume browser input.');
  debug.attach('1.3');
  const send = async (method: string, args: object) => {
    check();
    if (tab.revision !== revision)
      throw new Error('The page changed. Inspect before repeating any action.');
    await debug.sendCommand('Input.' + method, args);
  };
  try {
    if (input.action === 'press' && input.key) {
      await page(tab, { action: 'keyboard' });
      const key = input.key;
      const keys: Record<string, number> = {
        Enter: 13,
        Tab: 9,
        Escape: 27,
        Backspace: 8,
        Delete: 46,
        ArrowLeft: 37,
        ArrowUp: 38,
        ArrowRight: 39,
        ArrowDown: 40,
        Home: 36,
        End: 35,
        PageUp: 33,
        PageDown: 34,
        Space: 32,
      };
      const event = {
        key: key === 'Space' ? ' ' : key,
        code: key,
        modifiers: input.shift ? 8 : 0,
        windowsVirtualKeyCode: keys[key],
      };
      await send('dispatchKeyEvent', {
        ...event,
        type: 'keyDown',
        text: key === 'Enter' ? '\r' : key === 'Space' ? ' ' : undefined,
      });
      await send('dispatchKeyEvent', { ...event, type: 'keyUp' });
      return;
    }
    if (input.action === 'select') {
      await page(tab, input);
      return;
    }
    if (input.action === 'fill' || input.action === 'paste') {
      const { ref } = z.object({ ref: z.string() }).parse(
        await page(tab, {
          action: 'focus',
          ref: input.ref,
          selector: input.selector,
          append: input.append,
        }),
      );
      await page(tab, { action: 'verifyFocus', ref });
      await send('insertText', { text: input.text });
      return;
    }
    const start =
      input.action === 'check'
        ? point.extend({ skip: z.boolean().optional() }).parse(await page(tab, input))
        : await locate(tab, input);
    if ('skip' in start && start.skip) return;
    const mouse = (type: string, position: z.output<typeof point>, count = 0, held = false) =>
      send('dispatchMouseEvent', {
        type,
        ...position,
        button: count || held ? 'left' : 'none',
        clickCount: count,
        buttons: held || type === 'mousePressed' ? 1 : 0,
      });
    await mouse('mouseMoved', start);
    if (input.action === 'hover') return;
    const end = input.to ? await locate(tab, input.to) : start;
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
