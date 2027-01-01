export const WEB_SEARCH_SNIPPET_MAX_BYTES = 4096;
export const WEB_SEARCH_RECOVERY_HINT =
  'Search content_file with grep first, then read targeted ranges with read(path, offset, limit). Do not read the entire artifact in a single call.';

const TRUNCATION_MARKER = '\n… [truncated] …\n';

function headTailBytes(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= maxBytes) return text;
  const markerBytes = Buffer.byteLength(TRUNCATION_MARKER);
  if (maxBytes <= markerBytes + 4) {
    let end = Math.max(0, maxBytes);
    while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
    return bytes.toString('utf8', 0, end);
  }
  const keep = maxBytes - markerBytes;
  let headEnd = Math.floor(keep * 0.6);
  let tailStart = bytes.length - (keep - headEnd);
  while (headEnd > 0 && (bytes[headEnd]! & 0xc0) === 0x80) headEnd--;
  while (tailStart < bytes.length && (bytes[tailStart]! & 0xc0) === 0x80) tailStart++;
  return bytes.toString('utf8', 0, headEnd) + TRUNCATION_MARKER + bytes.toString('utf8', tailStart);
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
}

export interface BudgetedWebSearchResultItem extends WebSearchResultItem {
  snippet_truncated?: true;
  snippet_bytes?: number;
  content_file?: string;
  recovery_hint?: string;
}

export async function budgetWebSearchOutput<
  T extends { query: string; provider: string; results: readonly WebSearchResultItem[] },
>(
  payload: T,
  saveFile?: (content: string) => Promise<string>,
): Promise<Omit<T, 'results'> & { results: BudgetedWebSearchResultItem[] }> {
  const results: BudgetedWebSearchResultItem[] = [];
  for (const item of payload.results) {
    const bytes = Buffer.byteLength(item.snippet, 'utf8');
    if (bytes <= WEB_SEARCH_SNIPPET_MAX_BYTES) {
      results.push({ ...item });
      continue;
    }
    const snippet = headTailBytes(item.snippet, WEB_SEARCH_SNIPPET_MAX_BYTES);
    let contentFile: string | undefined;
    if (saveFile) {
      try {
        contentFile = await saveFile(item.snippet);
      } catch {
        contentFile = undefined;
      }
    }
    results.push({
      ...item,
      snippet,
      snippet_truncated: true,
      snippet_bytes: bytes,
      ...(contentFile && {
        content_file: contentFile,
        recovery_hint: WEB_SEARCH_RECOVERY_HINT,
      }),
    });
  }
  return { ...payload, results };
}
