import { posix } from 'node:path';
import { BufferSource, OpcPackage, ZipArchive } from '@p10node/office-engine/core';
import { SaxesParser } from 'saxes';
import { fileLimit, type Format } from './schema';

export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const roots = {
  docx: ['word/document.xml', 'document', 'wordprocessingml', 'document'],
  pptx: ['ppt/presentation.xml', 'presentation', 'presentationml', 'presentation'],
  xlsx: ['xl/workbook.xml', 'workbook', 'spreadsheetml', 'sheet'],
} as const;

function validator(path: string, format: Format) {
  const [main, root, family, kind] = roots[format];
  const types = path === '[Content_Types].xml';
  const relations = path.endsWith('.rels');
  const ids = new Set<string>();
  let matched = false;
  let depth = 0;
  let count = 0;
  const parser = new SaxesParser({ xmlns: true });
  parser.on('doctype', () => {
    throw new Error('DTDs are not supported.');
  });
  parser.on('opentag', (tag) => {
    check(++count <= 450000 && ++depth <= 128, 'XML part too complex.');
    if (depth === 1) {
      if (path === main)
        check(
          tag.local === root &&
            tag.uri === 'http://schemas.openxmlformats.org/' + family + '/2006/main',
          'Invalid Office main part.',
        );
      if (types)
        check(
          tag.local === 'Types' &&
            tag.uri === 'http://schemas.openxmlformats.org/package/2006/content-types',
          'Invalid content types.',
        );
      if (relations)
        check(
          tag.local === 'Relationships' &&
            tag.uri === 'http://schemas.openxmlformats.org/package/2006/relationships',
          'Invalid relationships.',
        );
    }
    if (types) {
      const mime = tag.attributes.ContentType?.value ?? '';
      check(
        !/macroEnabled|vbaProject|digital-signature/i.test(mime),
        'Signed or macro-enabled packages are unsupported.',
      );
      if (tag.local === 'Override' && tag.attributes.PartName?.value === '/' + main) {
        check(
          !matched &&
            mime ===
              'application/vnd.openxmlformats-officedocument.' + family + '.' + kind + '.main+xml',
          'Office format does not match the file extension.',
        );
        matched = true;
      }
    }
    if (relations && tag.local === 'Relationship') {
      const id = tag.attributes.Id?.value;
      check(id && !ids.has(id), 'Missing or duplicate relationship ID.');
      ids.add(id);
    }
  });
  parser.on('closetag', () => {
    depth--;
  });
  parser.on('end', () =>
    check(!types || matched, 'Office format does not match the file extension.'),
  );
  return parser;
}

export async function openPackage(bytes: Uint8Array, format: Format) {
  check(bytes.length <= fileLimit, 'Office file exceeds 32 MiB.');
  const zip = await ZipArchive.open(new BufferSource(bytes));
  const entries = zip.list();
  check(entries.length <= 10000, 'Too many ZIP entries.');
  let remaining = 96 * 1024 * 1024;
  for (const { name, size, flags } of entries) {
    check(
      name.length <= 1024 &&
        !/[\\:\0]/.test(name) &&
        name === posix.normalize(name) &&
        !name.startsWith('../') &&
        !name.startsWith('/') &&
        name !== '..' &&
        !Object.hasOwn(Object.prototype, name),
      'Unsafe ZIP entry.',
    );
    check(
      !(flags & 1) && !/(^|\/)(_xmlsignatures\/|vbaProject\.bin$)/i.test(name),
      'Encrypted, signed or macro-enabled packages are unsupported.',
    );
    remaining -= size;
    check(remaining >= 0, 'Expanded Office file exceeds 96 MiB.');
    const parser = /\.(xml|rels)$/i.test(name) ? validator(name, format) : undefined;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const reader = (await zip.stream(name, undefined, size)).getReader();
    for (;;) {
      const chunk = await reader.read().catch(() => {
        throw new Error('Damaged ZIP entry.');
      });
      if (chunk.done) break;
      parser?.write(decoder.decode(chunk.value, { stream: true }));
    }
    parser?.write(decoder.decode()).close();
  }
  const pkg = new OpcPackage(zip);
  const main = roots[format][0];
  const links = [...(await pkg.rels('')).values()].filter((link) =>
    link.type.endsWith('/officeDocument'),
  );
  check(
    links.length === 1 &&
      !links[0]!.external &&
      links[0]!.target === main &&
      pkg.has(main) &&
      pkg.has('[Content_Types].xml'),
    'Invalid Office root relationship.',
  );
  return { pkg, main };
}
