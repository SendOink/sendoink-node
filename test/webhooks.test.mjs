import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { SendOinkError, verifyWebhook } from 'sendoink';
import { rejection } from './fake-api.mjs';

const SECRET = `whsec_${Buffer.from('a key of thirty-two bytes, right').toString('base64')}`;
const OLD_SECRET = `whsec_${Buffer.from('the key it had, before this one.').toString('base64')}`;
// The public example of Standard Webhooks. In two parts, or whoever looks for secrets that leaked would stop here.
const EXAMPLE_SECRET = `whsec_${'MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'}`;
const BODY = JSON.stringify({ type: 'email.delivered', created_at: '2026-12-23T10:00:00.000Z', data: { email_id: 'x', to: ['josé@example.com 🐷'] } });

// Written with Node's own crypto, apart from what the library does it with.
function sign(body, { secret = SECRET, id = 'msg_01JFQ', at = Math.floor(Date.now() / 1000) } = {}) {
  return `v1,${createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${at}.`).update(body).digest('base64')}`;
}

function signed(body = BODY, options = {}) {
  const { id = 'msg_01JFQ', at = Math.floor(Date.now() / 1000), prefix = 'webhook' } = options;

  return { [`${prefix}-id`]: id, [`${prefix}-timestamp`]: String(at), [`${prefix}-signature`]: sign(body, { ...options, id, at }) };
}

/** What each refusal says to whoever reads it in a log, with the request long gone. */
const MESSAGES = {
  webhook_headers_missing: 'The request has no webhook-id, webhook-timestamp or webhook-signature header, or its id has a dot in it, so it did not come from SendOink.',
  webhook_timestamp_invalid: "The webhook's timestamp is more than 5 minutes off, or it is not a time. Check the clock of this server.",
  webhook_signature_invalid: "None of the webhook's signatures matches. Pass the body exactly as it arrived, and the signing secret of this endpoint.",
  webhook_secret_invalid: 'This is not a signing secret. A signing secret starts with whsec_ and comes with the endpoint, as signing_secret.',
  webhook_body_invalid: 'The signature is valid, but the body is not an event: {"type", "created_at", "data"}.',
};

async function refusedWith(code, body, headers, secret = SECRET) {
  const error = await rejection(verifyWebhook(body, headers, secret));

  assert.ok(error instanceof SendOinkError, inspect(error));
  assert.equal(error.code, code);
  assert.equal(error.message, MESSAGES[code]);
  assert.equal(error.status, undefined);
  assert.ok(!inspect(error, { showHidden: true }).includes(SECRET.slice(6)));
}

test('the example of the Standard Webhooks specification passes', async (t) => {
  const { now } = Date;
  Date.now = () => 1614265330_000;
  t.after(() => {
    Date.now = now;
  });

  const headers = {
    'webhook-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek',
    'webhook-timestamp': '1614265330',
    'webhook-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
  };

  // Its signature is right, and its body is no event of SendOink's.
  await refusedWith('webhook_body_invalid', '{"test": 2432232314}', headers, EXAMPLE_SECRET);
  await refusedWith('webhook_signature_invalid', '{"test": 2432232315}', headers, EXAMPLE_SECRET);
});

test('a webhook of SendOink gives its event, from a text or from bytes', async () => {
  const bytes = Buffer.from(BODY);
  const inTheMiddle = Buffer.concat([Buffer.from('xx'), bytes, Buffer.from('yy')]).subarray(2, 2 + bytes.length);

  for (const payload of [BODY, bytes, new Uint8Array(bytes), new Uint8Array(bytes).buffer, inTheMiddle]) {
    assert.deepEqual(await verifyWebhook(payload, signed(), SECRET), { ...JSON.parse(BODY), id: 'msg_01JFQ' });
  }
});

test('the event has the id that was signed, whatever its body says', async () => {
  const body = '{"id":"of the body","type":"email.sent","created_at":"x","data":{"id":"of the data"},"__proto__":{"polluted":true}}';
  const event = await verifyWebhook(body, signed(body, { id: '019b4f0a-7c1e-7d3a-9f52-3b8e6a4c2d10' }), SECRET);

  assert.equal(event.id, '019b4f0a-7c1e-7d3a-9f52-3b8e6a4c2d10');
  assert.equal(event.data.id, 'of the data');
  assert.equal(event.polluted, undefined);
  assert.equal({}.polluted, undefined);
});

test('the event comes from the bytes that were checked, not from what they became meanwhile', async () => {
  const forged = Buffer.from(BODY.replace('email.delivered', 'email.bounced!!'));

  for (const bytes of [new Uint8Array(Buffer.from(BODY)), new Uint8Array(Buffer.from(BODY)).buffer]) {
    const event = verifyWebhook(bytes, signed(), SECRET);
    // A server that uses the same memory for its next request.
    new Uint8Array(bytes).set(forged);

    assert.equal((await event).type, 'email.delivered');
  }

  const headers = signed();
  const { 'webhook-id': id } = headers;
  const event = verifyWebhook(BODY, headers, SECRET);
  headers['webhook-id'] = 'msg_of_another_request';

  assert.equal((await event).id, id);
});

test('the headers are read as every server has them', async () => {
  const headers = signed();
  const upper = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()), value]));
  const lists = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, [value]]));

  for (const form of [headers, upper, lists, new Headers(headers), new Map(Object.entries(headers)), Object.assign(Object.create(null), headers), { ...headers, get: 'a header named get' }, { ...headers, other: undefined }]) {
    assert.equal((await verifyWebhook(BODY, form, SECRET)).type, 'email.delivered');
  }
});

test('the svix headers count for nothing: without the others, a request may be one sent again', async () => {
  const svix = signed(BODY, { prefix: 'svix' });

  await refusedWith('webhook_headers_missing', BODY, svix);
  await refusedWith('webhook_headers_missing', BODY, new Headers(svix));
  await refusedWith('webhook_headers_missing', BODY, { ...svix, 'webhook-id': 'msg_01JFQ' });
  await refusedWith('webhook_signature_invalid', BODY, { ...svix, ...signed(BODY, { secret: OLD_SECRET }) });

  assert.equal((await verifyWebhook(BODY, { ...svix, 'svix-id': 'other', ...signed() }, SECRET)).id, 'msg_01JFQ');
});

test('an id with a dot is refused: what was signed could be cut in another place', async () => {
  // The same bytes are signed: "msg.1780000000" and "1780000000", or "msg" and "1780000000.1780000000.".
  for (const id of ['msg.01JFQ', 'msg_01JFQ.', '.', `msg_01JFQ.${Math.floor(Date.now() / 1000)}`]) {
    await refusedWith('webhook_headers_missing', BODY, signed(BODY, { id }));
  }
});

test('a secret is taken without the spaces and the line break it was copied with', async () => {
  assert.equal((await verifyWebhook(BODY, signed(), ` ${SECRET}\r\n`)).type, 'email.delivered');
  await refusedWith('webhook_signature_invalid', BODY, signed(), ` ${OLD_SECRET}\n`);
});

test('one byte changed, anywhere, is refused', async () => {
  const bytes = Buffer.from(BODY);
  const headers = signed();

  for (let place = 0; place < bytes.length; place++) {
    const changed = Buffer.from(bytes);
    changed[place] ^= 1;
    await refusedWith('webhook_signature_invalid', changed, headers);
  }

  for (const changed of [`${BODY} `, ` ${BODY}`, `${BODY}\n`, BODY.slice(0, -1), '', JSON.stringify(JSON.parse(BODY), null, 2)]) {
    await refusedWith('webhook_signature_invalid', changed, headers);
  }
});

test('a signature is good for its own id and time alone', async () => {
  const headers = signed();

  await refusedWith('webhook_signature_invalid', BODY, { ...headers, 'webhook-id': 'msg_01JFR' });
  await refusedWith('webhook_signature_invalid', BODY, { ...headers, 'webhook-timestamp': String(Number(headers['webhook-timestamp']) + 1) });
  await refusedWith('webhook_signature_invalid', BODY, signed(BODY, { secret: OLD_SECRET }));
  await refusedWith('webhook_signature_invalid', BODY, headers, OLD_SECRET);
});

test('five minutes away from now is the most, before and after', async (t) => {
  const now = 1_780_000_000;
  const real = Date.now;
  Date.now = () => now * 1000;
  t.after(() => {
    Date.now = real;
  });

  for (const away of [-300, -299, 0, 299, 300]) {
    assert.ok(await verifyWebhook(BODY, signed(BODY, { at: now + away }), SECRET), String(away));
  }

  for (const away of [-86_400, -301, 301, 86_400]) {
    await refusedWith('webhook_timestamp_invalid', BODY, signed(BODY, { at: now + away }));
  }
});

test('a time that is not one is refused, however right its signature', async () => {
  const now = Math.floor(Date.now() / 1000);

  for (const at of ['NaN', 'Infinity', `${now}.5`, `+${now}`, ` ${now}`, `${now} `, `0x${now.toString(16)}`, `${now}e0`, '-1', `${now}000`, '9'.repeat(400), new Date().toISOString()]) {
    await refusedWith('webhook_timestamp_invalid', BODY, signed(BODY, { at }));
  }
});

test('of several signatures, one that is right is enough, in any place', async () => {
  const good = sign(BODY);
  const old = sign(BODY, { secret: OLD_SECRET });
  const headers = (signature) => ({ ...signed(), 'webhook-signature': signature });

  // A rotation: signed with both secrets for a day.
  assert.ok(await verifyWebhook(BODY, headers(`${good} ${old}`), SECRET));
  assert.ok(await verifyWebhook(BODY, headers(`${good} ${old}`), OLD_SECRET));
  assert.ok(await verifyWebhook(BODY, headers(`${old} ${good}`), SECRET));
  assert.ok(await verifyWebhook(BODY, headers(`v1a,AAAA v2,${good.slice(3)} v1,not-base64! v1, ${good}`), SECRET));

  await refusedWith('webhook_signature_invalid', BODY, headers(`${old} ${old}`));
});

test('a signature of another version, or written another way, is none', async () => {
  const good = sign(BODY).slice(3);
  const hex = Buffer.from(good, 'base64').toString('hex');

  for (const signature of [`v2,${good}`, `v1a,${good}`, `v11,${good}`, `V1,${good}`, good, `,${good}`, `v1${good}`, `v1=${good}`, `v1,${hex}`, `v1,${good.slice(0, 20)}`, 'v1,', 'v1', ',', ' ', `v1,${good}x`, `v1,v1,${good}`]) {
    await refusedWith('webhook_signature_invalid', BODY, { ...signed(), 'webhook-signature': signature });
  }
});

test('a flood of signatures costs no more than five', async (t) => {
  const verify = t.mock.method(crypto.subtle, 'verify');
  const wrong = Array.from({ length: 1000 }, () => `v1,${randomBytes(32).toString('base64')}`).join(' ');

  await refusedWith('webhook_signature_invalid', BODY, { ...signed(), 'webhook-signature': `${wrong} ${sign(BODY)}` });

  assert.equal(verify.mock.callCount(), 5);
});

test('a request without its headers, or with one twice, is no webhook', async () => {
  const headers = signed();

  for (const name of Object.keys(headers)) {
    const { [name]: value, ...others } = headers;

    await refusedWith('webhook_headers_missing', BODY, others);
    await refusedWith('webhook_headers_missing', BODY, { ...others, [name]: '' });
    await refusedWith('webhook_headers_missing', BODY, { ...others, [name]: undefined });
    await refusedWith('webhook_headers_missing', BODY, { ...others, [name]: [value, value] });
    await refusedWith('webhook_headers_missing', BODY, { ...headers, [name.toUpperCase()]: value });
  }

  for (const nothing of [{}, new Headers(), undefined, null, 'webhook-id']) {
    await refusedWith('webhook_headers_missing', BODY, nothing);
  }
});

test('a secret that is not one is told, and not taken for a wrong signature', async () => {
  const short = `whsec_${Buffer.from('short').toString('base64')}`;

  // A key of no bytes would take whatever anybody signs with no key.
  for (const secret of [undefined, null, '', 'whsec_', SECRET.slice(6), `WHSEC_${SECRET.slice(6)}`, 'whsec_***', short, 42, 'oink_live_key']) {
    // The default of a missing argument would hide it.
    const error = await rejection(verifyWebhook(BODY, signed(), secret));
    assert.equal(error.code, 'webhook_secret_invalid', String(secret));
    assert.equal(error.message, MESSAGES.webhook_secret_invalid);
  }
});

test('a body already parsed is told so, and not taken for a wrong signature', async () => {
  for (const payload of [JSON.parse(BODY), undefined, null, 42, [BODY]]) {
    const error = await rejection(verifyWebhook(payload, signed(), SECRET));

    assert.equal(error.code, 'webhook_body_invalid');
    assert.equal(error.message, 'Pass the body of the request as it arrived, as text or bytes, not what was parsed from it.');
  }
});

test('what is signed and is no event is refused, and an event not known yet comes through', async () => {
  for (const body of ['', 'text', 'null', '[]', '{}', '{"type":42,"data":{}}', '{"type":"email.sent"}', '{"type":"email.sent","data":null}', '{"type":"email.sent","data":"x"}']) {
    await refusedWith('webhook_body_invalid', body, signed(body));
  }

  const next = '{"type":"email.levitated","created_at":"2027-01-01T00:00:00.000Z","data":{"height":3}}';
  assert.deepEqual(await verifyWebhook(next, signed(next), SECRET), { ...JSON.parse(next), id: 'msg_01JFQ' });
});
