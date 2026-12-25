// The README, held to the library: its examples run as they are written, and its tables, links and versions are what the
// code and the folder say.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as library from 'sendoink';
import { CALLS, WITH_A_TEST_KEY } from './calls.mjs';
import { fakeApi, ID, KEY, refusal, rejection, skipWaits } from './fake-api.mjs';

const { SendOink, SendOinkError } = library;
const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const manifest = JSON.parse(read('package.json'));
const readme = read('README.md');
const AsyncFunction = (async () => {}).constructor;

const BLOCK = /^```(.*)\n([\s\S]*?)^```$/gm;
const blocks = [...readme.matchAll(BLOCK)].map(([, language, code]) => ({ language, code }));
const examples = blocks.filter(({ language }) => language === 'ts').map(({ code }) => code);
// The page without its blocks of code: as it is written, and with each sentence in one line.
const page = readme.replace(BLOCK, '');
const prose = page.replace(/\s+/g, ' ');

const API = 'https://api.sendoink.com';
const INVOICE = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
// All that an example may import. The file that one of them attaches is made up.
const MODULES = { sendoink: library, 'node:assert/strict': assert, 'node:fs/promises': { readFile: async (path) => ({ 'invoice.pdf': INVOICE })[path] } };

// Where the first example looks for it. Each file of tests is a process of its own.
process.env.SENDOINK_API_KEY = KEY;

/** The example that has a text in it. */
function example(text) {
  const found = examples.filter((code) => code.includes(text));

  assert.equal(found.length, 1, `${found.length} examples have this in them: ${text}`);

  return found[0];
}

/**
 * Runs code of the page as it is written, but for its types, which scripts/check-types.mjs looks at. Gives back what it has
 * under some names at its end. Most examples use a client that they do not make.
 */
function runCode(code, given, ...names) {
  const plain = code
    .replace(/^import (\{.*\}|\w+) from ('.*');$/gm, 'const $1 = modules[$2];')
    .replace(/^export /gm, '')
    .replace('(request: Request): Promise<Response>', '(request)')
    .replace('SECRET!', 'SECRET');
  const scope = { modules: MODULES, sendoink: new SendOink(KEY), ...given };

  // In a block of its own, where it may make a client by the same name.
  return new AsyncFunction(...Object.keys(scope), `'use strict';\n{\n${plain}\nreturn { ${names} };\n}`)(...Object.values(scope));
}

/** The fake API in the place of the real one. Asked of any other address, a request fails: none leaves the computer. */
async function inPlaceOfTheApi(t, ...answers) {
  const api = await fakeApi(t, ...answers);
  const { fetch } = globalThis;

  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!url.startsWith(`${API}/`)) {
      throw new Error(`${url} is not the API`);
    }

    return fetch(api.url + url.slice(API.length), init);
  });

  return api;
}

/** What an API was asked: each request as a line, its body, and its key unless the library made it up. */
const asked = ({ requests }) =>
  requests.map(({ method, url, headers: { 'idempotency-key': key }, body }) => [`${method} ${url}`, body && JSON.parse(body), !key?.startsWith('sendoink-node-') && key].filter(Boolean));

const tested = [];

/** A test of the example that has a text in it. One that is in no test is found further down. */
function testExample(text, name, check) {
  tested.push(text);
  test(name, (t) => check(t, (given, ...names) => runCode(example(text), given, ...names)));
}

const HELLO = { from: 'Acme <hello@acme.com>', to: 'leo@example.com' };
const accepted = { body: { id: ID } };
/** An email that an inbox just received. With a reason, its content was not kept, and SendOink refuses a reply to it. */
const newEmail = (id, blocked_reason = null) => ({ id, received_at: new Date().toISOString(), subject: 'Hello', is_spam: false, is_sender_verified: true, blocked_reason });

