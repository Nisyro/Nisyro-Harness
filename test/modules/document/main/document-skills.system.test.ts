import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { skillPage } from '../../../../src/core/agent/sandbox/skill-pages';

function metadata(name: string) {
  return `---\nname: ${name}\ndescription: "Original ${name}"\nlicense: LICENSE.txt\n---\n`;
}

const body = `# Overview

${'Detailed instructions. '.repeat(160)}

## Edit

See [reference](reference.md).

~~~python
print("example")
~~~
`;

const mocks = vi.hoisted(() => ({ hash: vi.fn(), digest: '', fetch: vi.fn(), directory: '' }));
vi.mock('node:crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:crypto')>()),
  hash: mocks.hash,
  createHash: () => ({
    update() {
      return this;
    },
    digest: () => mocks.digest,
  }),
}));
vi.mock('../../../../src/core/capabilities/skills', () => ({
  builtinSkillsDirectory: () => mocks.directory,
}));

let root: string;
let archive: Uint8Array;
let installer: typeof import('../../../../src/modules/document/main/document-skills');

beforeEach(async () => {
  vi.resetModules();
  root = mkdtempSync(join(tmpdir(), 'nisyro-document-skills-test-'));
  const { hash } = await vi.importActual<typeof import('node:crypto')>('node:crypto');
  mocks.hash.mockReset().mockImplementation(hash);
  mocks.directory = join(root, 'installed');
  mocks.digest = '062674b4487dead9dd9b4a3689129bed7fe967d5e63a688672cbb34f2d8758d8';
  const prefix = 'skills-c82f95bc9d46711013adb11f692bcd915f559ce0';
  for (const name of ['docx', 'pptx', 'xlsx', 'pdf']) {
    const directory = join(root, prefix, 'skills', name);
    mkdirSync(join(directory, 'scripts'), { recursive: true });
    writeFileSync(join(directory, 'SKILL.md'), metadata(name) + '\n' + body);
    writeFileSync(join(directory, 'LICENSE.txt'), 'license');
    writeFileSync(join(directory, 'scripts', 'resource.bin'), new Uint8Array([0, 128, 255]));
  }
  writeFileSync(join(root, prefix, 'THIRD_PARTY_NOTICES.md'), 'notices');
  execFileSync('tar', ['-czf', 'fixture.tar.gz', prefix], { cwd: root, windowsHide: true });
  archive = readFileSync(join(root, 'fixture.tar.gz'));
  mocks.fetch.mockReset().mockImplementation(async () => new Response(new Uint8Array(archive)));
  const { provideTestHostPorts } = await import('../../../core/host-mock');
  provideTestHostPorts({ paths: { temp: () => root }, network: { fetch: mocks.fetch } });
  installer = await import('../../../../src/modules/document/main/document-skills');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

it('installs all four complete skills and retains readiness after restart', async () => {
  const first = installer.installDocumentSkills();
  expect(installer.installDocumentSkills()).toBe(first);
  await first;
  for (const name of installer.DOCUMENT_SKILLS) {
    const directory = join(mocks.directory, name);
    expect(readFileSync(join(directory, 'scripts', 'resource.bin'))).toEqual(
      Buffer.from([0, 128, 255]),
    );
    const original = metadata(name) + '\n' + body;
    const entry = readFileSync(join(directory, 'SKILL.md'), 'utf8');
    if (name === 'pdf') expect(entry).toBe(original);
    else {
      expect(readFileSync(join(directory, 'UPSTREAM.md'), 'utf8')).toBe(original);
      expect(entry.startsWith(metadata(name))).toBe(true);
      const firstPage = JSON.parse(skillPage(entry, {}, 4096).text).text;
      for (const tool of ['office_read', 'office_render', 'office_check'])
        expect(firstPage).toContain(tool);
      expect(firstPage).toContain('file.' + name);
      expect(firstPage).not.toContain(name + '_edit');
      const notes = entry.slice(metadata(name).length, -body.length);
      const longHeader = metadata(name).replace('Original', 'X'.repeat(950));
      const limited = JSON.parse(skillPage(longHeader + notes + body, {}, 4096).text);
      expect(limited.text).toContain(notes.trim());
      expect(entry.endsWith('\n' + body)).toBe(true);
      const outline = JSON.parse(skillPage(entry, { outline: true }, 4096).text);
      expect(outline.headings[0].title).toContain('Nisyro');
      const edit = outline.headings.find((heading: { title: string }) => heading.title === 'Edit');
      const page = skillPage(entry, { section: edit.line, revision: outline.revision }, 4096);
      expect(JSON.parse(page.text).text).toBe(body.slice(body.indexOf('## Edit')));
    }
    expect(readFileSync(join(directory, 'LICENSE.txt'), 'utf8')).toBe('license');
    expect(readFileSync(join(directory, 'THIRD_PARTY_NOTICES.md'), 'utf8')).toBe('notices');
  }
  vi.resetModules();
  const restarted = await import('../../../../src/modules/document/main/document-skills');
  expect(restarted.documentSkillsDependency().status).toBe('ready');
  await restarted.installDocumentSkills();
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
});

it('rejects an unverified download and allows a retry', async () => {
  mocks.digest = 'wrong';
  await expect(installer.installDocumentSkills()).rejects.toThrow('校验失败');
  expect(existsSync(mocks.directory)).toBe(false);
  mocks.digest = '062674b4487dead9dd9b4a3689129bed7fe967d5e63a688672cbb34f2d8758d8';
  await installer.installDocumentSkills();
  expect(installer.documentSkillsDependency().status).toBe('ready');
});

it('leaves existing skills intact when a name conflicts', async () => {
  mkdirSync(join(mocks.directory, 'docx'), { recursive: true });
  writeFileSync(join(mocks.directory, 'docx', 'SKILL.md'), 'user content');
  await expect(installer.installDocumentSkills()).rejects.toThrow('目录已存在');
  expect(readFileSync(join(mocks.directory, 'docx', 'SKILL.md'), 'utf8')).toBe('user content');
  expect(existsSync(join(mocks.directory, 'pdf'))).toBe(false);
});

it('cancels without publishing skills and permits installation afterwards', async () => {
  const first = installer.installDocumentSkills();
  installer.cancelDocumentSkillsInstallation();
  await first;
  expect(installer.documentSkillsDependency().status).toBe('missing');
  expect(existsSync(mocks.directory)).toBe(false);
  await installer.installDocumentSkills();
  expect(installer.documentSkillsDependency().status).toBe('ready');
});

it('upgrades only unmodified entries from the pinned pack without another download', async () => {
  await installer.installDocumentSkills();
  const path = (name: string, file = 'SKILL.md') => join(mocks.directory, name, file);
  const original = readFileSync(path('pptx', 'UPSTREAM.md'));
  const guide = readFileSync(path('pptx'));
  writeFileSync(path('pptx'), original);
  rmSync(path('pptx', 'UPSTREAM.md'));
  writeFileSync(path('docx'), 'custom instructions');
  rmSync(path('docx', 'UPSTREAM.md'));
  writeFileSync(path('xlsx', 'SOURCE.txt'), 'unmanaged');
  writeFileSync(path('xlsx'), 'other source');
  const { hash } = await vi.importActual<typeof import('node:crypto')>('node:crypto');
  mocks.hash.mockImplementation((algorithm: string, bytes: Buffer | string) =>
    Buffer.isBuffer(bytes) && bytes.equals(original)
      ? '598c981d93f2173b251f86a4bc94e9fb4e4f5ddaa314ba2dd4eca24b7a07808e'
      : hash(algorithm, bytes),
  );
  installer.upgradeDocumentSkills();
  installer.upgradeDocumentSkills();
  expect(readFileSync(path('pptx'))).toEqual(guide);
  expect(readFileSync(path('pptx', 'UPSTREAM.md'))).toEqual(original);
  expect(readFileSync(path('docx'), 'utf8')).toBe('custom instructions');
  expect(existsSync(path('docx', 'UPSTREAM.md'))).toBe(false);
  expect(readFileSync(path('xlsx'), 'utf8')).toBe('other source');
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
});

it('refreshes a previous generated guide while preserving a user edit', async () => {
  await installer.installDocumentSkills();
  const path = join(mocks.directory, 'xlsx', 'SKILL.md');
  const expected = readFileSync(path);
  const { hash } = await vi.importActual<typeof import('node:crypto')>('node:crypto');
  const original = readFileSync(join(mocks.directory, 'xlsx', 'UPSTREAM.md'));
  mocks.hash.mockImplementation((algorithm: string, bytes: Buffer | string) =>
    Buffer.isBuffer(bytes) && bytes.equals(original)
      ? 'f32b1c2b5d5d31e02964df110d6489613d9345f86830c118cfe24159d8448ce6'
      : hash(algorithm, bytes),
  );
  writeFileSync(path, 'older guide');
  writeFileSync(join(mocks.directory, 'xlsx', 'NISYRO.sha256'), hash('sha256', 'older guide'));
  installer.upgradeDocumentSkills();
  expect(readFileSync(path)).toEqual(expected);
  expect(readFileSync(path, 'utf8')).toContain(body);
  installer.upgradeDocumentSkills();
  expect(readFileSync(path)).toEqual(expected);
  writeFileSync(path, 'custom guide');
  installer.upgradeDocumentSkills();
  expect(readFileSync(path, 'utf8')).toBe('custom guide');
});

it('does not promote an altered backup into the active instructions', async () => {
  await installer.installDocumentSkills();
  const directory = join(mocks.directory, 'docx');
  const path = join(directory, 'SKILL.md');
  const { hash } = await vi.importActual<typeof import('node:crypto')>('node:crypto');
  writeFileSync(path, 'older guide');
  writeFileSync(join(directory, 'NISYRO.sha256'), hash('sha256', 'older guide'));
  writeFileSync(join(directory, 'UPSTREAM.md'), metadata('docx') + 'modified instructions');
  installer.upgradeDocumentSkills();
  expect(readFileSync(path, 'utf8')).toBe('older guide');
});
