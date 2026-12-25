import { refused, SendOinkError } from './errors.js';
import { isPlain, kindOf, known, tagOf, typeOf } from './given.js';

/**
 * A path with an id in each of its places. No id has a slash, and one with a slash is refused: the API decodes it before it
 * looks for the route, and the email "<id>/attachments/0" would be whatever a stranger wrote in that file.
 */
export function path(parts: TemplateStringsArray, ...ids: unknown[]): string {
  return parts.reduce((address, part, index) => {
    const id = ids[index - 1];

    if (typeof id === 'string' && id.includes('/')) {
      throw refused(`Expected an id, but got ${shown(id)}.`);
    }

    return address + segment(id) + part;
  });
}

/**
 * A value as one part of an address: an id, or an email address, which may have a slash in it. `..` is refused: encoded it is
 * still `..`, and the address would lead to something else (deleting the message ".." of an inbox would delete the inbox).
 */
export function segment(value: unknown): string {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
    return String(value);
  }

  if (typeof value !== 'string' || value === '' || value === '.' || value === '..') {
    throw refused(`Expected an id, but got ${shown(value)}.`);
  }

  return encodeURIComponent(whole(value, 'The id'));
}

/**
 * The digits of an attachment's index, which is no id. They may be a text, as one from the address of a page is.
 */
export function digits(index: unknown): string {
  if ((typeof index === 'string' || typeof index === 'number') && /^\d+$/.test(String(index))) {
    return String(index);
  }

  throw refused(`Expected an index, 0 or more, but got ${shown(index)}.`);
}

function shown(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? `"${value}"` : kindOf(value);
}

/**
 * The parameters of a list that were given a value.
 */
export function query(parameters: unknown, names: readonly string[]): string {
  const given = Object.entries(
    known(parameters, names, refused, {
      all: 'parameters',
      one: 'a parameter of this list',
      hint: 'Options, such as timeout, go in the argument after them.',
    }),
  ).filter(([, value]) => value !== undefined && value !== null);

  return given.length === 0 ? '' : `?${given.map(([name, value]) => `${name}=${parameter(value, name)}`).join('&')}`;
}

/**
 * A text, a number, or true or false. A date goes as a body would have it, and is refused as in a body when it is none.
 */
function parameter(value: unknown, name: string): string {
  const plain: unknown = isWrittenByItself(value) ? JSON.parse(json(value, name)) : value;

  // As a text, anything else would be "[object Object]", or "a,b", and nothing would be found.
  if (typeof plain !== 'string' && typeof plain !== 'boolean' && typeof plain !== 'bigint' && !Number.isFinite(plain)) {
    throw refused(`${name} cannot be ${typeof value === 'number' ? value : kindOf(value)}.`);
  }

  return encodeURIComponent(whole(String(plain), name));
}

/** Whether an object says what it is without its fields: a date, those of Luxon and Day.js among them, or a text in a box. */
function isWrittenByItself(value: unknown): boolean {
  return typeof value === 'object' && value !== null && bytesOf(value) === undefined && ('toJSON' in value || ['String', 'Number', 'Boolean'].includes(tagOf(value)));
}

/**
 * The text as it is, or a refusal when half a character is in it, such as the half of an emoji that slice() leaves: the API
 * could read nothing of a request with one.
 */
function whole(text: string, name: string): string {
  if (/\p{Surrogate}/u.test(text)) {
    throw refused(`${name} contains half a character (a lone surrogate), which UTF-8 cannot encode.`);
  }

  return text;
}

/**
 * The body as JSON, with the bytes of an attachment in base64. What JSON would change or lose in silence is refused, by its
 * name: an invalid date becomes null, and the email would go out at once; a Headers or a Map becomes {}, and the email would
 * go without them.
 */
export function json(body: unknown, path = ''): string {
  try {
    return JSON.stringify(written(body, path, []));
  } catch (error) {
    throw error instanceof SendOinkError ? error : refused(`The request cannot be written as JSON: ${error instanceof Error ? error.message : typeof error}.`);
  }
}

/**
 * A value as JSON will have it, or a refusal of what JSON has no way to say. `within` are the objects it is in.
 */
