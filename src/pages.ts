import { refused, SendOinkError } from './errors.js';

/** A whole list, returned at once. */
export interface List<Item> {
  data: Item[];
}

/** One page of a list, newest first. */
export interface Page<Item> extends List<Item> {
  /** Whether there are more items after this page, or before it when you asked with `before`. */
  has_more: boolean;
}

export interface PageQuery {
  /** How many items a page has, from 1 to 100. 50 when left out. `listAll()` still gives you every item. */
  limit?: number;
  /** The id of the last item of the previous page. Returns the items after it. */
  after?: string;
  /** The id of the first item of the next page. Returns the items before it. Not together with `after`. */
  before?: string;
}

/** The names of a PageQuery. */
export const PAGE = ['limit', 'after', 'before'];

/**
 * Every item of every page, asking for a page only once the one before it was read. Each is asked for with what the query says
 * now: the caller may change the object, or a Date in it, while the pages are read.
 */
export function everyItem<Item extends { id: string }, Query extends Omit<PageQuery, 'before'>>(query: Query | undefined, read: (query: Query | undefined) => Promise<Page<Item>>): AsyncGenerator<Item, void, undefined> {
  return pageAfterPage(copyOf(query), read);
}

function copyOf<Query>(query: Query): Query {
  // Whatever is no object is for list() to refuse.
  if (typeof query !== 'object' || query === null || Array.isArray(query)) {
    return query;
  }

  return Object.fromEntries(Object.entries(query).map(([name, value]) => [name, value instanceof Date ? new Date(value) : value])) as Query;
}

async function* pageAfterPage<Item extends { id: string }, Query extends Omit<PageQuery, 'before'>>(query: Query | undefined, read: (query: Query | undefined) => Promise<Page<Item>>): AsyncGenerator<Item, void, undefined> {
  if ((query as PageQuery | undefined)?.before !== undefined) {
    throw refused('before is not a parameter of listAll(), which goes on to the end of the list. Pass after to start further on.');
  }

  let after = query?.after;
  // Asked for with what was given, whatever it is: list() is who judges it.
  let page = await read(query);

  for (;;) {
    yield* page.data;

    if (!page.has_more) {
      return;
    }

    const last: unknown = page.data.at(-1)?.id;

    // Without a new place to go on from, it would ask for the same page for ever.
    if (typeof last !== 'string' || last === after) {
      throw new SendOinkError('invalid_response', 'The API said that there is another page, but gave no id to request it with.');
    }

    after = last;
    page = await read({ ...query!, after });
  }
}
