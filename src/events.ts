import type { DomainWithRecords } from './resources/domains.js';
import type { ReceivedAttachment } from './resources/inboxes.js';
import type { Suppression } from './resources/suppressions.js';

/** What every event about an email you sent carries. */
export interface EmailEventData {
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
  'email.received': {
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
    attachments: ReceivedAttachment[];
  };
  'domain.created': DomainWithRecords;
  'domain.updated': DomainWithRecords;
  'domain.deleted': DomainWithRecords;
  'suppression.added': Suppression;
  'suppression.removed': Suppression;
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
