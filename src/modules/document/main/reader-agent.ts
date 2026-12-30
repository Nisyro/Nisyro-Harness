import { z } from 'zod';
import type { CommandDomain } from '../../../core/capabilities/commands';
import { tool } from '../../../core/capabilities/domain-tools';
import { prepareDocumentResource, releaseDocumentResource } from './resource-job';
import { resourceRefSchema } from '../../workspace/contract';
import { DOCUMENT_SKILL } from './mineru';
import skill from './skill/SKILL.md?raw';

export const documentDomain = {
  name: 'document',
  description:
    'Extract PDF, Word, PowerPoint, and Excel documents into Markdown and images using the built-in local engine (zero upload, no token required), or optional cloud OCR with engine="mineru".',
  skill: {
    name: DOCUMENT_SKILL,
    files: [{ path: 'SKILL.md', content: skill }],
  },
  commands: {
    prepare_document: tool(
      'prepareTemporaryFiles',
      'Parse a PDF, Word, PowerPoint, or Excel file into Markdown and extracted/rendered images for the document-reading skill. Defaults to engine="local" (runs offline via Nisyro’s built-in engine, up to 512 MiB, no token or upload needed). Set engine="mineru" only when cloud OCR is authorized and a MinerU token is configured.',
      z
        .object({
          ref: resourceRefSchema,
          engine: z.enum(['local', 'mineru']).default('local'),
          pageRange: z.string().min(1).max(500).optional(),
          password: z.string().max(500).optional(),
          renderScannedPages: z.boolean().default(true),
          maxRenderedPages: z.int().min(0).max(200).default(20),
          includeTrackedChanges: z.boolean().default(false),
        })
        .strict(),
      (input, sessionId, signal) =>
        prepareDocumentResource(
          input.ref,
          sessionId,
          {
            engine: input.engine,
            pageRange: input.pageRange,
            password: input.password,
            renderScannedPages: input.renderScannedPages,
            maxRenderedPages: input.maxRenderedPages,
            includeTrackedChanges: input.includeTrackedChanges,
          },
          signal,
        ),
    ),
    release_document: tool(
      'releaseTemporaryFiles',
      'Remove the temporary files from prepare_document after you finish reading the text and images.',
      z.object({ jobId: z.string() }).strict(),
      async ({ jobId }, sessionId) => {
        await releaseDocumentResource(jobId, sessionId);
        return { released: true };
      },
    ),
  },
} satisfies CommandDomain;
