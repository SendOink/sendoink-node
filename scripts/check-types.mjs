// Compiles what people write against the types in dist/, as different projects would: what has to compile, what must not,
// and every TypeScript example of the README.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const examples = 'test/types/.readme';

rmSync(`${root}/${examples}`, { recursive: true, force: true });
mkdirSync(`${root}/${examples}`);

const blocks = [...readFileSync(`${root}/README.md`, 'utf8').matchAll(/^```ts\n([\s\S]*?)^```$/gm)].map(([, code]) => code);

if (blocks.length < 5) {
  throw new Error(`Only ${blocks.length} examples were found in the README.`);
}

const readme = blocks.map((code, index) => {
  const file = `${examples}/${index + 1}.ts`;
  // Those that begin after the first example use the client it made, and one that is of a test calls the reader's app.
  const client = /\bsendoink = /.test(code) || !/\bsendoink\./.test(code) ? '' : "import { sendoink } from '../good.ts';\n";
  const app = /\bsignUp\(/.test(code) ? 'declare function signUp(address: string): Promise<void>;\n' : '';
  writeFileSync(`${root}/${file}`, `${client}${app}${code}\nexport {};\n`);
  return file;
});

const strict = ['--noEmit', '--strict', '--skipLibCheck', 'false', '--noUncheckedIndexedAccess', '--allowImportingTsExtensions', '--ignoreConfig'];

const projects = {
  'Node.js, ES modules': ['--module', 'nodenext', '--target', 'es2022', '--lib', 'es2023', '--types', 'node', '--exactOptionalPropertyTypes', 'test/types/good.ts', 'test/types/bad.ts', ...readme],
  'Node.js, CommonJS': ['--module', 'nodenext', '--target', 'es2022', '--lib', 'es2023', '--types', 'node', 'test/types/common.cts'],
  'a bundler, without the types of Node.js': ['--module', 'esnext', '--moduleResolution', 'bundler', '--target', 'es2022', '--lib', 'es2023,dom,dom.iterable', '--types', '', 'test/types/good.ts', 'test/types/bad.ts'],
};

let failed = false;

for (const [name, options] of Object.entries(projects)) {
  const { status } = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', ...strict, ...options], { cwd: root, stdio: 'inherit' });

  console.log(`${status === 0 ? 'Compiles' : 'Does not compile'}: ${name}`);
  failed ||= status !== 0;
}

rmSync(`${root}/${examples}`, { recursive: true, force: true });

process.exit(failed ? 1 : 0);
