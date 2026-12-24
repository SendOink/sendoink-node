import type { DomainWithRecords } from './resources/domains.js';
import type { ReceivedAttachment } from './resources/inboxes.js';
import type { Suppression } from './resources/suppressions.js';

/** What the `data` of any event may have. */
interface EventData {
  /**
   * `true` if there is more to say than fits in an event: its lists have only their first items, and its long texts only
   * their start. The API returns the rest. No other event has this field.
   */
  is_truncated?: true;
}

/** The `data` that every event about an email you sent has. */
export interface EmailEventData extends EventData {
  email_id: string;
  /** When the email was created. */
  created_at: string;
  from: string;
  to: string[];
  subject: string;
  /** The tags of the email, by name. */
  tags: Record<string, string>;
  /** The template it was made from, if any. */
  template_id?: string;
  /** The addresses that this event is about. */
  recipients?: string[];
  /** `true` for an email sent with a test key, which nobody received. No other email has this field. */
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

/** The `data` of each type of event. */
export interface WebhookEventData {
  'email.scheduled': EmailEventData & { scheduled_at: string };
  /** SendOink sent the email, which does not mean that it was delivered. */
  'email.sent': EmailEventData;
  /** The receiving server accepted the email. */
  'email.delivered': EmailEventData;
  'email.delivery_delayed': EmailEventData;
  /** The email could not be delivered. Only a bounce of the type `Permanent` puts the address on your suppression list. */
  'email.bounced': EmailEventData & { bounce: { type: string | null; subType: string | null; message: string | null } };
  /** Somebody marked the email as spam. */
  'email.complained': EmailEventData;
  'email.failed': EmailEventData & { failed: { reason: FailureReason } };
  /** The email did not go to `recipients`, because they are on your suppression list. */
  'email.suppressed': EmailEventData & { suppressed: { type: string; message: string } };
  'email.opened': EmailEventData & { open: { timestamp: string; userAgent: string | null } };
  'email.clicked': EmailEventData & { click: { link: string | null; timestamp: string; userAgent: string | null } };
  /** One of your inboxes received an email. For its content, call `inboxes.messages.get(inbox_id, email_id)`. */
  'email.received': EventData & {
    email_id: string;
    inbox_id: string;
    created_at: string;
    /** `null` for an email that names no sender. */
    from: string | null;
    to: string[];
    cc: string[];
    subject: string | null;
    message_id: string | null;
    is_spam: boolean;
    is_sender_verified: boolean;
    /**
     * Whether SendOink read what is in the email. If not, which is rare, its attachments and most of its addresses are empty
     * here, even if the email has them.
     */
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

/** An event, as SendOink sends it. Check its `type`, and TypeScript knows its `data`. */
export type WebhookEvent = {
  [Type in WebhookEventType]: {
    /** The same each time the event arrives, which may be more than once. Keep the ids you have handled. */
    id: string;
    type: Type;
    /** When it happened. */
    created_at: string;
    data: WebhookEventData[Type];
  };
}[WebhookEventType];
