import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { SendOinkError, verifyWebhook } from 'sendoink';
import { rejection } from './fake-api.mjs';

const SECRET = `whsec_${Buffer.from('a key of thirty-two bytes, right').toString('base64')}`;
const OLD_SECRET = `whsec_${Buffer.from('the key it had, before this one.').toString('base64')}`;
const BODY = JSON.stringify({ type: 'email.delivered', created_at: '2026-12-23T10:00:00.000Z', data: { email_id: 'x', to: ['josé@example.com 🐷'] } });

// Written with Node's own crypto, apart from what the library does it with.
function sign(body, { secret = SECRET, id = 'msg_01JFQ', at = Math.floor(Date.now() / 1000) } = {}) {
  return `v1,${createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${at}.`).update(body).digest('base64')}`;
}

function signed(body = BODY, options = {}) {
  const { id = 'msg_01JFQ', at = Math.floor(Date.now() / 1000), prefix = 'webhook' } = options;

  return { [`${prefix}-id`]: id, [`${prefix}-timestamp`]: String(at), [`${prefix}-signature`]: sign(body, { ...options, id, at }) };
}

async function refusedWith(code, body, headers, secret = SECRET) {
  const error = await rejection(verifyWebhook(body, headers, secret));

  assert.ok(error instanceof SendOinkError, inspect(error));
  assert.equal(error.code, code);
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
  await refusedWith('webhook_body_invalid', '{"test": 2432232314}', headers, 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw');
  await refusedWith('webhook_signature_invalid', '{"test": 2432232315}', headers, 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw');
});

test('a webhook of SendOink gives its event, from a text or from bytes', async () => {
  const bytes = Buffer.from(BODY);
  const inTheMiddle = Buffer.concat([Buffer.from('xx'), bytes, Buffer.from('yy')]).subarray(2, 2 + bytes.length);

  for (const payload of [BODY, bytes, new Uint8Array(bytes), new Uint8Array(bytes).buffer, inTheMiddle]) {
    assert.deepEqual(await verifyWebhook(payload, signed(), SECRET), JSON.parse(BODY));
  }
});

test('the headers are read as every server has them', async () => {
  const headers = signed();
  const upper = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()), value]));
  const lists = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, [value]]));

  for (const form of [headers, upper, lists, new Headers(headers), new Map(Object.entries(headers)), { ...headers, get: 'a header named get' }, { ...headers, other: undefined }]) {
    assert.equal((await verifyWebhook(BODY, form, SECRET)).type, 'email.delivered');
  }
});

test('the svix headers do when the others are not there, and never mix with them', async () => {
  const svix = signed(BODY, { prefix: 'svix' });

  assert.equal((await verifyWebhook(BODY, svix, SECRET)).type, 'email.delivered');

  // One of a pair wrong: the webhook- ones decide.
  await refusedWith('webhook_signature_invalid', BODY, { ...svix, ...signed(BODY, { secret: OLD_SECRET }) });
  await refusedWith('webhook_headers_missing', BODY, { ...svix, 'webhook-id': 'msg_01JFQ' });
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
  }
});

test('a body already parsed is told so, and not taken for a wrong signature', async () => {
  for (const payload of [JSON.parse(BODY), undefined, null, 42, [BODY]]) {
    const error = await rejection(verifyWebhook(payload, signed(), SECRET));

    assert.equal(error.code, 'webhook_body_invalid');
    assert.match(error.message, /as it arrived/);
  }
});

test('what is signed and is no event is refused, and an event not known yet comes through', async () => {
  for (const body of ['', 'text', 'null', '[]', '{}', '{"type":42,"data":{}}', '{"type":"email.sent"}', '{"type":"email.sent","data":null}', '{"type":"email.sent","data":"x"}']) {
    await refusedWith('webhook_body_invalid', body, signed(body));
  }

  const next = '{"type":"email.levitated","created_at":"2027-01-01T00:00:00.000Z","data":{"height":3}}';
  assert.deepEqual(await verifyWebhook(next, signed(next), SECRET), JSON.parse(next));
});
