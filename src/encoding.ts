import { refused, SendOinkError } from './errors.js';
import { kindOf, known } from './given.js';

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
    throw refused(`Expected an id, but got ${typeof value === 'string' || typeof value === 'number' ? `"${value}"` : kindOf(value)}.`);
  }

  return encodeURIComponent(whole(value, 'The id'));
}

/**
 * The parameters of a list that were given a value, each as a body would have it: a date is written the same way, and refused
 * the same way when it is none.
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

function parameter(value: unknown, name: string): string {
  const written: unknown = JSON.parse(json(value, name));

  // As a text it would be "[object Object]", or "a,b", and nothing would be found.
  if (typeof written === 'object') {
    throw refused(`${name} cannot be ${kindOf(value)}.`);
  }

  return encodeURIComponent(String(written));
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
 * Whether an object is one written with braces, or comes from JSON, in this realm or in another: a Map, a Headers or an
 * object of a class has something between it and the first of all prototypes.
 */
function isPlain(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === null || Object.getPrototypeOf(prototype) === null;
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

function tagOf(value: object): string {
  return Object.prototype.toString.call(value).slice('[object '.length, -1);
}

function typeOf(value: object): string {
  const tag = tagOf(value);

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
