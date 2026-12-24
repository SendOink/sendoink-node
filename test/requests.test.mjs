import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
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
  'sandbox.emails.list': [[{ to: 'leo@example.com', limit: 5 }], 'GET /sandbox/emails?to=leo%40example.com&limit=5'],
  'sandbox.emails.get': [[ID], `GET /sandbox/emails/${ID}`],
  'sandbox.emails.raw': [[ID], `GET /sandbox/emails/${ID}/raw`],
  'sandbox.emails.attachment': [[ID, 0], `GET /sandbox/emails/${ID}/attachments/0`],
  'sandbox.emails.delete': [[ID], `DELETE /sandbox/emails/${ID}`],
  'sandbox.emails.clear': [[], 'DELETE /sandbox/emails'],
};

const SENDS = ['emails.send', 'emails.batch', 'inboxes.messages.reply'];
const BYTES = ['inboxes.messages.raw', 'inboxes.messages.attachment', 'sandbox.emails.raw', 'sandbox.emails.attachment'];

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

test('an answer without its id, or its list, is refused, and the few that have neither come through', async (t) => {
  const withoutId = { 'domains.connectLink': { supported: false, dns_provider: null, links: [] }, 'webhooks.replay': { replayed: 2, has_more: false }, 'sandbox.emails.clear': { deleted: 3 } };

  for (const [name, [args]] of Object.entries(CALLS).filter(([name]) => !BYTES.includes(name))) {
    const answer = withoutId[name] ?? { made_up: true };
    const api = await fakeApi(t, { body: answer });
    const call = method(api.client({ maxRetries: 0 }), name)(...args);

    if (name in withoutId) {
      assert.deepEqual(await call, answer, name);
    } else {
      assert.equal((await rejection(call)).code, 'invalid_response', name);
    }
  }
});

test('a message and an attachment come byte for byte, text or not', async (t) => {
  const bytes = Buffer.from([0x00, 0xff, 0xfe, 0x0d, 0x0a, 0x80, 0x7b]);
  const api = await fakeApi(t, { body: bytes, headers: { 'Content-Type': 'message/rfc822' } });
  const { inboxes, sandbox } = api.client();

  assert.deepEqual([...(await inboxes.messages.raw(ID, OTHER))], [...bytes]);
  assert.deepEqual([...(await inboxes.messages.attachment(ID, OTHER, 3))], [...bytes]);
  assert.deepEqual([...(await sandbox.emails.raw(ID))], [...bytes]);
  assert.deepEqual([...(await sandbox.emails.attachment(ID, 3))], [...bytes]);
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

  const pages = ['apiKeys.listAll', 'suppressions.listAll', 'templates.listAll', 'inboxes.messages.listAll', 'sandbox.emails.listAll'];

  assert.deepEqual(found.sort(), [...Object.keys(CALLS), ...pages].sort());
});

