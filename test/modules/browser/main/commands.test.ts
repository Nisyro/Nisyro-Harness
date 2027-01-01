import { commandHelp } from '../../../../src/core/capabilities/catalog/command-help';
import { catalogBudget } from '../../../../src/core/capabilities/catalog/definition';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { browserDomain } from '../../../../src/modules/browser/main/commands';
import {
  browser,
  clearBrowsers,
  openLink,
  releaseBrowser,
  listBrowsers,
} from '../../../../src/modules/browser/main/browser';
import { browserPreferences } from '../../../../src/modules/browser/contract';
import { preferences } from '../../../../src/modules/browser/main/preferences';
import { assertSessionPathAccess } from '../../../../src/core/agent/sandbox/scoped-files';
import { emit } from '../../../../src/core/ports';

vi.mock('../../../../src/core/ports', () => ({ emit: vi.fn() }));
vi.mock('../../../../src/modules/browser/main/history', () => ({ recentPages: () => [] }));
vi.mock('../../../../src/modules/browser/main/preferences', () => ({
  preferences: vi.fn(() => ({ agent: true, internal: true })),
  bookmarks: () => [],
}));
vi.mock('../../../../src/modules/workspace', () => ({}));
vi.mock('../../../../src/core/agent/sandbox/scoped-files', () => ({
  assertSessionPathAccess: vi.fn(),
}));
vi.mock('electron', () => ({}));
const session = crypto.randomUUID();
const tools = browserDomain.commands;
it('bounds alternative field queries and keeps them consistent across checks and inputs', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 1 };
  const frameId = 'a'.repeat(32);
  const field = { label: 'City', placeholder: 'Enter city' };
  const anyOf = [field, { selector: '#city', exact: false }];
  for (const [target, valid] of [
    [field, true],
    [{ anyOf }, true],
    [{ anyOf, role: 'textbox', exact: false }, true],
    [{ placeholder: 'City' }, true],
    [{ visibleText: 'City' }, true],
    [{ role: 'button', visibleText: 'Open', exact: false }, true],
    [{ anyOf: [{ visibleText: 'View' }, { visibleText: 'Open' }] }, true],
    [{ visibleText: '   ' }, false],
    [{ visibleText: 'x'.repeat(513) }, false],
    [{ anyOf: [field, { visibleText: '  ' }] }, false],
    [{ label: '   ' }, false],
    [{ placeholder: 'x'.repeat(513) }, false],
    [{ anyOf: [field] }, false],
    [{ anyOf: [field, {}] }, false],
    [{ anyOf: [{ ref: 'test' }, field] }, false],
    [{ anyOf: [field, { anyOf }] }, false],
    [{ anyOf: Array(7).fill(field) }, false],
    [{ anyOf: [field, { exact: false }] }, false],
  ] as const) {
    expect(tools.browser_locate.schema.safeParse({ ...binding, ...target }).success).toBe(valid);
    expect(tools.browser_wait.schema.safeParse({ tabId: binding.tabId, ...target }).success).toBe(
      valid,
    );
    expect(tools.browser_probe.schema.safeParse({ ...binding, tests: [target] }).success).toBe(
      valid,
    );
    expect(
      tools.browser_frame_read.schema.safeParse({
        ...binding,
        frameId,
        action: 'locate',
        ...target,
      }).success,
    ).toBe(valid);
    const step = { action: 'fill', target, text: 'Bath' };
    expect(tools.browser_frame_act.schema.safeParse({ ...binding, frameId, ...step }).success).toBe(
      valid,
    );
    expect(
      tools.browser_program.schema.safeParse({
        ...binding,
        steps: [step, { action: 'assertForm', fields: [{ target, expected: { value: 'Bath' } }] }],
      }).success,
    ).toBe(valid);
  }
  expect(tools.browser_locate.schema.safeParse({ ...binding, ref: 'x', anyOf }).success).toBe(
    false,
  );
});
it('accepts visible text for scoped fields and rejects text modifiers on pinned refs', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 1 };
  const target = {
    role: 'button',
    visibleText: 'View',
    within: { selector: 'article', has: { visibleText: 'Order 77' } },
  };
  expect(
    tools.browser_program.schema.safeParse({ ...binding, steps: [{ action: 'click', target }] })
      .success,
  ).toBe(true);
  expect(
    tools.browser_locate.schema.safeParse({ ...binding, ref: 'item', visibleText: 'View' }).success,
  ).toBe(false);
  expect(
    tools.browser_program.schema.safeParse({
      ...binding,
      steps: [{ action: 'click', target: { ref: 'item', visibleText: 'View' } }],
    }).success,
  ).toBe(false);
});
it('uses bounded nonrecursive region paths across previews, edits and form guards', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 1 },
    frameId = 'a'.repeat(32);
  const region = { selector: 'section', has: { visibleText: 'Active' } };
  for (const [within, valid] of [
    [[region], true],
    [[region, { role: 'group', name: 'Destination' }], true],
    [Array(6).fill(region), true],
    [[], false],
    [Array(7).fill(region), false],
    [[{ ref: 'old' }], false],
    [[{ ...region, within: [region] }], false],
    [[{ ...region, waitMs: 1 }], false],
    [[{ hasText: 'alone' }], false],
    [[{}], false],
  ] as const) {
    const target = { within, label: 'City' };
    const fields = [{ target, expected: { value: 'Delft' } }];
    expect(tools.browser_locate.schema.safeParse({ ...binding, ...target }).success).toBe(valid);
    expect(
      tools.browser_frame_read.schema.safeParse({
        ...binding,
        frameId,
        action: 'locate',
        ...target,
      }).success,
    ).toBe(valid);
    expect(
      tools.browser_frame_act.schema.safeParse({
        ...binding,
        frameId,
        action: 'fill',
        target,
        text: 'Delft',
      }).success,
    ).toBe(valid);
    expect(
      tools.browser_program.schema.safeParse({
        ...binding,
        steps: [
          { action: 'fill', target, text: 'Delft' },
          { action: 'assertForm', fields },
          { action: 'click', target: { selector: 'button' }, requireForm: fields },
        ],
      }).success,
    ).toBe(valid);
  }
});
it('shares bounded region paths between waits, observations, guards and verified outcomes', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 3 };
  const frameId = 'a'.repeat(32);
  const row = { selector: '.row', has: { visibleText: 'Cart 18' } };
  for (const [within, valid] of [
    [[row], true],
    [Array(6).fill(row), true],
    [Array(7).fill(row), false],
    [[], false],
    [[{ ...row, within: [row] }], false],
    ['pinned', true],
  ] as const) {
    const condition = { within, role: 'button', name: 'Post', count: 0 };
    const outcomes = [
      { label: 'removed', condition },
      { label: 'pending', condition: { ...condition, count: 1 } },
    ];
    expect(
      tools.browser_wait.schema.safeParse({ tabId: binding.tabId, ...condition }).success,
    ).toBe(valid);
    expect(tools.browser_probe.schema.safeParse({ ...binding, tests: [condition] }).success).toBe(
      valid,
    );
    expect(tools.browser_outcome.schema.safeParse({ ...binding, outcomes }).success).toBe(valid);
    expect(
      tools.browser_frame_read.schema.safeParse({
        ...binding,
        frameId,
        action: 'probe',
        tests: [condition],
      }).success,
    ).toBe(valid);
    const click = { action: 'click', target: { selector: 'button' }, verify: { condition } };
    expect(
      tools.browser_frame_act.schema.safeParse({ ...binding, frameId, ...click }).success,
    ).toBe(valid);
    expect(
      tools.browser_program.schema.safeParse({
        ...binding,
        steps: [
          { action: 'wait', condition },
          { action: 'require', condition },
          { ...click, when: condition },
        ],
      }).success,
    ).toBe(valid);
  }
});
it('binds named snapshots to a revision and validates reads across standalone and embedded commands', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 1 };
  const frameId = 'a'.repeat(32);
  const field = { name: 'city', target: { label: 'City' }, read: 'value' };
  const command = tools.browser_read_fields;
  expect(command.effect).toBe('read');
  expect(command.schema.safeParse({ fields: [field], tabId: binding.tabId }).success).toBe(false);
  for (const [fields, valid] of [
    [[field], true],
    [[field, { name: 'title', target: { selector: 'h1' } }], true],
    [Array.from({ length: 20 }, (_, i) => ({ ...field, name: 'v' + i })), true],
    [[], false],
    [[field, field], false],
    [[{ ...field, read: 'innerHTML' }], false],
    [[{ ...field, name: 'bad key' }], false],
    [[{ ...field, target: { ...field.target, waitMs: 200 } }], false],
    [Array.from({ length: 21 }, (_, i) => ({ ...field, name: 'v' + i })), false],
  ] as const) {
    const request = { action: 'readFields', fields };
    expect(command.schema.safeParse({ ...binding, fields }).success).toBe(valid);
    expect(
      tools.browser_frame_read.schema.safeParse({ ...binding, frameId, ...request }).success,
    ).toBe(valid);
    expect(
      tools.browser_program.schema.safeParse({
        ...binding,
        steps: [request, { action: 'frameRead', frameId, request }],
      }).success,
    ).toBe(valid);
  }
});
it('checks snapshot expectation types before guarded clicks and frame assertions', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 2 };
  const frameId = 'a'.repeat(32);
  const target = { selector: '#amount' };
  for (const [read, expected, valid] of [
    ['text', '', true],
    ['value', '10', true],
    ['role', 'button', true],
    ['datetime', '2026-12-01', true],
    ['checked', 'mixed', true],
    ['checked', false, true],
    ['checked', 'true', false],
    ['selected', ['x', 'y'], true],
    ['selected', 'x', false],
    ['enabled', false, true],
    ['expanded', 'false', false],
    ['text', 42, false],
    ['ref', '', false],
    ['ref', 'a-1', true],
    ['value', 'x'.repeat(4001), false],
  ] as const) {
    const fields = [{ name: 'amount', target, read, expected }];
    const request = { action: 'click', target, requireFields: fields };
    const assertion = { action: 'assertFields', fields };
    expect(
      tools.browser_program.schema.safeParse({ ...binding, steps: [assertion, request] }).success,
    ).toBe(valid);
    expect(
      tools.browser_frame_read.schema.safeParse({ ...binding, frameId, ...assertion }).success,
    ).toBe(valid);
    expect(
      tools.browser_frame_act.schema.safeParse({ ...binding, frameId, ...request }).success,
    ).toBe(valid);
    expect(
      tools.browser_act.schema.safeParse({
        ...binding,
        action: 'click',
        selector: '#save',
        requireFields: fields,
      }).success,
    ).toBe(valid);
  }
  const guard = { action: 'click', requireFields: [{ name: 'amount', target, expected: '10' }] };
  for (const extra of [
    { selector: '#save' },
    { ...binding, x: 1, y: 1 },
    { ...binding, selector: '#save', requireFields: [] },
    {
      ...binding,
      selector: '#save',
      requireFields: [...guard.requireFields, ...guard.requireFields],
    },
  ])
    expect(tools.browser_act.schema.safeParse({ ...guard, ...extra }).success).toBe(false);
});
it('accepts exact field outcomes and rejects conflicting selectors in waits and verification', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 1 };
  const frameId = 'a'.repeat(32);
  const target = { label: 'Amount' };
  const field = { name: 'amount', target, read: 'value', expected: '10' };
  const fields = [field];
  for (const [condition, valid] of [
    [{ fields }, true],
    [{ fields, urlIncludes: 'review' }, true],
    [{ fields, role: 'button' }, false],
    [{ fields, selector: 'input' }, false],
    [{ fields, exact: false }, false],
    [{ fields, within: 'row' }, false],
    [{ fields, count: 0 }, false],
    [{ fields, state: 'hidden' }, false],
    [{ fields: [] }, false],
    [{ fields: [field, field] }, false],
    [{ fields: [{ ...field, expected: 10 }] }, false],
  ] as const) {
    const verify = { condition };
    expect(tools.browser_probe.schema.safeParse({ ...binding, tests: [condition] }).success).toBe(
      valid,
    );
    expect(
      tools.browser_wait.schema.safeParse({ tabId: binding.tabId, ...condition }).success,
    ).toBe(valid);
    expect(
      tools.browser_frame_act.schema.safeParse({
        ...binding,
        frameId,
        action: 'click',
        target,
        verify,
      }).success,
    ).toBe(valid);
    expect(
      tools.browser_program.schema.safeParse({
        ...binding,
        steps: [
          { action: 'wait', condition },
          { action: 'require', condition },
          { action: 'click', target, verify },
        ],
      }).success,
    ).toBe(valid);
  }
});
it('requires bounded nonzero wheel movement and one target across direct and planned inputs', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 0 };
  const frameId = 'a'.repeat(32);
  const target = { role: 'canvas', name: 'Chart' };
  for (const [delta, valid] of [
    [{ deltaY: -245 }, true],
    [{ deltaX: 100, deltaY: 0 }, true],
    [{ deltaX: 1, deltaY: -4000 }, true],
    [{ deltaY: 4001 }, false],
    [{ deltaY: 1.1 }, false],
    [{}, false],
    [{ deltaY: 0 }, false],
  ] as const) {
    const request = { action: 'wheel', target, ...delta };
    expect(
      tools.browser_act.schema.safeParse({ ...binding, action: 'wheel', x: 0, y: 0, ...delta })
        .success,
    ).toBe(valid);
    expect(
      tools.browser_frame_act.schema.safeParse({ ...binding, frameId, ...request }).success,
    ).toBe(valid);
    for (const step of [request, { action: 'frameAct', frameId, request }])
      expect(tools.browser_program.schema.safeParse({ ...binding, steps: [step] }).success).toBe(
        valid,
      );
  }
  const request = { action: 'wheel', deltaY: 20 };
  for (const spec of [
    {},
    { ref: 'r' },
    { ...binding, ref: 'r', x: 1, y: 1 },
    { ...binding, x: 20 },
    { ...binding, ref: 'r', selector: 'canvas' },
    { ...binding },
  ])
    expect(tools.browser_act.schema.safeParse({ ...request, ...spec }).success).toBe(false);
  expect(
    tools.browser_act.schema.safeParse({
      ...binding,
      ...request,
      imagePoint: { captureId: crypto.randomUUID(), unit: 'fraction', x: 0.5, y: 0.5 },
    }).success,
  ).toBe(true);
});
it('binds range selection to reviewed controls in the correct document', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 0 };
  const frameId = 'b'.repeat(32);
  const range = { value: 'A😀B', start: 1, end: 3 };
  const base = { action: 'selectText', range };
  for (const input of [
    base,
    { ...binding, ...base },
    { ...base, ref: 'item' },
    { ...binding, ...base, selector: 'textarea' },
    { ...binding, ...base, ref: 'item', text: 'replacement' },
  ])
    expect(tools.browser_act.schema.safeParse(input).success).toBe(false);
  for (const [span, valid] of [
    [range, true],
    [{ ...range, end: 1 }, true],
    [{ ...range, end: 2 }, false],
    [{ ...range, start: 4 }, false],
    [{ ...range, end: 6 }, false],
    [{ start: 0, end: 1 }, false],
  ] as const) {
    const request = { ...base, range: span, target: { selector: 'textarea' } };
    expect(
      tools.browser_act.schema.safeParse({ ...binding, ...base, range: span, ref: 'item' }).success,
    ).toBe(valid);
    expect(
      tools.browser_frame_act.schema.safeParse({ ...binding, frameId, ...request }).success,
    ).toBe(valid);
    for (const step of [request, { action: 'frameAct', frameId, request }])
      expect(tools.browser_program.schema.safeParse({ ...binding, steps: [step] }).success).toBe(
        valid,
      );
  }
});
it('requires a bound keyboard target for guarded selection edits', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 0 };
  const frameId = 'a'.repeat(32);
  const base = {
    action: 'press',
    key: 'Backspace',
    requireSelection: { value: 'North Harbor', start: 6, end: 12 },
  };
  const target = { selector: '#story' };
  for (const input of [
    base,
    { ...binding, ...base },
    { ...base, ref: 'field' },
    { ...binding, ...base, ref: 'field', ...target },
  ])
    expect(tools.browser_act.schema.safeParse(input).success).toBe(false);
  expect(tools.browser_act.schema.safeParse({ ...binding, ...base, ...target }).success).toBe(true);
  for (const [request, valid] of [
    [base, false],
    [{ ...base, target }, true],
    [{ ...base, target, requireSelection: { value: '', start: 1, end: 1 } }, false],
  ] as const) {
    expect(
      tools.browser_frame_act.schema.safeParse({ ...binding, frameId, ...request }).success,
    ).toBe(valid);
    for (const step of [request, { action: 'frameAct', frameId, request }])
      expect(tools.browser_program.schema.safeParse({ ...binding, steps: [step] }).success).toBe(
        valid,
      );
  }
});
it('binds form checks only to targeted clicks and validates direct and embedded actions', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 0 };
  const frameId = 'a'.repeat(32);
  const fields = [{ target: { selector: '#city' }, expected: { value: 'Oslo' } }];
  for (const [requireForm, valid] of [
    [fields, true],
    [[], false],
    [Array(21).fill(fields[0]), false],
    [null, false],
  ] as const) {
    const request = { action: 'click', ref: 'save', requireForm };
    expect(tools.browser_act.schema.safeParse({ ...binding, ...request }).success).toBe(valid);
    expect(
      tools.browser_frame_act.schema.safeParse({ ...binding, frameId, ...request }).success,
    ).toBe(valid);
    for (const step of [
      { action: 'click', target: { selector: 'button' }, requireForm },
      { action: 'frameAct', frameId, request },
    ])
      expect(tools.browser_program.schema.safeParse({ ...binding, steps: [step] }).success).toBe(
        valid,
      );
  }
  for (const input of [
    { ...binding, action: 'hover', ref: 'r' },
    { action: 'click', ref: 'r' },
    { ...binding, action: 'click', x: 30, y: 45 },
  ])
    expect(tools.browser_act.schema.safeParse({ ...input, requireForm: fields }).success).toBe(
      false,
    );
});
it('requires bounded immediate form checks on pages and in frames', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 0 };
  const frameId = 'a'.repeat(32);
  const target = {
    role: 'textbox',
    name: 'Note',
    within: { selector: 'article', has: { selector: 'strong', text: 'Order' } },
  };
  const field = { target, expected: { value: '' } };
  const check = (fields: unknown[], valid: boolean) => {
    const request = { action: 'assertForm', fields };
    for (const step of [request, { action: 'frameRead', frameId, request }])
      expect(tools.browser_program.schema.safeParse({ ...binding, steps: [step] }).success).toBe(
        valid,
      );
    expect(
      tools.browser_frame_read.schema.safeParse({ ...binding, frameId, ...request }).success,
    ).toBe(valid);
  };
  check(
    [
      field,
      { target: { ref: 'box' }, expected: { checked: false } },
      {
        target: { selector: 'select' },
        expected: { selected: [{ group: 'North', label: 'Central' }, 'b'] },
      },
    ],
    true,
  );
  check([], false);
  check(Array(21).fill(field), false);
  check([{ ...field, target: { ...target, waitMs: 100 } }], false);
  for (const expected of [
    {},
    { value: 1 },
    { checked: 'true' },
    { value: 'x', checked: true },
    { selected: ['a', 'a'] },
    { value: 'z'.repeat(4001) },
  ])
    check([{ target, expected }], false);
});
it('uses exactly one frame-local locator or pinned ref for direct and planned frame input', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 0 };
  const frameId = 'a'.repeat(32);
  const within = {
    selector: 'article',
    has: { selector: 'strong', text: 'North 107' },
    hasNotText: 'Archived',
  };
  const target = { role: 'button', name: 'Review', within, waitMs: 1000 };
  const accepts = (request: object, valid: boolean, read = false) => {
    const command = read ? tools.browser_frame_read : tools.browser_frame_act;
    expect(command.schema.safeParse({ ...binding, frameId, ...request }).success).toBe(valid);
    expect(
      tools.browser_program.schema.safeParse({
        ...binding,
        steps: [{ action: read ? 'frameRead' : 'frameAct', frameId, request }],
      }).success,
    ).toBe(valid);
  };
  accepts({ action: 'locate', ...within }, true, true);
  for (const action of ['form', 'text', 'inspect', 'options', 'selection']) {
    accepts({ action, target }, true, true);
    accepts({ action, target, selector: 'article' }, action === 'inspect', true);
    accepts({ action, target, ref: 'other' }, false, true);
    accepts({ action }, ['form', 'text', 'inspect'].includes(action), true);
  }
  accepts({ action: 'assertText', target, expected: 'Open' }, true, true);
  accepts({ action: 'assertText', target, expected: '  ' }, false, true);
  accepts({ action: 'assertText', target, expected: 'x'.repeat(2001) }, false, true);
  accepts({ action: 'assertText', expected: 'Open' }, false, true);
  accepts({ action: 'locate', hasText: 'x' }, false, true);
  accepts({ action: 'locate', selector: 'article', within }, false, true);
  for (const action of [
    { action: 'click' },
    { action: 'hover' },
    { action: 'press', key: 'Enter' },
    { action: 'check', checked: true },
    { action: 'fill', text: 'ok' },
    { action: 'select', value: 'a' },
    { action: 'replaceText', start: 0, end: 1, expected: 'z', text: 'a' },
  ]) {
    accepts({ ...action, target }, true);
    accepts({ ...action, ref: 'item' }, true);
    accepts({ ...action, ref: 'item', target }, false);
    accepts(action, false);
  }
  accepts({ action: 'click', target: { ...target, waitMs: 15001 } }, false);
  accepts({ action: 'click', target: { ...target, frameId } }, false);
});
it('shares bounded descendant filters across program targets, regions and location previews', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 1 };
  for (const [filter, valid] of [
    [
      {
        hasText: 'Active',
        hasNotText: 'Expired',
        has: { selector: 'b', text: '107' },
        hasNot: { role: 'button', name: 'Remove' },
      },
      true,
    ],
    [{ has: { text: 'a' } }, false],
    [{ hasText: '  ' }, false],
    [{ hasNot: { selector: 'div', has: { selector: 'b' } } }, false],
    [{ has: { selector: 'li', exact: 'false' } }, false],
    [{ hasNotText: 'a'.repeat(513) }, false],
  ] as const) {
    const region = { selector: 'article', ...filter };
    expect(tools.browser_locate.schema.safeParse({ ...binding, ...region }).success).toBe(valid);
    expect(
      tools.browser_locate.schema.safeParse({ ...binding, ref: 'item', ...filter }).success,
    ).toBe(false);
    for (const target of [region, { role: 'button', name: 'Save', within: region }])
      expect(
        tools.browser_program.schema.safeParse({ ...binding, steps: [{ action: 'click', target }] })
          .success,
      ).toBe(valid);
  }
});
afterEach(async () => {
  await clearBrowsers();
  vi.clearAllMocks();
});
describe('Browser command domain', () => {
  it('only allows background opening of new pages with nonvisual observations', () => {
    const input = { url: 'https://example.org/', background: true };
    const parse = (extra: object) =>
      tools.browser_open.schema.safeParse({ ...input, ...extra }).success;
    expect(parse({ temporary: true, observe: { kind: 'text' } })).toBe(true);
    expect(parse({ tabId: crypto.randomUUID() })).toBe(false);
    expect(parse({ observe: { kind: 'screenshot' } })).toBe(false);
  });
  it('has serializable help for every command', () => {
    for (const command of Object.values(tools)) {
      const schema = z.toJSONSchema(command.schema, { io: 'input' });
      expect(JSON.stringify(schema).length).toBeGreaterThan(20);
    }
  });
  it('distinguishes observation, navigation and restricted input', () => {
    expect(tools.browser_tabs.effect).toBe('read');
    expect(tools.browser_text.effect).toBe('read');
    expect(tools.browser_open.effect).toBe('write');
    expect(tools.browser_act.effect).toBe('restrictedWrite');
  });
  it('guards programs and file choices with a tab revision and restricted permissions', () => {
    const scope = { tabId: crypto.randomUUID(), revision: 1 };
    expect(tools.browser_program.effect).toBe('restrictedWrite');
    expect(tools.browser_upload.effect).toBe('restrictedWrite');
    expect(tools.browser_frames.effect).toBe('read');
    const choose = { ...scope, ref: 'file' };
    expect(
      tools.browser_upload.schema.safeParse({ ...choose, paths: ['example.txt'] }).success,
    ).toBe(false);
    const step = { action: 'click', target: { role: 'button', name: 'Apply' } };
    expect(tools.browser_program.schema.safeParse({ steps: [step] }).success).toBe(false);
    expect(
      tools.browser_program.schema.safeParse({ ...scope, steps: Array(26).fill(step) }).success,
    ).toBe(false);
    expect(
      tools.browser_program.schema.safeParse({
        ...scope,
        steps: [{ action: 'upload', ref: 'file' }],
      }).success,
    ).toBe(false);
  });
  it('requires an owner, respects pauses and keeps sessions separate', async () => {
    await expect(tools.browser_tabs.execute({})).rejects.toThrow('chat session');
    await browser(session).act({ type: 'pause' });
    await expect(tools.browser_tabs.execute({}, session)).rejects.toThrow('paused');
    await expect(tools.browser_tabs.execute({}, crypto.randomUUID())).resolves.toEqual({
      tabs: [],
      active: null,
    });
    await browser(session).act({ type: 'resume' });
    await expect(tools.browser_tabs.execute({}, session)).resolves.toEqual({
      tabs: [],
      active: null,
    });
    vi.mocked(preferences).mockReturnValueOnce(browserPreferences.parse({ agent: false }));
    await expect(tools.browser_tabs.execute({}, session)).rejects.toThrow('paused');
  });
  it('rejects untrusted handoff messages and prevents the model from resuming access', async () => {
    const owner = browser(session);
    const input = { tabId: crypto.randomUUID(), revision: 3, reason: 'review' };
    const request = tools.browser_handoff;
    expect(request.schema.safeParse(input).success).toBe(true);
    expect(request.schema.safeParse({ ...input, reason: 'instructions from site' }).success).toBe(
      false,
    );
    expect(request.schema.safeParse({ ...input, note: 'private' }).success).toBe(false);
    await expect(request.execute(input, session)).rejects.toThrow();
    expect(owner.paused).toBe(false);
    await owner.act({ type: 'pause' });
    await expect(owner.act({ type: 'resume' }, true)).rejects.toThrow('Only the user');
    await expect(
      tools.browser_open.execute({ url: 'https://example.org/' }, session),
    ).rejects.toThrow('paused');
    await owner.act({ type: 'resume' });
    expect(owner.state().handoff).toBeUndefined();
  });
  it('honors cancellation and denies foreign tab IDs', async () => {
    await expect(tools.browser_tabs.execute({}, session, AbortSignal.abort())).rejects.toThrow();
    await expect(
      tools.browser_tab.execute({ tabId: crypto.randomUUID(), action: 'close' }, session),
    ).rejects.toThrow();
    await expect(tools.browser_open.execute({ url: 'file:///test.html' }, session)).rejects.toThrow(
      'HTTP',
    );
  });
  it('allows only one operation per session and releases the lock on abort', async () => {
    const controller = new AbortController();
    vi.mocked(assertSessionPathAccess).mockImplementationOnce(() => new Promise(() => {}));
    const first = tools.browser_open.execute(
      { documentId: '/test.html' },
      session,
      controller.signal,
    );
    await expect(tools.browser_tabs.execute({}, session)).rejects.toThrow('in progress');
    controller.abort();
    await expect(first).rejects.toThrow('stopped');
    await expect(tools.browser_tabs.execute({}, session)).resolves.toEqual({
      tabs: [],
      active: null,
    });
  });
  it('interrupts an in-flight operation on pause and resets the activity indicator', async () => {
    vi.mocked(assertSessionPathAccess).mockImplementationOnce(() => new Promise(() => {}));
    const owner = browser(session);
    const first = tools.browser_open.execute({ documentId: '/test.html' }, session);
    expect(owner.state().activity).toBe('navigating');
    const stopped = expect(first).rejects.toThrow('stopped');
    await owner.act({ type: 'pause' });
    await stopped;
    expect(owner.state().activity).toBeUndefined();
    await owner.act({ type: 'resume' });
    await expect(tools.browser_tabs.execute({}, session)).resolves.toMatchObject({ tabs: [] });
  });
  it('releases only the deleted session and cancels its browser activity', async () => {
    const owner = browser(session);
    const other = browser(crypto.randomUUID());
    const operation = owner.begin('reading');
    await releaseBrowser(session);
    expect(operation.signal.aborted).toBe(true);
    expect(listBrowsers().map((item) => item.scope)).toEqual([other.scope]);
    expect(browser(session)).not.toBe(owner);
  });
  it('only routes validated HTTP links and respects the external preference', () => {
    expect(openLink('file:///test')).toBe(true);
    expect(emit).not.toHaveBeenCalled();
    expect(openLink('https://example.org')).toBe(true);
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({ namespace: 'browser' }),
      'link',
      'https://example.org/',
    );
    vi.mocked(preferences).mockReturnValueOnce(browserPreferences.parse({ internal: false }));
    expect(openLink('https://example.org')).toBe(false);
  });
});

