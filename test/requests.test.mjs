import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base64 } from '../dist/esm/encoding.js';
import { VERSION } from '../dist/esm/version.js';
import { EMAIL, fakeApi, ID, KEY, refusal, rejection } from './fake-api.mjs';

const OTHER = '019b4f0a-7c1e-7d3a-9f52-ffffffffffff';
const template = { name: 'Receipt', html: '<p>{{NAME}}</p>', variables: [{ key: 'NAME', type: 'string', fallback_value: 'you' }] };
const webhook = { endpoint: 'https://acme.com/hooks', events: ['email.delivered', 'email.bounced'] };

// Every method there is: what it is called with, and the request that makes.
const CALLS = {
  'emails.send': [[EMAIL], 'POST /emails', EMAIL],
  'emails.batch': [[[EMAIL, EMAIL]], 'POST /emails/batch', [EMAIL, EMAIL]],
  'emails.get': [[ID], `GET /emails/${ID}`],
  'emails.reschedule': [[ID, { scheduled_at: 'in 2 hours' }], `PATCH /emails/${ID}`, { scheduled_at: 'in 2 hours' }],
  'emails.cancel': [[ID], `POST /emails/${ID}/cancel`],
  'domains.list': [[], 'GET /domains'],
  'domains.create': [[{ name: 'acme.com', return_path: 'mail' }], 'POST /domains', { name: 'acme.com', return_path: 'mail' }],
  'domains.get': [[ID], `GET /domains/${ID}`],
  'domains.update': [[ID, { click_tracking: true }], `PATCH /domains/${ID}`, { click_tracking: true }],
  'domains.verify': [[ID], `POST /domains/${ID}/verify`],
  'domains.connectLink': [[ID], `GET /domains/${ID}/connect-link`],
  'domains.delete': [[ID], `DELETE /domains/${ID}`],
  'apiKeys.list': [[{ limit: 10, after: ID }], `GET /api-keys?limit=10&after=${ID}`],
  'apiKeys.create': [[{ name: 'Store', domain_id: ID }], 'POST /api-keys', { name: 'Store', domain_id: ID }],
  'apiKeys.revoke': [[ID], `DELETE /api-keys/${ID}`],
  'webhooks.list': [[], 'GET /webhooks'],
  'webhooks.create': [[webhook], 'POST /webhooks', webhook],
  'webhooks.get': [[ID], `GET /webhooks/${ID}`],
  'webhooks.update': [[ID, { status: 'disabled' }], `PATCH /webhooks/${ID}`, { status: 'disabled' }],
  'webhooks.replay': [[ID, { since: '2026-12-20T10:00:00Z' }], `POST /webhooks/${ID}/replay`, { since: '2026-12-20T10:00:00Z' }],
  'webhooks.rotateSecret': [[ID], `POST /webhooks/${ID}/rotate-secret`],
  'webhooks.delete': [[ID], `DELETE /webhooks/${ID}`],
  'suppressions.list': [[{ origin: 'bounce', before: ID }], `GET /suppressions?origin=bounce&before=${ID}`],
  'suppressions.create': [[{ email: 'leo@example.com' }], 'POST /suppressions', { email: 'leo@example.com' }],
  'suppressions.get': [['leo+news@example.com'], 'GET /suppressions/leo%2Bnews%40example.com'],
  'suppressions.delete': [[ID], `DELETE /suppressions/${ID}`],
  'templates.list': [[{ limit: 1 }], 'GET /templates?limit=1'],
  'templates.create': [[template], 'POST /templates', template],
  'templates.get': [['receipt'], 'GET /templates/receipt'],
  'templates.update': [[ID, { alias: null }], `PATCH /templates/${ID}`, { alias: null }],
  'templates.publish': [['receipt'], 'POST /templates/receipt/publish'],
  'templates.duplicate': [[ID], `POST /templates/${ID}/duplicate`],
  'templates.delete': [[ID], `DELETE /templates/${ID}`],
  'inboxes.list': [[], 'GET /inboxes'],
  'inboxes.create': [[{ username: 'support' }], 'POST /inboxes', { username: 'support' }],
  'inboxes.get': [[ID], `GET /inboxes/${ID}`],
  'inboxes.delete': [[ID], `DELETE /inboxes/${ID}`],
  'inboxes.messages.list': [[ID, { limit: 5 }], `GET /inboxes/${ID}/messages?limit=5`],
  'inboxes.messages.get': [[ID, OTHER], `GET /inboxes/${ID}/messages/${OTHER}`],
  'inboxes.messages.reply': [[ID, OTHER, { text: 'Hello' }], `POST /inboxes/${ID}/messages/${OTHER}/reply`, { text: 'Hello' }],
  'inboxes.messages.raw': [[ID, OTHER], `GET /inboxes/${ID}/messages/${OTHER}/raw`],
  'inboxes.messages.attachment': [[ID, OTHER, 0], `GET /inboxes/${ID}/messages/${OTHER}/attachments/0`],
  'inboxes.messages.delete': [[ID, OTHER], `DELETE /inboxes/${ID}/messages/${OTHER}`],
};

