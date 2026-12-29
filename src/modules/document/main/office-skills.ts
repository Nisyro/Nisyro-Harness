import { hash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OfficeDocumentFormat } from '../contract';
import common from './skill/office.md?raw';

const selectionNotes = {
  docx: 'Match quoted text across runs in the target paragraph. For a wording fix, verify the affected text and formatting without a full PDF export.',
  pptx: 'Resolve slide order via presentation.xml and its relationships. For a wording fix, check the affected slide and text fit instead of rendering the whole deck.',
  xlsx: 'Match sheet and cell, not just the displayed value. Recalculate affected formulas, not unrelated formatting edits. Never report stale cached values as verified.',
};
const upstreamHashes = {
  docx: '895d5aa6c4cd98e4aed4c995d846f056f3549086e79bcd6617afea6014f82288',
  pptx: '598c981d93f2173b251f86a4bc94e9fb4e4f5ddaa314ba2dd4eca24b7a07808e',
  xlsx: 'f32b1c2b5d5d31e02964df110d6489613d9345f86830c118cfe24159d8448ce6',
};

export function adaptOfficeSkill(directory: string, format: OfficeDocumentFormat, fresh = false) {
  const entry = join(directory, 'SKILL.md');
  if (!lstatSync(directory).isDirectory() || !lstatSync(entry).isFile()) return;
  const current = readFileSync(entry);
  const digest = hash('sha256', current);
  const reference = join(directory, 'UPSTREAM.md');
  const stamp = join(directory, 'NISYRO.sha256');
  let original = current;
  if (fresh || digest === upstreamHashes[format]) {
    if (existsSync(reference)) {
      if (!lstatSync(reference).isFile() || !readFileSync(reference).equals(current)) return;
    } else writeFileSync(reference, current, { flag: 'wx' });
  } else {
    if (
      !existsSync(stamp) ||
      !lstatSync(stamp).isFile() ||
      readFileSync(stamp, 'utf8') !== digest ||
      !existsSync(reference) ||
      !lstatSync(reference).isFile()
    )
      return;
    original = readFileSync(reference);
    if (hash('sha256', original) !== upstreamHashes[format]) return;
  }
  const source = original.toString('utf8');
  const metadata = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(source)?.[0];
  if (!metadata) return;
  const guide = `${metadata}\n${common.trim()}\n- ${selectionNotes[format]}\n${source.slice(metadata.length)}`;
  if (current.equals(Buffer.from(guide))) return;
  replaceFile(entry, guide);
  replaceFile(stamp, hash('sha256', guide));
}

function replaceFile(path: string, content: string) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, content, { flag: 'wx' });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}
