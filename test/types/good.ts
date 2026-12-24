// What people write, which has to compile.
import { SendOink, SendOinkError, verifyWebhook } from 'sendoink';
import type { ApiErrorCode, Attachment, BatchEmail, Domain, Email, FetchLike, NewEmail, Page, ReceivedAttachment, ReceivedMessage, ReceivedMessageWithContent, SendOinkErrorCode, Suppression, TestEmail, TestEmailEvent, TestEmailWithContent, WebhookEvent, WebhookEventData, WebhookEventType } from 'sendoink';

const fetchOfMine: FetchLike = (url, init) => fetch(url, init);

new SendOink();
new SendOink(undefined);
export const sendoink = new SendOink('oink_live_...', { baseUrl: 'https://api.sendoink.com', timeout: 10_000, maxRetries: 3, fetch: fetchOfMine });
new SendOink('oink_live_...', { fetch, dangerouslyAllowBrowser: true });

const email: NewEmail = {
  from: 'Acme <hello@acme.com>',
  to: ['leo@example.com', 'ana@example.com'],
  cc: 'team@example.com',
  bcc: ['log@example.com'],
  reply_to: 'support@acme.com',
  subject: 'Your receipt',
  html: '<p>Thanks.</p>',
  text: 'Thanks.',
  headers: { 'X-Entity-Ref-ID': 'order-1042' },
  tags: [{ name: 'kind', value: 'receipt' }],
  scheduled_at: new Date(),
  attachments: [
    { filename: 'a.pdf', content: new Uint8Array(3), content_type: 'application/pdf' },
    { filename: 'b.png', content: 'iVBORw0KGgo=', content_id: 'logo' },
    { filename: 'c.pdf', path: 'https://acme.com/c.pdf' },
  ],
};

const both: Attachment[] = [{ filename: 'a', content: new ArrayBuffer(1) }];
const batch: BatchEmail[] = [
  { from: 'a@acme.com', to: 'leo@example.com', subject: 'One', text: 'One' },
  { to: 'ana@example.com', template: { id: 'receipt', variables: { NAME: 'Ana', TOTAL: 42, NOTE: null } } },
];

export async function sends(): Promise<string> {
  const { id, scheduled_at } = await sendoink.emails.send(email);
  const when: string | undefined = scheduled_at;

  await sendoink.emails.send({ from: 'a@acme.com', to: 'leo@example.com', subject: 'Hi', text: 'Hi' }, { idempotencyKey: 'welcome-42', timeout: 5000, maxRetries: 0, signal: AbortSignal.timeout(1000) });
  await sendoink.emails.send({ to: 'leo@example.com', template: { id: 'receipt' }, attachments: both });

  const { data } = await sendoink.emails.batch(batch, { idempotencyKey: 'news-1' });
  await sendoink.emails.reschedule(id, { scheduled_at: 'tomorrow at 9am ET' });
  const { status } = await sendoink.emails.cancel(id);
  const canceled: 'canceled' = status;

  return [when, canceled, ...data.map((accepted) => accepted.id)].join();
}

export function waits({ status }: Email): boolean {
  switch (status) {
    case 'scheduled':
    case 'queued':
    case 'sending':
      return true;
    default:
      return false;
  }
}

export async function reads(): Promise<void> {
  const page: Page<Suppression> = await sendoink.suppressions.list({ origin: 'bounce', limit: 100 });
  page.has_more satisfies boolean;

  for await (const { email: address, origin } of sendoink.suppressions.listAll({ origin: 'complaint' })) {
    `${address} ${origin}`.trim();
  }

  const domains: Domain[] = (await sendoink.domains.list()).data;
  const { records } = await sendoink.domains.get(domains[0]!.id);
  const wrong = records.filter(({ problem }) => problem?.code === 'wrong_value');
  wrong.map(({ problem }) => problem?.message);

  await sendoink.apiKeys.create({ name: 'Store' });
  await sendoink.apiKeys.create({ name: 'Store', domain_id: domains[0]!.id });
  const { token } = await sendoink.apiKeys.create({ name: 'Admin', permission: 'full_access' });
  token.length;

  const messages: ReceivedMessage[] = [];
  for await (const message of sendoink.inboxes.messages.listAll('inbox')) messages.push(message);
  const unread: ReceivedMessage[] = messages.filter(({ is_parsed }) => !is_parsed);
  const whole = async ({ id, inbox_id }: ReceivedMessage): Promise<boolean> => {
    const message: ReceivedMessageWithContent = await sendoink.inboxes.messages.get(inbox_id, id);
    return message.is_parsed && !message.is_truncated;
  };
  await Promise.all(unread.map(whole));
  const bytes: Uint8Array = await sendoink.inboxes.messages.attachment('inbox', 'message', 0);
  new TextDecoder().decode(bytes);
  await sendoink.inboxes.messages.reply('inbox', 'message', { text: 'Hello', scheduled_at: 'in 1 hour' }, { idempotencyKey: 'reply-1' });

  await sendoink.templates.create({ name: 'Receipt', html: '<p>{{NAME}}</p>', variables: [{ key: 'NAME', fallback_value: 'you' }] });
  await sendoink.templates.update('receipt', { alias: null, text: null });
  await sendoink.webhooks.replay('webhook', { since: new Date() });
  await sendoink.webhooks.update('webhook', { status: 'disabled' });
}