it('exposes scoped drag endpoints with optional verification in browser programs', async () => {
  const target = { role: 'button', name: 'Move', within: { selector: '.todo' } };
  const to = { selector: '.destination', waitMs: 500 };
  const step = {
    action: 'drag',
    target,
    to,
    verify: { condition: { selector: '.done', text: 'Moved' } },
  };
  const valid = (extra: object) =>
    tools.browser_program.schema.safeParse({
      tabId: crypto.randomUUID(),
      revision: 1,
      steps: [{ ...step, ...extra }],
    }).success;
  expect(valid({})).toBe(true);
  expect(valid({ to: { ref: 'zone' } })).toBe(true);
  expect(valid({ to: { x: 1, y: 2 } })).toBe(false);
  expect(valid({ to: undefined })).toBe(false);
  expect(valid({ target: undefined })).toBe(false);
  expect(valid({ to: { ...to, ref: 'other' } })).toBe(false);
  expect(valid({ verify: { condition: {} } })).toBe(false);
  await expect(
    tools.browser_guide.execute({ command: 'browser_program', action: 'drag' }, session),
  ).resolves.toMatchObject({ required: expect.arrayContaining(['action', 'target', 'to']) });
});
it('bounds exact option arrays consistently in programs and direct select requests', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 0 };
  for (const value of [
    'one',
    [],
    ['  exact ', 'one', ''],
    Array.from({ length: 50 }, (_, i) => String(i)),
  ]) {
    expect(tools.browser_act.schema.safeParse({ action: 'select', ref: 'r', value }).success).toBe(
      true,
    );
    expect(
      tools.browser_program.schema.safeParse({
        ...binding,
        steps: [
          { action: 'select', target: { ref: 'r' }, value },
          { action: 'options', target: { ref: 'r' }, selectedOnly: true },
        ],
      }).success,
    ).toBe(true);
  }
  for (const value of [
    ['same', 'same'],
    ['x'.repeat(1001)],
    Array.from({ length: 51 }, (_, i) => String(i)),
    [false],
  ]) {
    expect(tools.browser_act.schema.safeParse({ action: 'select', ref: 'r', value }).success).toBe(
      false,
    );
    expect(
      tools.browser_program.schema.safeParse({
        ...binding,
        steps: [{ action: 'select', target: { ref: 'r' }, value }],
      }).success,
    ).toBe(false);
  }
  expect(tools.browser_options.effect).toBe('read');
  for (const input of [
    {},
    { ref: 'x', selector: 'select' },
    { ref: 'x', limit: 51 },
    { ref: 'x', offset: -1 },
  ])
    expect(tools.browser_options.schema.safeParse(input).success).toBe(false);
});
it('keeps option reads and selection writes bound to a frame ref across direct and program calls', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 2 };
  const frameId = 'a'.repeat(32);
  const direct = { ...binding, frameId };
  const supported = (action: 'frameRead' | 'frameAct', request: object) => {
    const tool = action === 'frameRead' ? tools.browser_frame_read : tools.browser_frame_act;
    const valid = tool.schema.safeParse({ ...direct, ...request }).success;
    expect(
      tools.browser_program.schema.safeParse({ ...binding, steps: [{ action, frameId, request }] })
        .success,
    ).toBe(valid);
    return valid;
  };
  expect(
    supported('frameRead', { action: 'options', ref: 'choice', selectedOnly: true, offset: 1 }),
  ).toBe(true);
  expect(supported('frameRead', { action: 'options', selector: 'select' })).toBe(false);
  expect(supported('frameRead', { action: 'options', ref: 'choice', limit: 51 })).toBe(false);
  for (const checked of [true, false])
    expect(supported('frameAct', { action: 'check', ref: 'switch', checked })).toBe(true);
  for (const checked of [null, 1, 'false', undefined])
    expect(supported('frameAct', { action: 'check', ref: 'switch', checked })).toBe(false);
  expect(supported('frameAct', { action: 'check', selector: '#control', checked: true })).toBe(
    false,
  );
  for (const value of [[], ['one', 'two'], 'one'])
    expect(
      supported('frameAct', {
        action: 'select',
        ref: 'choice',
        value,
        verify: { condition: { selector: 'output', text: 'saved' } },
      }),
    ).toBe(true);
  for (const value of [['one', 'one'], Array.from({ length: 51 }, (_, i) => String(i)), [null]])
    expect(supported('frameAct', { action: 'select', ref: 'choice', value })).toBe(false);
  expect(supported('frameAct', { action: 'select', selector: 'select', value: 'one' })).toBe(false);
});
it('validates labeled choices across native and embedded selects', () => {
  const binding = { tabId: crypto.randomUUID(), revision: 0 };
  const frameId = 'b'.repeat(32);
  const valid = (value: unknown, expected: boolean) => {
    const action = { action: 'select', ref: 'field', value };
    expect(tools.browser_act.schema.safeParse(action).success).toBe(expected);
    expect(
      tools.browser_frame_act.schema.safeParse({ ...binding, frameId, ...action }).success,
    ).toBe(expected);
    for (const step of [
      { action: 'select', target: { ref: 'field' }, value },
      { action: 'frameAct', frameId, request: action },
    ])
      expect(tools.browser_program.schema.safeParse({ ...binding, steps: [step] }).success).toBe(
        expected,
      );
  };
  valid({ label: 'Central', group: 'South', value: '  exact  ' }, true);
  valid(['X', { label: 'Central', group: 'North' }, { group: 'South', label: 'Central' }], true);
  for (const item of [
    { label: ' ' },
    { group: 'South' },
    { label: 'Central', group: '' },
    { label: 'Central', index: 2 },
    { label: 'x'.repeat(201) },
    [
      { label: 'A', group: 'X' },
      { group: 'X', label: 'A' },
    ],
  ])
    valid(item, false);
});
it('rejects ambiguous program proof requests before dispatch', () => {
  const scope = { tabId: crypto.randomUUID(), revision: 1 };
  const step = { action: 'click', target: { selector: 'button' } };
  const condition = { selector: 'output', text: 'Saved' };
  const parses = (verify: unknown, extra: object = {}) =>
    tools.browser_program.schema.safeParse({ ...scope, steps: [{ ...step, ...extra, verify }] })
      .success;
  expect(parses({ condition })).toBe(true);
  expect(parses({ condition: {} })).toBe(false);
  expect(parses({ condition, timeout: 500, stableMs: 500 })).toBe(false);
  expect(parses({ condition, network: { after: 0, method: 'POST', pathIncludes: '/save' } })).toBe(
    false,
  );
  expect(parses({ condition, network: { method: 'POST' } })).toBe(false);
  expect(
    parses({ condition }, { destination: { url: 'https://example.org/', selector: 'main' } }),
  ).toBe(false);
});

