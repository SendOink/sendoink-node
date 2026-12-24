import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMAIL, fakeApi, hangUp, ID, refusal, rejection, skipWaits } from './fake-api.mjs';

const ok = { body: { id: ID, data: [], has_more: false } };
const keys = (api) => api.requests.map(({ headers }) => headers['idempotency-key']);

// Half of the answer, and the connection is cut.
const cutInTheMiddle = (response) => {
  response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 100 });
  response.write('{"id":');
  setTimeout(() => response.destroy(), 20);
};

const NOBODY_KNOWS = {
  'a connection cut before the answer': hangUp,
  'a connection cut in the middle of the answer': cutInTheMiddle,
  'a 500': refusal(500, 'internal_error'),
  'a 502 of something on the way': { status: 502, body: '<h1>Bad gateway</h1>' },
  'a 503': refusal(503, 'service_unavailable'),
  'a 504': { status: 504, body: '' },
  'an answer nobody can read': { status: 200, body: '<h1>Welcome to the hotel Wi-Fi</h1>' },
  'an answer cut short that seems whole': { status: 200, body: '{"id":"019b4f0a-7c1e' },
};

for (const [what, failure] of Object.entries(NOBODY_KNOWS)) {
  test(`after ${what}, an email is sent again with the same key and the same bytes`, async (t) => {
    skipWaits(t);
    const api = await fakeApi(t, failure, failure, ok);

    assert.deepEqual(await api.client().emails.send({ ...EMAIL, scheduled_at: new Date() }), ok.body);

    assert.equal(api.requests.length, 3);
    assert.match(keys(api)[0], /^sendoink-node-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(new Set(keys(api)).size, 1);
    assert.equal(new Set(api.requests.map(({ body }) => body)).size, 1);
  });

  test(`after ${what}, what would be done twice is not tried again`, async (t) => {
    skipWaits(t);
    const api = await fakeApi(t, failure);
    const client = api.client();
    const calls = [
      () => client.apiKeys.create({ name: 'Store' }),
      () => client.webhooks.create({ endpoint: 'https://acme.com', events: ['email.sent'] }),
      () => client.webhooks.replay(ID),
      () => client.webhooks.rotateSecret(ID),
      () => client.templates.create({ name: 'Receipt', text: 'Hi' }),
      () => client.templates.duplicate(ID),
      () => client.inboxes.create(),
      () => client.domains.create({ name: 'acme.com' }),
      // It would delete what came in between, which nobody saw.
      () => client.sandbox.emails.clear(),
    ];

    for (const call of calls) {
      await rejection(call());
    }

    assert.equal(api.requests.length, calls.length);
  });

  test(`after ${what}, what does no more when done twice is tried again`, async (t) => {
    skipWaits(t);
    const calls = [
      (client) => client.emails.batch([EMAIL]),
      (client) => client.inboxes.messages.reply(ID, ID, { text: 'Hi' }),
      (client) => client.emails.get(ID),
      (client) => client.emails.cancel(ID),
      (client) => client.emails.reschedule(ID, { scheduled_at: 'in 1 hour' }),
      (client) => client.domains.verify(ID),
      (client) => client.domains.update(ID, { open_tracking: true }),
      (client) => client.suppressions.create({ email: 'leo@example.com' }),
      (client) => client.templates.publish(ID),
      (client) => client.templates.list(),
      (client) => client.webhooks.delete(ID),
      (client) => client.sandbox.emails.list(),
      (client) => client.sandbox.emails.get(ID),
      (client) => client.sandbox.emails.delete(ID),
    ];

    for (const call of calls) {
      const api = await fakeApi(t, failure, ok);
      await call(api.client());
      assert.equal(api.requests.length, 2, String(call));
    }
  });
}

test('each call has a key of its own, and a key given is the one that goes', async (t) => {
  const api = await fakeApi(t, ok);
  const { emails, inboxes } = api.client();

  await emails.send(EMAIL);
  await emails.send(EMAIL);
  await emails.batch([EMAIL]);
  await emails.send(EMAIL, { idempotencyKey: 'order-1042-receipt' });
  await inboxes.messages.reply(ID, ID, { text: 'Hi' }, { idempotencyKey: '!'.repeat(256) });

  assert.equal(new Set(keys(api).slice(0, 3)).size, 3);
  assert.deepEqual(keys(api).slice(3), ['order-1042-receipt', '!'.repeat(256)]);
});

test('a key no header can hold, or that says nothing, is refused before anything is sent', async (t) => {
  const api = await fakeApi(t, ok);

  for (const idempotencyKey of ['', ' ', 'a b', 'x\r\nX-Evil: 1', 'olá', '!'.repeat(257), 42, null, {}]) {
    const error = await rejection(api.client().emails.send(EMAIL, { idempotencyKey }));

    assert.equal(error.code, 'invalid_request', String(idempotencyKey));
    assert.equal(error.message, 'idempotencyKey must be 1 to 256 visible ASCII characters, without spaces. Leave it out, and the library makes one.');
  }

  assert.equal(api.requests.length, 0);
});

test('an error of a send says its key, to send again later without a second email', async (t) => {
  skipWaits(t);
  const api = await fakeApi(t, hangUp);
  const error = await rejection(api.client().emails.send(EMAIL));

  assert.equal(error.code, 'connection_failed');
  assert.equal(error.idempotencyKey, keys(api)[0]);
  assert.equal((await rejection(api.client().emails.send(EMAIL, { idempotencyKey: 'order-1' }))).idempotencyKey, 'order-1');
  assert.equal((await rejection(api.client().emails.get(ID))).idempotencyKey, undefined);

  const down = await fakeApi(t, { status: 503, body: { error: { code: 'service_unavailable', message: 'Back soon.' } } });
  const refused = await rejection(down.client().emails.send(EMAIL));

  assert.equal(refused.code, 'service_unavailable');
  assert.equal(refused.idempotencyKey, keys(down)[0]);
});

test('it gives up after three tries, or as many as it is told', async (t) => {
  skipWaits(t);

  for (const [clients, calls, tries] of [
    [undefined, undefined, 3],
    [0, undefined, 1],
    [5, undefined, 6],
    [5, 1, 2],
    [0, 3, 4],
    [undefined, 0, 1],
  ]) {
    const api = await fakeApi(t, refusal(500, 'internal_error'));
    const error = await rejection(api.client({ maxRetries: clients }).emails.send(EMAIL, { maxRetries: calls }));

    assert.equal(error.status, 500);
    assert.equal(api.requests.length, tries);
  }
});

test('no other 4xx is tried again, not even once', async (t) => {
  const waits = skipWaits(t);

  for (const status of [400, 401, 403, 404, 405, 408, 409, 413, 418, 422, 425, 499]) {
    // Retry-After changes nothing of it.
    const api = await fakeApi(t, refusal(status, 'some_code', { headers: { 'Retry-After': '1' } }), ok);

    assert.equal((await rejection(api.client().emails.send(EMAIL))).status, status);
    assert.equal(api.requests.length, 1, String(status));
  }

  assert.deepEqual(waits, []);
});

test('a download whose answer was lost is asked for again', async (t) => {
  skipWaits(t);

  for (const failure of [hangUp, cutInTheMiddle, refusal(503, 'service_unavailable')]) {
    for (const download of [
      ({ inboxes }) => inboxes.messages.raw(ID, ID),
      ({ inboxes }) => inboxes.messages.attachment(ID, ID, 0),
      ({ sandbox }) => sandbox.emails.raw(ID),
      ({ sandbox }) => sandbox.emails.attachment(ID, 0),
    ]) {
      const api = await fakeApi(t, failure, { body: 'From: leo@example.com' });

      assert.equal(new TextDecoder().decode(await download(api.client())), 'From: leo@example.com');
      assert.equal(api.requests.length, 2);
    }
  }
});

const REFUSALS = {
  'the rate': refusal(429, 'rate_limit_exceeded'),
  'a long wait': refusal(429, 'rate_limit_exceeded', { headers: { 'Retry-After': '3600' } }),
  'the quota, which the email may have spent': refusal(429, 'daily_quota_exceeded'),
  'a key revoked meanwhile': refusal(401, 'invalid_api_key'),
  'a time that passed meanwhile': refusal(422, 'validation_error', { fields: { scheduled_at: ['It is past.'] } }),
  'a team stopped meanwhile': refusal(403, 'sending_paused'),
  'a key of another request': refusal(409, 'idempotency_key_reused'),
};

for (const [what, failure] of Object.entries(NOBODY_KNOWS)) {
  test(`after ${what}, the error says that the email may have left, whatever came after it`, async (t) => {
    skipWaits(t);

    for (const [last, refused] of Object.entries(REFUSALS)) {
      const api = await fakeApi(t, failure, refused);
      const error = await rejection(api.client().emails.send(EMAIL));

      assert.equal(error.code, refused.body.error.code, last);
      assert.equal(error.outcomeUnknown, true, last);
      assert.equal(error.idempotencyKey, keys(api)[0], last);
    }

    const never = await fakeApi(t, failure);

    for (const call of [(client) => client.emails.batch([EMAIL]), (client) => client.inboxes.messages.reply(ID, ID, { text: 'Hi' }), (client) => client.apiKeys.create({ name: 'Store' }), (client) => client.domains.delete(ID), (client) => client.sandbox.emails.delete(ID), (client) => client.sandbox.emails.clear()]) {
      assert.equal((await rejection(call(never.client()))).outcomeUnknown, true, String(call));
    }

    // Nothing was asked for but to look.
    for (const call of [(client) => client.emails.get(ID), (client) => client.sandbox.emails.list()]) {
      assert.equal((await rejection(call(never.client()))).outcomeUnknown, false, String(call));
    }
  });
}

test('an email that was refused, and never lost, did not leave', async (t) => {
  skipWaits(t);

  for (const [what, refused] of Object.entries(REFUSALS)) {
    const api = await fakeApi(t, refusal(429, 'rate_limit_exceeded'), refused);

    assert.equal((await rejection(api.client().emails.send(EMAIL))).outcomeUnknown, false, what);
  }
});

test('no answer in time leaves the outcome unknown too, and one that came at last settles it', async (t) => {
  const silent = () => {};
  const busy = await fakeApi(t, silent, refusal(429, 'monthly_quota_exceeded'));
  const error = await rejection(busy.client({ timeout: 60 }).emails.send(EMAIL));

  assert.equal(error.code, 'monthly_quota_exceeded');
  assert.equal(error.outcomeUnknown, true);

  const api = await fakeApi(t, silent, ok);
  assert.deepEqual(await api.client({ timeout: 60 }).emails.send(EMAIL), ok.body);
});

test('a code of the API that reads like one of the library\'s is a refusal all the same', async (t) => {
  skipWaits(t);

  for (const code of ['timeout', 'connection_failed', 'invalid_response', 'unexpected_redirect']) {
    const api = await fakeApi(t, refusal(400, code), ok);
    const error = await rejection(api.client().emails.send(EMAIL));

    assert.equal(error.outcomeUnknown, false, code);
    assert.equal(api.requests.length, 1, code);
  }
});

test('whatever is wrong with a send, its error has the key it was given', async (t) => {
  const api = await fakeApi(t, ok);
  const { emails, inboxes } = api.client();
  const options = { idempotencyKey: 'order-1' };

  for (const call of [
    () => emails.send({ ...EMAIL, react: {} }, options),
    () => emails.send({ ...EMAIL, scheduled_at: new Date(NaN) }, options),
    () => emails.send(EMAIL, { ...options, retries: 3 }),
    () => emails.send(EMAIL, { ...options, timeout: -1 }),
    () => emails.batch(null, options),
    () => inboxes.messages.reply(ID, '..', { text: 'Hi' }, options),
  ]) {
    const error = await rejection(call());

    assert.equal(error.idempotencyKey, 'order-1', String(call));
    assert.equal(error.outcomeUnknown, false, String(call));
  }

  assert.equal(api.requests.length, 0);
});

test('past the rate, even what is not repeatable waits as long as the API says: nothing was done', async (t) => {
  const waits = skipWaits(t);
  const busy = (seconds) => refusal(429, 'rate_limit_exceeded', { headers: { 'Retry-After': seconds } });

  for (const call of [(client) => client.apiKeys.create({ name: 'Store' }), (client) => client.sandbox.emails.clear()]) {
    const api = await fakeApi(t, busy('1'), busy('30'), ok);

    await call(api.client());

    assert.equal(api.requests.length, 3);
    const [first, second, ...others] = waits.splice(0);
    assert.deepEqual(others, []);
    // Never before the time, and a little after it, so that clients do not all come back at once.
    assert.ok(first >= 1125 && first <= 1250, String(first));
    assert.ok(second >= 30_250 && second <= 30_500, String(second));
  }
});

test('a wait of more than 30 seconds is told instead of waited', async (t) => {
  const waits = skipWaits(t);

  for (const [status, header, seconds] of [
    [429, '31', 31],
    [429, '86400', 86_400],
    [503, '3600', 3600],
  ]) {
    const api = await fakeApi(t, refusal(status, 'rate_limit_exceeded', { headers: { 'Retry-After': header } }), ok);
    const error = await rejection(api.client().emails.send(EMAIL));

    assert.equal(error.retryAfter, seconds);
    assert.equal(api.requests.length, 1);
  }

  assert.deepEqual(waits, []);
});

test('a spent quota is told at once: no wait of seconds ends it', async (t) => {
  skipWaits(t);

  for (const code of ['daily_quota_exceeded', 'monthly_quota_exceeded', 'plan_limit_reached']) {
    const api = await fakeApi(t, refusal(429, code), ok);

    assert.equal((await rejection(api.client().emails.send(EMAIL))).code, code);
    assert.equal(api.requests.length, 1);
  }
});

test('Retry-After is read as seconds or as a date, and nothing else', async (t) => {
  const inTen = new Date(Date.now() + 10_000).toUTCString();

  for (const [header, expected] of [
    ['7', 7],
    ['0', 0],
    [inTen, 10],
    ['Wed, 21 Oct 2015 07:28:00 GMT', 0],
    ['-5', undefined],
    ['1.5', undefined],
    ['soon', undefined],
    ['1e9', undefined],
    ['99999999999999999999', undefined],
    ['', undefined],
  ]) {
    const api = await fakeApi(t, refusal(429, 'rate_limit_exceeded', { headers: { 'Retry-After': header } }));
    const { retryAfter } = await rejection(api.client({ maxRetries: 0 }).domains.list());

    expected === 10 ? assert.ok(retryAfter >= 8 && retryAfter <= 10, String(retryAfter)) : assert.equal(retryAfter, expected, header);
  }
});

test('the waits grow, never pass 8 seconds, and are not the same twice', async (t) => {
  const waits = skipWaits(t);
  const api = await fakeApi(t, refusal(500, 'internal_error'));

  await rejection(api.client({ maxRetries: 10 }).domains.list());
  await rejection(api.client({ maxRetries: 10 }).domains.list());

  assert.equal(waits.length, 20);

  for (const [index, wait] of waits.entries()) {
    const most = Math.min(8000, 500 * 2 ** (index % 10));
    assert.ok(wait >= most / 2 && wait <= most, `${index}: ${wait}`);
  }

  assert.equal(new Set(waits).size, 20);
});

test('a wait is a wait: the second try comes after it', async (t) => {
  const times = [];
  const api = await fakeApi(t, (response) => (times.push(Date.now()), hangUp(response)), (response) => {
    times.push(Date.now());
    response.end(JSON.stringify(ok.body));
  });

  await api.client().emails.send(EMAIL);

  assert.ok(times[1] - times[0] >= 240, String(times[1] - times[0]));
});

test('no answer in time is a failure, tried again like the others, and names the time', async (t) => {
  const silent = () => {};
  const api = await fakeApi(t, silent, silent, ok);

  await api.client({ timeout: 60 }).emails.send(EMAIL);
  assert.equal(api.requests.length, 3);
  assert.equal(new Set(keys(api)).size, 1);

  const never = await fakeApi(t, silent);
  const error = await rejection(never.client({ timeout: 5000 }).emails.send(EMAIL, { timeout: 50, maxRetries: 0 }));

  assert.equal(error.code, 'timeout');
  assert.equal(error.message, 'The API did not send a complete response within 50 milliseconds.');
  assert.equal(error.idempotencyKey, keys(never)[0]);

  await rejection(never.client({ timeout: 50 }).apiKeys.create({ name: 'Store' }));
  assert.equal(never.requests.length, 2);
});

test('an answer that begins and never ends is cut by the timeout too', async (t) => {
  const api = await fakeApi(t, (response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.write('{"id":');
  });

  assert.equal((await rejection(api.client({ timeout: 60, maxRetries: 0 }).emails.get(ID))).code, 'timeout');
});

test('the timeout holds for a fetch that does not listen to its signal, and its connection is told to end', async () => {
  const { SendOink } = await import('sendoink');
  let signal;
  const deaf = (_, init) => {
    signal = init.signal;
    return new Promise(() => {});
  };

  assert.equal((await rejection(new SendOink('key', { fetch: deaf, timeout: 30, maxRetries: 0 }).domains.list())).code, 'timeout');
  assert.equal(signal.aborted, true);
});

test('a signal ends the call with its own reason, before, during and between tries', async (t) => {
  const reason = new Error('The visitor left.');
  const before = await fakeApi(t, ok);
  assert.equal(await rejection(before.client().emails.send(EMAIL, { signal: AbortSignal.abort(reason) })), reason);
  assert.equal(before.requests.length, 0);

  const controller = new AbortController();
  const during = await fakeApi(t, () => controller.abort(reason));
  assert.equal(await rejection(during.client().emails.send(EMAIL, { signal: controller.signal })), reason);
  assert.equal(during.requests.length, 1);

  const between = new AbortController();
  const api = await fakeApi(t, (response) => {
    hangUp(response);
    setTimeout(() => between.abort(reason), 100);
  });
  const started = Date.now();
  assert.equal(await rejection(api.client().emails.send(EMAIL, { signal: between.signal })), reason);
  assert.ok(Date.now() - started < 240);
  assert.equal(api.requests.length, 1);
});

test('a call that ended leaves no timer and no listener behind', async (t) => {
  const api = await fakeApi(t, hangUp, ok);
  const { signal } = new AbortController();
  let listeners = 0;
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = (...args) => (listeners++, add(...args));
  signal.removeEventListener = (...args) => (listeners--, remove(...args));
  const timers = () => process.getActiveResourcesInfo().filter((name) => name === 'Timeout').length;
  const idle = timers();

  await api.client({ timeout: 29_000 }).emails.send(EMAIL, { signal });

  assert.equal(listeners, 0);
  assert.ok(timers() <= idle + 1, `${timers()} timers`);
});
