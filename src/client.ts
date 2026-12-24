import { misconfigured } from './errors.js';
import { known } from './given.js';
import { ApiKeys } from './resources/api-keys.js';
import { Domains } from './resources/domains.js';
import { Emails } from './resources/emails.js';
import { Inboxes } from './resources/inboxes.js';
import { Sandbox } from './resources/sandbox.js';
import { Suppressions } from './resources/suppressions.js';
import { Templates } from './resources/templates.js';
import { Webhooks } from './resources/webhooks.js';
import { maxRetriesOf, timeoutOf, Transport, type FetchLike } from './transport.js';

export interface SendOinkOptions {
  /** Where the API is. `https://api.sendoink.com` when left out. */
  baseUrl?: string;
  /** The milliseconds each try may take, its answer included. 30,000 when left out. */
  timeout?: number;
  /** How many times to try again what may be tried again: 0 to 10, 2 when left out. */
  maxRetries?: number;
  /** A fetch of yours, for a proxy or for tests. The runtime's when left out. */
  fetch?: FetchLike;
  /**
   * Lets the library run in a browser. Whoever opens the page can then read the key, and send email as you.
   */
  dangerouslyAllowBrowser?: boolean;
}

/**
 * SendOink's API. Make one with your key, or with none to read it from SENDOINK_API_KEY.
 */
export class SendOink {
  readonly emails: Emails;
  readonly domains: Domains;
  readonly apiKeys: ApiKeys;
  readonly webhooks: Webhooks;
  readonly suppressions: Suppressions;
  readonly templates: Templates;
  readonly inboxes: Inboxes;
  readonly sandbox: Sandbox;

  constructor(apiKey?: string, options?: SendOinkOptions) {
    const { baseUrl, timeout, maxRetries, fetch, dangerouslyAllowBrowser } = known(options, ['baseUrl', 'timeout', 'maxRetries', 'fetch', 'dangerouslyAllowBrowser'], misconfigured, {
      all: 'The options',
      one: 'an option of SendOink',
      hint: 'The API key comes first, before them.',
    });

    if (isBrowser() && dangerouslyAllowBrowser !== true) {
      throw misconfigured(
        'SendOink does not run in a browser: whoever opens the page could read your API key, and send email as you. Call it from your server. If the page is yours alone, set dangerouslyAllowBrowser to true.',
      );
    }

    if (fetch !== undefined && typeof fetch !== 'function') {
      throw misconfigured("fetch is a function that takes what the runtime's own fetch takes.");
    }

    const transport = new Transport({
      apiKey: keyOf(apiKey ?? keyInTheEnvironment()),
      baseUrl: baseUrlOf(baseUrl ?? 'https://api.sendoink.com'),
      timeout: timeoutOf(timeout) ?? 30_000,
      maxRetries: maxRetriesOf(maxRetries) ?? 2,
      fetch: fetch as FetchLike | undefined,
    });

    this.emails = new Emails(transport);
    this.domains = new Domains(transport);
    this.apiKeys = new ApiKeys(transport);
    this.webhooks = new Webhooks(transport);
    this.suppressions = new Suppressions(transport);
    this.templates = new Templates(transport);
    this.inboxes = new Inboxes(transport);
    this.sandbox = new Sandbox(transport);
  }
}

function isBrowser(): boolean {
  const { window } = globalThis as { window?: { document?: unknown } };

  return typeof window === 'object' && window !== null && typeof window.document === 'object';
}

function keyInTheEnvironment(): string | undefined {
  // Not every runtime has a process.
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.SENDOINK_API_KEY;
}

/**
 * The key, without the spaces and the line break that come with a file or a paste. No message repeats it.
 */
function keyOf(apiKey: unknown): string {
  if (apiKey !== undefined && typeof apiKey !== 'string') {
    throw misconfigured("The API key is a text, and comes first: new SendOink('oink_live_...', { timeout: 10_000 }).");
  }

  const key = apiKey?.trim() ?? '';

  if (key === '') {
    throw misconfigured('There is no API key. Pass it to new SendOink(), or set SENDOINK_API_KEY. Keys are made in the dashboard, under API keys.');
  }

  // Said here: a header refused by fetch would come back in its error, key and all.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw misconfigured('The API key has a character no key has. Copy it again: it starts with oink_.');
  }

  return key;
}

/**
 * The address without a slash at its end. HTTPS, or the key would travel in the open; HTTP for this computer alone.
 */
function baseUrlOf(address: unknown): string {
  let url: URL;

  try {
    url = new URL(String(address));
  } catch {
    throw misconfigured('baseUrl is not an address, such as https://api.sendoink.com.');
  }

  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && /^(?:(?:.+\.)?localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname))) {
    throw misconfigured('baseUrl starts with https://, so that nobody on the way reads your key. Only an address of this computer may use http://.');
  }

  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw misconfigured('baseUrl has no user, password, question mark or hash: only where the API is.');
  }

  return url.origin + url.pathname.replace(/\/+$/, '');
}
