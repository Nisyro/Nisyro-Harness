import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  matchBuiltinCommandDomains,
  unlockedSkillCommands,
} from '../../../../src/core/capabilities/catalog/skill-commands';
import type { CommandDomain } from '../../../../src/core/capabilities/commands';

const sampleDomains: CommandDomain[] = [
  {
    name: 'schedule',
    description: 'Manage recurring reminders and scheduled cron jobs.',
    skill: {
      name: 'scheduled-tasks',
      files: [{ path: 'SKILL.md', content: '# Scheduled Tasks' }],
    },
    commands: {
      list_schedules: {
        effect: 'read',
        description: 'List active schedules in the current workspace.',
        schema: z.object({ includePaused: z.boolean().optional() }),
        execute: () => [],
      },
      create_schedule: {
        effect: 'write',
        description: 'Create a new recurring schedule with cron expression.',
        schema: z.object({
          name: z.string(),
          cron: z.string(),
          timezone: z.string().optional(),
        }),
        execute: () => ({ ok: true }),
      },
    },
  },
  {
    name: 'document',
    description: 'Prepare and read local PDF and Office documents.',
    skill: {
      name: 'document-reading',
      files: [{ path: 'SKILL.md', content: '# Document Reading' }],
    },
    commands: {
      prepare_document: {
        effect: 'prepareTemporaryFiles',
        description: 'Parse a PDF or Office document into Markdown.',
        schema: z.object({ path: z.string() }),
        execute: () => ({ jobId: 'job-1' }),
      },
      release_document: {
        effect: 'releaseTemporaryFiles',
        description: 'Release a temporary document job.',
        schema: z.object({ jobId: z.string() }),
        execute: () => ({ ok: true }),
      },
    },
  },
];

describe('skill-commands', () => {
  it('formats unlocked commands with signatures and respects permission filtering', () => {
    const full = unlockedSkillCommands('scheduled-tasks', undefined, 3072, sampleDomains);
    expect(full).toContain('## Unlocked Nisyro commands');
    expect(full).toContain('`list_schedules` (read, domain `schedule`) [optional: includePaused]');
    expect(full).toContain(
      '`create_schedule` (write, domain `schedule`) [required: name, cron | optional: timezone]',
    );

    const readOnly = unlockedSkillCommands(
      'scheduled-tasks',
      (command) => command.effect === 'read',
      3072,
      sampleDomains,
    );
    expect(readOnly).toContain('list_schedules');
    expect(readOnly).not.toContain('create_schedule');

    expect(unlockedSkillCommands('unknown-skill', undefined, 3072, sampleDomains)).toBeUndefined();
  });

  it('truncates unlocked command lists cleanly at whole-line boundaries within byte budget', () => {
    const truncated = unlockedSkillCommands('scheduled-tasks', undefined, 280, sampleDomains);
    expect(truncated).toBeDefined();
    expect(truncated).toContain('list_schedules');
    expect(truncated).toContain('more commands; use nisyro help with domain "schedule"');
  });

  it('matches built-in command domains by keywords and regex', () => {
    const byKeyword = matchBuiltinCommandDomains('cron schedule', undefined, 5, sampleDomains);
    expect(byKeyword).toHaveLength(1);
    expect(byKeyword[0]).toMatchObject({
      domain: 'schedule',
      skill: 'scheduled-tasks',
    });
    expect(byKeyword[0]?.commands).toContain('create_schedule');

    const byRegex = matchBuiltinCommandDomains('', 'pdf|office', 5, sampleDomains);
    expect(byRegex).toHaveLength(1);
    expect(byRegex[0]).toMatchObject({
      domain: 'document',
      skill: 'document-reading',
      commands: ['prepare_document'],
    });

    expect(matchBuiltinCommandDomains('', '[invalid(', 5, sampleDomains)).toEqual([]);
  });
});
