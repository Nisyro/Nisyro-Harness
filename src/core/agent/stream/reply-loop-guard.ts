import type { AssistantMessageEvent } from '@earendil-works/pi-ai';

const LOOP_WINDOW = 256;
const LOOP_DISTINCT = 16;
const UNIT_MOST = 4096;
const UNIT_KEPT = 256;
const RUN_ON_UNITS = 3;
const TOOL_RUN_ON_UNITS = 16;
const TOOL_SINGLE_CHAR_RUN_ON_UNITS = 64;
const RUN_ON_DISTINCT = 8;

const LETTER = /\p{L}/u;
const DIGIT = /\p{Decimal_Number}/u;
const WORD_CHAR = /[\p{L}\p{Decimal_Number}_]/u;
const SPACE = /\s/u;
const LETTER_OR_DIGIT = /[\p{L}\p{Decimal_Number}]/u;
const VISIBLE = /\S/u;
const UNIT_TAIL = /[.!?。！？,，;；:：…\s]+$/u;
const TOKEN = /[\p{L}\p{Decimal_Number}_]+|\p{Extended_Pictographic}/gu;
const PICTOGRAPH = /\p{Extended_Pictographic}/u;

type UnitTrip = { kind: 'window'; units: number } | { kind: 'runOn'; characters: number };

export type ReplyLoopTrip =
  | {
      reasoning: boolean;
      channel?: 'reasoning' | 'text' | 'toolcall';
      kind: 'window';
      units: number;
    }
  | {
      reasoning: boolean;
      channel?: 'reasoning' | 'text' | 'toolcall';
      kind: 'runOn';
      characters: number;
    };

export function replyLoopMessage(trip: ReplyLoopTrip) {
  const channel = trip.channel === 'toolcall' ? 'tool call' : trip.reasoning ? 'reasoning' : 'text';
  return trip.kind === 'runOn'
    ? `Model stopped: its ${channel} repeated the same few words for ${trip.characters} characters without a break.`
    : `Model stopped: its ${channel} was stuck in a loop; its last ${LOOP_WINDOW} lines and sentences contain only ${trip.units} distinct ones.`;
}

class ToolCallRun {
  private current = '';
  private runOn = 0;
  private maxPeriod = 0;

  add(text: string): UnitTrip | undefined {
    if (!text.length) return undefined;
    this.current += text;
    while (this.current.length >= UNIT_MOST) {
      const chunk = this.current.slice(0, UNIT_MOST);
      this.current = this.current.slice(UNIT_MOST);
      const period = periodicPeriod(chunk);
      if (period !== undefined) {
        this.runOn += 1;
        this.maxPeriod = Math.max(this.maxPeriod, period);
        const limit = this.maxPeriod === 1 ? TOOL_SINGLE_CHAR_RUN_ON_UNITS : TOOL_RUN_ON_UNITS;
        if (this.runOn >= limit) return { kind: 'runOn', characters: this.runOn * UNIT_MOST };
      } else {
        this.runOn = 0;
        this.maxPeriod = 0;
      }
    }
    return undefined;
  }
}

class UnitRun {
  private current = '';
  private stop = false;
  private lettered = false;
  private readonly ring: string[] = [];
  private total = 0;
  private readonly counts = new Map<string, number>();
  private runOn = 0;

  add(text: string): UnitTrip | undefined {
    for (const char of text) {
      if (char === '\n' || (this.stop && SPACE.test(char))) {
        const trip = this.end();
        if (trip) return trip;
        continue;
      }
      this.current += char;
      if (char === '.' || char === '!' || char === '?') this.stop = this.lettered;
      else if (char === '。' || char === '！' || char === '？') {
        const trip = this.end();
        if (trip) return trip;
        continue;
      } else {
        this.stop = false;
        this.lettered = this.lettered || LETTER.test(char);
      }
      if (this.current.length < UNIT_MOST) continue;
      if (runOnWords(this.current)) {
        this.runOn += 1;
        if (this.runOn >= RUN_ON_UNITS)
          return { kind: 'runOn', characters: this.runOn * UNIT_MOST };
      } else this.runOn = 0;
      const trip = this.end();
      if (trip) return trip;
    }
    return undefined;
  }

