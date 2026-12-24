import { json } from './encoding.js';
import { misconfigured, refused, SendOinkError } from './errors.js';
import { known, objectOrNothing } from './given.js';
import { VERSION } from './version.js';

/**
 * What every method takes in its last argument.
 */
export interface RequestOptions {
  /** Aborts the call and its retries. The call then rejects with the signal's own reason. */
  signal?: AbortSignal;
  /** How long each try may take, in milliseconds. The client's `timeout` when left out. */
  timeout?: number;
  /** How many times to try again, from 0 to 10. The client's `maxRetries` when left out. */
  maxRetries?: number;
}

/**
 * What a method that sends email takes in its last argument.
 */
export interface SendOptions extends RequestOptions {
  /**
   * A name of your own for this email, such as `order-1042-receipt`: 1 to 256 visible ASCII characters, without spaces. For
   * 30 days, the same key never sends a second email, even if your code runs twice. After that, it sends the email again.
   * When left out, the library makes a key for this call and its retries. To send an email again after an error, pass
   * `error.idempotencyKey`: within those 30 days that is safe, and it is the only safe way.
   */
  idempotencyKey?: string | undefined;
}

/** A function that sends a request, as the global `fetch` does. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface TransportSettings {
  apiKey: string;
  baseUrl: string;
  timeout: number;
  maxRetries: number;
  fetch: FetchLike | undefined;
}

export interface Call {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  /** What the answer has to have in it: an id, a list, a list that says whether there is more of it, any object, or bytes. */
  answer: 'id' | 'list' | 'page' | 'object' | 'bytes';
  /** Whether doing it twice does no more than doing it once. Only then is it tried again when nobody knows if it was done. */
  repeatable: boolean;
}

const OPTIONS = ['timeout', 'maxRetries', 'signal'];

const ABOUT_OPTIONS = {
  all: 'options',
  one: 'an option of this call',
  hint: 'They go in the last argument, in camelCase. What you send to the API goes in an argument before it.',
};

/** The longest wait between two tries. When the API asks for more, the error says how much, and the caller decides. */
const LONGEST_WAIT = 30;

/** A 429 that waiting some seconds does not end. */
const LIMITS_OF_THE_PLAN = ['daily_quota_exceeded', 'monthly_quota_exceeded', 'plan_limit_reached'];

const LONGEST_TIMER = 2 ** 31 - 1;

/** A page that does not say whether there is another is none: the rest of the list would be lost in silence. */
function hasWhatItNeeds(answer: Record<string, unknown>, needs: Call['answer']): boolean {
  switch (needs) {
    case 'id':
      return typeof answer.id === 'string';
    case 'list':
      return Array.isArray(answer.data);
    case 'page':
      return Array.isArray(answer.data) && typeof answer.has_more === 'boolean';
    default:
      return true;
  }
}

/**
 * Sends the requests, and tries again those that may be.
 */
export class Transport {
  // Private to the language, not only to TypeScript: no inspect, JSON or log shows it.
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #timeout: number;
  readonly #maxRetries: number;
  readonly #fetch: FetchLike;

  constructor(settings: TransportSettings) {
    this.#apiKey = settings.apiKey;
    this.#baseUrl = settings.baseUrl;
    this.#timeout = settings.timeout;
    this.#maxRetries = settings.maxRetries;
    // Looked up at each call and called by itself: some runtimes refuse a fetch that is a method of something else.
    this.#fetch = settings.fetch ?? ((url, init) => globalThis.fetch(url, init));
  }

  async request<T>(call: Call, options?: RequestOptions): Promise<T> {
    return this.#run<T>(call, known(options, OPTIONS, refused, ABOUT_OPTIONS));
  }

  /**
   * Sends email, with an Idempotency-Key that is the same in all of its tries. The call is built once the key is known, so
   * that every error has the key, also one of an email refused before it left.
   */
  async send<T>(build: () => Pick<Call, 'path' | 'body' | 'answer'>, options?: SendOptions): Promise<T> {
    const idempotencyKey = idempotencyKeyOf(objectOrNothing(options, refused, ABOUT_OPTIONS.all).idempotencyKey);

    try {
      const given = known(options, [...OPTIONS, 'idempotencyKey'], refused, ABOUT_OPTIONS);

      return await this.#run<T>({ ...build(), method: 'POST', repeatable: true }, given, idempotencyKey);
    } catch (error) {
      throw error instanceof SendOinkError ? Object.assign(error, { idempotencyKey }) : error;
    }
  }

