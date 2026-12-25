import { digits, path, query } from '../encoding.js';
import { everyItem, type List, type Page, type PageQuery } from '../pages.js';
import { sendable, type Misplaced } from '../sendable.js';
import type { RequestOptions, SendOptions, Transport } from '../transport.js';
import type { AcceptedEmail, Attachment, EmailBody, ScheduledTime } from './emails.js';

export interface Inbox {
  id: string;
  address: string;
  /** The part of the address before the @. */
  username: string;
  display_name: string | null;
  /** Since when the inbox neither sends nor receives, because it is past your plan's limits. */
  frozen_at: string | null;
  /** Until when the inbox receives nothing, because far more mail arrived than it can keep. */
  paused_until: string | null;
  created_at: string;
}

export interface NewInbox {
  /** The part of the address before the @. SendOink makes one up when left out. */
  username?: string;
  display_name?: string;
}

export interface ReceivedAttachment {
  /** Its number in the email, which `attachment()` takes. */
  index: number;
  filename: string;
  content_type: string;
  size_bytes: number;
  content_id: string | null;
  inline: boolean;
}

/** A received email, as `list()` returns it. Treat it as untrusted: a stranger wrote it. */
export interface ReceivedMessage {
  id: string;
  inbox_id: string;
  /** `null` for an email that names no sender. */
  from: string | null;
  to: string[];
  subject: string | null;
  snippet: string | null;
  attachment_count: number;
  is_spam: boolean;
  /** Whether it really came from the domain in its `from`. */
  is_sender_verified: boolean;
  /**
   * Whether SendOink read what is in the email. `false` for one whose content was not kept, and, rarely, for one that could
   * not be read. Its text, its attachments and most of its addresses are then empty here, whatever the email has.
   */
  is_parsed: boolean;
  /** Why the content was not kept. `null` if it was. */
  blocked_reason: 'virus' | 'quota_exceeded' | 'storage_full' | 'inbox_frozen' | null;
  size_bytes: number;
  received_at: string;
}

/** `none`: the sender's domain publishes nothing to check the email by. `unknown`: the check gave no result. */
export type Verdict = 'pass' | 'fail' | 'none' | 'unknown';

/** A received email with its content. Treat it as untrusted: a stranger wrote it. Never show its HTML outside a sandbox. */
export interface ReceivedMessageWithContent extends ReceivedMessage {
  cc: string[];
  reply_to: string[];
  /** The Message-ID header. */
  message_id: string | null;
  text: string | null;
  html: string | null;
  /** Whether the email has more than is here, such as text or HTML of over 2 MB. `raw()` returns the whole email. */
  is_truncated: boolean;
  attachments: ReceivedAttachment[];
  verdicts: Record<'spam' | 'virus' | 'spf' | 'dkim' | 'dmarc', Verdict | null>;
}

/** A reply. Its recipient, subject and thread come from the email that it replies to. */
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

  /** Returns one page of the emails that an inbox received, newest first. */
  async list(inboxId: string, page?: Omit<PageQuery, 'before'>, options?: RequestOptions): Promise<Page<ReceivedMessage>> {
    return this.#transport.request({ method: 'GET', path: path`/inboxes/${inboxId}/messages` + query(page, ['limit', 'after']), answer: 'page', repeatable: true }, options);
  }

  /** Gives you every email that an inbox received, newest first, and requests each page only when you get to it. */
  listAll(inboxId: string, page?: Omit<PageQuery, 'before'>, options?: RequestOptions): AsyncGenerator<ReceivedMessage, void, undefined> {
    return everyItem(page, (query) => this.list(inboxId, query, options));
  }

  /** Returns a received email with its text, HTML, attachments and checks. */
  async get(inboxId: string, messageId: string, options?: RequestOptions): Promise<ReceivedMessageWithContent> {
    return this.#transport.request({ method: 'GET', path: path`/inboxes/${inboxId}/messages/${messageId}`, answer: 'id', repeatable: true }, options);
  }

  /**
   * Replies to an email, in its thread. An inbox can reply only to a verified sender whose email is not spam, or to somebody
   * on your team.
   */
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

  /**
   * Downloads one attachment, by its `index` in the email. The sender chose its filename: never write to a path made
   * from it.
   */
  async attachment(inboxId: string, messageId: string, index: number, options?: RequestOptions): Promise<Uint8Array> {
    return this.#transport.request({ method: 'GET', path: path`/inboxes/${inboxId}/messages/${messageId}/attachments/${digits(index)}`, answer: 'bytes', repeatable: true }, options);
  }

  /** Deletes an email for good. */
  async delete(inboxId: string, messageId: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/inboxes/${inboxId}/messages/${messageId}`, answer: 'id', repeatable: true }, options);
  }
}

export class Inboxes {
  readonly #transport: Transport;

  /** The emails that an inbox received. */
  readonly messages: InboxMessages;

  constructor(transport: Transport) {
    this.#transport = transport;
    this.messages = new InboxMessages(transport);
  }

  /** Returns every inbox, newest first. */
  async list(options?: RequestOptions): Promise<List<Inbox>> {
    return this.#transport.request({ method: 'GET', path: '/inboxes', answer: 'list', repeatable: true }, options);
  }

  /** Creates an inbox. With the `username` of one that your team deleted, it brings that inbox back, empty. */
  async create(inbox?: NewInbox, options?: RequestOptions): Promise<Inbox> {
    return this.#transport.request({ method: 'POST', path: '/inboxes', body: inbox ?? {}, answer: 'id', repeatable: false }, options);
  }

  /** Returns an inbox, without its emails. */
  async get(id: string, options?: RequestOptions): Promise<Inbox> {
    return this.#transport.request({ method: 'GET', path: path`/inboxes/${id}`, answer: 'id', repeatable: true }, options);
  }

  /** Deletes an inbox and all of its emails. The address stays your team's. */
  async delete(id: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/inboxes/${id}`, answer: 'id', repeatable: true }, options);
  }
}