// Each by a text that no other has: what the API answers, what the example asks, prints and is left with.
const EXAMPLES = {
  'the first email': {
    has: 'new SendOink();',
    answers: [accepted],
    asks: [['POST /emails', { ...HELLO, subject: 'Your receipt', html: '<p>Thanks for your order, Leo.</p>' }]],
    leaves: { id: ID },
  },
  'attachments, tags and scheduling': {
    has: "readFile('invoice.pdf')",
    answers: [accepted],
    asks: [
      [
        'POST /emails',
        {
          from: 'Acme <hello@acme.com>',
          to: ['leo@example.com', 'ana@example.com'],
          reply_to: 'support@acme.com',
          subject: 'Your invoice',
          text: 'The invoice is attached.',
          attachments: [
            { filename: 'invoice.pdf', content: INVOICE.toString('base64') },
            { filename: 'terms.pdf', path: 'https://acme.com/terms.pdf' },
          ],
          tags: [{ name: 'kind', value: 'invoice' }],
          scheduled_at: 'tomorrow at 9am ET',
        },
      ],
    ],
  },
  'a batch': {
    has: 'emails.batch(',
    answers: [{ body: { data: [{ id: ID }, { id: 'another' }] } }],
    asks: [['POST /emails/batch', [{ ...HELLO, subject: 'Hello, Leo', text: 'Welcome.' }, { to: 'ana@example.com', template: { id: 'welcome', variables: { NAME: 'Ana' } } }]]],
    leaves: { data: [{ id: ID }, { id: 'another' }] },
  },
  'rescheduling and canceling': {
    has: 'emails.reschedule(',
    answers: [{ body: { id: ID, status: 'canceled' } }],
    asks: [
      ['POST /emails', { to: 'leo@example.com', template: { id: 'welcome' }, scheduled_at: 'in 2 hours' }],
      [`PATCH /emails/${ID}`, { scheduled_at: 'in 3 days' }],
      [`POST /emails/${ID}/cancel`],
      [`GET /emails/${ID}`],
    ],
    leaves: { id: ID, status: 'canceled' },
  },
  'an error': {
    has: 'error.fields',
    answers: [refusal(422, 'validation_error', { fields: { from: ['acme.com is not verified.'] } })],
    asks: [['POST /emails', { from: 'hello@acme.com', to: 'leo@example.com', subject: 'Hi', text: 'Hi' }]],
    prints: [[{ from: ['acme.com is not verified.'] }]],
  },
  'a key of your own': {
    has: "idempotencyKey: 'order-1042-receipt'",
    answers: [accepted],
    asks: [['POST /emails', { ...HELLO, subject: 'Your receipt', text: 'Thanks.' }, 'order-1042-receipt']],
  },
  lists: {
    has: 'suppressions.listAll()',
    answers: [
      { body: { data: [{ id: 'zero' }], has_more: true } },
      { body: { data: [{ id: 'one', email: 'leo@example.com', origin: 'bounce' }, { id: 'two', email: 'ana@example.com', origin: 'manual' }], has_more: true } },
      { body: { data: [{ id: 'three', email: 'bia@example.com', origin: 'complaint' }], has_more: false } },
    ],
    asks: [['GET /suppressions?limit=100&origin=bounce'], ['GET /suppressions'], ['GET /suppressions?after=two']],
    prints: [
      ['leo@example.com', 'bounce'],
      ['ana@example.com', 'manual'],
      ['bia@example.com', 'complaint'],
    ],
    leaves: { page: { data: [{ id: 'zero' }], has_more: true } },
  },
  'a new domain': {
    has: 'domains.create(',
    answers: [{ body: { id: ID, records: [{ type: 'TXT', name: 'sendoink._domainkey.acme.com', value: 'p=MIIB', status: 'not_started' }] } }],
    asks: [['POST /domains', { name: 'acme.com' }], [`POST /domains/${ID}/verify`]],
    prints: [['TXT', 'sendoink._domainkey.acme.com', 'p=MIIB']],
  },
  'the options': {
    has: 'maxRetries: 5',
    answers: [{ body: { data: [] } }],
    asks: [['GET /domains']],
  },
};

