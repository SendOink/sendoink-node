import { refused, SendOinkError } from './errors.js';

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
export function query(parameters: object = {}): string {
  const given = Object.entries(parameters).filter(([, value]) => value !== undefined && value !== null);

  return given.length === 0 ? '' : `?${new URLSearchParams(given.map(([name, value]) => [name, String(value)]))}`;
}

/**
 * The body as JSON. The bytes of an attachment become base64. What JSON would turn into something else in silence is
 * refused: an invalid date becomes null, and the email would go out at once instead of being scheduled.
 */
export function json(body: unknown): string {
  try {
    return JSON.stringify(body, function (this: Record<string, unknown>, name: string, value: unknown): unknown {
      const given = this[name];

      if (given instanceof Date && Number.isNaN(given.getTime())) {
        throw refused(`${name} is an invalid date.`);
      }

      if (typeof given === 'number' && !Number.isFinite(given)) {
        throw refused(`${name} is ${given}, which is not a number JSON can hold.`);
      }

      if (bytesOf(given) !== undefined) {
        throw refused(`${name} is bytes. Turn them into text first: only the content of an attachment may be bytes.`);
      }

      // From the attachment itself, before JSON gets to its content: a Buffer would first become a list of numbers.
      if (typeof value === 'object' && value !== null && 'content' in value) {
        const content = bytesOf(value.content);

        return content === undefined ? value : { ...value, content: base64(content) };
      }

      return value;
    });
  } catch (error) {
    throw error instanceof SendOinkError ? error : refused(`The request cannot be written as JSON: ${(error as Error).message}`);
  }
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
