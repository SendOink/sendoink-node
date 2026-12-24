import { bytesOf } from './encoding.js';
import { SendOinkError } from './errors.js';
import type { WebhookEvent } from './events.js';

/** The headers of a request: a `Headers` object, or a plain object, as in Node.js and Express. */
export type WebhookHeaders = { get(name: string): string | null } | Readonly<Record<string, string | readonly string[] | undefined>>;

/** How far from now, in seconds, the time of a request may be. Past it, it may be an old one sent again. */
const TOLERANCE = 5 * 60;

/** What the Standard Webhooks specification has as the shortest key. SendOink's have 32 bytes. */
const SHORTEST_KEY = 24;

/** SendOink sends one signature, or two during a rotation. Each one looked at costs a hash of the whole body. */
const MOST_SIGNATURES = 5;

/**
 * Checks that a request came from SendOink, and returns the event in it. Do not forget the `await`: without it, nothing is
 * checked.
 *
 * Pass the body exactly as it arrived, as text or bytes, before anything parses it, and the signing secret of this endpoint.
 * If the request does not pass the check, it throws a `SendOinkError` whose `code` starts with `webhook_`. A genuine request
 * fails too when this server's clock is more than 5 minutes off, or the secret is of another endpoint.
 */
export async function verifyWebhook(payload: string | Uint8Array | ArrayBuffer, headers: WebhookHeaders, secret: string): Promise<WebhookEvent> {
  const key = keyOf(secret);
  const body = bodyOf(payload);
  const [id, timestamp, signatures] = signedHeaders(headers);

  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE) {
    throw new SendOinkError('webhook_timestamp_invalid', "The webhook's timestamp is more than 5 minutes off, or it is not a time. Check the clock of this server.");
  }

  const start = new TextEncoder().encode(`${id}.${timestamp}.`);
  const signed = new Uint8Array(start.length + body.length);
  signed.set(start);
  signed.set(body, start.length);

  const hmac = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);

  for (const signature of signaturesIn(signatures)) {
    // Web Crypto's own comparison, which takes the same time wherever the first difference is.
    if (await crypto.subtle.verify('HMAC', hmac, signature, signed)) {
      // From the copy that was checked: the caller's own bytes may be others by now.
      return eventIn(id, signed.subarray(start.length));
    }
  }

  throw new SendOinkError('webhook_signature_invalid', "None of the webhook's signatures matches. Pass the body exactly as it arrived, and the signing secret of this endpoint.");
}

function keyOf(secret: unknown): Uint8Array<ArrayBuffer> {
  // Without the spaces and the line break that come with a file or a paste.
  const written = typeof secret === 'string' ? secret.trim() : '';
  const key = written.startsWith('whsec_') ? decoded(written.slice('whsec_'.length)) : undefined;

  if (key === undefined || key.length < SHORTEST_KEY) {
    throw new SendOinkError('webhook_secret_invalid', 'This is not a signing secret. A signing secret starts with whsec_ and comes with the endpoint, as signing_secret.');
  }

  return key;
}

function bodyOf(payload: unknown): Uint8Array {
  const body = typeof payload === 'string' ? new TextEncoder().encode(payload) : bytesOf(payload);

  if (body === undefined) {
    throw new SendOinkError('webhook_body_invalid', 'Pass the body of the request as it arrived, as text or bytes, not what was parsed from it.');
  }

  return body;
}

/**
 * The id, the time and the signatures. SendOink sends the same under Svix's names too, for code written for others: they are
 * not read here, since a request that has them alone is not as SendOink sent it.
 */
function signedHeaders(headers: WebhookHeaders): [string, string, string] {
  const [id, timestamp, signature] = ['id', 'timestamp', 'signature'].map((name) => header(headers, `webhook-${name}`));

  // A dot is what separates the id, the time and the body in what is signed: with one in the id, they could be cut elsewhere.
  if (id === undefined || id.includes('.') || timestamp === undefined || signature === undefined) {
    throw new SendOinkError('webhook_headers_missing', 'The request has no webhook-id, webhook-timestamp or webhook-signature header, or its id has a dot in it, so it did not come from SendOink.');
  }

  return [id, timestamp, signature];
}

/**
 * One header, whatever the case of its name; undefined for one that is empty or came twice.
 */
function header(headers: WebhookHeaders, name: string): string | undefined {
  let value: unknown;

  if (typeof headers?.get === 'function') {
    value = headers.get(name);
  } else {
    const found = Object.entries(headers ?? {}).filter(([written]) => written.toLowerCase() === name);
    value = found.length === 1 ? found[0]![1] : undefined;

    if (Array.isArray(value) && value.length === 1) {
      value = value[0];
    }
  }

  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * The signatures of the version this library knows. One of another version is passed over, as the specification asks.
 */
function signaturesIn(header: string): Uint8Array<ArrayBuffer>[] {
  return header
    .split(' ')
    .filter((signature) => signature.startsWith('v1,'))
    .slice(0, MOST_SIGNATURES)
    .map((signature) => decoded(signature.slice('v1,'.length)))
    .filter((signature) => signature !== undefined);
}

function decoded(base64: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  } catch {
    return undefined;
  }
}

function eventIn(id: string, body: Uint8Array): WebhookEvent {
  let event: unknown;

  try {
    event = JSON.parse(new TextDecoder().decode(body));
  } catch {
    // Told below, with whatever else is no event.
  }

  if (typeof event !== 'object' || event === null || typeof (event as WebhookEvent).type !== 'string' || typeof (event as WebhookEvent).data !== 'object' || (event as WebhookEvent).data === null) {
    throw new SendOinkError('webhook_body_invalid', 'The signature is valid, but the body is not an event: {"type", "created_at", "data"}.');
  }

  return { ...(event as WebhookEvent), id };
}
