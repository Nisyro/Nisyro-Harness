import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { BuiltinSkill } from '../../../core/capabilities/commands';
import { builtinSkillsDirectory } from '../../../core/capabilities/skills';
import { logEvent } from '../../../core/data/diagnostics/health';
import { hostPorts } from '../../../core/ports';
import docxSkill from './skill/docx/SKILL.md?raw';
import pptxSkill from './skill/pptx/SKILL.md?raw';
import xlsxSkill from './skill/xlsx/SKILL.md?raw';
import pdfSkill from './skill/pdf/SKILL.md?raw';

export const DOCUMENT_SKILL = 'document-reading';
export const DOCUMENT_SKILLS = ['docx', 'pptx', 'xlsx', 'pdf'] as const;

const LEGACY_SOURCE_PREFIX = 'https://github.com/anthropics/skills';
const LEGACY_MINERU_TOKEN = 'mineru-token';
const LEGACY_MINERU_FILE = /^(?:mineru-token\.bin(?:\.unreadable-[^/\\]+\.bak|\.[^/\\]+\.tmp)?)$/;
const LEGACY_ARTIFACTS = [
  'UPSTREAM.md',
  'NISYRO.sha256',
  'SOURCE.txt',
  'LICENSE.txt',
  'THIRD_PARTY_NOTICES.md',
  'FORMS.md',
  'REFERENCE.md',
  'scripts',
] as const;

const SKILL_CONTENTS: Record<(typeof DOCUMENT_SKILLS)[number], string> = {
  docx: docxSkill,
  pptx: pptxSkill,
  xlsx: xlsxSkill,
  pdf: pdfSkill,
};

export function documentBuiltinSkills(): BuiltinSkill[] {
  return DOCUMENT_SKILLS.map((name) => ({
    name,
    files: [{ path: 'SKILL.md', content: SKILL_CONTENTS[name] }],
  }));
}

function isEnoent(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export function cleanupLegacyDocumentSkills(): void {
  const root = builtinSkillsDirectory();
  for (const name of DOCUMENT_SKILLS) {
    const directory = join(root, name);
    const sourceFile = join(directory, 'SOURCE.txt');
    try {
      if (!existsSync(sourceFile)) continue;
      if (!readFileSync(sourceFile, 'utf8').startsWith(LEGACY_SOURCE_PREFIX)) continue;
      for (const entry of LEGACY_ARTIFACTS) {
        rmSync(join(directory, entry), { recursive: true, force: true });
      }
    } catch (error) {
      if (!isEnoent(error)) {
        logEvent('warn', 'document', 'office-skill-cleanup-failed', { error, data: { name } });
      }
    }
  }
}

export function cleanupLegacyDocumentArtifacts(): void {
  cleanupLegacyDocumentSkills();

  const legacyReaderScripts = join(builtinSkillsDirectory(), DOCUMENT_SKILL, 'scripts');
  try {
    rmSync(legacyReaderScripts, { recursive: true, force: true });
  } catch (error) {
    if (!isEnoent(error)) {
      logEvent('warn', 'document', 'legacy-reader-scripts-cleanup-failed', { error });
    }
  }

  const userData = hostPorts().paths.userData();
  const componentsDir = join(userData, 'components');
  const legacyRuntimeDir = join(componentsDir, DOCUMENT_SKILL);
  try {
    rmSync(legacyRuntimeDir, { recursive: true, force: true });
    if (existsSync(componentsDir) && readdirSync(componentsDir).length === 0) {
      rmSync(componentsDir, { recursive: true, force: true });
    }
  } catch (error) {
    if (!isEnoent(error)) {
      logEvent('warn', 'document', 'legacy-runtime-cleanup-failed', { error });
    }
  }

  try {
    if (existsSync(userData)) {
      for (const entry of readdirSync(userData, { withFileTypes: true })) {
        if (!entry.isFile() || !LEGACY_MINERU_FILE.test(entry.name)) continue;
        rmSync(join(userData, entry.name), { force: true });
      }
    }
  } catch (error) {
    if (!isEnoent(error)) {
      logEvent('warn', 'document', 'legacy-mineru-file-cleanup-failed', { error });
    }
  }

  void hostPorts()
    .secrets.remove(LEGACY_MINERU_TOKEN)
    .catch((error: unknown) => {
      if (!isEnoent(error)) {
        logEvent('warn', 'document', 'legacy-mineru-token-cleanup-failed', { error });
      }
    });
}
