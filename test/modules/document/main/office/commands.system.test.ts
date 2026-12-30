import { hash, randomUUID } from 'node:crypto';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import docx from '../../../../../src/modules/document/main/templates/welcome-docx.base64?raw';
import { provideTestHostPorts } from '../../../../core/host-mock';
import { officeDomain } from '../../../../../src/modules/document/main/office/commands';
import { runOfficeJob } from '../../../../../src/modules/document/main/office/engine';
import { processOffice } from '../../../../../src/modules/document/main/office/client';
import { permissionGates } from '../../../../../src/core/agent/permissions/policy';
import { registerCommandDomain } from '../../../../../src/core/capabilities/commands';
import { executeDomainCommand } from '../../../../../src/core/capabilities/command-dispatch';

const state = vi.hoisted(() => ({ mode: 'auto-approval' }));
vi.mock('../../../../../src/core/agent/session/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/core/agent/session/store')>()),
  row: (id: string) => ({ id, project_id: null }),
  readPermissionMode: () => state.mode,
}));
vi.mock('../../../../../src/core/capabilities/skills', () => ({
  effectiveDisabledSkills: () => new Set(['document-reading']),
}));
vi.mock('../../../../../src/modules/workspace', () => ({ workspaceFilePath: vi.fn() }));
vi.mock('../../../../../src/modules/document/main/office/client', () => ({
  processOffice: vi.fn(),
}));

const id = randomUUID();
const path = '文档.docx';
let root: string;
let folder: string;
let file: string;
const call = (command: string, input: object) =>
  executeDomainCommand(command, input, undefined, id);
vi.mock('../../../../../src/modules/document/main/office/raster', () => ({
  rasterize: vi.fn(async ({ pages }: { pages: number[] }) => ({
    images: pages.map((page) => ({
      page,
      width: 800,
      height: 600,
      dataUrl: 'data:image/png;base64,AAAA',
    })),
  })),
  rasterizeMedia: vi.fn(async ({ media }: { media: { path: string }[] }) => ({
    totalPages: media.length,
    images: media.map((item, i) => ({
      page: i + 1,
      label: item.path,
      width: 100,
      height: 100,
      dataUrl: 'data:image/png;base64,AAAA',
    })),
  })),
  readPdfDocument: vi.fn(
    async ({ input }: { input: { outline: boolean; page?: number; part?: string } }) => ({
      scope: input.outline ? 'PDF bookmarks.' : 'PDF text.',
      pages: 3,
      items: [
        {
          id: input.outline ? 'outline1' : 'page' + (input.page ?? 1),
          text: input.outline ? 'Chapter 1' : input.part === 'fields' ? 'name: Tx' : 'Hello PDF',
          ...(input.outline ? { level: 1 } : { page: input.page ?? 1 }),
        },
      ],
      total: 1,
      nextOffset: null,
    }),
  ),
  checkPdfDocument: vi.fn(async () => ({
    opened: true,
    pages: 3,
    hasTextLayer: true,
    sampledPages: 3,
    sampledTextCharacters: 120,
    outlineCount: 1,
    fillableFieldCount: 2,
    metadata: { Title: 'Sample' },
    warnings: [],
  })),
}));
registerCommandDomain(officeDomain);

beforeEach(() => {
  state.mode = 'auto-approval';
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'nisyro-office-commands-')));
  folder = join(root, 'chat-share', id);
  file = join(folder, path);
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, Buffer.from(docx, 'base64'));
  provideTestHostPorts({ paths: { storage: () => root, temp: () => root } });
  vi.mocked(processOffice).mockReset().mockImplementation(runOfficeJob);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('exposes exactly three read-only commands even in plan mode without MinerU', async () => {
  state.mode = 'plan';
  const result = await call('help', { domain: 'office', view: 'summary' });
  expect(Object.keys(officeDomain.commands).sort()).toEqual([
    'office_check',
    'office_read',
    'office_render',
  ]);
  for (const [name, command] of Object.entries(officeDomain.commands)) {
    expect(JSON.stringify(result)).toContain(name);
    expect(z.toJSONSchema(command.schema, { io: 'input' }).properties).toHaveProperty('path');
    expect(permissionGates.domainCommand('plan', command.effect)).toBe('never');
    await expect(call(name, { path, output: 'copy.docx' })).rejects.toThrow();
  }
  await expect(call('office_render', { path })).resolves.toMatchObject({
    pageImages: [{ page: 1 }],
  });
});

