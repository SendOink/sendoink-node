// The examples of the README that would cost most if they were wrong, run as they are written.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as library from 'sendoink';
import { fakeApi, ID } from './fake-api.mjs';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const AsyncFunction = (async () => {}).constructor;

/** The example that has a text in it, without its imports, its exports and its types. */
function example(text) {
  const found = [...readme.matchAll(/^```ts\n([\s\S]*?)^```$/gm)].map(([, code]) => code).filter((code) => code.includes(text));

  assert.equal(found.length, 1, text);

  return found[0].replace(/^import .*$/gm, '').replace(/^export /gm, '').replace('(request: Request): Promise<Response>', '(request)').replace('SECRET!', 'SECRET');
}

test('the inbox example, run every day, answers each email once and passes over none', async (t) => {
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
    // Two answers to what was answered, one of them a program's; no subject at all; and words that only end like "re:".
    subject: index % 10 in ANSWERS ? ANSWERS[index % 10] : 'Share: hours of the store: Sunday',
  }));
  const answered = [];
  const keys = new Map();
  let pages = 0;

  // As the API does it: newest first, two a page, and a key forgotten with its email after 30 days.
  const api = await fakeApi(t, (response, { method, url, headers }) => {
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

  const run = new AsyncFunction('sendoink', 'Date', example('inboxes.messages.reply('));
  const client = api.client();

  for (let day = 0; day < 110; day++) {
    // Never at the same minute: each run is up to nine minutes further from the last than a day.
    now = start + day * DAY + ((day * 7) % 10) * MINUTE;
    pages = 0;
    await run(client, Clock);
    assert.ok(pages <= 4, `${pages} pages on day ${day}: it goes on past what is old`);
  }

  const isAnswer = ({ subject }) => subject === 'RE: Hello' || subject === 'Automatic reply: Re: Hello';
  const expected = received.filter((message) => !message.is_spam && message.is_sender_verified && !isAnswer(message)).map(({ id }) => `/inboxes/one/messages/${id}/reply`);

  assert.deepEqual(answered.filter((path) => path.startsWith('/inboxes/one/')), expected);
  assert.deepEqual(answered.filter((path) => path.startsWith('/inboxes/two/')), ['/inboxes/two/messages/other/reply'], 'what is old in one inbox ends the others');
});

test('the webhook example tells a forgery from a mistake of its own server', async () => {
  const key = Buffer.alloc(32, 7);
  const secret = `whsec_${key.toString('base64')}`;
  const body = '{"type":"email.bounced","created_at":"x","data":{"recipients":["leo@example.com"],"bounce":{"message":"No such user"}}}';
  const answer = async (SENDOINK_WEBHOOK_SECRET, sent) => {
    const at = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', key).update(`msg_1.${at}.${body}`).digest('base64');
    const logged = [];
    const tools = { ...library, console: { log: (...args) => logged.push(...args), error: (...args) => logged.push(...args) }, process: { env: { SENDOINK_WEBHOOK_SECRET } } };
    const POST = await new AsyncFunction(...Object.keys(tools), `${example('export async function POST')}; return POST;`)(...Object.values(tools));
    const request = new Request('https://acme.com/hooks', { method: 'POST', body: sent, headers: { 'webhook-id': 'msg_1', 'webhook-timestamp': at, 'webhook-signature': `v1,${signature}` } });

    return [(await POST(request)).status, logged];
  };

  assert.deepEqual(await answer(secret, body), [204, [['leo@example.com'], 'No such user']]);
  assert.deepEqual(await answer(secret, `${body} `), [401, ['webhook_signature_invalid']]);
  assert.deepEqual(await answer(undefined, body), [500, ['webhook_secret_invalid']]);
  assert.deepEqual(await answer('not a secret', body), [500, ['webhook_secret_invalid']]);
});
