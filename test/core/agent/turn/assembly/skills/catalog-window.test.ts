import { expect, it, vi } from 'vitest';
import {
  SkillCatalogWindow,
  quotePromptData,
  skillCatalogDescription,
} from '../../../../../../src/core/agent/turn/assembly/skills/catalog-window';

const answered = { stopReason: 'stop', content: [{ type: 'text', text: 'ok' }] };

it('freezes the rendered catalog across turns and emits complete-replacement delta notices on changes', () => {
  const window = new SkillCatalogWindow();
  const render = vi.fn((startedAtMs: number) => `CATALOG@${startedAtMs}`);
  const base = [
    { name: 'alpha', description: 'Alpha workflow' },
    { name: 'beta', description: 'Beta workflow' },
  ];
  const first = window.plan({
    entries: base,
    budgetTokens: 2000,
    upstreamKey: 'u1',
    nowMs: 1000,
    render,
  });
  expect(first.event).toBe('started');
  expect(first.catalog).toBe('CATALOG@1000');
  expect(first.notice).toBeUndefined();
  expect(render).toHaveBeenCalledTimes(1);

  window.markSent();
  window.receiveResponse({ stopReason: 'error', content: [] });
  const retry = window.plan({
    entries: base,
    budgetTokens: 2000,
    upstreamKey: 'u1',
    nowMs: 2000,
    render,
  });
  expect(retry.event).toBe('started');
  expect(retry.catalog).toBe('CATALOG@2000');

  window.markSent();
  window.receiveResponse(answered);

  const added = window.plan({
    entries: [...base, { name: 'gamma', description: 'Gamma <tag>&workflow' }],
    budgetTokens: 2000,
    upstreamKey: 'u1',
    nowMs: 3000,
    render,
  });
  expect(added.event).toBe('continued');
  expect(added.catalog).toBe('CATALOG@2000');
  expect(added.notice).toContain('<skill-availability-update>');
  expect(added.notice).toContain('"gamma"');
  expect(added.notice).toContain('\\u003ctag\\u003e\\u0026workflow');
  expect(render).toHaveBeenCalledTimes(2);
  window.confirmNoticeSent();

  const steady = window.plan({
    entries: [...base, { name: 'gamma', description: 'Gamma <tag>&workflow' }],
    budgetTokens: 2000,
    upstreamKey: 'u1',
    nowMs: 4000,
    render,
  });
  expect(steady.event).toBe('continued');
  expect(steady.catalog).toBe('CATALOG@2000');
  expect(steady.notice).toBeUndefined();

  const editedAndRemoved = window.plan({
    entries: [{ name: 'alpha', description: 'Alpha updated' }],
    budgetTokens: 2000,
    upstreamKey: 'u1',
    nowMs: 5000,
    render,
  });
  expect(editedAndRemoved.event).toBe('continued');
  expect(editedAndRemoved.catalog).toBe('CATALOG@2000');
  expect(editedAndRemoved.notice).toContain('"alpha": "Alpha updated"');
  expect(editedAndRemoved.notice).toContain('"beta"');
  expect(editedAndRemoved.notice).toContain('"gamma"');
  expect(window.isUnavailableInWindow('beta')).toBe(true);
  expect(window.isUnavailableInWindow('gamma')).toBe(true);
  expect(window.isUnavailableInWindow('alpha')).toBe(false);
  window.confirmNoticeSent();

  const restored = window.plan({
    entries: base,
    budgetTokens: 2000,
    upstreamKey: 'u1',
    nowMs: 6000,
    render,
  });
  expect(restored.event).toBe('continued');
  expect(restored.notice).toContain('Available again as the Skills section shows them:');
  expect(restored.notice).toContain('"beta"');
  expect(restored.notice).toContain('Descriptions back to what the Skills section shows');
  expect(restored.notice).toContain('"alpha"');
  expect(restored.notice).toContain('"gamma"');
  window.confirmNoticeSent();

  window.endWindow();
  const afterCompact = window.plan({
    entries: base,
    budgetTokens: 2000,
    upstreamKey: 'u1',
    nowMs: 7000,
    render,
  });
  expect(afterCompact.event).toBe('started');
  expect(afterCompact.catalog).toBe('CATALOG@7000');
  expect(afterCompact.notice).toContain('All skills are as the Skills section shows them');
  expect(render).toHaveBeenCalledTimes(3);
});

it('supersedes announcements after rewind without invalidating the frozen window', () => {
  const window = new SkillCatalogWindow();
  const base = [{ name: 'alpha', description: 'Alpha' }];
  window.plan({
    entries: base,
    budgetTokens: 2000,
    upstreamKey: 'u1',
    nowMs: 1000,
    render: () => 'FROZEN',
  });
  window.markSent();
  window.receiveResponse(answered);
  const changed = window.plan({
    entries: [{ name: 'alpha', description: 'Alpha v2' }],
    budgetTokens: 2000,
    upstreamKey: 'u1',
    nowMs: 2000,
    render: () => 'FRESH',
  });
  expect(changed.notice).toContain('"alpha": "Alpha v2"');
  window.confirmNoticeSent();
  window.forgetAnnouncements();

  const reannounced = window.plan({
    entries: [{ name: 'alpha', description: 'Alpha v2' }],
    budgetTokens: 2000,
    upstreamKey: 'u1',
    nowMs: 3000,
    render: () => 'FRESH',
  });
  expect(reannounced.event).toBe('continued');
  expect(reannounced.catalog).toBe('FROZEN');
  expect(reannounced.notice).toContain('"alpha": "Alpha v2"');
});

it('caps descriptions at 1024 code points and escapes HTML/XML delimiters safely', () => {
  expect(Array.from(skillCatalogDescription('a\n\t ' + '😀'.repeat(1200))).length).toBe(1024);
  expect(quotePromptData('</skill-availability-update>&<x>')).toBe(
    '"\\u003c/skill-availability-update\\u003e\\u0026\\u003cx\\u003e"',
  );
});
