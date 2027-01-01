import { createHash } from 'node:crypto';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export const RUNAWAY_REMIND_AFTER = 3;
export const RUNAWAY_STOP_AFTER = 5;

const MAX_FINGERPRINT_BYTES = 16 * 1024;
const MAX_SERIALIZE_DEPTH = 32;
const MAX_SERIALIZE_KEYS = 1024;

const REMINDER = `[runaway guard] This exact call has now returned the same result ${RUNAWAY_REMIND_AFTER} times. Repeating it will not change the outcome. Use what you already have, change the approach, or tell the user what is blocking you. This reminder applies to the current turn only; do not save it to memory.`;

const cycleReminder =
  '[runaway guard] Several rounds repeated the same sequence of tool calls and results. Reuse the evidence you have and try another approach if the task is not advancing. This applies to the current turn only.';
const longestCycle = 6;

const IGNORED_ERROR_CODES = new Set(['USER_STEERED', 'PERMISSION_DENIED']);

const ERROR_CATEGORIES: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: 'timeout', pattern: /timeout|timed out|deadline exceeded/ },
  { name: 'rate_limit', pattern: /rate.?limit|too many requests|\b429\b/ },
  { name: 'network', pattern: /network|econn|socket|dns|connection reset/ },
  { name: 'auth', pattern: /unauth|invalid api key|\b401\b/ },
  { name: 'permission', pattern: /permission|forbidden|access denied|\b403\b/ },
  { name: 'not_found', pattern: /not found|enoent|\b404\b/ },
  { name: 'invalid_argument', pattern: /invalid argument|validation failed|bad request|\b400\b/ },
  { name: 'process_exit', pattern: /exit code|non-zero|process failed/ },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function serializeBounded(value: unknown): string {
  const parts: string[] = [];
  let bytes = 0;
  let overflow = false;
  const seen = new Set<object>();
  const append = (chunk: string): boolean => {
    const size = Buffer.byteLength(chunk);
    if (bytes + size > MAX_FINGERPRINT_BYTES) {
      overflow = true;
      return false;
    }
    bytes += size;
    parts.push(chunk);
    return true;
  };
  const visit = (item: unknown, depth: number): boolean => {
    if (depth > MAX_SERIALIZE_DEPTH) {
      overflow = true;
      return false;
    }
    if (item === null || typeof item === 'boolean') return append(JSON.stringify(item));
    if (typeof item === 'number')
      return append(Number.isFinite(item) ? JSON.stringify(item) : '"[non-finite]"');
    if (typeof item === 'string') {
      if (item.length > MAX_FINGERPRINT_BYTES / 2) {
        const head = item.slice(0, 4096);
        const tail = item.slice(-4096);
        return append(JSON.stringify(`str:${item.length}:${head}\u0000${tail}`));
      }
      return append(JSON.stringify(item));
    }
    if (Array.isArray(item)) {
      if (seen.has(item)) return append('"[cycle]"');
      seen.add(item);
      let ok = append('[');
      for (let i = 0; ok && i < item.length; i++) {
        if (i > 0) ok = append(',');
        if (ok) ok = visit(item[i], depth + 1);
      }
      if (ok) ok = append(']');
      seen.delete(item);
      return ok;
    }
    if (isRecord(item)) {
      if (seen.has(item)) return append('"[cycle]"');
      seen.add(item);
      const keys = Object.keys(item).sort((left, right) => left.localeCompare(right));
      if (keys.length > MAX_SERIALIZE_KEYS) {
        seen.delete(item);
        overflow = true;
        return false;
      }
      let ok = append('{');
      for (let i = 0; ok && i < keys.length; i++) {
        const key = keys[i]!;
        if (i > 0) ok = append(',');
        if (ok) ok = append(JSON.stringify(key));
        if (ok) ok = append(':');
        if (ok) ok = visit(item[key], depth + 1);
      }
      if (ok) ok = append('}');
      seen.delete(item);
      return ok;
    }
    return append(JSON.stringify(typeof item));
  };
  visit(value, 0);
  const body = parts.join('');
  return overflow ? `truncated:${bytes}:${body}` : body;
}

const fingerprint = (...parts: unknown[]) =>
  createHash('sha256').update(serializeBounded(parts)).digest('hex');

const waits = (toolName: string, input: Record<string, unknown>) =>
  toolName === 'task_output' && input.wait === true;

