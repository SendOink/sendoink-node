import { path } from '../encoding.js';
import { refused } from '../errors.js';
import { sendable, type Misplaced } from '../sendable.js';
import type { RequestOptions, SendOptions, Transport } from '../transport.js';

/** An address, or a list of them: `leo@example.com` or `Leo Martins <leo@example.com>`. */
export type Addresses = string | readonly string[];

export interface Tag {
  /** Letters, digits, `_` and `-`. */
  name: string;
  /** Letters, digits, `_` and `-`. */
  value: string;
}

interface AttachmentFields {
  filename: string;
  /** Taken from the filename when left out. */
  content_type?: string;
  /** For an image in the HTML: `<img src="cid:logo">` shows the attachment whose `content_id` is `logo`. */
  content_id?: string;
  /** Resend's spelling: write `content_type`. */
  contentType?: never;
  /** Resend's spelling: write `content_id`. */
  contentId?: never;
}

/** A file with its content: bytes, or text that is already in base64. */
export interface AttachedFile extends AttachmentFields {
  content: string | Uint8Array | ArrayBuffer;
  path?: never;
}

/** A file at a public `https://` URL, which SendOink downloads while the call waits. */
export interface LinkedFile extends AttachmentFields {
  path: string;
  content?: never;
}

export type Attachment = AttachedFile | LinkedFile;

/** The content: `html`, `text` or both. Without `text`, SendOink makes it from the HTML. */
export type EmailBody = { html: string; text?: string } | { html?: string; text: string };

/** A `Date`, an ISO 8601 time with its time zone, or words such as `in 2 hours` or `tomorrow at 9am ET`. */
export type ScheduledTime = Date | string;

interface EmailFields extends Misplaced {
  /** Up to 50 recipients, counting `to`, `cc` and `bcc` together. */
  to: Addresses;
  cc?: Addresses;
  bcc?: Addresses;
  reply_to?: Addresses;
  /** Headers of your own, such as `{ 'X-Entity-Ref-ID': 'order-1042' }`. */
  headers?: Record<string, string>;
  /** Labels of your own, which come with every webhook about the email. */
  tags?: readonly Tag[];
  /** When to send the email, up to 30 days ahead. Right away when left out. */
  scheduled_at?: ScheduledTime;
}

/** An email with its own sender, subject and content. */
export type WrittenEmail = EmailFields &
  EmailBody & {
    /** The sender, such as `Acme <hello@acme.com>`: on a verified domain of your team, or one of your team's inboxes. */
    from: string;
    subject: string;
    template?: never;
  };

/** An email made from a published template. */
export type TemplatedEmail = EmailFields & {
  template: {
    /** The id or the alias of the template. */
    id: string;
    /** A value for each variable of the template. `null` stands for the variable's fallback value. */
    variables?: Record<string, string | number | null>;
  };
  /** The template's own when left out. */
  from?: string;
  /** The template's own when left out. */
  subject?: string;
  html?: never;
  text?: never;
};

/** An email in a batch. A batch takes no attachments. */
export type BatchEmail = (WrittenEmail | TemplatedEmail) & { attachments?: never };

export type NewEmail = (WrittenEmail | TemplatedEmail) & { attachments?: readonly Attachment[] };

/** An email that the API accepted. Accepted does not mean delivered: `emails.get()` and webhooks tell you what happened. */
export interface AcceptedEmail {
  id: string;
  /** When it will be sent, if it is scheduled. */
  scheduled_at?: string;
}

export type EmailStatus =
  | 'scheduled'
  | 'queued'
  | 'sending'
  | 'sent'
  | 'delivery_delayed'
  | 'delivered'
  | 'bounced'
  | 'complained'
  | 'failed'
  | 'suppressed'
  | 'canceled';

/** An email that you sent, and where it stands. Its content is never returned. */
export interface Email {
  id: string;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  reply_to: string[];
  subject: string;
  status: EmailStatus;
  tags: Tag[];
  /** The template it was made from, if any. */
  template_id: string | null;
  created_at: string;
  /** When a scheduled email will be sent, or was. `null` for one that was sent right away. */
  scheduled_at: string | null;
  sent_at: string | null;
  /** `true` for an email sent with a test key, which nobody received. No other email has this field. */
  test?: true;
}

export interface RescheduledEmail {
  id: string;
  status: 'scheduled';
  scheduled_at: string;
}

export interface CanceledEmail {
  id: string;
  status: 'canceled';
  scheduled_at: string;
}

export class Emails {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /** Sends an email, now or at `scheduled_at`. */
  async send(email: NewEmail, options?: SendOptions): Promise<AcceptedEmail> {
    return this.#transport.send(() => ({ path: '/emails', body: sendable(email, 'emails.send(email, { idempotencyKey })'), answer: 'id' }), options);
  }

  /** Sends up to 100 emails: either all of them are accepted, or none is. The ids are in the order of the list. */
  async batch(emails: readonly BatchEmail[], options?: SendOptions): Promise<{ data: AcceptedEmail[] }> {
    return this.#transport.send(() => {
      if (!Array.isArray(emails)) {
        throw refused('Expected a list of emails: [{ from, to, subject, html }, ...].');
      }

      return { path: '/emails/batch', body: emails.map((email) => sendable(email, 'emails.batch(emails, { idempotencyKey }), one key for all of them')), answer: 'list' };
    }, options);
  }

  /** Returns an email and where it stands. */
  async get(id: string, options?: RequestOptions): Promise<Email> {
    return this.#transport.request({ method: 'GET', path: path`/emails/${id}`, answer: 'id', repeatable: true }, options);
  }

  /** Moves a scheduled email to another time. */
  async reschedule(id: string, to: { scheduled_at: ScheduledTime }, options?: RequestOptions): Promise<RescheduledEmail> {
    return this.#transport.request({ method: 'PATCH', path: path`/emails/${id}`, body: to, answer: 'id', repeatable: true }, options);
  }

  /** Cancels a scheduled email for good. Canceling it again returns the same. */
  async cancel(id: string, options?: RequestOptions): Promise<CanceledEmail> {
    return this.#transport.request({ method: 'POST', path: path`/emails/${id}/cancel`, answer: 'id', repeatable: true }, options);
  }
}
