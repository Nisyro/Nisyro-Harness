import { fieldAssertion } from './read-fields';
import { regionPath } from './locator';
import { semanticFields, hasSemanticField } from './locator-filter';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { page } from './automation';
import type { Tab } from './tab';
import type { requestWait } from './network';

const selector = z.string().trim().min(1).max(500);
const ref = z.string().min(1).max(80);
const text = z.string().min(1).max(512);
export const predicate = z.strictObject({
  ...semanticFields,
  fields: fieldAssertion.fields.optional(),
  selector: selector.optional(),
  text: text.optional(),
  state: z
    .enum([
      'visible',
      'hidden',
      'enabled',
      'disabled',
      'checked',
      'unchecked',
      'focused',
      'expanded',
      'collapsed',
      'invalid',
      'selected',
    ])
    .default('visible'),
  urlIncludes: text.optional(),
  count: z.int().nonnegative().max(50000).optional(),
  role: text.optional(),
  name: text.optional(),
  exact: z.boolean().optional(),
  within: z.union([ref, regionPath]).optional(),
});
export const fieldsOnlyMessage =
  'Use fields as a complete condition. Put selectors and regions on individual targets.';
export function validFieldTest(value: z.output<typeof predicate>) {
  return (
    !value.fields ||
    (!hasSemanticField(value) &&
      !value.selector &&
      !value.text &&
      !value.role &&
      !value.name &&
      !value.within &&
      value.exact === undefined &&
      value.count === undefined &&
      value.state === 'visible')
  );
}
export const pageTest = predicate
  .refine(validFieldTest, fieldsOnlyMessage)
  .refine(
    (value) =>
      Boolean(
        value.fields ||
        hasSemanticField(value) ||
        value.selector ||
        value.name ||
        value.role ||
        value.within ||
        value.urlIncludes ||
        value.text,
      ),
    'Provide a page condition.',
  )
  .refine(
    (value) => !(value.count !== undefined && value.state === 'hidden'),
    'Use count: 0 for no visible matches.',
  );

const label = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/);
const branch = z.strictObject({ label, condition: pageTest });
type Branch = z.output<typeof branch>;
const uniqueLabels = (items: Branch[]) =>
  new Set(items.map((item) => item.label)).size === items.length;
export const stopOn = z
  .array(branch)
  .min(1)
  .max(7)
  .refine(
    (items) => uniqueLabels(items) && items.every((item) => item.label !== 'success'),
    'Use distinct labels. The label success is reserved for the verification condition.',
  );
export const timing = {
  stableMs: z.int().min(0).max(5000).default(120),
  timeout: z.int().min(200).max(20000).default(5000),
};
export const validTiming = (input: { stableMs: number; timeout: number }) =>
  input.stableMs < input.timeout;
export const outcomeOptions = {
  outcomes: z.array(branch).min(2).max(8).refine(uniqueLabels, 'Use distinct outcome labels.'),
  ...timing,
};
export const conditionResult = z.object({
  matched: z.boolean(),
  count: z.int().nonnegative(),
  missingRegion: z.int().positive().max(6).optional(),
  pendingFields: z.array(z.string().max(40)).max(20).optional(),
});
const sample = conditionResult.extend({
  signature: z.string(),
});
type Evidence = {
  status: 'matched' | 'ambiguous' | 'timeout' | 'expired';
  label?: string;
  tests: (z.output<typeof conditionResult> & { label: string })[];
};
export class OutcomeMismatch extends Error {
  constructor(
    readonly outcome: Evidence,
    message?: string,
  ) {
    super(
      message ??
        (outcome.status === 'timeout'
          ? 'Outcome wait timed out. Inspect before continuing.'
          : outcome.status === 'ambiguous'
            ? 'Several outcomes matched. Inspect before continuing.'
            : 'Unexpected outcome: ' + outcome.label + '. Inspect before continuing.'),
    );
  }
}
export async function waitForOutcome(
  tab: Tab,
  input: { outcomes: Branch[]; stableMs: number; timeout: number },
  signal: AbortSignal,
  check: () => void,
  network?: z.output<typeof requestWait>,
  probe: (request: object) => Promise<unknown> = (request) => page(tab, request),
) {
  const { outcomes, stableMs, timeout } = input;
  const tests = outcomes.map((item) => ({ ...item.condition, stableMs }));
  const parse = z.array(sample).length(tests.length);
  const until = Date.now() + timeout;
  let last: Evidence['tests'] = [];
  let previous = '';
  let since = 0;
  let event: ReturnType<Tab['network']['query']> | undefined;
  const ensure = () => {
    signal.throwIfAborted();
    check();
  };
  do {
    ensure();
    if (tab.state.loading) {
      previous = '';
      last = [];
    } else {
      const samples = parse.parse(await probe({ action: 'probe', tests }));
      ensure();
      if (Date.now() >= until) break;
      if (tab.state.loading) {
        previous = '';
        last = [];
      } else {
        last = samples.map(({ matched, count, missingRegion, pendingFields }, index) => ({
          ...(missingRegion ? { missingRegion } : {}),
          ...(pendingFields ? { pendingFields } : {}),
          label: outcomes[index]!.label,
          matched,
          count,
        }));
        const matches = last.filter((test) => test.matched);
        const signature = JSON.stringify(
          samples.map((item) => (item.matched ? item.signature : null)),
        );
        if (signature !== previous) {
          since = Date.now();
          previous = signature;
        }
        if (network && !event) {
          const current = tab.network.query(network, 1);
          if (current.gap)
            throw new OutcomeMismatch(
              { status: 'expired', tests: last },
              'Network history expired. Inspect the page before continuing.',
            );
          if (current.requests.length) event = current;
        }
        if (matches.length && Date.now() - since >= stableMs) {
          if (matches.length > 1)
            return { outcome: { status: 'ambiguous', tests: last } satisfies Evidence };
          const match = matches[0]!.label;
          if (!network || match !== 'success' || event)
            return {
              outcome: { status: 'matched', label: match, tests: last } satisfies Evidence,
              ...(event ? { cursor: event.cursor, untrusted: { request: event.requests[0] } } : {}),
            };
        }
      }
    }
    await delay(Math.min(80, Math.max(0, until - Date.now())), undefined, { signal });
  } while (Date.now() < until);
  ensure();
  const outcome: Evidence = { status: 'timeout', tests: last };
  if (network && !event)
    throw new OutcomeMismatch(
      outcome,
      'No matching request completed. Check browser_network and verify the page before retrying.',
    );
  return { outcome };
}