function structuredErrorCode(details: unknown): string | undefined {
  if (!isRecord(details)) return undefined;
  for (const key of ['errorCode', 'error_code', 'code', 'status']) {
    const value = details[key];
    if (typeof value === 'string' && value.length > 0 && value.length <= 128) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

function firstErrorText(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  for (const block of content) {
    if (!isRecord(block) || block.type !== 'text') continue;
    const text = block.text;
    if (typeof text === 'string' && text.length > 0 && text.length <= 4096) return text;
  }
  return undefined;
}

export function classifyToolErrorFamily(
  toolName: string,
  details: unknown,
  content: unknown,
): string | undefined {
  const code = structuredErrorCode(details);
  if (code) {
    if (IGNORED_ERROR_CODES.has(code)) return undefined;
    return `${toolName}:code:${code}`;
  }
  const text = firstErrorText(content);
  if (!text) return undefined;
  const normalized = text.toLowerCase();
  const category = ERROR_CATEGORIES.find(({ pattern }) => pattern.test(normalized))?.name;
  if (category) return `${toolName}:category:${category}`;
  const bounded = normalized.replace(/\s+/g, ' ').trim().slice(0, 512);
  return bounded ? `${toolName}:text:${bounded}` : undefined;
}

type Streak = { result: string; count: number; step: number };
type ErrorStreak = { family: string; count: number; step: number };

class ToolLoopHistory {
  private readonly streaks = new Map<string, Streak>();
  private readonly errorStreaks = new Map<string, ErrorStreak>();
  private readonly recent: string[] = [];
  private readonly round = new Map<string, string>();
  private step = 0;
  private skipRound = false;
  private cycleWarned = false;
  private expected?: string;

  beginRound() {
    this.expected = undefined;
    if (!this.round.size || this.skipRound) {
      this.recent.length = 0;
      this.cycleWarned = false;
    } else {
      this.recent.push(this.roundFingerprint());
      if (this.recent.length > longestCycle * RUNAWAY_REMIND_AFTER) this.recent.shift();
      this.expected = this.nextInCycle();
      if (!this.expected) this.cycleWarned = false;
    }
    this.round.clear();
    this.skipRound = false;
    this.step++;
    for (const [action, streak] of this.streaks)
      if (this.step - streak.step > 2) this.streaks.delete(action);
    for (const [tool, streak] of this.errorStreaks)
      if (this.step - streak.step > 2) this.errorStreaks.delete(tool);
  }

  wait() {
    this.skipRound = true;
    this.streaks.clear();
    this.errorStreaks.clear();
  }

  blocked(action: string) {
    const prior = this.streaks.get(action);
    return prior && prior.step !== this.step && prior.count >= RUNAWAY_STOP_AFTER - 1;
  }

  observe(action: string, result: string) {
    const observed = this.round.get(action);
    if (observed !== undefined) {
      if (observed !== result) {
        this.streaks.delete(action);
        this.skipRound = true;
      }
      return;
    }
    this.round.set(action, result);
    const prior = this.streaks.get(action);
    const count = prior?.result === result ? prior.count + 1 : 1;
    this.streaks.set(action, { result, count, step: this.step });
    if (count === RUNAWAY_REMIND_AFTER) return REMINDER;
  }

  observeError(toolName: string, isError: boolean, details: unknown, content: unknown) {
    if (!isError) {
      this.errorStreaks.delete(toolName);
      return;
    }
    const family = classifyToolErrorFamily(toolName, details, content);
    if (!family) return;
    const prior = this.errorStreaks.get(toolName);
    if (prior?.step === this.step) return;
    const count = prior?.family === family ? prior.count + 1 : 1;
    this.errorStreaks.set(toolName, { family, count, step: this.step });
    if (count === RUNAWAY_REMIND_AFTER)
      return `[runaway guard] ${toolName} has failed ${RUNAWAY_REMIND_AFTER} times in a row with the same error family (${family}). Stop repeating the same failing pattern; inspect the root cause, change your approach, or report the blocker to the user. This reminder applies to the current turn only; do not save it to memory.`;
  }

  cycleReminder() {
    if (
      this.skipRound ||
      this.cycleWarned ||
      !this.expected ||
      this.roundFingerprint() !== this.expected
    )
      return;
    this.cycleWarned = true;
    return cycleReminder;
  }

  private roundFingerprint() {
    return fingerprint([...this.round].sort(([left], [right]) => left.localeCompare(right)));
  }

  private nextInCycle() {
    const trace = this.recent;
    if (trace.length >= 3) {
      const a = trace[trace.length - 3]!;
      const b = trace[trace.length - 2]!;
      const c = trace[trace.length - 1]!;
      if (a !== b && a === c) return b;
    }
    for (
      let period = 3;
      period <= longestCycle && period * RUNAWAY_REMIND_AFTER <= trace.length;
      period++
    ) {
      const start = trace.length - period * RUNAWAY_REMIND_AFTER;
      const pattern = trace.slice(-period);
      if (new Set(pattern).size < 3) continue;
      if (trace.slice(start).every((item, index) => item === pattern[index % period]))
        return pattern[0];
    }
  }
}

export function guardRunaway(api: ExtensionAPI, onStop: (toolName: string) => void) {
  let history = new ToolLoopHistory();
  const reminders = new Map<string, string>();
  let stopped = false;
  const stopReason =
    '[runaway guard] Stopped: the same call returned the same result ' +
    (RUNAWAY_STOP_AFTER - 1) +
    ' times. End the turn and tell the user what is blocking you.';
  api.on('agent_start', () => {
    history = new ToolLoopHistory();
    reminders.clear();
    stopped = false;
  });
  api.on('turn_start', () => {
    history.beginRound();
    reminders.clear();
  });
  api.on('tool_call', ({ toolName, input }) => {
    if (stopped) return { block: true, reason: stopReason, terminate: true };
    if (waits(toolName, input)) {
      history.wait();
      return;
    }
    if (!history.blocked(fingerprint(toolName, input))) return;
    stopped = true;
    onStop(toolName);
    return { block: true, reason: stopReason, terminate: true };
  });
  api.on(
    'tool_result',
    ({
      toolName,
      toolCallId,
      parentToolCallId,
      input,
      content,
      structuredContent,
      details,
      isError,
    }) => {
      if (stopped || waits(toolName, input)) return;
      const repeated = history.observe(
        fingerprint(toolName, input),
        fingerprint(content, structuredContent, isError),
      );
      const errorReminder = history.observeError(toolName, isError, details, content);
      const pending = reminders.get(toolCallId);
      if (pending !== undefined) reminders.delete(toolCallId);
      const reminder = pending ?? repeated ?? errorReminder;
      if (parentToolCallId) {
        if (reminder && !reminders.has(parentToolCallId)) reminders.set(parentToolCallId, reminder);
        return;
      }
      const text = reminder ?? history.cycleReminder();
      if (!text) return;
      return {
        content: [...content, { type: 'text' as const, text }],
        structuredContent,
      };
    },
  );
}