  async #run<T>(call: Call, options: RequestOptions, idempotencyKey?: string): Promise<T> {
    const timeout = timeoutOf(options.timeout, refused) ?? this.#timeout;
    const maxRetries = maxRetriesOf(options.maxRetries, refused) ?? this.#maxRetries;
    const signal = signalOf(options.signal);
    const url = this.#baseUrl + call.path;
    // Built once: each try sends the same bytes with the same key.
    const init: RequestInit = { method: call.method, headers: this.#headers(call, idempotencyKey), redirect: 'manual' };

    if (call.body !== undefined) {
      init.body = json(call.body);
    }

    // Next.js keeps what fetch read in a page, and would show an email as queued for ever. Only where it is known: a
    // Cloudflare Worker with an older compatibility date refuses the whole request for it.
    if (typeof Request === 'function' && 'cache' in Request.prototype) {
      init.cache = 'no-store';
    }

    let outcomeUnknown = false;

    for (let tries = 1; ; tries++) {
      try {
        return (await this.#try(call, url, init, timeout, signal)) as T;
      } catch (error) {
        if (!(error instanceof SendOinkError)) {
          throw error;
        }

        // Only an answer that it was done settles it. A refusal does not: the API looks at the key, the rate and the fields
        // before it looks for an email accepted already, and the try nobody heard of may still be at work. To read does nothing.
        outcomeUnknown ||= call.method !== 'GET' && mayHaveBeenDone(error);

        const wait = tries <= maxRetries ? waitBefore(error, call, tries) : undefined;

        if (wait === undefined) {
          throw Object.assign(error, { outcomeUnknown });
        }

        await sleep(wait, signal);
      }
    }
  }

  #headers(call: Call, idempotencyKey: string | undefined): Record<string, string> {
    return {
      Authorization: `Bearer ${this.#apiKey}`,
      Accept: call.answer === 'bytes' ? '*/*' : 'application/json',
      'User-Agent': `sendoink-node/${VERSION}`,
      ...(call.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(idempotencyKey === undefined ? {} : { 'Idempotency-Key': idempotencyKey }),
    };
  }

  async #try(call: Call, url: string, init: RequestInit, timeout: number, signal: AbortSignal | undefined): Promise<unknown> {
    signal?.throwIfAborted();

    const send = this.#fetch;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort: (() => void) | undefined;

    // Raced, and not only given the signal: a fetch of the caller's may not listen to it.
    const cutShort = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new SendOinkError('timeout', `The API did not send a complete response within ${timeout} milliseconds.`));
        controller.abort();
      }, timeout);
      abort = () => {
        reject(signal?.reason);
        controller.abort();
      };
      signal?.addEventListener('abort', abort, { once: true });
    });

    try {
      return await Promise.race([cutShort, this.#exchange(send, call, url, { ...init, signal: controller.signal })]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort!);
    }
  }

  async #exchange(send: FetchLike, call: Call, url: string, init: RequestInit): Promise<unknown> {
    let response: Response;
    let bytes: Uint8Array;

    try {
      response = await send(url, init);
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      // How Next.js and React stop a page to draw it at each visit, and not a failure: theirs to catch.
      if (isObject(error) && typeof error.digest === 'string') {
        throw error;
      }

      throw new SendOinkError('connection_failed', `Could not reach the API, or the connection was cut: ${this.#redact(reasonOf(error)).slice(0, 200)}.`);
    }

    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      throw new SendOinkError('unexpected_redirect', 'The API responded with a redirect. The library does not follow it, because your key would go to another address. Check baseUrl.', {
        status: response.status || undefined,
      });
    }

    if (!response.ok) {
      throw this.#errorOf(response, bytes);
    }

    if (call.answer === 'bytes') {
      return bytes;
    }

    const answer = parse(bytes);

    if (!isObject(answer) || !hasWhatItNeeds(answer, call.answer)) {
      throw new SendOinkError('invalid_response', `The response (status ${response.status}) does not come from the SendOink API. Check baseUrl, and any proxy in between.`, {
        status: response.status,
      });
    }

    return answer;
  }

  /**
   * What the API says of an error, or only its status when something else on the way answered.
   */
  #errorOf(response: Response, bytes: Uint8Array): SendOinkError {
    const answer = parse(bytes);
    const error = isObject(answer) && isObject(answer.error) ? answer.error : {};
    const code = typeof error.code === 'string' && /^[a-z0-9_]{1,64}$/.test(error.code) ? error.code : 'http_error';
    const message = typeof error.message === 'string' && error.message !== '' ? error.message : `The API returned status ${response.status} without an error message.`;

    return new SendOinkError(code, this.#redact(message), {
      status: response.status,
      fields: this.#fieldsOf(error.fields),
      retryAfter: retryAfterOf(response.headers.get('retry-after')),
    });
  }

  #fieldsOf(fields: unknown): Record<string, string[]> | undefined {
    if (!isObject(fields)) {
      return undefined;
    }

    // fromEntries makes own properties of any name, "__proto__" too.
    return Object.fromEntries(
      Object.entries(fields)
        .filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
        .map(([field, problems]) => [this.#redact(field), problems.map((problem) => this.#redact(String(problem)))]),
    );
  }

  /**
   * A text from outside, without the key: a proxy, or a fetch of the caller's, may repeat the headers it was given.
   */
  #redact(text: string): string {
    return text.replaceAll(this.#apiKey, '[redacted]');
  }
}

