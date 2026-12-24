import { path } from '../encoding.js';
import type { List } from '../pages.js';
import type { RequestOptions, Transport } from '../transport.js';

export type DomainStatus = 'not_started' | 'pending' | 'verified' | 'temporary_failure' | 'failed';

export type DnsProblemCode =
  | 'missing'
  | 'doubled_name'
  | 'wrong_value'
  | 'multiple_records'
  | 'address_record'
  | 'not_cname'
  | 'wrong_target'
  | 'verified_elsewhere'
  | 'lookup_failed'
  | 'under_review';

/** A DNS record to publish, and what the last check found in its place. */
export interface DomainRecord {
  purpose: 'dkim' | 'return_path' | 'dmarc';
  type: 'TXT' | 'CNAME';
  name: string;
  value: string;
  /** Whether the domain cannot be verified without this record. */
  required: boolean;
  status: 'not_started' | 'pending' | 'verified' | 'failed';
  /** What is wrong with the record, and how to fix it. */
  problem: { code: DnsProblemCode; message: string } | null;
  found: string | string[] | null;
  last_checked_at: string | null;
}

export interface Domain {
  id: string;
  name: string;
  status: DomainStatus;
  /** The label of the return path record. */
  return_path: string;
  open_tracking: boolean;
  click_tracking: boolean;
  verified_at: string | null;
  last_checked_at: string | null;
  /** Since when the domain sends nothing, because it is past your plan's limits. */
  frozen_at: string | null;
  created_at: string;
}

export interface DomainWithRecords extends Domain {
  records: DomainRecord[];
}

export interface DomainTracking {
  /** Whether to count opens, with a one-pixel image. */
  open_tracking?: boolean;
  /** Whether to count clicks, by leading each link through SendOink's link domain. */
  click_tracking?: boolean;
}

export interface NewDomain extends DomainTracking {
  name: string;
  /** The label of the return path record. `bounces` when left out. */
  return_path?: string;
}

/** A link to the domain's DNS provider, where whoever manages the DNS adds the records with one click. */
export interface ConnectLink {
  /** Whether the DNS provider can add the records. If not, copy them by hand. */
  supported: boolean;
  dns_provider: string | null;
  /** One link, or none. Give it only to whoever manages the domain's DNS: it can also take the domain from your team. */
  links: { purpose: 'mail'; url: string }[];
}

export class Domains {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /** Returns every domain, newest first, without the DNS records. */
  async list(options?: RequestOptions): Promise<List<Domain>> {
    return this.#transport.request({ method: 'GET', path: '/domains', answer: 'list', repeatable: true }, options);
  }

  /** Adds a domain, and returns it with the DNS records to publish. */
  async create(domain: NewDomain, options?: RequestOptions): Promise<DomainWithRecords> {
    return this.#transport.request({ method: 'POST', path: '/domains', body: domain, answer: 'id', repeatable: false }, options);
  }

  /** Returns a domain with its DNS records, and what is wrong with each. */
  async get(id: string, options?: RequestOptions): Promise<DomainWithRecords> {
    return this.#transport.request({ method: 'GET', path: path`/domains/${id}`, answer: 'id', repeatable: true }, options);
  }

  /** Turns open and click tracking on or off, for the emails that you send from then on. */
  async update(id: string, tracking: DomainTracking, options?: RequestOptions): Promise<DomainWithRecords> {
    return this.#transport.request({ method: 'PATCH', path: path`/domains/${id}`, body: tracking, answer: 'id', repeatable: true }, options);
  }

  /** Checks the domain's DNS records now, and returns what it found. */
  async verify(id: string, options?: RequestOptions): Promise<DomainWithRecords> {
    return this.#transport.request({ method: 'POST', path: path`/domains/${id}/verify`, answer: 'id', repeatable: true }, options);
  }

  /** Returns a link that adds the DNS records with one click, if the domain's DNS provider supports it. */
  async connectLink(id: string, options?: RequestOptions): Promise<ConnectLink> {
    return this.#transport.request({ method: 'GET', path: path`/domains/${id}/connect-link`, answer: 'object', repeatable: true }, options);
  }

  /** Deletes a domain and the API keys that are restricted to it. */
  async delete(id: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/domains/${id}`, answer: 'id', repeatable: true }, options);
  }
}