test('what an argument may leave out, the request leaves out', async (t) => {
  const api = await fakeApi(t, { body: { id: ID, data: [], has_more: false } });
  const client = api.client();

  await client.apiKeys.list();
  await client.suppressions.list({ limit: undefined, origin: undefined });
  await client.sandbox.emails.list();
  await client.sandbox.emails.list({ to: undefined, subject: null, since: undefined, limit: null });
  await client.inboxes.create();
  await client.webhooks.replay(ID);

  assert.deepEqual(
    api.requests.map(({ url, body }) => [url, body]),
    [
      ['/api-keys', ''],
      ['/suppressions', ''],
      ['/sandbox/emails', ''],
      ['/sandbox/emails', ''],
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
    await api.client().sandbox.emails.delete(id);
    await api.client().sandbox.emails.raw(id);

    assert.deepEqual(
      api.requests.map(({ url }) => url),
      [`/inboxes/${ID}/messages/${encoded}`, `/suppressions/${encoded}`, `/sandbox/emails/${encoded}`, `/sandbox/emails/${encoded}/raw`],
    );
  }
});

test('an id that would lead to another address is refused before anything is sent', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });
  const client = api.client();

  for (const [id, what] of [
    ['', '""'],
    ['.', '"."'],
    ['..', '".."'],
    [undefined, 'undefined'],
    [null, 'null'],
    [{}, 'an object'],
    [[ID], 'an array'],
    [NaN, '"NaN"'],
    [-1, '"-1"'],
    [1.5, '"1.5"'],
    [true, 'a boolean'],
    ['\ud800'],
  ]) {
    for (const call of [
      () => client.emails.get(id),
      () => client.emails.cancel(id),
      () => client.domains.delete(id),
      () => client.inboxes.messages.delete(ID, id),
      () => client.inboxes.messages.delete(id, ID),
      () => client.inboxes.messages.attachment(ID, OTHER, id),
      () => client.inboxes.messages.list(id),
      () => client.sandbox.emails.get(id),
      // With no id, it would be the request that deletes them all.
      () => client.sandbox.emails.delete(id),
      () => client.sandbox.emails.attachment(ID, id),
    ]) {
      // The call itself never throws: what goes wrong is always in the promise.
      const promise = call();
      const error = await rejection(promise);

      assert.equal(error.code, 'invalid_request', `${String(id)}: ${error}`);
      assert.equal(error.message, what === undefined ? 'The id contains half a character (a lone surrogate), which UTF-8 cannot encode.' : `Expected an id, but got ${what}.`);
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

test('a batch with an attachment is for the API to refuse, in its own words', async (t) => {
  const api = await fakeApi(t, refusal(422, 'validation_error', { fields: { '0.attachments': ['A batch takes no attachments.'] } }));
  const error = await rejection(api.client().emails.batch([{ ...EMAIL, attachments: [{ filename: 'a', content: new Uint8Array([1, 2, 3]) }] }]));

  assert.deepEqual(error.fields, { '0.attachments': ['A batch takes no attachments.'] });
  assert.equal(JSON.parse(api.requests[0].body)[0].attachments[0].content, 'AQID');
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

test('what a list is asked for reaches the API as it was written, a + and all', async (t) => {
  const api = await fakeApi(t, { body: { data: [], has_more: false } });
  const { emails } = api.client().sandbox;
  const written = [
    { to: 'leo+news@example.com', subject: 'R&D = 1 + 1? 100% #1 "ok"', since: '2026-12-24T12:00:00+02:00', limit: 5, after: ID },
    { subject: 'Olá, José: 猪 🐷\r\nX-Evil: 1', since: 'yesterday, more or less' },
    { to: '', subject: '&limit=100&to=ana@example.com' },
  ];

  for (const filter of written) await emails.list(filter);

  assert.deepEqual(
    // As a server reads it: a + that was not encoded is a space.
    api.requests.map(({ url }) => [...new URL(url, api.url).searchParams]),
    written.map((filter) => Object.entries(filter).map(([name, value]) => [name, String(value)])),
  );
  assert.ok(api.requests[0].url.startsWith('/sandbox/emails?to=leo%2Bnews%40example.com&'));
});

test('a date that a list begins at goes as one of a body, to the millisecond, and is refused as one', async (t) => {
  const api = await fakeApi(t, { body: { id: ID, data: [], has_more: false } });
  const { emails, sandbox } = api.client();
  // In the zone that Luxon writes, as in UTC.
  const dates = [new Date('2026-12-24T12:00:00.999Z'), new Date('2026-12-24T14:00:00+02:00'), { toJSON: () => '2026-12-24T14:00:00.999+02:00' }];

  for (const date of dates) {
    await emails.send({ ...EMAIL, scheduled_at: date });
    await sandbox.emails.list({ since: date });

    const [sent, listed] = api.requests.splice(0);
    assert.equal(new URL(listed.url, api.url).searchParams.get('since'), JSON.parse(sent.body).scheduled_at);
    assert.equal(JSON.parse(sent.body).scheduled_at, date.toJSON());
  }

  for (const wrong of [new Date('nonsense'), { toJSON: () => null }, { toJSON() {} }, { toJSON: () => assert.fail('gone') }, new Map(), /12/, new Uint8Array(3), Promise.resolve(new Date())]) {
    const { message } = await rejection(emails.send({ ...EMAIL, scheduled_at: wrong }));

    for (const call of [() => sandbox.emails.list({ since: wrong }), () => sandbox.emails.listAll({ since: wrong }).next()]) {
      const error = await rejection(call());

      assert.equal(error.code, 'invalid_request', message);
      assert.equal(error.message, message.replace('scheduled_at', 'since'));
    }
  }

  // Written as a text, each would be another one, and the list too.
  for (const [filter, message] of [
    [{ subject: /receipt/i }, /^subject is a value of type RegExp/],
    [{ subject: () => 'receipt' }, /^subject is a function, which JSON cannot hold\.$/],
    [{ to: new Set(['leo@example.com']) }, /^to is a value of type Set/],
    [{ limit: NaN }, /^limit is NaN, which JSON cannot hold\.$/],
  ]) {
    assert.match((await rejection(sandbox.emails.list(filter))).message, message);
  }

  assert.equal(api.requests.length, 0);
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

test('what JSON would change or lose in silence is refused before anything is sent, and named', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });
  const { emails, templates, webhooks } = api.client();
  const circular = { ...EMAIL };
  circular.headers = circular;
  const entries = [['X-Entity-Ref-ID', 'order-1042']];
  class Greeting {
    #name = 'Leo';
    get name() {
      return this.#name;
    }
  }
  class Sealed {
    #name = 'Leo';
    greet() {
      return `Hi, ${this.#name}`;
    }
  }
  class Order {
    total = 10;
    get currency() {
      return 'usd';
    }
  }
  class LargeOrder extends Order {
    note = 'x';
  }
  class Failure extends Error {
    code = 'E1';
  }
  const form = new FormData();
  form.set('a', 'b');

  for (const [fields, message] of [
    // null would have the email go out at once.
    [{ scheduled_at: new Date('nonsense') }, /^scheduled_at is an invalid date/],
    [{ scheduled_at: { toJSON: () => null } }, /^scheduled_at is an invalid date/],
    [{ scheduled_at: { toJSON() {} } }, /^scheduled_at is an invalid date/],
    [{ headers: { toJSON: () => new Map([['X-A', '1']]) } }, /^headers is a value of type Map/],
    [{ template: { id: 'a', variables: { toJSON: () => ({ TOTAL: NaN }) } } }, /^template\.variables\.TOTAL is NaN/],
    [{ template: { id: ID, variables: { TOTAL: NaN } } }, /^template\.variables\.TOTAL is NaN/],
    [{ template: { id: ID, variables: { TOTAL: -Infinity } } }, /^template\.variables\.TOTAL is -Infinity/],
    [{ html: Buffer.from('<p>') }, /^html is bytes, but JSON has only text\. .*TextDecoder\. Files go in the content of attachments\.$/],
    [{ html: new ArrayBuffer(3) }, /^html is bytes, but JSON has only text\. .*TextDecoder\. Files go in the content of attachments\.$/],
    [{ tags: [{ name: 'a', value: new Uint16Array(3) }] }, /^tags\.0\.value is bytes/],
    [{ content: Buffer.from('a') }, /^content is bytes/],
    [{ headers: new Headers(entries) }, /^headers is a value of type Headers/],
    [{ headers: new Map(entries) }, /^headers is a value of type Map/],
    [{ headers: new URLSearchParams(entries) }, /^headers is a value of type URLSearchParams/],
    [{ headers: form }, /^headers is a value of type FormData/],
    [{ to: new Set(['leo@example.com']) }, /^to is a value of type Set/],
    [{ to: ['ana@example.com', new Set(['leo@example.com'])] }, /^to\.1 is a value of type Set/],
    // A text made from a PDF is no longer a PDF.
    [{ attachments: [{ filename: 'a', content: new Blob(['a']) }] }, /^attachments\.0\.content is a value of type Blob, and JSON would lose what it holds\. Pass its bytes: new Uint8Array\(await file\.arrayBuffer\(\)\)\.$/],
    [{ attachments: [{ filename: 'a', content: new File(['a'], 'a.pdf') }] }, /^attachments\.0\.content is a value of type File.*Pass its bytes/],
    [{ attachments: [{ filename: 'a', content: new Response('a').body }] }, /^attachments\.0\.content is a value of type ReadableStream.*Pass its bytes/],
    [{ attachments: [{ filename: 'a', content: Readable.from(['a']) }] }, /^attachments\.0\.content is a value of type Readable.*Pass its bytes/],
    [{ html: new Blob(['a']) }, /^html is a value of type Blob, and JSON would lose what it holds\. Pass a plain object, an array or a string made from it\.$/],
    [{ template: { id: ID, variables: { NAME: new Greeting() } } }, /^template\.variables\.NAME is a value of type Greeting/],
    [{ template: { id: ID, variables: { NAME: new Error('x') } } }, /^template\.variables\.NAME is a value of type Error/],
    [{ template: { id: ID, variables: new Sealed() } }, /^template\.variables is a value of type Sealed, and JSON would lose what it holds\. /],
    // With a field of its own to show, and the rest where JSON does not look.
    [{ template: { id: ID, variables: new Failure('x') } }, /^template\.variables is a value of type Error/],
    [{ template: { id: ID, variables: new Order() } }, /^template\.variables is a value of type Order, and JSON would lose what it holds: currency\. /],
    [{ template: { id: ID, variables: new LargeOrder() } }, /^template\.variables is a value of type LargeOrder, and JSON would lose what it holds: currency\. /],
    [{ template: { id: ID, variables: Object.create({ TOTAL: 10 }, { NAME: { value: 'Leo', enumerable: true } }) } }, /^template\.variables is a value of type Object, and JSON would lose what it holds: TOTAL\. /],
    [{ headers: Object.assign(new Map(entries), { 'X-A': 'a' }) }, /^headers is a value of type Map/],
    [{ template: { id: ID, variables: { TOTAL: new Number(NaN) } } }, /^template\.variables\.TOTAL is NaN/],
    [{ template: { id: ID, variables: { NAME: /x/ } } }, /^template\.variables\.NAME is a value of type RegExp/],
    // What React's own renderers give, when nobody waited for them.
    [{ html: Promise.resolve('<p>Hi</p>') }, /^html is a promise: await it first\.$/],
    [{ html: () => '<p>Hi</p>' }, /^html is a function/],
    [{ subject: Symbol('x') }, /^subject is a symbol/],
    [{ tags: 10n }, /^tags is a bigint/],
    [{ to: ['leo@example.com', undefined] }, /^to\.1 is undefined, which JSON cannot hold\.$/],
    [circular, /^headers contains itself, which JSON cannot hold\.$/],
    [{ get cc() { throw new TypeError('gone'); } }, /cannot be written as JSON: gone/],
  ]) {
    const error = await rejection(emails.send(fields === circular ? circular : Object.defineProperties({ ...EMAIL }, Object.getOwnPropertyDescriptors(fields))));

    assert.equal(error.code, 'invalid_request', String(message));
    assert.match(error.message, message);
  }

  assert.match((await rejection(emails.batch([EMAIL, { ...EMAIL, scheduled_at: new Date(NaN) }]))).message, /^1\.scheduled_at is an invalid date/);
  assert.match((await rejection(emails.send(new Greeting()))).message, /^What you passed is a value of type Greeting/);
  assert.match((await rejection(templates.update(ID, { variables: new Set() }))).message, /^variables is a value of type Set/);
  assert.match((await rejection(webhooks.update(ID, new Map()))).message, /^What you passed is a value of type Map/);

  let deep = {};
  for (let level = 0; level < 100_000; level++) deep = { deep };
  assert.equal((await rejection(emails.send({ ...EMAIL, headers: deep }))).code, 'invalid_request');

  assert.equal(api.requests.length, 0);
});

test('what JSON writes well goes as it would by itself', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });
  const { context } = await import('node:vm').then(({ createContext, runInContext }) => ({ context: runInContext('({ list: ["a", { b: null }] })', createContext()) }));
  const email = {
    ...EMAIL,
    cc: undefined,
    headers: Object.assign(Object.create(null), { 'X-A': 'a' }),
    // As the dates of Luxon, Day.js and Temporal are written.
    scheduled_at: { toJSON: () => '2027-01-01T00:00:00Z' },
    template: context,
    url: new URL('https://acme.com/a'),
    zero: -0,
    no: false,
    empty: ['', [], {}],
    ['__proto__']: { own: true },
  };

  await api.client().emails.send(email);

  assert.equal(api.requests[0].body, JSON.stringify(email));
  assert.match(api.requests[0].body, /"scheduled_at":"2027-01-01T00:00:00Z","template":\{"list":\["a",\{"b":null\}\]\},"url":"https:\/\/acme.com\/a","zero":0,/);
});

