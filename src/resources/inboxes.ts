import { path, query } from '../encoding.js';
import { everyItem, type List, type Page, type PageQuery } from '../pages.js';
import { sendable, type Misplaced } from '../sendable.js';
import type { RequestOptions, SendOptions, Transport } from '../transport.js';
import type { AcceptedEmail, Attachment, EmailBody, ScheduledTime } from './emails.js';

export interface Inbox {
  id: string;
  address: string;
  /** The address before the @. */
  username: string;
  display_name: string | null;
  /** Since when it is past your plan's limits, and neither sends nor receives. */
  frozen_at: string | null;
  /** Until when it takes no mail, after far more of it than it can keep. */
  paused_until: string | null;
  created_at: string;
}

export interface NewInbox {
  /** The address before the @. One is made up when left out. */
  username?: string;
  display_name?: string;
}

export interface ReceivedAttachment {
  /** Its place in the email, which `attachment()` takes. */
  index: number;
  filename: string;
  content_type: string;
  size_bytes: number;
  content_id: string | null;
  inline: boolean;
}

/** A received email as lists have it. What the sender wrote is untrusted. */
export interface ReceivedMessage {
  id: string;
  inbox_id: string;
  /** null for an email that named no sender. */
  from: string | null;
  to: string[];
  subject: string | null;
  snippet: string | null;
  attachment_count: number;
  is_spam: boolean;
  /** Whether it really came from the domain in its `from`. */
  is_sender_verified: boolean;
  /**
   * Whether SendOink read what is inside. `false` for an email it could not read, which is rare, and for one whose content was
   * not kept: its text, its attachments and most of its addresses are empty then, whatever it holds.
   */
  is_parsed: boolean;
  /** Why its content was not kept. */
  blocked_reason: 'virus' | 'quota_exceeded' | 'storage_full' | 'inbox_frozen' | null;
  size_bytes: number;
  received_at: string;
}

/** `none`: the sender's domain gave nothing to check it by. `unknown`: the check gave no answer. */
export type Verdict = 'pass' | 'fail' | 'none' | 'unknown';

/** A received email with its content, which is untrusted: never show its HTML outside a sandbox. */
export interface ReceivedMessageWithContent extends ReceivedMessage {
  cc: string[];
  reply_to: string[];
  /** The Message-ID header. */
  message_id: string | null;
  text: string | null;
  html: string | null;
  /** Whether the email has more than what is here, such as a text or an HTML over 2 MB. `raw()` has all of it. */
  is_truncated: boolean;
  attachments: ReceivedAttachment[];
  verdicts: Record<'spam' | 'virus' | 'spf' | 'dkim' | 'dmarc', Verdict | null>;
}

/** The recipient, the subject and the thread come from the email it answers. */
export type Reply = EmailBody &
  Misplaced & {
    attachments?: readonly Attachment[];
    scheduled_at?: ScheduledTime;
  };

export class InboxMessages {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /** Lists an inbox's mail, newest first, a page at a time. */
  async list(inboxId: string, page?: Omit<PageQuery, 'before'>, options?: RequestOptions): Promise<Page<ReceivedMessage>> {
    return this.#transport.request({ method: 'GET', path: path`/inboxes/${inboxId}/messages` + query(page, ['limit', 'after']), answer: 'page', repeatable: true }, options);
  }

  /** Every email of an inbox, page after page. */
  listAll(inboxId: string, page?: Omit<PageQuery, 'before'>, options?: RequestOptions): AsyncGenerator<ReceivedMessage, void, undefined> {
    return everyItem(page, (query) => this.list(inboxId, query, options));
  }

  /** Reads one email: its text, HTML, attachments and checks. */
  async get(inboxId: string, messageId: string, options?: RequestOptions): Promise<ReceivedMessageWithContent> {
    return this.#transport.request({ method: 'GET', path: path`/inboxes/${inboxId}/messages/${messageId}`, answer: 'id', repeatable: true }, options);
  }

  /** Answers an email, in its thread. Only to a verified sender, or to somebody of your team. */
  async reply(inboxId: string, messageId: string, reply: Reply, options?: SendOptions): Promise<AcceptedEmail> {
    return this.#transport.send(
      () => ({
        path: path`/inboxes/${inboxId}/messages/${messageId}/reply`,
        body: sendable(reply, 'inboxes.messages.reply(inboxId, messageId, reply, { idempotencyKey })'),
        answer: 'id',
      }),
      options,
    );
  }

  /** Downloads the whole email as it arrived (RFC 5322). */
  async raw(inboxId: string, messageId: string, options?: RequestOptions): Promise<Uint8Array> {
    return this.#transport.request({ method: 'GET', path: path`/inboxes/${inboxId}/messages/${messageId}/raw`, answer: 'bytes', repeatable: true }, options);
  }

  /** Downloads one attachment, by its `index` in the email. */
  async attachment(inboxId: string, messageId: string, index: number, options?: RequestOptions): Promise<Uint8Array> {
    return this.#transport.request({ method: 'GET', path: path`/inboxes/${inboxId}/messages/${messageId}/attachments/${index}`, answer: 'bytes', repeatable: true }, options);
  }

  /** Deletes an email for good. */
  async delete(inboxId: string, messageId: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/inboxes/${inboxId}/messages/${messageId}`, answer: 'id', repeatable: true }, options);
  }
}

export class Inboxes {
  readonly #transport: Transport;

  /** The mail an inbox received. */
  readonly messages: InboxMessages;

  constructor(transport: Transport) {
    this.#transport = transport;
    this.messages = new InboxMessages(transport);
  }

  /** Lists every inbox, newest first. */
  async list(options?: RequestOptions): Promise<List<Inbox>> {
    return this.#transport.request({ method: 'GET', path: '/inboxes', answer: 'list', repeatable: true }, options);
  }

  /** Makes an inbox, or brings back one your team deleted, empty. */
  async create(inbox?: NewInbox, options?: RequestOptions): Promise<Inbox> {
    return this.#transport.request({ method: 'POST', path: '/inboxes', body: inbox ?? {}, answer: 'id', repeatable: false }, options);
  }

  async get(id: string, options?: RequestOptions): Promise<Inbox> {
    return this.#transport.request({ method: 'GET', path: path`/inboxes/${id}`, answer: 'id', repeatable: true }, options);
  }

  /** Deletes an inbox and all of its mail. The address stays your team's. */
  async delete(id: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/inboxes/${id}`, answer: 'id', repeatable: true }, options);
  }
}
