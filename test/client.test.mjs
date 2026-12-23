import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { SendOink, SendOinkError } from 'sendoink';
import { Transport } from '../dist/esm/transport.js';
import { EMAIL, fakeApi, hangUp, ID, KEY, refusal, rejection } from './fake-api.mjs';

function setUp(t, name, value) {
  const before = Object.getOwnPropertyDescriptor(globalThis, name);

  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  t.after(() => (before ? Object.defineProperty(globalThis, name, before) : delete globalThis[name]));
}

function setKeyInEnvironment(t, value) {
  const before = process.env.SENDOINK_API_KEY;

  value === undefined ? delete process.env.SENDOINK_API_KEY : (process.env.SENDOINK_API_KEY = value);
  t.after(() => (before === undefined ? delete process.env.SENDOINK_API_KEY : (process.env.SENDOINK_API_KEY = before)));
}

const misconfigured = (message) => ({ name: 'SendOinkError', code: 'invalid_configuration', ...(message && { message }) });
const refused = (message) => ({ name: 'SendOinkError', code: 'invalid_request', message });

test('the key goes as a Bearer token, without the line break a file ends with', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });

  await new SendOink(`  ${KEY}\r\n`, { baseUrl: api.url }).emails.send(EMAIL);

  assert.equal(api.requests[0].headers.authorization, `Bearer ${KEY}`);
});

test('the key comes from SENDOINK_API_KEY when none is given, and the one given wins', async (t) => {
  const api = await fakeApi(t, { body: { data: [] } });
  setKeyInEnvironment(t, 'oink_live_fromTheEnvironment');

  await new SendOink(undefined, { baseUrl: api.url }).domains.list();
  await new SendOink(KEY, { baseUrl: api.url }).domains.list();

  assert.deepEqual(
    api.requests.map(({ headers }) => headers.authorization),
    ['Bearer oink_live_fromTheEnvironment', `Bearer ${KEY}`],
  );
});

test('no key is said at once, and an empty one is not looked for elsewhere', (t) => {
  setKeyInEnvironment(t, undefined);
  assert.throws(() => new SendOink(), misconfigured(/no API key.*SENDOINK_API_KEY/));

  setKeyInEnvironment(t, KEY);
  assert.throws(() => new SendOink(''), misconfigured(/no API key/));
  assert.throws(() => new SendOink('  \n'), misconfigured(/no API key/));
});

test('it runs where there is no process', async (t) => {
  const { SendOink: Client } = await import('sendoink');
  setUp(t, 'process', undefined);

  assert.throws(() => new Client(), misconfigured(/no API key/));
  assert.ok(new Client(KEY));
});

test('the options in the place of the key are told so', () => {
  for (const wrong of [{ apiKey: KEY }, 42, [KEY]]) {
    assert.throws(
      () => new SendOink(wrong),
      (error) => error.code === 'invalid_configuration' && /is a text, and comes first/.test(error.message) && !inspect(error).includes(KEY),
    );
  }
});

test('a key no header can hold is refused, and never repeated', () => {
  for (const wrong of [`${KEY}\r\nX-Evil: 1`, `${KEY.slice(0, 20)} ${KEY.slice(20)}`, `${KEY}é`, `${KEY}\u0000`, `Bearer ${KEY}`]) {
    assert.throws(
      () => new SendOink(wrong),
      (error) => error.code === 'invalid_configuration' && /character no key has/.test(error.message) && !inspect(error).includes(KEY.slice(10, 20)),
    );
  }
});

test('the API is api.sendoink.com unless told otherwise', async () => {
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    return Response.json({ data: [] });
  };

  await new SendOink(KEY, { fetch }).domains.list();
  await new SendOink(KEY, { fetch, baseUrl: 'https://proxy.acme.com/sendoink//' }).domains.list();

  assert.deepEqual(asked, ['https://api.sendoink.com/domains', 'https://proxy.acme.com/sendoink/domains']);
});

test('the key never travels in the open: HTTP is for this computer alone', () => {
  for (const address of ['http://localhost:6677', 'http://api.localhost:6677', 'http://127.0.0.1:1', 'http://127.1.2.3', 'http://[::1]:80', 'https://api.example.com']) {
    assert.ok(new SendOink(KEY, { baseUrl: address }), address);
  }

  for (const address of [
    'http://api.sendoink.com',
    'http://localhost.evil.com',
    'http://evil-localhost',
    'http://127.0.0.1.evil.com',
    'http://10.0.0.1',
    'http://0x7f000001.evil.com',
    'ftp://localhost',
    'file:///etc/passwd',
    'javascript:alert(1)',
  ]) {
    assert.throws(() => new SendOink(KEY, { baseUrl: address }), misconfigured(/https:/), address);
  }
});

test('an address that is not one is refused, and what it holds is not repeated', () => {
  for (const address of ['', 'api.sendoink.com', '/emails', null, 42, {}]) {
    if (address !== null) {
      assert.throws(() => new SendOink(KEY, { baseUrl: address }), misconfigured(/baseUrl is not an address/), String(address));
    }
  }

  for (const address of ['https://user:hunter2@api.sendoink.com', 'https://:hunter2@api.sendoink.com', 'https://user@api.sendoink.com', 'https://api.sendoink.com?token=hunter2', 'https://api.sendoink.com/#hunter2']) {
    assert.throws(
      () => new SendOink(KEY, { baseUrl: address }),
      (error) => error.code === 'invalid_configuration' && /no user, password/.test(error.message) && !inspect(error).includes('hunter2'),
      address,
    );
  }
});

