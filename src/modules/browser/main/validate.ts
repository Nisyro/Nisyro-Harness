import type { ProgramLedger } from './programs';
import { z } from 'zod';
import type { Command } from '../../../core/capabilities/commands';

export const validationRequest = z.strictObject({
  command: z.string().regex(/^browser_[a-z_]{1,64}$/),
  input: z.record(z.string(), z.unknown()),
});
const steps = z.object({ steps: z.array(z.unknown()) });
const boundPlan = steps.extend({
  programId: z.uuid(),
  tabId: z.uuid(),
  revision: z.int(),
  resumeFrom: z.int().optional(),
});
const action = z.object({ action: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/) });
function details(issue: z.core.$ZodIssue) {
  switch (issue.code) {
    case 'invalid_type':
      return 'Expected ' + issue.expected + '.';
    case 'too_small':
      return 'Minimum ' + String(issue.minimum) + '.';
    case 'too_big':
      return 'Maximum ' + String(issue.maximum) + '.';
    case 'invalid_format':
      return 'Invalid ' + issue.format + ' format.';
    case 'unrecognized_keys':
      return 'Remove unsupported fields.';
    case 'invalid_value':
      return 'Choose a supported value.';
    case 'custom':
      return issue.message.slice(0, 240);
    case 'invalid_union':
      return 'Choose one supported input shape.';
    default:
      return 'Check the parameter definition.';
  }
}
function messages(
  issues: z.core.$ZodIssue[],
  prefix: PropertyKey[] = [],
  depth = 0,
): { path: string; code: string; message: string }[] {
  const result = [];
  for (const issue of issues) {
    if (result.length > 12) break;
    const path = [...prefix, ...issue.path];
    if (issue.code === 'invalid_union' && issue.errors.length && depth < 10) {
      const score = (branch: z.core.$ZodIssue[]) =>
        branch.reduce(
          (cost, problem) =>
            cost +
            (problem.code === 'invalid_value' && problem.path.at(-1) === 'action'
              ? 1000
              : problem.code === 'unrecognized_keys'
                ? problem.keys.length * 3
                : 1),
          0,
        );
      const closest = issue.errors.reduce((best, branch) =>
        score(branch) < score(best) ? branch : best,
      );
      if (closest.length && score(closest) < 1000) {
        result.push(...messages(closest, path, depth + 1));
        continue;
      }
    }
    const pointer = (parts: PropertyKey[]) =>
      parts.length
        ? '/' +
          parts
            .map((key) => String(key).slice(0, 80).replaceAll('~', '~0').replaceAll('/', '~1'))
            .join('/')
        : '';
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys.slice(0, 13))
        result.push({ path: pointer([...path, key]), code: issue.code, message: details(issue) });
    } else result.push({ path: pointer(path), code: issue.code, message: details(issue) });
  }
  return result.slice(0, 13);
}
export function validateBrowserInput(
  { command, input }: z.output<typeof validationRequest>,
  registry: Record<string, Command>,
  ledger: ProgramLedger,
) {
  if (command === 'browser_validate' || !Object.hasOwn(registry, command))
    throw new Error('Choose another registered browser command. Use help with domain browser.');
  const definition = registry[command]!;
  const parsed = definition.schema.safeParse(input);
  const metadata = { command, effect: definition.effect, executed: false };
  if (parsed.success) {
    if (command === 'browser_program' && input.programId !== undefined) {
      const plan = boundPlan.parse(parsed.data);
      try {
        return { ...metadata, valid: true, checkpoint: ledger.checkPlan(plan) };
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        return {
          ...metadata,
          valid: false,
          truncated: false,
          errors: [{ path: '/programId', code: 'checkpoint', message: error.message }],
          next: { command: 'browser_program_status', input: { programId: plan.programId } },
        };
      }
    }
    return { ...metadata, valid: true };
  }
  const problems = messages(parsed.error.issues);
  const program = command === 'browser_program' ? steps.safeParse(input) : undefined;
  const errors = problems.slice(0, 12).map((problem) => {
    const index = program?.success ? /^\/steps\/(\d+)(?:\/|$)/.exec(problem.path)?.[1] : undefined;
    const step = index === undefined ? undefined : Number(index);
    const item = step !== undefined && program?.success ? program.data.steps[step] : input;
    const operation = action.safeParse(item);
    const known = [
      'browser_program',
      'browser_act',
      'browser_frame_read',
      'browser_frame_act',
      'browser_tab',
    ].includes(command);
    return {
      ...problem,
      ...(step !== undefined ? { step } : {}),
      ...(known
        ? { guide: { command, ...(operation.success ? { action: operation.data.action } : {}) } }
        : {}),
    };
  });
  return { ...metadata, valid: false, errors, truncated: problems.length > 12 };
}