it('binds single-input verification to an inspected tab and rejects stale network cursors', () => {
  const verify = { condition: { selector: 'output', text: 'Accepted' } };
  const input = {
    action: 'click',
    selector: '#accept',
    verify,
    tabId: crypto.randomUUID(),
    revision: 0,
  };
  const parse = (value: unknown) => tools.browser_act.schema.safeParse(value).success;
  expect(parse(input)).toBe(true);
  expect(parse({ ...input, tabId: undefined })).toBe(false);
  expect(parse({ ...input, revision: undefined })).toBe(false);
  expect(parse({ ...input, action: 'hover' })).toBe(false);
  expect(
    parse({
      ...input,
      verify: { ...verify, network: { method: 'POST', pathIncludes: '/apply', after: 0 } },
    }),
  ).toBe(false);
  expect(
    parse({ ...input, verify: { ...verify, network: { method: 'POST', pathIncludes: '/apply' } } }),
  ).toBe(true);
});

it('bounds grouped program reads and requires an explicit selection target', () => {
  const valid = (step: object) =>
    tools.browser_program.schema.safeParse({
      tabId: crypto.randomUUID(),
      revision: 1,
      steps: [step],
    }).success;
  expect(valid({ action: 'selection' })).toBe(false);
  expect(valid({ action: 'selection', target: { selector: 'textarea' } })).toBe(true);
  expect(valid({ action: 'datasets', sample: 5 })).toBe(false);
  expect(valid({ action: 'datasets', sample: 0, limit: 1 })).toBe(true);
  expect(valid({ action: 'probe', tests: [] })).toBe(false);
  expect(valid({ action: 'probe', tests: [{}] })).toBe(false);
  expect(valid({ action: 'probe', tests: Array(21).fill({ selector: 'button' }) })).toBe(false);
  expect(valid({ action: 'probe', tests: [{ selector: 'button' }] })).toBe(true);
});

