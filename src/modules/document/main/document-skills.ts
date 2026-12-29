import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { BuiltinSkill } from '../../../core/capabilities/commands';
import { builtinSkillsDirectory } from '../../../core/capabilities/skills';
import { logEvent } from '../../../core/data/diagnostics/health';
import docxSkill from './skill/docx/SKILL.md?raw';
import pptxSkill from './skill/pptx/SKILL.md?raw';
import xlsxSkill from './skill/xlsx/SKILL.md?raw';
import pdfSkill from './skill/pdf/SKILL.md?raw';

export const DOCUMENT_SKILLS = ['docx', 'pptx', 'xlsx', 'pdf'] as const;

const LEGACY_SOURCE_PREFIX = 'https://github.com/anthropics/skills';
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
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        logEvent('warn', 'document', 'office-skill-cleanup-failed', { error, data: { name } });
      }
    }
  }
}
