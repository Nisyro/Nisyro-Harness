import { posix } from 'node:path';
import { BufferSource, OpcPackage, ZipArchive, type XEl } from '@p10node/office-engine/core';
import { SaxesParser } from 'saxes';
import { fileLimit, type Format } from './schema';

export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const families = {
  docx: {
    defaultMain: 'word/document.xml',
    root: 'document',
    ns: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    mimePattern:
      /^application\/vnd\.(?:openxmlformats-officedocument\.wordprocessingml\.(?:document|template)\.main\+xml|ms-word\.(?:document|template)\.macroEnabled\.main\+xml)$/i,
    macroMimePattern: /macroEnabled/i,
  },
  pptx: {
    defaultMain: 'ppt/presentation.xml',
    root: 'presentation',
    ns: 'http://schemas.openxmlformats.org/presentationml/2006/main',
    mimePattern:
      /^application\/vnd\.(?:openxmlformats-officedocument\.presentationml\.(?:presentation|template|slideshow)\.main\+xml|ms-powerpoint\.(?:presentation|template|slideshow)\.macroEnabled\.main\+xml)$/i,
    macroMimePattern: /macroEnabled/i,
  },
  xlsx: {
    defaultMain: 'xl/workbook.xml',
    root: 'workbook',
    ns: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    mimePattern:
      /^application\/vnd\.(?:openxmlformats-officedocument\.spreadsheetml\.(?:sheet|template)\.main\+xml|ms-excel\.(?:sheet|template)\.macroEnabled\.main\+xml)$/i,
    macroMimePattern: /macroEnabled/i,
  },
} as const;

export interface PackageEntryInfo {
  name: string;
  size: number;
  compressedSize: number;
}

export interface OpenedPackage {
  pkg: OpcPackage;
  main: string;
  hasMacros: boolean;
  hasDigitalSignature: boolean;
  entries: PackageEntryInfo[];
}