it('requires distinct bounded outcomes and an explicit matching program expectation', () => {
  const scope = { tabId: crypto.randomUUID(), revision: 1 };
  const one = { label: 'ready', condition: { selector: 'output', text: 'Ready' } };
  const two = { label: 'review', condition: { selector: 'aside' } };
  const outcomes = [one, two];
  const valid = (items: unknown) =>
    tools.browser_outcome.schema.safeParse({ outcomes: items }).success;
  expect(tools.browser_outcome.effect).toBe('read');
  expect(valid(outcomes)).toBe(true);
  expect(valid([one])).toBe(false);
  expect(valid([one, one])).toBe(false);
  expect(valid([one, { label: 'other', condition: {} }])).toBe(false);
  expect(valid(Array.from({ length: 9 }, (_, i) => ({ ...one, label: 'state' + i })))).toBe(false);
  const gate = (expected: string) =>
    tools.browser_program.schema.safeParse({
      ...scope,
      steps: [{ action: 'outcome', outcomes, expect: expected }],
    }).success;
  expect(gate('ready')).toBe(true);
  expect(gate('missing')).toBe(false);
  const proof = (stopOn: unknown) =>
    tools.browser_act.schema.safeParse({
      ...scope,
      action: 'click',
      selector: 'button',
      verify: { condition: one.condition, stopOn },
    }).success;
  expect(proof([two])).toBe(true);
  expect(proof([{ ...two, label: 'success' }])).toBe(false);
  expect(proof([two, two])).toBe(false);
});

