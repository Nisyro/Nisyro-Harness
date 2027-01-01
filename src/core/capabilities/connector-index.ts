import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { connectorDigest } from './connector-results';

const BM25_K1 = 1.5;
const BM25_B = 0.75;
const NAME_TOKEN_BOOST = 4;
const INDEX_CACHE_MAX = 16;

const normalize = (text: string) => text.normalize('NFKC').toLowerCase();

function unquote(value: string): string {
  const trimmed = value.trim();
  const match = /^["'`](.*)["'`]$/su.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

export function bareConnectorName(name: string): string {
  if (name.startsWith('mcp__')) {
    const splitAt = name.indexOf('__', 5);
    if (splitAt > 5 && splitAt + 2 < name.length) return name.slice(splitAt + 2);
  }
  if (name.startsWith('mcp_')) {
    const splitAt = name.indexOf('_', 4);
    if (splitAt > 4 && splitAt + 1 < name.length) return name.slice(splitAt + 1);
  }
  return name;
}

function words(text: string): Map<string, number> {
  const separated = text
    .normalize('NFKC')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/([A-Za-z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Za-z])/g, '$1 $2');
  const tokens = new Map<string, number>();
  const add = (token: string) => tokens.set(token, (tokens.get(token) ?? 0) + 1);
  for (const part of separated.toLowerCase().match(/\p{Script=Han}+|[\p{L}\p{N}]+/gu) ?? []) {
    if (!/^\p{Script=Han}/u.test(part)) add(part);
    else {
      const chars = Array.from(part);
      for (const [i, char] of chars.entries()) {
        add(char);
        if (i) add(chars[i - 1]! + char);
      }
    }
  }
  return tokens;
}

function parameterTerms(parameters: ToolDefinition['parameters']) {
  const names: string[] = [];
  const descriptions: string[] = [];
  const pending: unknown[] = [parameters];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== 'object') continue;
    if (Array.isArray(value)) {
      pending.push(...value);
      continue;
    }
    for (const [key, field] of Object.entries(value)) {
      if (key === 'properties' && field && typeof field === 'object') {
        names.push(...Object.keys(field));
        pending.push(...Object.values(field));
      } else if ((key === 'title' || key === 'description') && typeof field === 'string')
        descriptions.push(field);
      else if (key === 'enum' && Array.isArray(field))
        descriptions.push(...field.filter((v): v is string => typeof v === 'string'));
      else if (
        [
          'items',
          'prefixItems',
          'oneOf',
          'anyOf',
          'allOf',
          'additionalProperties',
          'if',
          'then',
          'else',
          'not',
          'contains',
        ].includes(key)
      )
        pending.push(field);
      else if (
        (key === '$defs' ||
          key === 'definitions' ||
          key === 'patternProperties' ||
          key === 'dependentSchemas') &&
        field &&
        typeof field === 'object'
      )
        pending.push(...Object.values(field));
    }
  }
  return { names: names.join(' '), descriptions: descriptions.join(' ') };
}

export interface ConnectorSearchIndex {
  readonly search: (input: { query?: string; regex?: string }) => ToolDefinition[];
  readonly lookup: (name: string) => ToolDefinition | undefined;
  readonly withPrefix: (prefix: string) => ToolDefinition[];
  readonly serverNames: () => string[];
}

interface IndexedDoc {
  readonly tool: ToolDefinition;
  readonly index: number;
  readonly lowerName: string;
  readonly bareLower: string;
  readonly rawText: string;
  readonly nameTokens: ReadonlySet<string>;
  readonly tf: ReadonlyMap<string, number>;
  readonly length: number;
}

const indexCache = new Map<string, ConnectorSearchIndex>();

function indexSignature(tools: readonly ToolDefinition[]): string {
  return tools
    .map((tool) => `${tool.name}\0${tool.namespace?.name ?? ''}\0${connectorDigest(tool)}`)
    .join('\n');
}

