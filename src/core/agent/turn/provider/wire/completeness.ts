import type { AssistantMessage } from '@earendil-works/pi-ai';

export class StreamCompletenessGuard {
  private rawEventCount = 0;
  private messageDeltaCount = 0;
  private sawMessageStart = false;
  private sawMessageStop = false;
  private sawNonEmptyStopReason = false;

  constructor(private readonly api: string) {}

  observe(event: unknown) {
    if (this.api !== 'anthropic-messages') return;
    if (!event || typeof event !== 'object' || Array.isArray(event)) return;
    this.rawEventCount++;
    const type = Reflect.get(event, 'type');
    if (type === 'message_start') {
      this.sawMessageStart = true;
      return;
    }
    if (type === 'message_stop') {
      this.sawMessageStop = true;
      return;
    }
    if (type !== 'message_delta') return;
    this.messageDeltaCount++;
    const delta = Reflect.get(event, 'delta');
    if (!delta || typeof delta !== 'object' || Array.isArray(delta)) return;
    const stopReason = Reflect.get(delta, 'stop_reason');
    if (typeof stopReason === 'string' && stopReason.trim().length > 0)
      this.sawNonEmptyStopReason = true;
  }

  incompleteError(message: Pick<AssistantMessage, 'stopReason'>): string | undefined {
    if (
      this.api !== 'anthropic-messages' ||
      message.stopReason === 'error' ||
      message.stopReason === 'aborted'
    )
      return undefined;
    if (this.sawMessageStart && this.sawMessageStop && !this.sawNonEmptyStopReason)
      return `Anthropic stream ended without stop_reason (messageDeltaCount=${this.messageDeltaCount}, rawEventCount=${this.rawEventCount})`;
    return undefined;
  }
}
