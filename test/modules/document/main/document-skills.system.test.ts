import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadPi } from '../../../../src/core/agent/pi';
import { skillPage } from '../../../../src/core/agent/sandbox/skill-pages';
import { skillSizeLimit } from '../../../../src/core/agent/turn/assembly/skill-read';
import type { SqlDatabase } from '../../../../src/core/ports';

const emptyDb: SqlDatabase = {
  prepare: () => ({ run: () => undefined, get: () => undefined, all: () => [] }),
  exec: () => undefined,
  transaction: (fn) => fn,
};

const fetchMock = vi.fn();
const removeSecretMock = vi.fn(async () => undefined);

const requiredTechniques: Record<string, string[]> = {
  docx: [
    'docx-js',
    'ShadingType.CLEAR',
    'PositionalTab',
    'WidthType.DXA',
    '<w:delText>',
    'commentsExtended.xml',
  ],
  pptx: [
    'pptxgenjs',
    'Structured decks',
    'Color Palettes',
    'Typography',
    'Avoid (Common Mistakes)',
    'Visual QA',
    'defusedxml.minidom',
    '<p:timing>',
  ],
  xlsx: [
    'openpyxl',
    '_xlfn.TEXTJOIN',
    'keep_vba=True',
    'DateAxis',
    'Financial models',
    'data_only=True',
  ],
  pdf: [
    'pypdf',
    'pdfplumber',
    'reportlab',
    '<sub>',
    'pdf-lib',
    'qpdf',
    'pypdfium2',
    'Track 1 — Fillable AcroForm fields',
    'Track 2 — Non-fillable PDF forms',
    'Zoom refinement',
    'Pre-fill bounding box validation',
  ],
};

let root: string;
let userDataDir: string;
let skillsDir: string;
let documentSkills: typeof import('../../../../src/modules/document/main/document-skills');