const SENDS = ['emails.send', 'emails.batch', 'inboxes.messages.reply'];
const BYTES = ['inboxes.messages.raw', 'inboxes.messages.attachment'];

const method = (client, name) => {
  const names = name.split('.');
  const last = names.pop();
  const owner = names.reduce((object, part) => object[part], client);

  return owner[last].bind(owner);
};

test('every method makes the request the API has, and gives back its answer', async (t) => {
  for (const [name, [args, line, body]] of Object.entries(CALLS)) {
    const answer = { id: ID, data: [], has_more: false, made_up: { by: ['the API'] } };
    const api = await fakeApi(t, { body: answer });
    const given = structuredClone(args);
    const result = await method(api.client(), name)(...args);
    const [request, ...others] = api.requests;

    assert.deepEqual(others, [], name);
    assert.equal(`${request.method} ${request.url}`, line, name);
    assert.equal(request.headers.authorization, `Bearer ${KEY}`, name);
    assert.equal(request.headers['user-agent'], `sendoink-node/${VERSION}`, name);
    assert.equal(request.headers['content-type'], body && 'application/json', name);
    assert.equal(request.body, body ? JSON.stringify(body) : '', name);
    assert.equal('idempotency-key' in request.headers, SENDS.includes(name), name);
    assert.deepEqual(args, given, `${name} changed what it was given`);

    if (BYTES.includes(name)) {
      assert.ok(result instanceof Uint8Array, name);
      assert.deepEqual(JSON.parse(new TextDecoder().decode(result)), answer, name);
    } else {
      assert.deepEqual(result, answer, name);
    }
  }
});

test('a connect link has no id, and is an answer all the same', async (t) => {
  const answer = { supported: false, dns_provider: null, links: [] };
  const api = await fakeApi(t, { body: answer });

  assert.deepEqual(await api.client().domains.connectLink(ID), answer);
});

test('a message and an attachment come byte for byte, text or not', async (t) => {
  const bytes = Buffer.from([0x00, 0xff, 0xfe, 0x0d, 0x0a, 0x80, 0x7b]);
  const api = await fakeApi(t, { body: bytes, headers: { 'Content-Type': 'message/rfc822' } });
  const { messages } = api.client().inboxes;

  assert.deepEqual([...(await messages.raw(ID, OTHER))], [...bytes]);
  assert.deepEqual([...(await messages.attachment(ID, OTHER, 3))], [...bytes]);
});

test('no method is left out of the table above', async (t) => {
  const { client } = await fakeApi(t);
  const found = [];
  const walk = (object, prefix) => {
    for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(object))) {
      if (name !== 'constructor') found.push(prefix + name);
    }
    for (const [name, value] of Object.entries(object)) walk(value, `${prefix}${name}.`);
  };
  walk(client(), '');

  const pages = ['apiKeys.listAll', 'suppressions.listAll', 'templates.listAll', 'inboxes.messages.listAll'];

  assert.deepEqual(found.sort(), [...Object.keys(CALLS), ...pages].sort());
});

