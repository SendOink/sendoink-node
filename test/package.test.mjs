import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import * as esm from 'sendoink';
import { VERSION } from '../dist/esm/version.js';
import { EMAIL, fakeApi, ID, KEY } from './fake-api.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const files = (path) => readdirSync(new URL(path, root), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => `${entry.parentPath ?? entry.path}/${entry.name}`);
const cjs = createRequire(import.meta.url)('sendoink');
const manifest = JSON.parse(read('package.json'));

test('import and require give the same three things', () => {
  assert.deepEqual(Object.keys(esm).sort(), ['SendOink', 'SendOinkError', 'verifyWebhook']);
  assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
  assert.notEqual(cjs.SendOink, esm.SendOink, 'one of the two builds was not looked at');
});

test('an error of one build is known in the other by its name, and not by its class', () => {
  const [error, other] = [cjs, esm].map(({ SendOink }) => {
    try {
      return new SendOink('');
    } catch (thrown) {
      return thrown;
    }
  });

  assert.ok(error instanceof cjs.SendOinkError);
  assert.ok(!(error instanceof esm.SendOinkError), 'if this holds one day, the note in the README may go');
  assert.equal(error.name, 'SendOinkError');
  assert.equal(other.name, error.name);
});

test('the CommonJS build works like the other', async (t) => {
  const api = await fakeApi(t, { body: { id: ID } });

  assert.deepEqual(await new cjs.SendOink(KEY, { baseUrl: api.url }).emails.send(EMAIL), { id: ID });
  await assert.rejects(cjs.verifyWebhook('', {}, 'x'), cjs.SendOinkError);
});

test('the version it says is the one it is published with', () => {
  const lock = JSON.parse(read('package-lock.json'));

  assert.deepEqual([VERSION, lock.version, lock.packages[''].version], Array(3).fill(manifest.version));
  assert.ok(read('CHANGELOG.md').includes(`\n## ${manifest.version}\n`));
});

test('it needs nothing at run time, and nothing runs when it is installed', () => {
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.peerDependencies, undefined);
  assert.equal(manifest.optionalDependencies, undefined);
  assert.deepEqual(Object.keys(manifest.devDependencies).sort(), ['@types/node', 'typescript']);

  for (const script of ['preinstall', 'install', 'postinstall', 'prepare']) {
    assert.equal(manifest.scripts[script], undefined, script);
  }
});

