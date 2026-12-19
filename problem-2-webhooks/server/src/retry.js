// what to do after one try. a plain function (no database), so it's easy to test

export const MAX_ATTEMPTS = 8;
const FAST = ['1', 'true'].includes(process.env.FAST_MODE);
const BASE_SECONDS = FAST ? 1 : 11 * 60;
export function backoffSeconds(attempt, random = Math.random) {
    return BASE_SECONDS * 2 ** (attempt - 1) * (0.5 + random());
}

// Retry-After can be seconds ("30") or a date ("Wed, 21 Oct 2026 07:28:00 GMT")
export function parseRetryAfter(value, now = Date.now()) {
    if (!value) return null;
    if (/^\d+$/.test(value.trim())) return Number(value);
    const date = Date.parse(value);
    return Number.isNaN(date) ? null : Math.max(0, (date - now) / 1000);
}
export function decide({ statusCode, attempt, retryAfter }) {
    if (statusCode >= 200 && statusCode < 300) {
        return { action: 'succeed' };
    }
    const permanent = statusCode >= 400 && statusCode < 500 && statusCode !== 408 && statusCode !== 429;
    if (permanent) {
        return { action: 'dead', reason: `${statusCode}: the receiver rejected it, not retrying` };
    }
    if (attempt >= MAX_ATTEMPTS) {
        return { action: 'dead', reason: `failed ${MAX_ATTEMPTS} times` };
    }
    const waitFor = statusCode === 429 ? parseRetryAfter(retryAfter) : null;
    return { action: 'retry', delaySeconds: waitFor ?? backoffSeconds(attempt) };
}