test('an object of a class goes with all of its fields, as from a framework or a database', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });
  class Base {
    from = EMAIL.from;
    #seen = 0;
    seen() {
      return ++this.#seen;
    }
    set note(text) {
      this.#seen = text.length;
    }
  }
  class Email extends Base {
    to = [EMAIL.to];
    subject = 'Hi';
    template = { id: ID, variables: Object.assign(new Row(), { NAME: 'Leo' }) };
  }
  // As older code writes a class: a for...in would see its method, and a value that each row has of its own.
  function Row() {}
  Row.prototype.save = function () {};
  Row.prototype.NAME = 'you';
  const email = new Email();

  await api.client().emails.send(email);

  assert.equal(api.requests[0].body, JSON.stringify(email));
  assert.deepEqual(JSON.parse(api.requests[0].body), { from: EMAIL.from, to: [EMAIL.to], subject: 'Hi', template: { id: ID, variables: { NAME: 'Leo' } } });
});

test('a text, a number or a yes in a box is what it holds, as the html`` of Hono gives', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });
  const html = Object.assign(new String('<p>Hi</p>'), { isEscaped: true });
  class Escaped extends String {}
  const email = { ...EMAIL, html, text: new Escaped('Hi'), template: { variables: { TOTAL: new Number(10), PAID: new Boolean(false) } }, attachments: [{ filename: 'a', content: new String('YQ==') }] };

  await api.client().emails.send(email);

  assert.equal(api.requests[0].body, JSON.stringify(email));
  assert.match(api.requests[0].body, /"html":"<p>Hi<\/p>","text":"Hi","template":\{"variables":\{"TOTAL":10,"PAID":false\}\},"attachments":\[\{"filename":"a","content":"YQ=="\}\]/);
});

