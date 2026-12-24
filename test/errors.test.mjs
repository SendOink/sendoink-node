import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { SendOink, SendOinkError } from 'sendoink';
import { EMAIL, fakeApi, ID, KEY, refusal, rejection } from './fake-api.mjs';

test('a refusal has the API\'s code, status, message and fields', async (t) => {
  const fields = { to: ['Write an address.', 'And a real one.'], 'attachments.0.content': ['This is not base64.'] };
  const api = await fakeApi(t, refusal(422, 'validation_error', { message: 'Check the fields.', fields }));
  const error = await rejection(api.client().emails.send(EMAIL));

  assert.ok(error instanceof SendOinkError);
  assert.ok(error instanceof Error);
  assert.equal(error.name, 'SendOinkError');
  assert.equal(error.code, 'validation_error');
  assert.equal(error.status, 422);
  assert.equal(error.message, 'Check the fields.');
  assert.deepEqual(error.fields, fields);
  assert.equal(error.retryAfter, undefined);
  assert.match(error.stack, /errors\.test\.mjs/);
});

test('a code the library does not know comes through as it is', async (t) => {
  const api = await fakeApi(t, refusal(403, 'a_code_of_next_year'));

  assert.equal((await rejection(api.client().emails.send(EMAIL))).code, 'a_code_of_next_year');
});

test('an error that is not written as the API writes them keeps its status and gets no code of its own', async (t) => {
  for (const body of [
    '<h1>403 Forbidden</h1>',
    '',
    'null',
    '[]',
    '42',
    '{"error":null}',
    '{"error":"forbidden"}',
    '{"error":[]}',
    '{"error":{"code":42,"message":["x"]}}',
    '{"error":{"code":"","message":""}}',
    `{"error":{"code":"${'x'.repeat(65)}"}}`,
    '{"error":{"code":"Not A Code\\u0000"}}',
    '{"error":{"code":',
    Buffer.from([0xff, 0xfe, 0x00]),
  ]) {
    const api = await fakeApi(t, { status: 403, body });
    const error = await rejection(api.client().emails.send(EMAIL));

    assert.ok(error instanceof SendOinkError, String(body));
    assert.equal(error.code, 'http_error', String(body));
    assert.equal(error.status, 403);
    assert.equal(error.message, 'The API returned status 403 without an error message.');
    assert.equal(error.fields, undefined);
  }
});

test('fields that are no lists of texts do no harm', async (t) => {
  const fields = JSON.parse('{"__proto__":["polluted"],"constructor":["x"],"to":[1,null,{"a":1}],"cc":"text","bcc":null}');
  const api = await fakeApi(t, refusal(422, 'validation_error', { fields }));
  const error = await rejection(api.client().emails.send(EMAIL));

  assert.deepEqual(Object.keys(error.fields).sort(), ['__proto__', 'constructor', 'to']);
  assert.deepEqual(error.fields.to, ['1', 'null', '[object Object]']);
  assert.equal(Object.getPrototypeOf(error.fields), Object.prototype);
  assert.equal({}.polluted, undefined);

  for (const wrong of ['text', ['a'], 42]) {
    const other = await fakeApi(t, refusal(422, 'validation_error', { fields: wrong }));
    assert.equal((await rejection(other.client().emails.send(EMAIL))).fields, undefined);
  }
});

/** The mail of one inbox, listed as the other lists are. */
const ofOneInbox = (messages) => ({ list: () => messages.list(ID), listAll: () => messages.listAll(ID) });

test('an answer that is not one of the API\'s is an error, never an email that seems sent', async (t) => {
  for (const body of ['<h1>Welcome</h1>', '', 'null', '"ok"', '[]', '{}', '{"id":42}', '{"id":null}', '{"id":', '{"data":[]}']) {
    const api = await fakeApi(t, { status: 200, body });
    const error = await rejection(api.client({ maxRetries: 0 }).emails.send(EMAIL));

    assert.equal(error.code, 'invalid_response', body);
    assert.equal(error.message, 'The response (status 200) does not come from the SendOink API. Check baseUrl, and any proxy in between.');
    assert.equal(error.status, 200);
    assert.equal(error.outcomeUnknown, true);
    assert.match(error.idempotencyKey, /^sendoink-node-/);
  }

  for (const body of ['{"id":"x"}', '{"data":{}}', '{"data":null}', '[]']) {
    const api = await fakeApi(t, { status: 200, body });

    assert.equal((await rejection(api.client({ maxRetries: 0 }).domains.list())).code, 'invalid_response', body);
    assert.equal((await rejection(api.client({ maxRetries: 0 }).emails.batch([EMAIL]))).code, 'invalid_response', body);
  }

  for (const list of [(client) => client.apiKeys, (client) => client.suppressions, (client) => client.templates, (client) => ofOneInbox(client.inboxes.messages), (client) => client.sandbox.emails]) {
    for (const body of ['{"data":[]}', '{"data":[],"has_more":null}', '{"data":[],"has_more":1}', '{"data":[],"has_more":"false"}', '{"has_more":false}']) {
      const api = await fakeApi(t, { status: 200, body });

      assert.equal((await rejection(list(api.client({ maxRetries: 0 })).list())).code, 'invalid_response', body);
      assert.equal((await rejection(list(api.client({ maxRetries: 0 })).listAll().next())).code, 'invalid_response', body);
    }
  }

  const noObject = await fakeApi(t, { status: 200, body: '[]' });

  for (const call of [(client) => client.webhooks.replay(ID), (client) => client.sandbox.emails.clear()]) {
    const { code, outcomeUnknown } = await rejection(call(noObject.client()));

    assert.deepEqual([code, outcomeUnknown], ['invalid_response', true], String(call));
  }
});

