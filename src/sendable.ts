import { refused } from './errors.js';

/** What an email does not have, and people coming from elsewhere may write in one. */
export interface Misplaced {
  /** Resend's spelling: write `reply_to`. */
  replyTo?: never;
  /** Resend's spelling: write `scheduled_at`. */
  scheduledAt?: never;
  /** Resend's library turns a component into HTML. Here, render it yourself and pass `html`. */
  react?: never;
  /** An option of the call, in the argument after the email. */
  idempotencyKey?: never;
  /** An option of the call, in the argument after the email: write `idempotencyKey`. */
  idempotency_key?: never;
}

/**
 * An email as it was given, once nothing in it would be passed over by the API, which says nothing of a field it does not
 * know: beside html or text, a component would be lost; and a key to send once, left in the email, would be sent twice.
 */
export function sendable(email: unknown, right: string): object {
  if (typeof email !== 'object' || email === null || Array.isArray(email)) {
    throw refused('Expected an email, which is an object: { from, to, subject, html }.');
  }

  const { react, headers } = email as Record<string, unknown>;

  if (react !== undefined) {
    throw refused('This library does not render React. Render the component to HTML, and pass it in html.');
  }

  for (const fields of [email, headers ?? {}] as Record<string, unknown>[]) {
    const misplaced = Object.keys(fields).find((name) => /^(?:.+-)?idempotency[-_]?key$/i.test(name) && fields[name] !== undefined);

    if (misplaced !== undefined) {
      throw refused(`${misplaced} is in the email, where nothing reads it. It is an option: ${right}.`);
    }
  }

  return email;
}
