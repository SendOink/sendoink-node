import { path } from '../encoding.js';
import type { WebhookEventType } from '../events.js';
import type { List } from '../pages.js';
import type { RequestOptions, Transport } from '../transport.js';

/** An endpoint of yours that SendOink sends events to. */
export interface Webhook {
  id: string;
  endpoint: string;
  events: WebhookEventType[];
  status: 'enabled' | 'disabled';
  /**
   * Why SendOink disabled the endpoint: `failing` after 5 days of failed deliveries, `gone` after a response with status 410.
   * `null` if you disabled it, or if it is enabled.
   */
  disabled_reason: 'failing' | 'gone' | null;
  /** Since when the endpoint receives nothing, because it is past your plan's limits. */
  frozen_at: string | null;
  created_at: string;
}

export interface WebhookWithSecret extends Webhook {
  /** What `verifyWebhook()` checks each event with. Keep it on your server. */
  signing_secret: string;
}

export interface NewWebhook {
  /** A public `https://` URL, on port 443 or on one from 1024 up. */
  endpoint: string;
  events: readonly WebhookEventType[];
}

export interface WebhookChanges {
  endpoint?: string;
  events?: readonly WebhookEventType[];
  status?: 'enabled' | 'disabled';
}

export interface ReplayedDeliveries {
  /** How many deliveries SendOink will send again. */
  replayed: number;
  /**
   * Whether more failed deliveries are left. If so, call `replay()` again. If `replayed` is 0 too, wait until some of them
   * have gone out.
   */
  has_more: boolean;
}

export class Webhooks {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /** Returns every endpoint, newest first, without the signing secrets. */
  async list(options?: RequestOptions): Promise<List<Webhook>> {
    return this.#transport.request({ method: 'GET', path: '/webhooks', answer: 'list', repeatable: true }, options);
  }

  /** Adds an endpoint, and returns it with its signing secret. */
  async create(webhook: NewWebhook, options?: RequestOptions): Promise<WebhookWithSecret> {
    return this.#transport.request({ method: 'POST', path: '/webhooks', body: webhook, answer: 'id', repeatable: false }, options);
  }

  /** Returns an endpoint with its signing secret. */
  async get(id: string, options?: RequestOptions): Promise<WebhookWithSecret> {
    return this.#transport.request({ method: 'GET', path: path`/webhooks/${id}`, answer: 'id', repeatable: true }, options);
  }

  /** Changes the address, the events or the status of an endpoint. */
  async update(id: string, changes: WebhookChanges, options?: RequestOptions): Promise<WebhookWithSecret> {
    return this.#transport.request({ method: 'PATCH', path: path`/webhooks/${id}`, body: changes, answer: 'id', repeatable: true }, options);
  }

  /** Sends the failed deliveries of the last 7 days again, or only those since a time: up to 1,000 a call. */
  async replay(id: string, from?: { since?: Date | string }, options?: RequestOptions): Promise<ReplayedDeliveries> {
    return this.#transport.request({ method: 'POST', path: path`/webhooks/${id}/replay`, body: from ?? {}, answer: 'object', repeatable: false }, options);
  }

  /** Gives the endpoint a new signing secret, and returns it. For 24 hours, the old one works too. */
  async rotateSecret(id: string, options?: RequestOptions): Promise<WebhookWithSecret> {
    // Never tried again in the dark: twice in a day, and the secret your server has stops working at once.
    return this.#transport.request({ method: 'POST', path: path`/webhooks/${id}/rotate-secret`, answer: 'id', repeatable: false }, options);
  }

  /** Deletes an endpoint and its delivery log. */
  async delete(id: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/webhooks/${id}`, answer: 'id', repeatable: true }, options);
  }
}
