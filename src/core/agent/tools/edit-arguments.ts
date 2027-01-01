export interface EditReplacement {
  oldText: string;
  newText: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseEditsField(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function readReplacement(entry: unknown): EditReplacement | undefined {
  if (!isRecord(entry)) return undefined;
  const oldText =
    typeof entry.oldText === 'string'
      ? entry.oldText
      : typeof entry.old_string === 'string'
        ? entry.old_string
        : undefined;
  const newText =
    typeof entry.newText === 'string'
      ? entry.newText
      : typeof entry.new_string === 'string'
        ? entry.new_string
        : undefined;
  if (oldText === undefined || newText === undefined) return undefined;
  return { oldText, newText };
}

export function prepareBatchEditArguments(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const parsedEdits = parseEditsField(raw.edits);
  const normalizedEdits = parsedEdits
    ? parsedEdits.map((item) => readReplacement(item) ?? item)
    : undefined;
  const topLevel = readReplacement(raw);
  if (!topLevel) return normalizedEdits ? { ...raw, edits: normalizedEdits } : raw;
  const rest: Record<string, unknown> = { ...raw };
  delete rest.oldText;
  delete rest.newText;
  delete rest.old_string;
  delete rest.new_string;
  return {
    ...rest,
    edits: [...(normalizedEdits ?? []), topLevel],
  };
}

export type SingleEditNormalization =
  { ok: true; path?: string; oldText?: string; newText?: string } | { ok: false; error: string };

export function normalizeSingleEditArguments(raw: unknown): SingleEditNormalization {
  if (!isRecord(raw)) return { ok: true };
  const path = typeof raw.path === 'string' ? raw.path : undefined;
  const direct = readReplacement(raw);
  if (direct) return { ok: true, ...(path !== undefined && { path }), ...direct };
  const parsedEdits = parseEditsField(raw.edits);
  if (parsedEdits) {
    if (parsedEdits.length > 1)
      return {
        ok: false,
        error:
          'This edit tool applies one replacement per call. Pass oldText and newText, or split multiple replacements into separate edit calls.',
      };
    if (parsedEdits.length === 1) {
      const single = readReplacement(parsedEdits[0]);
      if (single) return { ok: true, ...(path !== undefined && { path }), ...single };
    }
  }
  const oldText =
    typeof raw.oldText === 'string'
      ? raw.oldText
      : typeof raw.old_string === 'string'
        ? raw.old_string
        : undefined;
  const newText =
    typeof raw.newText === 'string'
      ? raw.newText
      : typeof raw.new_string === 'string'
        ? raw.new_string
        : undefined;
  return {
    ok: true,
    ...(path !== undefined && { path }),
    ...(oldText !== undefined && { oldText }),
    ...(newText !== undefined && { newText }),
  };
}

export function prepareSingleEditArguments(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  const normalized = normalizeSingleEditArguments(raw);
  if (!normalized.ok) throw new Error(normalized.error);
  const hasAliasOrBatch = 'old_string' in raw || 'new_string' in raw || 'edits' in raw;
  if (!hasAliasOrBatch || normalized.oldText === undefined || normalized.newText === undefined)
    return raw;
  const rest: Record<string, unknown> = { ...raw };
  delete rest.old_string;
  delete rest.new_string;
  delete rest.edits;
  return {
    ...rest,
    ...(normalized.path !== undefined && { path: normalized.path }),
    oldText: normalized.oldText,
    newText: normalized.newText,
  };
}