test('what an argument may leave out, the request leaves out', async (t) => {
  const api = await fakeApi(t, { body: { id: ID, data: [], has_more: false } });
  const client = api.client();

  await client.apiKeys.list();
  await client.suppressions.list({ limit: undefined, origin: undefined });
  await client.inboxes.create();
  await client.webhooks.replay(ID);

  assert.deepEqual(
    api.requests.map(({ url, body }) => [url, body]),
    [
      ['/api-keys', ''],
      ['/suppressions', ''],
      ['/inboxes', '{}'],
      [`/webhooks/${ID}/replay`, '{}'],
    ],
  );
});

test('an id is only ever an id, whatever is in it', async (t) => {
  const hostile = {
    '../domains': '..%2Fdomains',
    'a/b': 'a%2Fb',
    'a\\b': 'a%5Cb',
    'x?limit=1': 'x%3Flimit%3D1',
    'x#y': 'x%23y',
    '%2e%2e': '%252e%252e',
    '...': '...',
    'x\r\nHost: evil.example': 'x%0D%0AHost%3A%20evil.example',
    '\u0000': '%00',
    'pig@🐷.example': 'pig%40%F0%9F%90%B7.example',
    '//evil.example': '%2F%2Fevil.example',
  };

  for (const [id, encoded] of Object.entries(hostile)) {
    const api = await fakeApi(t, { body: { id: ID } });

    await api.client().inboxes.messages.delete(ID, id);
    await api.client().suppressions.get(id);

    assert.deepEqual(
      api.requests.map(({ url }) => url),
      [`/inboxes/${ID}/messages/${encoded}`, `/suppressions/${encoded}`],
    );
  }
});

test('an id that would lead to another address is refused before anything is sent', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });
  const client = api.client();

  for (const id of ['', '.', '..', undefined, null, {}, [], [ID], NaN, -1, 1.5, true, '\ud800']) {
    for (const call of [
      () => client.emails.get(id),
      () => client.emails.cancel(id),
      () => client.domains.delete(id),
      () => client.inboxes.messages.delete(ID, id),
      () => client.inboxes.messages.delete(id, ID),
      () => client.inboxes.messages.attachment(ID, OTHER, id),
      () => client.inboxes.messages.list(id),
    ]) {
      // The call itself never throws: what goes wrong is always in the promise.
      const promise = call();
      const error = await rejection(promise);

      assert.equal(error.code, 'invalid_request', `${String(id)}: ${error}`);
      assert.equal(error.status, undefined);
    }
  }

  assert.equal(api.requests.length, 0);
});

test('bytes of an attachment become base64, whatever they come in', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });
  const bytes = Uint8Array.from({ length: 70_000 }, (_, index) => (index * 7) % 256);
  const base64 = Buffer.from(bytes).toString('base64');
  const padded = new Uint8Array(bytes.length + 20);
  padded.set(bytes, 10);

  const attachments = [
    { filename: 'a', content: bytes },
    { filename: 'b', content: Buffer.from(bytes) },
    { filename: 'c', content: bytes.buffer },
    { filename: 'd', content: padded.subarray(10, 10 + bytes.length) },
    { filename: 'e', content: new DataView(padded.buffer, 10, bytes.length) },
    { filename: 'f', content: base64 },
    { filename: 'g', content: new Uint8Array() },
    { filename: 'h', path: 'https://acme.com/h.pdf' },
  ];

  await api.client().emails.send({ ...EMAIL, attachments });
  await api.client().inboxes.messages.reply(ID, OTHER, { text: 'Here', attachments });

  for (const request of api.requests) {
    const sent = JSON.parse(request.body).attachments;

    assert.deepEqual(sent.map(({ filename }) => filename).join(''), 'abcdefgh');
    assert.ok(sent.slice(0, 6).every(({ content }) => content === base64));
    assert.equal(sent[6].content, '');
    assert.deepEqual(sent[7], { filename: 'h', path: 'https://acme.com/h.pdf' });
  }

  assert.ok(attachments[1].content instanceof Buffer, 'what was given stays as it was');
});

