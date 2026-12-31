import { guidePath, guideAtPath } from './guide-path';
import { z } from 'zod';
import type { Command } from '../../../core/capabilities/commands';
import entry from './skill/SKILL.md?raw';
import research from './skill/references/research.md?raw';
import controls from './skill/references/controls.md?raw';
import programs from './skill/references/programs.md?raw';
import recovery from './skill/references/recovery.md?raw';
import frames from './skill/references/frames.md?raw';
import tables from './skill/references/tables.md?raw';
import visual from './skill/references/visual.md?raw';
import navigation from './skill/references/navigation.md?raw';
const topics = {
  research: {
    content: research,
    description: 'Open, wait for, compare and search background sources. Release disposable tabs.',
  },
  controls: {
    content: controls,
    description: 'Inspect page structure, disambiguate controls, edit forms and verify changes.',
  },
  programs: {
    content: programs,
    description: 'Plan guarded steps, wait for outcomes and verify asynchronous updates.',
  },
  recovery: {
    content: recovery,
    description:
      'Save and compare text across checkpoints, recover interrupted work and avoid duplicate input.',
  },
  frames: {
    content: frames,
    description: 'Read and operate embedded documents and collect tables inside frames.',
  },
  tables: {
    content: tables,
    description:
      'Collect paginated or scrolling lists, rank records and compute grouped counts or totals.',
  },
  visual: {
    content: visual,
    description: 'Target screenshots, inspect long pages, gather visual evidence and export PDF.',
  },
  navigation: {
    content: navigation,
    description: 'Resolve dynamic regions, follow links and popups and return to the original tab.',
  },
};
export const browserSkill = {
  name: 'in-app-browser',
  files: [
    { path: 'SKILL.md', content: entry },
    ...Object.entries(topics).map(([name, doc]) => ({
      path: 'references/' + name + '.md',
      content: doc.content,
    })),
  ],
};
const commands = z.enum([
  'browser_program',
  'browser_act',
  'browser_frame_read',
  'browser_frame_act',
  'browser_tab',
]);
export const guideRequest = z.union([
  z.strictObject({
    command: z.string().regex(/^browser_[a-z_]{1,64}$/),
    path: guidePath,
    action: z.string().trim().min(1).max(64).optional(),
  }),
  z.strictObject({}),
  z.strictObject({
    topic: z.enum([
      'research',
      'controls',
      'programs',
      'recovery',
      'frames',
      'tables',
      'visual',
      'navigation',
    ]),
    offset: z.int().nonnegative().default(0),
  }),
  z.strictObject({ command: commands, action: z.string().trim().min(1).max(64).optional() }),
]);
const shape = z.object({
  properties: z.record(z.string(), z.unknown()),
  required: z.array(z.string()).default([]),
});
const discriminator = z.object({
  const: z.string().optional(),
  enum: z.array(z.string()).optional(),
});
const actionCache = new WeakMap<z.ZodType, ReturnType<typeof actionList>>();
function actions(schema: z.ZodType, program: boolean) {
  const previous = actionCache.get(schema);
  if (previous) return previous;
  const list = actionList(schema, program);
  actionCache.set(schema, list);
  return list;
}
function actionList(schema: z.ZodType, program: boolean) {
  const json = z.toJSONSchema(schema, { io: 'input' });
  const node = program
    ? z.object({ properties: z.object({ steps: z.object({ items: z.unknown() }) }) }).parse(json)
        .properties.steps.items
    : json;
  const prefix = program ? '/properties/steps/items' : '';
  const alternatives = z
    .object({ anyOf: z.array(z.unknown()).optional(), oneOf: z.array(z.unknown()).optional() })
    .parse(node);
  const key = alternatives.oneOf ? 'oneOf' : alternatives.anyOf ? 'anyOf' : undefined;
  return (key ? alternatives[key]! : [node]).flatMap((option, index) => {
    const { properties, required } = shape.parse(option);
    const action = discriminator.parse(properties.action);
    const pointer = key ? prefix + '/' + key + '/' + index : prefix;
    return (action.enum ?? (action.const ? [action.const] : [])).map((name) => ({
      action: name,
      required,
      fields: Object.keys(properties),
      pointer,
    }));
  });
}
export function browserGuide(
  input: z.output<typeof guideRequest>,
  registry: Record<string, Command>,
) {
  if ('topic' in input) {
    const { topic, offset } = input;
    const source = topics[topic].content;
    if (offset >= source.length || (offset > 0 && /[\ud800-\udbff]/.test(source[offset - 1]!)))
      throw new Error('Use nextOffset from a previous guide page.');
    let end = Math.min(source.length, offset + 6000);
    if (end < source.length) {
      const paragraph = source.lastIndexOf('\n\n', end - 2);
      if (paragraph > offset + 3000) end = paragraph + 2;
      else if (/[\ud800-\udbff]/.test(source[end - 1]!)) end--;
    }
    return {
      topic,
      offset,
      text: source.slice(offset, end),
      ...(end < source.length ? { nextOffset: end } : {}),
    };
  }
  if ('command' in input) {
    const { command, action } = input;
    if (!Object.hasOwn(registry, command))
      throw new Error('Unknown browser command. Use help with domain browser.');
    const definition = registry[command]!;
    if ('path' in input && !action) {
      const { pointer, ...details } = guideAtPath(definition.schema, '', input.path);
      return {
        command,
        effect: definition.effect,
        scope: 'input',
        ...details,
        help: { command, view: 'schema', pointer },
      };
    }
    if (!commands.safeParse(command).success)
      throw new Error('Use a field path without action for this command.');
    const program = command === 'browser_program';
    const list = actions(definition.schema, program);
    const metadata = { command, effect: definition.effect, scope: program ? 'steps[]' : 'input' };
    if (!action) return { ...metadata, actions: list.map((item) => item.action) };
    const found = list.find((item) => item.action === action);
    if (!found)
      throw new Error(
        'Unknown action. Choose one of: ' + list.map((item) => item.action).join(', '),
      );
    if ('path' in input) {
      const { pointer, ...details } = guideAtPath(definition.schema, found.pointer, input.path);
      return { ...metadata, action, ...details, help: { command, view: 'schema', pointer } };
    }
    const { pointer, ...fields } = found;
    return {
      ...metadata,
      ...fields,
      help: { command, view: 'schema', ...(pointer ? { pointer } : {}) },
    };
  }
  return {
    topics: Object.entries(topics).map(([topic, item]) => ({
      topic,
      description: item.description,
    })),
    commands: commands.options,
    next: 'Request a topic or command and action. Add path with field names, [] for items, * for map entries or numeric choice indexes. Omit action for command input.',
  };
}
