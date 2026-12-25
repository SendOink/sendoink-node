import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeApi, ID, refusal, rejection } from './fake-api.mjs';

const page = (from, to, has_more) => ({ body: { data: Array.from({ length: to - from }, (_, index) => ({ id: `id-${from + index}` })), has_more } });

const LISTS = {
  '/api-keys': (client) => client.apiKeys,
  '/suppressions': (client) => client.suppressions,
  '/templates': (client) => client.templates,
  [`/inboxes/${ID}/messages`]: (client) => ({ list: (...args) => client.inboxes.messages.list(ID, ...args), listAll: (...args) => client.inboxes.messages.listAll(ID, ...args) }),
  '/sandbox/emails': (client) => client.sandbox.emails,
};

for (const [path, resource] of Object.entries(LISTS)) {
  test(`${path}: every item of every page, once and in order`, async (t) => {
    const api = await fakeApi(t, page(0, 3, true), page(3, 6, true), page(6, 7, false));
    const ids = [];

    for await (const { id } of resource(api.client()).listAll({ limit: 3 })) {
      ids.push(id);
    }

    assert.deepEqual(ids, ['id-0', 'id-1', 'id-2', 'id-3', 'id-4', 'id-5', 'id-6']);
    assert.deepEqual(
      api.requests.map(({ url }) => url),
      [`${path}?limit=3`, `${path}?limit=3&after=id-2`, `${path}?limit=3&after=id-5`],
    );
  });

  test(`${path}: a page is asked for only once the one before was read`, async (t) => {
    const api = await fakeApi(t, page(0, 2, true), page(2, 4, false));

    for await (const { id } of resource(api.client()).listAll({ after: 'id-x' })) {
      if (id === 'id-1') break;
    }

    assert.deepEqual(
      api.requests.map(({ url }) => url),
      [`${path}?after=id-x`],
    );
  });
}

test('what a list is asked for holds for each of its pages, a date too', async (t) => {
  const api = await fakeApi(t, page(0, 1, true), page(1, 2, true), page(2, 3, false));
  const filter = { to: 'leo+news@example.com', subject: 'Your receipt', since: new Date('2026-12-24T12:00:00.500Z') };

  for await (const item of api.client().sandbox.emails.listAll(filter)) assert.ok(item);

  assert.deepEqual(
    api.requests.map(({ url }) => Object.fromEntries(new URL(url, api.url).searchParams)),
    [{}, { after: 'id-0' }, { after: 'id-1' }].map((place) => ({ ...filter, since: '2026-12-24T12:00:00.500Z', ...place })),
  );
});

test('every page is asked for with what listAll() was given, whatever becomes of it since', async (t) => {
  const api = await fakeApi(t, page(0, 1, true), page(1, 2, false));
  const filter = { to: 'leo@example.com', since: new Date('2026-12-24T12:00:00Z') };
  const items = api.client().sandbox.emails.listAll(filter);

  // One object for two lists, before the first of them was read.
  filter.to = 'ana@example.com';

  for await (const item of items) {
    assert.ok(item);
    filter.since.setUTCFullYear(2030);
  }

  assert.deepEqual(
    api.requests.map(({ url }) => decodeURIComponent(url)),
    ['/sandbox/emails?to=leo@example.com&since=2026-12-24T12:00:00.000Z', '/sandbox/emails?to=leo@example.com&since=2026-12-24T12:00:00.000Z&after=id-0'],
  );
});

test('an empty list ends at once', async (t) => {
  const api = await fakeApi(t, page(0, 0, false));

  for await (const item of api.client().suppressions.listAll({ origin: 'complaint' })) {
    assert.fail(JSON.stringify(item));
  }

  assert.deepEqual(
    api.requests.map(({ url }) => url),
    ['/suppressions?origin=complaint'],
  );
});

test('a page that leads nowhere is an error, never a loop without end', async (t) => {
  for (const [answers, requests] of [
    [[page(0, 0, true)], 1],
    [[page(0, 2, true), page(0, 2, true)], 2],
    [[page(0, 2, true), page(0, 0, true)], 2],
    // No id, or one that is none.
    ...[{ name: 'no id' }, { id: null }, { id: 7 }, { id: {} }].map((item) => [[{ body: { data: [item], has_more: true } }], 1]),
  ]) {
    const api = await fakeApi(t, ...answers);
    const error = await rejection(
      (async () => {
        for await (const item of api.client().templates.listAll()) assert.ok(item);
      })(),
    );

    assert.equal(error.code, 'invalid_response');
    assert.equal(error.message, 'The API said that there is another page, but gave no id to request it with.');
    assert.equal(api.requests.length, requests, JSON.stringify(answers));
  }

  // From the middle of a list, going on from nothing would begin it again.
  const api = await fakeApi(t, page(0, 0, true));
  const items = api.client().templates.listAll({ after: 'id-9' });
  assert.equal((await rejection(items.next())).code, 'invalid_response');
  assert.equal(api.requests.length, 1);
});

test('an error in the middle reaches whoever is reading, after what came before it', async (t) => {
  const api = await fakeApi(t, page(0, 2, true), refusal(403, 'insufficient_permissions'));
  const ids = [];
  const error = await rejection(
    (async () => {
      for await (const { id } of api.client().apiKeys.listAll()) ids.push(id);
    })(),
  );

  assert.equal(error.code, 'insufficient_permissions');
  assert.deepEqual(ids, ['id-0', 'id-1']);
});

test('the options of a call hold for each of its pages', async (t) => {
  const controller = new AbortController();
  const api = await fakeApi(t, page(0, 1, true), page(1, 2, false));
  const error = await rejection(
    (async () => {
      for await (const item of api.client().apiKeys.listAll({}, { signal: controller.signal })) {
        controller.abort(new Error(`Seen ${item.id}`));
      }
    })(),
  );

  assert.equal(error.message, 'Seen id-0');
  assert.equal(api.requests.length, 1);
});
