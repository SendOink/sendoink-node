import type { SendOinkError } from './errors.js';

/**
 * An object of names that the caller may leave out, such as the options: null and undefined are nothing given. Any name
 * nobody would read is refused, since passed over in silence a misspelt `idempotencyKey` is an email sent twice.
 */
export function known(given: unknown, names: readonly string[], refuse: (message: string) => SendOinkError, what: { all: string; one: string; hint: string }): Record<string, unknown> {
  const object = objectOrNothing(given, refuse, what.all);

  for (const name of Object.keys(object)) {
    if (object[name] !== undefined && !names.includes(name)) {
      throw refuse(`${name} is not ${what.one}. The ${what.all} are ${names.slice(0, -1).join(', ')} and ${names.at(-1)}. ${what.hint}`);
    }
  }

  return object;
}

export function objectOrNothing(given: unknown, refuse: (message: string) => SendOinkError, what: string): Record<string, unknown> {
  if (given === undefined || given === null) {
    return {};
  }

  if (typeof given !== 'object' || Array.isArray(given)) {
    throw refuse(`Expected the ${what} as an object, but got ${kindOf(given)}.`);
  }

  return given as Record<string, unknown>;
}

/** What a value is, as a message says it. */
export function kindOf(value: unknown): string {
  if (value === undefined || value === null) {
    return String(value);
  }

  if (typeof value !== 'object') {
    return `a ${typeof value}`;
  }

  return Array.isArray(value) ? 'an array' : isPlain(value) ? 'an object' : `a value of type ${typeOf(value)}`;
}

/**
 * Whether an object is one written with braces, or comes from JSON, in this realm or in another: a Map, a Headers or an
 * object of a class has something between it and the first of all prototypes.
 */
export function isPlain(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === null || Object.getPrototypeOf(prototype) === null;
}

export function tagOf(value: object): string {
  return Object.prototype.toString.call(value).slice('[object '.length, -1);
}

export function typeOf(value: object): string {
  const tag = tagOf(value);

  return tag === 'Object' && typeof value.constructor === 'function' && value.constructor.name !== '' ? value.constructor.name : tag;
}
