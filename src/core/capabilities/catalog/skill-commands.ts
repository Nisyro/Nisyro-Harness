import { z } from 'zod';
import { enabledCommandDomains, type Command, type CommandDomain } from '../commands';
import { effectiveDisabledSkills } from '../skills';

const DEFAULT_UNLOCKED_BUDGET_BYTES = 3072;
const MAX_DESCRIPTION_CHARS = 140;
const MAX_DOMAIN_COMMANDS = 6;
const TERM_PATTERN = /[a-z0-9]+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;

function compactOneLine(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return normalized.slice(0, Math.max(1, maxChars - 1)).trimEnd() + '…';
}

function commandSignature(command: Command): { required: string[]; optional: string[] } {
  const raw = z.toJSONSchema(command.schema, { io: 'input' });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { required: [], optional: [] };
  const properties =
    'properties' in raw &&
    raw.properties &&
    typeof raw.properties === 'object' &&
    !Array.isArray(raw.properties)
      ? Object.keys(raw.properties)
      : [];
  const requiredSet = new Set(
    'required' in raw && Array.isArray(raw.required)
      ? raw.required.filter((entry): entry is string => typeof entry === 'string')
      : [],
  );
  const required = properties.filter((key) => requiredSet.has(key));
  const optional = properties.filter((key) => !requiredSet.has(key));
  return { required, optional };
}

function formatSignature(required: readonly string[], optional: readonly string[]): string {
  const parts: string[] = [];
  if (required.length) parts.push(`required: ${required.join(', ')}`);
  if (optional.length) parts.push(`optional: ${optional.join(', ')}`);
  return parts.length ? ` [${parts.join(' | ')}]` : '';
}

function currentEnabledDomains(): CommandDomain[] {
  try {
    return enabledCommandDomains(effectiveDisabledSkills());
  } catch {
    return enabledCommandDomains(new Set());
  }
}

export function unlockedSkillCommands(
  skillName: string,
  allowed?: (command: Command) => boolean,
  budgetBytes = DEFAULT_UNLOCKED_BUDGET_BYTES,
  domains: readonly CommandDomain[] = currentEnabledDomains(),
): string | undefined {
  const matching = domains.filter((domain) => domain.skill?.name === skillName);
  if (!matching.length) return undefined;
  const entries: { domain: string; name: string; command: Command }[] = [];
  for (const domain of matching) {
    for (const [name, command] of Object.entries(domain.commands)) {
      if (allowed && !allowed(command)) continue;
      entries.push({ domain: domain.name, name, command });
    }
  }
  if (!entries.length) return undefined;
  const header = [
    '## Unlocked Nisyro commands',
    'Call the `nisyro` tool with `command` and `input` (or `command: "help"` with `input: { view: "schema", command: "<name>" }` for full JSON schema):',
  ];
  const lines = [...header];
  let usedBytes = Buffer.byteLength(lines.join('\n'));
  const omittedDomains = new Set<string>();
  let omitted = 0;
  for (const entry of entries) {
    const { required, optional } = commandSignature(entry.command);
    const description = compactOneLine(entry.command.description, MAX_DESCRIPTION_CHARS);
    const line = `- \`${entry.name}\` (${entry.command.effect}, domain \`${entry.domain}\`)${formatSignature(required, optional)}: ${description}`;
    const lineBytes = Buffer.byteLength(line) + 1;
    if (lines.length > header.length && usedBytes + lineBytes > budgetBytes) {
      omitted++;
      omittedDomains.add(entry.domain);
      continue;
    }
    lines.push(line);
    usedBytes += lineBytes;
  }
  if (omitted > 0) {
    const domainList = [...omittedDomains].map((name) => `"${name}"`).join(', ');
    lines.push(`- … (${omitted} more commands; use nisyro help with domain ${domainList})`);
  }
  return lines.join('\n');
}

export interface BuiltinDomainMatch {
  domain: string;
  description: string;
  skill?: string;
  commands: string[];
}

function queryTerms(query: string): string[] {
  const lowered = query.trim().toLowerCase();
  if (!lowered) return [];
  const raw = lowered.match(TERM_PATTERN) ?? [];
  return [...new Set(raw)];
}

function compileRegex(pattern?: string): RegExp | undefined {
  if (!pattern?.trim()) return undefined;
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return undefined;
  }
}

export function matchBuiltinCommandDomains(
  query: string,
  regex?: string,
  limit = 5,
  domains: readonly CommandDomain[] = currentEnabledDomains(),
): BuiltinDomainMatch[] {
  const terms = queryTerms(query);
  const matcher = compileRegex(regex);
  if (regex?.trim() && !matcher) return [];
  if (!terms.length && !matcher) return [];
  const scored: { score: number; match: BuiltinDomainMatch }[] = [];
  for (const domain of domains) {
    const domainText =
      `${domain.name} ${domain.description} ${domain.skill?.name ?? ''}`.toLowerCase();
    const commandEntries = Object.entries(domain.commands);
    let score = 0;
    const matchedCommands: string[] = [];
    if (matcher) {
      if (matcher.test(domain.name)) score += 6;
      if (domain.skill && matcher.test(domain.skill.name)) score += 5;
      if (matcher.test(domain.description)) score += 3;
      for (const [name, command] of commandEntries) {
        if (matcher.test(name) || matcher.test(command.description)) {
          score += matcher.test(name) ? 4 : 2;
          matchedCommands.push(name);
        }
      }
    } else {
      for (const term of terms) {
        if (domain.name.toLowerCase().includes(term)) score += 6;
        else if (domain.skill?.name.toLowerCase().includes(term)) score += 5;
        else if (domainText.includes(term)) score += 3;
      }
      for (const [name, command] of commandEntries) {
        const lowerName = name.toLowerCase();
        const lowerDesc = command.description.toLowerCase();
        let commandHits = 0;
        for (const term of terms) {
          if (lowerName.includes(term)) {
            score += 4;
            commandHits++;
          } else if (lowerDesc.includes(term)) {
            score += 2;
            commandHits++;
          }
        }
        if (commandHits > 0) matchedCommands.push(name);
      }
    }
    if (score <= 0) continue;
    const commands = (
      matchedCommands.length ? matchedCommands : commandEntries.map(([name]) => name)
    ).slice(0, MAX_DOMAIN_COMMANDS);
    scored.push({
      score,
      match: {
        domain: domain.name,
        description: compactOneLine(domain.description, MAX_DESCRIPTION_CHARS),
        ...(domain.skill && { skill: domain.skill.name }),
        commands,
      },
    });
  }
  return scored
    .sort(
      (left, right) =>
        right.score - left.score || left.match.domain.localeCompare(right.match.domain),
    )
    .slice(0, Math.max(0, limit))
    .map(({ match }) => match);
}
