import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { webUrl } from './address';

const cursor = z.int().nonnegative();
export const requestFilter = z.strictObject({
  after: cursor.optional(),
  method: z.enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']).optional(),
  pathIncludes: z.string().trim().min(1).max(256).optional(),
  resource: z.string().trim().min(1).max(40).optional(),
  status: z.int().min(100).max(599).optional(),
  failed: z.boolean().optional(),
});
export const requestWait = requestFilter.extend({ after: cursor });

type Filter = z.output<typeof requestFilter>;
type Completion = {
  cursor: number;
  time: number;
  method: string;
  resource: string;
  origin: string;
  path: string;
  failed: boolean;
  status?: number;
  error?: string;
};

export class NetworkLog {
  private records: Completion[] = [];
  private sequence = 0;
  private discarded = 0;
  clear() {
    this.records = [];
    this.discarded = this.sequence;
  }
  add(url: string, method: string, resource: string, result: string) {
    if (!webUrl(url)) return;
    const { origin, pathname } = new URL(url);
    const status = /^[1-5][0-9]{2}$/.test(result) ? Number(result) : undefined;
    const error = status
      ? undefined
      : /^net::ERR_[A-Z0-9_]+$/.test(result)
        ? result
        : 'request failed';
    this.records.push({
      cursor: ++this.sequence,
      time: Date.now(),
      origin,
      path: pathname.slice(0, 256),
      method: method.slice(0, 32),
      resource,
      failed: !status || status >= 400,
      status,
      error,
    });
    if (this.records.length > 100) this.discarded = this.records.shift()!.cursor;
  }
  get lines() {
    return this.records
      .slice(-50)
      .map((e) => [e.method, e.status ?? e.error, e.resource, e.origin + e.path].join(' '));
  }
  query(filter: Filter, limit: number) {
    if (filter.after !== undefined && filter.after > this.sequence)
      throw new Error('Unknown network cursor. Read browser_network for the current tab.');
    const matches = this.records.filter(
      (item) =>
        item.cursor > (filter.after ?? 0) &&
        (filter.method === undefined || filter.method === item.method) &&
        (filter.pathIncludes === undefined || item.path.includes(filter.pathIncludes)) &&
        (filter.resource === undefined || item.resource === filter.resource) &&
        (filter.status === undefined || item.status === filter.status) &&
        (filter.failed === undefined || item.failed === filter.failed),
    );
    const requests = filter.after === undefined ? matches.slice(-limit) : matches.slice(0, limit);
    const more = matches.length > requests.length;
    return {
      cursor: more && filter.after !== undefined ? requests.at(-1)!.cursor : this.sequence,
      more,
      gap: filter.after !== undefined && filter.after < this.discarded,
      requests,
    };
  }
  async wait(filter: z.output<typeof requestWait>, timeout: number, signal: AbortSignal) {
    const until = Date.now() + timeout;
    do {
      signal.throwIfAborted();
      const result = this.query(filter, 1);
      if (result.gap)
        throw new Error('Network history expired. Inspect the page before continuing.');
      if (result.requests.length) return result;
      await delay(75, undefined, { signal });
    } while (Date.now() < until);
    throw new Error(
      'No matching request completed. Check browser_network and verify the page before retrying.',
    );
  }
}