for (const [what, { has, answers, asks, prints = [], leaves = {} }] of Object.entries(EXAMPLES)) {
  testExample(has, `the example of ${what} does what it says`, async (t, run) => {
    const api = await inPlaceOfTheApi(t, ...answers);
    const printed = [];
    const left = await run({ console: { log: (...words) => printed.push(words) } }, ...Object.keys(leaves));

    assert.deepEqual(asked(api), asks);
    assert.deepEqual(printed, prints);
    assert.deepEqual(left, leaves);
    assert.ok(api.requests.every(({ headers }) => headers.authorization === `Bearer ${KEY}`), 'it asked with another key');
  });
}

testExample('error.idempotencyKey', 'the example of sending again sends the same email with the same key', async (t, run) => {
  const api = await inPlaceOfTheApi(t, refusal(429, 'daily_quota_exceeded'), accepted);

  await run();

  const keys = api.requests.map(({ headers }) => headers['idempotency-key']);
  assert.deepEqual(asked(api), Array(2).fill(['POST /emails', { ...HELLO, subject: 'Your receipt', text: 'Thanks.' }]));
  assert.match(keys[0], /^sendoink-node-/);
  assert.equal(keys[1], keys[0]);
});

testExample('inboxes.messages.reply(', 'the inbox example gives a blocked message no reply, and a reply that is refused stops no other', async (t, run) => {
  const blocked = ['virus', 'quota_exceeded', 'storage_full', 'inbox_frozen'].map((reason) => newEmail(reason, reason));
  const api = await inPlaceOfTheApi(
    t,
    { body: { data: [{ id: 'one' }, { id: 'two' }] } },
    { body: { data: [newEmail('refused'), ...blocked, newEmail('next')], has_more: false } },
    refusal(422, 'validation_error'),
    accepted,
    { body: { data: [newEmail('other')], has_more: false } },
    accepted,
  );
  const printed = [];

  await run({ console: { error: (...words) => printed.push(words) } });

  const reply = { text: 'We got it, thank you.' };
  assert.deepEqual(asked(api), [
    ['GET /inboxes'],
    ['GET /inboxes/one/messages'],
    ['POST /inboxes/one/messages/refused/reply', reply, 'reply-refused'],
    ['POST /inboxes/one/messages/next/reply', reply, 'reply-next'],
    ['GET /inboxes/two/messages'],
    ['POST /inboxes/two/messages/other/reply', reply, 'reply-other'],
  ]);
  assert.deepEqual(printed, [['refused', 'validation_error']]);
});

