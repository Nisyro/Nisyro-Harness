import { nativeImage, app, BrowserWindow, ipcMain, net, dialog } from 'electron';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { z } from 'zod';
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  existsSync,
  renameSync,
  truncateSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { provideHostPorts } from '../../src/core/ports';
import { electronPorts } from '../../src/app/main/host-electron';
import { closeDatabase, openDatabase } from '../../src/app/main/database';
import {
  createWorkspaceEntry,
  entry,
  importWorkspaceFiles,
  readWorkspaceEntry,
  registerPreviewProtocol,
  registerPreviewScheme,
  saveWorkspaceNote,
  updateWorkspaceEntry,
  workspaceEntries,
  workspaceModule,
} from '../../src/modules/workspace';
import { registerModuleIpc } from '../../src/app/main/ipc';
import { browserModule } from '../../src/modules/browser';
import { executeDomainCommand } from '../../src/core/capabilities/command-dispatch';
import { chatModule } from '../../src/modules/chat';
import { notificationsModule } from '../../src/modules/notifications';
import { documentModule } from '../../src/modules/document';
import { remotesModule } from '../../src/modules/remotes';
import { connectorsModule } from '../../src/modules/connectors';
import { toolkit } from '../../src/modules/connectors/contract';
import { savedLocale, settingsModule } from '../../src/modules/settings';
import { updateModule } from '../../src/modules/update';
import { registerAgentIpc } from '../../src/app/main/agent-ipc';

const profile = mkdtempSync(join(tmpdir(), 'nisyro-workspace-test-'));
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.setPath('userData', profile);
registerPreviewScheme();
const pdf = new TextEncoder().encode('%PDF-1.4\nfixture');
globalThis.fetch = async (input) => {
  const url = new URL(input instanceof Request ? input.url : input);
  assert.equal(url.href, 'https://models.example.com/api/v1/models');
  return Response.json({ data: [{ id: 'qwen' }, { id: 'mistral' }] });
};

