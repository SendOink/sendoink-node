/**
 * The codes the API answers with. A code never changes its meaning: https://sendoink.com/docs/errors
 */
export type ApiErrorCode =
  | 'missing_api_key'
  | 'invalid_api_key'
  | 'insufficient_permissions'
  | 'recipient_not_allowed'
  | 'sending_paused'
  | 'sender_frozen'
  | 'not_found'
  | 'method_not_allowed'
  | 'idempotency_key_reused'
  | 'webhook_inactive'
  | 'email_not_scheduled'
  | 'suppression_locked'
  | 'invalid_body'
  | 'payload_too_large'
  | 'validation_error'
  | 'rate_limit_exceeded'
  | 'daily_quota_exceeded'
  | 'monthly_quota_exceeded'
  | 'plan_limit_reached'
  | 'internal_error'
  | 'service_unavailable'
  | 'http_error';

/**
 * The codes of what went wrong on this side, or on the way.
 */
export type LibraryErrorCode =
  /** The library was set up wrong: no key, an address that is not HTTPS, a browser. */
  | 'invalid_configuration'
  /** The call was refused before anything was sent, such as an empty id. */
  | 'invalid_request'
  /** No answer came: the network, the name or the connection failed. */
  | 'connection_failed'
  /** No whole answer came within the timeout. */
  | 'timeout'
  /** An answer came, and it is not one of the API's: something else on the way wrote it, or it was cut short. */
  | 'invalid_response'
  /** The answer led to another address, and the key is never sent there. */
  | 'unexpected_redirect'
  | 'webhook_secret_invalid'
  | 'webhook_headers_missing'
  | 'webhook_timestamp_invalid'
  | 'webhook_signature_invalid'
  | 'webhook_body_invalid';

/**
 * Every code an error may have. The API may gain a code before this library knows it, so any text is taken.
 */
export type SendOinkErrorCode = ApiErrorCode | LibraryErrorCode | (string & {});

export interface SendOinkErrorDetails {
  status?: number | undefined;
  fields?: Record<string, string[]> | undefined;
  retryAfter?: number | undefined;
  idempotencyKey?: string | undefined;
  outcomeUnknown?: boolean | undefined;
}

/**
 * What every call rejects with, whether the API refused it or it never got there. Branch on `code`. Only a call that you
 * end with a signal rejects with something else: the signal's own reason.
 */
export class SendOinkError extends Error {
  override readonly name = 'SendOinkError';

  /** What went wrong. */
  readonly code: SendOinkErrorCode;

  /** The HTTP status, when the API answered. */
  readonly status: number | undefined;

  /** With `validation_error`: each field, and what is wrong with it. */
  readonly fields: Record<string, string[]> | undefined;

  /** The seconds to wait before trying again, when the API said how many. */
  readonly retryAfter: number | undefined;

  /**
   * The key the email was sent with, given or made by the library. After any error of a send, sending it again with this
   * key is safe for 30 days, and it is the only safe way.
   */
  readonly idempotencyKey: string | undefined;

  /**
   * Whether it may have been done all the same: one of the tries ended with nobody knowing (no answer in time, a cut
   * connection, a 5xx, an answer that cannot be read), and none after it was accepted. `code` is of the last try alone: a
   * `rate_limit_exceeded` may come after an email that left.
   */
  readonly outcomeUnknown: boolean;

  constructor(code: SendOinkErrorCode, message: string, details: SendOinkErrorDetails = {}) {
    super(message);
    this.code = code;
    this.status = details.status;
    this.fields = details.fields;
    this.retryAfter = details.retryAfter;
    this.idempotencyKey = details.idempotencyKey;
    this.outcomeUnknown = details.outcomeUnknown ?? false;
  }
}

export function misconfigured(message: string): SendOinkError {
  return new SendOinkError('invalid_configuration', message);
}

export function refused(message: string): SendOinkError {
  return new SendOinkError('invalid_request', message);
}
