import { refused, SendOinkError } from './errors.js';
import { known } from './given.js';

/**
 * A path with each value in it encoded, so that an id can only be an id. `..` is refused: encoded it is still `..`, and
 * the address would lead to something else (deleting the message ".." of an inbox would delete the inbox).
 */
export function path(parts: TemplateStringsArray, ...values: unknown[]): string {
  return parts.reduce((address, part, index) => address + segment(values[index - 1]) + part);
}

function segment(value: unknown): string {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
    return String(value);
  }

  if (typeof value !== 'string' || value === '' || value === '.' || value === '..') {
    throw refused(`Expected an id, and got ${typeof value === 'string' ? JSON.stringify(value) : typeof value}.`);
  }

  try {
    return encodeURIComponent(value);
  } catch {
    // Half of a surrogate pair, which no address can hold.
    throw refused('The id has characters that no address can hold.');
  }
}

/**
 * The parameters of a list that were given a value.
 */
export function query(parameters: unknown, names: readonly string[]): string {
  const given = Object.entries(
    known(parameters, names, refused, {
      all: 'The parameters of a list',
      one: 'a parameter of this list',
      hint: 'Options such as timeout go in the argument after them.',
    }),
  ).filter(([, value]) => value !== undefined && value !== null);

  return given.length === 0 ? '' : `?${new URLSearchParams(given.map(([name, value]) => [name, String(value)]))}`;
}

/**
 * The body as JSON, with the bytes of an attachment in base64. What JSON would change or lose in silence is refused, by its
 * name: an invalid date becomes null, and the email would go out at once; a Headers or a Map becomes {}, and the email would
 * go without them.
 */
export function json(body: unknown): string {
  try {
    return JSON.stringify(written(body, '', []));
  } catch (error) {
    throw error instanceof SendOinkError ? error : refused(`The request cannot be written as JSON: ${error instanceof Error ? error.message : typeof error}.`);
  }
}

/**
 * A value as JSON will have it, or a refusal of what JSON has no way to say. `within` are the objects it is in.
 */
function written(value: unknown, path: string, within: readonly unknown[]): unknown {
  const name = path === '' ? 'What you gave' : path;

  if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'undefined' && !Array.isArray(within.at(-1)))) {
    return value;
  }

  if (typeof value === 'number') {
    if (Number.isFinite(value)) {
      return value;
    }

    throw refused(`${name} is ${value}, which is not a number JSON can hold.`);
  }

  if (typeof value !== 'object') {
    throw refused(value === undefined ? `${name} is undefined.` : `${name} is a ${typeof value}, which JSON cannot hold.`);
  }

  const bytes = bytesOf(value);

  if (bytes !== undefined) {
    if (/^(?:.+\.)?attachments\.\d+\.content$/.test(path)) {
      return base64(bytes);
    }

    throw refused(`${name} is bytes. Turn them into text first: only the content of an attachment may be bytes.`);
  }

  if (within.includes(value)) {
    throw refused(`${name} holds itself.`);
  }

  const around = [...within, value];

  // Dates, those of Luxon, Day.js and Temporal among them, and whatever else knows how to be written.
  if ('toJSON' in value && typeof value.toJSON === 'function') {
    const text: unknown = value.toJSON();

    if (text === null || text === undefined) {
      throw refused(`${name} is an invalid date, or something else that JSON has no value for.`);
    }

    return written(text, path, around);
  }

  const at = (place: string | number) => (path === '' ? String(place) : `${path}.${place}`);

  if (Array.isArray(value)) {
    return Array.from(value, (item, index) => written(item, at(index), around));
  }

  if (!isPlain(value)) {
    throw refused(
      typeOf(value) === 'Promise'
        ? `${name} is a promise: await it first.`
        : `${name} is of the type ${typeOf(value)}, and what it holds would be lost. Give a plain object, a list or a text made from it.`,
    );
  }

  return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, written(item, at(field), around)]));
}

/**
 * Whether an object is one written with braces, or comes from JSON, in this realm or in another: a Map, a Headers or an
 * object of a class has something between it and the first of all prototypes.
 */
function isPlain(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

function typeOf(value: object): string {
  const tag = Object.prototype.toString.call(value).slice('[object '.length, -1);

  return tag === 'Object' && typeof value.constructor === 'function' && value.constructor.name !== '' ? value.constructor.name : tag;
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