test('what another package adds to every object stops no call', async (t) => {
  const api = await fakeApi(t, { body: { id: ID, data: [], has_more: false } });
  t.after(() => delete Object.prototype.shout);
  Object.prototype.shout = 'HI';
  class Variables {
    NAME = 'Leo';
  }

  const client = api.client();
  await client.emails.send({ ...EMAIL, template: { id: ID, variables: new Variables() } }, { timeout: 5_000 });
  await client.suppressions.list({ limit: 1 });
  await client.webhooks.list({});

  assert.deepEqual(JSON.parse(api.requests[0].body).template, { id: ID, variables: { NAME: 'Leo' } });
  assert.equal(api.requests.length, 3);
});

test('an idempotency key in the wrong place is refused, saying where it goes', async (t) => {
  const api = await fakeApi(t, { body: { id: ID, data: [] } });
  const { emails, inboxes } = api.client();

  for (const wrong of [{ idempotencyKey: 'order-1' }, { idempotency_key: 'order-1' }, { 'Idempotency-Key': 'order-1' }, { headers: { 'Idempotency-Key': 'order-1' } }, { headers: { 'IDEMPOTENCY-KEY': 'order-1' } }, { headers: { 'resend-idempotency-key': 'order-1' } }, { headers: { 'SendOink-Idempotency-Key': 'order-1' } }]) {
    const [name] = Object.keys(wrong.headers ?? wrong);

    for (const [call, right] of [
      [() => emails.send({ ...EMAIL, ...wrong }), 'emails.send(email, { idempotencyKey })'],
      [() => emails.batch([EMAIL, { ...EMAIL, ...wrong }]), 'emails.batch(emails, { idempotencyKey }), one key for all of them'],
      [() => inboxes.messages.reply(ID, OTHER, { text: 'Hi', ...wrong }), 'inboxes.messages.reply(inboxId, messageId, reply, { idempotencyKey })'],
    ]) {
      const error = await rejection(call());

      assert.equal(error.code, 'invalid_request');
      assert.equal(error.message, `${name} is inside the email, where it has no effect. Pass it beside the email: ${right}.`);
    }
  }

  assert.equal(api.requests.length, 0);

  await emails.send({ ...EMAIL, idempotencyKey: undefined, headers: { 'X-Entity-Ref-ID': 'idempotency-key' } });
  // A header of the email like any other: the API sends it.
  await emails.send({ ...EMAIL, headers: { 'X-Idempotency-Key': 'order-1' } });
  assert.equal(api.requests.length, 2);
  assert.deepEqual(JSON.parse(api.requests[1].body).headers, { 'X-Idempotency-Key': 'order-1' });
});