/**
 * Whether a try that ended so may have been done: anything but a 4xx, which is how a request is told that it was not. By the
 * status and not by the code, which is the API's to choose.
 */
function mayHaveBeenDone({ status }: SendOinkError): boolean {
  return status === undefined || status < 400 || status >= 500;
}

/**
 * The milliseconds to wait before trying again; undefined for what is not to be tried again.
 */
function waitBefore(error: SendOinkError, call: Call, tries: number): number | undefined {
  const isRetried =
    error.status === 429
      ? !LIMITS_OF_THE_PLAN.includes(error.code)
      : call.repeatable && error.code !== 'unexpected_redirect' && mayHaveBeenDone(error);

  if (!isRetried || (error.retryAfter ?? 0) > LONGEST_WAIT) {
    return undefined;
  }

  // Half a second, then double, never the same twice: clients that failed together do not come back together.
  const pause = Math.min(8000, 500 * 2 ** (tries - 1)) * (0.5 + Math.random() / 2);

  return error.retryAfter === undefined ? pause : error.retryAfter * 1000 + pause / 2;
}

function sleep(milliseconds: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();

    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, milliseconds);

    signal?.addEventListener('abort', abort, { once: true });
  });
}

/**
 * The seconds in a Retry-After header: a number, or the time until a date.
 */
function retryAfterOf(header: string | null): number | undefined {
  if (header === null) {
    return undefined;
  }

  if (/^\d{1,9}$/.test(header)) {
    return Number(header);
  }

  // A date has the name of its month in it. Date.parse alone would read a year in "-5".
  const seconds = /[a-z]{3}/i.test(header) ? Math.ceil((Date.parse(header) - Date.now()) / 1000) : NaN;

  return Number.isNaN(seconds) ? undefined : Math.max(0, seconds);
}

export function timeoutOf(timeout: unknown, refuse = misconfigured): number | undefined {
  if (timeout === undefined || (typeof timeout === 'number' && timeout >= 1 && timeout <= LONGEST_TIMER)) {
    return timeout;
  }

  throw refuse(`timeout must be a number of milliseconds from 1 to ${LONGEST_TIMER}.`);
}

export function maxRetriesOf(maxRetries: unknown, refuse = misconfigured): number | undefined {
  if (maxRetries === undefined || (Number.isInteger(maxRetries) && (maxRetries as number) >= 0 && (maxRetries as number) <= 10)) {
    return maxRetries as number | undefined;
  }

  throw refuse('maxRetries must be a whole number from 0 to 10.');
}

function signalOf(signal: unknown): AbortSignal | undefined {
  if (signal === undefined || signal === null) {
    return undefined;
  }

  if (typeof (signal as AbortSignal).throwIfAborted === 'function') {
    return signal as AbortSignal;
  }

  throw refused('signal must be an AbortSignal, such as the signal of an AbortController.');
}

function idempotencyKeyOf(given: unknown): string {
  if (given === undefined) {
    return `sendoink-node-${crypto.randomUUID()}`;
  }

  if (typeof given === 'string' && /^[\x21-\x7e]{1,256}$/.test(given)) {
    return given;
  }

  throw refused('idempotencyKey must be 1 to 256 visible ASCII characters, without spaces. Leave it out, and the library makes one.');
}

/**
 * Why a fetch failed, in a few words. The error itself is not kept: one of the caller's own fetch may hold the request,
 * and the key with it.
 */
function reasonOf(error: unknown): string {
  const { message, code, cause } = (isObject(error) ? error : {}) as { message?: unknown; code?: unknown; cause?: unknown };
  const reason = [isObject(cause) ? cause.code : undefined, code, message].find((text) => typeof text === 'string' && text !== '');

  return reason === undefined ? 'no reason given' : (reason as string).replace(/\.$/, '');
}

function parse(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
