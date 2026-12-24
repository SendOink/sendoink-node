import { path, query } from '../encoding.js';
import { everyItem, PAGE, type Page, type PageQuery } from '../pages.js';
import type { RequestOptions, Transport } from '../transport.js';
import type { Addresses } from './emails.js';

export interface TemplateVariable {
  /** Letters, digits and `_`. */
  key: string;
  type: 'string' | 'number';
  /** The value to use when an email gives none. */
  fallback_value: string | number | null;
}

/** A template, as `list()` returns it: without its content. */
export interface Template {
  id: string;
  name: string;
  /** A name of your own for the template, which works wherever its id does. */
  alias: string | null;
  status: 'draft' | 'published';
  /** Whether the draft has changes that are not published. */
  has_unpublished_versions: boolean;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

/** A template with the content of its draft. */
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
  /** The value to use when an email gives none. Without one, the API refuses that email. */
  fallback_value?: string | number | null;
  /** Resend's spelling: write `fallback_value`. */
  fallbackValue?: never;
}

/** The fields to change. `null` empties a field, and `variables` replaces the whole list. */
export interface TemplateChanges {
  name?: string;
  alias?: string | null;
  from?: string | null;
  subject?: string | null;
  reply_to?: Addresses | null;
  /** `{{NAME}}` shows a value as text. `{{{NAME}}}` puts the value in as it is, HTML included. */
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

  /** Returns one page of the templates, newest first, without their content. */
  async list(page?: PageQuery, options?: RequestOptions): Promise<Page<Template>> {
    return this.#transport.request({ method: 'GET', path: `/templates${query(page, PAGE)}`, answer: 'page', repeatable: true }, options);
  }

  /** Gives you every template, newest first, and requests each page only when you get to it. */
  listAll(page?: Omit<PageQuery, 'before'>, options?: RequestOptions): AsyncGenerator<Template, void, undefined> {
    return everyItem(page, (query) => this.list(query, options));
  }

  /** Creates a template as a draft. Publish it before you send with it. */
  async create(template: NewTemplate, options?: RequestOptions): Promise<TemplateWithContent> {
    return this.#transport.request({ method: 'POST', path: '/templates', body: template, answer: 'id', repeatable: false }, options);
  }

  /** Returns a template with the content of its draft, by its id or its alias. */
  async get(idOrAlias: string, options?: RequestOptions): Promise<TemplateWithContent> {
    return this.#transport.request({ method: 'GET', path: path`/templates/${idOrAlias}`, answer: 'id', repeatable: true }, options);
  }

  /** Changes the draft: emails use it only after `publish()`. A new name or alias counts right away. */
  async update(idOrAlias: string, changes: TemplateChanges, options?: RequestOptions): Promise<TemplateWithContent> {
    return this.#transport.request({ method: 'PATCH', path: path`/templates/${idOrAlias}`, body: changes, answer: 'id', repeatable: true }, options);
  }

  /** Publishes the draft. Emails are made from it from then on. */
  async publish(idOrAlias: string, options?: RequestOptions): Promise<TemplateWithContent> {
    return this.#transport.request({ method: 'POST', path: path`/templates/${idOrAlias}/publish`, answer: 'id', repeatable: true }, options);
  }

  /** Copies a template into a new one, which is a draft and has no alias. */
  async duplicate(idOrAlias: string, options?: RequestOptions): Promise<TemplateWithContent> {
    return this.#transport.request({ method: 'POST', path: path`/templates/${idOrAlias}/duplicate`, answer: 'id', repeatable: false }, options);
  }

  /** Deletes a template. Emails that were already made from it do not change. */
  async delete(idOrAlias: string, options?: RequestOptions): Promise<{ id: string; deleted: true }> {
    return this.#transport.request({ method: 'DELETE', path: path`/templates/${idOrAlias}`, answer: 'id', repeatable: true }, options);
  }
}
