import {
  app,
  dialog,
  nativeImage,
  WebContentsView,
  desktopCapturer,
  type BrowserWindow,
  type View,
} from 'electron';
import { createServer } from 'node:http';
import { existsSync, readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { exerciseAgent } from './browser-agent';
import { page, interact, screenshot } from '../../src/modules/browser';

const root = resolve('.');
const profile = mkdtempSync(join(tmpdir(), 'nisyro-browser-'));
for (const key of ['userData', 'home', 'documents']) app.setPath(key, profile);
(app as typeof app & { setAppPath: (path: string) => void }).setAppPath(root);
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
process.argv.push('--terminal-smoke-test');
let finishIconPage: (() => void) | undefined;
const server = createServer((request, response) => {
  if (request.url === '/tab.svg') {
    response.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    response.end(
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7" fill="teal"/></svg>',
    );
    return;
  }
  if (request.url === '/first' && !finishIconPage) {
    finishIconPage = () => serve();
    return;
  }
  serve();
  function serve() {
    if (request.url === '/shared-check') {
      const shared = request.headers.cookie?.split('; ').includes('theme=dark');
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(shared ? '<title>Shared theme</title>' : '<title>Missing preference</title>');
      return;
    }
    if (request.url === '/file') {
      response.writeHead(200, { 'Content-Disposition': 'attachment; filename="fixture.txt"' });
      response.end('Browser file');
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Frame-Options': 'DENY',
    });
    response.end(`<!DOCTYPE html><title>Browser fixture</title><link rel="icon" href="/tab.svg"><style>body{font:16px system-ui;padding:1rem;color:#242424}input,button{padding:.5rem;margin:.2rem}h2{font-weight:500}</style>
 ${request.url?.endsWith('/agent') ? '<style>label + button{background:#d81716;color:white;border:0}#name{background:#1125df;color:white;border:0}</style>' : ''}<h2>Project notes</h2>
 <label>Topic <input id="name"></label><button onclick="document.querySelector('output').textContent=document.querySelector('input').value;if(location.pathname.endsWith('/agent'))history.pushState({},'','#saved')">Save</button>
 <p><output></output></p><a href="/second" target="_blank">Open details</a>
 <div id="host"></div><script>document.getElementById('host').attachShadow({mode:'open'}).innerHTML='<button>Shadow</button>'</script>
 <iframe srcdoc="<button>Nested</button>" title="Frame"></iframe>
 <p id="path"></p><script>document.getElementById('path').textContent=location.pathname+location.search</script><input type="password" value="redacted">`);
  }
});
app.once('browser-window-created', (_event, window) => {
  window.webContents.setBackgroundThrottling(false);
  window.webContents.once('did-finish-load', () => {
    void run(window)
      .then(() => {
        console.log('Browser smoke passed');
        app.exit(0);
      })
      .catch((error: unknown) => {
        console.error(error);
        app.exit(1);
      });
  });
});
createRequire(__filename)(join(root, 'out/main/index.cjs'));

