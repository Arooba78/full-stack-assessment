import { createHmac, timingSafeEqual } from 'crypto';

// the signature covers the timestamp AND the body so an old request cant be replayed later
// with a new timestamp (changing the timestamp breaks the signature)
export function sign(secret, timestamp, body) {
    return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

// the headers we send with every webhook.
// during a rotation we sign with BOTH secrets, so the customer server works
// whether it already has the new secret or still has the old one
export function webhookHeaders(endpoint, eventId, body, now = new Date()) {
    const timestamp = Math.floor(now.getTime() / 1000);
    const signatures = [`v1=${sign(endpoint.secret, timestamp, body)}`];
    if (endpoint.old_secret && new Date(endpoint.old_secret_expires_at) > now) {
        signatures.push(`v1=${sign(endpoint.old_secret, timestamp, body)}`);
    }
    return {
        'content-type': 'application/json',
        'webhook-id': eventId,               // same on every retry, receivers dedupe on it
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signatures.join(' '),
    };
}

// what a customer server does to check us (used by the receiver and the tests).
// true if the timestamp is recent (5 minutes) and any signature matches the secret
export function verify(secret, headers, body, now = new Date(), toleranceSeconds = 300) {
    const timestamp = Number(headers['webhook-timestamp']);
    if (!timestamp || Math.abs(now.getTime() / 1000 - timestamp) > toleranceSeconds) {
        return false;
    }
    const expected = Buffer.from(sign(secret, timestamp, body));
    return (headers['webhook-signature'] || '').split(' ').some((part) => {
        const given = Buffer.from(part.replace(/^v1=/, ''));
        return given.length === expected.length && timingSafeEqual(given, expected);
    });
}