function written(value: unknown, path: string, within: readonly unknown[]): unknown {
  const name = path === '' ? 'What you passed' : path;

  if (typeof value === 'string') {
    return whole(value, name);
  }

  if (value === null || typeof value === 'boolean' || Number.isFinite(value) || (value === undefined && !Array.isArray(within.at(-1)))) {
    return value;
  }

  if (typeof value !== 'object') {
    throw refused(`${name} is ${typeof value === 'number' ? value : kindOf(value)}, which JSON cannot hold.`);
  }

  const bytes = bytesOf(value);

  if (bytes !== undefined) {
    if (isAttachment(path)) {
      return base64(bytes);
    }

    throw refused(`${name} is bytes, but JSON has only text. Decode them first, with a TextDecoder. Files go in the content of attachments.`);
  }

  if (within.includes(value)) {
    throw refused(`${name} contains itself, which JSON cannot hold.`);
  }

  const around = [...within, value];

  // Dates, those of Luxon, Day.js and Temporal among them, and whatever else knows how to be written.
  if ('toJSON' in value && typeof value.toJSON === 'function') {
    const text: unknown = value.toJSON();

    if (text === null || text === undefined) {
      throw refused(`${name} is an invalid date, or another value that JSON cannot hold.`);
    }

    return written(text, path, around);
  }

  const tag = tagOf(value);

  // In a box, as the html`...` of Hono is a text: JSON writes what is in it.
  if (tag === 'String' || tag === 'Number' || tag === 'Boolean') {
    return written(tag === 'String' ? String(value) : value.valueOf(), path, around);
  }

  const at = (place: string | number) => (path === '' ? String(place) : `${path}.${place}`);

  if (Array.isArray(value)) {
    return Array.from(value, (item, index) => written(item, at(index), around));
  }

  if (tag === 'Promise') {
    throw refused(`${name} is a promise: await it first.`);
  }

  const lost = isPlain(value) ? undefined : lostOf(value);

  if (lost !== undefined) {
    throw refused(
      `${name} is a value of type ${typeOf(value)}, and JSON would lose what it holds${lost}. Pass ${isAttachment(path) ? 'its bytes: new Uint8Array(await file.arrayBuffer())' : 'a plain object, an array or a string made from it'}.`,
    );
  }

  return Object.fromEntries(
    Object.entries(value).map(([field, item]) => [whole(field, `A key of ${path === '' ? 'what you passed' : path}`), written(item, at(field), around)]),
  );
}

function isAttachment(path: string): boolean {
  return /^(?:.+\.)?attachments\.\d+\.content$/.test(path);
}

/**
 * What JSON would pass over in an object of a class, as the end of a sentence; undefined when it would write it whole.
 *
 * JSON writes the fields an object has of its own, so a row of a database or a form's object is whole. What a Map, a Blob or
 * an Error holds is no field, and an object with none has nothing to show for itself. Nor does JSON look at what comes from
 * the class, a getter above all, by which a class shows what it keeps in private: an email whose scheduled_at is one would
 * go out at once. A private field that no getter shows cannot be seen from here, and is private on purpose.
 */
function lostOf(value: object): string | undefined {
  if (tagOf(value) !== 'Object' || Object.keys(value).length === 0) {
    return '';
  }

  for (let from = Object.getPrototypeOf(value) as object; Object.getPrototypeOf(from) !== null; from = Object.getPrototypeOf(from) as object) {
    for (const [name, inherited] of Object.entries(Object.getOwnPropertyDescriptors(from))) {
      const isSeen = inherited.get !== undefined || (inherited.enumerable === true && typeof inherited.value !== 'function');

      if (isSeen && !Object.prototype.propertyIsEnumerable.call(value, name)) {
        return `: ${name}`;
      }
    }
  }

  return undefined;
}

/**
 * A view of a value that is bytes; undefined for any other. Asked by its tag, since a test runner may keep each file in a
 * realm of its own, where `instanceof` says no to the ArrayBuffer of another.
 */
export function bytesOf(value: unknown): Uint8Array | undefined {
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }

  return Object.prototype.toString.call(value) === '[object ArrayBuffer]' ? new Uint8Array(value as ArrayBuffer) : undefined;
}

export function base64(bytes: Uint8Array): string {
  const { Buffer } = globalThis as { Buffer?: { from(memory: ArrayBufferLike, start: number, length: number): { toString(encoding: 'base64'): string } } };

  // Where there is one, a hundred times faster: the loop below holds the process for half a second with 20 MB.
  if (typeof Buffer?.from === 'function') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }

  let binary = '';

  // A piece at a time: a call takes only so many arguments.
  for (let start = 0; start < bytes.length; start += 8192) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
  }

  return btoa(binary);
}