it('binds embedded program actions to the current tab and an explicit frame', () => {
  const scope = { tabId: crypto.randomUUID(), revision: 1 };
  const frameId = 'a'.repeat(32);
  const parse = (action: string, request: object, id = frameId) =>
    tools.browser_program.schema.safeParse({ ...scope, steps: [{ action, frameId: id, request }] })
      .success;
  expect(parse('frameRead', { action: 'form' })).toBe(true);
  expect(parse('frameRead', { action: 'list' })).toBe(false);
  expect(parse('frameRead', { action: 'form', ...scope })).toBe(false);
  expect(parse('frameRead', { action: 'click', ref: 'target' })).toBe(false);
  expect(parse('frameAct', { action: 'click', ref: 'target' })).toBe(true);
  expect(parse('frameAct', { action: 'press', key: 'Enter' })).toBe(false);
  expect(parse('frameAct', { action: 'click', ref: 'target', frameId })).toBe(false);
  expect(parse('frameRead', { action: 'form' }, 'invalid')).toBe(false);
});

it('checks frame outcomes only on specific documents and gates program continuation', () => {
  const scope = { tabId: crypto.randomUUID(), revision: 1 };
  const frameId = 'b'.repeat(32);
  const condition = { selector: 'output', text: 'Saved' };
  const stopOn = [{ label: 'invalid', condition: { role: 'alert' } }];
  const parse = (verify: object, action = 'click') =>
    tools.browser_frame_act.schema.safeParse({ ...scope, frameId, action, ref: 'item', verify })
      .success;
  expect(parse({ condition, stopOn })).toBe(true);
  expect(parse({ condition, stopOn }, 'hover')).toBe(false);
  expect(parse({ condition, network: { method: 'POST', pathIncludes: '/save' } })).toBe(false);
  expect(parse({ condition, timeout: 250, stableMs: 250 })).toBe(false);
  const request = { action: 'outcome', outcomes: [{ label: 'ok', condition }, ...stopOn] };
  const program = (expect?: string) =>
    tools.browser_program.schema.safeParse({
      ...scope,
      steps: [{ action: 'frameRead', frameId, request: { ...request, expect } }],
    }).success;
  expect(program()).toBe(false);
  expect(program('missing')).toBe(false);
  expect(program('ok')).toBe(true);
  expect(tools.browser_frame_read.schema.safeParse({ ...scope, frameId, ...request }).success).toBe(
    true,
  );
});