testExample('inboxes.messages.reply(', 'the inbox example, run every day, answers each email once and passes over none', async (t, run) => {
  const [MINUTE, DAY] = [60_000, 86_400_000];
  const start = Date.parse('2027-01-01T08:00:00Z');
  let now = start;
  class Clock extends Date {
    static now() {
      return now;
    }
  }

  const ANSWERS = { 6: 'RE: Hello', 7: null, 8: 'Automatic reply: Re: Hello' };

  // Every other day an email comes a minute after the run, the worst moment there is: the next run is a day older.
  const received = Array.from({ length: 50 }, (_, index) => ({
    id: `message-${index}`,
    received_at: new Date(start + index * 2 * DAY + MINUTE).toISOString(),
    is_spam: index % 10 === 3,
    is_sender_verified: index % 10 !== 4,
    blocked_reason: index % 10 === 2 ? 'quota_exceeded' : null,
    // Two answers to what was answered, one of them a program's; no subject at all; and words that only end like "re:".
    subject: index % 10 in ANSWERS ? ANSWERS[index % 10] : 'Share: hours of the store: Sunday',
  }));
  const answered = [];
  const keys = new Map();
  let pages = 0;

  // As the API does it: newest first, two a page, and a key forgotten with its email after 30 days.
  await inPlaceOfTheApi(t, (response, { method, url, headers }) => {
    const { pathname, searchParams } = new URL(url, 'http://api');

    if (pathname === '/inboxes') {
      return response.end(JSON.stringify({ data: [{ id: 'one' }, { id: 'two' }] }));
    }

    if (method === 'POST') {
      const key = headers['idempotency-key'];

      if (!(now - keys.get(key) < 30 * DAY)) {
        keys.set(key, now);
        answered.push(pathname);
      }

      return response.end(JSON.stringify({ id: ID }));
    }

    pages++;
    // The second inbox gets one email, by when the first has many that are old.
    const inbox = pathname.startsWith('/inboxes/one/') ? received : [{ ...received[25], id: 'other' }];
    const here = inbox.filter(({ received_at }) => Date.parse(received_at) <= now).reverse();
    const from = here.findIndex(({ id }) => id === searchParams.get('after')) + 1;
    response.end(JSON.stringify({ data: here.slice(from, from + 2), has_more: from + 2 < here.length }));
  });

  for (let day = 0; day < 110; day++) {
    // Never at the same minute: each run is up to nine minutes further from the last than a day.
    now = start + day * DAY + ((day * 7) % 10) * MINUTE;
    pages = 0;
    await run({ Date: Clock });
    assert.ok(pages <= 4, `${pages} pages on day ${day}: it goes on past what is old`);
  }

  const isAnswer = ({ subject }) => subject === 'RE: Hello' || subject === 'Automatic reply: Re: Hello';
  const expected = received.filter((message) => !message.is_spam && message.is_sender_verified && !message.blocked_reason && !isAnswer(message)).map(({ id }) => `/inboxes/one/messages/${id}/reply`);

  assert.deepEqual(answered.filter((path) => path.startsWith('/inboxes/one/')), expected);
  assert.deepEqual(answered.filter((path) => path.startsWith('/inboxes/two/')), ['/inboxes/two/messages/other/reply'], 'what is old in one inbox ends the others');
});

/** What a test of an app runs with: an app that keeps the addresses it is given, and a clock that does not move by itself. */
function testOfAnApp() {
  const addresses = [];
  const clock = { now: 0 };
  class Clock extends Date {
    static now() {
      return clock.now;
    }
  }
  const signUp = async (address) => addresses.push(address);
  // The clock moves when a wait is awaited, and not when it is called, or an example that forgets the await would pass.
  const setTimeout = (milliseconds, ...others) => ({
    then(done) {
      // With a signal, Node.js may end a wait in an error of its own, which this clock knows nothing of.
      assert.deepEqual(others, []);
      clock.now += milliseconds;
      done();
    },
  });

  return { addresses, clock, given: { signUp, Date: Clock, modules: { ...MODULES, 'node:timers/promises': { setTimeout } } } };
}

const NO_EMAIL = { body: { data: [], has_more: false } };
const ONE_EMAIL = { body: { data: [{ id: ID }], has_more: false } };

testExample('sandbox.emails.list(', 'the sandbox example reads the email that went to the address it gave the app, once it is there', async (t, run) => {
  const tests = [testOfAnApp(), testOfAnApp()];
  const api = await inPlaceOfTheApi(t, ...tests.flatMap(() => [NO_EMAIL, NO_EMAIL, ONE_EMAIL, { body: { id: ID, text: 'Welcome, Leo.' } }]));

  for (const { given, addresses, clock } of tests) {
    await run(given);

    const search = [`GET /sandbox/emails?to=${encodeURIComponent(addresses[0])}`];
    assert.equal(addresses.length, 1);
    assert.deepEqual(asked(api), [search, search, search, [`GET /sandbox/emails/${ID}`]]);
    assert.ok(clock.now <= 3000, `${clock.now} milliseconds for three looks`);
    api.requests.length = 0;
  }

  assert.notDeepEqual(tests[0].addresses, tests[1].addresses, 'two tests with one address');
});

