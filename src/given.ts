import type { SendOinkError } from './errors.js';

/**
 * An object of names that the caller may leave out, such as the options: null and undefined are nothing given. Any name
 * nobody would read is refused, since passed over in silence a misspelt `idempotencyKey` is an email sent twice.
 */
export function known(given: unknown, names: readonly string[], refuse: (message: string) => SendOinkError, what: { all: string; one: string; hint: string }): Record<string, unknown> {
  const object = objectOrNothing(given, refuse, what.all);

  for (const name of Object.keys(object)) {
    if (object[name] !== undefined && !names.includes(name)) {
      throw refuse(`${name} is not ${what.one}, which are ${names.slice(0, -1).join(', ')} and ${names.at(-1)}. ${what.hint}`);
    }
  }

  return object;
}

export function objectOrNothing(given: unknown, refuse: (message: string) => SendOinkError, what: string): Record<string, unknown> {
  if (given === undefined || given === null) {
    return {};
  }

  if (typeof given !== 'object' || Array.isArray(given)) {
    throw refuse(`${what} are an object, and got ${Array.isArray(given) ? 'a list' : `a ${typeof given}`}.`);
  }

  return given as Record<string, unknown>;
}
