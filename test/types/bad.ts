// Mistakes that must not compile. Each is one line, under a note that fails when the line is right.
import { SendOink, verifyWebhook } from 'sendoink';
import type { ReceivedMessageWithContent, TestEmailEvent, TestEmailWithContent } from 'sendoink';
import { message, testEmail } from './good.ts';

const sendoink = new SendOink();
const email = { from: 'a@acme.com', to: 'leo@example.com', subject: 'Hi', text: 'Hi' };
// Not written where they are given, so that no check of literals helps.
const withKey = { ...email, idempotencyKey: 'order-1' };
const withTheirKey = { ...email, idempotency_key: 'order-1' };
const answer = { text: 'Hi', idempotencyKey: 'reply-1' };
const drawn = { text: 'Hi', react: {} };

// The options in the place of the key.
// @ts-expect-error
new SendOink({ apiKey: 'oink_live_...' });
// @ts-expect-error
new SendOink('oink_live_...', { baseURL: 'https://api.sendoink.com' });

// Resend's spellings, which the API refuses or would pass over.
// @ts-expect-error
sendoink.emails.send({ ...email, replyTo: 'support@acme.com' });
// @ts-expect-error
sendoink.emails.send({ ...email, scheduledAt: 'in 1 hour' });
// @ts-expect-error
sendoink.emails.send({ ...email, react: {} });
// @ts-expect-error
sendoink.emails.send({ ...email, topic_id: 'x' });
// @ts-expect-error
sendoink.emails.send({ ...email, attachments: [{ filename: 'a.pdf', content: '', contentType: 'application/pdf' }] });
// @ts-expect-error
sendoink.emails.batch([{ ...email, react: {} }]);
// @ts-expect-error
sendoink.templates.create({ name: 'a', html: '', variables: [{ key: 'A', fallbackValue: 'b' }] });

// An email with something missing, or too much.
// @ts-expect-error
sendoink.emails.send({ from: 'a@acme.com', to: 'leo@example.com', subject: 'Hi' });
// @ts-expect-error
sendoink.emails.send({ to: 'leo@example.com', subject: 'Hi', text: 'Hi' });
// @ts-expect-error
sendoink.emails.send({ from: 'a@acme.com', subject: 'Hi', text: 'Hi' });
// @ts-expect-error
sendoink.emails.send({ to: 'leo@example.com', template: { id: 'receipt' }, html: '<p>Hi</p>' });
// @ts-expect-error
sendoink.emails.send({ ...email, attachments: [{ filename: 'a.pdf' }] });
// @ts-expect-error
sendoink.emails.send({ ...email, attachments: [{ filename: 'a.pdf', content: '', path: 'https://acme.com/a.pdf' }] });
// @ts-expect-error
sendoink.emails.batch([{ ...email, attachments: [{ filename: 'a.pdf', content: '' }] }]);
// @ts-expect-error
sendoink.emails.batch({ emails: [email] });
// @ts-expect-error
sendoink.emails.send(email, { idempotency_key: 'order-1' });

// The key in the email, where nothing would read it.
// @ts-expect-error
sendoink.emails.send(withKey);
// @ts-expect-error
sendoink.emails.send(withTheirKey);
// @ts-expect-error
sendoink.emails.batch([withKey]);
// @ts-expect-error
sendoink.emails.batch([withTheirKey]);
// @ts-expect-error
sendoink.inboxes.messages.reply('inbox', 'message', answer);
// @ts-expect-error
sendoink.inboxes.messages.reply('inbox', 'message', drawn);

// A key for the calls that send, and only for them.
// @ts-expect-error
sendoink.domains.create({ name: 'acme.com' }, { idempotencyKey: 'x' });

// Values nobody has.
// @ts-expect-error
sendoink.apiKeys.create({ name: 'a', permission: 'setup' });
// @ts-expect-error
sendoink.apiKeys.create({ name: 'a', permission: 'full_access', domain_id: 'x' });
// @ts-expect-error
sendoink.webhooks.create({ endpoint: 'https://acme.com', events: ['email.levitated'] });
// @ts-expect-error
sendoink.suppressions.list({ origin: 'mood' });
// @ts-expect-error
sendoink.inboxes.messages.list('inbox', { before: 'x' });
// @ts-expect-error
sendoink.suppressions.listAll({ before: 'x' });
// @ts-expect-error
sendoink.sandbox.emails.list({ before: 'x' });
// @ts-expect-error
sendoink.sandbox.emails.listAll({ before: 'x' });
// @ts-expect-error
sendoink.sandbox.emails.list({ to: ['leo@example.com'] });
// @ts-expect-error
sendoink.sandbox.emails.list({ from: 'hello@acme.com' });
// @ts-expect-error
sendoink.sandbox.emails.list({ since: Date.now() });
// @ts-expect-error
sendoink.sandbox.emails.attachment('email', '0');
// @ts-expect-error
sendoink.inboxes.messages.attachment('inbox', 'message', '0');

// What the API never returns, put in its place in a test.
// @ts-expect-error
({ ...testEmail, test: false }) satisfies TestEmailWithContent;
// @ts-expect-error
({ ...testEmail, is_truncated: undefined }) satisfies TestEmailWithContent;
// @ts-expect-error
({ ...testEmail, is_truncated: 'no' }) satisfies TestEmailWithContent;
// @ts-expect-error
({ type: 'lost', occurred_at: '2026-12-24T12:00:00Z' }) satisfies TestEmailEvent;
// @ts-expect-error
({ type: 'sent' }) satisfies TestEmailEvent;
// @ts-expect-error
({ ...message, is_truncated: undefined }) satisfies ReceivedMessageWithContent;
// @ts-expect-error
({ ...message, is_truncated: 'no' }) satisfies ReceivedMessageWithContent;

export async function mistakes(body: { type: string }, headers: Headers): Promise<void> {
  // The body as it was parsed.
  // @ts-expect-error
  await verifyWebhook(body, headers, 'whsec_...');
  // @ts-expect-error
  await verifyWebhook('', headers);

  // Headers that are not a webhook's own.
  // @ts-expect-error
  await verifyWebhook('', { 'webhook-id': 1 }, 'whsec_...');

  // An event nobody waited for.
  // @ts-expect-error
  verifyWebhook('', headers, 'whsec_...').type;

  const event = await verifyWebhook('', headers, 'whsec_...');
  // Its data before its type was looked at.
  // @ts-expect-error
  event.data.bounce;
  // Only an email that was sent can be a test.
  // @ts-expect-error
  if (event.type === 'email.received') event.data.test;

  // A list comes without the records, a list of endpoints without their secrets, and one of test emails without what they say.
  // @ts-expect-error
  (await sendoink.domains.list()).data[0]?.records;
  // @ts-expect-error
  (await sendoink.webhooks.list()).data[0]?.signing_secret;
  // @ts-expect-error
  (await sendoink.apiKeys.list()).data[0]?.token;
  // @ts-expect-error
  (await sendoink.sandbox.emails.list()).data[0]?.text;
  // @ts-expect-error
  (await sendoink.inboxes.messages.list('inbox')).data[0]?.is_truncated;
}
