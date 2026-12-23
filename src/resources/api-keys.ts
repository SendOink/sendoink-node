import { path, query } from '../encoding.js';
import { everyItem, type Page, type PageQuery } from '../pages.js';
import type { RequestOptions, Transport } from '../transport.js';

export interface ApiKey {
  id: string;
  name: string;
  /** `setup` is the key of an AI agent that is setting the team up, for an hour. */
  permission: 'full_access' | 'sending_access' | 'setup';
  /** The only domain it sends from. */
  domain_id: string | null;
  /** Its first characters, to tell keys apart. */
  token_start: string;
  last_used_at: string | null;
  /** When it stops by itself. */
  expires_at: string | null;
  created_at: string;
}

/** A key just made, with the key itself: this once, and never again. */
export interface CreatedApiKey extends ApiKey {
  token: string;
}

export type NewApiKey =
  | {
      name: string;
      /** What it may do. Only send, when left out. */
      permission?: 'sending_access';
      /** Hold it to one domain. */
      domain_id?: string;
    }
  | { name: string; permission: 'full_access'; domain_id?: never };

export class ApiKeys {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /** Lists the active keys, newest first, a page at a time. Never the keys themselves. */
  async list(page?: PageQuery, options?: RequestOptions): Promise<Page<ApiKey>> {
    return this.#transport.request({ method: 'GET', path: `/api-keys${query(page)}`, answer: 'list', repeatable: true }, options);
  }

  /** Every active key, page after page: `for await (const key of sendoink.apiKeys.listAll())`. */
  listAll(page: Omit<PageQuery, 'before'> = {}, options?: RequestOptions): AsyncGenerator<ApiKey, void, undefined> {
    return everyItem(page.after, (after) => this.list({ ...page, after }, options));
  }

  /** Makes a key. The key itself is in `token`, this once. */
  async create(key: NewApiKey, options?: RequestOptions): Promise<CreatedApiKey> {
    return this.#transport.request({ method: 'POST', path: '/api-keys', body: key, answer: 'id', repeatable: false }, options);
  }

  /** Stops a key at once. */
  async revoke(id: string, options?: RequestOptions): Promise<{ id: string; revoked: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/api-keys/${id}`, answer: 'id', repeatable: true }, options);
  }
}
