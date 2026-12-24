/**
 * The codes of the API's errors. A code never changes its meaning: https://sendoink.com/docs/errors
 */
export type ApiErrorCode =
  | 'missing_api_key'
  | 'invalid_api_key'
  | 'invalid_setup_code'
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
 * The library's own codes: something is wrong with the call, no valid response came back from the API, or a request that you
 * received did not pass the webhook check.
 */
export type LibraryErrorCode =
  /** The client is set up wrong: no API key, a `baseUrl` that is not HTTPS, or a browser. */
  | 'invalid_configuration'
  /** The library refused the call before it sent anything, such as one with an empty id. */
  | 'invalid_request'
  /** No response came: the API could not be reached, or the connection was cut. */
  | 'connection_failed'
  /** No complete response came within the timeout. */
  | 'timeout'
  /** A response came, but not from the API: something in between wrote it, or it was cut short. */
  | 'invalid_response'
  /** The response was a redirect. The library does not follow it, because your key would go to another address. */
  | 'unexpected_redirect'
  /** The secret passed to `verifyWebhook()` is missing or malformed, which is a mistake on this server. */
  | 'webhook_secret_invalid'
  /** The request does not have the headers of a webhook of SendOink. */
  | 'webhook_headers_missing'
  /** The time of the webhook is more than 5 minutes off. A genuine one fails too when this server's clock is wrong. */
  | 'webhook_timestamp_invalid'
  /** No signature matches. A genuine one fails too with the secret of another endpoint, or a body that was changed. */
  | 'webhook_signature_invalid'
  /** The body was parsed before the check, or what is in it is not an event. */
  | 'webhook_body_invalid';

/**
 * Every code that an error may have. The API may have codes newer than this library, so any other string is possible too.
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
 * What every method throws when something goes wrong: the API returned an error, a 4xx or a 5xx; no valid response came back
 * from it; the call itself is wrong, and nothing was sent; or a request that you received did not pass the webhook check.
 * `code` says which. If you abort a call with `signal`, it rejects with the signal's own reason instead.
 */
export class SendOinkError extends Error {
  override readonly name = 'SendOinkError';

  /** What went wrong: one of the API's codes, or one of the library's own. */
  readonly code: SendOinkErrorCode;

  /** The HTTP status, if there was a response. */
  readonly status: number | undefined;

  /** For `validation_error`: each field, and what is wrong with it. */
  readonly fields: Record<string, string[]> | undefined;

  /** How many seconds to wait, if the API said. */
  readonly retryAfter: number | undefined;

  /**
   * The key the email was sent with: yours, or the one that the library made. To send the email again, always use this key.
   * Within 30 days that is safe after any error, and it is the only safe way.
   */
  readonly idempotencyKey: string | undefined;

  /**
   * `true` if the call may have worked anyway: one of its tries got no response, a 5xx, a redirect or a response that cannot
   * be read, and no later try was accepted. `code` describes only the last try: a `rate_limit_exceeded` may come after a try
   * that sent the email. Never `true` for a call that only reads.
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