  private end(): UnitTrip | undefined {
    const raw = this.current;
    if (raw.length < UNIT_MOST && (raw.length < UNIT_MOST / 8 || !runOnWords(raw))) this.runOn = 0;
    this.current = '';
    this.stop = false;
    this.lettered = false;
    const key = unitKey(raw);
    if (key === undefined) return undefined;
    const slot = this.total % LOOP_WINDOW;
    if (this.total >= LOOP_WINDOW) {
      const previous = this.ring[slot]!;
      const count = this.counts.get(previous)!;
      if (count > 1) this.counts.set(previous, count - 1);
      else this.counts.delete(previous);
    }
    this.ring[slot] = key;
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    this.total += 1;
    if (this.total < LOOP_WINDOW || this.counts.size > LOOP_DISTINCT) return undefined;
    return { kind: 'window', units: this.counts.size };
  }
}

function periodicPeriod(text: string): number | undefined {
  const worded = hasWordOrEmoji(text);
  if (!worded && (LETTER_OR_DIGIT.test(text) || !VISIBLE.test(text))) return undefined;
  for (let size = 1; size <= 64 && 4 * size <= text.length; size += 1) {
    let index = size;
    while (index < text.length && text[index] === text[index - size]) index += 1;
    if (index === text.length) return size;
  }
  return undefined;
}

function runOnWords(text: string): boolean {
  if (periodicPeriod(text) !== undefined) return true;
  if (!hasWordOrEmoji(text)) return false;
  const words = new Set<string>();
  let count = 0;
  for (const [word] of text.toLowerCase().matchAll(TOKEN)) {
    count += 1;
    words.add(word);
    if (words.size > RUN_ON_DISTINCT) return false;
  }
  return count * 32 >= text.length;
}

function unitKey(raw: string): string | undefined {
  const text = raw.trim().replace(UNIT_TAIL, '');
  if (!hasWordOrEmoji(text)) return undefined;
  const lower = text.toLowerCase();
  return lower.length > UNIT_KEPT ? lower.slice(0, UNIT_KEPT) : lower;
}

function hasWordOrEmoji(text: string) {
  return hasWord(text) || PICTOGRAPH.test(text);
}

function hasWord(text: string) {
  let letters = false;
  let digits = false;
  for (const char of `${text} `) {
    if (WORD_CHAR.test(char)) {
      letters = letters || LETTER.test(char);
      digits = digits || DIGIT.test(char);
      continue;
    }
    if (letters && !digits) return true;
    letters = false;
    digits = false;
  }
  return false;
}

export class ReplyLoopGuard {
  private readonly thinking = new UnitRun();
  private readonly text = new UnitRun();
  private readonly toolCalls = new Map<number, ToolCallRun>();
  private spoke = false;

  get hasSpoken() {
    return this.spoke;
  }

  feed(event: AssistantMessageEvent): ReplyLoopTrip | undefined {
    if (event.type === 'text_delta') {
      if (event.delta.trim().length > 0) this.spoke = true;
      const trip = this.text.add(event.delta);
      return trip && { ...trip, reasoning: false, channel: 'text' };
    }
    if (event.type === 'toolcall_start') {
      this.spoke = true;
      this.toolCalls.set(event.contentIndex, new ToolCallRun());
      return undefined;
    }
    if (event.type === 'toolcall_delta') {
      this.spoke = true;
      let run = this.toolCalls.get(event.contentIndex);
      if (!run) {
        run = new ToolCallRun();
        this.toolCalls.set(event.contentIndex, run);
      }
      const trip = run.add(event.delta);
      return trip && { ...trip, reasoning: false, channel: 'toolcall' };
    }
    if (event.type === 'toolcall_end') {
      this.toolCalls.delete(event.contentIndex);
      return undefined;
    }
    if (event.type === 'thinking_delta') {
      const trip = this.thinking.add(event.delta);
      return trip && { ...trip, reasoning: true, channel: 'reasoning' };
    }
    return undefined;
  }
}