function validator(
  path: string,
  format: Format,
  macroAllowed: boolean,
  onFlags: (flag: 'macro' | 'signature') => void,
  expectedMain?: string,
) {
  const family = families[format];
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
    check(++count <= 5_000_000 && ++depth <= 256, 'XML part too complex.');
    if (depth === 1) {
      if (expectedMain && path === expectedMain) {
        check(tag.local === family.root && tag.uri === family.ns, 'Invalid Office main part.');
      }
      if (types) {
        check(
          tag.local === 'Types' &&
            tag.uri === 'http://schemas.openxmlformats.org/package/2006/content-types',
          'Invalid content types.',
        );
      }
      if (relations) {
        check(
          tag.local === 'Relationships' &&
            tag.uri === 'http://schemas.openxmlformats.org/package/2006/relationships',
          'Invalid relationships.',
        );
      }
    }
    if (types) {
      const mime = tag.attributes.ContentType?.value ?? '';
      if (/digital-signature/i.test(mime)) onFlags('signature');
      if (/macroEnabled|vbaProject/i.test(mime)) {
        check(macroAllowed, 'Unsupported macro-enabled package for this extension.');
        onFlags('macro');
      }
      if (
        tag.local === 'Override' &&
        expectedMain &&
        tag.attributes.PartName?.value === '/' + expectedMain
      ) {
        check(
          !matched && family.mimePattern.test(mime),
          'Office format does not match the file extension.',
        );
        if (family.macroMimePattern.test(mime)) {
          check(macroAllowed, 'Unsupported macro-enabled package for this extension.');
          onFlags('macro');
        }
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
    check(!types || !expectedMain || matched, 'Office format does not match the file extension.'),
  );
  return parser;
}

export async function openPackage(
  bytes: Uint8Array,
  format: Format,
  options: { macroAllowed?: boolean } = {},
): Promise<OpenedPackage> {
  const macroAllowed = Boolean(options.macroAllowed);
  check(bytes.length <= fileLimit, 'Office file exceeds 512 MiB.');
  const zip = await ZipArchive.open(new BufferSource(bytes));
  const rawEntries = zip.list();
  check(rawEntries.length <= 100_000, 'Too many ZIP entries.');
  let remaining = 2 * 1024 * 1024 * 1024;
  let hasMacros = false;
  let hasDigitalSignature = false;
  const seenLower = new Set<string>();
  const entries: PackageEntryInfo[] = [];

  for (const entry of rawEntries) {
    const { name, size, flags } = entry;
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
    const lower = name.toLowerCase();
    check(!seenLower.has(lower), 'Duplicate ZIP entry.');
    seenLower.add(lower);
    check(!(flags & 1), 'Encrypted packages are unsupported.');
    if (/(^|\/)_xmlsignatures\//i.test(name)) hasDigitalSignature = true;
    if (/(^|\/)vbaProject\.bin$/i.test(name)) {
      check(macroAllowed, 'Unsupported macro-enabled package for this extension.');
      hasMacros = true;
    }
    remaining -= size;
    check(remaining >= 0, 'Expanded Office file exceeds 2 GiB.');
    entries.push({
      name,
      size,
      compressedSize:
        'compressedSize' in entry && typeof entry.compressedSize === 'number'
          ? entry.compressedSize
          : size,
    });
  }

  const pkg = new OpcPackage(zip);
  check(pkg.has('[Content_Types].xml'), 'Invalid Office package: missing [Content_Types].xml.');
  const links = [...(await pkg.rels('')).values()].filter((link) =>
    link.type.endsWith('/officeDocument'),
  );
  check(
    links.length === 1 && !links[0]!.external && pkg.has(links[0]!.target),
    'Invalid Office root relationship.',
  );
  const main = links[0]!.target;

  const onFlags = (flag: 'macro' | 'signature') => {
    if (flag === 'macro') hasMacros = true;
    else hasDigitalSignature = true;
  };

  for (const { name, size } of entries) {
    if (!/\.(xml|rels)$/i.test(name)) continue;
    const parser = validator(name, format, macroAllowed, onFlags, main);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const reader = (await zip.stream(name, undefined, size)).getReader();
    for (;;) {
      const chunk = await reader.read().catch(() => {
        throw new Error('Damaged ZIP entry.');
      });
      if (chunk.done) break;
      parser.write(decoder.decode(chunk.value, { stream: true }));
    }
    parser.write(decoder.decode()).close();
  }

  return { pkg, main, hasMacros, hasDigitalSignature, entries };
}

function childText(root: XEl | undefined, localName: string): string | undefined {
  if (!root) return undefined;
  const found = root.c.find((el) => el.n === localName);
  const value = found?.t?.trim();
  return value ? value.slice(0, 1000) : undefined;
}

export async function readCoreMetadata(pkg: OpcPackage): Promise<Record<string, string>> {
  const metadata: Record<string, string> = {};
  const core = pkg.has('docProps/core.xml') ? await pkg.xml('docProps/core.xml', false) : undefined;
  const coreKeys = [
    ['title', 'title'],
    ['subject', 'subject'],
    ['creator', 'author'],
    ['keywords', 'keywords'],
    ['description', 'description'],
    ['lastModifiedBy', 'lastModifiedBy'],
    ['revision', 'revision'],
    ['created', 'created'],
    ['modified', 'modified'],
    ['category', 'category'],
  ] as const;
  for (const [xmlKey, outKey] of coreKeys) {
    const value = childText(core, xmlKey);
    if (value) metadata[outKey] = value;
  }
  const app = pkg.has('docProps/app.xml') ? await pkg.xml('docProps/app.xml', false) : undefined;
  const appKeys = [
    ['Application', 'application'],
    ['AppVersion', 'appVersion'],
    ['Company', 'company'],
    ['Manager', 'manager'],
    ['Template', 'template'],
    ['Pages', 'pages'],
    ['Words', 'words'],
    ['Slides', 'slides'],
    ['TotalTime', 'totalTimeMinutes'],
  ] as const;
  for (const [xmlKey, outKey] of appKeys) {
    const value = childText(app, xmlKey);
    if (value) metadata[outKey] = value;
  }
  return metadata;
}

export async function checkPackageIntegrity(
  pkg: OpcPackage,
  entries: readonly PackageEntryInfo[],
): Promise<{ brokenRefs: { rels: string; id: string; target: string }[]; orphanParts: string[] }> {
  const brokenRefs: { rels: string; id: string; target: string }[] = [];
  const referenced = new Set<string>(['[Content_Types].xml', '_rels/.rels']);
  const relsFiles = entries.filter((entry) => entry.name.endsWith('.rels'));
  for (const { name } of relsFiles) {
    referenced.add(name);
    const owner =
      name === '_rels/.rels'
        ? ''
        : name.replace(/\/_rels\/([^/]+)\.rels$/, '/$1').replace(/^_rels\/([^/]+)\.rels$/, '$1');
    const rels = await pkg.rels(owner);
    for (const rel of rels.values()) {
      if (rel.external || !rel.target) continue;
      if (!pkg.has(rel.target)) {
        brokenRefs.push({ rels: name, id: rel.id, target: rel.target });
        continue;
      }
      referenced.add(rel.target);
    }
  }
  const orphanParts = entries
    .map((entry) => entry.name)
    .filter(
      (name) =>
        !name.endsWith('/') &&
        !name.endsWith('.rels') &&
        !referenced.has(name) &&
        !/(^|\/)_xmlsignatures\//i.test(name),
    );
  return { brokenRefs, orphanParts };
}