function buildConnectorSearchIndex(tools: readonly ToolDefinition[]): ConnectorSearchIndex {
  const byExactName = new Map<string, ToolDefinition>();
  const byLowerName = new Map<string, ToolDefinition[]>();
  const docs: IndexedDoc[] = [];
  const df = new Map<string, number>();

  for (const [index, tool] of tools.entries()) {
    byExactName.set(tool.name, tool);
    const lowerName = normalize(tool.name);
    const lowerGroup = byLowerName.get(lowerName);
    if (lowerGroup) lowerGroup.push(tool);
    else byLowerName.set(lowerName, [tool]);

    const params = parameterTerms(tool.parameters);
    const server = tool.namespace?.name ?? '';
    const fields = [
      [tool.name, 8],
      [server, 5],
      [params.names, 4],
      [tool.description, 3],
      [params.descriptions, 1],
    ] as const;
    const tf = new Map<string, number>();
    let length = 0;
    for (const [text, weight] of fields) {
      for (const [word, count] of words(text)) {
        length += count;
        tf.set(word, (tf.get(word) ?? 0) + weight * Math.min(4, count));
      }
    }
    for (const token of tf.keys()) df.set(token, (df.get(token) ?? 0) + 1);
    docs.push({
      tool,
      index,
      lowerName,
      bareLower: normalize(bareConnectorName(tool.name)),
      rawText: `${tool.name} ${server} ${tool.description} ${params.names} ${params.descriptions}`,
      nameTokens: new Set(words(tool.name).keys()),
      tf,
      length,
    });
  }

  const totalDocs = docs.length;
  const avgLength =
    totalDocs === 0 ? 1 : docs.reduce((sum, doc) => sum + doc.length, 0) / totalDocs || 1;
  const maxIdf = Math.log(1 + (totalDocs + 0.5) / 0.5);
  const idf = (token: string) => {
    const n = df.get(token) ?? 0;
    return Math.log(1 + (totalDocs - n + 0.5) / (n + 0.5));
  };

  function lookup(rawName: string): ToolDefinition | undefined {
    const key = unquote(rawName);
    if (!key) return undefined;
    const exact = byExactName.get(key);
    if (exact) return exact;
    const lowerKey = normalize(key);
    const folded = byLowerName.get(lowerKey);
    if (folded) return folded.length === 1 ? folded[0] : undefined;
    const bare = docs.filter((doc) => doc.bareLower === lowerKey);
    if (bare.length === 1) return bare[0]!.tool;
    const bareExact = bare.filter((doc) => bareConnectorName(doc.tool.name) === key);
    return bareExact.length === 1 ? bareExact[0]!.tool : undefined;
  }

  function withPrefix(prefix: string): ToolDefinition[] {
    const key = normalize(unquote(prefix));
    if (!key) return [];
    return docs
      .filter((doc) => doc.lowerName.startsWith(key))
      .sort((a, b) => (a.tool.name < b.tool.name ? -1 : a.tool.name > b.tool.name ? 1 : 0))
      .map((doc) => doc.tool);
  }

  function serverNames(): string[] {
    return [...new Set(tools.map((tool) => tool.namespace?.name ?? '').filter(Boolean))].sort();
  }

  function search(input: { query?: string; regex?: string }): ToolDefinition[] {
    let pool = docs;
    if (input.regex) {
      const re = new RegExp(input.regex, 'i');
      pool = pool.filter((doc) => re.test(doc.rawText));
    }
    const rawQuery = input.query?.trim() ?? '';
    if (!rawQuery) return pool.map((doc) => doc.tool);

    const poolIndices = new Set(pool.map((doc) => doc.index));
    const exactMatches = new Set<number>();
    const keywords: string[] = [];
    for (const part of rawQuery.split(/[\s,]+/)) {
      const cleaned = unquote(part);
      if (!cleaned) continue;
      const lower = normalize(cleaned);
      const found = byLowerName.get(lower);
      if (found) {
        for (const item of found) {
          const doc = docs.find((entry) => entry.tool === item);
          if (doc && poolIndices.has(doc.index)) exactMatches.add(doc.index);
        }
      } else {
        keywords.push(cleaned);
      }
    }

    const queryTokens = [...words(keywords.join(' ')).keys()];
    const scored: { index: number; matched: number; score: number }[] = [];
    if (queryTokens.length > 0) {
      for (const doc of pool) {
        if (exactMatches.has(doc.index)) continue;
        let score = 0;
        let matched = 0;
        const norm = 1 - BM25_B + (BM25_B * doc.length) / avgLength;
        for (const token of queryTokens) {
          const freq = doc.tf.get(token) ?? 0;
          if (freq === 0) continue;
          matched += 1;
          const tokenIdf = idf(token);
          score += tokenIdf * ((freq * (BM25_K1 + 1)) / (freq + BM25_K1 * norm));
          if (doc.nameTokens.has(token) && maxIdf > 0) {
            score += (NAME_TOKEN_BOOST * tokenIdf) / maxIdf;
          }
        }
        if (matched > 0) scored.push({ index: doc.index, matched, score });
      }
    }
    scored.sort((a, b) => b.matched - a.matched || b.score - a.score || a.index - b.index);
    const ordered = [...exactMatches, ...scored.map((entry) => entry.index)];
    if (ordered.length === 0 && input.regex) return pool.map((doc) => doc.tool);
    return ordered.map((index) => docs[index]!.tool);
  }

  return { search, lookup, withPrefix, serverNames };
}

export function createConnectorSearchIndex(tools: readonly ToolDefinition[]): ConnectorSearchIndex {
  const sig = indexSignature(tools);
  const cached = indexCache.get(sig);
  if (cached) {
    indexCache.delete(sig);
    indexCache.set(sig, cached);
    return cached;
  }
  const built = buildConnectorSearchIndex(tools);
  if (indexCache.size >= INDEX_CACHE_MAX) {
    const oldest = indexCache.keys().next().value;
    if (oldest !== undefined) indexCache.delete(oldest);
  }
  indexCache.set(sig, built);
  return built;
}

export function createConnectorIndex(tools: readonly ToolDefinition[]) {
  const index = createConnectorSearchIndex(tools);
  return (query: string) => index.search({ query });
}
