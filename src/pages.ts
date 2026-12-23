import { SendOinkError } from './errors.js';

/** A list that comes all at once. */
export interface List<Item> {
  data: Item[];
}

/** One page of a list, newest first. */
export interface Page<Item> extends List<Item> {
  /** Whether there is more past this page. */
  has_more: boolean;
}

export interface PageQuery {
  /** How many a page has: 1 to 100, 50 when left out. */
  limit?: number;
  /** The id of the last item of the page before. */
  after?: string;
  /** The id of the first item of the page after. Not with `after`. */
  before?: string;
}

/**
 * Every item of every page, asking for a page only once the one before it was read.
 */
export async function* everyItem<Item extends { id: string }>(from: string | undefined, read: (after: string | undefined) => Promise<Page<Item>>): AsyncGenerator<Item, void, undefined> {
  for (let after = from; ; ) {
    const page = await read(after);

    yield* page.data;

    if (!page.has_more) {
      return;
    }

    const last = page.data.at(-1)?.id;

    // Without a new place to go on from, it would ask for the same page for ever.
    if (last === undefined || last === after) {
      throw new SendOinkError('invalid_response', 'The API said there is another page, and gave nothing to ask for it with.');
    }

    after = last;
  }
}