testExample('sandbox.emails.list(', 'the sandbox example asks again for ten seconds at most, and then says that no email came', async (t, run) => {
  const { given, clock } = testOfAnApp();
  // The API takes its time too. After a minute it refuses every request, so that even an example that never gives up ends.
  const api = await inPlaceOfTheApi(t, (response) => {
    clock.now += 50;
    response.statusCode = clock.now < 60_000 ? 200 : 401;
    response.end(JSON.stringify(NO_EMAIL.body));
  });
  const { name, message } = await rejection(run(given));

  assert.deepEqual([name, message], ['AssertionError', 'No email came in ten seconds.']);
  assert.match(example('sandbox.emails.list('), /: ask again, for ten seconds at most\.$/m);
  assert.ok(clock.now >= 10_000 && clock.now < 11_000, `it gave up after ${clock.now} milliseconds`);
  assert.ok(api.requests.length >= 9 && api.requests.length <= 20, `it looked ${api.requests.length} times`);
});

testExample('sandbox.emails.list(', 'the sandbox example fails when the email says something else, or nothing', async (t, run) => {
  const texts = ['Your receipt', '', null];
  await inPlaceOfTheApi(t, ...texts.flatMap((text) => [ONE_EMAIL, { body: { id: ID, text } }]));

  for (const text of texts) {
    const { name, message } = await rejection(run(testOfAnApp().given));

    assert.equal(name, 'AssertionError', String(text));
    assert.match(message, /Welcome/);
  }
});

testExample('oink_test_key', 'the example without the network asks nobody, and looks at what was sent', async (t, run) => {
  const api = await inPlaceOfTheApi(t);
  const { sent } = await run({}, 'sent');

  assert.deepEqual(JSON.parse(sent), { from: 'hello@acme.com', to: 'leo@example.com', subject: 'Hi', text: 'Hi' });
  assert.deepEqual(api.requests, []);

  // An app that writes to somebody else does not pass it.
  class ToAna extends SendOink {
    constructor(key, { fetch }) {
      super(key, { fetch: (url, init) => fetch(url, { ...init, body: init.body.replace('leo@', 'ana@') }) });
    }
  }

  assert.equal((await rejection(run({ modules: { ...MODULES, sendoink: { SendOink: ToAna } } }))).name, 'AssertionError');
});

testExample('export async function POST', 'the webhook example tells a forgery from a mistake of its own server', async (t, run) => {
  const key = Buffer.alloc(32, 7);
  const secret = `whsec_${key.toString('base64')}`;
  const bounced = '{"type":"email.bounced","created_at":"x","data":{"recipients":["leo@example.com"],"bounce":{"message":"No such user"}}}';
  const received = '{"type":"email.received","created_at":"x","data":{"inbox_id":"one","email_id":"two"}}';
  const answer = async (SENDOINK_WEBHOOK_SECRET, sent, signed = sent) => {
    const at = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', key).update(`msg_1.${at}.${signed}`).digest('base64');
    const logged = [];
    const { POST } = await run({ console: { log: (...args) => logged.push(...args), error: (...args) => logged.push(...args) }, process: { env: { SENDOINK_WEBHOOK_SECRET } } }, 'POST');
    const request = new Request('https://acme.com/hooks', { method: 'POST', body: sent, headers: { 'webhook-id': 'msg_1', 'webhook-timestamp': at, 'webhook-signature': `v1,${signature}` } });

    return [(await POST(request)).status, logged];
  };

  await inPlaceOfTheApi(t);

  assert.deepEqual(await answer(secret, bounced), [204, [['leo@example.com'], 'No such user']]);
  assert.deepEqual(await answer(secret, received), [204, ['one', 'two']]);
  assert.deepEqual(await answer(secret, `${bounced} `, bounced), [401, ['webhook_signature_invalid']]);
  assert.deepEqual(await answer(undefined, bounced), [500, ['webhook_secret_invalid']]);
  assert.deepEqual(await answer('not a secret', bounced), [500, ['webhook_secret_invalid']]);
});

// What sendoink.com and its dashboard show for the first email. Whoever changes it changes it there too.
const WEBSITE = `// npm install sendoink
import { SendOink } from 'sendoink';

const sendoink = new SendOink(); // reads SENDOINK_API_KEY

const { id } = await sendoink.emails.send({
  from: 'Acme <hello@acme.com>',
  to: 'ana@example.com',
  subject: 'Welcome aboard!',
  html: '<h1>Hello!</h1>',
});

console.log(id);
`;