beforeEach(async () => {
  vi.resetModules();
  root = mkdtempSync(join(tmpdir(), 'nisyro-builtin-document-skills-'));
  userDataDir = join(root, 'user-data');
  skillsDir = join(root, '.nisyro', 'skills');
  fetchMock.mockReset();
  removeSecretMock.mockClear();
  const { provideTestHostPorts } = await import('../../../core/host-mock');
  provideTestHostPorts({
    paths: { home: () => root, temp: () => root, userData: () => userDataDir },
    network: { fetch: fetchMock },
    secrets: {
      read: () => null,
      write: async () => undefined,
      remove: removeSecretMock,
    },
    database: () => emptyDb,
  });
  documentSkills = await import('../../../../src/modules/document/main/document-skills');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

it('bundles all four comprehensive built-in skills with valid frontmatter and Nisyro rules', async () => {
  const { parseFrontmatter } = await loadPi();
  const skills = documentSkills.documentBuiltinSkills();
  expect(skills.map((skill) => skill.name)).toEqual(['docx', 'pptx', 'xlsx', 'pdf']);

  for (const skill of skills) {
    expect(skill.files).toHaveLength(1);
    const entry = skill.files[0]!;
    expect(entry.path).toBe('SKILL.md');
    expect(Buffer.byteLength(entry.content)).toBeLessThanOrEqual(skillSizeLimit);

    const { frontmatter } = parseFrontmatter<{ name?: string; description?: string }>(
      entry.content,
    );
    expect(frontmatter.name).toBe(skill.name);
    expect(frontmatter.description).toBeTruthy();
    expect(frontmatter.description?.startsWith('"')).toBe(false);
    expect(frontmatter.description?.endsWith('"')).toBe(false);

    const firstPage = JSON.parse(skillPage(entry.content, {}, 4096).text).text as string;
    for (const token of [
      'office_read',
      'office_check',
      'office_render',
      'chat-sessions',
      'chat-share',
    ])
      expect(firstPage).toContain(token);
    expect(firstPage).toContain('NOT preinstalled');
    if (skill.name !== 'pdf') {
      expect(firstPage).toContain('starter');
      expect(firstPage).toContain('rename');
    }

    const outline = JSON.parse(skillPage(entry.content, { outline: true }, 4096).text) as {
      headings: { title: string; line: number }[];
      revision: string;
    };
    expect(outline.headings.length).toBeGreaterThanOrEqual(3);
    const second = outline.headings[1]!;
    const section = skillPage(
      entry.content,
      { section: second.line, revision: outline.revision },
      4096,
    );
    expect(JSON.parse(section.text).text).toContain(second.title);

    expect(entry.content).not.toMatch(/scripts\/[\w/-]+\.(?:py|js)/);
    for (const needle of requiredTechniques[skill.name]!) expect(entry.content).toContain(needle);
  }
});

it('removes only legacy anthropics/skills downloaded artifacts and preserves custom files', () => {
  const legacyDir = join(skillsDir, 'pptx');
  mkdirSync(join(legacyDir, 'scripts'), { recursive: true });
  writeFileSync(
    join(legacyDir, 'SOURCE.txt'),
    'https://github.com/anthropics/skills\nRevision: abc\n',
  );
  writeFileSync(join(legacyDir, 'UPSTREAM.md'), 'old');
  writeFileSync(join(legacyDir, 'NISYRO.sha256'), 'old');
  writeFileSync(join(legacyDir, 'LICENSE.txt'), 'old');
  writeFileSync(join(legacyDir, 'THIRD_PARTY_NOTICES.md'), 'old');
  writeFileSync(join(legacyDir, 'FORMS.md'), 'old');
  writeFileSync(join(legacyDir, 'REFERENCE.md'), 'old');
  writeFileSync(join(legacyDir, 'scripts', 'helper.py'), 'old');
  writeFileSync(join(legacyDir, 'SKILL.md'), 'old');

  const customDir = join(skillsDir, 'docx');
  mkdirSync(join(customDir, 'scripts'), { recursive: true });
  writeFileSync(join(customDir, 'SOURCE.txt'), 'https://example.com/custom\n');
  writeFileSync(join(customDir, 'UPSTREAM.md'), 'keep');
  writeFileSync(join(customDir, 'scripts', 'custom.py'), 'keep');

  const unmanagedDir = join(skillsDir, 'xlsx');
  mkdirSync(unmanagedDir, { recursive: true });
  writeFileSync(join(unmanagedDir, 'NOTES.md'), 'keep');

  documentSkills.cleanupLegacyDocumentSkills();

  for (const name of [
    'SOURCE.txt',
    'UPSTREAM.md',
    'NISYRO.sha256',
    'LICENSE.txt',
    'THIRD_PARTY_NOTICES.md',
    'FORMS.md',
    'REFERENCE.md',
    'scripts',
  ])
    expect(existsSync(join(legacyDir, name))).toBe(false);
  expect(existsSync(join(legacyDir, 'SKILL.md'))).toBe(true);

  expect(readFileSync(join(customDir, 'UPSTREAM.md'), 'utf8')).toBe('keep');
  expect(readFileSync(join(customDir, 'scripts', 'custom.py'), 'utf8')).toBe('keep');
  expect(readFileSync(join(unmanagedDir, 'NOTES.md'), 'utf8')).toBe('keep');
});

it('materializes all four built-in skills without network access', async () => {
  const { registerBuiltinSkill } = await import('../../../../src/core/capabilities/commands');
  for (const skill of documentSkills.documentBuiltinSkills()) registerBuiltinSkill(skill);
  const { listGlobalSkills } = await import('../../../../src/core/capabilities/skills');
  const listed = listGlobalSkills().filter((skill) =>
    documentSkills.DOCUMENT_SKILLS.includes(
      skill.name as (typeof documentSkills.DOCUMENT_SKILLS)[number],
    ),
  );
  expect(listed).toHaveLength(4);
  for (const skill of listed) {
    expect(skill.origin).toBe('builtin');
    expect(skill.enabled).toBe(true);
    expect(existsSync(join(skillsDir, skill.name, 'SKILL.md'))).toBe(true);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

it('cleans up legacy MinerU credentials, downloaded runtime, and reader scripts idempotently', () => {
  const runtimeDir = join(userDataDir, 'components', 'document-reading', '1');
  mkdirSync(runtimeDir, { recursive: true });
  writeFileSync(join(runtimeDir, 'ready'), '1');

  const readerScriptsDir = join(skillsDir, 'document-reading', 'scripts');
  mkdirSync(readerScriptsDir, { recursive: true });
  writeFileSync(join(readerScriptsDir, 'read.py'), 'print("old")');
  const readerSkill = join(skillsDir, 'document-reading', 'SKILL.md');
  writeFileSync(readerSkill, '---\nname: document-reading\ndescription: local\n---\n');

  const tokenFile = join(userDataDir, 'mineru-token.bin');
  const unreadableBackup = join(userDataDir, 'mineru-token.bin.unreadable-abc.bak');
  const keepSecret = join(userDataDir, 'llm-providers.bin');
  writeFileSync(tokenFile, 'old-token');
  writeFileSync(unreadableBackup, 'old-backup');
  writeFileSync(keepSecret, 'keep-me');

  documentSkills.cleanupLegacyDocumentArtifacts();

  expect(existsSync(join(userDataDir, 'components', 'document-reading'))).toBe(false);
  expect(existsSync(join(userDataDir, 'components'))).toBe(false);
  expect(existsSync(readerScriptsDir)).toBe(false);
  expect(existsSync(readerSkill)).toBe(true);
  expect(existsSync(tokenFile)).toBe(false);
  expect(existsSync(unreadableBackup)).toBe(false);
  expect(existsSync(keepSecret)).toBe(true);
  expect(removeSecretMock).toHaveBeenCalledWith('mineru-token');

  const otherComponent = join(userDataDir, 'components', 'other-file');
  mkdirSync(join(userDataDir, 'components'), { recursive: true });
  writeFileSync(otherComponent, 'keep');
  mkdirSync(join(userDataDir, 'components', 'document-reading'), { recursive: true });

  documentSkills.cleanupLegacyDocumentArtifacts();

  expect(existsSync(join(userDataDir, 'components', 'document-reading'))).toBe(false);
  expect(readFileSync(otherComponent, 'utf8')).toBe('keep');

  expect(() => documentSkills.cleanupLegacyDocumentArtifacts()).not.toThrow();
});
