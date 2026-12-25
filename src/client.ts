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
  /** The address of the API. `https://api.sendoink.com` when left out. */
  baseUrl?: string;
  /** How long each try may take, in milliseconds. 30,000 when left out. */
  timeout?: number;
  /** How many times to try again, from 0 to 10. 2 when left out. */
  maxRetries?: number;
  /** A `fetch` of your own, for a proxy or for tests. The global `fetch` when left out. */
  fetch?: FetchLike;
  /**
   * Lets the library run in a web page, where anybody who opens it can read the key, and send email as you. The API takes no
   * calls from a page, so `baseUrl` has to be a server of your own.
   */
  dangerouslyAllowBrowser?: boolean;
}

/**
 * The client of the SendOink API. Without a key, it reads the one in the environment variable `SENDOINK_API_KEY`.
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
      all: 'options',
      one: 'an option of SendOink',
      hint: 'The API key comes first, before them.',
    });

    if (isBrowser() && dangerouslyAllowBrowser !== true) {
      throw misconfigured(
        'SendOink does not run in a browser: anybody who opens the page could read your API key, and send email as you. Call it from your server. If only you can open the page, set dangerouslyAllowBrowser to true, and baseUrl to a server of your own: the API takes no calls from a page.',
      );
    }

    if (fetch !== undefined && typeof fetch !== 'function') {
      throw misconfigured("fetch must be a function that takes the same arguments as the runtime's own.");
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
    throw misconfigured("The API key must be a string, and comes first: new SendOink('oink_live_...', { timeout: 10_000 }).");
  }

  const key = apiKey?.trim() ?? '';

  if (key === '') {
    throw misconfigured('There is no API key. Pass it to new SendOink(), or set SENDOINK_API_KEY. Keys are made in the dashboard: a live one under API keys, a test one under Sandbox.');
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
  try {
    const { protocol, hostname, username, password, search, hash, origin, pathname } = new URL(String(address));
    const isSafe = protocol === 'https:' || (protocol === 'http:' && /^(?:(?:.+\.)?localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(hostname));

    if (isSafe && username === '' && password === '' && search === '' && hash === '') {
      return origin + pathname.replace(/\/+$/, '');
    }
  } catch {
    // Not an address at all, which the message says too.
  }

  throw misconfigured(
    'baseUrl must be an https:// address, such as https://api.sendoink.com, without a user, a question mark or a hash. Only an address of this computer may use http://: over a network, anybody on the way could read your key.',
  );
}
