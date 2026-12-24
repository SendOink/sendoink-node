// The types of the library against what the API returns. A field that the API has and a type does not is one that no editor
// shows, and nobody would notice.
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/**
 * The same client, or a part of one, that adds all that its methods return to `returned`, each value with the method's name.
 */
export function typed(part, returned, prefix = '') {
  return new Proxy(part, {
    get(_, name) {
      const value = part[name];
      const keep = (item) => {
        returned.push([`${prefix}${name}`, item]);

        return item;
      };

      if (typeof value !== 'function') {
        return typeof value === 'object' ? typed(value, returned, `${prefix}${name}.`) : value;
      }

      if (name === 'listAll') {
        return async function* (...args) {
          for await (const item of value.apply(part, args)) yield keep(item);
        };
      }

      return async (...args) => keep(await value.apply(part, args));
    },
  });
}

/**
 * Where a value is not of the type that its method declares: a field too many or too few, or something else in one. No type is
 * left when the tests run, so the values are written down as TypeScript, and the compiler says.
 */
export function mistakes(returned) {
  const file = `test/types/.returned-${process.pid}.ts`;
  const values = returned.filter(([, value]) => !(value instanceof Uint8Array));
  const lines = [
    "import type { SendOink } from 'sendoink';",
    'type Of<Method> = Method extends (...args: never) => Promise<infer Value> ? Value : Method extends (...args: never) => AsyncGenerator<infer Item> ? Item : never;',
    ...values.map(([name, value], index) => `export const _${index}: Of<SendOink['${name.replaceAll('.', "']['")}']> = ${JSON.stringify(value)};`),
  ];

  try {
    writeFileSync(`${root}/${file}`, lines.join('\n'));

    const options = ['--noEmit', '--strict', '--exactOptionalPropertyTypes', '--module', 'nodenext', '--target', 'es2022', '--lib', 'es2023', '--types', 'node', '--ignoreConfig', '--pretty', 'false'];
    const { status, stdout, stderr } = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', ...options, file], { cwd: root, encoding: 'utf8' });
    const found = [...stdout.matchAll(/^\S+\((\d+),\d+\): error TS\d+: (.*)$/gm)].map(([, line, message]) => `${values[line - 3]?.[0] ?? 'the types'}: ${message}`);

    if (status !== 0 && found.length === 0) {
      throw new Error(`The compiler failed: ${stdout}${stderr}`);
    }

    return found;
  } finally {
    rmSync(`${root}/${file}`, { force: true });
  }
}