it('pins a snapshot for reading, checking and rendering without writing files', async () => {
  const bytes = readFileSync(file);
  const revision = hash('sha256', bytes);
  await expect(call('office_read', { path, limit: 1 })).resolves.toMatchObject({
    revision,
    nextOffset: 1,
  });
  await expect(call('office_check', { path, revision })).resolves.toMatchObject({ opened: true });
  await expect(call('office_render', { path, revision, page: 1 })).resolves.toMatchObject({
    revision,
    path: file,
    images: [{ page: 1 }],
  });
  expect(readFileSync(file)).toEqual(bytes);
  expect(readdirSync(folder)).toEqual([path]);
  writeFileSync(file, 'changed');
  await expect(call('office_render', { path, revision })).rejects.toMatchObject({
    code: 'VERSION_CONFLICT',
  });
});

it('routes uploaded PDFs directly to the renderer and keeps the requested order', async () => {
  const dir = join(root, 'chat-sessions', id, 'uploads');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'upload.pdf');
  writeFileSync(path, '%PDF');
  await expect(call('office_render', { path, pages: [3, 1] })).resolves.toMatchObject({
    pageImages: [
      { page: 3, width: 800, height: 600 },
      { page: 1, width: 800, height: 600 },
    ],
    images: [{ page: 3 }, { page: 1 }],
  });
  expect(processOffice).not.toHaveBeenCalled();
  expect(readFileSync(path, 'utf8')).toBe('%PDF');
  await expect(call('office_read', { path, page: 2 })).resolves.toMatchObject({
    format: 'pdf',
    pages: 3,
    items: [{ id: 'page2', page: 2, text: 'Hello PDF' }],
  });
  await expect(call('office_read', { path, outline: true })).resolves.toMatchObject({
    format: 'pdf',
    items: [{ id: 'outline1', level: 1, text: 'Chapter 1' }],
  });
  await expect(call('office_check', { path })).resolves.toMatchObject({
    format: 'pdf',
    opened: true,
    pages: 3,
    hasTextLayer: true,
    fillableFieldCount: 2,
  });
  await expect(call('office_read', { path, outline: true, page: 1 })).rejects.toThrow('Omit page');
  await expect(call('office_read', { path, slide: 1 })).rejects.toThrow('slide');
  await expect(call('office_render', { path, sheet: 'abc' })).rejects.toThrow('sheet');
  await expect(call('office_read', { path: file, page: 1 })).rejects.toThrow('PDF');
});

it('rejects unsupported extensions, unscoped sessions, links, sensitive and outside paths', async () => {
  await expect(officeDomain.commands.office_render.execute({ path })).rejects.toThrow('session');
  for (const invalid of [join(root, 'outside.docx'), '.git/data.docx', 'data.docm']) {
    await expect(call('office_render', { path: invalid })).rejects.toThrow();
  }
  linkSync(file, join(folder, 'link.docx'));
  await expect(call('office_render', { path })).rejects.toThrow(/regular files|links/);
  expect(processOffice).not.toHaveBeenCalled();
});

it('accepts extended template extensions like .dotx and supports office_read(part=package)', async () => {
  const dotx = join(folder, 'template.dotx');
  writeFileSync(dotx, Buffer.from(docx, 'base64'));
  await expect(
    call('office_read', { path: 'template.dotx', part: 'package' }),
  ).resolves.toMatchObject({
    format: 'docx',
    extension: 'dotx',
  });
});

it('propagates cancellation into a running worker before starting the renderer', async () => {
  const controller = new AbortController();
  vi.mocked(processOffice).mockImplementationOnce(async (_, signal) => {
    expect(signal).toBe(controller.signal);
    controller.abort(new Error('stopped'));
    return { report: {}, drawings: [] };
  });
  await expect(
    executeDomainCommand('office_render', { path }, undefined, id, undefined, controller.signal),
  ).rejects.toThrow('stopped');
});