test('the workflow stages a version, with provenance or not at all, and never publishes one', () => {
  const workflow = read('.github/workflows/publish.yml');
  const commands = workflow.replace(/^\s*#.*$/gm, '');

  assert.deepEqual(commands.match(/npm (?:publish|stage|dist-tag|unpublish|exec)\b.*|npx .*/g), ['npm stage publish ./sendoink-*.tgz --ignore-scripts --provenance']);
  // An npm that knows how to stage comes with this Node.js, and no other is installed over it.
  assert.match(commands, /^  NODE: 24\.24\.0$/m);
  assert.deepEqual(commands.match(/node-version: .*/g), Array(2).fill('node-version: ${{ env.NODE }}'));
  // Where a version is published by hand, no provenance can be made, and asking for it here would stop that.
  assert.deepEqual(manifest.publishConfig, { access: 'public' });
});

test('one job alone may stage, and it runs nothing that came with the code', () => {
  const [build, stage] = read('.github/workflows/publish.yml').replace(/^\s*#.*$/gm, '').split(/^  stage:$/m);

  assert.match(stage, /^    environment: npm$/m);
  assert.match(stage, /^    permissions:\n      id-token: write\n    steps:$/m);
  assert.ok(!build.includes('id-token'));
  assert.match(build, /^permissions: \{\}$/m);
  assert.ok(!/checkout|npm (?:ci|install|run|test|pack)/.test(stage));
});

test('the page of a version is made by a job that may do nothing on npm, once the version is there', () => {
  const workflow = read('.github/workflows/release.yml');

  assert.match(workflow, /^permissions: \{\}$/m);
  assert.deepEqual(workflow.match(/^ +[a-z-]+: (?:read|write)(?:-all)?$/gm), ['      contents: write']);
  assert.deepEqual(workflow.match(/run: .*/g), ['run: sh .github/release.sh']);
  // Neither a request from outside starts it, nor is there anything in it that a request could take.
  assert.ok(!/pull_request|id-token|environment:|secrets\./.test(workflow));
  assert.match(read('.github/release.sh'), /until is_out "\$version"; do[^]*?done[^]*?gh release create "\$tag" --verify-tag /);
});

test('every action is GitHub\'s own, and held to a commit', () => {
  for (const file of files('.github/workflows')) {
    for (const [, action] of readFileSync(file, 'utf8').matchAll(/uses: (.*)/g)) {
      assert.match(action, /^actions\/[a-z-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    }
  }
});

/**
 * The library in a world of its own, which has the web's own APIs and nothing of Node.js, as edge runtimes do.
 */
function onTheEdge(fetch) {
  const context = createContext({ fetch, crypto, URL, URLSearchParams, TextEncoder, TextDecoder, AbortController, setTimeout, clearTimeout, atob, btoa });
  const modules = new Map();

  const load = (url) => {
    if (!modules.has(url.href)) {
      const module = { exports: {} };
      modules.set(url.href, module);

      runInContext(`(function (exports, require, module) {${readFileSync(url, 'utf8')}\n})`, context)(
        module.exports,
        (name) => {
          assert.match(name, /^\.\.?\//, `it asks for ${name}`);
          return load(new URL(name, url));
        },
        module,
      );
    }

    return modules.get(url.href).exports;
  };

  return { context, library: load(new URL('dist/cjs/index.js', root)) };
}

test('it runs with fetch and Web Crypto alone, and gives fetch nothing an edge runtime refuses', async () => {
  const asked = [];
  const { context, library } = onTheEdge(async (url, init) => {
    asked.push(init);
    return asked.length === 1 ? new Response('', { status: 500 }) : Response.json({ id: ID });
  });
  const content = runInContext('new Uint8Array([1, 2, 3])', context);

  assert.equal(runInContext('typeof process + typeof Buffer + typeof require', context), 'undefined'.repeat(3));
  assert.deepEqual({ ...(await new library.SendOink(KEY).emails.send({ ...EMAIL, attachments: [{ filename: 'a', content }] })) }, { id: ID });

  assert.equal(asked.length, 2);
  assert.deepEqual(Object.keys(asked[0]).sort(), ['body', 'headers', 'method', 'redirect', 'signal']);
  assert.equal(asked[0].redirect, 'manual');
  assert.equal(JSON.parse(asked[0].body).attachments[0].content, 'AQID');
});

test('it checks webhooks there too', async () => {
  const { library } = onTheEdge();
  const key = Buffer.alloc(32, 7);
  const body = '{"type":"email.sent","data":{}}';
  const at = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', key).update(`msg_1.${at}.${body}`).digest('base64');
  const headers = new Headers({ 'webhook-id': 'msg_1', 'webhook-timestamp': String(at), 'webhook-signature': `v1,${signature}` });
  const secret = `whsec_${key.toString('base64')}`;

  // Bytes of another realm, as a test runner that isolates its files has them.
  const event = await library.verifyWebhook(new TextEncoder().encode(body).buffer, headers, secret);
  assert.equal(`${event.id} ${event.type}`, 'msg_1 email.sent');
  await assert.rejects(library.verifyWebhook(`${body} `, headers, secret), { code: 'webhook_signature_invalid' });
});

test('no source map is published, nor points anywhere', () => {
  const built = files('dist');

  assert.ok(built.length > 20);
  assert.deepEqual(built.filter((name) => !/\.(?:js|d\.ts|json)$/.test(name)), []);
  assert.ok(built.every((name) => !readFileSync(name, 'utf8').includes('sourceMappingURL')));
});

test('every file of tests is one that runs', () => {
  const written = readdirSync(new URL('test', root)).filter((name) => name.endsWith('.test.mjs'));

  assert.ok(written.length > 5);
  assert.deepEqual(written.filter((name) => !manifest.scripts['test:unit'].includes(`test/${name}`)), []);
});
