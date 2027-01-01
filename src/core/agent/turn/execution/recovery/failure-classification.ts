import {
  classifyLLMError,
  isLLMImageLimitMessage,
  isTopicNamedRefusal,
} from '../../provider/llm-error-classifier';

export type EmergencyFailureCategory =
  | 'context_overflow'
  | 'image_limit'
  | 'request_too_large'
  | 'safety'
  | 'output_limit_exhausted'
  | 'incomplete_stream'
  | 'empty_response'
  | 'bad_request'
  | 'server_error'
  | 'host_internal'
  | 'unknown';

export type EmergencyRebuildLevel = 'standard' | 'image' | 'safety' | 'tight';

export interface TurnFailureInput {
  readonly kind: 'provider_error' | 'output_limit_exhausted' | 'empty_response' | 'hook_error';
  readonly errorMessage: string;
  readonly status?: number;
  readonly aborted?: boolean;
}

export interface EmergencyClassification {
  readonly category: EmergencyFailureCategory;
  readonly level: EmergencyRebuildLevel;
  readonly resendFirst: boolean;
  readonly excerpt: string;
}

const HISTORY_WRITE_PREFIXES = [
  'before_llm_checkpoint_persistence_failed:',
  'before_llm_append_persistence_failed:',
] as const;

const ENVIRONMENTAL_STATUSES = new Set([401, 403, 404, 429, 529]);
const ENVIRONMENTAL_REASONS = new Set([
  'auth',
  'usage_limit',
  'credits_exhausted',
  'tpm_rate_limited',
  'rate_limited',
  'timeout',
  'network',
  'overloaded',
]);
const RESEND_FIRST = new Set<EmergencyFailureCategory>([
  'server_error',
  'incomplete_stream',
  'empty_response',
  'unknown',
  'host_internal',
]);

function levelOf(category: EmergencyFailureCategory): EmergencyRebuildLevel {
  switch (category) {
    case 'context_overflow':
      return 'standard';
    case 'image_limit':
    case 'request_too_large':
      return 'image';
    case 'safety':
      return 'safety';
    default:
      return 'tight';
  }
}

function classified(category: EmergencyFailureCategory, text: string): EmergencyClassification {
  return {
    category,
    level: levelOf(category),
    resendFirst: RESEND_FIRST.has(category),
    excerpt: Array.from(text.trim()).slice(0, 200).join(''),
  };
}

export function classifyTurnFailure(input: TurnFailureInput): EmergencyClassification | undefined {
  if (input.aborted) return undefined;
  if (input.kind === 'output_limit_exhausted')
    return classified('output_limit_exhausted', input.errorMessage);
  if (input.kind === 'empty_response') return classified('empty_response', input.errorMessage);
  if (input.kind === 'hook_error') return classified('host_internal', input.errorMessage);

  const text = input.errorMessage;
  if (HISTORY_WRITE_PREFIXES.some((prefix) => text.startsWith(prefix))) return undefined;
  if (input.status !== undefined && ENVIRONMENTAL_STATUSES.has(input.status)) return undefined;

  const reason = classifyLLMError(text);
  if (ENVIRONMENTAL_REASONS.has(reason)) return undefined;
  if (reason === 'refusal' && isTopicNamedRefusal(text)) return undefined;

  if (reason === 'refusal' || reason === 'content_filter') return classified('safety', text);
  if (reason === 'context_overflow') return classified('context_overflow', text);
  if (isLLMImageLimitMessage(text)) return classified('image_limit', text);
  if (input.status === 413 || /payload too large|request entity too large/i.test(text))
    return classified('request_too_large', text);
  if (reason === 'incomplete_stream') return classified('incomplete_stream', text);
  if (input.status === 400) return classified('bad_request', text);
  if ((input.status !== undefined && input.status >= 500) || reason === 'server_error')
    return classified('server_error', text);
  return classified('unknown', text);
}
