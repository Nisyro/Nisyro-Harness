import { expect, it } from 'vitest';
import {
  pickChatSuggestions,
  randomSuggestionOrder,
} from '../../../../../src/modules/chat/view/composer/suggestions';

const order = randomSuggestionOrder(() => 0);
const availability = (
  connected: string[],
  {
    skills = [],
    webFetch = false,
    webSearch = false,
  }: { skills?: string[]; webFetch?: boolean; webSearch?: boolean } = {},
) => ({
  connected: new Set(connected),
  skills: new Set(skills),
  webFetch,
  webSearch,
});

it('推荐顺序随机且保留全部候选', () => {
  expect(order.map(({ id }) => id)).toHaveLength(29);
  expect(new Set(order.map(({ id }) => id)).size).toBe(29);
  let value = 1;
  const reversed = randomSuggestionOrder(() => (value -= 0.01));
  expect(reversed.map(({ id }) => id)).toEqual(order.map(({ id }) => id).toReversed());
});

const everything = availability(['gmail', 'slack', 'notion', 'github'], {
  skills: ['deploy-site', 'schedule', 'docx'],
  webFetch: true,
  webSearch: true,
});

it('连接器、技能和能力都可用时各列一条，顺序固定', () => {
  expect(pickChatSuggestions(order, everything).map(({ id }) => id)).toEqual([
    'gmail',
    'skill-website',
    'web-fetch',
  ]);
  expect(pickChatSuggestions(order.toReversed(), everything).map(({ id }) => id)).toEqual([
    'github',
    'skill-docx',
    'web-search',
  ]);
});

it.each([
  ['缺连接器', availability([], { skills: ['docx'], webSearch: true }), ['skill', 'capability']],
  ['缺技能', availability(['gmail', 'slack'], { webFetch: true }), ['connector', 'capability']],
  ['缺能力', availability(['gmail', 'slack'], { skills: ['docx'] }), ['connector', 'skill']],
  ['只有连接器', availability(['gmail', 'slack', 'notion']), ['connector']],
  ['都不可用', availability([]), []],
])('%s时用通用建议补足三条', (_scenario, available, groups) => {
  const picked = pickChatSuggestions(order, available);
  expect(picked.map(({ group }) => group)).toEqual([
    ...groups,
    ...Array(3 - groups.length).fill('starter'),
  ]);
  expect(new Set(picked.map(({ id }) => id)).size).toBe(3);
});

it('同一类别中的每条可用建议都可能被选中', () => {
  const picked = new Set(
    order.flatMap((first) =>
      pickChatSuggestions([first, ...order.filter((item) => item !== first)], everything).map(
        ({ id }) => id,
      ),
    ),
  );
  expect([...picked].toSorted()).toEqual(
    [
      'gmail',
      'slack',
      'notion',
      'github',
      'skill-website',
      'skill-personal-site',
      'skill-schedule',
      'skill-docx',
      'web-fetch',
      'web-search',
    ].toSorted(),
  );
});

it('新连接器、技能和通用建议都在候选中', () => {
  const ids = new Set(order.map(({ id }) => id));
  for (const id of ['googledocs', 'googlesheets', 'linear', 'jira', 'discord', 'figma']) {
    expect(ids.has(id)).toBe(true);
  }
  for (const id of [
    'gmail',
    'outlook',
    'googlecalendar',
    'googledrive',
    'slack',
    'notion',
    'github',
  ]) {
    expect(ids.has(id)).toBe(true);
  }
  for (const id of [
    'skill-website',
    'skill-personal-site',
    'skill-schedule',
    'skill-docx',
    'skill-xlsx',
    'skill-pptx',
    'skill-document-reading',
    'starter-organize-library',
  ]) {
    expect(ids.has(id)).toBe(true);
  }
});
