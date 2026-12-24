import type { DomainWithRecords } from './resources/domains.js';
import type { ReceivedAttachment } from './resources/inboxes.js';
import type { Suppression } from './resources/suppressions.js';

/** What any event may have in `data`, whatever it is about. */
interface EventData {
  /**
   * `true` when there was more to say than fits in an event: its lists have only their first entries, and its long texts only
   * their start. The API has the rest. Missing in every other event.
   */
  is_truncated?: true;
}

/** What every event about an email you sent carries. */
export interface EmailEventData extends EventData {
  email_id: string;
  /** When the email was created. */
  created_at: string;
  from: string;
  to: string[];
  subject: string;
  /** Its tags, by name. */
  tags: Record<string, string>;
  /** The template it was made from, when it was. */
  template_id?: string;
  /** The addresses this event is about. */
  recipients?: string[];
  /** `true` for an email sent with a test key, which went to nobody. Missing in every other. */
  test?: true;
}

export type FailureReason =
  | 'domain_not_verified'
  | 'rejected'
  | 'too_many_attempts'
  | 'provider_unavailable'
  | 'team_paused'
  | 'api_key_revoked'
  | 'team_closed'
  | 'inbox_deleted';

/** What each event carries in `data`. */
export interface WebhookEventData {
  'email.scheduled': EmailEventData & { scheduled_at: string };
  /** Handed on to be delivered, which is not delivered yet. */
  'email.sent': EmailEventData;
  /** The receiving server accepted it. */
  'email.delivered': EmailEventData;
  'email.delivery_delayed': EmailEventData;
  /** Only `Permanent` puts the address on the suppression list. */
  'email.bounced': EmailEventData & { bounce: { type: string | null; subType: string | null; message: string | null } };
  /** Marked as spam. */
  'email.complained': EmailEventData;
  'email.failed': EmailEventData & { failed: { reason: FailureReason } };
  /** `recipients` are the addresses left out. */
  'email.suppressed': EmailEventData & { suppressed: { type: string; message: string } };
  'email.opened': EmailEventData & { open: { timestamp: string; userAgent: string | null } };
  'email.clicked': EmailEventData & { click: { link: string | null; timestamp: string; userAgent: string | null } };
  /** Mail one of your inboxes got, without its content: read it with `inboxes.messages.get(inbox_id, email_id)`. */
  'email.received': EventData & {
    email_id: string;
    inbox_id: string;
    created_at: string;
    /** null for an email that named no sender. */
    from: string | null;
    to: string[];
    cc: string[];
    subject: string | null;
    message_id: string | null;
    is_spam: boolean;
    is_sender_verified: boolean;
    /** Whether SendOink read what is inside. `false` is rare: the email may have attachments then, though none is listed. */
    is_parsed: boolean;
    attachments: ReceivedAttachment[];
  };
  'domain.created': DomainWithRecords & EventData;
  'domain.updated': DomainWithRecords & EventData;
  'domain.deleted': DomainWithRecords & EventData;
  'suppression.added': Suppression & EventData;
  'suppression.removed': Suppression & EventData;
}

export type WebhookEventType = keyof WebhookEventData;

/** An event as SendOink posts it. Check its `type`, and TypeScript knows its `data`. */
export type WebhookEvent = {
  [Type in WebhookEventType]: {
    /** The same each time the event is sent, which may be more than once: keep the ids of those you have handled. */
    id: string;
    type: Type;
    /** When it happened. */
    created_at: string;
    data: WebhookEventData[Type];
  };
}[WebhookEventType];