app
  .whenReady()
  .then(async () => {
    const connectedApps = new Set<string>();
    provideHostPorts({
      ...electronPorts,
      network: {
        async fetch(url, init) {
          const path = new URL(url).pathname;
          if (!url.startsWith('https://backend.composio.dev/'))
            return electronPorts.network.fetch(url, init);
          if (path.endsWith('/toolkits/multi'))
            return Response.json({
              items: toolkit.options.map((slug) => ({
                slug,
                name: slug,
                meta: {
                  logo: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E",
                },
              })),
            });
          if (
            path.endsWith('/tool_router/session') &&
            new Headers(init?.headers).get('x-api-key') === 'restricted-smoke-key'
          )
            return new Response(null, {
              status: 401,
              headers: { 'x-request-id': 'req_smoke401' },
            });
          if (path.endsWith('/tool_router/session'))
            return Response.json({ session_id: 'smoke', mcp: { url: 'https://example.com/mcp' } });
          if (path.endsWith('/session/smoke/link'))
            return Response.json({
              redirect_url: 'https://example.com/authorize',
              connected_account_id: 'gmail-smoke',
            });
          if (path.endsWith('/connected_accounts'))
            return Response.json({
              items: [
                ...[...connectedApps].map((slug) => ({
                  id: `${slug}-smoke`,
                  toolkit: { slug },
                  status: 'ACTIVE',
                })),
                { id: 'outlook-pending', toolkit: { slug: 'outlook' }, status: 'INITIATED' },
              ],
            });
          if (path.endsWith('/connected_accounts/gmail-smoke') && init?.method === 'DELETE') {
            connectedApps.delete('gmail');
            return new Response(null, { status: 204 });
          }
          throw new Error('Unexpected connector request ' + path);
        },
      },
    });
    const db = openDatabase([
      workspaceModule,
      remotesModule,
      notificationsModule,
      settingsModule,
      documentModule,
      chatModule,
      connectorsModule,
      updateModule,
    ]);
    db.prepare("INSERT OR REPLACE INTO workspace_settings VALUES ('directory', ?)").run(
      join(profile, 'notes'),
    );
    const largePdfId = randomUUID();
    const largePdfPath = join(profile, 'large-fixture.pdf');
    const largePdfSize = 256 * 1024 * 1024;
    writeFileSync(largePdfPath, pdf);
    truncateSync(largePdfPath, largePdfSize);
    db.prepare(
      'INSERT INTO workspace_entries (id, name, kind, local_path, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(largePdfId, 'large-fixture.pdf', 'file', largePdfPath, new Date().toISOString());
    const largePdf = await readWorkspaceEntry(largePdfId);
    assert.equal(largePdf.format, 'pdf');
    assert.equal(largePdf.bytes, undefined);
    registerPreviewProtocol();
    const largePreviewRange = await net.fetch(largePdf.previewUrl!, {
      headers: { Range: 'bytes=0-4' },
    });
    assert.equal(largePreviewRange.status, 206);
    assert.equal(largePreviewRange.headers.get('content-range'), `bytes 0-4/${largePdfSize}`);
    assert.equal(await largePreviewRange.text(), '%PDF-');

    const folder = createWorkspaceEntry({ name: '主题资料', kind: 'folder', parentId: null });
    const child = createWorkspaceEntry({ name: '参考', kind: 'folder', parentId: folder.id });
    const outsideFile = join(profile, '外部文件.txt');
    writeFileSync(outsideFile, '原文件');
    const [imported] = importWorkspaceFiles(child.id, [outsideFile]);
    assert.equal(readFileSync(outsideFile, 'utf8'), '原文件');
    assert.equal(
      readFileSync(join(profile, 'notes', 'workspace', '主题资料', '参考', '外部文件.txt'), 'utf8'),
      '原文件',
    );
    assert.equal((await readWorkspaceEntry(imported!.id)).text, '原文件');
    const promoted = updateWorkspaceEntry(folder.id, { kind: 'project' });
    assert.equal(entry(promoted.id).kind, 'project');
    assert.throws(() => updateWorkspaceEntry(folder.id, { parentId: child.id }), /子文件夹/);
    const note = createWorkspaceEntry({
      name: '笔记.md',
      kind: 'file',
      parentId: child.id,
      text: '# 初稿',
    });
    const other = createWorkspaceEntry({ name: '独立项目', kind: 'project', parentId: null });
    const opened = await readWorkspaceEntry(note.id);
    const revision = saveWorkspaceNote(note.id, '# 恢复测试', opened.revision!);
    let path = note.id;
    assert.equal(path, join(profile, 'notes', 'workspace', '主题资料', '参考', '笔记.md'));
    assert.throws(
      () => createWorkspaceEntry({ name: '笔记.md', kind: 'file', parentId: child.id }),
      /已存在/,
    );
    const duplicateNote = createWorkspaceEntry({
      name: '笔记 (2).md',
      kind: 'file',
      parentId: child.id,
      text: '独立副本',
    });
    assert.equal((await readWorkspaceEntry(duplicateNote.id)).text, '独立副本');
    assert(existsSync(join(profile, 'notes', 'workspace', '主题资料', '参考', '笔记 (2).md')));
    writeFileSync(path, '# 外部编辑');
    assert.throws(() => saveWorkspaceNote(note.id, '# 不覆盖', revision), /外部修改/);
    assert.equal(readFileSync(path, 'utf8'), '# 外部编辑');
    const disk = await readWorkspaceEntry(note.id);
    saveWorkspaceNote(note.id, '# 恢复测试', disk.revision!);
    const moved = updateWorkspaceEntry(note.id, { parentId: folder.id, name: '记录.md' });
    assert(!existsSync(path));
    path = join(profile, 'notes', 'workspace', '主题资料', '记录.md');
    assert.equal(readFileSync(path, 'utf8'), '# 恢复测试');
    updateWorkspaceEntry(child.id, { name: '参考改名', parentId: other.id });
    assert.equal(
      readFileSync(
        join(profile, 'notes', 'workspace', '独立项目', '参考改名', '笔记 (2).md'),
        'utf8',
      ),
      '独立副本',
    );
    const moveFrom = join(profile, 'notes', 'workspace', '独立项目', '参考改名');
    const moveTo = join(profile, 'notes', 'workspace', '独立项目', '恢复后的参考');
    db.prepare("INSERT OR REPLACE INTO workspace_settings VALUES ('storage-move', ?)").run(
      JSON.stringify({
        from: moveFrom,
        to: moveTo,
        id: child.id,
        name: '恢复后的参考',
        parentId: other.id,
        kind: 'folder',
      }),
    );
    renameSync(moveFrom, moveTo);
    closeDatabase();
    await workspaceEntries();
    assert(existsSync(join(moveTo, '笔记 (2).md')));
    assert.throws(
      () => createWorkspaceEntry({ name: '../CON', kind: 'file', parentId: folder.id }),
      /路径段/,
    );
    const odd = createWorkspaceEntry({
      name: 'CON',
      kind: 'file',
      parentId: folder.id,
      text: '安全路径',
    });
    assert.equal((await readWorkspaceEntry(odd.id)).text, '安全路径');
    assert(existsSync(join(profile, 'notes', 'workspace', '主题资料', '_CON')));
    renameSync(path, `${path}.external`);
    assert.throws(() => updateWorkspaceEntry(moved.id, { name: '不应生效.md' }));
    assert(!existsSync(join(dirname(path), '不应生效.md')));
    renameSync(`${path}.external`, path);
    createWorkspaceEntry({
      name: '未选资料',
      kind: 'file',
      parentId: other.id,
      text: '不应发送的资料',
    });

    registerAgentIpc();
    documentModule.register?.();
    workspaceModule.register?.();
    browserModule.register?.();
    const session = randomUUID();
    const runBrowser = (name: string, input: object = {}) =>
      executeDomainCommand(name, input, undefined, session);
    await browserModule.ipc!.call('action', {
      scope: session,
      action: {
        type: 'preview',
        source: {
          documentId: path,
          title: 'test.html',
          text: '<h1>Browser test</h1><table><tr><td>One</td><td>Two</td></tr></table>',
        },
      },
    });
    await runBrowser('browser_wait', { text: 'Browser test' });
    assert.match(JSON.stringify(await runBrowser('browser_inspect')), /Browser test/);
    assert.match(
      JSON.stringify(await runBrowser('browser_rows', { selector: 'tr' })),
      /"cells":\["One","Two"\]/,
    );
    const pages = await runBrowser('browser_tabs');
    assert.match(JSON.stringify(pages), /test.html/);
    assert.doesNotMatch(
      JSON.stringify(await executeDomainCommand('browser_tabs', {}, undefined, randomUUID())),
      /test.html/,
    );
    await browserModule.ipc!.call('action', { scope: session, action: { type: 'pause' } });
    await assert.rejects(runBrowser('browser_text'), /paused/);
    await browserModule.ipc!.call('clear', undefined);
    ipcMain.handle('window:get-state', () => ({ maximized: false }));
    ipcMain.on('window:locale', (event) => {
      event.returnValue = savedLocale();
    });
    registerModuleIpc([
      browserModule,
      chatModule,
      workspaceModule,
      remotesModule,
      notificationsModule,
      settingsModule,
      connectorsModule,
      updateModule,
    ]);
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 800,
      webPreferences: {
        preload: join(process.cwd(), 'out/preload/index.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.webContents.setBackgroundThrottling(false);
    win.webContents.on('did-fail-load', (_event, code, description, url) =>
      console.error('did-fail-load', code, description, url),
    );
    win.webContents.on('render-process-gone', (_event, details) =>
      console.error('render-process-gone', details.reason),
    );
    await win.loadFile(join(process.cwd(), 'out/renderer/index.html'), {
      query: { 'smoke-test': '1' },
    });
    const invoke = (body: string) =>
      win.webContents.executeJavaScript(`(async () => { ${body} })()`);
    win.show();
    const childSite = createServer((request, response) => {
      if (request.url === '/inner') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(
          `<input aria-label="Nested note"><button onclick="setTimeout(()=>document.querySelector('output').textContent=document.querySelector('input').value,200)">Save nested</button><output></output><table id="shared"><caption>Nested receipts</caption><thead><tr><th>Code</th><th>Price</th></tr></thead><tbody><tr><td>Inner A</td><td>17</td></tr><tr><td>Inner B</td><td>32</td></tr></tbody></table><iframe title="Local copy" srcdoc="<section id=items><div class=entry>Wrong record</div></section><table id=shared><tr><td>Wrong document</td></tr></table>"></iframe>
          <section id="items" style="height:64px;overflow:auto"><div style="height:224px;position:relative"></div></section>
          <div id="results"></div><button id="nextPage">Next receipts</button><span id="hits"></span><input aria-label="Redirect focus"><input aria-label="Covered target"><aside hidden style="position:fixed;inset:0;background:white;z-index:5"></aside><div role="textbox" aria-label="Nested article" contenteditable="true"><p>First <b>word</b></p><p>Second</p></div><button id="otherPage" onclick="location.href='/new'">Other receipts</button>
          <script>
          const focusTrap=document.querySelector('[aria-label="Redirect focus"]');
          const covered=document.querySelector('[aria-label="Covered target"]');
          const shield=document.querySelector('aside');
          function watch(){
            if(document.activeElement===focusTrap)document.querySelector('input').focus();
            if(document.activeElement===covered&&shield.hidden){shield.hidden=false;setTimeout(()=>{covered.blur();shield.hidden=true},450)}
            requestAnimationFrame(watch);
          }
          watch();
          const pane=document.querySelector('#items');
          const refresh=()=>{const i=Math.floor(pane.scrollTop/16);pane.firstChild.innerHTML='<div style="position:absolute;top:'+i*16+'px">'+Array.from({length:Math.min(5,14-i)},(_,n)=>'<div class="entry" style="height:16px">Row '+(n+i)+'</div>').join('')+'</div>'};refresh();pane.onscroll=refresh;
          const next=document.querySelector('#nextPage');let page=0;
          const draw=()=>{document.querySelector('#results').innerHTML=[[1,2,3],[3,4],[5,6]][page].map(i=>'<div class="record">Record '+i+'</div>').join('');next.disabled=page===2};draw();
          next.onclick=()=>{next.disabled=true;document.querySelector('#hits').textContent='Turns '+(++page);setTimeout(draw,180)};
          </script>`,
        );
        return;
      }
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end(
        `<input aria-label="Frame topic"><button onclick="document.querySelector('output').textContent=document.querySelector('input').value">Update</button><output></output><input type="password" value="hidden-frame-value"><button onclick="location.href='/new'">Continue</button><iframe style="display:block;margin-left:17px;border:6px solid;transform:skewX(6deg) scale(.92);transform-origin:25% 85%" width="420" height="85" title="Nested editor" src="http://127.0.0.1:${request.socket.localPort}/inner"></iframe><table id="shared"><tr><td>Outer only</td></tr></table>`,
      );
    });
    await new Promise<void>((resolve) => childSite.listen(0, resolve));
    const childAddress = childSite.address();
    assert.ok(childAddress && typeof childAddress === 'object');
    const restoreRequests = { posts: 0, gets: 0 };
    const site = createServer((request, response) => {
      if (request.url === '/draft-confirm?private=omit' && request.method === 'POST') {
        response.writeHead(200, { 'Content-Type': 'text/plain' });
        response.end('Saved');
        return;
      }
      if (request.url === '/restore-form') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(
          '<!doctype html><form method="post" action="/restored-page"><input name="draft" value="restore-test"><button>Submit</button></form>',
        );
        return;
      }
      if (request.url === '/restored-page') {
        if (request.method === 'POST') restoreRequests.posts++;
        else if (request.method === 'GET') restoreRequests.gets++;
        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        response.end('<!doctype html><output>Received ' + request.method + '</output>');
        return;
      }
      if (request.url === '/reading-list') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(
          `<!doctype html><title>Reading list</title><main><a href="/reading-one">Notes</a><a href="/reading-two">Notes</a><a href="/reading-redirect">Redirect</a><a href="/reading-one" download>Download</a><a href="#same">Jump</a><a href="mailto:test@example.org">Email</a><a hidden href="/other">Hidden</a><a aria-disabled="true" href="/disabled">Disabled</a><button onclick="document.querySelectorAll('a')[1].href='/different'">Change</button></main><output>Untouched</output><script>document.querySelector('main').addEventListener('click',e=>{if(e.target.closest('a'))document.querySelector('output').textContent='Clicked'})</script>`,
        );
        return;
      }
      if (request.url === '/reading-redirect') {
        response.writeHead(302, { Location: '/reading-two' });
        response.end();
        return;
      }
      if (request.url === '/reading-one' || request.url === '/reading-two') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(
          `<!doctype html><h2>Pending</h2><script>setTimeout(()=>{document.querySelector('h2').textContent='Source ${request.url}'},${request.url === '/reading-one' ? 220 : 460})</script>`,
        );
        return;
      }
      if (request.url === '/find-text') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(
          `<!doctype html><h1>Search</h1><main><p>First 🚀A+B [4] tail</p><p>second a+<b>b</b>   [4] final</p><p hidden>secret a+b [4]</p><div style="opacity:0"><span>a+b [4]</span></div><textarea>private A+B [4]</textarea><div contenteditable="true">editable A+B [4]</div><div id="host"></div></main><footer>A+B [4]</footer><button onclick="document.querySelector('p').textContent='changed'">Replace</button><script>document.querySelector('#host').attachShadow({mode:'open'}).innerHTML='<p>shadow A+B [4] result</p>'</script>`,
        );
        return;
      }
      if (request.url === '/program-read') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<!DOCTYPE html><input aria-label="Draft" value="Other"><input id="private" type="password" value="never-in-trace"><button id="update">Refresh</button><section id="content"><input id="draft" aria-label="Draft" value="Old"></section><section id="other"><table><tr><td>Unrelated</td></tr></table></section><output>Idle</output><script>
 let clicks=0;
 document.querySelector('#update').onclick=()=>{
   document.querySelector('output').textContent='Refresh '+(++clicks);
   setTimeout(()=>{
     document.querySelector('#content').innerHTML='<textarea id="draft" aria-label="Draft">Updated note</textarea><table><caption>Saved items</caption><thead><tr><th>Code</th></tr></thead><tbody><tr><td>A15</td></tr><tr><td>B22</td></tr></tbody></table>';
     document.querySelector('#draft').setSelectionRange(1,4);
   },150);
 };
 </script>`);
        return;
      }
      if (request.url === '/program-proof') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<!doctype html><button id="save">Save draft</button><button id="invalid">Submit invalid</button><button id="manual">Manual</button><button id="blocked">Blocked</button><button id="next">Next</button><button id="hover">Hover</button><output>Waiting</output><span>0</span><script>
        const out=document.querySelector('output');const hits=document.querySelector('span');
        const count=()=>hits.textContent=String(Number(hits.textContent)+1);
        document.querySelector('#save').onclick=async()=>{count();await fetch('/draft-confirm?private=omit',{method:'POST'});setTimeout(()=>out.textContent='Draft saved',170)};
        document.querySelector('#invalid').onclick=()=>{count();out.textContent='Draft saved';setTimeout(()=>out.textContent='Invalid address',70)};
        document.querySelector('#manual').onclick=()=>{count();out.textContent='Review required'};
        document.querySelector('#blocked').onclick=()=>{count();out.textContent='Pending'};
        document.querySelector('#next').onclick=()=>out.textContent='Continued';
        const hover=document.querySelector('#hover');hover.onmouseenter=()=>out.textContent='Preexisting';hover.onclick=count;
        </script>`);
        return;
      }
      if (request.url === '/keyboard-target') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(
          `<!doctype html><input id="other" value="Untouched"><textarea id="draft" aria-label="Draft">A&#x1f680; note</textarea><input id="secret" type="password" value="private-fixture"><input id="locked" readonly value="constant"><input id="redirect"><input id="race" value="old"><output>ready</output><div id="rich" contenteditable="true" role="textbox" aria-label="Article"><p>Hello <strong>bold</strong> and <a href="/example">link</a></p><p>Next<br>line</p></div><div id="protected" contenteditable="true">Plain <span contenteditable="false">do not edit</span></div><div id="volatile" contenteditable="true"><em>original</em></div><div id="empty" contenteditable="true"><br></div><script>
        document.querySelector('#rich').addEventListener('input',event=>document.querySelector('output').textContent=event.inputType);
        function watchFocus(){
          const active=document.activeElement;
          if(active?.id==='volatile'&&document.getSelection().toString()==='original')active.firstChild.replaceWith(active.firstChild.cloneNode(true));
          if(active?.id==='redirect')document.querySelector('#other').focus();
          if(active?.id==='race'&&active.value==='old')active.value='user edit';
          requestAnimationFrame(watchFocus);
        }
        watchFocus();
        document.addEventListener('keydown',e=>document.querySelector('output').textContent=e.target.id+' '+e.key)</script>`,
        );
        return;
      }
      if (request.url === '/visual-target') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(
          `<!doctype html><style>body{height:1800px;margin:0}button{position:absolute;left:160px;top:120px;width:140px;height:50px;background:#aabbee;border:0}#decoy{top:220px}#trap{top:320px}</style><button id="item" onclick="this.textContent='Applied';this.style.background='red';document.querySelector('output').textContent='Once'">Apply choice</button><button id="decoy">Other</button><button id="trap" onmouseenter="this.textContent='Replaced'" onclick="document.querySelector('output').textContent='Incorrect'">Move here</button><output>Waiting</output>`,
        );
        return;
      }
      if (request.url === '/full-capture') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(
          `<!doctype html><style>body{margin:0}header,footer{height:400px}header{background:#ff0000}footer{background:#0000ff}main{height:5200px}</style><header></header><main>Document preview</main><footer></footer>`,
        );
        return;
      }
      if (request.url === '/region-test') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<main><form aria-label="Billing"><button type="button" onclick="document.querySelector('output').textContent='Wrong edit'">Edit</button><input aria-label="City" value="Boston"></form><form aria-label="Shipping"><button type="button" id="change">Edit</button></form><output></output></main>
        <script>
        const shipping=document.querySelector('[aria-label=Shipping]');
        const result=document.querySelector('output');
        document.querySelector('#change').onclick=()=>{
          result.textContent='Editing';
          shipping.remove();
          setTimeout(()=>{
            const next=document.createElement('form');next.setAttribute('aria-label','Shipping');
            next.innerHTML='<input aria-label="City"><button type="button">Preview</button>';
            next.querySelector('button').onclick=()=>{result.textContent=next.querySelector('input').value};
            document.querySelector('main').append(next);
          },220);
        };
        </script>`);
        return;
      }
      if (request.url === '/outline-test') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(
          `<main><h1>Addresses</h1><form aria-label="Shipping"><button type="button" onclick="document.querySelector('output').textContent='Shipping edited'">Edit</button><input type="password" value="private-outline-fixture"></form><form aria-label="Billing"><button type="button" onclick="document.querySelector('output').textContent='Billing edited'">Edit</button></form><section hidden><button>Hidden control</button></section><output></output></main>`,
        );
        return;
      }
      if (request.url === '/journey' || request.url === '/detail?item=7') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(
          request.url === '/journey'
            ? '<a href="/detail?item=7">Details</a><button onclick="this.textContent=123">Stay</button>'
            : '<main><h1>Loading</h1><button onclick="history.pushState({},String(),String.fromCharCode(35)+123);this.textContent=123">Expand</button><output>Waiting</output></main><script>setTimeout(()=>document.querySelector("h1").textContent="Item seven",250)</script>',
        );
        return;
      }
      if (request.url === '/links') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<a id="same" href="/detail?item=7" target="_blank">Same</a>
        <a id="other" href="http://localhost:${request.headers.host?.split(':').at(-1)}/detail?item=7" target="_blank">Other</a>
        <a id="swap" href="/detail?item=7" target="_blank" onmouseenter="this.href='/journey'">Change</a>
        <a id="wrong" href="/detail?item=7" target="_blank" onclick="event.preventDefault();window.open('/journey')">Wrong</a>
        <button type="button" id="script" onclick="setTimeout(()=>window.open('/detail?item=7'),120)">Open report</button>
        <button type="button" id="renamed" onmouseenter="this.setAttribute('aria-label','Delete')" onclick="window.open('/detail?item=7')">Open report</button>
        <button type="button" id="unexpected" onclick="window.open('/journey')">Open report</button>
        <a id="none" href="/detail?item=7" target="_blank" onclick="event.preventDefault()">No popup</a>`);
        return;
      }
      if (request.url === '/data-scan') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<table id="invoice:table"><caption>Invoices</caption><thead><tr><th>Code</th><th>State</th><th>Private</th></tr></thead><tbody><tr><td>A</td><td>Open</td><td><input type="password" value="never-return"></td></tr><tr><td>B</td><td>Open</td><td><input value="never-return"></td></tr></tbody></table>
        <div role="grid" aria-label="Jobs"><div role="row"><span role="columnheader">Job</span></div><div role="row"><span role="gridcell">Alpha</span></div><div role="row"><span role="gridcell">Beta</span></div></div>
        <ul><li><a href="/a">Item</a></li><li><a href="/b">Item</a></li></ul>
        <table><tbody><tr><td colspan="2">Merged</td></tr><tr><td>One</td><td>Two</td></tr></tbody></table>
        <section id="catalog" aria-label="Catalog"><h2>Products</h2>
        <div class="promo"><b>Advertisement</b></div>
        ${[1, 2, 3, 4].map((i) => `<div class="item:card ${i === 1 ? 'special' : ''}" ${i === 4 ? 'hidden' : ''}><a href="/shop/${i}"><h3>Product ${i}</h3></a><div><span class="price">${i * 7}</span><time datetime="2026-01-0${i}">Today</time></div><span hidden>never-return</span><input type="password" value="never-return"></div>`).join('')}
        </section><section aria-label="Quotes">${[1, 2, 3].map((i) => `<div><span>Quote ${i}</span><span>${i * 12}</span></div>`).join('')}</section><nav>${[1, 2, 3].map((i) => `<div><b>Skip ${i}</b><span>Link</span></div>`).join('')}</nav>`);
        return;
      }
      if (request.url === '/pending-pages') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<!doctype html><button id="wrong" disabled>Archive</button><button id="more">Next</button><div id="loader" hidden>Loading</div><main><article>1</article></main><output>Clicks 0</output><footer hidden>Done</footer><script>
          const button=document.querySelector('#more'),main=document.querySelector('main'),loader=document.querySelector('#loader');let clicks=0;
          button.onclick=()=>{
            document.querySelector('output').textContent='Clicks '+(++clicks);
            button.disabled=true;main.innerHTML='<article>999</article>';
            if(clicks===1)main.setAttribute('aria-busy','true');else loader.hidden=false;
            setTimeout(()=>{main.removeAttribute('aria-busy');loader.hidden=true;main.innerHTML='<article>'+(clicks+1)+'</article>';button.disabled=clicks===2;if(clicks===2)document.querySelector('footer').hidden=false},520);
          };
        </script>`);
        return;
      }
      if (request.url === '/large-pages') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<!doctype html><button>Next group</button><output></output><main></main><script>
        const next=document.querySelector('button');let page=0;
        function show(){
          const first=page*99;
          document.querySelector('main').innerHTML=Array.from({length:100},(_,i)=>'<article><b>record-'+(first+i)+'</b><span>'+((first+i)%2===0?'0.1':'-0.02')+'</span><i>'+('private-row-data-'.repeat(6))+'</i></article>').join('');
          next.disabled=page===3;document.querySelector('output').textContent='Advances '+page;
        }
        next.onclick=()=>{page++;show()};show();
        </script>`);
        return;
      }
      if (request.url === '/pages-test') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<main></main><button id="next">Next page</button><button id="stuck">No change</button><button id="switch">More</button><button id="leave">Leave</button><output></output><script>
          const pages=[[1,2,3],[3,4,5],[6,7]];
          let index=0,clicks=0;
          const render=()=>{document.querySelector('main').innerHTML=pages[index].map(n=>'<article><b>'+n+'</b><span>Item '+n+'</span></article>').join('')};
          const count=()=>document.querySelector('output').textContent='Clicks '+(++clicks);
          const button=document.querySelector('#next');
          button.onclick=()=>{count();button.disabled=true;setTimeout(()=>{index++;render();button.disabled=index===pages.length-1},250)};
          document.querySelector('#stuck').onclick=count;
          const swap=document.querySelector('#switch');
          swap.onmouseenter=()=>swap.textContent='Stop';swap.onclick=count;
          document.querySelector('#leave').onclick=()=>location.assign('/scroll-test');render();
        </script>`);
        return;
      }
      if (request.url === '/scroll-test') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(`<style>section{height:120px;overflow:auto;position:relative}article{height:30px}</style><section id="lazy"></section><section id="recycle"><div style="height:600px"></div></section><script>
        const row=i=>'<article><b>'+i+'</b><span>Item '+i+'</span></article>';
        const lazy=document.getElementById('lazy');
        const append=()=>{for(let n=0;n<6;n++)lazy.insertAdjacentHTML('beforeend',row(lazy.children.length))};
        append();lazy.onscroll=()=>{if(lazy.scrollTop+120>=lazy.scrollHeight&&lazy.children.length<18)setTimeout(append,140)};
        const recycle=document.querySelector('#recycle');
        const refresh=()=>{const n=Math.floor(recycle.scrollTop/30);recycle.firstChild.innerHTML='<div style="position:absolute;top:'+n*30+'px">'+Array.from({length:Math.min(5,20-n)},(_,k)=>row(n+k)).join('')+'</div>'};
        refresh();recycle.onscroll=refresh;
        document.body.insertAdjacentHTML('beforeend','<div id="outer" style="height:70px;overflow:auto"><div id="strip" dir="rtl" style="width:180px;overflow:auto"><div style="width:580px"><b id="cell">First</b></div></div><div style="height:200px"></div></div>');
        </script>`);
        return;
      }
      if (request.url === '/draft-frame') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(
          `<!doctype html><main><iframe srcdoc="<textarea>Original</textarea>"></iframe><button>Revert</button><output>Idle</output></main><script>document.querySelector('button').onclick=()=>{const field=document.querySelector('iframe').contentDocument.querySelector('textarea');field.value='Private frame draft';field.dispatchEvent(new Event('input',{bubbles:true}));field.value=field.defaultValue;document.querySelector('iframe').hidden=true;document.querySelector('output').textContent='Reverted'}</script>`,
        );
        return;
      }
      if (request.url === '/frame-test') {
        response.writeHead(200, { 'Content-Type': 'text/html' });
        response.end(
          `<title>Frame test</title><section style="margin:40px 16px;rotate:4deg;scale:.88;transform-origin:20% 70%"><iframe style="transform:translate(12px,9px) rotate(-2deg);transform-origin:80% 10%;border:4px solid" width="600" height="200" title="Embedded form" src="http://localhost:${childAddress.port}/frame"></iframe></section><button id="cover" onclick="document.querySelector('aside').hidden=false">Cover</button><table id="shared"><tr><td>Main only</td></tr></table><aside hidden style="position:fixed;inset:0;background:white"></aside>`,
        );
        return;
      }
      if (request.url?.startsWith('/saved-result')) {
        response.writeHead(201, { 'Content-Type': 'text/plain' });
        response.end('Saved asynchronously');
        return;
      }
      response.writeHead(200, {
        'Content-Type': 'text/html',
        'Set-Cookie': 'visiting=1; SameSite=Lax',
      });
      response.end(`<title>Agent test</title><button id="reveal" aria-expanded="false" onclick="this.setAttribute('aria-expanded','true');document.querySelector('#revealed').hidden=false;this.dataset.hits=(+this.dataset.hits||0)+1">Reveal</button><span hidden id="revealed">Visible detail</span><section aria-label="Tools"><button id="icon:more" aria-describedby="explanation"><svg width="16" height="16"><title>Show more</title></svg></button><span id="explanation">Display more actions</span></section><button id="change-controls" onclick="this.textContent='Changed';document.querySelector('#removed-control').outerHTML='<button>Added control</button>'">Change controls</button><button id="removed-control">Remove control</button><div id="async-target"></div><button id="save-async" onclick="fetch('/saved-result?private=omit',{method:'POST'}).then(r=>r.text()).then(text=>setTimeout(()=>document.querySelector('#async-target').textContent=text,150))">Async save</button><p>${request.headers.cookie ? 'returning' : 'first visit'}</p>
        <input aria-label="Name"><input type="password" value="fixture-password"><input type="checkbox" aria-label="Keep"><select><option>one</option><option>two</option></select>
        <button id="apply" onclick="document.querySelector('p').textContent=document.querySelector('input').value + '-' + document.querySelector('select').value">Apply</button>
        <ul><li><a href="/red">Red</a><button class="edit" onclick="this.textContent='Red selected'">Edit</button></li><li><a href="/blue">Blue</a><button class="edit" onclick="this.outerHTML='<button class=edit>Blue selected</button>'">Edit</button></li></ul>
        <a id="route" href="#details">Details</a>
        <input type="file" id="attachment" onchange="this.files[0].text().then(t=>document.querySelector('output').textContent=t)"><output></output>
        <button id="confirm-action" onclick="document.querySelector('output').textContent=confirm('Keep changes?')?'kept':'discarded'">Keep changes</button>
        <button id="ask" onclick="document.querySelector('dialog').showModal()">Review</button>
        <dialog>Review notes<button onclick="this.closest('dialog').close()">Cancel</button></dialog>
        <iframe title="Preview" srcdoc="<button>Inside</button>"></iframe>`);
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    try {
      const address = site.address();
      assert(address && typeof address === 'object');
      const url = 'http://127.0.0.1:' + address.port + '/sample?private=omit';
      {
        const scope = randomUUID();
        const perform = (name: string, input: object = {}) =>
          executeDomainCommand(name, input, undefined, scope);
        const open = async (path: string) => {
          const binding = z
            .object({ tabId: z.uuid(), revision: z.number() })
            .parse(
              await perform('browser_open', { url: new URL(path, url).href, temporary: true }),
            );
          await perform('browser_wait', {
            tabId: binding.tabId,
            selector: 'iframe',
            stableMs: 120,
          });
          return binding;
        };
        const release = (...sources: object[]) => perform('browser_release_tabs', { sources });
        const snapshot = async () =>
          z
            .object({
              active: z.uuid(),
              tabs: z.array(z.object({ tabId: z.uuid(), temporary: z.boolean() })),
            })
            .parse(await perform('browser_tabs'));
        try {
          const clean = await open('/draft-frame');
          const edited = await open('/draft-frame');
          await browserModule.ipc!.call('placement', {
            id: edited.tabId,
            lease: randomUUID(),
            bounds: { x: 0, y: 0, width: 720, height: 500 },
          });
          await perform('browser_act', { ...edited, action: 'click', selector: 'button' });
          await perform('browser_wait', {
            tabId: edited.tabId,
            selector: 'output',
            text: 'Reverted',
          });
          await assert.rejects(release(clean, edited), /Edits detected/);
          assert.deepEqual(await snapshot(), {
            active: edited.tabId,
            tabs: [
              { tabId: clean.tabId, temporary: true },
              { tabId: edited.tabId, temporary: false },
            ],
          });
          const external = await open('/frame-test');
          const before = await snapshot();
          await assert.rejects(release(clean, external), /Could not verify draft state/);
          assert.deepEqual(await snapshot(), before);
          assert.doesNotMatch(
            JSON.stringify(await perform('browser_tabs')),
            /Private frame draft|hidden-frame-value/,
          );
          await release(clean);
          assert.equal((await snapshot()).tabs.length, 2);
        } finally {
          await browserModule.ipc!.call('action', { scope, action: { type: 'closeAll' } });
        }
      }
      {
        const start = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/reading-list', url).href }));
        await browserModule.ipc!.call('placement', {
          id: start.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...start, selector: 'main' });
        const binding = z.object({ tabId: z.uuid(), revision: z.number() });
        const scope = binding.parse(await runBrowser('browser_inspect', start));
        const entry = z.object({ ref: z.string(), name: z.string(), href: z.string() });
        const first = z
          .object({
            untrusted: z.object({ links: z.tuple([entry, entry]), nextOffset: z.literal(2) }),
          })
          .parse(
            await runBrowser('browser_links', { ...scope, limit: 2, sameOrigin: true }),
          ).untrusted;
        const last = z
          .object({ untrusted: z.object({ links: z.tuple([entry]), nextOffset: z.null() }) })
          .parse(
            await runBrowser('browser_links', {
              ...scope,
              offset: first.nextOffset,
              sameOrigin: true,
            }),
          ).untrusted;
        const [one, two] = first.links;
        assert.equal(one.name, two.name);
        assert.notEqual(one.href, two.href);
        const open = (links: unknown[]) => runBrowser('browser_open_links', { ...scope, links });
        await assert.rejects(open([one, { ...two, name: 'Wrong' }]), /Link changed/);
        const initial = z.object({
          active: z.literal(start.tabId),
          tabs: z.array(z.unknown()).length(1),
        });
        initial.parse(await runBrowser('browser_tabs'));
        const ready = binding.extend({ status: z.literal('ready') });
        const opened = z
          .object({
            active: z.literal(start.tabId),
            complete: z.literal(false),
            sources: z.tuple([ready, ready, binding.extend({ status: z.literal('redirected') })]),
          })
          .parse(await open([two, one, last.links[0]]));
        const sources = opened.sources.map((item) => binding.parse(item));
        const waitSources = (items: object[], timeout = 5000) =>
          runBrowser('browser_wait_tabs', {
            sources: items,
            condition: { selector: 'h2', text: 'Source' },
            timeout,
            stableMs: 80,
          });
        z.object({ complete: z.literal(true), ready: z.literal(3) }).parse(
          await waitSources(sources),
        );
        z.object({
          complete: z.literal(false),
          ready: z.literal(1),
          sources: z.tuple([
            z.object({ ok: z.literal(true) }),
            z.object({
              reason: z.literal('alternative'),
              outcome: z.object({ label: z.literal('other') }),
            }),
            z.object({ reason: z.literal('timeout') }),
          ]),
        }).parse(
          await waitSources(
            [
              sources[0]!,
              {
                ...sources[1],
                condition: { text: 'Missing' },
                stopOn: [{ label: 'other', condition: { text: 'reading-one' } }],
              },
              { ...sources[2], condition: { text: 'Missing' } },
            ],
            650,
          ),
        );
        z.object({
          ready: z.literal(1),
          sources: z.tuple([
            z.object({ reason: z.literal('changed') }),
            z.object({ ok: z.literal(true) }),
          ]),
        }).parse(
          await waitSources([{ ...sources[0], revision: sources[0]!.revision + 1 }, sources[1]!]),
        );
        z.object({ active: z.literal(start.tabId) }).parse(await runBrowser('browser_tabs'));
        const matches = await runBrowser('browser_find_tabs', {
          sources: sources.slice(0, 2),
          query: 'Source',
        });
        z.object({ coverageComplete: z.literal(true), found: z.literal(2) }).parse(matches);
        assert.match(JSON.stringify(matches), /reading-two.*reading-one/);
        await runBrowser('browser_wait', { ...start, selector: 'output', text: 'Untouched' });
        await runBrowser('browser_release_tabs', { sources });
        await runBrowser('browser_act', { ...scope, action: 'click', selector: 'button' });
        await assert.rejects(open([one, two]), /Link changed/);
        initial.parse(await runBrowser('browser_tabs'));
        await runBrowser('browser_tab', { ...scope, action: 'close' });
      }
      {
        const scope = randomUUID();
        const perform = (name: string, input: object = {}) =>
          executeDomainCommand(name, input, undefined, scope);
        const restore = () =>
          browserModule.ipc!.call('action', { scope, action: { type: 'restore' } });
        const tabState = async () =>
          z
            .object({ active: z.uuid().nullable(), tabs: z.array(z.object({ tabId: z.uuid() })) })
            .parse(await perform('browser_tabs'));
        try {
          const start = z
            .object({ tabId: z.uuid() })
            .parse(await perform('browser_open', { url: new URL('/restore-form', url).href }));
          await browserModule.ipc!.call('placement', {
            id: start.tabId,
            lease: randomUUID(),
            bounds: { x: 0, y: 0, width: 720, height: 500 },
          });
          await perform('browser_wait', { ...start, selector: 'form' });
          await perform('browser_act', { ...start, action: 'click', selector: 'button' });
          await perform('browser_wait', { ...start, selector: 'output', text: 'Received POST' });
          await perform('browser_tab', { ...start, action: 'close' });
          for (let i = 0; i < 20; i++)
            await browserModule.ipc!.call('action', { scope, action: { type: 'open' } });
          const full = await tabState();
          assert.equal(full.tabs.length, 20);
          await assert.rejects(async () => restore());
          assert.deepEqual(await tabState(), full);
          await assert.rejects(
            perform('browser_tab', { action: 'close', tabId: full.tabs[0]!.tabId }),
            /user tab/,
          );
          await browserModule.ipc!.call('action', {
            scope,
            action: { type: 'close', id: full.tabs[0]!.tabId },
          });
          await restore();
          const reopened = await tabState();
          assert.equal(
            reopened.tabs.length,
            20,
            'A failed restore must keep the closed URL for another attempt',
          );
          assert.ok(
            reopened.active && reopened.active !== start.tabId && reopened.active !== full.active,
          );
          await perform('browser_wait', {
            tabId: reopened.active,
            selector: 'output',
            text: 'Received GET',
          });
          assert.deepEqual(restoreRequests, { posts: 1, gets: 1 });
          await restore();
          assert.deepEqual(await tabState(), reopened);
          const userTab = z
            .object({
              tabId: z.uuid(),
              revision: z.number(),
              openedBy: z.literal('user'),
              temporary: z.literal(false),
            })
            .parse(await perform('browser_inspect', { tabId: reopened.active }));
          const user = { tabId: userTab.tabId, revision: userTab.revision };
          await assert.rejects(perform('browser_open', { tabId: user.tabId, url }), /user tab/);
          await assert.rejects(
            perform('browser_open', { ...user, revision: user.revision + 1, url }),
            /revision changed/,
          );
          for (const item of reopened.tabs.slice(0, 3))
            await browserModule.ipc!.call('action', {
              scope,
              action: { type: 'close', id: item.tabId },
            });
          const temporary = async () => {
            const opened = z
              .object({ tabId: z.uuid(), openedBy: z.literal('agent'), temporary: z.literal(true) })
              .parse(
                await perform('browser_open', {
                  url: new URL('/find-text', url).href,
                  temporary: true,
                }),
              );
            await perform('browser_wait', { tabId: opened.tabId, selector: 'main' });
            return z
              .object({ tabId: z.uuid(), revision: z.number() })
              .parse(await perform('browser_inspect', { tabId: opened.tabId }));
          };
          const a = await temporary(),
            b = await temporary(),
            c = await temporary();
          const release = (sources: object[]) => perform('browser_release_tabs', { sources });
          const before = await tabState();
          await assert.rejects(release([a, user]), /temporary agent/);
          await assert.rejects(
            release([a, { ...b, revision: b.revision + 1 }]),
            /revision changed/,
          );
          await assert.rejects(
            perform('browser_tab', { ...a, revision: a.revision + 1, action: 'close' }),
            /revision changed/,
          );
          await perform('browser_tab', { ...c, action: 'keep' });
          await assert.rejects(release([b, c]), /temporary agent/);
          assert.deepEqual(await tabState(), before);
          const released = await release([a, b]);
          z.object({
            released: z.tuple([z.literal(a.tabId), z.literal(b.tabId)]),
            active: z.literal(c.tabId),
          }).parse(released);
          const remaining = await tabState();
          assert.equal(remaining.tabs.length, 18);
          assert.ok(remaining.tabs.some((item) => item.tabId === user.tabId));
          const d = await temporary();
          await browserModule.ipc!.call('action', {
            scope,
            action: { type: 'navigate', id: d.tabId, address: new URL('/restore-form', url).href },
          });
          await perform('browser_wait', { tabId: d.tabId, selector: 'form' });
          await assert.rejects(release([d]), /temporary agent/);
          await browserModule.ipc!.call('action', {
            scope,
            action: { type: 'close', id: d.tabId },
          });
          const background = z
            .object({
              tabId: z.uuid(),
              visible: z.literal(false),
              observation: z.object({
                ok: z.literal(true),
                untrusted: z.object({ text: z.string().regex(/Search/) }),
              }),
            })
            .parse(
              await perform('browser_open', {
                url: new URL('/find-text', url).href,
                temporary: true,
                background: true,
                observe: { kind: 'text', selector: 'h1' },
              }),
            );
          const backgroundState = await tabState();
          assert.equal(backgroundState.active, c.tabId);
          assert.ok(backgroundState.tabs.some((item) => item.tabId === background.tabId));
          const backgroundBinding = z
            .object({ tabId: z.uuid(), revision: z.number() })
            .parse(await perform('browser_inspect', { tabId: background.tabId }));
          await assert.rejects(
            perform('browser_act', { ...backgroundBinding, action: 'click', selector: 'button' }),
            /hidden|visible|active|changed/i,
          );
          await release([backgroundBinding]);
          assert.equal((await tabState()).active, c.tabId);
          const untouched = await temporary();
          const edited = await temporary();
          await browserModule.ipc!.call('placement', {
            id: edited.tabId,
            lease: randomUUID(),
            bounds: { x: 0, y: 0, width: 720, height: 500 },
          });
          await perform('browser_act', {
            ...edited,
            action: 'fill',
            selector: 'textarea',
            text: 'Private unsent changes',
          });
          const beforeRelease = await tabState();
          await assert.rejects(release([untouched, edited]), /Edits detected|temporary agent/);
          assert.deepEqual(await tabState(), beforeRelease);
          const protectedState = await perform('browser_tabs');
          assert.doesNotMatch(JSON.stringify(protectedState), /Private unsent changes/);
          const metadata = z
            .object({ tabs: z.array(z.object({ tabId: z.string(), temporary: z.boolean() })) })
            .parse(protectedState).tabs;
          assert.equal(metadata.find((item) => item.tabId === edited.tabId)?.temporary, false);
          assert.equal(metadata.find((item) => item.tabId === untouched.tabId)?.temporary, true);
          await release([untouched]);
          await assert.rejects(release([edited]), /temporary agent/);
        } finally {
          await browserModule.ipc!.call('action', { scope, action: { type: 'closeAll' } });
        }
      }

      {
        const opened = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/find-text', url).href }));
        await browserModule.ipc!.call('placement', {
          id: opened.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...opened, selector: 'main' });
        const stamp = z
          .object({ tabId: z.uuid(), revision: z.number() })
          .parse(await runBrowser('browser_inspect', opened));
        const search = { ...stamp, query: 'A+B [4]', selector: 'main', limit: 1, context: 1 };
        const first = z
          .object({
            untrusted: z.object({
              total: z.literal(3),
              matches: z.tuple([z.object({ before: z.literal('🚀'), ref: z.string() })]),
              nextCursor: z.string(),
            }),
          })
          .parse(await runBrowser('browser_find', search)).untrusted;
        const next = { ...search, cursor: first.nextCursor, context: 50, limit: 10 };
        const rest = await runBrowser('browser_find', next);
        z.object({
          untrusted: z.object({
            offset: z.literal(1),
            nextCursor: z.null(),
            matches: z.tuple([
              z.object({ match: z.literal('a+b [4]') }),
              z.object({ before: z.literal('shadow ') }),
            ]),
          }),
        }).parse(rest);
        assert.doesNotMatch(JSON.stringify(rest), /private|editable|secret/);
        await assert.rejects(
          runBrowser('browser_find', { ...next, query: 'shadow' }),
          /expired|changed/,
        );
        const plan = await runBrowser('browser_program', {
          ...stamp,
          steps: [
            {
              action: 'find',
              query: search.query,
              target: { selector: 'main' },
              caseSensitive: true,
            },
          ],
        });
        z.object({
          complete: z.literal(true),
          trace: z.tuple([z.object({ untrusted: z.object({ total: z.literal(2) }) })]),
        }).parse(plan);
        await runBrowser('browser_act', { ...stamp, action: 'click', selector: 'button' });
        await assert.rejects(runBrowser('browser_find', next), /expired|changed/);
        const other = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/find-text', url).href }));
        await runBrowser('browser_wait', { ...other, selector: 'main' });
        const current = z
          .object({ tabId: z.uuid(), revision: z.number() })
          .parse(await runBrowser('browser_inspect', other));
        const across = {
          query: search.query,
          sources: [
            { ...stamp, selector: 'main' },
            { ...current, selector: 'footer' },
          ],
          limit: 1,
        };
        const combined = await runBrowser('browser_find_tabs', across);
        const details = z
          .object({
            coverageComplete: z.literal(true),
            found: z.literal(3),
            returned: z.literal(2),
            matchedTabs: z.literal(2),
            more: z.tuple([z.literal(stamp.tabId)]),
            sources: z.tuple([
              z.object({
                tabId: z.literal(stamp.tabId),
                untrusted: z.object({ total: z.literal(2), nextCursor: z.string() }),
              }),
              z.object({
                tabId: z.literal(current.tabId),
                untrusted: z.object({ total: z.literal(1), nextCursor: z.null() }),
              }),
            ]),
          })
          .parse(combined);
        assert.doesNotMatch(JSON.stringify(combined), /private|secret|editable/);
        const remaining = await runBrowser('browser_find', {
          ...search,
          cursor: details.sources[0].untrusted.nextCursor,
        });
        z.object({
          untrusted: z.object({
            offset: z.literal(1),
            matches: z.array(z.unknown()).length(1),
            nextCursor: z.null(),
          }),
        }).parse(remaining);
        const partial = await runBrowser('browser_find_tabs', {
          ...across,
          sources: [{ ...stamp, revision: stamp.revision + 1 }, current],
        });
        z.object({
          coverageComplete: z.literal(false),
          unavailable: z.tuple([z.literal(stamp.tabId)]),
          sources: z.tuple([
            z.object({
              ok: z.literal(false),
              reason: z.literal('changed'),
              untrusted: z.never().optional(),
            }),
            z.object({ ok: z.literal(true) }),
          ]),
        }).parse(partial);
        const missing = await runBrowser('browser_find_tabs', {
          ...across,
          sources: [{ ...stamp, selector: '#does-not-exist' }, current],
        });
        z.object({
          coverageComplete: z.literal(false),
          sources: z.tuple([
            z.object({ reason: z.literal('unreadable') }),
            z.object({ ok: z.literal(true) }),
          ]),
        }).parse(missing);
        z.object({ active: z.literal(current.tabId) }).parse(await runBrowser('browser_tabs', {}));
        await runBrowser('browser_tab', { ...other, action: 'close' });
        const closed = await runBrowser('browser_find_tabs', across);
        z.object({
          coverageComplete: z.literal(false),
          sources: z.tuple([
            z.object({ ok: z.literal(true) }),
            z.object({ reason: z.literal('missing') }),
          ]),
        }).parse(closed);
        await runBrowser('browser_tab', { ...opened, action: 'close' });
      }
      {
        const opened = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/program-read', url).href }));
        await browserModule.ipc!.call('placement', {
          id: opened.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...opened, selector: '#draft' });
        const stamp = z
          .object({ tabId: z.uuid(), revision: z.number() })
          .parse(await runBrowser('browser_inspect', opened));
        const programId = randomUUID();
        const plan = {
          ...stamp,
          programId,
          steps: [
            {
              action: 'click',
              target: { selector: '#update' },
              verify: { condition: { selector: '#content table' } },
            },
            {
              action: 'probe',
              tests: [
                { selector: '#content table' },
                { selector: '#missing' },
                { selector: '#content tbody tr', count: 2 },
              ],
            },
            {
              action: 'selection',
              target: { role: 'textbox', name: 'Draft', within: { selector: '#content' } },
            },
            { action: 'datasets', target: { selector: '#content' }, sample: 1, limit: 1 },
            { action: 'read', target: { selector: 'output' } },
          ],
        };
        const report = await runBrowser('browser_program', { ...plan, stepBudget: 4 });
        const checkpoint = z
          .object({
            ok: z.literal(true),
            complete: z.literal(false),
            resumeFrom: z.literal(4),
            trace: z.tuple([
              z.object({ index: z.literal(0), status: z.literal('ok') }),
              z.object({
                index: z.literal(1),
                untrusted: z.object({
                  tests: z.array(z.object({ matched: z.boolean(), count: z.number() })),
                }),
              }),
              z.object({
                index: z.literal(2),
                untrusted: z.object({
                  value: z.literal('Updated note'),
                  start: z.literal(1),
                  end: z.literal(4),
                }),
              }),
              z.object({
                index: z.literal(3),
                untrusted: z.object({
                  datasets: z.tuple([
                    z.object({
                      title: z.literal('Saved items'),
                      matched: z.literal(2),
                      samples: z.tuple([z.object({ column1: z.literal('A15') })]),
                    }),
                  ]),
                }),
              }),
            ]),
          })
          .parse(report);
        assert.deepEqual(
          checkpoint.trace[1].untrusted.tests.map((item) => item.matched),
          [true, false, true],
        );
        assert.equal(checkpoint.trace[1].untrusted.tests[2]?.count, 2);
        assert.doesNotMatch(JSON.stringify(report), /Unrelated|never-in-trace/);
        const resumed = await runBrowser('browser_program', {
          ...plan,
          resumeFrom: checkpoint.resumeFrom,
        });
        z.object({
          complete: z.literal(true),
          trace: z.tuple([
            z.object({
              index: z.literal(4),
              untrusted: z.object({ text: z.literal('Refresh 1') }),
            }),
          ]),
        }).parse(resumed);
        const status = await runBrowser('browser_program_status', { programId });
        z.object({
          writes: z.tuple([
            z.object({
              index: z.literal(0),
              action: z.literal('click'),
              verified: z.literal(true),
            }),
          ]),
        }).parse(status);
        assert.doesNotMatch(JSON.stringify(status), /Updated note|A15/);
        const denied = await runBrowser('browser_program', {
          ...stamp,
          steps: [
            { action: 'selection', target: { selector: '#private' } },
            { action: 'click', target: { selector: '#update' } },
          ],
        });
        z.object({
          ok: z.literal(false),
          resumeFrom: z.literal(0),
          error: z.string().regex(/sensitive/i),
        }).parse(denied);
        assert.doesNotMatch(JSON.stringify(denied), /never-in-trace/);
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Refresh 1' });
        const savedId = randomUUID();
        const target = { selector: 'output' };
        const refresh = { action: 'click', target: { selector: '#update' } };
        const changePlan = {
          ...stamp,
          programId: savedId,
          stepBudget: 2,
          steps: [
            { action: 'read', target, saveAs: 'before' },
            refresh,
            { action: 'compareText', target, name: 'before', expect: 'different' },
            { action: 'read', target, saveAs: 'after' },
          ],
        };
        z.object({ resumeFrom: z.literal(2) }).parse(
          await runBrowser('browser_program', changePlan),
        );
        const saved = (...names: string[]) =>
          runBrowser('browser_program_results', { programId: savedId, names });
        const value = (text: string, index: number) =>
          z.object({
            tabId: z.literal(stamp.tabId),
            revision: z.literal(stamp.revision),
            text: z.literal(text),
            index: z.literal(index),
          });
        z.object({
          missing: z.tuple([z.literal('after')]),
          untrusted: z.object({ results: z.tuple([value('Refresh 1', 0)]) }),
        }).parse(await saved('before', 'after'));
        const recovery = await runBrowser('browser_program_status', { programId: savedId });
        assert.doesNotMatch(JSON.stringify(recovery), /Refresh 1|Refresh 2/);
        z.object({
          writes: z.array(z.object({ index: z.literal(1) })).length(1),
          recovery: z.object({ resumeFrom: z.literal(2) }),
        }).parse(recovery);
        z.object({ complete: z.literal(true) }).parse(
          await runBrowser('browser_program', { ...changePlan, resumeFrom: 2 }),
        );
        z.object({
          missing: z.tuple([]),
          untrusted: z.object({ results: z.tuple([value('Refresh 2', 3), value('Refresh 1', 0)]) }),
        }).parse(await saved('after', 'before'));
        const compare = {
          action: 'compareText',
          target,
          name: 'after',
          fromProgramId: savedId,
          expect: 'same',
          stableMs: 0,
        };
        z.object({ ok: z.literal(false), stoppedAt: z.literal(1), resumeFrom: z.literal(1) }).parse(
          await runBrowser('browser_program', {
            ...stamp,
            steps: [compare, { ...compare, expect: 'different', timeout: 240 }, refresh],
          }),
        );
        for (const selector of ['#private', '#content', '#draft']) {
          const reply = await runBrowser('browser_program', {
            ...stamp,
            steps: [{ action: 'read', target: { selector }, saveAs: 'denied' }, refresh],
          });
          z.object({ ok: z.literal(false), stoppedAt: z.literal(0) }).parse(reply);
          assert.doesNotMatch(JSON.stringify(reply), /Updated note|never-in-trace/);
        }
        z.object({ ok: z.literal(false), stoppedAt: z.literal(0) }).parse(
          await runBrowser('browser_program', {
            ...stamp,
            steps: [{ action: 'read', target, limit: 3, saveAs: 'short' }, refresh],
          }),
        );
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Refresh 2' });
        await assert.rejects(
          runBrowser('browser_program', { ...changePlan, resumeFrom: 2 }),
          /already completed/,
        );
        await browserModule.ipc!.call('action', {
          scope: session,
          action: { type: 'clearActivity', id: stamp.tabId },
        });
        z.object({ missing: z.tuple([z.literal('before'), z.literal('after')]) }).parse(
          await saved('before', 'after'),
        );
        const expectNoWrite = async (steps: object[], index: number) => {
          const id = randomUUID();
          const result = await runBrowser('browser_program', { ...stamp, programId: id, steps });
          z.object({
            ok: z.literal(false),
            stoppedAt: z.literal(index),
            resumeFrom: z.literal(index),
            error: z.string().regex(/Saved text unavailable/),
          }).parse(result);
          z.object({ writes: z.tuple([]) }).parse(
            await runBrowser('browser_program_status', { programId: id }),
          );
          await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Refresh 2' });
        };
        await expectNoWrite([refresh, compare], 0);
        const localRead = { action: 'read', target, saveAs: 'baseline' };
        const localCheck = { action: 'compareText', target, name: 'baseline', expect: 'different' };
        await expectNoWrite(
          [{ ...localRead, when: { selector: '#not-here' } }, refresh, localCheck],
          1,
        );
        const interrupted = {
          ...stamp,
          programId: randomUUID(),
          steps: [localRead, refresh, localCheck],
          stepBudget: 1,
        };
        z.object({ resumeFrom: z.literal(1) }).parse(
          await runBrowser('browser_program', interrupted),
        );
        await browserModule.ipc!.call('action', {
          scope: session,
          action: { type: 'clearActivity', id: stamp.tabId },
        });
        z.object({
          ok: z.literal(false),
          stoppedAt: z.literal(1),
          resumeFrom: z.literal(1),
          error: z.string().regex(/Saved text unavailable/),
        }).parse(await runBrowser('browser_program', { ...interrupted, resumeFrom: 1 }));
        z.object({ writes: z.tuple([]) }).parse(
          await runBrowser('browser_program_status', { programId: interrupted.programId }),
        );
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Refresh 2' });

        await runBrowser('browser_tab', { ...opened, action: 'close' });
      }
      {
        const opened = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/program-proof', url).href }));
        await browserModule.ipc!.call('placement', {
          id: opened.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...opened, selector: '#save' });
        const stamp = z
          .object({ tabId: z.uuid(), revision: z.number() })
          .parse(await runBrowser('browser_inspect', opened));
        const save = {
          action: 'click',
          target: { selector: '#save' },
          verify: {
            condition: { selector: 'output', text: 'Draft saved', count: 1 },
            network: { method: 'POST', pathIncludes: '/draft-confirm', status: 200 },
            timeout: 3000,
            stableMs: 160,
          },
        };
        const stopOn = [
          { label: 'invalid', condition: { selector: 'output', text: 'Invalid address' } },
          { label: 'manual', condition: { selector: 'output', text: 'Review required' } },
        ];
        const outcomes = [{ label: 'accepted', condition: save.verify.condition }, ...stopOn];
        const programId = randomUUID();
        const success = await runBrowser('browser_program', {
          ...stamp,
          programId,
          steps: [
            { ...save, verify: { ...save.verify, stopOn } },
            { action: 'outcome', outcomes, expect: 'accepted' },
            { action: 'read', target: { selector: 'output' } },
          ],
        });
        assert.match(JSON.stringify(success), /"complete":true/);
        assert.match(JSON.stringify(success), /Draft saved/);
        assert.doesNotMatch(JSON.stringify(success), /private=omit/);
        const status = await runBrowser('browser_program_status', { programId });
        z.object({
          writes: z.tuple([z.object({ verified: z.literal(true), status: z.literal('sent') })]),
        }).parse(status);
        const repeat = await runBrowser('browser_program', { ...stamp, steps: [save] });
        z.object({
          ok: z.literal(false),
          resumeFrom: z.literal(0),
          error: z.string().regex(/already holds/),
        }).parse(repeat);
        const hover = await runBrowser('browser_program', {
          ...stamp,
          steps: [
            {
              action: 'click',
              target: { selector: '#hover' },
              verify: { condition: { text: 'Preexisting', selector: 'output' } },
            },
          ],
        });
        z.object({
          ok: z.literal(false),
          resumeFrom: z.literal(0),
          error: z.string().regex(/already holds/),
        }).parse(hover);
        await runBrowser('browser_wait', { ...opened, selector: 'span', text: '1' });
        const blocked = {
          ...stamp,
          programId: randomUUID(),
          steps: [
            {
              ...save,
              target: { selector: '#blocked' },
              verify: {
                ...save.verify,
                condition: { selector: 'output', text: 'Pending' },
                timeout: 550,
              },
            },
            { action: 'click', target: { selector: '#next' } },
          ],
        };
        const failed = await runBrowser('browser_program', blocked);
        z.object({
          ok: z.literal(false),
          stoppedAt: z.literal(0),
          error: z.string().regex(/No matching request/),
          writes: z.tuple([z.object({ status: z.literal('verify') })]),
        }).parse(failed);
        await assert.rejects(
          runBrowser('browser_program', { ...blocked, resumeFrom: 0 }),
          /uncertain/,
        );
        await assert.rejects(
          runBrowser('browser_act', { ...stamp, action: 'click', selector: '#next' }),
          /UNVERIFIED_WRITE_RETRY/,
        );
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Pending' });
        await runBrowser('browser_wait', { ...opened, selector: 'span', text: '2' });
        await runBrowser('browser_inspect', stamp);
        const direct = {
          ...stamp,
          action: 'click',
          selector: '#save',
          verify: save.verify,
          observe: { kind: 'text', selector: 'output' },
        };
        const confirmed = await runBrowser('browser_act', direct);
        z.object({
          verified: z.literal(true),
          dispatched: z.literal(true),
          observation: z.object({
            ok: z.literal(true),
            untrusted: z.object({ text: z.literal('Draft saved') }),
          }),
        }).parse(confirmed);
        assert.doesNotMatch(JSON.stringify(confirmed), /private=omit|uncertainWrite/);
        await assert.rejects(runBrowser('browser_act', direct), /already holds/);
        await runBrowser('browser_wait', { ...opened, selector: 'span', text: '3' });
        const missing = await runBrowser('browser_act', {
          ...direct,
          selector: '#blocked',
          verify: {
            ...save.verify,
            condition: { text: 'Pending', selector: 'output' },
            timeout: 550,
          },
        });
        z.object({
          dispatched: z.literal(true),
          verified: z.literal(false),
          verificationError: z.string().regex(/No matching request/),
          observation: z.never().optional(),
          uncertainWrite: z.object({ action: z.literal('click') }),
        }).parse(missing);
        await assert.rejects(runBrowser('browser_act', direct), /UNVERIFIED_WRITE_RETRY/);
        await runBrowser('browser_wait', { ...opened, selector: 'span', text: '4' });
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Pending' });
        await runBrowser('browser_inspect', stamp);
        const next = await runBrowser('browser_act', {
          ...stamp,
          selector: '#next',
          action: 'click',
          verify: { condition: { selector: 'output', text: 'Continued' } },
        });
        z.object({ verified: z.literal(true) }).parse(next);
        const outcome = async (items: unknown, timeout = 2000) =>
          runBrowser('browser_outcome', { ...stamp, outcomes: items, timeout, stableMs: 100 });
        z.object({ outcome: z.object({ status: z.literal('timeout') }) }).parse(
          await outcome(outcomes, 300),
        );
        const manual = {
          action: 'click',
          selector: '#manual',
          ...stamp,
          verify: { ...save.verify, stopOn },
        };
        const handoff = await runBrowser('browser_act', manual);
        z.object({
          verified: z.literal(false),
          outcome: z.object({ status: z.literal('matched'), label: z.literal('manual') }),
          uncertainWrite: z.object({ action: z.literal('click') }),
        }).parse(handoff);
        const conflict = await outcome([
          ...outcomes,
          { label: 'review', condition: { selector: 'output', text: 'Review' } },
        ]);
        z.object({
          outcome: z.object({ status: z.literal('ambiguous'), label: z.never().optional() }),
        }).parse(conflict);
        assert.doesNotMatch(JSON.stringify(conflict), /Review required|signature/);
        await assert.rejects(runBrowser('browser_act', manual), /UNVERIFIED_WRITE_RETRY/);
        await runBrowser('browser_inspect', stamp);
        await assert.rejects(runBrowser('browser_act', manual), /already holds/);
        const gate = await runBrowser('browser_program', {
          ...stamp,
          steps: [
            { action: 'outcome', outcomes, expect: 'accepted' },
            { action: 'click', target: { selector: '#save' } },
          ],
        });
        z.object({
          ok: z.literal(false),
          resumeFrom: z.literal(0),
          outcome: z.object({ label: z.literal('manual') }),
        }).parse(gate);
        await runBrowser('browser_act', { ...stamp, action: 'click', selector: '#next' });
        const rejectedPlan = {
          ...stamp,
          programId: randomUUID(),
          steps: [
            {
              action: 'click',
              target: { selector: '#invalid' },
              verify: { condition: save.verify.condition, stableMs: 240, stopOn },
            },
            { action: 'click', target: { selector: '#save' } },
          ],
        };
        const rejected = await runBrowser('browser_program', rejectedPlan);
        z.object({
          ok: z.literal(false),
          stoppedAt: z.literal(0),
          outcome: z.object({ status: z.literal('matched'), label: z.literal('invalid') }),
          writes: z.tuple([z.object({ status: z.literal('verify') })]),
        }).parse(rejected);
        await assert.rejects(
          runBrowser('browser_program', { ...rejectedPlan, resumeFrom: 0 }),
          /uncertain|UNVERIFIED_WRITE_RETRY/,
        );
        z.object({ outcome: z.object({ label: z.literal('invalid') }) }).parse(
          await outcome(outcomes),
        );
        await runBrowser('browser_wait', { ...opened, selector: 'span', text: '6' });
        await assert.rejects(
          runBrowser('browser_outcome', { ...stamp, revision: stamp.revision + 1, outcomes }),
          /revision changed/,
        );
        await runBrowser('browser_tab', { ...opened, action: 'close' });
      }
      {
        const opened = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/keyboard-target', url).href }));
        await browserModule.ipc!.call('placement', {
          id: opened.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...opened, selector: '#draft' });
        const readSelection = async (selector: string) =>
          z
            .object({
              tabId: z.uuid(),
              revision: z.number(),
              untrusted: z.object({
                ref: z.string(),
                value: z.string(),
                start: z.number(),
                end: z.number(),
                focused: z.boolean(),
              }),
            })
            .parse(await runBrowser('browser_selection', { ...opened, selector }));
        const initial = await readSelection('#draft');
        const scope = { tabId: initial.tabId, revision: initial.revision };
        const richSelection = async (selector: string) =>
          z
            .object({
              untrusted: z.object({
                ref: z.string(),
                kind: z.literal('contenteditable'),
                value: z.string(),
                start: z.number().nullable(),
                end: z.number().nullable(),
                spans: z.array(
                  z.object({ start: z.number(), end: z.number(), marks: z.array(z.string()) }),
                ),
              }),
            })
            .parse(await runBrowser('browser_selection', { ...scope, selector })).untrusted;
        const article = await richSelection('#rich');
        assert.equal(article.value, 'Hello bold and link\nNext\nline');
        assert.deepEqual(article.spans, [
          { start: 6, end: 10, marks: ['strong'] },
          { start: 15, end: 19, marks: ['a'] },
        ]);
        const update = {
          ...scope,
          action: 'replaceText',
          ref: article.ref,
          expected: article.value,
          start: 6,
          end: 10,
          text: 'bright',
        };
        await runBrowser('browser_act', update);
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'insertText' });
        const changedArticle = await richSelection('#rich');
        assert.equal(changedArticle.value, 'Hello bright and link\nNext\nline');
        assert.equal(changedArticle.start, 12);
        assert.equal(changedArticle.end, 12);
        assert.deepEqual(changedArticle.spans, [
          { start: 6, end: 12, marks: ['strong'] },
          { start: 17, end: 21, marks: ['a'] },
        ]);
        await assert.rejects(runBrowser('browser_act', update), /value changed/);
        const finalWord = changedArticle.value.lastIndexOf('line');
        const richPlan = await runBrowser('browser_program', {
          ...scope,
          steps: [
            {
              action: 'replaceText',
              target: { selector: '#rich' },
              expected: changedArticle.value,
              start: finalWord,
              end: finalWord + 4,
              text: 'paragraph',
            },
          ],
        });
        assert.match(JSON.stringify(richPlan), /"complete":true/);
        assert.equal(
          (await richSelection('#rich')).value,
          'Hello bright and link\nNext\nparagraph',
        );
        await assert.rejects(richSelection('#protected'), /protected/);
        const unstable = await richSelection('#volatile');
        await assert.rejects(
          runBrowser('browser_act', {
            ...update,
            ref: unstable.ref,
            expected: unstable.value,
            start: 0,
            end: 8,
          }),
          /selection changed/i,
        );
        assert.equal((await richSelection('#volatile')).value, 'original');
        const empty = await richSelection('#empty');
        assert.equal(empty.value, '');
        await runBrowser('browser_act', {
          ...update,
          ref: empty.ref,
          expected: '',
          start: 0,
          end: 0,
          text: 'First',
        });
        assert.equal((await richSelection('#empty')).value, 'First');
        await runBrowser('browser_act', {
          ...scope,
          action: 'paste',
          ref: empty.ref,
          append: true,
          text: ' draft',
        });
        assert.equal((await richSelection('#empty')).value, 'First draft');
        await runBrowser('browser_act', {
          ...scope,
          action: 'fill',
          ref: empty.ref,
          text: 'Fresh',
        });
        assert.equal((await richSelection('#empty')).value, 'Fresh');
        await assert.rejects(
          runBrowser('browser_act', { ...scope, action: 'fill', ref: unstable.ref, text: 'wrong' }),
          /selection changed/i,
        );
        assert.equal((await richSelection('#volatile')).value, 'original');
        await assert.rejects(
          runBrowser('browser_act', {
            ...scope,
            action: 'fill',
            selector: '#protected',
            text: 'wrong',
          }),
          /protected/,
        );
        const original = 'A' + String.fromCodePoint(0x1f680) + ' note';
        assert.equal(initial.untrusted.value, original);
        await assert.rejects(readSelection('#secret'), /sensitive/);
        await assert.rejects(
          runBrowser('browser_act', {
            ...scope,
            action: 'press',
            selector: '#secret',
            key: 'Enter',
          }),
          /sensitive/,
        );
        await assert.rejects(
          runBrowser('browser_act', {
            ...scope,
            action: 'press',
            selector: '#redirect',
            key: 'Backspace',
          }),
          /focus changed/i,
        );
        assert.equal((await readSelection('#other')).untrusted.focused, true);
        assert.equal((await readSelection('#other')).untrusted.value, 'Untouched');
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'insertText' });
        const edit = {
          ...scope,
          action: 'replaceText',
          ref: initial.untrusted.ref,
          start: 4,
          end: 8,
          expected: original,
          text: 'draft',
        };
        await assert.rejects(runBrowser('browser_act', { ...edit, start: 2 }), /UTF-16/);
        const locked = await readSelection('#locked');
        await assert.rejects(
          runBrowser('browser_act', { ...edit, ref: locked.untrusted.ref, expected: 'constant' }),
          /read only/,
        );
        const race = await readSelection('#race');
        await assert.rejects(
          runBrowser('browser_act', {
            ...edit,
            ref: race.untrusted.ref,
            expected: 'old',
            start: 0,
            end: 3,
          }),
          /value changed/,
        );
        assert.equal((await readSelection('#race')).untrusted.value, 'user edit');
        await runBrowser('browser_act', edit);
        const changed = 'A' + String.fromCodePoint(0x1f680) + ' draft';
        assert.equal((await readSelection('#draft')).untrusted.value, changed);
        await assert.rejects(runBrowser('browser_act', edit), /value changed/);
        await runBrowser('browser_act', {
          ...scope,
          action: 'press',
          ref: initial.untrusted.ref,
          key: 'End',
        });
        await runBrowser('browser_act', {
          ...scope,
          action: 'press',
          key: 'ArrowLeft',
          shift: true,
        });
        const selected = (await readSelection('#draft')).untrusted;
        assert.equal(selected.focused, true);
        assert.equal(selected.start, changed.length - 1);
        assert.equal(selected.end, changed.length);
        const plan = await runBrowser('browser_program', {
          ...scope,
          steps: [
            { action: 'press', target: { selector: '#other' }, key: 'Home' },
            {
              action: 'replaceText',
              target: { role: 'textbox', name: 'Draft' },
              expected: changed,
              start: 0,
              end: 0,
              text: 'New: ',
            },
            { action: 'press', target: { selector: '#draft' }, key: 'Home' },
          ],
        });
        z.object({ complete: z.literal(true), ok: z.literal(true) }).parse(plan);
        const done = (await readSelection('#draft')).untrusted;
        assert.equal(done.value, 'New: ' + changed);
        assert.equal(done.start, 0);
        assert.equal(done.end, 0);
        assert.equal((await readSelection('#other')).untrusted.value, 'Untouched');
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'draft Home' });
        await runBrowser('browser_tab', { ...opened, action: 'close' });
      }
      {
        const opened = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/visual-target', url).href }));
        await browserModule.ipc!.call('placement', {
          id: opened.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...opened, selector: '#item' });
        const schema = z.object({
          captureId: z.uuid(),
          tabId: z.uuid(),
          revision: z.number(),
          pixels: z.object({ width: z.number(), height: z.number() }),
        });
        const shot = schema.parse(
          await runBrowser('browser_screenshot', { ...opened, selector: '#item', padding: 0 }),
        );
        const scope = { tabId: shot.tabId, revision: shot.revision };
        const center = { captureId: shot.captureId, unit: 'fraction', x: 0.5, y: 0.5 };
        const preview = await runBrowser('browser_visual_target', { ...scope, imagePoint: center });
        const hit = z
          .object({
            untrusted: z.object({
              x: z.number(),
              y: z.number(),
              name: z.literal('Apply choice'),
              role: z.literal('button'),
            }),
          })
          .parse(preview).untrusted;
        assert.ok(Math.abs(hit.x - 230) < 2 && Math.abs(hit.y - 145) < 2);
        await assert.rejects(
          runBrowser('browser_act', {
            ...scope,
            action: 'click',
            imagePoint: center,
            selector: '#decoy',
          }),
          /mix imagePoint/,
        );
        const pixel = {
          captureId: shot.captureId,
          unit: 'pixel',
          x: Math.floor(shot.pixels.width / 2),
          y: Math.floor(shot.pixels.height / 2),
        };
        await assert.rejects(
          runBrowser('browser_visual_target', {
            ...scope,
            imagePoint: { ...pixel, x: shot.pixels.width },
          }),
          /outside screenshot/,
        );
        await runBrowser('browser_act', { ...scope, action: 'click', imagePoint: pixel });
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Once' });
        await assert.rejects(
          runBrowser('browser_act', { ...scope, action: 'click', imagePoint: center }),
          /Stale screenshot/,
        );
        const trap = schema.parse(
          await runBrowser('browser_screenshot', { ...scope, selector: '#trap', padding: 0 }),
        );
        await assert.rejects(
          runBrowser('browser_act', {
            ...scope,
            action: 'click',
            imagePoint: { ...center, captureId: trap.captureId },
          }),
          /changed during hover/,
        );
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Once' });
        const whole = schema.parse(await runBrowser('browser_screenshot', scope));
        await runBrowser('browser_scroll', { ...scope, dy: 200 });
        await assert.rejects(
          runBrowser('browser_visual_target', {
            ...scope,
            imagePoint: { ...center, captureId: whole.captureId },
          }),
          /Stale screenshot/,
        );
        await runBrowser('browser_tab', { ...opened, action: 'close' });
      }
      const opened = z.object({ tabId: z.uuid() }).parse(await runBrowser('browser_open', { url }));
      await runBrowser('browser_wait', { text: 'first visit' });
      await assert.rejects(runBrowser('browser_screenshot', opened), /hidden/);
      await assert.rejects(runBrowser('browser_scroll', opened), /hidden/);
      await browserModule.ipc!.call('placement', {
        id: opened.tabId,
        lease: randomUUID(),
        bounds: { x: 0, y: 0, width: 720, height: 500 },
      });
      assert.match(
        JSON.stringify(await runBrowser('browser_screenshot')),
        /data:image\/jpeg;base64/,
      );
      const result = z
        .object({
          untrusted: z.object({
            elements: z.array(z.object({ ref: z.string(), name: z.string() })),
          }),
        })
        .parse(await runBrowser('browser_inspect'));
      const stamp = z
        .object({ visible: z.literal(true), revision: z.number(), tabId: z.uuid() })
        .parse(await runBrowser('browser_inspect'));
      assert.equal(stamp.tabId, opened.tabId);
      await assert.rejects(
        runBrowser('browser_act', {
          action: 'click',
          selector: '#apply',
          tabId: stamp.tabId,
          revision: stamp.revision + 1,
        }),
        /revision changed/,
      );
      const field = result.untrusted.elements.find((item) => item.name === 'Name');
      assert(field);
      await runBrowser('browser_act', {
        action: 'fill',
        ref: field.ref,
        text: 'example',
        tabId: stamp.tabId,
        revision: stamp.revision,
      });
      await runBrowser('browser_act', { action: 'select', selector: 'select', value: 'two' });
      const fields = await runBrowser('browser_form', opened);
      assert.match(JSON.stringify(fields), /example/);
      assert.doesNotMatch(JSON.stringify(fields), /fixture-password/);
      await runBrowser('browser_wait', { selector: 'li', text: 'Blue' });
      await runBrowser('browser_wait', { selector: '.absent', state: 'hidden' });
      const candidates = await runBrowser('browser_locate', { selector: 'li', limit: 1 });
      assert.equal(
        z
          .object({ untrusted: z.object({ nextOffset: z.literal(1), total: z.literal(2) }) })
          .parse(candidates).untrusted.total,
        2,
      );
      const rows = await runBrowser('browser_rows', {
        selector: 'li',
        offset: 1,
        fields: { title: { selector: 'a' }, url: { selector: 'a', read: 'href' } },
      });
      assert.deepEqual(
        z
          .object({ untrusted: z.object({ rows: z.array(z.object({ fields: z.unknown() })) }) })
          .parse(rows).untrusted.rows[0]?.fields,
        { title: 'Blue', url: new URL('/blue', url).href },
      );
      for (let i = 0; i < 2; i++) {
        const result = await runBrowser('browser_act', {
          action: 'check',
          selector: 'input[type=checkbox]',
          checked: true,
          observe: {
            kind: 'form',
            selector: 'input[type=checkbox]',
            wait: { selector: 'input[type=checkbox]', state: 'checked', timeout: 1200 },
          },
        });
        assert.match(JSON.stringify(result), /"checked":true/);
      }
      const failedObservation = await runBrowser('browser_act', {
        action: 'paste',
        ref: field.ref,
        text: 'example',
        observe: { kind: 'text', wait: { text: 'not present', timeout: 150 } },
      });
      z.object({
        dispatched: z.literal(true),
        observation: z.object({ ok: z.literal(false) }),
        uncertainWrite: z.object({ action: z.literal('paste'), revision: z.number() }),
      }).parse(failedObservation);
      const pendingTab = z
        .object({ active: z.uuid() })
        .parse(await runBrowser('browser_tabs')).active;
      await assert.rejects(
        runBrowser('browser_act', {
          action: 'paste',
          ref: field.ref,
          text: 'accidental duplicate',
          append: true,
        }),
        /UNVERIFIED_WRITE_RETRY/,
      );
      await assert.rejects(
        runBrowser('browser_inspect', { tabId: pendingTab, revision: 1000000 }),
        /revision/i,
      );
      await assert.rejects(
        runBrowser('browser_act', { action: 'click', selector: '#apply' }),
        /UNVERIFIED_WRITE_RETRY/,
      );
      const pendingRevision = z
        .object({ uncertainWrite: z.object({ revision: z.number() }) })
        .parse(failedObservation).uncertainWrite.revision;
      const blockedRetry = await runBrowser('browser_program', {
        tabId: pendingTab,
        revision: pendingRevision,
        steps: [{ action: 'click', target: { selector: '#apply' } }],
      });
      assert.match(JSON.stringify(blockedRetry), /UNVERIFIED_WRITE_RETRY/);
      z.object({ ok: z.literal(false), resumeFrom: z.literal(0) }).parse(blockedRetry);
      const afterPaste = await runBrowser('browser_inspect', { tabId: pendingTab });
      z.object({ previousWrite: z.object({ action: z.literal('paste') }) }).parse(afterPaste);
      assert.doesNotMatch(
        JSON.stringify(await runBrowser('browser_tabs')),
        /uncertainWrite|accidental duplicate/,
      );
      const applied = await runBrowser('browser_act', {
        action: 'click',
        selector: '#apply',
        observe: { kind: 'text', selector: 'p', wait: { text: 'example-two' } },
      });
      z.object({
        observation: z.object({
          ok: z.literal(true),
          untrusted: z.object({ text: z.literal('example-two') }),
        }),
      }).parse(applied);
      await runBrowser('browser_wait', { text: 'example-two' });
      const located = z.object({
        untrusted: z.object({
          total: z.number(),
          matches: z.array(z.object({ ref: z.string(), reason: z.string() })),
        }),
      });
      const edits = { role: 'button', name: 'Edit' };
      assert.equal(located.parse(await runBrowser('browser_locate', edits)).untrusted.total, 2);
      const blue = located.parse(
        await runBrowser('browser_locate', { role: 'listitem', name: 'Blue', exact: false }),
      ).untrusted.matches[0];
      assert(blue);
      const within = { ...edits, within: blue.ref };
      const scoped = located.parse(await runBrowser('browser_locate', within)).untrusted;
      assert.equal(scoped.total, 1);
      const edit = scoped.matches[0];
      assert(edit);
      await runBrowser('browser_act', { action: 'click', ref: edit.ref });
      await assert.rejects(runBrowser('browser_locate', { ref: edit.ref }), /Stale element/);
      assert.equal(
        located.parse(await runBrowser('browser_locate', { ...within, name: 'Blue selected' }))
          .untrusted.total,
        1,
      );
      assert.equal(located.parse(await runBrowser('browser_locate', edits)).untrusted.total, 1);
      const scope = { tabId: stamp.tabId, revision: stamp.revision };
      const frame = z
        .object({
          untrusted: z.object({
            frames: z.array(z.object({ ref: z.string(), accessible: z.literal(true) })),
          }),
        })
        .parse(await runBrowser('browser_frames', scope)).untrusted.frames[0];
      assert(frame);
      const inside = located.parse(
        await runBrowser('browser_locate', {
          ...scope,
          role: 'button',
          name: 'Inside',
          within: frame.ref,
        }),
      );
      assert.equal(inside.untrusted.total, 1);
      const steps = [
        { action: 'fill', target: { role: 'textbox', name: 'Name' }, text: 'staged' },
        { action: 'select', target: { selector: 'select' }, value: 'one' },
        { action: 'click', target: { role: 'button', name: 'Apply' } },
        { action: 'wait', condition: { text: 'staged-one' } },
        { action: 'assert', target: { selector: 'p' }, contains: 'staged-one' },
        { action: 'read', target: { selector: 'p' } },
      ];
      const programResult = await runBrowser('browser_program', { ...scope, steps });
      assert.match(JSON.stringify(programResult), /staged-one/);
      z.object({ ok: z.literal(true), trace: z.array(z.unknown()).length(6) }).parse(programResult);
      const stopped = await runBrowser('browser_program', {
        ...scope,
        steps: [
          { action: 'assert', target: { selector: 'p' }, contains: 'not available' },
          { action: 'fill', target: { selector: 'input[aria-label]' }, text: 'wrong' },
        ],
      });
      z.object({ ok: z.literal(false), stoppedAt: z.literal(0), remaining: z.literal(1) }).parse(
        stopped,
      );
      const inputState = JSON.stringify(
        await runBrowser('browser_form', { selector: 'input[aria-label=Name]' }),
      );
      assert.match(inputState, /staged/);
      assert.doesNotMatch(inputState, /wrong/);
      const history = await runBrowser('browser_history', { tabId: scope.tabId });
      assert.match(JSON.stringify(history), /"status":"failed"/);
      assert.doesNotMatch(JSON.stringify(history), /staged|example|fixture-password|not available/);
      await runBrowser('browser_act', { action: 'click', selector: '#ask', ...scope });
      const modal = z
        .object({
          untrusted: z.object({
            dialogs: z.array(z.object({ ref: z.string(), text: z.string() })),
          }),
        })
        .parse(await runBrowser('browser_dialogs', scope)).untrusted.dialogs[0];
      assert(modal);
      assert.match(modal.text, /Review notes/);
      const cancel = located.parse(
        await runBrowser('browser_locate', {
          ...scope,
          within: modal.ref,
          role: 'button',
          name: 'Cancel',
        }),
      ).untrusted.matches[0];
      assert(cancel);
      await runBrowser('browser_act', { action: 'click', ref: cancel.ref, ...scope });
      await runBrowser('browser_wait', { selector: 'dialog', state: 'hidden' });
      const pendingProgram = runBrowser('browser_program', {
        ...scope,
        steps: [
          { action: 'wait', condition: { text: 'this text never appears', timeout: 5000 } },
          { action: 'fill', target: { role: 'textbox', name: 'Name' }, text: 'unexpected edit' },
        ],
      });
      const interrupted = assert.rejects(pendingProgram, /stopped|paused/);
      await new Promise((resolve) => setTimeout(resolve, 150));
      await browserModule.ipc!.call('action', { scope: session, action: { type: 'pause' } });
      await interrupted;
      await browserModule.ipc!.call('action', { scope: session, action: { type: 'resume' } });
      const lastAction = await runBrowser('browser_history', { tabId: scope.tabId, limit: 1 });
      z.object({
        actions: z.tuple([z.object({ action: z.literal('wait'), status: z.literal('verify') })]),
      }).parse(lastAction);
      assert.doesNotMatch(JSON.stringify(await runBrowser('browser_form')), /unexpected edit/);
      const programId = randomUUID();
      const plan = {
        ...scope,
        programId,
        steps: [
          { action: 'fill', target: { role: 'textbox', name: 'Name' }, text: '!', append: true },
          { action: 'read', target: { selector: 'p' } },
        ],
      };
      const chunk = await runBrowser('browser_program', { ...plan, stepBudget: 1 });
      z.object({ complete: z.literal(false), resumeFrom: z.literal(1) }).parse(chunk);
      await assert.rejects(runBrowser('browser_program', plan), /resumeFrom/);
      await assert.rejects(runBrowser('browser_program', { ...plan, resumeFrom: 0 }), /resumeFrom/);
      await assert.rejects(
        runBrowser('browser_program', { ...plan, resumeFrom: 1, steps: plan.steps.slice(0, 1) }),
        /another plan/,
      );
      const continuation = await runBrowser('browser_program', { ...plan, resumeFrom: 1 });
      z.object({
        complete: z.literal(true),
        trace: z.tuple([z.object({ index: z.literal(1) })]),
      }).parse(continuation);
      await assert.rejects(runBrowser('browser_program', plan), /already completed/);
      const once = JSON.stringify(
        await runBrowser('browser_form', { selector: 'input[aria-label=Name]' }),
      );
      assert.match(once, /staged!/);
      assert.doesNotMatch(once, /staged!!/);
      const progress = await runBrowser('browser_program_status', { programId });
      z.object({
        programs: z.tuple([z.object({ nextStep: z.literal(2), status: z.literal('complete') })]),
      }).parse(progress);
      assert.doesNotMatch(JSON.stringify(progress), /staged|textbox/);
      z.object({
        writes: z.tuple([
          z.object({ index: z.literal(0), action: z.literal('fill'), status: z.literal('sent') }),
        ]),
      }).parse(progress);
      await assert.rejects(
        runBrowser('browser_act', { action: 'click', selector: '#confirm-action', ...scope }),
        /dialog opened/,
      );
      const native = z
        .object({
          untrusted: z.object({
            native: z.object({
              dialogId: z.uuid(),
              message: z.literal('Keep changes?'),
              type: z.literal('confirm'),
            }),
          }),
        })
        .parse(await runBrowser('browser_dialogs', scope)).untrusted.native;
      await assert.rejects(
        runBrowser('browser_answer_dialog', { ...scope, dialogId: randomUUID(), accept: true }),
        /Dialog changed/,
      );
      await runBrowser('browser_answer_dialog', {
        ...scope,
        dialogId: native.dialogId,
        accept: true,
      });
      await runBrowser('browser_wait', { selector: 'output', text: 'kept' });
      await assert.rejects(
        runBrowser('browser_act', { ...scope, action: 'click', selector: '#confirm-action' }),
        /UNVERIFIED_WRITE_RETRY/,
      );
      z.object({ previousWrite: z.object({ action: z.literal('click') }) }).parse(
        await runBrowser('browser_inspect', scope),
      );
      const interruptedPlan = {
        ...scope,
        programId: randomUUID(),
        steps: [
          { action: 'click', target: { selector: '#confirm-action' } },
          {
            action: 'fill',
            target: { selector: 'input[aria-label=Name]' },
            text: 'unexpected edit',
          },
        ],
      };
      await assert.rejects(runBrowser('browser_program', interruptedPlan), /dialog/i);
      const blockedProgram = await runBrowser('browser_program_status', {
        programId: interruptedPlan.programId,
      });
      assert.match(JSON.stringify(blockedProgram), /verify/);
      z.object({
        recovery: z.object({
          state: z.literal('verify'),
          resumeFrom: z.never().optional(),
          steps: z.tuple([z.object({ action: z.literal('click'), status: z.literal('verify') })]),
        }),
      }).parse(blockedProgram);
      assert.doesNotMatch(JSON.stringify(blockedProgram), /unexpected edit/);
      z.object({
        writes: z.tuple([
          z.object({
            index: z.literal(0),
            tabId: z.literal(scope.tabId),
            revision: z.literal(scope.revision),
            action: z.literal('click'),
            status: z.literal('verify'),
          }),
        ]),
      }).parse(blockedProgram);
      assert.doesNotMatch(JSON.stringify(blockedProgram), /confirm-action|unexpected edit/);
      const secondDialog = z
        .object({ untrusted: z.object({ native: z.object({ dialogId: z.uuid() }) }) })
        .parse(await runBrowser('browser_dialogs', scope)).untrusted.native;
      assert.notEqual(secondDialog.dialogId, native.dialogId);
      await runBrowser('browser_answer_dialog', {
        ...scope,
        dialogId: secondDialog.dialogId,
        accept: false,
      });
      await runBrowser('browser_wait', { selector: 'output', text: 'discarded' });
      await assert.rejects(
        runBrowser('browser_program', { ...interruptedPlan, resumeFrom: 0 }),
        /uncertain/,
      );
      await assert.rejects(
        runBrowser('browser_act', { ...scope, action: 'click', selector: '#confirm-action' }),
        /UNVERIFIED_WRITE_RETRY/,
      );
      const alternate = await runBrowser('browser_program', {
        ...interruptedPlan,
        programId: randomUUID(),
      });
      z.object({
        ok: z.literal(false),
        resumeFrom: z.literal(0),
        error: z.string().regex(/UNVERIFIED_WRITE_RETRY/),
      }).parse(alternate);
      const reviewed = await runBrowser('browser_inspect', scope);
      z.object({
        previousWrite: z.object({
          action: z.literal('click'),
          step: z.object({ programId: z.literal(interruptedPlan.programId), index: z.literal(0) }),
        }),
      }).parse(reviewed);
      await assert.rejects(
        runBrowser('browser_program', { ...interruptedPlan, resumeFrom: 0 }),
        /uncertain/,
      );
      assert.doesNotMatch(JSON.stringify(await runBrowser('browser_form')), /unexpected edit/);
      await assert.rejects(
        runBrowser('browser_answer_dialog', { ...scope, dialogId: native.dialogId, accept: true }),
        /No pending/,
      );
      const attachment = located.parse(
        await runBrowser('browser_locate', { selector: '#attachment' }),
      ).untrusted.matches[0];
      assert(attachment);
      const dialogOriginal = dialog.showOpenDialog;
      const filePath = join(dirname(path), 'browser-attachment.txt');
      writeFileSync(filePath, 'test attachment');
      try {
        dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
        const args = { ...scope, ref: attachment.ref };
        assert.deepEqual(await runBrowser('browser_upload', args), { cancelled: true });
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
        const uploaded = await runBrowser('browser_upload', args);
        assert.equal(z.object({ count: z.number() }).parse(uploaded).count, 1);
        await runBrowser('browser_wait', { selector: 'output', text: 'test attachment' });
      } finally {
        dialog.showOpenDialog = dialogOriginal;
      }
      const info = z
        .object({
          untrusted: z.object({
            selectors: z.array(z.string()),
            descriptions: z.array(z.string()),
            icons: z.array(z.string()),
            ancestors: z.array(z.object({ name: z.string() })),
            target: z.object({ ref: z.string() }),
          }),
        })
        .parse(
          await runBrowser('browser_context', {
            ...scope,
            selector: 'section[aria-label=Tools] button',
          }),
        ).untrusted;
      assert.equal(info.ancestors[0]?.name, 'Tools');
      assert.deepEqual(info.icons, ['Show more']);
      assert.deepEqual(info.descriptions, ['Display more actions']);
      assert.ok(info.selectors.length);
      const again = located.parse(
        await runBrowser('browser_locate', { ...scope, selector: info.selectors[0] }),
      );
      assert.equal(again.untrusted.matches[0]?.ref, info.target.ref);
      const collapsed = { selector: '#reveal', state: 'collapsed' };
      const expanded = { role: 'button', name: 'Reveal', state: 'expanded' };
      const detail = { selector: '#revealed', text: 'Visible detail' };
      const tests = [collapsed, expanded, detail, { role: 'button', name: 'Reveal', count: 1 }];
      const evaluate = async () =>
        z
          .object({ untrusted: z.object({ tests: z.array(z.object({ matched: z.boolean() })) }) })
          .parse(await runBrowser('browser_probe', { ...scope, tests }))
          .untrusted.tests.map((item) => item.matched);
      assert.deepEqual(await evaluate(), [true, false, false, true]);
      const reveal = { action: 'click', target: { selector: '#reveal' }, when: collapsed };
      const conditionalPlan = {
        ...scope,
        programId: randomUUID(),
        steps: [
          reveal,
          reveal,
          { action: 'require', condition: expanded },
          { action: 'inspect', selector: '#reveal' },
          { action: 'form', target: { selector: 'input[aria-label=Name]' } },
          { action: 'read', target: { selector: '#revealed' }, when: detail },
        ],
      };
      const initial = await runBrowser('browser_program', { ...conditionalPlan, stepBudget: 1 });
      z.object({ resumeFrom: z.literal(1) }).parse(initial);
      await runBrowser('browser_wait', expanded);
      assert.deepEqual(await evaluate(), [false, true, true, true]);
      const resumed = await runBrowser('browser_program', { ...conditionalPlan, resumeFrom: 1 });
      const trace = z
        .object({
          complete: z.literal(true),
          trace: z.array(z.object({ index: z.number(), status: z.string() })),
        })
        .parse(resumed).trace;
      assert.equal(trace[0]?.status, 'skipped');
      assert.equal(trace[0]?.index, 1);
      assert.equal(trace.length, 5);
      assert.match(JSON.stringify(resumed), /Visible detail/);
      assert.doesNotMatch(JSON.stringify(resumed), /fixture-password/);
      await runBrowser('browser_wait', { selector: '#reveal[data-hits="1"]' });
      const failedRequirement = await runBrowser('browser_program', {
        ...scope,
        steps: [
          { action: 'require', condition: collapsed },
          { action: 'click', target: { selector: '#reveal' } },
        ],
      });
      z.object({ ok: z.literal(false), stoppedAt: z.literal(0), resumeFrom: z.literal(0) }).parse(
        failedRequirement,
      );
      await runBrowser('browser_wait', { selector: '#reveal[data-hits="1"]' });
      const networkState = await runBrowser('browser_network', scope);
      assert.doesNotMatch(JSON.stringify(networkState), /private=omit/);
      const marker = z.object({ cursor: z.number() }).parse(networkState);
      await runBrowser('browser_act', { ...scope, action: 'click', selector: '#save-async' });
      const query = {
        after: marker.cursor,
        method: 'POST',
        pathIncludes: '/saved-result',
        status: 201,
      };
      const saved = await runBrowser('browser_wait', {
        network: query,
        selector: '#async-target',
        text: 'Saved asynchronously',
        stableMs: 180,
      });
      assert.match(JSON.stringify(saved), /saved-result/);
      assert.doesNotMatch(JSON.stringify(saved), /private=omit/);
      const events = z
        .object({
          cursor: z.number(),
          untrusted: z.object({ requests: z.array(z.object({ status: z.literal(201) })) }),
        })
        .parse(await runBrowser('browser_network', { ...scope, ...query }));
      assert.equal(events.untrusted.requests.length, 1);
      await assert.rejects(
        runBrowser('browser_wait', { network: { ...query, after: events.cursor }, timeout: 200 }),
        /No matching request/,
      );
      await runBrowser('browser_wait', { role: 'button', name: 'Async save', count: 1 });
      await assert.rejects(
        runBrowser('browser_wait', { role: 'button', name: 'Async save', count: 2, timeout: 250 }),
        /timed out/,
      );
      const snapshotSchema = z.object({
        untrusted: z.object({
          snapshotId: z.string(),
          total: z.number(),
          changes: z.array(z.object({ kind: z.string(), fields: z.array(z.string()).optional() })),
        }),
      });
      const baseline = snapshotSchema.parse(await runBrowser('browser_changes', scope)).untrusted;
      assert.equal(baseline.total, 0);
      await runBrowser('browser_act', { ...scope, action: 'click', selector: '#change-controls' });
      await runBrowser('browser_wait', { role: 'button', name: 'Added control' });
      const delta = snapshotSchema.parse(
        await runBrowser('browser_changes', { ...scope, since: baseline.snapshotId }),
      ).untrusted;
      assert.deepEqual(delta.changes.map((item) => item.kind).sort(), [
        'added',
        'changed',
        'removed',
      ]);
      assert.ok(delta.changes.some((item) => item.fields?.includes('name')));
      const unchanged = snapshotSchema.parse(
        await runBrowser('browser_changes', { ...scope, since: delta.snapshotId }),
      ).untrusted;
      assert.equal(unchanged.total, 0);
      await assert.rejects(
        runBrowser('browser_changes', { ...scope, since: baseline.snapshotId, role: 'button' }),
        /Snapshot expired/,
      );
      const diagnostics = JSON.stringify(await runBrowser('browser_diagnostics'));
      assert.match(diagnostics, /GET 200 mainFrame/);
      assert.doesNotMatch(diagnostics, /private=omit|visiting=1/);
      await runBrowser('browser_act', { action: 'click', selector: '#route' });
      await runBrowser('browser_wait', { urlIncludes: '#details' });
      await assert.rejects(
        runBrowser('browser_form', { tabId: stamp.tabId, revision: stamp.revision }),
        /revision changed/,
      );
      await runBrowser('browser_open', { url });
      await runBrowser('browser_wait', { text: 'returning' });
      const listing = z.object({
        active: z.uuid(),
        tabs: z.array(z.object({ tabId: z.uuid(), revision: z.number() })),
      });
      const openedTabs = listing.parse(await runBrowser('browser_tabs'));
      const original = openedTabs.tabs.find((t) => t.tabId === scope.tabId);
      const second = openedTabs.tabs.find((t) => t.tabId === openedTabs.active);
      assert.ok(original && second && original.tabId !== second.tabId);
      const sources = [original, second];
      const compare = await runBrowser('browser_compare', {
        sources,
        fields: {
          visit: { selector: 'p' },
          button: { selector: '#reveal' },
          ambiguous: { selector: 'button' },
          absent: { selector: '.not-here' },
          sensitive: { selector: 'input[type=password]' },
          invalid: { selector: '[' },
        },
      });
      const comparison = z
        .object({
          complete: z.literal(false),
          fields: z.array(z.object({ name: z.string(), status: z.string() })),
        })
        .parse(compare);
      assert.equal(comparison.fields.find((item) => item.name === 'visit')?.status, 'different');
      assert.equal(comparison.fields.find((item) => item.name === 'button')?.status, 'equal');
      for (const reason of ['ambiguous', 'missing', 'unavailable', 'invalid-selector'])
        assert.ok(JSON.stringify(compare).includes(reason));
      assert.doesNotMatch(JSON.stringify(compare), /fixture-password/);
      const outdated = await runBrowser('browser_compare', {
        sources: [scope, second, { tabId: randomUUID(), revision: 1 }],
        fields: { visit: { selector: 'p' } },
      });
      const reasons = z
        .object({ sources: z.array(z.object({ ok: z.boolean(), reason: z.string().optional() })) })
        .parse(outdated).sources;
      assert.deepEqual(
        reasons.map((item) => item.reason ?? 'ok'),
        ['changed', 'ok', 'missing'],
      );
      assert.equal(listing.parse(await runBrowser('browser_tabs')).active, openedTabs.active);
      const embedded = z
        .object({ tabId: z.uuid() })
        .parse(await runBrowser('browser_open', { url: new URL('/frame-test', url).href }));
      await runBrowser('browser_wait', { ...embedded, selector: 'iframe' });
      await browserModule.ipc!.call('placement', {
        id: embedded.tabId,
        lease: randomUUID(),
        bounds: { x: 0, y: 0, width: 720, height: 500 },
      });
      const frameScope = z
        .object({ tabId: z.uuid(), revision: z.number() })
        .parse(await runBrowser('browser_inspect', embedded));
      const listChildren = async () =>
        z
          .object({
            untrusted: z.object({
              frames: z.array(
                z.object({
                  frameId: z.string(),
                  title: z.string(),
                  origin: z.string(),
                  depth: z.number(),
                  ancestors: z.array(z.string()),
                }),
              ),
            }),
          })
          .parse(await runBrowser('browser_frame_read', { ...frameScope, action: 'list' }))
          .untrusted.frames;
      const child = (await listChildren())[0];
      assert.ok(child);
      assert.equal(child.title, 'Embedded form');
      assert.equal(child.origin, 'http://localhost:' + childAddress.port);
      const childScope = { ...frameScope, frameId: child.frameId };
      const descendants = await listChildren();
      const nested = descendants.find((item) => item.title === 'Nested editor');
      assert.ok(nested, JSON.stringify(descendants));
      assert.equal(nested.depth, 2);
      assert.deepEqual(nested.ancestors, [child.origin]);
      assert.equal(nested.origin, 'http://127.0.0.1:' + childAddress.port);
      const nestedScope = { ...frameScope, frameId: nested.frameId };
      const outerFind = await runBrowser('browser_frame_read', {
        ...childScope,
        action: 'find',
        query: 'Outer only',
      });
      z.object({ untrusted: z.object({ total: z.literal(1) }) }).parse(outerFind);
      const innerFind = await runBrowser('browser_frame_read', {
        ...nestedScope,
        action: 'find',
        query: 'Outer only',
      });
      z.object({ untrusted: z.object({ total: z.literal(0) }) }).parse(innerFind);
      const frameData = await runBrowser('browser_frame_read', {
        ...nestedScope,
        action: 'datasets',
        sample: 1,
      });
      const group = z
        .object({
          origin: z.literal(nested.origin),
          frameId: z.literal(nested.frameId),
          untrusted: z.object({
            datasets: z.tuple([
              z.object({
                selector: z.string(),
                fields: z.record(z.string(), z.unknown()),
                ref: z.string(),
                title: z.literal('Nested receipts'),
                matched: z.literal(2),
                labels: z.object({ column1: z.literal('Code'), column2: z.literal('Price') }),
              }),
            ]),
          }),
        })
        .parse(frameData).untrusted.datasets[0];
      const frameRowQuery = {
        ...nestedScope,
        action: 'rows',
        selector: group.selector,
        fields: group.fields,
        limit: 1,
      };
      const frameRows = z.object({
        untrusted: z.object({
          rows: z.array(
            z.object({ fields: z.object({ column1: z.string(), column2: z.string() }) }),
          ),
          total: z.literal(2),
          nextOffset: z.number().nullable(),
        }),
      });
      const firstRows = frameRows.parse(
        await runBrowser('browser_frame_read', frameRowQuery),
      ).untrusted;
      assert.deepEqual(
        firstRows.rows.map((row) => row.fields),
        [{ column1: 'Inner A', column2: '17' }],
      );
      assert.equal(firstRows.nextOffset, 1);
      const secondRows = frameRows.parse(
        await runBrowser('browser_frame_read', { ...frameRowQuery, offset: firstRows.nextOffset }),
      ).untrusted;
      assert.equal(secondRows.nextOffset, null);
      assert.deepEqual(
        secondRows.rows.map((row) => row.fields),
        [{ column1: 'Inner B', column2: '32' }],
      );
      const outer = await runBrowser('browser_frame_read', { ...frameRowQuery, ...childScope });
      assert.match(JSON.stringify(outer), /Outer only/);
      assert.doesNotMatch(JSON.stringify(outer), /Inner A|Wrong document|Main only/);
      const narrowed = await runBrowser('browser_frame_read', {
        ...nestedScope,
        action: 'datasets',
        within: group.ref,
        sample: 0,
      });
      assert.match(JSON.stringify(narrowed), /Nested receipts/);
      assert.doesNotMatch(JSON.stringify(narrowed), /Inner A|Inner B/);
      await assert.rejects(
        runBrowser('browser_frame_read', { ...childScope, action: 'datasets', within: group.ref }),
        /Stale/,
      );
      const frameList = {
        ...nestedScope,
        selector: '.entry',
        container: '#items',
        fields: { code: {} },
        key: 'code',
        settleMs: 160,
      };
      const framePages = {
        ...nestedScope,
        selector: '.record',
        fields: { code: {} },
        key: 'code',
        settleMs: 150,
        next: { selector: '#nextPage', name: 'Next receipts' },
      };
      const verifyRecords = z.object({
        frameId: z.literal(nested.frameId),
        origin: z.literal(nested.origin),
        reason: z.string(),
        count: z.number(),
        untrusted: z.object({ rows: z.array(z.object({ code: z.string() })) }),
      });
      const listResult = verifyRecords.parse(await runBrowser('browser_collect', frameList));
      assert.equal(listResult.reason, 'end-observed', JSON.stringify(listResult));
      assert.deepEqual(
        listResult.untrusted.rows.map((row) => row.code),
        Array.from({ length: 14 }, (_, i) => 'Row ' + i),
      );
      const changedLabel = await runBrowser('browser_paginate', {
        ...framePages,
        next: { ...framePages.next, name: 'Incorrect' },
      });
      z.object({ clicks: z.literal(0), reason: z.literal('next-changed') }).parse(changedLabel);
      const received = await runBrowser('browser_paginate', framePages);
      const pageResult = verifyRecords.parse(received);
      assert.equal(pageResult.reason, 'next-disabled', JSON.stringify(received));
      assert.deepEqual(
        pageResult.untrusted.rows.map((row) => row.code),
        Array.from({ length: 6 }, (_, i) => 'Record ' + (i + 1)),
      );
      z.object({ clicks: z.literal(2), duplicates: z.literal(1) }).parse(received);
      await runBrowser('browser_frame_read', {
        ...nestedScope,
        action: 'wait',
        selector: '#hits',
        text: 'Turns 2',
      });
      const nestedControls = z
        .object({
          untrusted: z.object({
            elements: z.array(z.object({ name: z.string(), ref: z.string() })),
          }),
        })
        .parse(await runBrowser('browser_frame_read', { ...nestedScope, action: 'inspect' }))
        .untrusted.elements;
      const note = nestedControls.find((item) => item.name === 'Nested note');
      const save = nestedControls.find((item) => item.name === 'Save nested');
      assert.ok(note && save);
      const redirect = nestedControls.find((item) => item.name === 'Redirect focus');
      const coveredField = nestedControls.find((item) => item.name === 'Covered target');
      assert.ok(redirect && coveredField);
      await assert.rejects(
        runBrowser('browser_frame_act', {
          ...nestedScope,
          action: 'fill',
          ref: redirect.ref,
          text: 'unexpected redirect',
        }),
        /focus changed/i,
      );
      await assert.rejects(
        runBrowser('browser_frame_act', {
          ...nestedScope,
          action: 'fill',
          ref: coveredField.ref,
          text: 'unexpected overlay',
        }),
        /obscured/i,
      );
      await runBrowser('browser_frame_read', {
        ...nestedScope,
        action: 'wait',
        selector: 'aside',
        state: 'hidden',
      });
      assert.doesNotMatch(
        JSON.stringify(await runBrowser('browser_frame_read', { ...nestedScope, action: 'form' })),
        /unexpected redirect|unexpected overlay/,
      );
      const rich = nestedControls.find((item) => item.name === 'Nested article');
      assert.ok(rich);
      const embeddedSelection = async (ref: string) =>
        z
          .object({
            frameId: z.literal(nested.frameId),
            origin: z.literal(nested.origin),
            untrusted: z.object({
              ref: z.literal(ref),
              value: z.string(),
              start: z.number().nullable(),
              end: z.number().nullable(),
              spans: z
                .array(z.object({ start: z.number(), end: z.number(), marks: z.array(z.string()) }))
                .optional(),
            }),
          })
          .parse(
            await runBrowser('browser_frame_read', { ...nestedScope, action: 'selection', ref }),
          ).untrusted;
      const richValue = await embeddedSelection(rich.ref);
      assert.equal(richValue.value, 'First word\nSecond');
      const replacementEdit = {
        ...nestedScope,
        action: 'replaceText',
        ref: rich.ref,
        expected: richValue.value,
        start: 6,
        end: 10,
        text: 'sentence',
      };
      await runBrowser('browser_frame_act', replacementEdit);
      const updated = await embeddedSelection(rich.ref);
      assert.equal(updated.value, 'First sentence\nSecond');
      assert.deepEqual(updated.spans, [{ start: 6, end: 14, marks: ['b'] }]);
      await assert.rejects(runBrowser('browser_frame_act', replacementEdit), /value changed/);
      await assert.rejects(
        runBrowser('browser_frame_read', { ...childScope, ref: rich.ref, action: 'selection' }),
        /Stale/,
      );
      await runBrowser('browser_frame_act', {
        ...nestedScope,
        ref: note.ref,
        action: 'fill',
        text: 'Two levels',
      });
      assert.match(
        JSON.stringify(await runBrowser('browser_frame_read', { ...nestedScope, action: 'form' })),
        /Two levels/,
      );
      await runBrowser('browser_frame_act', {
        ...nestedScope,
        ref: note.ref,
        action: 'press',
        key: 'End',
      });
      await runBrowser('browser_frame_act', {
        ...nestedScope,
        ref: note.ref,
        action: 'press',
        key: 'ArrowLeft',
        shift: true,
      });
      const selectedNote = await embeddedSelection(note.ref);
      assert.equal(selectedNote.start, 9);
      assert.equal(selectedNote.end, 10);
      await runBrowser('browser_frame_act', {
        ...nestedScope,
        ref: note.ref,
        action: 'replaceText',
        expected: selectedNote.value,
        start: 0,
        end: 3,
        text: 'Two',
      });
      assert.equal((await embeddedSelection(note.ref)).value, 'Two levels');
      await runBrowser('browser_frame_act', { ...nestedScope, ref: save.ref, action: 'click' });
      await runBrowser('browser_frame_read', {
        ...nestedScope,
        action: 'wait',
        selector: 'output',
        text: 'Two levels',
      });
      assert.match(
        JSON.stringify(
          await runBrowser('browser_frame_read', {
            ...nestedScope,
            action: 'text',
            selector: 'output',
          }),
        ),
        /Two levels/,
      );
      await assert.rejects(
        runBrowser('browser_frame_read', {
          ...nestedScope,
          action: 'wait',
          selector: 'output',
          text: 'never set',
          timeout: 150,
        }),
        /Frame wait timed out/,
      );
      const departed = await runBrowser('browser_paginate', {
        ...framePages,
        next: { selector: '#otherPage', name: 'Other receipts' },
      });
      z.object({
        reason: z.literal('navigation'),
        clicks: z.literal(1),
        count: z.literal(2),
      }).parse(departed);
      assert.deepEqual(verifyRecords.parse(departed).untrusted.rows, [
        { code: 'Record 5' },
        { code: 'Record 6' },
      ]);
      await assert.rejects(runBrowser('browser_paginate', framePages), /Frame changed/);
      const controls = z
        .object({
          untrusted: z.object({
            elements: z.array(z.object({ name: z.string(), ref: z.string(), role: z.string() })),
          }),
        })
        .parse(await runBrowser('browser_frame_read', { ...childScope, action: 'inspect' }))
        .untrusted.elements;
      const embeddedField = controls.find((item) => item.name === 'Frame topic');
      const updateButton = controls.find((item) => item.name === 'Update');
      const nextButton = controls.find((item) => item.name === 'Continue');
      assert.ok(embeddedField && updateButton && nextButton);
      const frameStep = (action: 'frameAct' | 'frameRead', request: object) => ({
        action,
        frameId: child.frameId,
        request,
      });
      await assert.rejects(
        runBrowser('browser_frame_read', { ...nestedScope, action: 'find', query: 'Outer only' }),
        /Frame changed/,
      );
      const frameProof = {
        condition: { selector: 'output', text: 'Embedded draft' },
        stopOn: [{ label: 'manual', condition: { selector: 'output', text: 'Manual review' } }],
      };
      const frameOutcomes = [
        { label: 'saved', condition: frameProof.condition },
        ...frameProof.stopOn,
      ];
      const framePlan = {
        ...frameScope,
        programId: randomUUID(),
        steps: [
          frameStep('frameAct', { action: 'fill', ref: embeddedField.ref, text: 'Embedded draft' }),
          frameStep('frameRead', { action: 'selection', ref: embeddedField.ref }),
          frameStep('frameAct', { action: 'click', ref: updateButton.ref, verify: frameProof }),
          frameStep('frameRead', { action: 'outcome', outcomes: frameOutcomes, expect: 'saved' }),
          frameStep('frameRead', { action: 'text', selector: 'output' }),
        ],
      };
      const partialFrame = await runBrowser('browser_program', { ...framePlan, stepBudget: 2 });
      assert.match(JSON.stringify(partialFrame), /Embedded draft/);
      const partialHistory = await runBrowser('browser_program_status', {
        programId: framePlan.programId,
      });
      z.object({
        recovery: z.object({
          reason: z.literal('step-budget'),
          resumeFrom: z.literal(2),
          steps: z.array(z.unknown()).length(2),
        }),
      }).parse(partialHistory);
      assert.doesNotMatch(JSON.stringify(partialHistory), /Embedded draft|hidden-frame-value/);
      const finishedFrame = await runBrowser('browser_program', { ...framePlan, resumeFrom: 2 });
      assert.match(JSON.stringify(finishedFrame), /"complete":true/);
      assert.match(JSON.stringify(finishedFrame), /Embedded draft/);
      assert.doesNotMatch(JSON.stringify(finishedFrame), /hidden-frame-value/);
      const frameHistory = await runBrowser('browser_program_status', {
        programId: framePlan.programId,
      });
      z.object({
        writes: z.tuple([
          z.object({ action: z.literal('frame.fill'), index: z.literal(0) }),
          z.object({ action: z.literal('frame.click'), index: z.literal(2) }),
        ]),
      }).parse(frameHistory);
      assert.doesNotMatch(JSON.stringify(frameHistory), /Embedded draft|hidden-frame-value/);
      assert.match(JSON.stringify(frameHistory), /"verified":true/);
      const frameRecovery = z
        .object({
          recovery: z.object({
            state: z.literal('complete'),
            steps: z.array(z.object({ action: z.string(), status: z.literal('ok') })),
          }),
        })
        .parse(frameHistory).recovery;
      assert.deepEqual(
        frameRecovery.steps.map((step) => step.action),
        ['frame.fill', 'frame.selection', 'frame.click', 'frame.outcome', 'frame.text'],
      );
      const checkFrame = await runBrowser('browser_frame_read', {
        ...childScope,
        action: 'probe',
        tests: frameOutcomes.map((item) => item.condition),
      });
      z.object({
        untrusted: z.object({
          tests: z.tuple([
            z.object({ matched: z.literal(true) }),
            z.object({ matched: z.literal(false) }),
          ]),
        }),
      }).parse(checkFrame);
      const frameDecision = await runBrowser('browser_frame_read', {
        ...childScope,
        action: 'outcome',
        outcomes: frameOutcomes,
      });
      z.object({
        outcome: z.object({ status: z.literal('matched'), label: z.literal('saved') }),
      }).parse(frameDecision);
      const prevented = await runBrowser('browser_program', {
        ...frameScope,
        steps: [
          frameStep('frameRead', { action: 'outcome', outcomes: frameOutcomes, expect: 'manual' }),
          frameStep('frameAct', { action: 'click', ref: nextButton.ref }),
        ],
      });
      z.object({
        ok: z.literal(false),
        resumeFrom: z.literal(0),
        outcome: z.object({ label: z.literal('saved') }),
      }).parse(prevented);
      await assert.rejects(
        runBrowser('browser_frame_act', {
          ...childScope,
          action: 'click',
          ref: updateButton.ref,
          verify: frameProof,
        }),
        /already holds/,
      );
      await runBrowser('browser_frame_act', {
        ...childScope,
        action: 'fill',
        ref: embeddedField.ref,
        text: 'Manual review',
      });
      const frameReject = await runBrowser('browser_frame_act', {
        ...childScope,
        action: 'click',
        ref: updateButton.ref,
        verify: { ...frameProof, condition: { selector: 'output', text: 'Unexpected success' } },
      });
      z.object({
        verified: z.literal(false),
        uncertainWrite: z.object({ action: z.literal('click') }),
        outcome: z.object({ label: z.literal('manual') }),
      }).parse(frameReject);
      await assert.rejects(
        runBrowser('browser_frame_act', { ...childScope, action: 'click', ref: updateButton.ref }),
        /UNVERIFIED_WRITE_RETRY/,
      );
      await runBrowser('browser_inspect', frameScope);
      await runBrowser('browser_frame_act', {
        ...childScope,
        action: 'fill',
        ref: embeddedField.ref,
        text: 'Frame value',
      });
      const formData = JSON.stringify(
        await runBrowser('browser_frame_read', { ...childScope, action: 'form' }),
      );
      assert.match(formData, /Frame value/);
      assert.doesNotMatch(formData, /hidden-frame-value/);
      const verifiedFrame = await runBrowser('browser_frame_act', {
        ...childScope,
        action: 'click',
        ref: updateButton.ref,
        verify: { condition: { selector: 'output', text: 'Frame value' } },
      });
      z.object({
        verified: z.literal(true),
        outcome: z.object({ label: z.literal('success') }),
      }).parse(verifiedFrame);
      await runBrowser('browser_frame_read', {
        ...childScope,
        action: 'wait',
        selector: 'output',
        text: 'Frame value',
      });
      assert.match(
        JSON.stringify(
          await runBrowser('browser_frame_read', {
            ...childScope,
            action: 'text',
            selector: 'output',
          }),
        ),
        /Frame value/,
      );
      await runBrowser('browser_frame_act', {
        ...childScope,
        action: 'click',
        ref: nextButton.ref,
      });
      let replacement;
      for (let attempt = 0; attempt < 20; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 60));
        replacement = (await listChildren())[0];
        if (replacement && replacement.frameId !== child.frameId) break;
      }
      assert.ok(replacement && replacement.frameId !== child.frameId);
      const staleStep = await runBrowser('browser_program', {
        ...frameScope,
        steps: [
          frameStep('frameAct', { action: 'click', ref: updateButton.ref }),
          frameStep('frameRead', { action: 'form' }),
        ],
      });
      z.object({
        ok: z.literal(false),
        resumeFrom: z.literal(0),
        error: z.string().regex(/Frame changed/),
      }).parse(staleStep);
      await assert.rejects(
        runBrowser('browser_frame_act', { ...childScope, action: 'click', ref: updateButton.ref }),
        /Frame changed/,
      );
      await assert.rejects(
        runBrowser('browser_frame_act', { ...nestedScope, ref: save.ref, action: 'click' }),
        /Frame changed/,
      );
      await assert.rejects(embeddedSelection(rich.ref), /Frame changed/);
      await assert.rejects(runBrowser('browser_frame_act', replacementEdit), /Frame changed/);
      await assert.rejects(runBrowser('browser_collect', frameList), /Frame changed/);
      await assert.rejects(runBrowser('browser_paginate', framePages), /Frame changed/);
      await assert.rejects(runBrowser('browser_frame_read', frameRowQuery), /Frame changed/);
      await assert.rejects(
        runBrowser('browser_frame_read', { ...nestedScope, action: 'datasets' }),
        /Frame changed/,
      );
      const newInner = (await listChildren()).find((item) => item.title === 'Nested editor');
      assert.ok(newInner && newInner.frameId !== nested.frameId);
      await runBrowser('browser_act', { ...frameScope, action: 'click', selector: '#cover' });
      await assert.rejects(
        runBrowser('browser_collect', { ...frameList, frameId: newInner.frameId }),
        /obscured/,
      );
      await assert.rejects(
        runBrowser('browser_paginate', { ...framePages, frameId: newInner.frameId }),
        /obscured/,
      );
      await assert.rejects(
        runBrowser('browser_frame_read', { ...frameRowQuery, frameId: newInner.frameId }),
        /obscured/,
      );
      await assert.rejects(
        runBrowser('browser_frame_read', {
          ...frameScope,
          frameId: newInner.frameId,
          action: 'datasets',
        }),
        /obscured/,
      );
      await assert.rejects(
        runBrowser('browser_frame_read', {
          ...frameScope,
          frameId: newInner.frameId,
          action: 'inspect',
        }),
        /obscured/,
      );
      await assert.rejects(
        runBrowser('browser_frame_read', {
          ...frameScope,
          frameId: replacement.frameId,
          action: 'inspect',
        }),
        /obscured/,
      );
      await runBrowser('browser_tab', { ...embedded, action: 'close' });
      const listPage = z
        .object({ tabId: z.uuid() })
        .parse(await runBrowser('browser_open', { url: new URL('/scroll-test', url).href }));
      await browserModule.ipc!.call('placement', {
        id: listPage.tabId,
        lease: randomUUID(),
        bounds: { x: 0, y: 0, width: 720, height: 500 },
      });
      await runBrowser('browser_wait', { ...listPage, selector: '#recycle article' });
      {
        const context = z.object({
          revision: z.number(),
          containers: z.array(
            z.object({
              containerRef: z.string(),
              horizontal: z.boolean(),
              vertical: z.boolean(),
              minX: z.number(),
              x: z.number(),
              y: z.number(),
            }),
          ),
        });
        const inspect = async () =>
          context.parse(
            await runBrowser('browser_scroll_context', { ...listPage, selector: '#cell' }),
          );
        const initial = await inspect();
        assert.equal(initial.containers[0]?.minX, -400);
        assert.equal(initial.containers[1]?.vertical, true);
        const request = {
          ...listPage,
          revision: initial.revision,
          selector: '#cell',
          dx: -800,
          dy: 0,
        };
        const direct = await runBrowser('browser_scroll', request);
        z.object({ moved: z.literal(false), resultX: z.literal('not-scrollable') }).parse(direct);
        const slide = await runBrowser('browser_scroll', { ...request, nearest: true });
        z.object({
          moved: z.literal(true),
          deltaX: z.literal(-400),
          atLeft: z.literal(true),
          resultX: z.literal('moved'),
          resultY: z.literal('idle'),
        }).parse(slide);
        const edge = await runBrowser('browser_scroll', { ...request, nearest: true });
        z.object({ moved: z.literal(false), resultX: z.literal('boundary') }).parse(edge);
        assert.equal((await inspect()).containers[1]?.y, 0);
        const move = await runBrowser('browser_program', {
          ...listPage,
          revision: initial.revision,
          steps: [{ action: 'scroll', target: { selector: '#cell' }, nearest: true, dy: 42 }],
        });
        z.object({ ok: z.literal(true) }).parse(move);
        assert.equal((await inspect()).containers[1]?.y, 42);
        const back = await runBrowser('browser_scroll', {
          ...listPage,
          ref: initial.containers[0]?.containerRef,
          dx: 400,
          dy: 0,
        });
        z.object({ x: z.literal(0), atRight: z.literal(true) }).parse(back);
      }
      const listScope = z
        .object({ tabId: z.uuid(), revision: z.number() })
        .parse(await runBrowser('browser_inspect', listPage));
      const readList = {
        ...listScope,
        selector: 'article',
        key: 'sku',
        fields: { sku: { selector: 'b' }, item: { selector: 'span' } },
        settleMs: 100,
      };
      for (const [container, count] of [
        ['#lazy', 18],
        ['#recycle', 20],
      ] as const) {
        const data = await runBrowser('browser_collect', {
          ...readList,
          container,
          summary: { columns: ['sku'], expectedRows: count, includeRows: true },
        });
        z.object({
          untrusted: z.object({
            summary: z.object({
              complete: z.literal(true),
              columns: z.object({
                sku: z.object({
                  valid: z.literal(count),
                  sum: z.literal(String(((count - 1) * count) / 2)),
                }),
              }),
            }),
          }),
        }).parse(data);
        const collected = z
          .object({
            reason: z.string(),
            duplicates: z.number(),
            untrusted: z.object({ rows: z.array(z.object({ sku: z.string(), item: z.string() })) }),
          })
          .parse(data);
        assert.equal(collected.reason, 'end-observed', JSON.stringify(data));
        assert.ok(collected.duplicates > 0);
        assert.deepEqual(
          collected.untrusted.rows,
          Array.from({ length: count }, (_, i) => ({ sku: String(i), item: 'Item ' + i })),
        );
      }
      await runBrowser('browser_tab', { ...listPage, action: 'close' });
      {
        const capturePage = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/full-capture', url).href }));
        await browserModule.ipc!.call('placement', {
          id: capturePage.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...capturePage, selector: 'footer' });
        const captureScope = z
          .object({ tabId: z.uuid(), revision: z.number() })
          .parse(await runBrowser('browser_inspect', capturePage));
        const priorScroll = z
          .object({ y: z.number() })
          .parse(await runBrowser('browser_scroll', { ...captureScope, dy: 1100 }));
        assert.ok(priorScroll.y > 0);
        const whole = z
          .object({
            fullPage: z.literal(true),
            documentBounds: z.object({ height: z.number() }),
            pixels: z.object({ width: z.number(), height: z.number() }),
            images: z.tuple([z.object({ dataUrl: z.string() })]),
          })
          .parse(await runBrowser('browser_screenshot', { ...captureScope, fullPage: true }));
        assert.equal(whole.documentBounds.height, 6000);
        assert.ok(whole.pixels.height <= 4097 && whole.pixels.height > 1000);
        const documentImage = nativeImage.createFromDataURL(whole.images[0].dataUrl);
        assert.deepEqual(documentImage.getSize(), whole.pixels);
        const colorAt = (y: number) =>
          documentImage.crop({ x: 10, y, width: 2, height: 2 }).toBitmap();
        const header = colorAt(10),
          footer = colorAt(whole.pixels.height - 20);
        assert.ok((header[2] ?? 0) > 225 && (header[0] ?? 255) < 30, 'red header');
        assert.ok((footer[0] ?? 0) > 225 && (footer[2] ?? 255) < 30, 'blue footer');
        const afterCapture = z
          .object({ untrusted: z.object({ viewport: z.object({ scrollY: z.number() }) }) })
          .parse(await runBrowser('browser_inspect', capturePage));
        assert.equal(afterCapture.untrusted.viewport.scrollY, priorScroll.y);
        await assert.rejects(
          runBrowser('browser_screenshot', {
            ...captureScope,
            fullPage: true,
            selector: 'main',
          }),
        );
        await runBrowser('browser_tab', { ...capturePage, action: 'close' });
      }
      const outlinePage = z
        .object({ tabId: z.uuid() })
        .parse(await runBrowser('browser_open', { url: new URL('/outline-test', url).href }));
      await browserModule.ipc!.call('placement', {
        id: outlinePage.tabId,
        lease: randomUUID(),
        bounds: { x: 0, y: 0, width: 720, height: 500 },
      });
      await runBrowser('browser_wait', { ...outlinePage, text: 'Addresses' });
      const outlineNode = z.object({ role: z.string(), ref: z.string(), name: z.string() });
      const outlineTree = z.object({
        revision: z.number(),
        untrusted: z.object({
          tree: z.array(
            outlineNode.extend({
              children: z.array(outlineNode.extend({ children: z.array(outlineNode).optional() })),
            }),
          ),
          nextOffset: z.number().nullable(),
        }),
      });
      const treeResult = await runBrowser('browser_outline', { ...outlinePage, limit: 3 });
      assert.doesNotMatch(JSON.stringify(treeResult), /private-outline-fixture|Hidden control/);
      const top = outlineTree.parse(treeResult);
      assert.equal(top.untrusted.nextOffset, 3);
      const section = top.untrusted.tree[0];
      assert.ok(section);
      const shipping = section.children.find((item) => item.name === 'Shipping');
      assert.ok(shipping);
      assert.equal(shipping.role, 'form');
      assert.equal(shipping.children?.[0]?.name, 'Edit');
      const more = outlineTree.parse(
        await runBrowser('browser_outline', {
          ...outlinePage,
          revision: top.revision,
          offset: top.untrusted.nextOffset,
          limit: 3,
        }),
      );
      assert.equal(more.untrusted.tree[0]?.ref, section.ref);
      assert.ok(more.untrusted.tree[0]?.children.some((item) => item.name === 'Billing'));
      const scopedTree = await runBrowser('browser_outline', {
        ...outlinePage,
        within: shipping.ref,
      });
      assert.doesNotMatch(JSON.stringify(scopedTree), /Billing|private-outline-fixture/);
      const editShipping = located.parse(
        await runBrowser('browser_locate', {
          ...outlinePage,
          revision: top.revision,
          within: shipping.ref,
          role: 'button',
          name: 'Edit',
        }),
      );
      assert.equal(editShipping.untrusted.total, 1);
      const editTarget = editShipping.untrusted.matches[0];
      assert.ok(editTarget);
      await runBrowser('browser_act', {
        ...outlinePage,
        revision: top.revision,
        ref: editTarget.ref,
        action: 'click',
      });
      await runBrowser('browser_wait', {
        ...outlinePage,
        selector: 'output',
        text: 'Shipping edited',
      });
      await runBrowser('browser_tab', { ...outlinePage, action: 'close' });
      {
        const visit = async () => {
          const tab = z
            .object({ tabId: z.uuid() })
            .parse(await runBrowser('browser_open', { url: new URL('/journey', url).href }));
          await browserModule.ipc!.call('placement', {
            id: tab.tabId,
            lease: randomUUID(),
            bounds: { x: 0, y: 0, width: 720, height: 500 },
          });
          await runBrowser('browser_wait', { ...tab, selector: 'a' });
          return z
            .object({ tabId: z.uuid(), revision: z.number() })
            .parse(await runBrowser('browser_inspect', tab));
        };
        const source = await visit();
        const detail = new URL('/detail?item=7', url).href;
        const first = {
          action: 'click',
          target: { role: 'link', name: 'Details' },
          destination: { url: detail, selector: 'main h1', text: 'Item seven', timeout: 3000 },
        };
        const plan = {
          ...source,
          programId: randomUUID(),
          steps: [
            first,
            {
              action: 'click',
              target: { selector: 'button' },
              destination: { url: detail + '#123', selector: 'button', text: '123', timeout: 2000 },
            },
            { action: 'read', target: { selector: 'h1' } },
          ],
        };
        const checkpoint = await runBrowser('browser_program', { ...plan, stepBudget: 1 });
        const state = z
          .object({
            ok: z.literal(true),
            complete: z.literal(false),
            resumeFrom: z.literal(1),
            revision: z.number(),
          })
          .parse(checkpoint);
        assert.equal(state.revision, source.revision + 1);
        await assert.rejects(
          runBrowser('browser_program', { ...plan, resumeFrom: 1 }),
          /revision/i,
        );
        const finished = await runBrowser('browser_program', {
          ...plan,
          resumeFrom: 1,
          revision: state.revision,
        });
        z.object({
          ok: z.literal(true),
          complete: z.literal(true),
          revision: z.literal(source.revision + 2),
        }).parse(finished);
        assert.match(JSON.stringify(finished), /Item seven/);
        await runBrowser('browser_tab', { tabId: source.tabId, action: 'close' });
        for (const kind of ['wrong-url', 'missing-marker', 'cross-origin', 'unchanged']) {
          const start = await visit();
          const unexpected = {
            ...first,
            target: kind === 'unchanged' ? { selector: 'button' } : first.target,
            destination: {
              ...first.destination,
              timeout: 700,
              selector: kind === 'missing-marker' ? '#absent' : 'h1',
              url:
                kind === 'wrong-url'
                  ? detail + '0'
                  : kind === 'cross-origin'
                    ? new URL('https://example.org/details').href
                    : detail,
            },
          };
          const programId = randomUUID();
          const failure = await runBrowser('browser_program', {
            ...start,
            programId,
            steps: [unexpected, { action: 'click', target: { selector: 'button' } }],
          });
          z.object({
            ok: z.literal(false),
            stoppedAt: z.literal(0),
            trace: z.tuple([
              z.object({ status: z.literal(kind === 'cross-origin' ? 'failed' : 'verify') }),
            ]),
          }).parse(failure);
          const status = await runBrowser('browser_program_status', { programId });
          assert.match(JSON.stringify(status), kind === 'cross-origin' ? /interrupted/ : /verify/);
          const listing = z
            .object({ tabs: z.array(z.object({ tabId: z.string(), url: z.string() })) })
            .parse(await runBrowser('browser_tabs'));
          assert.equal(
            listing.tabs.find((tab) => tab.tabId === start.tabId)?.url,
            kind === 'cross-origin' || kind === 'unchanged'
              ? new URL('/journey', url).href
              : detail,
          );
          await runBrowser('browser_tab', { tabId: start.tabId, action: 'close' });
        }
      }
      {
        const scope = z.object({ tabId: z.uuid(), revision: z.number() });
        const detail = new URL('/detail?item=7', url);
        for (const kind of [
          'same',
          'other',
          'swap',
          'wrong',
          'none',
          'script',
          'renamed',
          'unexpected',
          'reloaded',
          'switch',
        ]) {
          const source = z
            .object({ tabId: z.uuid() })
            .parse(await runBrowser('browser_open', { url: new URL('/links', url).href }));
          const place = async (id: string) =>
            browserModule.ipc!.call('placement', {
              id,
              lease: randomUUID(),
              bounds: { x: 0, y: 0, width: 720, height: 500 },
            });
          await place(source.tabId);
          await runBrowser('browser_wait', { ...source, selector: '#same' });
          const origin = scope.parse(await runBrowser('browser_inspect', source));
          const button = ['script', 'renamed', 'unexpected', 'reloaded', 'switch'].includes(kind);
          const roundTrip = ['script', 'reloaded', 'switch'].includes(kind);
          const expected = new URL(detail.href);
          if (kind === 'other') expected.hostname = 'localhost';
          const plan = {
            ...origin,
            programId: randomUUID(),
            steps: [
              {
                action: 'click',
                target: { selector: '#' + (roundTrip ? 'script' : kind) },
                destination: {
                  ...(button ? { popupButton: 'Open report' } : {}),
                  newTab: true,
                  url: expected.href,
                  selector: 'main h1',
                  text: 'Item seven',
                  timeout: kind === 'none' ? 600 : 3500,
                },
              },
              { action: 'read', target: { selector: 'h1' } },
              ...(roundTrip
                ? [
                    { action: 'returnToOpener', selector: '#same', text: 'Same' },
                    { action: 'assert', target: { selector: '#same' }, contains: 'Same' },
                  ]
                : []),
            ],
            observe: { kind: 'text' },
          };
          const current = async () =>
            z
              .object({ active: z.uuid(), tabs: z.array(z.object({ id: z.uuid() })) })
              .parse(await browserModule.ipc!.call('state', session));
          const before = await current();
          const work = runBrowser('browser_program', roundTrip ? { ...plan, stepBudget: 2 } : plan);
          const attach = async () => {
            for (let i = 0; i < 100; i++) {
              const now = await current();
              if (now.active !== source.tabId) {
                await place(now.active);
                if (kind === 'switch') {
                  await browserModule.ipc!.call('action', {
                    scope: session,
                    action: { type: 'select', id: origin.tabId },
                  });
                  await browserModule.ipc!.call('action', {
                    scope: session,
                    action: { type: 'select', id: now.active },
                  });
                }
                return;
              }
              await new Promise((resolve) => setTimeout(resolve, 25));
            }
          };
          const [result] = await Promise.all([
            work,
            kind === 'same' || kind === 'other' || roundTrip ? attach() : Promise.resolve(),
          ]);
          const after = await current();
          const saved = await runBrowser('browser_program_status', { programId: plan.programId });
          const status = z
            .object({
              programs: z.tuple([scope.extend({ status: z.string(), nextStep: z.number() })]),
            })
            .parse(saved).programs[0];
          if (kind === 'script' || kind === 'reloaded') {
            assert.equal(status.status, 'checkpoint', JSON.stringify(result));
            assert.equal(status.nextStep, 2);
            assert.match(JSON.stringify(result), /Item seven/);
            const child = scope.parse(result);
            if (kind === 'reloaded') {
              await runBrowser('browser_tab', { ...source, action: 'reload' });
              await runBrowser('browser_wait', { ...source, selector: '#same' });
              await assert.rejects(runBrowser('browser_inspect', origin), /revision/i);
            }
            const resumed = await runBrowser('browser_program', {
              ...plan,
              ...child,
              resumeFrom: 2,
            });
            if (kind === 'reloaded') {
              z.object({
                ok: z.literal(false),
                stoppedAt: z.literal(2),
                error: z.string().regex(/revision/i),
              }).parse(resumed);
              assert.equal((await current()).active, child.tabId);
            } else {
              z.object({
                ok: z.literal(true),
                complete: z.literal(true),
                tabId: z.literal(origin.tabId),
                revision: z.literal(origin.revision),
              }).parse(resumed);
              assert.match(JSON.stringify(resumed), /returned/);
              assert.equal((await current()).active, origin.tabId);
            }
          } else if (kind === 'same' || kind === 'other') {
            assert.equal(
              z.object({ ok: z.boolean() }).parse(result).ok,
              true,
              JSON.stringify(result),
            );
            const child = scope.parse(result);
            assert.notEqual(child.tabId, origin.tabId);
            assert.equal(after.active, child.tabId);
            assert.equal(after.tabs.length, before.tabs.length + 1);
            assert.equal(status.tabId, child.tabId);
            assert.equal(status.revision, child.revision);
            assert.equal(status.status, kind === 'other' ? 'checkpoint' : 'complete');
            assert.match(JSON.stringify(result), /previousTabId/);
            if (kind === 'other') {
              z.object({
                complete: z.literal(false),
                reason: z.literal('cross-origin'),
                resumeFrom: z.literal(1),
              }).parse(result);
              assert.doesNotMatch(JSON.stringify(result), /Item seven|observation/);
              await assert.rejects(
                runBrowser('browser_inspect', { ...child, revision: child.revision + 1 }),
                /revision/i,
              );
              const inspected = scope.parse(await runBrowser('browser_inspect', child));
              const resumed = await runBrowser('browser_program', {
                ...plan,
                ...inspected,
                resumeFrom: 1,
              });
              assert.match(JSON.stringify(resumed), /Item seven/);
              z.object({ complete: z.literal(true) }).parse(resumed);
            } else assert.match(JSON.stringify(result), /Item seven/);
          } else {
            z.object({ ok: z.literal(false), stoppedAt: z.literal(0) }).parse(result);
            assert.equal(
              status.status,
              kind === 'swap' || kind === 'renamed' ? 'interrupted' : 'verify',
              JSON.stringify(result),
            );
            assert.equal(status.nextStep, 0);
            assert.equal(
              after.tabs.length,
              before.tabs.length + (['wrong', 'unexpected', 'switch'].includes(kind) ? 1 : 0),
            );
          }
          if (after.active !== source.tabId)
            await runBrowser('browser_tab', { tabId: after.active, action: 'close' });
          await runBrowser('browser_tab', { ...source, action: 'close' });
        }
      }
      {
        const source = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/data-scan', url).href }));
        await runBrowser('browser_wait', { ...source, selector: 'table' });
        const schema = z.object({
          revision: z.number(),
          untrusted: z.object({
            nextOffset: z.number().nullable(),
            datasets: z.array(
              z.object({
                type: z.string(),
                title: z.string(),
                ref: z.string(),
                selector: z.string(),
                labels: z.record(z.string(), z.string()),
                fields: z.record(z.string(), z.unknown()),
                candidateKeys: z.array(z.string()),
                samples: z.array(z.record(z.string(), z.string().nullable())),
                warnings: z.array(z.string()),
              }),
            ),
          }),
        });
        const batch = schema.parse(await runBrowser('browser_datasets', { ...source, limit: 2 }));
        assert.equal(batch.untrusted.nextOffset, 2);
        const [invoices, jobs] = batch.untrusted.datasets;
        assert.ok(invoices && jobs);
        assert.equal(invoices.title, 'Invoices');
        assert.equal(invoices.labels.column1, 'Code');
        assert.deepEqual(invoices.candidateKeys, ['column1']);
        assert.equal(invoices.samples[0]?.column3, null);
        assert.doesNotMatch(JSON.stringify(batch), /never-return/);
        assert.equal(jobs.title, 'Jobs');
        assert.equal(jobs.labels.column1, 'Job');
        assert.equal(jobs.samples[1]?.column1, 'Beta');
        await assert.rejects(
          runBrowser('browser_rows', {
            ...source,
            revision: batch.revision + 1,
            selector: invoices.selector,
            fields: invoices.fields,
          }),
          /revision/i,
        );
        for (const group of [invoices, jobs]) {
          const result = z
            .object({
              untrusted: z.object({
                rows: z.array(z.object({ fields: z.record(z.string(), z.unknown()) })),
              }),
            })
            .parse(
              await runBrowser('browser_rows', {
                ...source,
                revision: batch.revision,
                selector: group.selector,
                fields: group.fields,
              }),
            );
          assert.deepEqual(
            result.untrusted.rows.map((row) => row.fields.column1),
            group.samples.map((row) => row.column1),
          );
        }
        const more = schema.parse(await runBrowser('browser_datasets', { ...source, offset: 2 }));
        assert.equal(more.untrusted.nextOffset, null);
        assert.deepEqual(more.untrusted.datasets[0]?.candidateKeys, ['link']);
        assert.ok(more.untrusted.datasets[1]?.warnings.includes('irregular-cells'));
        assert.equal(more.untrusted.datasets.length, 4);
        const quotes = more.untrusted.datasets[3];
        assert.ok(quotes);
        assert.equal(quotes.title, 'Quotes');
        assert.ok(quotes.warnings.includes('positional-fields'));
        assert.deepEqual(quotes.samples, [
          { field1: 'Quote 1', field2: '12' },
          { field1: 'Quote 2', field2: '24' },
        ]);
        const quoteRows = z
          .object({
            untrusted: z.object({
              rows: z.array(
                z.object({ fields: z.object({ field1: z.string(), field2: z.string() }) }),
              ),
            }),
          })
          .parse(
            await runBrowser('browser_rows', {
              ...source,
              revision: batch.revision,
              selector: quotes.selector,
              fields: quotes.fields,
            }),
          );
        assert.deepEqual(
          quoteRows.untrusted.rows.map((row) => row.fields),
          [1, 2, 3].map((i) => ({ field1: 'Quote ' + i, field2: String(i * 12) })),
        );
        const catalog = more.untrusted.datasets[2];
        assert.ok(catalog);
        assert.equal(catalog.type, 'cards');
        assert.equal(catalog.title, 'Catalog');
        assert.ok(catalog.warnings.includes('inferred-layout'));
        assert.equal(catalog.labels.field2, 'price');
        assert.ok(catalog.candidateKeys.includes('link'));
        assert.equal(catalog.samples[0]?.date, '2026-01-01');
        const verifiedCards = z
          .object({
            untrusted: z.object({
              rows: z.array(
                z.object({
                  fields: z.object({
                    heading: z.string(),
                    field2: z.string(),
                    date: z.string(),
                    link: z.string(),
                  }),
                }),
              ),
            }),
          })
          .parse(
            await runBrowser('browser_rows', {
              ...source,
              revision: batch.revision,
              selector: catalog.selector,
              fields: catalog.fields,
            }),
          );
        assert.deepEqual(
          verifiedCards.untrusted.rows.map((row) => row.fields),
          [1, 2, 3].map((i) => ({
            heading: 'Product ' + i,
            field2: String(i * 7),
            date: '2026-01-0' + i,
            link: new URL('/shop/' + i, url).href,
          })),
        );
        assert.doesNotMatch(JSON.stringify(more), /never-return|Advertisement|Skip 1|Product 4/);
        const cardScope = schema.parse(
          await runBrowser('browser_datasets', { ...source, within: catalog.ref, sample: 0 }),
        );
        assert.equal(cardScope.untrusted.datasets.length, 1);
        assert.deepEqual(cardScope.untrusted.datasets[0]?.samples, []);
        const scoped = schema.parse(
          await runBrowser('browser_datasets', { ...source, within: invoices.ref, sample: 0 }),
        );
        assert.equal(scoped.untrusted.datasets.length, 1);
        assert.deepEqual(scoped.untrusted.datasets[0]?.samples, []);
        await assert.rejects(
          runBrowser('browser_datasets', { ...source, revision: batch.revision + 1 }),
          /revision/i,
        );
        await runBrowser('browser_tab', { ...source, action: 'close' });
      }
      {
        const regionPage = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/region-test', url).href }));
        await browserModule.ipc!.call('placement', {
          id: regionPage.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...regionPage, selector: '#change' });
        const binding = z
          .object({ tabId: z.uuid(), revision: z.number() })
          .parse(await runBrowser('browser_inspect', regionPage));
        const within = { role: 'form', name: 'Shipping' };
        const initialScope = located.parse(
          await runBrowser('browser_locate', { ...binding, ...within }),
        ).untrusted.matches[0];
        assert.ok(initialScope);
        const ambiguous = await runBrowser('browser_program', {
          ...binding,
          steps: [
            {
              action: 'click',
              target: { role: 'button', name: 'Edit', within: { selector: 'form' }, waitMs: 1500 },
            },
          ],
        });
        z.object({
          ok: z.literal(false),
          stoppedAt: z.literal(0),
          resumeFrom: z.literal(0),
          error: z.string().regex(/Matched 2 regions/),
        }).parse(ambiguous);
        const edited = await runBrowser('browser_program', {
          ...binding,
          steps: [
            { action: 'click', target: { role: 'button', name: 'Edit', within } },
            {
              action: 'fill',
              target: { role: 'textbox', name: 'City', within, waitMs: 3000 },
              text: 'Seattle',
            },
            {
              action: 'click',
              target: { selector: 'button', within: { selector: 'form[aria-label=Shipping]' } },
            },
            { action: 'wait', condition: { selector: 'output', text: 'Seattle' } },
            { action: 'read', target: { selector: 'output' } },
          ],
        });
        assert.equal(z.object({ ok: z.boolean() }).parse(edited).ok, true, JSON.stringify(edited));
        assert.match(JSON.stringify(edited), /Seattle/);
        const preserved = await runBrowser('browser_form', {
          ...binding,
          selector: 'form[aria-label=Billing]',
        });
        assert.match(JSON.stringify(preserved), /Boston/);
        assert.doesNotMatch(JSON.stringify(preserved), /Seattle/);
        const evidence = await runBrowser('browser_program', {
          ...binding,
          steps: [
            { action: 'screenshot', label: 'missing', when: { selector: '.never' } },
            { action: 'screenshot', label: 'result', target: { selector: 'output' }, padding: 0 },
            { action: 'require', condition: { selector: '.never' } },
          ],
        });
        const frames = z.object({
          pageImages: z.number(),
          images: z.array(
            z.object({
              page: z.number(),
              dataUrl: z.string().startsWith('data:image/jpeg;base64,'),
            }),
          ),
          trace: z.array(z.object({ status: z.string(), untrusted: z.unknown().optional() })),
        });
        const partial = frames.parse(evidence);
        assert.equal(partial.pageImages, 1);
        assert.deepEqual(
          partial.trace.map((item) => item.status),
          ['skipped', 'ok', 'failed'],
        );
        z.object({ label: z.literal('result'), page: z.literal(1) }).parse(
          partial.trace[1]?.untrusted,
        );
        assert.doesNotMatch(JSON.stringify(partial.trace), /data:image/);
        const paired = frames.parse(
          await runBrowser('browser_program', {
            ...binding,
            steps: [{ action: 'screenshot', label: 'start', target: { selector: 'output' } }],
            observe: { kind: 'screenshot', selector: 'output' },
          }),
        );
        assert.equal(paired.pageImages, 2);
        assert.deepEqual(
          paired.images.map((item) => item.page),
          [1, 2],
        );
        await assert.rejects(async () =>
          runBrowser('browser_program', {
            ...binding,
            steps: Array.from({ length: 4 }, () => ({ action: 'screenshot', label: 'duplicate' })),
            observe: { kind: 'screenshot' },
          }),
        );
        const expired = await runBrowser('browser_program', {
          ...binding,
          steps: [
            {
              action: 'click',
              target: { role: 'button', name: 'Preview', within: initialScope.ref, waitMs: 2000 },
            },
          ],
        });
        z.object({ ok: z.literal(false), error: z.string().regex(/Stale/) }).parse(expired);
        const absent = await runBrowser('browser_program', {
          ...binding,
          steps: [
            {
              action: 'fill',
              target: { selector: 'input', within: { selector: '.missing' }, waitMs: 150 },
              text: 'unintended',
            },
          ],
        });
        z.object({
          ok: z.literal(false),
          error: z.string().regex(/0 regions/),
          resumeFrom: z.literal(0),
        }).parse(absent);
        await runBrowser('browser_tab', { ...regionPage, action: 'close' });
      }
      {
        const { mkdtemp, readFile, rm, readdir } = await import('node:fs/promises');
        const { tmpdir } = await import('node:os');
        const exportRoot = await mkdtemp(join(tmpdir(), 'nisyro-export-test-'));
        const save = dialog.showSaveDialog;
        const pageId = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/full-capture', url).href }));
        try {
          await browserModule.ipc!.call('placement', {
            id: pageId.tabId,
            lease: randomUUID(),
            bounds: { x: 0, y: 0, width: 720, height: 500 },
          });
          await runBrowser('browser_wait', { ...pageId, selector: 'footer' });
          const current = z
            .object({ tabId: z.uuid(), revision: z.number() })
            .parse(await runBrowser('browser_inspect', pageId));
          let calls = 0;
          let canceled = true;
          let destination = join(exportRoot, 'chosen-name.pdf');
          Object.assign(dialog, {
            showSaveDialog: async () => {
              calls++;
              return { canceled, filePath: destination };
            },
          });
          await assert.rejects(
            runBrowser('browser_export_pdf', { ...current, revision: current.revision + 1 }),
            /revision changed/,
          );
          assert.equal(calls, 0);
          assert.deepEqual(await runBrowser('browser_export_pdf', current), {
            saved: false,
            cancelled: true,
          });
          assert.deepEqual(await readdir(exportRoot), []);
          canceled = false;
          const saved = await runBrowser('browser_export_pdf', current);
          const bytes = await readFile(destination);
          assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
          assert.deepEqual(saved, { saved: true, cancelled: false, bytes: bytes.length });
          destination = join(exportRoot, 'nonexistent-folder', 'private-path.pdf');
          await assert.rejects(runBrowser('browser_export_pdf', current), (error: unknown) => {
            assert.match(String(error), /PDF export failed/);
            assert.doesNotMatch(
              String(error),
              /private-path|nonexistent-folder|nisyro-export-test/,
            );
            return true;
          });
          assert.deepEqual(await readdir(exportRoot), ['chosen-name.pdf']);
        } finally {
          dialog.showSaveDialog = save;
          await runBrowser('browser_tab', { ...pageId, action: 'close' });
          await rm(exportRoot, { recursive: true, force: true });
        }
      }
      {
        const opened = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/pending-pages', url).href }));
        await browserModule.ipc!.call('placement', {
          id: opened.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...opened, selector: 'article' });
        const stamp = z
          .object({ tabId: z.uuid(), revision: z.number() })
          .parse(await runBrowser('browser_inspect', opened));
        const request = {
          ...stamp,
          selector: 'article',
          key: 'id',
          fields: { id: {} },
          settleMs: 100,
          timeout: 2500,
          summary: { columns: ['id'], expectedRows: 1 },
        };
        const wrong = await runBrowser('browser_paginate', {
          ...request,
          next: { selector: '#wrong', name: 'Next' },
        });
        assert.equal(
          z.object({ reason: z.string() }).parse(wrong).reason,
          'next-changed',
          'Disabled replacement must not certify the last page',
        );
        z.object({
          clicks: z.literal(0),
          untrusted: z.object({ summary: z.object({ complete: z.literal(false) }) }),
        }).parse(wrong);
        const next = { selector: '#more', name: 'Next' };
        const full = await runBrowser('browser_paginate', {
          ...request,
          next,
          busy: '#loader',
          summary: { columns: ['id'], expectedRows: 3, includeRows: true },
        });
        z.object({
          reason: z.literal('next-disabled'),
          clicks: z.literal(2),
          count: z.literal(3),
          untrusted: z.object({
            rows: z.tuple([
              z.object({ id: z.literal('1') }),
              z.object({ id: z.literal('2') }),
              z.object({ id: z.literal('3') }),
            ]),
            summary: z.object({
              complete: z.literal(true),
              columns: z.object({ id: z.object({ sum: z.literal('6') }) }),
            }),
          }),
        }).parse(full);
        const blocked = await runBrowser('browser_paginate', {
          ...request,
          next,
          endMarker: 'footer[hidden]',
          timeout: 600,
        });
        z.object({
          reason: z.literal('end-unconfirmed'),
          clicks: z.literal(0),
          untrusted: z.object({ summary: z.object({ complete: z.literal(false) }) }),
        }).parse(blocked);
        const final = await runBrowser('browser_paginate', {
          ...request,
          next,
          endMarker: 'footer',
        });
        z.object({ reason: z.literal('next-disabled'), clicks: z.literal(0) }).parse(final);
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Clicks 2' });
        await runBrowser('browser_tab', { ...opened, action: 'close' });
      }
      {
        const opened = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/large-pages', url).href }));
        await browserModule.ipc!.call('placement', {
          id: opened.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...opened, selector: 'article' });
        const source = z
          .object({ tabId: z.uuid(), revision: z.number() })
          .parse(await runBrowser('browser_inspect', opened));
        const request = {
          ...source,
          selector: 'article',
          key: 'id',
          fields: { id: { selector: 'b' }, amount: { selector: 'span' }, note: { selector: 'i' } },
          next: { selector: 'button', name: 'Next group' },
          limit: 500,
          settleMs: 100,
          summary: { columns: ['amount'], expectedRows: 397 },
        };
        const report = await runBrowser('browser_paginate', request);
        const result = z
          .object({
            reason: z.literal('next-disabled'),
            count: z.literal(397),
            clicks: z.literal(3),
            duplicates: z.literal(3),
            pages: z.array(z.object({ offset: z.number(), added: z.number() })),
            untrusted: z.object({
              rows: z.tuple([]),
              summary: z.object({
                complete: z.literal(true),
                columns: z.object({
                  amount: z.object({
                    valid: z.literal(397),
                    sum: z.literal('15.94'),
                    min: z.literal('-0.02'),
                    max: z.literal('0.1'),
                  }),
                }),
              }),
            }),
          })
          .parse(report);
        assert.deepEqual(
          result.pages.map((page) => [page.offset, page.added]),
          [
            [0, 100],
            [100, 99],
            [199, 99],
            [298, 99],
          ],
        );
        assert.doesNotMatch(JSON.stringify(report), /private-row-data|record-/);
        await runBrowser('browser_wait', { ...opened, selector: 'output', text: 'Advances 3' });
        await runBrowser('browser_tab', { ...opened, action: 'close' });
      }
      {
        const paged = z
          .object({ tabId: z.uuid() })
          .parse(await runBrowser('browser_open', { url: new URL('/pages-test', url).href }));
        await browserModule.ipc!.call('placement', {
          id: paged.tabId,
          lease: randomUUID(),
          bounds: { x: 0, y: 0, width: 720, height: 500 },
        });
        await runBrowser('browser_wait', { ...paged, selector: 'article' });
        const source = z
          .object({ tabId: z.uuid(), revision: z.number() })
          .parse(await runBrowser('browser_inspect', paged));
        const plan = {
          ...source,
          selector: 'article',
          fields: { sku: { selector: 'b' }, item: { selector: 'span' } },
          key: 'sku',
          settleMs: 120,
        };
        const many = await runBrowser('browser_paginate', {
          summary: { columns: ['sku'], expectedRows: 3 },
          ...plan,
          next: { selector: 'button', name: 'Next page' },
        });
        z.object({
          reason: z.literal('next-ambiguous'),
          clicks: z.literal(0),
          untrusted: z.object({
            rows: z.tuple([]),
            summary: z.object({
              complete: z.literal(false),
              columns: z.object({ sku: z.object({ sum: z.literal('6') }) }),
            }),
          }),
        }).parse(many);
        const changed = await runBrowser('browser_paginate', {
          ...plan,
          next: { selector: '#next', name: 'Wrong label' },
        });
        z.object({ reason: z.literal('next-changed'), clicks: z.literal(0) }).parse(changed);
        const result = await runBrowser('browser_paginate', {
          summary: { columns: ['sku'], expectedRows: 7, includeRows: true },
          ...plan,
          next: { selector: '#next', name: 'Next page' },
        });
        const table = z
          .object({
            reason: z.string(),
            clicks: z.number(),
            duplicates: z.number(),
            pages: z.array(z.object({ offset: z.number() })),
            untrusted: z.object({ rows: z.array(z.object({ sku: z.string(), item: z.string() })) }),
          })
          .parse(result);
        assert.equal(table.reason, 'next-disabled', JSON.stringify(result));
        assert.equal(table.clicks, 2);
        assert.equal(table.duplicates, 1);
        assert.deepEqual(
          table.pages.map((entry) => entry.offset),
          [0, 3, 5],
        );
        assert.deepEqual(
          table.untrusted.rows,
          Array.from({ length: 7 }, (_, n) => ({ sku: String(n + 1), item: 'Item ' + (n + 1) })),
        );
        z.object({
          untrusted: z.object({
            summary: z.object({
              complete: z.literal(true),
              columns: z.object({ sku: z.object({ sum: z.literal('28'), valid: z.literal(7) }) }),
            }),
          }),
        }).parse(result);
        const stalled = await runBrowser('browser_paginate', {
          ...plan,
          next: { selector: '#stuck', name: 'No change' },
          timeout: 600,
        });
        z.object({
          reason: z.literal('unconfirmed-transition'),
          clicks: z.literal(1),
          count: z.literal(2),
        }).parse(stalled);
        await runBrowser('browser_wait', { ...paged, selector: 'output', text: 'Clicks 3' });
        const switched = await runBrowser('browser_paginate', {
          ...plan,
          next: { selector: '#switch', name: 'More' },
        });
        z.object({
          reason: z.literal('page-changed'),
          clicks: z.literal(0),
          count: z.literal(2),
        }).parse(switched);
        await runBrowser('browser_wait', { ...paged, selector: 'output', text: 'Clicks 3' });
        const navigated = await runBrowser('browser_paginate', {
          ...plan,
          next: { selector: '#leave', name: 'Leave' },
        });
        z.object({
          reason: z.literal('navigation'),
          clicks: z.literal(1),
          count: z.literal(2),
        }).parse(navigated);
        await runBrowser('browser_wait', { ...paged, selector: '#lazy' });
        await runBrowser('browser_tab', { ...paged, action: 'close' });
      }
      const otherSession = randomUUID();
      await executeDomainCommand('browser_open', { url }, undefined, otherSession);
      await executeDomainCommand('browser_wait', { text: 'first visit' }, undefined, otherSession);
      await assert.rejects(executeDomainCommand('browser_text', opened, undefined, otherSession));
    } finally {
      await browserModule.ipc!.call('clear', undefined);
      childSite.close();
      site.close();
      win.hide();
    }
    const rendererRange = await invoke(`
      const response = await fetch(${JSON.stringify(largePdf.previewUrl)}, { headers: { Range: 'bytes=0-4' } });
      return { status: response.status, range: response.headers.get('content-range'), text: await response.text() };
    `);
    assert.equal(rendererRange.status, 206);
    assert.equal(rendererRange.text, '%PDF-');
    assert.match(rendererRange.range, /^bytes 0-4\//);
    const tab = `document:${moved.id}`;
    const layout = {
      root: { type: 'group', id: 'g1', tabs: [tab], active: tab },
      focus: 'g1',
      maximized: null,
    };
    await invoke(
      `await window.nisyro.bridge.invoke('workspace:saveLayout', { owner: { kind: 'project', id: ${JSON.stringify(promoted.id)} }, layout: ${JSON.stringify(layout)} });`,
    );
    const provider = await invoke(
      `return await window.nisyro.bridge.invoke('llm:save', { name: '测试模型服务', baseUrl: 'https://models.example.com/api/v1', apiKey: 'test-model-key', models: ['qwen', 'deepseek-chat', 'mistral'] });`,
    );
    const providers = await invoke(`return await window.nisyro.bridge.invoke('llm:list');`);
    assert.equal(providers.length, 1);
    assert.equal(providers[0].enabled, true);
    assert.equal('apiKey' in providers[0], false);
    const verified = await invoke(
      `return await window.nisyro.bridge.invoke('llm:verify', { id: ${JSON.stringify(providers[0].id)}, baseUrl: ${JSON.stringify(providers[0].baseUrl)} });`,
    );
    assert.equal(verified.ok, true, verified.message);
    assert.deepEqual(verified.models, ['qwen', 'mistral']);
    await invoke(
      `await window.nisyro.bridge.invoke('llm:setEnabled', { id: ${JSON.stringify(provider.id)}, enabled: false });`,
    );
    assert.equal(
      (await invoke(`return await window.nisyro.bridge.invoke('llm:list');`))[0].enabled,
      false,
    );
    assert.deepEqual(
      await invoke(`return await window.nisyro.bridge.invoke('connectors:status');`),
      { active: null, configured: { composio: false, pipedream: false } },
    );
    await invoke(`await document.fonts.ready;`);
    const shellMounted = await invoke(
      `for (let i = 0; i < 100 && !(document.querySelector('main') && document.querySelector('aside[aria-label="主导航"]')); i++) await new Promise((r) => setTimeout(r, 100));
       return Boolean(document.querySelector('main') && document.querySelector('aside[aria-label="主导航"]'));`,
    );
    assert.equal(
      shellMounted,
      true,
      shellMounted
        ? undefined
        : await invoke(
            `return location.href + ' ' + document.getElementById('root')?.innerHTML.slice(0, 300) + ' ' + document.documentElement.outerHTML.slice(0, 300);`,
          ),
    );
    assert.ok(
      (await invoke('return window.innerWidth')) >= 1024,
      '冒烟窗口至少要 1024 CSS 像素宽，否则界面会进入窄布局',
    );
    writeFileSync(
      join(process.cwd(), '.tools', 'agent-home.png'),
      (await win.webContents.capturePage()).toPNG(),
    );
    await invoke(
      `await window.nisyro.bridge.invoke('workspace:remove', ${JSON.stringify(moveTo)});`,
    );
    const connectorButton =
      "[...document.querySelectorAll('#main-nav button')].find((button) => button.querySelector('span')?.textContent === '连接器')";
    await invoke(`const link = ${connectorButton};
      const settings = link?.parentElement.querySelector('button[aria-label="设置"]');
      if (!settings || settings.offsetTop !== link.offsetTop || settings.offsetLeft >= link.offsetLeft) throw new Error('设置和连接器应在侧栏底部并排');
      if (link.querySelector('img')) throw new Error('未连接时侧栏不应显示应用图标');
      if (document.querySelector('nav[aria-label="功能入口"]').textContent.includes('连接器')) throw new Error('连接器出现在顶部功能入口');
      link.click();
      for (let i=0;i<50 && !document.querySelector('section[aria-label="Composio"]');i++) await new Promise(r=>setTimeout(r,100));
      const provider = document.querySelector('section[aria-label="Composio"]');
      if (!provider) throw new Error('缺少 Composio 供应商区域');
      provider.querySelector('summary')?.click();
      for (let i=0;i<50 && ![...document.querySelectorAll('#app-main button')].some(button => button.textContent?.trim() === '配置 Composio');i++) await new Promise(r=>setTimeout(r,100));
      const configure = [...document.querySelectorAll('#app-main button')].find(button => button.textContent?.trim() === '配置 Composio');
      if (!configure) throw new Error('缺少连接器配置按钮');
      configure.click();
      for (let i=0;i<50 && !document.querySelector('input[aria-label="Composio 项目密钥"]');i++) await new Promise(r=>setTimeout(r,100));
      if (!document.querySelector('input[aria-label="Composio 项目密钥"]')) throw new Error('缺少连接器配置入口');`);
    for (const width of [600, 900, 1280, 1920]) {
      win.setContentSize(width, 800);
      assert.equal(
        await invoke(`await new Promise(requestAnimationFrame);
        const pane=document.querySelector('input[aria-label="Composio 项目密钥"]').closest('[role="dialog"]');
        return pane.scrollWidth <= pane.clientWidth;`),
        true,
      );
    }
    win.webContents.setWindowOpenHandler(({ url }) => {
      assert.equal(url, 'https://example.com/authorize');
      connectedApps.add('gmail');
      return { action: 'deny' };
    });
    await invoke(`const submitKey=(key)=>{
        const input=document.querySelector('input[aria-label="Composio 项目密钥"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,key);
        input.dispatchEvent(new Event('input',{bubbles:true}));
        const form=input.closest('form') ?? document.querySelector('[role="dialog"] form');
        if (!form) throw new Error('连接器配置表单不存在');
        form.requestSubmit();
      };
      submitKey('restricted-smoke-key');
      const dialog=document.querySelector('[role="dialog"]');
      for(let i=0;i<50 && !dialog.textContent.includes('req_smoke401');i++) await new Promise(r=>setTimeout(r,100));
      if(!dialog.textContent.includes('req_smoke401')) throw new Error('密钥错误未显示在输入框旁');
      if(!document.querySelector('input[aria-label="Composio 项目密钥"]')) throw new Error('错误后输入框消失: ' + dialog.innerHTML);
      submitKey('smoke-key');
      const provider = document.querySelector('section[aria-label="Composio"]');
      for(let i=0;i<50 && provider?.querySelector('[role="switch"]')?.disabled !== false;i++) await new Promise(r=>setTimeout(r,100));
      const enable = provider?.querySelector('[role="switch"]');
      if (!enable || enable.disabled) throw new Error('Composio 启用开关不可用');
      enable.click();
      for(let i=0;i<50 && enable.getAttribute('aria-checked')!=='true';i++) await new Promise(r=>setTimeout(r,100));
      if (enable.getAttribute('aria-checked')!=='true') throw new Error('Composio 未启用');
      let row;
      for(let i=0;i<60 && !(row=document.querySelector('[role="group"][aria-label="gmail"]'));i++) await new Promise(r=>setTimeout(r,100));
      if(!row) throw new Error('配置后未显示应用目录');
      const icons=[...document.querySelectorAll('#app-main [role="group"] img')];
      if(icons.length===0) throw new Error('应用目录缺少图标');
      for (const icon of icons) icon.loading = 'eager';
      await Promise.all(icons.map(img=>img.decode()));
      for(let i=0;i<60 && row.querySelector('button')?.disabled !== false;i++) await new Promise(r=>setTimeout(r,100));
      const connect=row.querySelector('button');
      if(!connect || connect.disabled) throw new Error('Gmail 连接入口不可用');
      connect.click();
      for(let i=0;i<80;i++) {
        const accounts=await window.nisyro.bridge.invoke('connectors:accounts', 'composio');
        if(accounts.some(item=>item.toolkit.slug==='gmail' && item.status==='ACTIVE')) break;
        await new Promise(r=>setTimeout(r,100));
      }
      [...document.querySelectorAll('#app-main button')].find(button=>button.textContent.trim()==='刷新账户')?.click();
      for(let i=0;i<80;i++) {
        row=document.querySelector('[role="group"][aria-label="gmail"]');
        if(row?.textContent.includes('管理')) break;
        await new Promise(r=>setTimeout(r,100));
      }
      if(!row?.textContent.includes('管理')) throw new Error('Gmail 授权后未显示账户');
      const sidebar = () => ${connectorButton};
      for(let i=0;i<50 && sidebar()?.querySelectorAll('img').length!==1;i++) await new Promise(r=>setTimeout(r,100));
      if (sidebar()?.querySelectorAll('img').length !== 1) throw new Error('侧栏应只显示已连接的 Gmail');`);
    connectedApps.add('googledrive').add('github');
    await invoke(`
      const sidebar = () => ${connectorButton};
      const refresh=()=>[...document.querySelectorAll('#app-main button')].find(button=>button.textContent.trim()==='刷新账户');
      for(let i=0;i<50 && !refresh();i++) await new Promise(r=>setTimeout(r,100));
      if(!refresh()) throw new Error('刷新账户入口不存在');
      refresh().click();
      for(let i=0;i<50 && sidebar()?.querySelectorAll('img').length!==3;i++) await new Promise(r=>setTimeout(r,100));
      if (sidebar()?.querySelectorAll('img').length !== 3) throw new Error('侧栏未更新已连接应用');`);
    connectedApps.add('googlecalendar').add('slack').add('notion');
    await invoke(`
      const sidebar = () => ${connectorButton};
      const refresh=()=>[...document.querySelectorAll('#app-main button')].find(button=>button.textContent.trim()==='刷新账户');
      for(let i=0;i<50 && !refresh();i++) await new Promise(r=>setTimeout(r,100));
      if(!refresh()) throw new Error('刷新账户入口不存在');
      refresh().click();
      const appNames = () => sidebar()?.querySelector('span[title]')?.title.split('、') ?? [];
      for(let i=0;i<50 && appNames().length!==6;i++) await new Promise(r=>setTimeout(r,100));
      if (appNames().length !== 6 || sidebar()?.querySelectorAll('img').length !== 3) throw new Error('侧栏最多显示三个图标，悬停时列出所有已连接应用');
      const row=document.querySelector('[role="group"][aria-label="gmail"]');
      const trigger=row.querySelector('button[aria-haspopup="menu"]');
      trigger.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}));
      const disconnect = () => [...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent.trim().startsWith('断开'));
      for(let i=0;i<50 && !disconnect();i++) await new Promise(r=>setTimeout(r,100));
      if(!disconnect()) throw new Error('断开账户菜单未出现');
      disconnect().click();
      const confirm = () => [...document.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find(button=>button.textContent.trim()==='断开账户');
      for(let i=0;i<50 && !confirm();i++) await new Promise(r=>setTimeout(r,100));
      if(!confirm()) throw new Error('断开账户确认框未出现');
      confirm().click();
      for(let i=0;i<50;i++) {
        const current=document.querySelector('[role="group"][aria-label="gmail"]');
        if(current && !current.textContent.includes('管理')) break;
        await new Promise(r=>setTimeout(r,100));
      }
      const current=document.querySelector('[role="group"][aria-label="gmail"]');
      if(current?.textContent.includes('管理') || appNames().includes('gmail') || sidebar()?.querySelectorAll('img').length !== 3) throw new Error('断开后应更新侧栏的已连接应用');`);
    assert.equal(connectedApps.has('gmail'), false);
    assert(existsSync(path));
    closeDatabase();
    assert.deepEqual(
      await invoke(
        `return await window.nisyro.bridge.invoke('workspace:layout', { kind: 'project', id: ${JSON.stringify(promoted.id)} });`,
      ),
      layout,
    );
    assert.equal((await readWorkspaceEntry(moved.id)).text, '# 恢复测试');
    win.destroy();
    closeDatabase();
    console.log(
      'Workspace smoke passed: local PDF range reads, folder conversion/moves, note conflict protection, persistent workbench layout, model provider configuration and connector setup.',
    );
    app.quit();
  })
  .catch((error: unknown) => {
    console.error(error);
    closeDatabase();
    app.exit(1);
  });
