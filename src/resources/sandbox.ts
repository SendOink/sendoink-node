import { path, query } from '../encoding.js';
import { everyItem, type Page, type PageQuery } from '../pages.js';
import type { RequestOptions, Transport } from '../transport.js';
import type { Email } from './emails.js';
import type { ReceivedAttachment } from './inboxes.js';

/** An email sent with a test key, as lists have it. It went to nobody: `status` is what would have become of it. */
export interface TestEmail extends Email {
  test: true;
}

export interface TestEmailEvent {
  type: 'scheduled' | 'canceled' | 'sent' | 'delivered' | 'delivery_delayed' | 'bounced' | 'complained' | 'failed' | 'suppressed' | 'opened' | 'clicked';
  occurred_at: string;
}

/** A test email with its content. */
export interface TestEmailWithContent extends TestEmail {
  text: string | null;
  html: string | null;
  /** Whether `text` or `html` has only its first 2 MB here. `raw()` has the whole email. */
  is_truncated: boolean;
  attachments: ReceivedAttachment[];
  /** What would have happened to it, oldest first. The recipient decides: an email to `bounced@sandbox.sendoink.com` bounces. */
  events: TestEmailEvent[];
}

export interface TestEmailQuery extends Omit<PageQuery, 'before'> {
  /** Only those to this address, in To, Cc or Bcc. */
  to?: string;
  /** Only those with this text in the subject, in upper or lower case. */
  subject?: string;
  /** Only those created at this time or later: a Date, or an ISO 8601 text with its zone. */
  since?: Date | string;
}

export class SandboxEmails {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /** Lists the test emails, newest first, a page at a time. */
  async list(page?: TestEmailQuery, options?: RequestOptions): Promise<Page<TestEmail>> {
    return this.#transport.request({ method: 'GET', path: `/sandbox/emails${query(page, ['to', 'subject', 'since', 'limit', 'after'])}`, answer: 'page', repeatable: true }, options);
  }

  /** Every test email, page after page. */
  listAll(page?: TestEmailQuery, options?: RequestOptions): AsyncGenerator<TestEmail, void, undefined> {
    return everyItem(page, (query) => this.list(query, options));
  }

  /** Reads one test email: its text, HTML, attachments and events. */
  async get(id: string, options?: RequestOptions): Promise<TestEmailWithContent> {
    return this.#transport.request({ method: 'GET', path: path`/sandbox/emails/${id}`, answer: 'id', repeatable: true }, options);
  }

  /** Downloads the whole email as it would have been sent (RFC 5322). */
  async raw(id: string, options?: RequestOptions): Promise<Uint8Array> {
    return this.#transport.request({ method: 'GET', path: path`/sandbox/emails/${id}/raw`, answer: 'bytes', repeatable: true }, options);
  }

  /** Downloads one attachment, by its `index` in the email. */
  async attachment(id: string, index: number, options?: RequestOptions): Promise<Uint8Array> {
    return this.#transport.request({ method: 'GET', path: path`/sandbox/emails/${id}/attachments/${index}`, answer: 'bytes', repeatable: true }, options);
  }

  /** Deletes a test email for good. */
  async delete(id: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/sandbox/emails/${id}`, answer: 'id', repeatable: true }, options);
  }

  /** Deletes every test email for good, and returns how many there were. */
  async clear(options?: RequestOptions): Promise<{ deleted: number }> {
    // Never tried again in the dark: the second try would delete what arrived in between, which nobody saw.
    return this.#transport.request({ method: 'DELETE', path: '/sandbox/emails', answer: 'object', repeatable: false }, options);
  }
}

export class Sandbox {
  /** The emails sent with a test key, for your tests to read. Reading them takes a test key, or one with full access. */
  readonly emails: SandboxEmails;

  constructor(transport: Transport) {
    this.emails = new SandboxEmails(transport);
  }
}