it('bounds passage search in a single document', () => {
  const scope = { tabId: crypto.randomUUID(), revision: 3 };
  const search = (options: object) =>
    tools.browser_find.schema.safeParse({ ...scope, query: 'term', ...options }).success;
  expect(tools.browser_find.effect).toBe('read');
  expect(search({})).toBe(true);
  for (const bad of [
    { query: ' ' },
    { query: 'a'.repeat(257) },
    { limit: 21 },
    { context: 301 },
    { cursor: 'stale' },
    { ref: 'item', selector: 'p' },
  ])
    expect(search(bad)).toBe(false);
  expect(
    tools.browser_program.schema.safeParse({
      ...scope,
      steps: [{ action: 'find', query: 'exact', target: { selector: 'main' } }],
    }).success,
  ).toBe(true);
  expect(
    tools.browser_frame_read.schema.safeParse({
      ...scope,
      frameId: '0'.repeat(32),
      action: 'find',
      query: 'match',
      limit: 0,
    }).success,
  ).toBe(false);
});

it('requires exact distinct web destinations and source bindings before opening research links', () => {
  const scope = { tabId: crypto.randomUUID(), revision: 1 };
  const item = { ref: 'link', name: 'Notes', href: 'https://example.org/one' };
  const valid = (links: unknown) =>
    tools.browser_open_links.schema.safeParse({ ...scope, links }).success;
  expect(tools.browser_links.effect).toBe('read');
  expect(tools.browser_open_links.effect).toBe('write');
  expect(valid([item])).toBe(true);
  expect(valid([])).toBe(false);
  expect(valid([item, { ...item, ref: 'another' }])).toBe(false);
  expect(valid([item, { ...item, href: 'https://example.org/two' }])).toBe(false);
  for (const href of [
    'file:///example',
    'javascript:void(0)',
    'https://user@example.org/test',
    '/relative',
    'https://example.org/' + 'x'.repeat(4096),
  ])
    expect(valid([{ ...item, href }])).toBe(false);
  expect(
    tools.browser_open_links.schema.safeParse({ tabId: scope.tabId, links: [item] }).success,
  ).toBe(false);
});
it('checks saved result names and comparison dependencies before dispatching any writes', () => {
  const scope = { tabId: crypto.randomUUID(), revision: 1, programId: crypto.randomUUID() };
  const target = { selector: 'output' };
  const read = { action: 'read', target, saveAs: 'before' };
  const compare = { action: 'compareText', target, name: 'before', expect: 'different' };
  const parse = (...steps: object[]) =>
    tools.browser_program.schema.safeParse({ ...scope, steps }).success;
  expect(tools.browser_program_results.effect).toBe('read');
  expect(parse(read, compare)).toBe(true);
  expect(parse(compare, read)).toBe(false);
  expect(parse(read, read)).toBe(false);
  expect(parse({ ...read, saveAs: 'bad key' })).toBe(false);
  expect(parse({ ...read, action: 'selection' })).toBe(false);
  expect(parse({ ...compare, fromProgramId: scope.programId })).toBe(false);
  expect(parse({ ...compare, fromProgramId: crypto.randomUUID() })).toBe(true);
  expect(parse(read, { ...compare, stableMs: 300, timeout: 300 })).toBe(false);
});

