import { path } from '../encoding.js';
import type { WebhookEventType } from '../events.js';
import type { List } from '../pages.js';
import type { RequestOptions, Transport } from '../transport.js';

/** An endpoint of yours that SendOink posts events to. */
export interface Webhook {
  id: string;
  endpoint: string;
  events: WebhookEventType[];
  status: 'enabled' | 'disabled';
  /** Why SendOink turned it off. null when you did. */
  disabled_reason: 'failing' | 'gone' | null;
  /** Since when it is past your plan's limits and gets nothing. */
  frozen_at: string | null;
  created_at: string;
}

export interface WebhookWithSecret extends Webhook {
  /** What `verifyWebhook()` checks each event with. Keep it on your server. */
  signing_secret: string;
}

export interface NewWebhook {
  /** An `https://` address anybody can reach, on port 443 or one from 1024 up. */
  endpoint: string;
  events: readonly WebhookEventType[];
}

export interface WebhookChanges {
  endpoint?: string;
  events?: readonly WebhookEventType[];
  status?: 'enabled' | 'disabled';
}

export interface ReplayedDeliveries {
  /** How many wait to be sent again. */
  replayed: number;
  /** Whether more failed ones are left: call it again. */
  has_more: boolean;
}

export class Webhooks {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /** Lists every endpoint, newest first, without its secret. */
  async list(options?: RequestOptions): Promise<List<Webhook>> {
    return this.#transport.request({ method: 'GET', path: '/webhooks', answer: 'list', repeatable: true }, options);
  }

  /** Adds an endpoint. The answer has its signing secret. */
  async create(webhook: NewWebhook, options?: RequestOptions): Promise<WebhookWithSecret> {
    return this.#transport.request({ method: 'POST', path: '/webhooks', body: webhook, answer: 'id', repeatable: false }, options);
  }

  /** Reads an endpoint, its signing secret included. */
  async get(id: string, options?: RequestOptions): Promise<WebhookWithSecret> {
    return this.#transport.request({ method: 'GET', path: path`/webhooks/${id}`, answer: 'id', repeatable: true }, options);
  }

  /** Changes the address, the events or the status. */
  async update(id: string, changes: WebhookChanges, options?: RequestOptions): Promise<WebhookWithSecret> {
    return this.#transport.request({ method: 'PATCH', path: path`/webhooks/${id}`, body: changes, answer: 'id', repeatable: true }, options);
  }

  /** Sends again what failed in the last 7 days, or since a time in them: up to 1,000 deliveries a call. */
  async replay(id: string, from?: { since?: Date | string }, options?: RequestOptions): Promise<ReplayedDeliveries> {
    return this.#transport.request({ method: 'POST', path: path`/webhooks/${id}/replay`, body: from ?? {}, answer: 'object', repeatable: false }, options);
  }

  /** Gives the endpoint a new secret. The one before signs too, for 24 hours. */
  async rotateSecret(id: string, options?: RequestOptions): Promise<WebhookWithSecret> {
    // Never tried again in the dark: twice in a day, and the secret your server has stops working at once.
    return this.#transport.request({ method: 'POST', path: path`/webhooks/${id}/rotate-secret`, answer: 'id', repeatable: false }, options);
  }

  /** Deletes an endpoint, and its log of deliveries. */
  async delete(id: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/webhooks/${id}`, answer: 'id', repeatable: true }, options);
  }
}