export async function tests(): Promise<string | null> {
  const page: Page<TestEmail> = await sendoink.sandbox.emails.list({ to: 'leo@example.com', subject: 'receipt', since: new Date(), limit: 1, after: 'email' });
  const found: Email | undefined = page.data[0];

  for await (const { id, test, status } of sendoink.sandbox.emails.listAll({ since: '2026-12-24T12:00:00Z' })) {
    test satisfies true;
    if (status === 'bounced') (await sendoink.sandbox.emails.delete(id)) satisfies { id: string; deleted: true };
  }

  const email: TestEmailWithContent = await sendoink.sandbox.emails.get(found!.id, { timeout: 5000 });
  const files: Uint8Array[] = [await sendoink.sandbox.emails.raw(email.id)];
  for (const { index } of email.attachments) files.push(await sendoink.sandbox.emails.attachment(email.id, index));

  const { deleted } = await sendoink.sandbox.emails.clear();
  deleted satisfies number;

  // With a live key, there is no such field.
  const { test } = await sendoink.emails.get(email.id);
  const isTest: true | undefined = test;

  return isTest && !email.is_truncated && email.events.at(-1)?.type === 'delivered' ? email.text : email.html;
}

// What people put in the place of the API in tests of their own: an email with all that one may have, and one with the least.
const time = '2026-12-24T12:00:00Z';
const file: ReceivedAttachment = { index: 0, filename: 'logo.png', content_type: 'image/png', size_bytes: 48_213, content_id: 'logo', inline: true };
const content = { text: 'Thanks.', html: '<p>Thanks.</p>', is_truncated: true, attachments: [file] };
const nothing = { text: null, html: null, is_truncated: false, attachments: [] };

export const testEmail: TestEmailWithContent = {
  ...content,
  id: 'email',
  from: 'Acme <hello@acme.com>',
  to: ['leo@example.com'],
  cc: ['ana@example.com'],
  bcc: ['log@example.com'],
  reply_to: ['support@acme.com'],
  subject: 'Your receipt',
  status: 'delivered',
  tags: [{ name: 'kind', value: 'receipt' }],
  template_id: 'template',
  created_at: time,
  scheduled_at: time,
  sent_at: time,
  test: true,
  events: [{ type: 'delivered', occurred_at: time }],
};
export const plainTestEmail: TestEmailWithContent = { ...testEmail, ...nothing, cc: [], bcc: [], reply_to: [], tags: [], template_id: null, scheduled_at: null, sent_at: null, events: [] };

export const message: ReceivedMessageWithContent = {
  ...content,
  id: 'message',
  inbox_id: 'inbox',
  from: 'Leo Martins <leo@example.com>',
  to: ['support@acme.com'],
  cc: ['ana@example.com'],
  reply_to: ['leo@example.com'],
  subject: 'Re: Your receipt',
  snippet: 'Thanks.',
  message_id: '<1@example.com>',
  attachment_count: 1,
  is_spam: false,
  is_sender_verified: true,
  is_parsed: true,
  blocked_reason: null,
  size_bytes: 52_133,
  received_at: time,
  verdicts: { spam: 'pass', virus: 'pass', spf: 'none', dkim: 'unknown', dmarc: 'pass' },
};
export const messageNotKept: ReceivedMessageWithContent = { ...message, ...nothing, from: null, to: [], cc: [], reply_to: [], subject: null, snippet: null, message_id: null, attachment_count: 0, is_parsed: false, blocked_reason: 'virus', verdicts: { spam: null, virus: 'fail', spf: null, dkim: null, dmarc: null } };