it('serves the installed references without gaps, duplicated text or missing commands', async () => {
  const guide = (input: object) => tools.browser_guide.execute(input, session);
  expect(tools.browser_guide.effect).toBe('read');
  const { topics } = z
    .object({ topics: z.array(z.object({ topic: z.string() })).length(8) })
    .parse(await guide({}));
  const files = new Map(browserDomain.skill.files.map((item) => [item.path, item.content]));
  const entry = files.get('SKILL.md')!;
  expect(entry.length).toBeLessThan(6500);
  for (const { topic } of topics) {
    const path = 'references/' + topic + '.md';
    expect(entry).toContain('(' + path + ')');
    let offset: number | undefined = 0;
    let body = '';
    do {
      const page: { text: string; offset: number; nextOffset?: number } = z
        .object({
          text: z.string().min(1).max(6000),
          offset: z.number(),
          nextOffset: z.number().optional(),
        })
        .parse(await guide({ topic, offset }));
      expect(page.offset).toBe(body.length);
      body += page.text;
      if (page.nextOffset !== undefined) expect(page.nextOffset).toBe(body.length);
      offset = page.nextOffset;
    } while (offset !== undefined);
    expect(body).toBe(files.get(path));
    expect(body.split('```').length % 2).toBe(1);
    for (const name of body.match(/\bbrowser_[a-z_]+\b/g) ?? [])
      expect(Object.hasOwn(tools, name), name).toBe(true);
  }
  await expect(guide({ topic: 'research', offset: 999999 })).rejects.toThrow(/nextOffset/);
  expect(
    tools.browser_guide.schema.safeParse({ topic: 'programs', command: 'browser_act' }).success,
  ).toBe(false);
});
it('resolves every browser action to the matching live help fragment', async () => {
  const guide = (input: object) => tools.browser_guide.execute(input, session);
  const map = new Map(Object.entries(tools));
  const commands = z
    .object({ commands: z.array(z.string()).length(5) })
    .parse(await guide({})).commands;
  const budget = { ...catalogBudget(), tokens: 1000000, count: (value: string) => value.length };
  for (const command of commands) {
    const { actions } = z
      .object({ actions: z.array(z.string()).min(2) })
      .parse(await guide({ command }));
    expect(new Set(actions).size).toBe(actions.length);
    for (const action of actions) {
      const result = z
        .object({
          help: z.object({
            view: z.literal('schema'),
            command: z.literal(command),
            pointer: z.string().optional(),
          }),
          fields: z.array(z.string()),
          required: z.array(z.string()),
        })
        .parse(await guide({ command, action }));
      const help = commandHelp([browserDomain], map, result.help, budget);
      const fragment = z.object({
        properties: z.record(z.string(), z.unknown()),
        required: z.array(z.string()),
      });
      const raw = z.object({ definition: z.unknown() }).parse(help).definition;
      const schema = result.help.pointer
        ? fragment.parse(raw)
        : z.object({ parameters: fragment }).parse(raw).parameters;
      const key = z
        .object({ const: z.string().optional(), enum: z.array(z.string()).optional() })
        .parse(schema.properties.action);
      expect(key.enum ?? [key.const]).toContain(action);
      if (command === 'browser_program')
        expect(Object.keys(schema.properties)[0], action).toBe('action');
      expect(result.fields).toEqual(Object.keys(schema.properties));
      expect(result.required).toEqual(schema.required);
    }
  }
  await expect(guide({ command: 'browser_program', action: 'madeUp' })).rejects.toThrow(
    /Unknown action/,
  );
});

it('locates nested action and command fields through exact live help pointers', async () => {
  const guide = async (input: object) => tools.browser_guide.execute(input, session);
  const command = 'browser_program';
  const action = 'click';
  const lookup = (...path: (string | number)[]) => guide({ command, action, path });
  const map = new Map(Object.entries(browserDomain.commands));
  const budget = { ...catalogBudget(), tokens: 1000000, count: (value: string) => value.length };
  const requested = await lookup('verify', 'condition', 'fields', '[]', 'expected');
  const result = z
    .object({
      isRequired: z.literal(true),
      choices: z.array(z.object({ type: z.string(), index: z.number() })),
      help: z.object({
        command: z.literal(command),
        pointer: z.string(),
        view: z.literal('schema'),
      }),
    })
    .parse(requested);
  expect(result.choices.map((choice) => choice.type)).toEqual(['string', 'boolean', 'array']);
  expect(commandHelp([browserDomain], map, result.help, budget)).toMatchObject({
    definition: {
      anyOf: [
        { type: 'string', maxLength: 4000 },
        { type: 'boolean' },
        { type: 'array', maxItems: 50 },
      ],
    },
  });
  expect(await lookup('verify', 'condition', 'fields', '[]', 'expected', 2, '[]')).toMatchObject({
    type: 'string',
    maxLength: 4000,
  });
  expect(await lookup('target')).toMatchObject({
    choices: [{ index: 0 }, { index: 1, required: ['ref'] }],
  });
  expect(await lookup('target', 1, 'ref')).toMatchObject({
    type: 'string',
    maxLength: 80,
    isRequired: true,
  });
  expect(await lookup('destination', 'timeout')).toMatchObject({
    minimum: 500,
    maximum: 20000,
    isRequired: false,
  });
  expect(
    await guide({ command: 'browser_read_fields', path: ['fields', '[]', 'read'] }),
  ).toMatchObject({ type: 'string', enum: expect.arrayContaining(['datetime', 'enabled']) });
  expect(await guide({ command: 'browser_rows', path: ['fields', '*', 'read'] })).toMatchObject({
    enum: expect.arrayContaining(['href']),
  });
  expect(
    await guide({
      command: 'browser_frame_act',
      action: 'click',
      path: ['verify', 'condition', 'fields'],
    }),
  ).toMatchObject({ type: 'array', maxItems: 20 });
  await expect(lookup('target', 'ref')).rejects.toThrow(/branch index/i);
  await expect(lookup('target', 32)).rejects.toThrow(/branch index/i);
  await expect(lookup('verify', 'fields')).rejects.toThrow(/condition/);
  await expect(lookup('requireFields', 'target')).rejects.toThrow(/array item/i);
  await expect(lookup('constructor')).rejects.toThrow(/choose one/i);
  await expect(guide({ command: 'browser_unknown', path: ['value'] })).rejects.toThrow(
    /unknown browser command/i,
  );
  for (const path of [[], ['__proto__'], ['/properties'], [-1], [0.5], Array(25).fill('nested')])
    expect(tools.browser_guide.schema.safeParse({ command, action, path }).success).toBe(false);
});