test('a redirect is never followed, so the key goes nowhere else', async (t) => {
  const stolen = [];
  const elsewhere = createServer((request, response) => {
    stolen.push(request.headers.authorization);
    response.end(JSON.stringify({ id: ID, data: [] }));
  });
  await new Promise((resolve) => elsewhere.listen(0, '127.0.0.1', resolve));
  t.after(() => elsewhere.close());

  for (const status of [301, 302, 303, 307, 308]) {
    const api = await fakeApi(t, { status, headers: { Location: `http://127.0.0.1:${elsewhere.address().port}/emails` } });

    for (const call of [(client) => client.emails.send(EMAIL), (client) => client.domains.list(), (client) => client.inboxes.messages.raw(ID, ID)]) {
      const error = await rejection(call(api.client()));

      assert.equal(error.code, 'unexpected_redirect');
      assert.equal(error.message, 'The API responded with a redirect. The library does not follow it, because your key would go to another address. Check baseUrl.');
      assert.equal(error.status, status);
      // After a POST, 303 is how much of the web says that it was done.
      assert.equal(error.outcomeUnknown, error.idempotencyKey !== undefined);
    }

    assert.equal(api.requests.length, 3);
  }

  assert.deepEqual(stolen, []);
});

test('a redirect some runtimes hide is told as one', async () => {
  const fetch = async () => ({ type: 'opaqueredirect', status: 0, ok: false, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) });
  const error = await rejection(new SendOink(KEY, { fetch }).domains.list());

  assert.equal(error.code, 'unexpected_redirect');
  assert.equal(error.status, undefined);
});

test('a network failure says why, in one line and with nothing else in it', async () => {
  const failing = (error) => new SendOink(KEY, { maxRetries: 0, fetch: async () => { throw error; } }).domains.list();

  // A port nobody listens on: the runtime's own error.
  const refused = await rejection(new SendOink(KEY, { baseUrl: 'http://127.0.0.1:9', maxRetries: 0 }).domains.list());
  assert.equal(refused.code, 'connection_failed');
  assert.equal(refused.status, undefined);
  assert.equal(refused.cause, undefined);

  for (const [thrown, reason] of [
    [Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }), 'ENOTFOUND'],
    [Object.assign(new Error('x'), { code: 'ECONNRESET' }), 'ECONNRESET'],
    [new TypeError('Failed to fetch.'), 'Failed to fetch'],
    [undefined, 'no reason given'],
    ['text', 'no reason given'],
    [{ message: 42 }, 'no reason given'],
  ]) {
    assert.equal((await rejection(failing(thrown))).message, `Could not reach the API, or the connection was cut: ${reason}.`);
  }

  assert.ok((await rejection(failing(new Error('x'.repeat(5000))))).message.length < 300);
});

test('a key cut in half by the length of a message is not left there', async () => {
  const fetch = async () => {
    throw new Error('x'.repeat(180) + KEY);
  };

  assert.ok(!(await rejection(new SendOink(KEY, { fetch, maxRetries: 0 }).domains.list())).message.includes(KEY.slice(0, 15)));
});

test('what a framework throws through fetch to draw the page later is left to it', async () => {
  // As Next.js does with a page it was drawing once and for all. Taken for a failure, it would be tried again, and the build would fail.
  const later = Object.assign(new Error('Dynamic server usage: no-store fetch'), { digest: 'DYNAMIC_SERVER_USAGE' });
  let tries = 0;
  const sendoink = new SendOink(KEY, {
    fetch: async () => {
      tries++;
      throw later;
    },
  });

  assert.equal(await rejection(sendoink.domains.list()), later);
  assert.equal(tries, 1);

  // A digest is a text. Anything else under that name is a failure like the others.
  later.digest = 7;
  assert.equal((await rejection(sendoink.domains.list({ maxRetries: 0 }))).code, 'connection_failed');
});
