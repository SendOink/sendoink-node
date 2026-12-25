import { path, query } from '../encoding.js';
import { everyItem, PAGE, type Page, type PageQuery } from '../pages.js';
import type { RequestOptions, Transport } from '../transport.js';

export interface ApiKey {
  id: string;
  name: string;
  /** `setup` is the key of an AI agent that sets your team up. It works for an hour. */
  permission: 'full_access' | 'sending_access' | 'setup';
  /** The only domain that the key may send from. `null` if it is not restricted to one. */
  domain_id: string | null;
  /** The first characters of the key, to tell keys apart. */
  token_start: string;
  last_used_at: string | null;
  /** When the key stops working by itself. `null` if it does not. */
  expires_at: string | null;
  created_at: string;
}

/** A new key, with the key itself. */
export interface CreatedApiKey extends ApiKey {
  /** The key itself. Store it now: no other call returns it. */
  token: string;
}

export type NewApiKey =
  | {
      name: string;
      /** What the key may do. When left out, it can only send email. */
      permission?: 'sending_access';
      /** Restricts the key to this domain: it may send from no other. */
      domain_id?: string;
    }
  | { name: string; permission: 'full_access'; domain_id?: never };

export class ApiKeys {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /**
   * Returns one page of the active live keys, newest first, never with the keys themselves. Test keys are not among them: they
   * are made and revoked in the dashboard, under Sandbox.
   */
  async list(page?: PageQuery, options?: RequestOptions): Promise<Page<ApiKey>> {
    return this.#transport.request({ method: 'GET', path: `/api-keys${query(page, PAGE)}`, answer: 'page', repeatable: true }, options);
  }

  /** Gives you every active live key, newest first, and requests each page only when you get to it. */
  listAll(page?: Omit<PageQuery, 'before'>, options?: RequestOptions): AsyncGenerator<ApiKey, void, undefined> {
    return everyItem(page, (query) => this.list(query, options));
  }

  /** Creates a key. The key itself is in `token`, and no other call returns it. */
  async create(key: NewApiKey, options?: RequestOptions): Promise<CreatedApiKey> {
    return this.#transport.request({ method: 'POST', path: '/api-keys', body: key, answer: 'id', repeatable: false }, options);
  }

  /** Revokes a key, which stops working right away. */
  async revoke(id: string, options?: RequestOptions): Promise<{ id: string; revoked: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/api-keys/${id}`, answer: 'id', repeatable: true }, options);
  }
}
