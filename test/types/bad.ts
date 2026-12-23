// Mistakes that must not compile. Each is one line, under a note that fails when the line is right.
import { SendOink, verifyWebhook } from 'sendoink';

const sendoink = new SendOink();
const email = { from: 'a@acme.com', to: 'leo@example.com', subject: 'Hi', text: 'Hi' };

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

export async function mistakes(body: { type: string }, headers: Headers): Promise<void> {
  // The body as it was parsed.
  // @ts-expect-error
  await verifyWebhook(body, headers, 'whsec_...');
  // @ts-expect-error
  await verifyWebhook('', headers);

  // An event nobody waited for.
  // @ts-expect-error
  verifyWebhook('', headers, 'whsec_...').type;

  const event = await verifyWebhook('', headers, 'whsec_...');
  // Its data before its type was looked at.
  // @ts-expect-error
  event.data.bounce;

  // A list comes without the records, and a list of endpoints without their secrets.
  // @ts-expect-error
  (await sendoink.domains.list()).data[0]?.records;
  // @ts-expect-error
  (await sendoink.webhooks.list()).data[0]?.signing_secret;
  // @ts-expect-error
  (await sendoink.apiKeys.list()).data[0]?.token;
}