async function run(window: BrowserWindow) {
  const js = (code: string) => window.webContents.executeJavaScript(code);
  const wait = async (predicate: () => unknown, label: string) => {
    const end = Date.now() + 6000;
    do {
      if (await predicate()) return;
      await delay(60);
    } while (Date.now() < end);
    console.error(await js('document.body.innerText.slice(-900)'));
    throw new Error('Timed out waiting for ' + label);
  };
  function children(parent: View, x = 0, y = 0) {
    const result: { child: WebContentsView; bounds: Electron.Rectangle }[] = [];
    for (const child of parent.children) {
      const rect = child.getBounds();
      const bounds = { ...rect, x: x + rect.x, y: y + rect.y };
      if (child instanceof WebContentsView && child.webContents !== window.webContents)
        result.push({ child, bounds });
      else result.push(...children(child, bounds.x, bounds.y));
    }
    return result;
  }
  const views = () =>
    children(window.contentView).filter(
      ({ child }) => child.webContents.getURL() !== 'about:blank',
    );
  const nativeFrame = async (width: number, height: number) => {
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width, height },
    });
    return sources.find((item) => item.id === window.getMediaSourceId())?.thumbnail;
  };
  const capture = async (name: string, includeChildren = true) => {
    if (!process.env.NISYRO_SMOKE_CAPTURE) return;
    await delay(250);
    const { width, height } = window.getContentBounds();
    if (includeChildren && process.platform === 'win32') {
      const frame = await nativeFrame(width, height);
      if (frame && !frame.isEmpty()) {
        writeFileSync(join(root, '.tools', name + '.png'), frame.toPNG());
        return;
      }
    }
    const pixels = (await window.webContents.capturePage()).resize({ width, height }).toBitmap();
    for (const { child, bounds } of includeChildren ? views() : []) {
      const content = (await child.webContents.capturePage())
        .resize({ width: bounds.width, height: bounds.height })
        .toBitmap();
      for (let line = 0; line < bounds.height; line++) {
        const offset = 4 * ((line + bounds.y) * width + bounds.x);
        const row = 4 * bounds.width;
        content.copy(pixels, offset, line * row, (line + 1) * row);
      }
    }
    writeFileSync(
      join(root, '.tools', name + '.png'),
      nativeImage
        .createFromBitmap(pixels, { width, height })
        .resize({ width: Math.min(width, 1200) })
        .toPNG(),
    );
  };
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const url = 'http://127.0.0.1:' + address.port + '/first';
  window.show();
  await wait(() => js('!!document.querySelector("[data-new-tab]")'), 'shell');
  await wait(() => js('!!document.querySelector("[data-slot=prompt-input-toolbar]")'), 'chat');
  const scope = await js('document.querySelector("[data-tab^=\\"chat:\\"]").dataset.tab.slice(5)');
  const call = (name: string, input?: unknown) =>
    js('window.nisyro.bridge.invoke("browser:' + name + '",' + JSON.stringify(input) + ')');
  const state = () => call('state', scope);
  const action = (action: object) => call('action', { scope, action });
  const view = () => views()[0]?.child;
  await js('window.open(' + JSON.stringify(url) + ',"_blank","noopener")');
  await wait(
    () => finishIconPage && js('!!document.querySelector("[data-browser-loading]")'),
    'loading icon',
  );
  const iconRect = await js(
    'document.querySelector("[data-browser-loading]").getBoundingClientRect().toJSON()',
  );
  assert.equal(
    await js(
      'document.querySelector("[data-browser-loading]").matches("[role=tab] > :first-child")',
    ),
    true,
  );
  finishIconPage?.();
  await wait(
    async () => view() && view()?.webContents.getTitle() === 'Browser fixture',
    'embedded page',
  );
  const iconSelector = '[role=tab][data-active=true] > img:first-child';
  await wait(
    () => js('document.querySelector(' + JSON.stringify(iconSelector) + ')?.naturalWidth === 16'),
    'site favicon',
  );
  const faviconRect = await js(
    'document.querySelector(' + JSON.stringify(iconSelector) + ').getBoundingClientRect().toJSON()',
  );
  assert.equal(faviconRect.width, iconRect.width);
  assert.equal(faviconRect.height, iconRect.height);
  assert.equal(await js('document.querySelector("[data-browser-loading]") === null'), true);
  const embedded = view();
  assert.ok(embedded);
  const wc = embedded.webContents;
  assert.equal(
    await wc.executeJavaScript('typeof window.nisyro + ":" + typeof require'),
    'undefined:undefined',
  );
  assert.notEqual(wc.session, window.webContents.session);
  const shared = wc.session;
  await wait(() => wc.executeJavaScript('document.readyState==="complete"'), 'page ready');
  await wait(async () => {
    const frame = await wc
      .capturePage(undefined, { stayAwake: true, stayHidden: true })
      .catch(() => null);
    if (!frame || frame.isEmpty()) return false;
    if (process.env.NISYRO_SMOKE_CAPTURE)
      writeFileSync(join(root, '.tools/fixture.png'), frame.toPNG());
    return true;
  }, 'first browser frame');
  if (process.env.NISYRO_SMOKE_CAPTURE && process.platform === 'win32') {
    const { width, height } = window.getContentBounds();
    const bounds = views().find(({ child }) => child === embedded)?.bounds;
    assert.ok(bounds);
    const radius = await js(
      'parseFloat(getComputedStyle(document.querySelector("[data-browser-tab]")).borderBottomRightRadius)',
    );
    assert.equal(
      radius,
      await js(
        'parseFloat(getComputedStyle(document.querySelector("#app-main")).borderBottomRightRadius)',
      ),
    );
    const inset = Math.floor((radius * window.webContents.getZoomFactor()) / 6);
    assert.ok(inset > 0);
    await wc.executeJavaScript(
      'document.documentElement.style.cssText = "background:rgb(240,20,30);scrollbar-width:none"',
    );
    try {
      await wait(async () => {
        const frame = await nativeFrame(width, height);
        if (!frame || frame.isEmpty()) return false;
        const pixels = frame.resize({ width, height }).toBitmap();
        const top = bounds.y + inset;
        const bottom = bounds.y + bounds.height - inset - 1;
        const red = (x: number, y: number) => {
          const pos = (y * width + x) * 4;
          return pixels.readUInt8(pos + 2) > 190 && pixels.readUInt8(pos + 1) < 70;
        };
        return (
          [bounds.x + inset, bounds.x + bounds.width - inset - 1].every(
            (x) => red(x, top) && !red(x, bottom),
          ) && red(bounds.x + Math.floor(bounds.width / 2), bottom)
        );
      }, 'native web content square at the top and clipped at both bottom corners');
    } finally {
      await wc.executeJavaScript('document.documentElement.style.cssText=""');
    }
  }
  const floating = '[data-floating-chat]';
  const editor = '[data-browser-comment-popover]';
  const layer = async (kind: string) => {
    for (const { child } of children(window.contentView)) {
      if (
        child.webContents.getURL() === 'about:blank' &&
        (await child.webContents.executeJavaScript(
          'window.name.startsWith(' + JSON.stringify('nisyro-' + kind + '-') + ')',
        ))
      )
        return child;
    }
    return null;
  };
  const inLayer = async (kind: string, code: string) =>
    (await layer(kind))?.webContents.executeJavaScript(code);
  const click = (selector: string) => {
    const code = 'document.querySelector(' + JSON.stringify(selector) + ').click()';
    return selector.startsWith(floating)
      ? inLayer('chat', code)
      : selector.startsWith(editor)
        ? inLayer('comment', code)
        : js(code);
  };
  const clearToolbar = () =>
    js(`(() => {
    const style=getComputedStyle(document.querySelector('[data-browser-toolbar]'));
    return style.backgroundColor==='rgba(0, 0, 0, 0)' && style.backdropFilter==='none';
  })()`);
  const glassToolbar = () =>
    js(`(() => {
    const toolbar=getComputedStyle(document.querySelector('[data-browser-toolbar=page]'));
    const sidebar=getComputedStyle(document.querySelector('.app-sidebar'));
    return toolbar.backgroundColor===sidebar.backgroundColor &&
      toolbar.backdropFilter.includes('blur('+toolbar.getPropertyValue('--glass-blur').trim()+')');
  })()`);
  await wait(glassToolbar, 'glass toolbar next to web content');
  const deviceBar = '[data-browser-device-bar]';
  await js(
    `document.querySelector('button[aria-label="更多浏览器操作"]').dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'ArrowDown'}))`,
  );
  await wait(
    () =>
      js(
        `[...document.querySelectorAll('[role=menuitem]')].some(item=>item.textContent.includes('更多尺寸'))`,
      ),
    'device menu',
  );
  await js(
    `[...document.querySelectorAll('[role=menuitem]')].find(item=>item.textContent.includes('更多尺寸')).dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'ArrowRight'}))`,
  );
  await wait(
    () =>
      js(
        `[...document.querySelectorAll('[role=menuitem]')].some(item=>item.textContent.includes('小屏手机'))`,
      ),
    'device presets',
  );
  await js(
    `[...document.querySelectorAll('[role=menuitem]')].find(item=>item.textContent.includes('小屏手机')).click()`,
  );
  const previewFits = async (width: number, height: number) => {
    const frame = await js(`(() => {
      const stage=document.querySelector('[data-device-stage]');
      const a=stage.getBoundingClientRect();const r=document.querySelector('[data-browser-tab]').getBoundingClientRect();
      const pad=parseFloat(getComputedStyle(stage).paddingLeft);
      return {width:r.width,height:r.height,centered:Math.abs(r.left+r.right-a.left-a.right)<1 && Math.abs(r.top+r.bottom-a.top-a.bottom)<1,full:Math.abs(Math.min(a.width-r.width,a.height-r.height)-2*pad)<1};
    })()`);
    const viewport = await wc.executeJavaScript('[innerWidth,innerHeight]');
    return (
      views().some(({ child }) => child === embedded) &&
      frame.centered &&
      frame.full &&
      Math.abs(frame.width / frame.height - width / height) < 0.01 &&
      viewport[0] === width &&
      viewport[1] === height &&
      embedded.getBounds().y === 0 &&
      Math.abs(embedded.getBounds().width - frame.width * window.webContents.getZoomFactor()) <= 1
    );
  };
  await wait(() => previewFits(375, 667), 'portrait preview with rounded top corners');
  const balanced = () =>
    js(`(() => {
    const bar=document.querySelector('[data-browser-device-bar]');
    const [label,size,rotate,reset]=bar.children;
    const icon=rotate.querySelector('svg').getBoundingClientRect();
    const text=document.createRange();text.selectNodeContents(reset);
    const left=icon.left-size.getBoundingClientRect().right;
    const right=text.getBoundingClientRect().left-icon.right;
    return getComputedStyle(bar).borderBottomWidth==="0px" && left>0 && Math.abs(left-right)<1 && new Set([label,size,reset].map(node=>getComputedStyle(node).fontSize)).size===1;
  })()`);
  await wait(balanced, 'balanced device controls');
  await wait(
    () =>
      js(`(() => {
    const surface=document.querySelector('[data-device-stage]').parentElement;
    const preview=getComputedStyle(surface);
    return preview.backgroundColor==='rgba(0, 0, 0, 0)' &&
      preview.backdropFilter===preview.getPropertyValue('--wallpaper-chat-filter').trim();
  })()`),
    'light chat blur on preview',
  );
  await wait(clearToolbar, 'transparent toolbar above device controls');
  const stageBottom = () =>
    js('document.querySelector("[data-device-stage]").getBoundingClientRect().bottom');
  const paneBottom = () =>
    js(
      'document.querySelector("[data-device-stage]").closest("[role=tabpanel]").getBoundingClientRect().bottom',
    );
  const compactFits = async () => {
    const chat = await layer('chat');
    const top = await inLayer(
      'chat',
      'document.querySelector("[data-floating-mode=compact]")?.getBoundingClientRect().top',
    );
    return (
      chat &&
      Math.abs(
        chat.getBounds().y / window.webContents.getZoomFactor() + top - (await stageBottom()),
      ) <= 1 &&
      (await previewFits(375, 667))
    );
  };
  await wait(compactFits, 'device preview above compact chat');
  const compactBottom = await stageBottom();
  const expandButton = floating + ' header button[aria-expanded]';
  await click(expandButton);
  await wait(
    async () =>
      (await inLayer('chat', '!!document.querySelector("[data-floating-mode=expanded]")')) &&
      Math.abs((await stageBottom()) - compactBottom) <= 1 &&
      (await previewFits(375, 667)),
    'expanded history keeps compact inset',
  );
  await capture('browser-device-expanded');
  await click(expandButton);
  await wait(compactFits, 'restore compact inset');
  await inLayer(
    'chat',
    `document.querySelector('[data-floating-options]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))`,
  );
  await wait(
    () => inLayer('chat', '!!document.querySelector("[role=menuitem]")'),
    'minimize preview chat menu',
  );
  await inLayer('chat', 'document.querySelector("[role=menuitem]").click()');
  await wait(
    async () =>
      Math.abs((await stageBottom()) - (await paneBottom())) <= 1 && (await previewFits(375, 667)),
    'minimized chat frees device preview',
  );
  await capture('browser-device-minimized');
  await inLayer('chat', 'document.querySelector("[data-floating-chat-toggle]").click()');
  await wait(compactFits, 'restored chat reserves compact inset');
  await capture('browser-device-portrait');
  const handle = await js(
    `(() => {const r=document.querySelector('[data-device-resize=right]').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`,
  );
  window.webContents.focus();
  window.webContents.sendInputEvent({
    type: 'mouseDown',
    ...handle,
    button: 'left',
    clickCount: 1,
  });
  window.webContents.sendInputEvent({
    type: 'mouseMove',
    x: handle.x + 32,
    y: handle.y,
    modifiers: ['leftbuttondown'],
  });
  await wait(
    () => wc.executeJavaScript('innerWidth>375 && innerHeight===667'),
    'drag right edge of device preview',
  );
  window.webContents.sendInputEvent({
    type: 'mouseUp',
    x: handle.x + 32,
    y: handle.y,
    button: 'left',
    clickCount: 1,
  });
  await js(
    `document.querySelector('[data-device-resize=right]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`,
  );
  await wait(() => previewFits(375, 667), 'reset device preview');
  await js('document.querySelector("' + deviceBar + ' button").click()');
  await wait(() => previewFits(667, 375), 'landscape preview retaining rounded corners');
  await wait(balanced, 'balanced rotated controls');
  await capture('browser-device-landscape');
  await js('document.querySelector("' + deviceBar + ' button:last-child").click()');
  await wait(
    () => embedded.getBounds().y > 0 && views().some(({ child }) => child === embedded),
    'adaptive preview restores square top',
  );
  const livePage = async () => {
    const rect = await js(
      'document.querySelector("[data-browser-tab]").getBoundingClientRect().toJSON()',
    );
    const bounds = views().find(({ child }) => child === embedded)?.bounds;
    const zoom = window.webContents.getZoomFactor();
    return (
      bounds &&
      bounds.height > 0 &&
      Math.abs(rect.height * zoom - bounds.height) <= 1 &&
      Math.abs(rect.width * zoom - bounds.width) <= 1
    );
  };
  await wait(
    () => inLayer('chat', '!!document.querySelector("[data-floating-mode=compact]")'),
    'compact browser chat',
  );
  await wait(glassToolbar, 'restore glass above adaptive web content');
  await wait(livePage, 'compact live viewport');
  const compactHeight = embedded.getBounds().height;
  const chatLayer = await layer('chat');
  assert.ok(chatLayer);
  const backdrop = window.contentView.children[window.contentView.children.indexOf(chatLayer) - 1];
  assert.ok(backdrop && !(backdrop instanceof WebContentsView));
  await wait(async () => {
    const box = backdrop.getBounds();
    const panel = await inLayer(
      'chat',
      'document.querySelector("[data-floating-chat]").getBoundingClientRect().toJSON()',
    );
    const zoom = window.webContents.getZoomFactor();
    const frame = chatLayer.getBounds();
    return (
      backdrop.getVisible() &&
      Math.abs(box.width - panel.width * zoom) <= 1 &&
      Math.abs(box.height - panel.height * zoom) <= 1 &&
      Math.abs(box.x - frame.x - panel.x * zoom) <= 1 &&
      Math.abs(box.y - frame.y - panel.y * zoom) <= 1
    );
  }, 'blur confined to floating chat panel');
  if (process.env.NISYRO_SMOKE_CAPTURE) {
    await wc.executeJavaScript(
      `document.body.style.background='repeating-linear-gradient(90deg, #202020 0 8px, white 8px 16px)'`,
    );
    await capture('browser-chat-blur');
    await wc.executeJavaScript('document.body.style.background=""');
  }
  chatLayer.webContents.focus();
  await inLayer(
    'chat',
    `document.querySelector('[data-floating-options]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))`,
  );
  await wait(
    () =>
      inLayer(
        'chat',
        `(() => {
    const trigger=document.querySelector('[data-floating-options]').getBoundingClientRect();
    const menu=document.querySelector('[role=menu]')?.getBoundingClientRect();
    return menu && menu.top>=0 && menu.bottom<=trigger.top+1 && trigger.top-menu.bottom<12 && Math.abs(menu.right-trigger.right)<12 && menu.bottom<=innerHeight;
  })()`,
      ),
    'minimize menu next to floating options',
  );
  await capture('browser-floating-options');
  await inLayer('chat', `document.querySelector('[role=menuitem]').click()`);
  await wait(async () => {
    const bubble = chatLayer.getBounds();
    const page = embedded.getBounds();
    return (
      bubble.width < 100 &&
      bubble.x + bubble.width > page.x + page.width - 40 &&
      bubble.y + bubble.height > page.y + page.height - 40 &&
      (await inLayer('chat', '!!document.querySelector("[data-floating-chat-toggle]")'))
    );
  }, 'minimized bubble at lower right');
  await capture('browser-floating-minimized');
  await inLayer('chat', `document.querySelector('[data-floating-chat-toggle]').click()`);
  await wait(
    async () => chatLayer.getBounds().width > 100 && (await livePage()),
    'restore floating chat',
  );
  await click(floating + ' header button[aria-expanded]');
  await wait(
    async () =>
      embedded.getBounds().height === compactHeight &&
      (await livePage()) &&
      (await inLayer('chat', '!!document.querySelector("[data-floating-mode=expanded]")')),
    'expanded live viewport',
  );
  await wc.executeJavaScript(
    `const bottom=document.createElement('button');bottom.textContent='bottom';bottom.style.cssText='position:fixed;bottom:0;left:0;height:32px;margin:0';bottom.onclick=()=>bottom.dataset.clicked='yes';document.body.append(bottom);document.body.style.minHeight="160vh";true`,
  );
  const clickPage = async (selector: string) => {
    const { x, y } = await wc.executeJavaScript(
      '(() => {const r=document.querySelector(' +
        JSON.stringify(selector) +
        ').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()',
    );
    wc.focus();
    for (const type of ['mouseDown', 'mouseUp'] as const)
      wc.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
  };
  await clickPage('body > button:last-child');
  await wait(
    () => wc.executeJavaScript('bottom.dataset.clicked === "yes"'),
    'clickable page bottom',
  );
  await wc.executeJavaScript('bottom.remove()');
  await wait(
    () => wc.executeJavaScript('document.documentElement.scrollHeight > innerHeight'),
    'scrollable fixture',
  );
  await wait(async () => {
    if (await wc.executeJavaScript('scrollY > 0')) return true;
    wc.focus();
    wc.sendInputEvent({ type: 'mouseMove', x: 40, y: 40 });
    wc.sendInputEvent({
      type: 'mouseWheel',
      x: 40,
      y: 40,
      deltaY: -160,
      deltaX: 0,
      canScroll: true,
    });
    return false;
  }, 'scrolling with expanded chat');
  await wc.executeJavaScript('scrollTo(0,0);document.body.style.minHeight=""');
  await wait(() => wc.executeJavaScript('scrollY === 0'), 'restore scroll');
  await click(floating + ' header button[aria-expanded]');
  await wait(
    async () => embedded.getBounds().height === compactHeight && (await livePage()),
    'restored live viewport',
  );
  await click('[data-browser-comment-toggle]');
  await wait(
    () => wc.executeJavaScript('!!document.getElementById("__nisyro-comment-overlay")'),
    'comment overlay',
  );
  await wc.executeJavaScript(`(() => {
    const heading=document.querySelector('h2');
    for(const name of ['Intro__header','Intro__content','Primer_Brand__Grid-module__Grid__column','Primer_Brand__Grid-module__Grid']){
      const wrapper=document.createElement('div');wrapper.className=name;
      heading.replaceWith(wrapper);wrapper.append(heading);
    }
  })()`);
  await clickPage('h2');
  await wait(
    () => inLayer('comment', '!!document.querySelector("[data-browser-comment-popover]")'),
    'comment editor',
  );
  const alignedFooter = () =>
    inLayer(
      'comment',
      `(() => {
    const panel=document.querySelector('[data-browser-comment-popover]');
    if(!panel)return false;
    const footer=panel.lastElementChild;
    const box=panel.getBoundingClientRect();
    const left=footer.firstElementChild.getBoundingClientRect().left-box.left;
    const right=box.right-footer.lastElementChild.getBoundingClientRect().right;
    const noGutter=element=>element.scrollHeight>element.clientHeight||element.offsetWidth===element.clientWidth;
    return Math.abs(left-right)<1 && footer.offsetWidth===panel.clientWidth && panel.offsetWidth-panel.clientWidth===2 && noGutter(panel.querySelector('textarea')) && noGutter(panel.children[1]);
  })()`,
    );
  await wait(alignedFooter, 'compact footer alignment without scrollbar');
  await click(editor + ' button[aria-pressed]');
  await wait(alignedFooter, 'expanded footer alignment independent of scrollbar');
  assert.equal(embedded.getBounds().height, compactHeight);
  await wait(livePage, 'live comment preview');
  const panelFits = async () => {
    const panel = (await layer('comment'))?.getBounds();
    const page = views().find(({ child }) => child === embedded)?.bounds;
    if (!panel || !page || panel.height < 100) return false;
    const target = await wc.executeJavaScript(
      'document.querySelector("h2").getBoundingClientRect().toJSON()',
    );
    const inset = 10 * window.webContents.getZoomFactor();
    const noRoom =
      Math.max(target.top, page.height - target.bottom) < panel.height + 2 * inset &&
      Math.max(target.left, page.width - target.right) < panel.width + 2 * inset;
    const atEdge =
      Math.abs(panel.y - page.y - inset) <= 1 ||
      Math.abs(page.y + page.height - panel.y - panel.height - inset) <= 1;
    return (
      panel.x >= page.x &&
      panel.x + panel.width <= page.x + page.width + 1 &&
      (panel.y >= page.y + target.bottom ||
        panel.x >= page.x + target.right ||
        panel.x + panel.width <= page.x + target.left ||
        panel.y + panel.height <= page.y + target.top ||
        (noRoom && atEdge)) &&
      panel.y + panel.height <= page.y + page.height + 1 &&
      (await inLayer(
        'comment',
        `(() => {
      const panel=document.querySelector('[data-browser-comment-popover]');
      return panel.scrollWidth===panel.clientWidth && panel.children[1].scrollWidth===panel.children[1].clientWidth && panel.lastElementChild.getBoundingClientRect().bottom<=innerHeight+1;
    })()`,
      ))
    );
  };
  await wait(panelFits, 'anchored comment panel');
  await wait(
    () =>
      inLayer(
        'comment',
        `(() => { const field=document.querySelector('textarea');const style=getComputedStyle(field);const root=getComputedStyle(document.documentElement);const ctx=document.createElement('canvas').getContext('2d');ctx.font=style.font;return parseFloat(style.fontSize)===parseFloat(root.fontSize)*0.875 && parseFloat(getComputedStyle(document.querySelector('[role=combobox]')).fontSize)===parseFloat(root.fontSize)*0.8125 && ctx.measureText(field.placeholder).width<=field.clientWidth && !document.querySelector('select')&&field.scrollHeight<=field.clientHeight&&field.scrollWidth<=field.clientWidth; })()`,
      ),
    'single-line placeholder',
  );
  await capture('browser-comment-editor');
  const commentLayer = await layer('comment');
  assert.ok(commentLayer);
  commentLayer.webContents.focus();
  const original = commentLayer.getBounds();
  const grip = await inLayer(
    'comment',
    `(() => {const r=document.querySelector('[data-comment-drag]').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`,
  );
  const globalX = window.getContentBounds().x + original.x + grip.x;
  const globalY = window.getContentBounds().y + original.y + grip.y;
  commentLayer.webContents.sendInputEvent({
    type: 'mouseDown',
    globalX,
    globalY,
    ...grip,
    button: 'left',
    clickCount: 1,
  });
  commentLayer.webContents.sendInputEvent({
    type: 'mouseMove',
    x: grip.x + 42,
    globalX: globalX + 42,
    globalY,
    y: grip.y,
    modifiers: ['leftbuttondown'],
  });
  await wait(() => Math.abs(commentLayer.getBounds().x - original.x) > 15, 'move comment panel');
  commentLayer.webContents.sendInputEvent({
    type: 'mouseUp',
    globalX: globalX + 42,
    globalY,
    ...grip,
    button: 'left',
    clickCount: 1,
  });
  await inLayer(
    'comment',
    `document.querySelector('[data-comment-drag]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`,
  );
  await wait(() => commentLayer.getBounds().x === original.x, 'reset comment panel');
  await click(editor + ' [role=combobox]');
  await capture('browser-dom-menu');
  await wait(
    () =>
      inLayer(
        'comment',
        `(() => {
    const menu=document.querySelector('[role=listbox]');
    if(!menu)return false;
    const r=menu.getBoundingClientRect();
    const rows=menu.querySelectorAll('[role=option]');
    return rows.length>=5 && r.left>=0 && r.right<=innerWidth+1 && r.width>document.querySelector('[role=combobox]').offsetWidth && rows[0].querySelector('span').offsetLeft<rows[rows.length-1].querySelector('span').offsetLeft && rows[rows.length-1].ariaSelected==='true' && !!rows[rows.length-1].querySelector('svg');
  })()`,
      ),
    'DOM hierarchy',
  );
  await inLayer(
    'comment',
    `document.querySelector('[role=combobox]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`,
  );
  await wait(panelFits, 'dismiss DOM menu without losing editor');
  await inLayer(
    'comment',
    `(() => {
    const input=document.querySelector('[data-browser-comment-popover] input[inputmode=decimal]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'32');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`,
  );
  await wait(
    () =>
      wc.executeJavaScript('getComputedStyle(document.querySelector("h2")).fontSize === "32px"'),
    'live style edit',
  );
  await capture('browser-comment-preview');
  const changeBox = async (values: Record<string, string>) =>
    inLayer(
      'comment',
      `(() => {
    const groups=document.querySelectorAll('[data-browser-comment-popover] section');
    const fields=[groups[1].querySelector('input[type=color]'),...Array.from(groups[1].querySelectorAll('input[inputmode=decimal]')).slice(-1),...groups[2].querySelectorAll('input')];
    const names=['color','border','width','height','padding','paddingTop','paddingRight','paddingBottom','paddingLeft','margin','marginTop','marginRight','marginBottom','marginLeft'];
    for(const [key,value] of Object.entries(${JSON.stringify(values)})) {
      const input=fields[names.indexOf(key)];
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));
    }
    groups[2].scrollIntoView({block:'end'});
  })()`,
    );
  await changeBox({ border: '3', width: '256.2', height: '41', padding: '16', margin: '4' });
  await wait(
    () => wc.executeJavaScript('document.querySelector("h2").style.paddingLeft==="16px"'),
    'uniform padding',
  );
  await changeBox({ paddingRight: '12', paddingBottom: '0', marginLeft: '-5' });
  await wait(
    () =>
      wc.executeJavaScript(
        `(() => {const s=document.querySelector('h2').style;return s.width==='256.2px'&&s.height==='41px'&&s.borderTopWidth==='3px'&&s.paddingTop==='16px'&&s.paddingRight==='12px'&&s.paddingBottom==='0px'&&s.marginLeft==='-5px'&&s.marginRight==='4px'})()`,
      ),
    'mixed box attributes',
  );
  await click(editor + ' [role=switch]');
  await wait(
    () =>
      wc.executeJavaScript('getComputedStyle(document.querySelector("h2")).visibility==="hidden"'),
    'visibility switch',
  );
  await click(editor + ' [role=switch]');
  await wait(
    () =>
      wc.executeJavaScript('getComputedStyle(document.querySelector("h2")).visibility==="visible"'),
    'restore visibility',
  );
  await wait(alignedFooter, 'spacing footer alignment');
  await capture('browser-comment-spacing');
  await js(
    `document.querySelector('[data-browser-tab]').closest('[role=tabpanel]').style.maxWidth='410px'`,
  );
  await wait(
    async () => embedded.getBounds().width <= 410 && (await livePage()) && (await panelFits()),
    'narrow comment layout',
  );
  await capture('browser-comment-narrow');
  await js(
    `document.querySelector('[data-browser-tab]').closest('[role=tabpanel]').style.removeProperty('max-width')`,
  );
  await wait(livePage, 'wide comment layout');
  await inLayer(
    'comment',
    `document.querySelector('[data-browser-comment-popover] textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`,
  );
  await wait(
    () => wc.executeJavaScript('document.querySelector("h2").style.length === 0'),
    'discard style',
  );
  await clickPage('h2');
  await wait(
    () => inLayer('comment', '!!document.querySelector("[data-browser-comment-popover]")'),
    'reopen comment',
  );
  await click(editor + ' button[aria-pressed]');
  await wait(panelFits, 'comment before submit');
  await inLayer(
    'comment',
    `(() => {
    const input=document.querySelector('[data-browser-comment-popover] input[inputmode=decimal]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'28');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`,
  );
  await wait(
    () =>
      inLayer(
        'comment',
        `!!document.querySelector('[data-browser-comment-popover] > :last-child button:last-child:enabled')`,
      ),
    'style submission ready',
  );
  await click(editor + ' > :last-child button:last-child');
  await wait(
    () => inLayer('chat', `!!document.querySelector('[data-slot=hover-card-trigger] img')`),
    'comment screenshot',
  );
  await inLayer(
    'chat',
    `document.querySelector('[data-slot=hover-card-trigger] img').dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}))`,
  );
  await wait(
    () =>
      inLayer(
        'chat',
        `(() => {
    const preview=document.querySelector('[data-comment-preview]');
    if(!preview)return false;
    const img=preview.querySelector('img');
    return img?.naturalHeight>60 && preview.textContent.includes('font-size') && preview.textContent.includes('28px') && !/DOM:|https?:|Project notes|Primer_Brand|__nisyro/.test(preview.textContent) && preview.getBoundingClientRect().top>=0;
  })()`,
      ),
    'clean hover with image and CSS changes',
  );
  await capture('browser-comment-hover');
  await inLayer(
    'chat',
    `document.querySelector('[data-slot=hover-card-trigger] img').dispatchEvent(new PointerEvent('pointerout',{bubbles:true,pointerType:'mouse'}))`,
  );
  await click('[data-browser-comment-toggle]');
  await wait(livePage, 'restored after comment');
  const decision = wc.executeJavaScript(`confirm('Cancel this edit?')`);
  await wait(
    () =>
      js('document.querySelector("[data-page-dialog]")?.textContent.includes("Cancel this edit?")'),
    'native dialog',
  );
  await capture('browser-confirm', false);
  await js('document.querySelector("[data-page-dismiss]").click()');
  assert.equal(await decision, false);
  const alert = wc.executeJavaScript(`alert('Saved');true`);
  await wait(() => js('!!document.querySelector("[data-page-accept]")'), 'native alert');
  await js('document.querySelector("[data-page-accept]").click()');
  assert.equal(await alert, true);
  const saveDialog = dialog.showSaveDialog;
  const exportPath = join(profile, 'browser-export.pdf');
  let exportCalls = 0;
  let cancelled = true;
  try {
    Object.assign(dialog, {
      showSaveDialog: async () => {
        exportCalls++;
        return { canceled: cancelled, filePath: exportPath };
      },
    });
    await action({ type: 'exportPdf', id: (await state()).active });
    assert.equal(exportCalls, 1);
    assert.equal(existsSync(exportPath), false);
    cancelled = false;
    await js(
      `document.querySelector('button[aria-label="更多浏览器操作"]').dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'ArrowDown'}))`,
    );
    await wait(
      () => js('!!document.querySelector("[data-browser-export-pdf]")'),
      'PDF export menu',
    );
    assert.ok(
      await js(
        `(() => {const item=document.querySelector('[data-browser-restore]');return item && getComputedStyle(item).whiteSpace==='nowrap' && item.scrollWidth<=item.clientWidth && !item.textContent.includes('Shift');})()`,
      ),
    );
    await capture('browser-pdf-menu', false);
    await js('document.querySelector("[data-browser-export-pdf]").click()');
    await wait(() => existsSync(exportPath), 'PDF export');
    assert.equal(exportCalls, 2);
    const exported = readFileSync(exportPath);
    assert.equal(exported.subarray(0, 5).toString(), '%PDF-');
    assert.ok(exported.subarray(-200).toString().includes('%%EOF'));
  } finally {
    dialog.showSaveDialog = saveDialog;
  }
  const tab = { contents: wc, revision: 1 };
  const inspected = z
    .object({ elements: z.array(z.object({ name: z.string(), ref: z.string() })) })
    .parse(await page(tab, { action: 'inspect', offset: 0, limit: 30 }));
  const get = (name: string) => {
    const item = inspected.elements.find((item) => item.name === name);
    assert.ok(item, JSON.stringify(inspected));
    return item.ref;
  };
  const crop = await screenshot(tab, { ref: get('Save'), padding: 3 });
  assert.equal(crop.clip?.ref, get('Save'));
  assert.ok(
    crop.clip &&
      crop.clip.width < crop.clip.viewport.width &&
      crop.pixels.width > 10 &&
      crop.pixels.height > 10,
  );
  assert.ok(crop.images[0]?.dataUrl.startsWith('data:image/jpeg;base64,'));
  assert.ok(get('Nested'));
  assert.ok(get('Shadow'));
  await interact(tab, { action: 'fill', ref: get('Topic'), text: 'Embedded preview' }, () => {});
  await interact(tab, { action: 'click', ref: get('Save') }, () => {});
  await capture('first');
  await wc.executeJavaScript("document.querySelector('#host').remove()");
  await assert.rejects(page(tab, { action: 'locate', ref: get('Shadow') }));
  await wait(
    () => wc.executeJavaScript('document.querySelector("output").innerText==="Embedded preview"'),
    'model input and click',
  );
  assert.ok((await screenshot(tab)).images[0]?.dataUrl.startsWith('data:image/jpeg;base64,'));
  await assert.rejects(
    interact(tab, { action: 'fill', selector: 'input[type=password]', text: 'invalid' }, () => {}),
  );
  wc.focus();
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'L', modifiers: ['control'] });
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'L', modifiers: ['control'] });
  await wait(
    () => js('document.activeElement?.value === ' + JSON.stringify(url)),
    'focus browser address',
  );
  const id = (await state()).active;
  assert.equal((await call('state', 'another-session')).tabs.length, 0);
  await action({ type: 'navigate', id, address: url + '/next' });
  await wait(
    async () => (await state()).tabs[0].back && wc.getURL() === url + '/next',
    'navigation',
  );
  await action({ type: 'back', id });
  await wait(async () => (await state()).tabs[0].forward && wc.getURL() === url, 'back');
  await action({ type: 'forward', id });
  await wait(
    async () => wc.getURL() === url + '/next' && !(await state()).tabs[0].loading,
    'forward',
  );
  await action({ type: 'back', id });
  await wait(async () => wc.getURL() === url && !(await state()).tabs[0].loading, 'history');
  const defaults = await call('preferences');
  await call('update', { ...defaults, downloads: false });
  let blocked = false;
  wc.session.once('will-download', (event) => {
    blocked = event.defaultPrevented;
    event.preventDefault();
  });
  wc.downloadURL(new URL('/file', url).href);
  await wait(() => blocked, 'disabled downloads');
  await call('update', defaults);
  await action({ type: 'bookmark', id });
  assert.equal((await state()).bookmarks.length, 1);
  await js(
    `document.querySelector('button[aria-label="更多浏览器操作"]').dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'ArrowDown'}))`,
  );
  await wait(() => js('!!document.querySelector("[data-browser-library-toggle]")'), 'library menu');
  await js('document.querySelector("[data-browser-library-toggle]").click()');
  await wait(
    () =>
      !view() &&
      js(
        '!!document.querySelector("[data-browser-bookmarks] li") && !!document.querySelector("[data-browser-recent] li")',
      ),
    'bookmarks and recent pages',
  );
  await wait(clearToolbar, 'transparent toolbar above history');
  await capture('browser-library');
  assert.equal(
    await js(
      'document.querySelectorAll("[data-browser-library] input:not([type=checkbox]), [data-browser-recent] [data-slot=icon-button]").length',
    ),
    0,
  );
  assert.equal(await js('document.querySelectorAll("[data-browser-toolbar] input").length'), 1);
  assert.equal(await js('!!document.querySelector("[data-browser-recent] h3 time")'), true);
  await js('document.querySelector("[data-browser-return]").click()');
  await wait(() => view() === embedded, 'return to existing page');
  await action({ type: 'find', id, text: 'notes', next: false, forward: true });
  await wait(async () => Boolean((await state()).tabs[0].matches), 'find in page');
  await action({ type: 'find', id, text: '', next: false, forward: true });
  for (const width of [600, 900, 1100, 1560]) {
    window.setSize(width, 760);
    await wait(async () => {
      const expected = await js(
        'document.querySelector("[data-browser-tab]")?.getBoundingClientRect().width',
      );
      return (
        expected > 200 &&
        Math.abs(embedded.getBounds().width - expected * window.webContents.getZoomFactor()) < 2
      );
    }, 'tab resize ' + width);
    await capture('browser-' + width);
  }
  await js('document.querySelector("button[aria-label=向右分屏]").click()');
  await wait(
    async () => (await state()).tabs.length === 2 && views().length >= 2,
    'split browser tabs',
  );
  const splitId = (await state()).active;
  assert.notEqual(splitId, id);
  await js(
    'document.querySelector("[data-tab=\\"browser:' +
      splitId +
      '\\"]").dispatchEvent(new MouseEvent("auxclick",{bubbles:true,button:1}))',
  );
  await wait(async () => (await state()).tabs.length === 1 && view() === embedded, 'close split');
  await wc.executeJavaScript('document.querySelector("a").click()');
  await wait(async () => (await state()).tabs.length === 2, 'new tab');
  await action({ type: 'select', id });
  await js('document.querySelector("[data-tab^=\\"chat:\\"]").click()');
  await wait(() => !view(), 'hide');
  await js('document.querySelector("[data-tab=\\"browser:' + id + '\\"]").click()');
  await wait(() => view() === embedded, 'resume same page');
  const documentId = join(profile, 'example.html');
  const text =
    '<title>Local</title><link rel="stylesheet" href="style.css"><p>Local</p><script src="local.js"></script>';
  writeFileSync(documentId, text);
  writeFileSync(join(profile, 'style.css'), 'p{color:rgb(12, 34, 56)}');
  writeFileSync(join(profile, 'local.js'), 'document.querySelector("p").innerText="Interactive"');
  const source = { documentId, text, title: 'example.html' };
  await action({ type: 'preview', source });
  await wait(() => view()?.webContents.getTitle() === 'Local', 'local preview');
  const local = view()!.webContents;
  await wait(
    () => local.executeJavaScript('document.querySelector("p").innerText==="Interactive"'),
    'relative script',
  );
  assert.equal(
    await local.executeJavaScript('getComputedStyle(document.querySelector("p")).color'),
    'rgb(12, 34, 56)',
  );
  assert.equal(
    await local.executeJavaScript('fetch(' + JSON.stringify(url) + ').then(()=>true,()=>false)'),
    false,
  );
  const localPdf = join(profile, 'local-export.pdf');
  try {
    Object.assign(dialog, {
      showSaveDialog: async () => ({ canceled: false, filePath: localPdf }),
    });
    await action({ type: 'exportPdf', id: (await state()).active });
    assert.equal(readFileSync(localPdf).subarray(0, 5).toString(), '%PDF-');
  } finally {
    dialog.showSaveDialog = saveDialog;
  }
  const count = (await state()).tabs.length;
  await local.executeJavaScript('window.open(' + JSON.stringify(url) + ')');
  await local.executeJavaScript('document.title = "Local"');
  assert.equal((await state()).tabs.length, count);
  await action({ type: 'duplicate', id: (await state()).active });
  await wait(
    () => view()?.webContents !== local && view()?.webContents.getTitle() === 'Local',
    'copy local preview',
  );
  assert.equal((await state()).tabs.length, count + 1);
  const copy = view()!.webContents;
  assert.notEqual(copy.session, local.session);
  const point = await copy.executeJavaScript(`(() => {
    const a = document.createElement("a");
    a.href = ${JSON.stringify(url)};
    a.textContent = "Visit fixture";
    document.body.append(a);
    const rect = a.getBoundingClientRect();
    return { x:Math.round(rect.x + 5), y:Math.round(rect.y + 5) };
  })()`);
  copy.focus();
  copy.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point });
  copy.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point });
  await wait(() => view()?.webContents.getURL() === url, 'local HTML link to new browser tab');
  await action({ type: 'close', id: (await state()).active });
  await wait(() => view()?.webContents === copy, 'return to local preview');
  const prefs = await call('preferences');
  await call('update', { ...prefs, scripts: false });
  await action({ type: 'preview', source });
  await wait(
    () => view()?.webContents !== copy && view()?.webContents.getTitle() === 'Local',
    'script-free preview',
  );
  assert.equal(
    await view()!.webContents.executeJavaScript('document.querySelector("p").innerText'),
    'Local',
  );
  assert.ok(shared.isPersistent());
  assert.ok((await call('state', 'another-session')).recent.length);
  await shared.cookies.set({ url, name: 'theme', value: 'dark', path: '/' });
  await call('action', {
    scope: 'another-session',
    action: { type: 'open', address: new URL('/shared-check', url).href },
  });
  await wait(
    async () =>
      (await call('state', 'another-session')).tabs.some(
        (item: { title: string; loading: boolean }) =>
          item.title === 'Shared theme' && !item.loading,
      ),
    'second task page',
  );
  assert.equal((await call('state', 'another-session')).tabs.length, 1);
  await call('action', { scope: 'another-session', action: { type: 'closeAll' } });
  assert.ok((await state()).tabs.length > 0);
  assert.equal((await shared.cookies.get({ url, name: 'theme' })).length, 1);
  await call('clear');
  await wait(() => !view(), 'close task tabs');
  assert.equal((await shared.cookies.get({ url, name: 'theme' })).length, 1);
  assert.ok((await state()).recent.length);
  await call('clearData', { history: 'day', cache: false, cookies: false });
  assert.equal((await state()).recent.length, 0);
  assert.equal((await shared.cookies.get({ url, name: 'theme' })).length, 1);
  await call('clearData', { history: null, cache: true, cookies: false });
  assert.equal((await shared.cookies.get({ url, name: 'theme' })).length, 1);
  await call('clearData', { history: null, cache: false, cookies: true });
  assert.equal((await shared.cookies.get({ url, name: 'theme' })).length, 0);
  assert.equal((await state()).tabs.length, 0);
  assert.equal((await state()).bookmarks.length, 1);
  for (const suffix of [
    '',
    '/news',
    '/read',
    '/projects',
    '/details',
    '?query=' + 'long'.repeat(40),
  ]) {
    const address = url + suffix;
    await action({ type: 'open', address });
    await wait(async () => (await state()).recent[0]?.url === address, 'record history entry');
  }
  await action({ type: 'closeAll' });
  await action({ type: 'open' });
  await wait(
    () => js('document.querySelectorAll("[data-browser-recent] li").length === 6'),
    'recent visits on new tab',
  );
  const expectedPages = await js(
    'Array.from(document.querySelectorAll("[data-browser-recent] [data-visit]"), b => b.title).slice(0,2)',
  );
  for (const index of [0, 1])
    await js(
      'document.querySelectorAll("[data-browser-recent] input[type=checkbox]")[' +
        index +
        '].click()',
    );
  await wait(
    () =>
      js(
        'document.querySelector("[data-browser-recent] [data-history-selection]")?.textContent.includes("已选择 2 项")',
      ),
    'select recent pages',
  );
  await capture('browser-recent-selected');
  await js(
    'document.querySelector("[data-browser-recent] [data-history-selection] button:last-child").click()',
  );
  await wait(async () => {
    const snapshot = await state();
    return (
      snapshot.tabs.length === 3 &&
      snapshot.tabs[1].url === expectedPages[0] &&
      snapshot.tabs[2].url === expectedPages[1] &&
      snapshot.active === snapshot.tabs[1].id &&
      snapshot.tabs.every((tab: { loading: boolean }) => !tab.loading)
    );
  }, 'open selected pages in separate tabs');
  assert.equal((await state()).recent.length, 6);
  await action({ type: 'closeAll' });
  await js('document.querySelector("button[aria-label=设置]").click()');
  await wait(
    () => js('[...document.querySelectorAll("button")].some(b=>b.textContent.trim()==="浏览器")'),
    'browser preferences entry',
  );
  await js(
    '[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="浏览器").click()',
  );
  await wait(
    () => js('!!document.querySelector("[data-setting-id=browser-links]")'),
    'browser preferences',
  );
  assert.equal(
    await js(`(() => {
    const labels = [...document.querySelectorAll('button')].map(item => item.textContent.trim());
    return labels[labels.indexOf('个性化') + 1] === '浏览器';
  })()`),
    true,
  );
  assert.equal((await call('preferences')).retentionDays, 90);
  assert.equal(
    await js(
      'document.querySelector("[data-setting-id=browser-retention]").textContent.includes("90")',
    ),
    true,
  );
  await js('document.querySelector("[data-setting-id=browser-history] button").click()');
  await wait(
    () => js('!!document.querySelector("[data-browser-history] input")'),
    'history search',
  );
  assert.equal(
    await js(
      'document.querySelector("[data-browser-history]").closest("[data-slot=dialog-content]").offsetWidth',
    ),
    480,
  );
  await wait(() => js('document.querySelectorAll("[data-visit]").length === 6'), 'grouped history');
  assert.equal(await js('document.querySelectorAll("[data-browser-history] h3").length'), 1);
  assert.match(
    await js('document.querySelector("[data-browser-history] h3").textContent'),
    /^今天 · \d{4}-\d{2}-\d{2}$/,
  );
  assert.equal(
    await js(
      'document.querySelector("[data-browser-history] li").scrollWidth <= document.querySelector("[data-browser-history] li").clientWidth',
    ),
    true,
  );
  await capture('browser-history');
  const selectTwo = async () => {
    await js('document.querySelectorAll("[data-browser-history] input[type=checkbox]")[0].click()');
    await js('document.querySelectorAll("[data-browser-history] input[type=checkbox]")[1].click()');
    await wait(
      () =>
        js(
          'document.querySelector("[data-history-selection]")?.textContent.includes("已选择 2 项")',
        ),
      'select history',
    );
  };
  await selectTwo();
  const checkHistoryEdges = async (scrollable: boolean) => {
    const edges = await js(`(() => {
      const root = document.querySelector('[data-browser-history]');
      const box = selector => root.querySelector(selector).getBoundingClientRect();
      const list = root.querySelector('section').parentElement;
      const search = box('input[type=search]');
      const card = box('ul');
      const remove = box('[data-history-selection] button:last-child');
      const open = box('li button:last-child');
      const result = [list.scrollHeight > list.clientHeight, card.left - search.left, card.right - search.right, remove.right - open.right, box('h3').left - box('li input').left];
      return result;
    })()`);
    console.log('History edges', edges);
    assert.deepEqual(edges, [scrollable, 0, 0, 0, 0]);
  };
  await checkHistoryEdges(true);
  await capture('browser-history-selected');
  await js('document.querySelector("[data-history-selection] button").click()');
  await wait(
    () =>
      js(
        '!document.querySelector("[data-browser-history] input:checked, [data-history-selection]")',
      ),
    'cancel selection',
  );
  await selectTwo();
  for (const index of [2, 3, 4]) {
    await js(
      'document.querySelectorAll("[data-browser-history] input[type=checkbox]")[' +
        index +
        '].click()',
    );
  }
  await js('document.querySelector("[data-history-selection] button:last-child").click()');
  await wait(
    () => js('document.querySelectorAll("[data-visit]").length === 1'),
    'delete selected visits',
  );
  assert.equal((await state()).recent[0].url, url);
  await wait(
    () => js('!!document.querySelector("[data-browser-history] li input:enabled")'),
    'finish deletion',
  );
  await js('document.querySelector("[data-browser-history] li input").click()');
  await wait(() => js('!!document.querySelector("[data-history-selection]")'), 'select last visit');
  await checkHistoryEdges(false);
  await capture('browser-history-single');
  await js('document.querySelector("[data-browser-history] li [data-slot=icon-button]").click()');
  await wait(() => js('!document.querySelector("[data-visit]")'), 'delete one visit');
  assert.equal((await state()).recent.length, 0);
  await js('document.querySelector("[data-slot=dialog-close]").click()');
  await wait(() => js('!document.querySelector("[data-browser-history]")'), 'close history');
  await capture('browser-preferences');
  await js(
    'document.querySelector("[data-setting-id=browser-clear]").scrollIntoView({block:"center"})',
  );
  await capture('browser-preferences-data');
  await js('document.querySelector("[data-setting-id=browser-clear] button").click()');
  await wait(() => js('!!document.getElementById("delete-history")'), 'clear browser data dialog');
  assert.equal(await js('document.getElementById("delete-history").checked'), true);
  assert.equal(await js('document.getElementById("delete-cookies").checked'), false);
  await capture('browser-clear-dialog');
  await js('document.getElementById("delete-history").click()');
  assert.equal(
    await js('document.querySelector("[data-slot=dialog-footer] button:last-child").disabled'),
    true,
  );
  await js('document.querySelector("[data-slot=dialog-footer] button").click()');
  await wait(() => js('!document.getElementById("delete-history")'), 'dismiss clear dialog');
  await js('document.querySelector("[data-setting-id=browser-links] button").click()');
  await wait(
    async () => (await call('preferences')).internal === false,
    'toggle default link handling',
  );
  await js('document.querySelector("header button[aria-label=后退]").click()');
  await wait(() => js('!!document.querySelector("[data-new-tab]")'), 'return to workbench');
  await js(
    `document.querySelector('[data-new-tab]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`,
  );
  await wait(() => js('!!document.querySelector("[data-browser-open]")'), 'browser menu item');
  await js('document.querySelector("[data-browser-open]").click()');
  await wait(
    async () =>
      (await state()).tabs.length === 1 &&
      (await js('!!document.querySelector("[data-tab^=browser]")')),
    'new browser tab from the tab bar',
  );
  const blank = (await state()).active;
  assert.equal(
    await js(`(() => {
      const list = document.querySelector('[data-tab^=browser]').closest('[role=tablist]');
      return list.scrollHeight === list.clientHeight;
    })()`),
    true,
    'the tab strip must not scroll vertically',
  );
  await wait(() => js('!!document.querySelector("[data-browser-toolbar] input")'), 'address bar');
  assert.equal(await js('document.activeElement.matches("[data-browser-toolbar] input")'), false);
  assert.deepEqual(
    await js(`(() => {
      const style = getComputedStyle(document.querySelector('[data-browser-toolbar]'));
      return [style.backgroundColor, style.backdropFilter];
    })()`),
    ['rgba(0, 0, 0, 0)', 'none'],
  );
  await capture('browser-start');
  await js(`(() => {
    const input = document.querySelector('form input[placeholder]');
    input.value = ${JSON.stringify(url)};
    input.form.requestSubmit();
  })()`);
  await wait(() => view()?.webContents.getURL() === url, 'address submission');
  assert.equal((await state()).active, blank);
  await action({ type: 'close', id: blank });
  await wait(() => !view(), 'close last page');
  await action({ type: 'restore' });
  await wait(() => view()?.webContents.getURL() === url, 'reopen closed page');
  assert.notEqual((await state()).active, blank);
  await wait(() => view()?.webContents.getTitle() === 'Browser fixture', 'restored page ready');
  await js('document.querySelector("[data-tab^=\\"chat:\\"]").click()');
  await wait(() => !view(), 'activate chat before asking agent');
  await call('update', { ...prefs, internal: true });
  await exerciseAgent(window, scope, url + '/agent');
  await wait(
    () => view()?.webContents.getURL() === url + '/agent#saved',
    'program returned to the original workbench tab',
  );
  await wait(() => js('!!document.querySelector("[data-browser-resume]")'), 'review handoff');
  const paused = await state();
  assert.equal(paused.paused, true);
  assert.deepEqual(paused.handoff, { tabId: paused.active, reason: 'review' });
  await capture('browser-handoff');
  await js('document.querySelector("[data-browser-resume]").click()');
  await wait(
    async () =>
      !(await state()).paused && (await js('!document.querySelector("[data-browser-handoff]")')),
    'resume model access',
  );
  const follow = await state();
  assert.equal(follow.handoff, undefined);
  assert.equal(follow.active, paused.active);
  assert.equal(follow.tabs.length, 3);
  assert.ok(follow.active);
  const child = follow.tabs.find(
    (tab: { url: string }) => tab.url === new URL('/second', url).href,
  );
  assert.ok(child && child.id !== follow.active);
  assert.ok(
    follow.actions.some(
      (action: { action: string; tabId: string; status: string }) =>
        action.action === 'returnToOpener' && action.tabId === child.id && action.status === 'ok',
    ),
  );
  await action({ type: 'close', id: child.id });
  await wait(
    async () =>
      view()?.webContents.getURL() === url + '/agent#saved' &&
      (await js('!!document.querySelector("[data-slot=prompt-input-toolbar]")')),
    'agent page beside chat',
  );
  assert.equal((await state()).tabs.length, 2);
  await wait(
    async () =>
      (await view()?.webContents.executeJavaScript(
        'document.querySelector("output")?.textContent',
      )) === 'Agent draft',
    'live browser view with submitted agent draft',
  );
  await capture('browser-agent');
  await js('document.querySelector("[data-activity-toggle]").click()');
  await wait(
    () => js('document.querySelectorAll("[data-activity-result=ok]").length===8'),
    'eight successful source tab steps',
  );
  const review = await js('document.querySelector("[data-browser-activity]").innerText');
  assert.match(review, /填写/);
  assert.match(review, /第 10\/10 步/);
  assert.equal(review.match(/截图/g)?.length, 2);
  assert.match(review, /读取内容/);
  assert.match(review, /等待页面/);
  assert.match(review, /点击/);
  assert.doesNotMatch(review, /Agent draft/);
  assert.equal(
    await js(
      `new Set([...document.querySelectorAll('[data-browser-activity] :is(time,span,button)')].map(el=>getComputedStyle(el).fontSize)).size`,
    ),
    1,
  );
  await capture('browser-activity');
  await js('document.querySelector("[data-activity-filter]").click()');
  await wait(() => js('!document.querySelector("[data-activity-result]")'), 'review filter');
  await js('document.querySelector("[data-activity-filter]").click()');
  await wait(
    () => js('document.querySelectorAll("[data-activity-result]").length===8'),
    'restore action list',
  );
  await js('document.querySelector("[data-activity-clear]").click()');
  await wait(async () => !(await state()).actions.length, 'clear activity');
  await js('document.querySelector("[data-activity-close]").click()');
  await wait(
    () => js('!document.querySelector("[data-browser-activity]")'),
    'dismiss agent activity',
  );
  await wait(
    async () =>
      (await view()?.webContents.executeJavaScript(
        'document.querySelector("output")?.textContent',
      )) === 'Agent draft',
    'live browser view with submitted agent draft',
  );
  const beforeProgress = await state();
  const targetTab = beforeProgress.active;
  const showStep = (tabId: string, index: number) =>
    window.webContents.send('browser:changed', {
      ...beforeProgress,
      activity: 'acting',
      program: {
        tabId,
        programId: crypto.randomUUID(),
        nextStep: index,
        total: 6,
        revision: 1,
        status: 'running',
      },
    });
  const progressText = () => js('document.querySelector("[data-browser-progress]")?.textContent');
  showStep(targetTab, 1);
  await wait(async () => (await progressText()) === '2/6', 'show active program progress');
  await capture('browser-program-progress');
  showStep(targetTab, 4);
  await wait(async () => (await progressText()) === '5/6', 'update program progress');
  showStep(crypto.randomUUID(), 1);
  await wait(async () => !(await progressText()), 'hide progress for another tab');
  showStep(targetTab, 5);
  await wait(async () => (await progressText()) === '6/6', 'last program step');
  window.webContents.send('browser:changed', beforeProgress);
  await wait(async () => !(await progressText()), 'clear completed program progress');
  const href = JSON.stringify(url + '/agent');
  await wait(
    () =>
      js(
        `Array.from(document.querySelectorAll("[data-web-link]")).some(node => node.textContent.includes(${href}))`,
      ),
    'chat link rendered',
  );
  await js(
    `Array.from(document.querySelectorAll("[data-web-link]")).find(node => node.textContent.includes(${href})).click()`,
  );
  await wait(async () => (await state()).tabs.length === 3, 'chat message link');
  await call('clear');
  server.close();
}