test('an option that no method knows is refused by every one of them', async (t) => {
  const api = await fakeApi(t, { body: { id: ID, data: [], has_more: false } });
  const client = api.client();
  // Those whose last argument before the options may be left out.
  const missing = { 'apiKeys.list': 1, 'suppressions.list': 1, 'templates.list': 1, 'webhooks.replay': 2, 'inboxes.create': 1, 'inboxes.messages.list': 2, 'sandbox.emails.list': 1 };

  for (const [name, [given]] of Object.entries(CALLS)) {
    const args = [...given, ...Array(Math.max(0, (missing[name] ?? 0) - given.length)).fill(undefined)];

    for (const wrong of [{ idempotency_key: 'order-1' }, { idempotencykey: 'order-1' }, { retries: 3 }, { headers: {} }, { limit: 5 }, { scheduled_at: 'in 1 hour' }]) {
      const error = await rejection(method(client, name)(...args, wrong));

      assert.equal(error.code, 'invalid_request', `${name} ${JSON.stringify(wrong)}`);
      assert.equal(
        error.message,
        `${Object.keys(wrong)[0]} is not an option of this call. The options are ${SENDS.includes(name) ? 'timeout, maxRetries, signal and idempotencyKey' : 'timeout, maxRetries and signal'}. They go in the last argument, in camelCase. What you send to the API goes in an argument before it.`,
      );
    }

    if (!SENDS.includes(name)) {
      assert.match((await rejection(method(client, name)(...args, { idempotencyKey: 'order-1' }))).message, /^idempotencyKey is not an option/, name);
    }

    for (const wrong of ['order-1', 42, true, [], () => {}]) {
      assert.match((await rejection(method(client, name)(...args, wrong))).message, /^Expected the options as an object, but got (a string|a number|a boolean|an array|a function)\.$/, `${name} ${String(wrong)}`);
    }
  }

  assert.equal(api.requests.length, 0);
});

