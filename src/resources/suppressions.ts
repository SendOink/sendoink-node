import { path, query } from '../encoding.js';
import { everyItem, PAGE, type Page, type PageQuery } from '../pages.js';
import type { RequestOptions, Transport } from '../transport.js';

export type SuppressionOrigin = 'bounce' | 'complaint' | 'manual' | 'unsubscribe';

/** An address your team's email no longer goes to. */
export interface Suppression {
  id: string;
  email: string;
  origin: SuppressionOrigin;
  /** The email that put it there. */
  source_id: string | null;
  created_at: string;
}

export interface SuppressionQuery extends PageQuery {
  origin?: SuppressionOrigin;
}

export class Suppressions {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /** Lists the addresses, newest first, a page at a time. */
  async list(page?: SuppressionQuery, options?: RequestOptions): Promise<Page<Suppression>> {
    return this.#transport.request({ method: 'GET', path: `/suppressions${query(page, [...PAGE, 'origin'])}`, answer: 'list', repeatable: true }, options);
  }

  /** Every address, page after page. */
  listAll(page?: Omit<SuppressionQuery, 'before'>, options?: RequestOptions): AsyncGenerator<Suppression, void, undefined> {
    return everyItem(page, (query) => this.list(query, options));
  }

  /** Adds an address. One already there answers as it is. */
  async create(address: { email: string }, options?: RequestOptions): Promise<Suppression> {
    return this.#transport.request({ method: 'POST', path: '/suppressions', body: address, answer: 'id', repeatable: true }, options);
  }

  /** Looks an address up, by itself or by its id. */
  async get(emailOrId: string, options?: RequestOptions): Promise<Suppression> {
    return this.#transport.request({ method: 'GET', path: path`/suppressions/${emailOrId}`, answer: 'id', repeatable: true }, options);
  }

  /** Takes an address off the list, by itself or by its id. One that complained stays: `suppression_locked`. */
  async delete(emailOrId: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/suppressions/${emailOrId}`, answer: 'id', repeatable: true }, options);
  }
}
