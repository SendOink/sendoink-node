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
      (client) => client.inboxes.messages.raw(ID, ID),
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
    assert.match(error.message, /idempotencyKey is 1 to 256 visible ASCII/);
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

test('an answer that is not one of the API\'s is not tried again: it may have been done', async (t) => {
  skipWaits(t);
  const api = await fakeApi(t, { status: 200, body: '<h1>Welcome to the hotel Wi-Fi</h1>' });

  assert.equal((await rejection(api.client().emails.send(EMAIL))).code, 'invalid_response');
  assert.equal(api.requests.length, 1);
});

test('past the rate, even what is not repeatable waits as long as the API says: nothing was done', async (t) => {
  const waits = skipWaits(t);
  const busy = (seconds) => refusal(429, 'rate_limit_exceeded', { headers: { 'Retry-After': seconds } });
  const api = await fakeApi(t, busy('1'), busy('30'), ok);

  await api.client().apiKeys.create({ name: 'Store' });

  assert.equal(api.requests.length, 3);
  assert.equal(waits.length, 2);
  // Never before the time, and a little after it, so that clients do not all come back at once.
  assert.ok(waits[0] >= 1125 && waits[0] <= 1250, String(waits));
  assert.ok(waits[1] >= 30_250 && waits[1] <= 30_500, String(waits));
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
  assert.match(error.message, /50 milliseconds/);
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
