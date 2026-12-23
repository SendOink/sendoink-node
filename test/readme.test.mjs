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

test('the inbox example run twice answers each email once', async (t) => {
  const messages = [1, 2, 3, 4].map((number) => ({ id: `message-${number}`, is_spam: number === 3, is_sender_verified: number !== 4 }));
  const api = await fakeApi(t, (response, { method, url }) => {
    response.end(JSON.stringify(method === 'POST' ? { id: ID } : { data: url === '/inboxes' ? [{ id: 'inbox' }] : messages, has_more: false }));
  });
  const run = new AsyncFunction('sendoink', example('inboxes.messages.reply('));

  await run(api.client());
  await run(api.client());

  const replies = api.requests.filter(({ method }) => method === 'POST').map(({ url, headers }) => [url, headers['idempotency-key']]);

  assert.deepEqual(replies.slice(0, 2), [
    ['/inboxes/inbox/messages/message-1/reply', 'reply-message-1'],
    ['/inboxes/inbox/messages/message-2/reply', 'reply-message-2'],
  ]);
  assert.deepEqual(replies.slice(2), replies.slice(0, 2));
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