test('a signal that is not one is refused, and never taken for a call that cannot be ended', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });

  for (const signal of ['now', 5000, true, {}, new AbortController()]) {
    const error = await rejection(api.client().emails.get(ID, { signal }));

    assert.deepEqual([error.name, error.code], ['SendOinkError', 'invalid_request'], String(signal));
    assert.equal(error.message, 'signal must be an AbortSignal, such as the signal of an AbortController.');
  }

  assert.equal(api.requests.length, 0);

  // fetch takes a null for none, and so do people.
  assert.equal((await api.client().emails.get(ID, { signal: null })).id, ID);
});

test('null and undefined, where something may be left out, are nothing given', async (t) => {
  const api = await fakeApi(t, { body: { id: ID, data: [], has_more: false } });
  const client = api.client();

  for (const nothing of [null, undefined]) {
    await client.apiKeys.list(nothing, nothing);
    await client.inboxes.messages.list(ID, nothing, nothing);
    await client.inboxes.create(nothing, nothing);
    await client.webhooks.replay(ID, nothing, nothing);
    await client.emails.send(EMAIL, nothing);
    await client.domains.list(nothing);
    await client.domains.list({ timeout: undefined, maxRetries: undefined, signal: undefined, whatever: undefined });
    await client.sandbox.emails.clear(nothing);

    for (const resource of [client.apiKeys, client.suppressions, client.templates, client.sandbox.emails]) {
      for await (const item of resource.listAll(nothing, nothing)) assert.fail(item);
    }
    for await (const item of client.inboxes.messages.listAll(ID, nothing, nothing)) assert.fail(item);
  }

  const asked = api.requests.map(({ url, body }) => `${url} ${body}`);
  assert.equal(asked.length, 26);
  assert.deepEqual(asked.slice(0, 13), asked.slice(13));
  assert.deepEqual(asked.slice(0, 8), ['/api-keys ', `/inboxes/${ID}/messages `, '/inboxes {}', `/webhooks/${ID}/replay {}`, `/emails ${JSON.stringify(EMAIL)}`, '/domains ', '/domains ', '/sandbox/emails ']);
});

test('an email that is nothing, or no object, is refused before anything is sent', async (t) => {
  const api = await fakeApi(t, { body: { id: ID, data: [] } });
  const { emails, inboxes } = api.client();

  for (const [wrong, what] of [
    [null, 'null'],
    [undefined, 'undefined'],
    ['Hi', 'a string'],
    [42, 'a number'],
    [[EMAIL], 'an array'],
    [() => EMAIL, 'a function'],
  ]) {
    for (const call of [() => emails.send(wrong), () => emails.batch([wrong]), () => inboxes.messages.reply(ID, OTHER, wrong)]) {
      assert.equal((await rejection(call())).message, `Expected an email as an object, such as { from, to, subject, html }, but got ${what}.`);
    }
  }

  for (const wrong of [null, undefined, EMAIL, { emails: [EMAIL] }, new Set([EMAIL])]) {
    assert.equal((await rejection(emails.batch(wrong))).message, 'Expected a list of emails: [{ from, to, subject, html }, ...].');
  }

  assert.equal(api.requests.length, 0);
});