test('the example that the website shows does what it says', async (t) => {
  const api = await inPlaceOfTheApi(t, accepted);
  const printed = [];

  await runCode(WEBSITE, { console: { log: (...words) => printed.push(words) } });

  assert.deepEqual(asked(api), [['POST /emails', { from: 'Acme <hello@acme.com>', to: 'ana@example.com', subject: 'Welcome aboard!', html: '<h1>Hello!</h1>' }]]);
  assert.equal(api.requests[0].headers.authorization, `Bearer ${KEY}`);
  assert.deepEqual(printed, [[ID]]);
  assert.match(WEBSITE, new RegExp(`^// npm install ${manifest.name}\\n`));
});

test('an example that catches an error throws the ones it was not written for', async (t) => {
  await inPlaceOfTheApi(t, refusal(403, 'sending_paused'));
  assert.equal((await rejection(runCode(example('error.fields')))).code, 'sending_paused');

  const other = new TypeError('Not one of the library.');
  const fails = t.mock.fn(async () => {
    throw other;
  });

  for (const text of ['error.fields', 'error.idempotencyKey']) {
    assert.equal(await rejection(runCode(example(text), { sendoink: { emails: { send: fails } } })), other, text);
  }

  const inboxes = {
    list: async () => ({ data: [{ id: 'one' }] }),
    messages: {
      async *listAll() {
        yield* [newEmail('first'), newEmail('second')];
      },
      reply: fails,
    },
  };
  assert.equal(await rejection(runCode(example('inboxes.messages.reply('), { sendoink: { inboxes } })), other);

  assert.equal(fails.mock.callCount(), 3, 'one of the three went on');

  const { POST } = await runCode(example('export async function POST'), {}, 'POST');
  assert.equal(await rejection(POST({ text: fails })), other);
});