export const arrived: WebhookEventData['email.received'] = {
  email_id: 'message',
  inbox_id: 'inbox',
  created_at: time,
  from: 'Leo Martins <leo@example.com>',
  to: ['support@acme.com'],
  cc: ['ana@example.com'],
  subject: 'Re: Your receipt',
  message_id: '<1@example.com>',
  is_spam: false,
  is_sender_verified: true,
  is_parsed: true,
  attachments: [file],
};
export const arrivedUnread: WebhookEventData['email.received'] = { ...arrived, from: null, to: [], cc: [], subject: null, message_id: null, is_parsed: false, attachments: [] };

// All that may happen to a test email: with one missing from the type, or one too many, this does not compile.
export const happens: Record<TestEmailEvent['type'], true> = { scheduled: true, canceled: true, sent: true, delivered: true, delivery_delayed: true, bounced: true, complained: true, failed: true, suppressed: true, opened: true, clicked: true };

export async function catches(): Promise<number | undefined> {
  try {
    await sendoink.emails.send(email);
  } catch (error) {
    if (error instanceof SendOinkError) {
      const code: SendOinkErrorCode = error.code;
      const problems: string[] | undefined = error.fields?.['to'];

      if (code === 'validation_error' && problems) return problems.length;
      if (code === 'a_code_of_next_year') return error.status;

      if (error.outcomeUnknown) {
        await sendoink.emails.send(email, { idempotencyKey: error.idempotencyKey });
      }

      return error.retryAfter;
    }
  }

  return undefined;
}

// All of the API's codes: with one missing from the type, or one too many, this does not compile.
export const codes: Record<ApiErrorCode, true> = {
  missing_api_key: true,
  invalid_api_key: true,
  invalid_setup_code: true,
  insufficient_permissions: true,
  recipient_not_allowed: true,
  sending_paused: true,
  sender_frozen: true,
  not_found: true,
  method_not_allowed: true,
  idempotency_key_reused: true,
  webhook_inactive: true,
  email_not_scheduled: true,
  suppression_locked: true,
  invalid_body: true,
  payload_too_large: true,
  validation_error: true,
  rate_limit_exceeded: true,
  daily_quota_exceeded: true,
  monthly_quota_exceeded: true,
  plan_limit_reached: true,
  internal_error: true,
  service_unavailable: true,
  http_error: true,
};

export async function receives(request: Request): Promise<string | null> {
  const event = await verifyWebhook(await request.text(), request.headers, 'whsec_...');
  const id: string = event.id;

  if (id === 'seen') return null;

  switch (event.type) {
    case 'email.bounced':
      return event.data.bounce.message;
    case 'email.opened':
      return event.data.open.userAgent;
    case 'email.clicked':
      return event.data.click.link;
    case 'email.failed':
      return event.data.failed.reason;
    case 'email.received':
      return event.data.attachments[0]?.filename ?? event.data.inbox_id;
    case 'domain.updated':
      return event.data.records[0]?.status ?? null;
    case 'suppression.added':
      return event.data.origin;
    default:
      return event.type;
  }
}

export const about = (event: Extract<WebhookEvent, { type: 'email.sent' }>): WebhookEventData['email.sent'] => event.data;

// Any event may be cut short, and any about an email that was sent may be of a test. Most are neither, as this one.
type AboutSentEmail = Exclude<Extract<WebhookEventType, `email.${string}`>, 'email.received'>;
export const usual: WebhookEventData[AboutSentEmail] = { email_id: 'email', created_at: '2026-12-24T12:00:00.000Z', from: 'a@acme.com', to: ['leo@example.com'], subject: 'Hi', tags: {} };
export const isCut = ({ data }: WebhookEvent): true | undefined => data.is_truncated;
export const isTest = (data: WebhookEventData[AboutSentEmail]): true | undefined => data.test;
export const isRead = ({ is_parsed, is_truncated }: WebhookEventData['email.received']): boolean => is_parsed && !is_truncated;

// As Express and Node have them.
export const fromNode = (body: string, headers: { [name: string]: string | string[] | undefined }): Promise<WebhookEvent> => verifyWebhook(body, headers, 'whsec_...');
