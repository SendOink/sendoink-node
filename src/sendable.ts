import { refused } from './errors.js';
import { kindOf } from './given.js';

/** What an email does not have, and people coming from elsewhere may write in one. */
export interface Misplaced {
  /** Resend's spelling: write `reply_to`. */
  replyTo?: never;
  /** Resend's spelling: write `scheduled_at`. */
  scheduledAt?: never;
  /** Resend's library turns a component into HTML. Here, render it yourself and pass `html`. */
  react?: never;
  /** An option, not a field of the email: pass it in the argument after the email. */
  idempotencyKey?: never;
  /** An option, not a field of the email: pass `idempotencyKey` in the argument after the email. */
  idempotency_key?: never;
}

/**
 * An email as it was given, once nothing in it would be passed over by the API, which says nothing of a field it does not
 * know: beside html or text, a component would be lost; and a key to send once, left in the email, would be sent twice.
 */
export function sendable(email: unknown, right: string): object {
  if (typeof email !== 'object' || email === null || Array.isArray(email)) {
    throw refused(`Expected an email as an object, such as { from, to, subject, html }, but got ${kindOf(email)}.`);
  }

  const { react, headers } = email as Record<string, unknown>;

  if (react !== undefined) {
    throw refused('This library does not render React. Render the component to HTML, and pass it in html.');
  }

  // Among its headers, the names by which the API knows a key. Any other is a header of the email, and goes with it.
  const misplaced = given(email, /^idempotency[-_]?key$/i) ?? given(headers, /^(?:sendoink-|resend-)?idempotency-key$/i);

  if (misplaced !== undefined) {
    throw refused(`${misplaced} is inside the email, where it has no effect. Pass it beside the email: ${right}.`);
  }

  return email;
}

/** The first field of this name that has a value. */
function given(fields: unknown, name: RegExp): string | undefined {
  const values = (fields ?? {}) as Record<string, unknown>;

  return Object.keys(values).find((field) => name.test(field) && values[field] !== undefined);
}