test('no example is left without a test, nor written where none is looked for', () => {
  assert.deepEqual(examples.filter((code) => !tested.some((text) => code.includes(text))), []);

  assert.deepEqual(blocks.filter(({ language }) => language !== 'ts'), [{ language: 'sh', code: `npm install ${manifest.name}\n` }]);
  assert.equal(readme.match(/```|~~~/g).length, 2 * blocks.length, 'a block of code that begins further in, or in another way');
});

test('every example waits for the calls it makes', () => {
  // But for `listAll()`, which works in a `for await` alone.
  assert.deepEqual(examples.flatMap((code) => code.match(/(?<!await )\bsendoink\.(?:\w+\.)+(?!listAll\()\w+\(/g) ?? []), []);
});

test('the page names two variables of the environment, the ones its examples read', () => {
  assert.deepEqual([...new Set(readme.match(/\b[A-Z]+(?:_[A-Z]+)+\b/g))], ['SENDOINK_API_KEY', 'SENDOINK_WEBHOOK_SECRET']);
});

/** What a text has between backticks. */
const quoted = (text) => [...text.matchAll(/`([^`]+)`/g)].map(([, code]) => code);

/** The rows of the table with this heading, each as the list of its cells. */
function table(heading) {
  const [, under, ...others] = page.split(`\n${heading}\n`);

  assert.ok(under !== undefined && others.length === 0, `not one table with the heading ${heading}`);

  return under
    .split('\n\n', 1)[0]
    .split('\n')
    .slice(1)
    .map((row) => row.split('|').slice(1, -1));
}

test('the table of methods has every method of every resource, and no other', () => {
  const walk = (object, prefix) => [
    ...Object.getOwnPropertyNames(Object.getPrototypeOf(object)).filter((name) => name !== 'constructor').map((name) => prefix + name),
    ...Object.entries(object).flatMap(([name, resource]) => walk(resource, `${prefix}${name}.`)),
  ];
  const methods = walk(new SendOink(KEY), '').sort();
  const resourcesWith = (method) => methods.filter((name) => name.endsWith(`.${method}`)).map((name) => name.slice(0, -`.${method}`.length));

  assert.deepEqual(table('| | |').flatMap(([resource, names]) => quoted(names).map((name) => `${quoted(resource)}.${name}`)).sort(), methods);

  // And what the page says of the two ways to list.
  const [, both, atOnce] = prose.match(/ ((?:`[\w.]+`(?:, | and )?)+) have both\. ((?:`[\w.]+`(?:, | and )?)+) come all at once/);
  assert.deepEqual(quoted(both).sort(), resourcesWith('listAll'));
  assert.deepEqual(quoted(atOnce).sort(), resourcesWith('list').filter((name) => !resourcesWith('listAll').includes(name)));

  // And the methods it names for a key without full access.
  const [, allowed] = prose.match(/ a key can use only (.*?)\. /);
  assert.deepEqual(quoted(allowed).filter((method) => resourcesWith(method).length !== 1), []);

  // And those for a test key.
  const [, ofEmails, resource] = prose.match(/ A test key can use only (.*?) of `emails`, and `([\w.]+)`\. /);
  const usable = [...quoted(ofEmails).map((method) => `emails.${method}`), ...Object.keys(CALLS).filter((name) => name.replace(/\.\w+$/, '') === resource)];
  assert.deepEqual(usable, WITH_A_TEST_KEY);

  // Which is what the page says where it first shows get().
  assert.ok(prose.includes('`get()` tells you where the email stands, and needs a key with full access, or a test key for a test email.'));
});

test('the table of options has every one there is, with the default it has', async (t) => {
  const rows = table('| Option | Default | What it does |').map(([option, value]) => [...quoted(option), ...quoted(value)]);
  const { defaults } = await runCode(`const defaults = { ${rows.map((row) => row.join(': '))} };`, {}, 'defaults');
  const { fetch } = globalThis;
  // Where no answer ever comes, and no time passes, what the library does by itself shows.
  const { mock } = t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  skipWaits(t, null);

  const made = async (options) => new SendOink(KEY, options);
  // It names them all when it refuses one that it does not know.
  const known = ({ message }) => message.match(/ The options are (.*?)\. /)[1].split(/, | and /).sort();

  assert.deepEqual(Object.keys(defaults).sort(), known(await rejection(made({ nonsense: 1 }))));
  assert.deepEqual(quoted(prose.match(/Every method takes (.*?) in its last argument/)[1]).sort(), known(await rejection((await made()).domains.list({ nonsense: 1 }))));
  assert.equal(prose.match(/try again, (from \d+ to \d+)\./)[1], (await rejection(made({ maxRetries: -1 }))).message.match(/from \d+ to \d+/)[0]);

  const { message } = await rejection((await made()).domains.list());

  globalThis.window = { document: {} };
  t.after(() => delete globalThis.window);

  assert.deepEqual(defaults, {
    timeout: Number(message.match(/\d+/)[0]),
    maxRetries: mock.callCount() - 1,
    baseUrl: new URL(mock.calls[0].arguments[0]).origin,
    fetch,
    dangerouslyAllowBrowser: await made().then(() => true, () => false),
  });

  // And what it says of two of them in words: three tries of 30 seconds are a minute and a half.
  assert.match(prose, / the library tries again, up to twice\. /);
  assert.match(prose, / Each try may take 30 seconds, so a call that is tried again may take a minute and a half, /);
  assert.deepEqual([defaults.maxRetries, defaults.timeout], [2, 30_000]);
});

test('the table of an error has every property there is, and the codes listed under it are all of the library\'s own', () => {
  const { name, ...properties } = new SendOinkError('timeout', 'No answer.');

  assert.deepEqual(table('| Property | What it tells you |').map(([property]) => quoted(property)[0]).sort(), ['message', ...Object.keys(properties)].sort());
  // The one that the table leaves to the text.
  assert.ok(prose.includes(`\`error.name === '${name}'\``));

  const thrownIn = (path) => [...new Set([...read(path).matchAll(/new SendOinkError\('(\w+)'/g)].map(([, code]) => code))].sort();
  const sources = readdirSync(new URL('src/', root), { recursive: true }).filter((file) => file.endsWith('.ts'));
  const thrown = [...new Set(sources.flatMap((file) => thrownIn(`src/${file}`)))].sort();
  const declared = read('src/errors.ts').match(/type LibraryErrorCode =([^;]*);/)[1].matchAll(/\| '(\w+)'/g);
  const [, listed] = prose.match(/The library's own codes are (.*?), and those of `verifyWebhook\(\)`, which start with `webhook_`\./);

  assert.deepEqual([...declared].map(([, code]) => code).sort(), thrown);
  assert.deepEqual(quoted(listed).sort(), thrown.filter((code) => !code.startsWith('webhook_')));
  assert.deepEqual(thrownIn('src/verify-webhook.ts'), thrown.filter((code) => code.startsWith('webhook_')));
});

// The pages of the docs that it leads to. No test here can tell whether one is there: open it before you add it.
const DOCS = ['api', 'authentication', 'domains', 'errors', 'idempotency', 'inboxes', 'moving-from-resend', 'nodejs', 'react-email', 'sandbox', 'templates'];

test('every link leads to a place that is known to be there', () => {
  const repository = manifest.repository.url.replace(/^git\+|\.git$/g, '');
  const files = `${repository}/blob/main/`;
  const workflow = `${repository}/actions/workflows/test.yml`;
  const known = [
    ...['', '/docs', ...DOCS.map((name) => `/docs/${name}`), '/quickstart', '/llms.txt', '/brand/logo-light.png', '/brand/logo-dark.png'].map((path) => `https://sendoink.com${path}`),
    ...['SECURITY.md', 'CONTRIBUTING.md'].map((name) => `https://github.com/SendOink/.github/blob/main/${name}`),
    manifest.bugs.url,
    workflow,
    `${workflow}/badge.svg?branch=main`,
    `https://www.npmjs.com/package/${manifest.name}`,
    `https://img.shields.io/npm/v/${manifest.name}`,
    `https://img.shields.io/badge/license-${manifest.license}-blue`,
    'https://semver.org',
    // The headings of the page, by the names that GitHub gives them.
    ...[...page.matchAll(/^#+ (.+)$/gm)].map(([, title]) => `#${title.toLowerCase().replace(/[^\w -]/g, '').replaceAll(' ', '-')}`),
  ];
  // By its exact name: Windows and macOS would find it by another too.
  const isFile = (path) => readdirSync(new URL('.', new URL(path, root))).includes(path.split('/').at(-1));

  // What stands in code is no link. The others are Markdown's, beside their text or at the foot of the page, and HTML's.
  const text = page.replace(/`[^`\n]*`/g, '');
  const written = /\]\(([^)]*)\)|^\[[^\]]+\]: *(\S*)|\b(?:href|src|srcset)=["']?([^"'>]*)/gim;
  const links = [...text.matchAll(written)].map(([, ...forms]) => forms.find((link) => link !== undefined));

  assert.deepEqual(links.filter((link) => (link.startsWith(files) ? !isFile(link.slice(files.length)) : !known.includes(link))), []);
  // What GitHub makes a link of by itself.
  assert.deepEqual(text.match(/(?:https?:\/\/|www\.)[^\s"'<>()[\]]+/g).filter((address) => !links.includes(address)), []);
  assert.deepEqual(text.match(/[\w.+-]+@[\w.-]*\w/g).filter((address) => !['security@sendoink.com', manifest.bugs.email].includes(address)), []);
});

test('the versions of Node.js the page names are those that every change is tested on, and the oldest is the one the package asks for', () => {
  const versions = JSON.parse(read('.github/workflows/test.yml').match(/^ +node: (\[.*\])$/m)[1]);
  const oldest = Math.min(...versions);

  assert.deepEqual([...prose.matchAll(/\bNode(?:\.js)? v?(\d+(?:(?:, | and )\d+)*)/g)].map(([, list]) => list.split(/, | and /).map(Number)), [[oldest], versions]);
  assert.equal(manifest.engines.node, `>=${oldest}`);
});