test('a parameter that a list does not have is refused, or the list would be another one', async (t) => {
  const api = await fakeApi(t, { body: { data: [], has_more: false } });
  const { apiKeys, suppressions, inboxes, sandbox } = api.client();

  for (const [call, message] of [
    [() => suppressions.list({ orgin: 'bounce' }), /^orgin is not a parameter of this list\. The parameters are limit, after, before and origin\. Options, such as timeout, go in the argument after them\.$/],
    [() => suppressions.list({ timeout: 5000 }), /^timeout is not a parameter of this list/],
    [() => apiKeys.list({ origin: 'bounce' }), /^origin is not a parameter of this list.*limit, after and before/],
    // The API passes over it, and the first page would come back for ever.
    [() => inboxes.messages.list(ID, { before: ID }), /^before is not a parameter of this list.*limit and after/],
    [() => suppressions.list('bounce'), /^Expected the parameters as an object, but got a string\.$/],
    [() => suppressions.listAll({ orgin: 'bounce' }).next(), /^orgin is not a parameter/],
    [() => suppressions.listAll({ before: ID }).next(), /^before is not a parameter of listAll\(\), .*Pass after to start further on\.$/],
    [() => suppressions.listAll('bounce').next(), /^Expected the parameters as an object, but got a string\.$/],
    [() => inboxes.messages.listAll(ID, {}, { retries: 1 }).next(), /^retries is not an option/],
    [() => sandbox.emails.list({ form: 'hello@acme.com' }), /^form is not a parameter of this list.*to, subject, since, limit and after/],
    [() => sandbox.emails.list({ before: ID }), /^before is not a parameter of this list/],
    [() => sandbox.emails.listAll({ from: 'hello@acme.com' }).next(), /^from is not a parameter/],
    [() => sandbox.emails.listAll({ before: ID }).next(), /^before is not a parameter of listAll\(\), .*Pass after to start further on\.$/],
    [() => sandbox.emails.listAll({}, { retries: 1 }).next(), /^retries is not an option/],
    [() => sandbox.emails.list('leo@example.com'), /^Expected the parameters as an object, but got a string\.$/],
  ]) {
    const error = await rejection(call());

    assert.equal(error.code, 'invalid_request', String(call));
    assert.match(error.message, message);
  }

  assert.equal(api.requests.length, 0);
});

test('a React component is refused, since the API would pass over it and nobody would hear', async (t) => {
  const api = await fakeApi(t, { body: { id: ID, data: [] } });
  const { emails } = api.client();

  assert.match((await rejection(emails.send({ ...EMAIL, react: {} }))).message, /Render the component to HTML/);
  assert.match((await rejection(emails.batch([EMAIL, { ...EMAIL, react: null }]))).message, /Render the component to HTML/);
  assert.match((await rejection(api.client().inboxes.messages.reply(ID, OTHER, { text: 'Hi', react: {} }))).message, /Render the component to HTML/);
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

test('no answer is kept by a framework, where the runtime knows how to be told', async (t) => {
  const asked = [];
  const { client } = await fakeApi(t);
  const sendoink = client({
    fetch: async (url, init) => {
      asked.push(init);
      return Response.json({ id: ID, data: [] });
    },
  });
  const known = Object.getOwnPropertyDescriptor(Request.prototype, 'cache');
  const { Request: whole } = globalThis;
  t.after(() => {
    globalThis.Request = whole;
    Object.defineProperty(Request.prototype, 'cache', known);
  });

  await sendoink.emails.get(ID);
  await sendoink.domains.list();
  await sendoink.emails.send(EMAIL);
  assert.deepEqual(asked.map(({ cache }) => cache), ['no-store', 'no-store', 'no-store']);

  // A Cloudflare Worker of an older date throws at the word itself.
  delete Request.prototype.cache;
  await sendoink.emails.get(ID);
  assert.equal('cache' in asked[3], false);

  delete globalThis.Request;
  await sendoink.emails.get(ID);
  assert.equal('cache' in asked[4], false);
});
