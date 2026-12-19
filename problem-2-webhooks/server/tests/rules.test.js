import { describe, it, expect } from 'vitest';
import { decide, backoffSeconds, parseRetryAfter } from '../src/retry.js';
import { webhookHeaders, verify } from '../src/sign.js';

describe('retry rules', () => {
    it('2xx succeeds, 5xx and timeouts retry, 4xx gives up', () => {
        expect(decide({ statusCode: 204, attempt: 1 }).action).toBe('succeed');
        expect(decide({ statusCode: 503, attempt: 1 }).action).toBe('retry');
        expect(decide({ statusCode: null, attempt: 1 }).action).toBe('retry');
        expect(decide({ statusCode: 408, attempt: 1 }).action).toBe('retry');
        expect(decide({ statusCode: 400, attempt: 1 }).action).toBe('dead');
        expect(decide({ statusCode: 404, attempt: 1 }).action).toBe('dead');
    });

    it('429 waits exactly as long as Retry-After says (seconds or a date)', () => {
        expect(decide({ statusCode: 429, attempt: 1, retryAfter: '30' }).delaySeconds).toBe(30);
        const inAMinute = new Date(Date.now() + 60000).toUTCString();
        expect(parseRetryAfter(inAMinute)).toBeGreaterThan(58);
    });

    it('gives up after 8 tries', () => {
        expect(decide({ statusCode: 500, attempt: 7 }).action).toBe('retry');
        expect(decide({ statusCode: 500, attempt: 8 }).action).toBe('dead');
    });

    it('backoff doubles each time, with jitter between 0.5x and 1.5x', () => {
        expect(backoffSeconds(1, () => 0.5)).toBe(1);   // FAST_MODE: base 1s
        expect(backoffSeconds(4, () => 0.5)).toBe(8);
        expect(backoffSeconds(4, () => 0)).toBe(4);
        expect(backoffSeconds(4, () => 0.999)).toBeCloseTo(12, 0);
    });
});

describe('signatures', () => {
    const body = '{"id":"e1"}';
    const now = new Date();

    it('verifies with the right secret, fails with a wrong one or a changed body', () => {
        const h = webhookHeaders({ secret: 's1' }, 'e1', body, now);
        expect(verify('s1', h, body, now)).toBe(true);
        expect(verify('nope', h, body, now)).toBe(false);
        expect(verify('s1', h, '{"id":"e2"}', now)).toBe(false);
    });

    it('rejects an old request replayed later', () => {
        const h = webhookHeaders({ secret: 's1' }, 'e1', body, now);
        const later = new Date(now.getTime() + 10 * 60000);
        expect(verify('s1', h, body, later)).toBe(false);
    });

    it('during a rotation both secrets work, after the window only the new one', () => {
        const rotating = { secret: 'new', old_secret: 'old', old_secret_expires_at: new Date(now.getTime() + 60000) };
        const h = webhookHeaders(rotating, 'e1', body, now);
        expect(verify('new', h, body, now)).toBe(true);
        expect(verify('old', h, body, now)).toBe(true);
        const over = { ...rotating, old_secret_expires_at: new Date(now.getTime() - 1) };
        expect(verify('old', webhookHeaders(over, 'e1', body, now), body, now)).toBe(false);
    });
});
