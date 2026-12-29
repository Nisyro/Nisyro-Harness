import { hash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OfficeDocumentFormat } from '../contract';
import common from './skill/office.md?raw';

const selectionNotes = {
  docx: 'Match text across runs. Check changed pages and adjacent breaks. Pagination depends on fonts.',
  pptx: 'Read by slide. Numbers include hidden slides. Check wrapping and clipping.',
  xlsx: 'Read by sheet and A1 range. Set sheet for print pages within a worksheet. Recalculate affected formulas. Never trust stale caches.',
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
  const notes = common
    .trim()
    .replace('{{format}}', selectionNotes[format])
    .replace('{{ext}}', format);
  const guide = `${metadata}\n${notes}\n${source.slice(metadata.length)}`;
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
