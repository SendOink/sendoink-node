// The library against a real API. Never run by `npm test`: it sends emails to @example.com, and makes and deletes things.
//
//   SENDOINK_LIVE_URL           where the API is
//   SENDOINK_LIVE_KEY           a key with full access
//   SENDOINK_LIVE_SENDING_KEY   a key with sending access
//   SENDOINK_LIVE_FROM          a sender on a verified domain
//   SENDOINK_LIVE_INBOX         an inbox with two emails or more, from a verified sender, the newest with an attachment
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SendOink } from 'sendoink';
import { rejection } from '../fake-api.mjs';

const { SENDOINK_LIVE_URL: baseUrl, SENDOINK_LIVE_KEY: key, SENDOINK_LIVE_SENDING_KEY: sendingKey, SENDOINK_LIVE_FROM: from, SENDOINK_LIVE_INBOX: inboxId } = process.env;
const missing = !baseUrl || !key || !sendingKey || !from || !inboxId;
const NOBODY = '019b4f0a-7c1e-7d3a-9f52-3b8e6a4c2d10';
const unique = Math.random().toString(36).slice(2, 10);

describe('the real API', { skip: missing && 'its settings are not in the environment' }, () => {
  // A computer at work takes its time, and a try that ran out would count as one of the answers lost below.
  const timeout = 120_000;
  const sendoink = missing ? undefined : new SendOink(key, { baseUrl, timeout });
  const sender = missing ? undefined : new SendOink(sendingKey, { baseUrl, timeout });
  const email = { from, to: 'leo@example.com', subject: 'Olá, Leo 🐷', html: '<p>Hello, <b>Leo</b>.</p>' };

  /** A client whose first answers never arrive: the API did what it was asked, and nobody heard. */
  const deaf = (client, times = 1) => {
    const lost = [];
    const fetchAndLose = async (url, init) => {
      const response = await fetch(url, init);

      if (lost.length < times) {
        lost.push(await response.json());
        throw new TypeError('The connection was cut.');
      }

      return response;
    };

    return { lost, client: new SendOink(client, { baseUrl, timeout, fetch: fetchAndLose }) };
  };

  const code = async (promise) => (await rejection(promise)).code;

  test('an email whose answer was lost is sent once', async () => {
    const { client, lost } = deaf(sendingKey, 2);
    const { id } = await client.emails.send(email);

    assert.deepEqual(lost, [{ id }, { id }]);

    const sent = await sendoink.emails.get(id);
    assert.deepEqual([sent.from, sent.to, sent.subject, sent.scheduled_at], [from, ['leo@example.com'], email.subject, null]);
  });

  test('so are a batch, a scheduled email and a reply', async () => {
    const batch = deaf(sendingKey);
    const answer = await batch.client.emails.batch([email, { ...email, scheduled_at: 'in 3 hours' }]);
    assert.deepEqual(batch.lost, [answer]);
    assert.equal(answer.data.length, 2);
    assert.match(answer.data[1].scheduled_at, /^\d{4}-.*Z$/);

    const scheduled = deaf(sendingKey);
    const later = await scheduled.client.emails.send({ ...email, scheduled_at: 'in 2 hours' });
    assert.deepEqual(scheduled.lost, [later]);

    const [{ id }] = (await sendoink.inboxes.messages.list(inboxId, { limit: 1 })).data;
    const reply = deaf(key);
    assert.deepEqual([await reply.client.inboxes.messages.reply(inboxId, id, { text: 'We are on it.' })], reply.lost);

    for (const each of [...answer.data, later]) {
      if (each.scheduled_at) await sender.emails.cancel(each.id);
    }
  });

  test('the key of an error finds the email that left before it', async () => {
    const answers = [];
    const unlucky = new SendOink(sendingKey, {
      baseUrl,
      timeout,
      fetch: async (url, init) => {
        if (answers.length > 0) {
          return Response.json({ error: { code: 'rate_limit_exceeded', message: 'Too many.' } }, { status: 429, headers: { 'Retry-After': '0' } });
        }

        answers.push(await (await fetch(url, init)).json());
        throw new TypeError('The connection was cut.');
      },
    });

    const error = await rejection(unlucky.emails.send(email));
    assert.deepEqual([error.code, error.outcomeUnknown], ['rate_limit_exceeded', true]);
    assert.deepEqual([await sender.emails.send(email, { idempotencyKey: error.idempotencyKey })], answers);

    // One refused before anything was done is known not to have left.
    const refused = await rejection(sender.emails.send({ ...email, to: 'nobody' }));
    assert.deepEqual([refused.code, refused.outcomeUnknown], ['validation_error', false]);
    assert.ok(refused.idempotencyKey);
  });

  test('two calls are two emails, and the same key is one', async () => {
    const [first, second] = [await sender.emails.send(email), await sender.emails.send(email)];
    assert.notEqual(first.id, second.id);

    const idempotencyKey = `live-${unique}`;
    const once = await sender.emails.send(email, { idempotencyKey });
    assert.deepEqual(await sender.emails.send(email, { idempotencyKey }), once);

    const error = await rejection(sender.emails.send({ ...email, subject: 'Another' }, { idempotencyKey }));
    assert.equal(error.code, 'idempotency_key_reused');
    assert.equal(error.status, 409);
    assert.equal(error.idempotencyKey, idempotencyKey);
  });

  test('an email with everything in it', async () => {
    const when = new Date(Date.now() + 86_400_000);
    when.setMilliseconds(0);

    const { id, scheduled_at } = await sender.emails.send({
      ...email,
      to: ['leo@example.com', 'Ana <ana@example.com>'],
      cc: 'cc@example.com',
      bcc: ['bcc@example.com'],
      reply_to: 'support@example.com',
      text: 'Hello.',
      headers: { 'X-Entity-Ref-ID': unique },
      tags: [{ name: 'kind', value: 'live' }],
      scheduled_at: when,
      attachments: [
        { filename: 'bytes.bin', content: Uint8Array.from({ length: 256 }, (_, index) => index) },
        { filename: 'a.txt', content: Buffer.from('text'), content_type: 'text/plain' },
        { filename: 'logo.png', content: 'iVBORw0KGgo=', content_id: 'logo' },
      ],
    });

    assert.equal(new Date(scheduled_at).getTime(), when.getTime());

    const found = await sendoink.emails.get(id);
    assert.deepEqual([found.status, found.cc, found.bcc, found.reply_to, found.tags], ['scheduled', ['cc@example.com'], ['bcc@example.com'], ['support@example.com'], [{ name: 'kind', value: 'live' }]]);

    const moved = await sender.emails.reschedule(id, { scheduled_at: new Date(when.getTime() + 3_600_000) });
    assert.equal(new Date(moved.scheduled_at).getTime(), when.getTime() + 3_600_000);

    assert.equal((await sender.emails.cancel(id)).status, 'canceled');
    assert.equal((await sender.emails.cancel(id)).status, 'canceled');
    assert.equal(await code(sender.emails.reschedule(id, { scheduled_at: 'in 2 hours' })), 'email_not_scheduled');
  });

  test('what the API refuses is told by its code and its fields', async () => {
    const invalid = await rejection(sender.emails.send({ from, to: 'not an address', html: 'x', replyTo: 'a@example.com' }));
    assert.equal(invalid.code, 'validation_error');
    assert.equal(invalid.status, 422);
    assert.deepEqual(Object.keys(invalid.fields).sort(), ['replyTo', 'subject', 'to.0']);
    assert.ok(Object.values(invalid.fields).every((problems) => Array.isArray(problems) && problems.every((problem) => typeof problem === 'string')));

    assert.equal(await code(sender.emails.get(NOBODY)), 'insufficient_permissions');
    assert.equal(await code(sendoink.emails.get(NOBODY)), 'not_found');
    assert.equal(await code(sendoink.emails.get('../domains')), 'not_found');
    assert.equal(await code(new SendOink(`${key.slice(0, -1)}${key.endsWith('0') ? '1' : '0'}`, { baseUrl }).domains.list()), 'invalid_api_key');
    assert.equal(await code(sendoink.webhooks.create({ endpoint: 'http://127.0.0.1', events: ['email.sent'] })), 'validation_error');
    assert.equal(await code(sendoink.apiKeys.list({ limit: 101 })), 'validation_error');
    assert.equal(await code(sendoink.suppressions.list({ after: NOBODY, before: NOBODY })), 'validation_error');
  });

  test('domains', async () => {
    const domain = await sendoink.domains.create({ name: `${unique}.example.org`, return_path: 'mail' });
    assert.equal(domain.status, 'not_started');
    assert.deepEqual(domain.records.map(({ purpose }) => purpose).sort(), ['dkim', 'dmarc', 'return_path']);

    assert.ok((await sendoink.domains.list()).data.some(({ id }) => id === domain.id));
    assert.equal((await sendoink.domains.get(domain.id)).return_path, 'mail');
    assert.equal((await sendoink.domains.update(domain.id, { open_tracking: true })).open_tracking, true);
    assert.equal((await sendoink.domains.verify(domain.id)).id, domain.id);
    assert.equal(typeof (await sendoink.domains.connectLink(domain.id)).supported, 'boolean');
    assert.deepEqual(await sendoink.domains.delete(domain.id), { id: domain.id, deleted: true });
    assert.equal(await code(sendoink.domains.delete(domain.id)), 'not_found');
  });

  test('API keys', async () => {
    const made = await sendoink.apiKeys.create({ name: `Live ${unique}` });
    assert.equal(made.permission, 'sending_access');
    assert.ok(made.token.startsWith(made.token_start));

    const client = new SendOink(made.token, { baseUrl });
    assert.ok((await client.emails.send(email)).id);

    const pages = [];
    for await (const { id } of sendoink.apiKeys.listAll({ limit: 1 })) pages.push(id);
    assert.ok(pages.length >= 3);
    assert.equal(new Set(pages).size, pages.length);
    assert.deepEqual(pages, (await sendoink.apiKeys.list({ limit: 100 })).data.map(({ id }) => id));

    assert.deepEqual(await sendoink.apiKeys.revoke(made.id), { id: made.id, revoked: true });
    assert.equal(await code(client.emails.send(email)), 'invalid_api_key');
  });

  test('webhooks', async () => {
    const events = ['email.sent', 'email.bounced'];
    const webhook = await sendoink.webhooks.create({ endpoint: `https://example.com/${unique}`, events });
    assert.match(webhook.signing_secret, /^whsec_/);

    assert.deepEqual((await sendoink.webhooks.list()).data.find(({ id }) => id === webhook.id).events, events);
    assert.equal((await sendoink.webhooks.get(webhook.id)).signing_secret, webhook.signing_secret);
    assert.notEqual((await sendoink.webhooks.rotateSecret(webhook.id)).signing_secret, webhook.signing_secret);
    assert.deepEqual(await sendoink.webhooks.replay(webhook.id), { replayed: 0, has_more: false });
    assert.deepEqual(await sendoink.webhooks.replay(webhook.id, { since: new Date(Date.now() - 3_600_000) }), { replayed: 0, has_more: false });
    assert.equal((await sendoink.webhooks.update(webhook.id, { status: 'disabled' })).status, 'disabled');
    assert.equal(await code(sendoink.webhooks.replay(webhook.id)), 'webhook_inactive');
    assert.deepEqual(await sendoink.webhooks.delete(webhook.id), { id: webhook.id, deleted: true });
  });

  test('suppressions, by id and by address', async () => {
    const address = `leo+${unique}@example.com`;
    const added = await sendoink.suppressions.create({ email: address });
    assert.deepEqual([added.email, added.origin], [address, 'manual']);
    assert.deepEqual(await sendoink.suppressions.create({ email: address.toUpperCase() }), added);
    assert.deepEqual(await sendoink.suppressions.get(address), added);
    assert.deepEqual(await sendoink.suppressions.get(added.id), added);

    await sendoink.suppressions.create({ email: `ana+${unique}@example.com` });
    const all = [];
    for await (const item of sendoink.suppressions.listAll({ origin: 'manual', limit: 1 })) all.push(item.email);
    assert.deepEqual(all.slice(0, 2), [`ana+${unique}@example.com`, address]);

    assert.deepEqual(await sendoink.suppressions.delete(address), { id: added.id, deleted: true });
    assert.equal(await code(sendoink.suppressions.get(address)), 'not_found');
    await sendoink.suppressions.delete(`ana+${unique}@example.com`);
  });

  test('templates, and an email made from one', async () => {
    const template = await sendoink.templates.create({ name: 'Live', from, subject: 'Hello, {{NAME}}', html: '<p>{{NAME}}: {{TOTAL}}</p>', variables: [{ key: 'NAME', fallback_value: 'you' }, { key: 'TOTAL', type: 'number' }] });
    const alias = `live-${unique}`;
    assert.equal(template.status, 'draft');
    assert.equal(await code(sender.emails.send({ to: 'leo@example.com', template: { id: template.id, variables: { TOTAL: 1 } } })), 'validation_error');

    assert.equal((await sendoink.templates.update(template.id, { alias, reply_to: 'support@example.com' })).alias, alias);
    assert.equal((await sendoink.templates.publish(alias)).status, 'published');
    assert.equal((await sendoink.templates.get(alias)).id, template.id);

    const { id } = await sender.emails.send({ to: 'leo@example.com', template: { id: alias, variables: { NAME: null, TOTAL: 42 } } });
    const sent = await sendoink.emails.get(id);
    assert.deepEqual([sent.subject, sent.template_id], ['Hello, you', template.id]);

    const copy = await sendoink.templates.duplicate(alias);
    assert.equal(copy.alias, null);
    const names = [];
    for await (const item of sendoink.templates.listAll({ limit: 1 })) names.push(item.id);
    assert.deepEqual(names.slice(0, 2), [copy.id, template.id]);

    assert.deepEqual(await sendoink.templates.delete(copy.id), { id: copy.id, deleted: true });
    assert.deepEqual(await sendoink.templates.delete(alias), { id: template.id, deleted: true });
  });

  test('inboxes, and the mail in one', async () => {
    const inbox = await sendoink.inboxes.create({ username: `live-${unique}`, display_name: 'Live' });
    assert.ok(inbox.address.startsWith(`live-${unique}@`));
    assert.deepEqual(await sendoink.inboxes.get(inbox.id), inbox);
    assert.ok((await sendoink.inboxes.list()).data.some(({ id }) => id === inbox.id));
    assert.deepEqual(await sendoink.inboxes.delete(inbox.id), { id: inbox.id, deleted: true });

    const { messages } = sendoink.inboxes;
    const all = [];
    for await (const message of messages.listAll(inboxId, { limit: 1 })) all.push(message);
    assert.ok(all.length >= 2);
    assert.deepEqual((await messages.list(inboxId)).data, all);

    const message = await messages.get(inboxId, all[0].id);
    const [file] = message.attachments;
    const bytes = await messages.attachment(inboxId, message.id, file.index);
    assert.ok(bytes instanceof Uint8Array);
    assert.equal(bytes.length, file.size_bytes);
    assert.match(new TextDecoder().decode(await messages.raw(inboxId, message.id)), /^(?:[\w-]+:.*\r\n)/);
    assert.equal(await code(messages.attachment(inboxId, message.id, 99)), 'not_found');

    const last = all.at(-1);
    assert.deepEqual(await messages.delete(inboxId, last.id), { id: last.id, deleted: true });
    assert.equal(await code(messages.get(inboxId, last.id)), 'not_found');
  });
});
