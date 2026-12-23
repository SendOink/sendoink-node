// Builds dist/: ES modules, CommonJS, and the types of each.
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function compile(...options) {
  const { status } = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json', ...options], { cwd: root, stdio: 'inherit' });

  if (status !== 0) {
    process.exit(1);
  }
}

rmSync(`${root}/dist`, { recursive: true, force: true });

compile();
compile('--module', 'commonjs', '--moduleResolution', 'bundler', '--verbatimModuleSyntax', 'false', '--outDir', 'dist/cjs');

// The package is one of ES modules: this folder is not.
writeFileSync(`${root}/dist/cjs/package.json`, '{ "type": "commonjs" }\n');
