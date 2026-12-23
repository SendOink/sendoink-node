import { path, query } from '../encoding.js';
import { everyItem, type Page, type PageQuery } from '../pages.js';
import type { RequestOptions, Transport } from '../transport.js';
import type { Addresses } from './emails.js';

export interface TemplateVariable {
  /** Letters, digits and `_`. */
  key: string;
  type: 'string' | 'number';
  /** What stands for it when an email brings no value. */
  fallback_value: string | number | null;
}

/** A template as lists have it, without what it says. */
export interface Template {
  id: string;
  name: string;
  /** A name to send it by, instead of its id. */
  alias: string | null;
  status: 'draft' | 'published';
  /** Whether the draft says something else than what is published. */
  has_unpublished_versions: boolean;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

/** A template with what its draft says. */
export interface TemplateWithContent extends Template {
  from: string | null;
  subject: string | null;
  reply_to: string[];
  html: string | null;
  text: string | null;
  variables: TemplateVariable[];
}

export interface NewTemplateVariable {
  key: string;
  /** `string` when left out. */
  type?: 'string' | 'number';
  /** Without one, an email that brings no value is refused. */
  fallback_value?: string | number | null;
  /** Resend's spelling: write `fallback_value`. */
  fallbackValue?: never;
}

/** What may change of a template. null empties a field, and `variables` is the whole list. */
export interface TemplateChanges {
  name?: string;
  alias?: string | null;
  from?: string | null;
  subject?: string | null;
  reply_to?: Addresses | null;
  /** `{{NAME}}` shows a value as text. `{{{NAME}}}` puts it in as it comes, HTML and all. */
  html?: string | null;
  text?: string | null;
  variables?: readonly NewTemplateVariable[] | null;
  /** Resend's spelling: write `reply_to`. */
  replyTo?: never;
}

export type NewTemplate = TemplateChanges & { name: string } & ({ html: string } | { text: string });

export class Templates {
  readonly #transport: Transport;

  constructor(transport: Transport) {
    this.#transport = transport;
  }

  /** Lists the templates, newest first, a page at a time, without what they say. */
  async list(page?: PageQuery, options?: RequestOptions): Promise<Page<Template>> {
    return this.#transport.request({ method: 'GET', path: `/templates${query(page)}`, answer: 'list', repeatable: true }, options);
  }

  /** Every template, page after page. */
  listAll(page: Omit<PageQuery, 'before'> = {}, options?: RequestOptions): AsyncGenerator<Template, void, undefined> {
    return everyItem(page.after, (after) => this.list({ ...page, after }, options));
  }

  /** Makes a template, as a draft: publish it before you send with it. */
  async create(template: NewTemplate, options?: RequestOptions): Promise<TemplateWithContent> {
    return this.#transport.request({ method: 'POST', path: '/templates', body: template, answer: 'id', repeatable: false }, options);
  }

  /** Reads a template by its id or its alias, with what its draft says. */
  async get(idOrAlias: string, options?: RequestOptions): Promise<TemplateWithContent> {
    return this.#transport.request({ method: 'GET', path: path`/templates/${idOrAlias}`, answer: 'id', repeatable: true }, options);
  }

  /** Changes the draft. The name and the alias change at once. */
  async update(idOrAlias: string, changes: TemplateChanges, options?: RequestOptions): Promise<TemplateWithContent> {
    return this.#transport.request({ method: 'PATCH', path: path`/templates/${idOrAlias}`, body: changes, answer: 'id', repeatable: true }, options);
  }

  /** Makes the draft what emails are made from. */
  async publish(idOrAlias: string, options?: RequestOptions): Promise<TemplateWithContent> {
    return this.#transport.request({ method: 'POST', path: path`/templates/${idOrAlias}/publish`, answer: 'id', repeatable: true }, options);
  }

  /** Copies a template into a new draft, with no alias. */
  async duplicate(idOrAlias: string, options?: RequestOptions): Promise<TemplateWithContent> {
    return this.#transport.request({ method: 'POST', path: path`/templates/${idOrAlias}/duplicate`, answer: 'id', repeatable: false }, options);
  }

  /** Deletes a template. Emails already made from it stay as they are. */
  async delete(idOrAlias: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/templates/${idOrAlias}`, answer: 'id', repeatable: true }, options);
  }
}