test('a Buffer of an attachment is never written as a list of numbers on the way', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });
  const content = Buffer.from('%PDF');
  content.toJSON = () => assert.fail('a file of 25 MB would become a list of 25 million numbers');

  await api.client().emails.send({ ...EMAIL, attachments: [{ filename: 'a.pdf', content }] });

  assert.equal(JSON.parse(api.requests[0].body).attachments[0].content, 'JVBERg==');
});

test('dates are sent as the API reads them', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });
  const when = new Date('2026-12-24T12:00:00.500Z');

  await api.client().emails.send({ ...EMAIL, scheduled_at: when });
  await api.client().emails.reschedule(ID, { scheduled_at: when });

  assert.deepEqual(
    api.requests.map(({ body }) => JSON.parse(body).scheduled_at),
    ['2026-12-24T12:00:00.500Z', '2026-12-24T12:00:00.500Z'],
  );
});

test('bytes become the same base64 with a Buffer and without one', (t) => {
  const { Buffer } = globalThis;
  t.after(() => {
    globalThis.Buffer = Buffer;
  });
  const bytes = Uint8Array.from({ length: 40_000 }, (_, index) => (index * 31 + (index >> 8)) % 256);

  for (const length of [0, 1, 2, 3, 4, 8191, 8192, 8193, 16_384, 40_000]) {
    for (const start of [0, 1, 7]) {
      const part = bytes.subarray(start, length);
      const expected = Buffer.from(part).toString('base64');
      let asked = 0;

      globalThis.Buffer = { from: (...args) => (asked++, Buffer.from(...args)) };
      assert.equal(base64(part), expected, `with, ${start} to ${length}`);
      assert.equal(asked, 1, 'a loop over a file of 20 MB holds the process for half a second');

      globalThis.Buffer = undefined;
      assert.equal(base64(part), expected, `without, ${start} to ${length}`);
    }
  }
});

test('what JSON would change in silence is refused before anything is sent', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });
  const { emails } = api.client();
  const circular = { ...EMAIL };
  circular.headers = circular;

  // null would have the email go out at once.
  assert.match((await rejection(emails.send({ ...EMAIL, scheduled_at: new Date('nonsense') }))).message, /scheduled_at is an invalid date/);
  assert.match((await rejection(emails.send({ ...EMAIL, template: { id: ID, variables: { TOTAL: NaN } } }))).message, /TOTAL is NaN/);
  assert.match((await rejection(emails.send({ ...EMAIL, html: Buffer.from('<p>') }))).message, /html is bytes/);
  assert.match((await rejection(emails.send({ ...EMAIL, tags: 10n }))).message, /cannot be written as JSON/);
  assert.equal((await rejection(emails.send(circular))).code, 'invalid_request');
  assert.equal((await rejection(emails.batch([EMAIL, { ...EMAIL, scheduled_at: new Date(NaN) }]))).code, 'invalid_request');

  assert.equal(api.requests.length, 0);
});

test('a React component is refused, since the API would pass over it and nobody would hear', async (t) => {
  const api = await fakeApi(t, { body: { id: ID, data: [] } });
  const { emails } = api.client();

  assert.match((await rejection(emails.send({ ...EMAIL, react: {} }))).message, /Render the component to HTML/);
  assert.equal((await rejection(emails.batch([EMAIL, { ...EMAIL, react: null }]))).code, 'invalid_request');
  assert.equal(api.requests.length, 0);

  await emails.send({ ...EMAIL, react: undefined });
  assert.equal(api.requests.length, 1);
});

test('text of any language arrives as it was written', async (t) => {
  const api = await fakeApi(t, (response, { body }) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ id: ID, echo: JSON.parse(body).subject }));
  });
  const subject = 'Olá, José: 猪 🐷 \u2028 "quoted" \\ </script>';

  assert.equal((await api.client().emails.send({ ...EMAIL, subject })).echo, subject);
});
