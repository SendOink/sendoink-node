import { query, segment } from '../encoding.js';
import { everyItem, PAGE, type Page, type PageQuery } from '../pages.js';
import type { RequestOptions, Transport } from '../transport.js';

export type SuppressionOrigin = 'bounce' | 'complaint' | 'manual' | 'unsubscribe';

/** An address that your team's email no longer goes to. */
export interface Suppression {
  id: string;
  email: string;
  origin: SuppressionOrigin;
  /** The email that put the address on the list, if any. */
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

  /** Returns one page of the suppression list, newest first. */
  async list(page?: SuppressionQuery, options?: RequestOptions): Promise<Page<Suppression>> {
    return this.#transport.request({ method: 'GET', path: `/suppressions${query(page, [...PAGE, 'origin'])}`, answer: 'page', repeatable: true }, options);
  }

  /** Gives you every address on the list, newest first, and requests each page only when you get to it. */
  listAll(page?: Omit<SuppressionQuery, 'before'>, options?: RequestOptions): AsyncGenerator<Suppression, void, undefined> {
    return everyItem(page, (query) => this.list(query, options));
  }

  /** Adds an address to the list. If it is already there, returns it as it is. */
  async create(address: { email: string }, options?: RequestOptions): Promise<Suppression> {
    return this.#transport.request({ method: 'POST', path: '/suppressions', body: address, answer: 'id', repeatable: true }, options);
  }

  /** Returns an entry of the list, by its address or its id. The API returns `not_found` if the address is not there. */
  async get(emailOrId: string, options?: RequestOptions): Promise<Suppression> {
    return this.#transport.request({ method: 'GET', path: `/suppressions/${segment(emailOrId)}`, answer: 'id', repeatable: true }, options);
  }

  /**
   * Removes an entry from the list, by its address or its id. An address that complained stays there: the API returns
   * `suppression_locked`.
   */
  async delete(emailOrId: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: `/suppressions/${segment(emailOrId)}`, answer: 'id', repeatable: true }, options);
  }
}