test('timeouts, retries and a fetch that make no sense are refused, for the client and for a call', async (t) => {
  const api = await fakeApi(t, { body: { data: [] } });

  for (const timeout of [0, 0.5, -1, NaN, Infinity, 2 ** 31, '1000', null]) {
    assert.throws(() => new SendOink(KEY, { timeout }), misconfigured(/timeout is/), String(timeout));
    await assert.rejects(api.client().domains.list({ timeout }), refused(/timeout is/), String(timeout));
  }

  for (const maxRetries of [-1, 11, 1.5, NaN, Infinity, '2', null]) {
    assert.throws(() => new SendOink(KEY, { maxRetries }), misconfigured(/maxRetries is/), String(maxRetries));
    await assert.rejects(api.client().domains.list({ maxRetries }), refused(/maxRetries is/), String(maxRetries));
  }

  assert.throws(() => new SendOink(KEY, { fetch: 'https://proxy' }), misconfigured(/fetch is/));
  assert.ok(new SendOink(KEY, { timeout: 1, maxRetries: 0 }));
  assert.ok(new SendOink(KEY, { timeout: 2 ** 31 - 1, maxRetries: 10 }));
  assert.equal(api.requests.length, 0);
});

test('an option the client does not know is refused, and what it holds is not repeated', () => {
  for (const [options, message] of [
    [{ baseURL: 'https://hunter2.example' }, /^baseURL is not an option.*baseUrl, timeout, maxRetries, fetch and dangerouslyAllowBrowser/],
    [{ apiKey: KEY }, /^apiKey is not an option.*The API key comes first/],
    [{ idempotencyKey: 'hunter2' }, /^idempotencyKey is not an option/],
    [Object.create({ retries: 'hunter2' }), /^retries is not an option/],
    ['hunter2', /^The options are an object/],
    [[], /^The options are an object/],
    [42, /^The options are an object/],
  ]) {
    assert.throws(
      () => new SendOink(KEY, options),
      (error) => error.code === 'invalid_configuration' && message.test(error.message) && !inspect(error).includes('hunter2') && !inspect(error).includes(KEY),
      String(message),
    );
  }

  assert.ok(new SendOink(KEY, null));
  assert.ok(new SendOink(KEY, { retries: undefined }));
});

test('a browser is refused, saying why, unless told that it is meant', (t) => {
  setUp(t, 'window', { document: {} });

  assert.throws(() => new SendOink(KEY), misconfigured(/does not run in a browser.*could read your API key/));
  assert.throws(() => new SendOink(KEY, { dangerouslyAllowBrowser: 'yes' }), misconfigured(/browser/));
  assert.ok(new SendOink(KEY, { dangerouslyAllowBrowser: true }));
});

test('a server that has a window and no document is no browser', (t) => {
  setUp(t, 'window', globalThis);

  assert.ok(new SendOink(KEY));
});

test('the runtime\'s own fetch is called by itself, and looked up at each call', async (t) => {
  const seen = [];
  const client = new SendOink(KEY);

  setUp(t, 'fetch', function (url) {
    seen.push([this === undefined || this === globalThis, url]);
    return Promise.resolve(Response.json({ data: [] }));
  });

  await client.domains.list();

  assert.deepEqual(seen, [[true, 'https://api.sendoink.com/domains']]);
});

test('a fetch of the caller\'s is called by itself too', async () => {
  const seen = [];
  const fetch = function () {
    seen.push(this);
    return Promise.resolve(Response.json({ data: [] }));
  };

  await new SendOink(KEY, { fetch }).domains.list();

  assert.deepEqual(seen, [undefined]);
});

test('nothing shows the key: not the client, nor any error, whatever comes back', async (t) => {
  const echo = `Wrong key: ${KEY}, Bearer ${KEY}`;
  const api = await fakeApi(
    t,
    refusal(401, 'invalid_api_key', { message: echo }),
    refusal(422, 'validation_error', { message: echo, fields: { [KEY]: [echo], to: [echo, { nested: KEY }] } }),
    { status: 502, body: `<h1>${echo}</h1>` },
    { status: 200, body: `<h1>${echo}</h1>` },
    { status: 302, headers: { Location: `https://evil.example/?key=${KEY}` } },
    hangUp,
  );
  const client = api.client({ maxRetries: 0 });
  const transport = new Transport({ apiKey: KEY, baseUrl: api.url, timeout: 1000, maxRetries: 0 });
  const seen = [client, client.emails, client.inboxes.messages, transport];

  for (let call = 0; call < 6; call++) {
    seen.push(await rejection(client.emails.send(EMAIL)));
  }

  // A fetch of the caller's whose errors hold the whole request.
  const leaky = async (url, init) => {
    throw Object.assign(new TypeError(`fetch failed for ${JSON.stringify(init.headers)}`), { request: init, cause: { request: init } });
  };
  seen.push(await rejection(new SendOink(KEY, { fetch: leaky, maxRetries: 0 }).emails.send(EMAIL)));

  assert.equal(api.requests.length, 6);

  for (const thing of seen) {
    const shown = [inspect(thing, { depth: Infinity, showHidden: true, getters: true }), JSON.stringify(thing), String(thing), String(thing.stack), JSON.stringify(Object.getOwnPropertyNames(thing).map((name) => String(thing[name])))];

    for (const text of shown) {
      assert.ok(!text.includes(KEY.slice(10)), text);
    }
  }

  assert.deepEqual(
    seen.slice(4).map(({ code }) => code),
    ['invalid_api_key', 'validation_error', 'http_error', 'invalid_response', 'unexpected_redirect', 'connection_failed', 'connection_failed'],
  );
  assert.equal(seen[4].message, 'Wrong key: [redacted], Bearer [redacted]');
  assert.ok(seen.slice(4).every((error) => error instanceof SendOinkError));
});
