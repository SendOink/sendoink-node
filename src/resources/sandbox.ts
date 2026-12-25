import { digits, path, query } from '../encoding.js';
import { refused } from '../errors.js';
import { everyItem, type Page, type PageQuery } from '../pages.js';
import type { RequestOptions, Transport } from '../transport.js';
import type { Email } from './emails.js';
import type { ReceivedAttachment } from './inboxes.js';

/** An email sent with a test key, as `list()` returns it. Nobody received it: `status` is what would have happened. */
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
  /** Whether `text` or `html` has only its first 2 MB here. `raw()` returns the whole email. */
  is_truncated: boolean;
  attachments: ReceivedAttachment[];
  /** What would have happened, oldest first. The recipient decides: an email to `bounced@sandbox.sendoink.com` bounces. */
  events: TestEmailEvent[];
}

export interface TestEmailQuery extends Omit<PageQuery, 'before'> {
  /** Only emails to this address, in `to`, `cc` or `bcc`. */
  to?: string;
  /** Only emails with this text in the subject, in upper or lower case. */
  subject?: string;
  /**
   * Only emails created at this time or later: a `Date`, or an ISO 8601 time with its time zone, such as
   * `2026-12-24T19:00:00Z`. Without a time zone, the API returns `validation_error`.
   */
  since?: Date | string;
}

export class SandboxEmails {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /** Returns one page of the test emails, newest first. */
  async list(page?: TestEmailQuery, options?: RequestOptions): Promise<Page<TestEmail>> {
    const asked = query(page, ['to', 'subject', 'since', 'limit', 'after']);

    for (const [name, text] of new URLSearchParams(asked)) {
      // The API takes an empty one for none: a test whose address came out empty would read the email of another, and pass.
      if (['to', 'subject', 'since'].includes(name) && text.trim() === '') {
        throw refused(`${name} cannot be empty. Leave it out to list every test email.`);
      }
    }

    return this.#transport.request({ method: 'GET', path: `/sandbox/emails${asked}`, answer: 'page', repeatable: true }, options);
  }

  /** Gives you every test email, newest first, and requests each page only when you get to it. */
  listAll(page?: TestEmailQuery, options?: RequestOptions): AsyncGenerator<TestEmail, void, undefined> {
    return everyItem(page, (query) => this.list(query, options));
  }

  /** Returns a test email with its text, HTML, attachments and events. */
  async get(id: string, options?: RequestOptions): Promise<TestEmailWithContent> {
    return this.#transport.request({ method: 'GET', path: path`/sandbox/emails/${id}`, answer: 'id', repeatable: true }, options);
  }

  /** Downloads the whole email as it would have been sent (RFC 5322). */
  async raw(id: string, options?: RequestOptions): Promise<Uint8Array> {
    return this.#transport.request({ method: 'GET', path: path`/sandbox/emails/${id}/raw`, answer: 'bytes', repeatable: true }, options);
  }

  /**
   * Downloads one attachment, by its `index` in the email. That may not be its place in the list you sent: the images that
   * the HTML shows come first.
   */
  async attachment(id: string, index: number, options?: RequestOptions): Promise<Uint8Array> {
    return this.#transport.request({ method: 'GET', path: path`/sandbox/emails/${id}/attachments/${digits(index)}`, answer: 'bytes', repeatable: true }, options);
  }

  /** Deletes a test email for good. */
  async delete(id: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/sandbox/emails/${id}`, answer: 'id', repeatable: true }, options);
  }

  /** Deletes every test email of your team for good. `deleted` is how many there were. */
  async clear(options?: RequestOptions): Promise<{ deleted: number }> {
    // Never tried again in the dark: the second try would delete what arrived in between, which nobody saw.
    return this.#transport.request({ method: 'DELETE', path: '/sandbox/emails', answer: 'object', repeatable: false }, options);
  }
}

export class Sandbox {
  /** The emails sent with a test key, for your tests to read. Needs a test key, or a key with full access. */
  readonly emails: SandboxEmails;

  constructor(transport: Transport) {
    this.emails = new SandboxEmails(transport);
  }
}
