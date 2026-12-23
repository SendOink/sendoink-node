import { path } from '../encoding.js';
import { refused } from '../errors.js';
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
  /** For an image the HTML shows with `cid:` and this id. */
  content_id?: string;
  /** Resend's spelling: write `content_type`. */
  contentType?: never;
  /** Resend's spelling: write `content_id`. */
  contentId?: never;
}

/** A file with its content: bytes, or a text already in base64. */
export interface AttachedFile extends AttachmentFields {
  content: string | Uint8Array | ArrayBuffer;
  path?: never;
}

/** A file by its public `https://` address, which SendOink fetches while the call waits. */
export interface LinkedFile extends AttachmentFields {
  path: string;
  content?: never;
}

export type Attachment = AttachedFile | LinkedFile;

/** What it says: `html`, `text` or both. SendOink writes the text from the HTML when there is none. */
export type EmailBody = { html: string; text?: string } | { html?: string; text: string };

/** A Date, an ISO 8601 text with its zone, or words such as `in 2 hours` or `tomorrow at 9am ET`. */
export type ScheduledTime = Date | string;

interface EmailFields {
  /** Up to 50 recipients, To, Cc and Bcc together. */
  to: Addresses;
  cc?: Addresses;
  bcc?: Addresses;
  reply_to?: Addresses;
  /** Headers of your own, such as `{ 'X-Entity-Ref-ID': 'order-1042' }`. */
  headers?: Record<string, string>;
  /** Labels that come back in every webhook about the email. */
  tags?: readonly Tag[];
  /** When to send it, up to 30 days ahead. At once when left out. */
  scheduled_at?: ScheduledTime;
  /** Resend's spelling: write `reply_to`. */
  replyTo?: never;
  /** Resend's spelling: write `scheduled_at`. */
  scheduledAt?: never;
  /** Resend's library turns a component into HTML. Here, render it yourself and pass `html`. */
  react?: never;
}

/** An email that says everything itself. */
export type WrittenEmail = EmailFields &
  EmailBody & {
    /** `Acme <hello@acme.com>`, on a verified domain of your team, or one of its inboxes. */
    from: string;
    subject: string;
    template?: never;
  };

/** An email made from a published template. */
export type TemplatedEmail = EmailFields & {
  template: {
    /** The template's id or its alias. */
    id: string;
    /** A value for each variable. null asks for its fallback. */
    variables?: Record<string, string | number | null>;
  };
  /** The template's when left out. */
  from?: string;
  /** The template's when left out. */
  subject?: string;
  html?: never;
  text?: never;
};

/** An email of a batch, which takes no attachments. */
export type BatchEmail = (WrittenEmail | TemplatedEmail) & { attachments?: never };

export type NewEmail = (WrittenEmail | TemplatedEmail) & { attachments?: readonly Attachment[] };

/** An email the API accepted. Accepted is not delivered: follow it with `emails.get()` or webhooks. */
export interface AcceptedEmail {
  id: string;
  /** When it goes out, for a scheduled one. */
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

/** An email you sent and where it stands, never what it says. */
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
  /** The template it was made from. */
  template_id: string | null;
  created_at: string;
  /** When it goes out, or went. null for one sent at once. */
  scheduled_at: string | null;
  sent_at: string | null;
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
    refuseReact(email);

    return this.#transport.request({ method: 'POST', path: '/emails', body: email, answer: 'id', repeatable: true, sends: true }, options);
  }

  /** Sends up to 100 emails, all of them or none. The ids come in the order of the list. */
  async batch(emails: readonly BatchEmail[], options?: SendOptions): Promise<{ data: AcceptedEmail[] }> {
    if (Array.isArray(emails)) {
      emails.forEach(refuseReact);
    }

    return this.#transport.request({ method: 'POST', path: '/emails/batch', body: emails, answer: 'list', repeatable: true, sends: true }, options);
  }

  /** Reads where an email stands. */
  async get(id: string, options?: RequestOptions): Promise<Email> {
    return this.#transport.request({ method: 'GET', path: path`/emails/${id}`, answer: 'id', repeatable: true }, options);
  }

  /** Moves a scheduled email to another time. */
  async reschedule(id: string, to: { scheduled_at: ScheduledTime }, options?: RequestOptions): Promise<RescheduledEmail> {
    return this.#transport.request({ method: 'PATCH', path: path`/emails/${id}`, body: to, answer: 'id', repeatable: true }, options);
  }

  /** Cancels a scheduled email, for good. Canceling it twice gives the same answer. */
  async cancel(id: string, options?: RequestOptions): Promise<CanceledEmail> {
    return this.#transport.request({ method: 'POST', path: path`/emails/${id}/cancel`, answer: 'id', repeatable: true }, options);
  }
}

/**
 * The API passes over a field it does not know: beside html or text, a component would be lost and nobody would hear.
 */
function refuseReact(email: unknown): void {
  if (typeof email === 'object' && email !== null && 'react' in email && email.react !== undefined) {
    throw refused('This library does not render React. Render the component to HTML, and pass it in html.');
  }
}