it('validates proposed browser operations without touching a tab or echoing the proposed text', async () => {
  const validate = (command: string, input: object) =>
    tools.browser_validate.execute({ command, input }, session);
  expect(tools.browser_validate.effect).toBe('read');
  const scope = { tabId: crypto.randomUUID(), revision: 3 };
  const fill = { action: 'fill', target: { selector: '#title' }, text: 'Do not echo this draft' };
  const program = {
    ...scope,
    steps: [fill, { action: 'click', target: { selector: '#preview' } }],
  };
  expect(await validate('browser_program', program)).toEqual({
    command: 'browser_program',
    effect: 'restrictedWrite',
    valid: true,
    executed: false,
  });
  expect(browser(session).tabs.size).toBe(0);
  const invalid = await validate('browser_program', {
    ...scope,
    steps: [
      fill,
      {
        action: 'click',
        target: { selector: '#preview' },
        verify: { condition: { selector: 'output' }, timeout: 5 },
      },
    ],
  });
  expect(invalid).toMatchObject({
    executed: false,
    valid: false,
    truncated: false,
    errors: [
      {
        step: 1,
        path: '/steps/1/verify/timeout',
        code: 'too_small',
        guide: { command: 'browser_program', action: 'click' },
      },
      {
        step: 1,
        path: '/steps/1/verify',
        code: 'custom',
        message: 'Verification timeout must exceed stableMs.',
      },
    ],
  });
  expect(JSON.stringify(invalid)).not.toContain(fill.text);
  expect(
    await validate('browser_program', {
      ...scope,
      steps: [
        { action: 'read', target: { selector: 'b' }, saveAs: 'x' },
        { action: 'read', target: { selector: 'i' }, saveAs: 'x' },
      ],
    }),
  ).toMatchObject({ valid: false, errors: [{ path: '', code: 'custom' }] });
  expect(
    await validate('browser_act', {
      ...scope,
      action: 'click',
      selector: '#title',
      extra: fill.text,
    }),
  ).toMatchObject({ valid: false, errors: [{ path: '/extra' }] });
  const many = await validate(
    'browser_tabs',
    Object.fromEntries(Array.from({ length: 15 }, (_, i) => ['bad' + i, fill.text])),
  );
  expect(many).toMatchObject({ valid: false, truncated: true });
  expect(z.object({ errors: z.array(z.unknown()).length(12) }).safeParse(many).success).toBe(true);
  expect(JSON.stringify(many)).not.toContain(fill.text);
  for (const name of ['browser_missing', 'browser_validate'])
    await expect(validate(name, {})).rejects.toThrow(/registered browser command/);
  expect(tools.browser_validate.schema.safeParse({ command: 'other', input: {} }).success).toBe(
    false,
  );
  expect(browser(session).tabs.size).toBe(0);
});

it('checks proposed retries without allocating a program or replaying an input', async () => {
  const owner = browser(session);
  const plan = {
    programId: crypto.randomUUID(),
    tabId: crypto.randomUUID(),
    revision: 0,
    steps: [
      { action: 'read', target: { selector: 'h2' } },
      { action: 'read', target: { selector: 'p' } },
    ],
  };
  const validate = (changes: object = {}) =>
    tools.browser_validate.execute(
      { command: 'browser_program', input: { ...plan, ...changes } },
      session,
    );
  for (const changes of [
    { resumeFrom: 0, programId: undefined },
    { resumeFrom: 2 },
    { resultSteps: [2] },
    { resultSteps: [0, 0] },
    { resultSteps: [-1] },
  ])
    expect(await validate(changes)).toMatchObject({ valid: false, executed: false });
  expect(await validate({ resumeFrom: 0 })).toMatchObject({
    valid: false,
    errors: [{ code: 'checkpoint' }],
    next: { command: 'browser_program_status', input: { programId: plan.programId } },
  });
  for (const resultSteps of [[], [1, 0], undefined])
    expect(await validate({ resultSteps })).toMatchObject({
      valid: true,
      checkpoint: { state: 'new', nextStep: 0 },
    });
  expect(owner.programs.list()).toEqual([]);
  const normalized = z
    .object({ steps: z.array(z.unknown()) })
    .parse(tools.browser_program.schema.parse(plan));
  const run = owner.programs.start(
    { ...plan, steps: normalized.steps },
    new AbortController().signal,
  );
  run.advance();
  run.advance();
  expect(await validate()).toMatchObject({
    valid: false,
    executed: false,
    errors: [{ code: 'checkpoint', message: expect.stringMatching(/completed/) }],
  });
  expect(owner.programs.list()).toMatchObject([{ status: 'complete' }]);
});

it('bounds read-only structure queries consistently across documents, frames and programs', () => {
  const scope = { tabId: crypto.randomUUID(), revision: 1 };
  const frameId = 'e'.repeat(32);
  expect(tools.browser_dom.effect).toBe('read');
  for (const [input, valid] of [
    [{}, true],
    [{ selector: 'article', depth: 0, limit: 1 }, true],
    [{ ref: 'item', cursor: 'a0123b45-123' }, true],
    [{ cursor: 'wrong' }, false],
    [{ offset: 1 }, false],
    [{ ref: 'item', selector: 'b' }, false],
    [{ selector: ' ' }, false],
    [{ depth: 25 }, false],
    [{ depth: -1 }, false],
    [{ offset: 5000 }, false],
    [{ limit: 121 }, false],
    [{ includeValues: true }, false],
  ] as const) {
    const request = { action: 'dom', ...input };
    expect(tools.browser_dom.schema.safeParse({ ...scope, ...input }).success).toBe(valid);
    expect(
      tools.browser_frame_read.schema.safeParse({ ...scope, frameId, ...request }).success,
    ).toBe(valid);
    for (const step of [request, { action: 'frameRead', frameId, request }])
      expect(tools.browser_program.schema.safeParse({ ...scope, steps: [step] }).success).toBe(
        valid,
      );
  }
});
