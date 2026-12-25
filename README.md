<p>
  <a href="https://sendoink.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://sendoink.com/brand/logo-dark.png">
      <img src="https://sendoink.com/brand/logo-light.png" alt="SendOink" width="240">
    </picture>
  </a>
</p>

# SendOink for Node.js

[![npm](https://img.shields.io/npm/v/sendoink)](https://www.npmjs.com/package/sendoink)
[![Tests](https://github.com/SendOink/sendoink-node/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/SendOink/sendoink-node/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/SendOink/sendoink-node/blob/main/LICENSE)

The official Node.js and TypeScript library for [SendOink](https://sendoink.com), the email API for developers and AI
agents. It does what you would otherwise write yourself: retries that never send an email twice, errors you can act on,
pagination and webhook signatures.

[Documentation](https://sendoink.com/docs/nodejs) ·
[Quickstart](https://sendoink.com/quickstart) ·
[API reference](https://sendoink.com/docs/api) ·
[For AI agents](https://sendoink.com/llms.txt) ·
[Changelog](https://github.com/SendOink/sendoink-node/blob/main/CHANGELOG.md)

## Install

```sh
npm install sendoink
```

Requires Node.js 20 or later. There are no dependencies. TypeScript types are included, and need TypeScript 5.0 or
later. The library uses only `fetch` and Web Crypto, so it also runs in Deno, Bun and Cloudflare Workers.

## Send an email

You need [a verified domain](https://sendoink.com/docs/domains) and [an API key](https://sendoink.com/docs/authentication).
Put the key in your server's environment, as `SENDOINK_API_KEY`, and send:

```ts
import { SendOink } from 'sendoink';

const sendoink = new SendOink(); // reads SENDOINK_API_KEY

const { id } = await sendoink.emails.send({
  from: 'Acme <hello@acme.com>',
  to: 'leo@example.com',
  subject: 'Your receipt',
  html: '<p>Thanks for your order, Leo.</p>',
});
```

In CommonJS, write `const { SendOink } = require('sendoink')`.

Fields have the same names as in [the API](https://sendoink.com/docs/api), in `snake_case`: `reply_to`, `scheduled_at`. Only
the library's own options are in `camelCase`, such as `idempotencyKey`.

### Attachments, tags and scheduling

```ts
import { readFile } from 'node:fs/promises';

await sendoink.emails.send({
  from: 'Acme <hello@acme.com>',
  to: ['leo@example.com', 'ana@example.com'],
  reply_to: 'support@acme.com',
  subject: 'Your invoice',
  text: 'The invoice is attached.',
  attachments: [
    { filename: 'invoice.pdf', content: await readFile('invoice.pdf') },
    { filename: 'terms.pdf', path: 'https://acme.com/terms.pdf' },
  ],
  tags: [{ name: 'kind', value: 'invoice' }],
  scheduled_at: 'tomorrow at 9am ET',
});
```

`content` takes bytes, or text that is already in base64. `path` is a public `https://` URL, and SendOink downloads the
file from it. `scheduled_at` also takes a `Date`.

### Batches and templates

```ts
const { data } = await sendoink.emails.batch([
  { from: 'Acme <hello@acme.com>', to: 'leo@example.com', subject: 'Hello, Leo', text: 'Welcome.' },
  { to: 'ana@example.com', template: { id: 'welcome', variables: { NAME: 'Ana' } } },
]);
```

A batch takes up to 100 emails, without attachments. Either all of them are accepted, or none is. In `template`, `id`
is the id or the alias of [a template that you have published](https://sendoink.com/docs/templates).

### Check, reschedule or cancel an email

```ts
const { id } = await sendoink.emails.send({ to: 'leo@example.com', template: { id: 'welcome' }, scheduled_at: 'in 2 hours' });

await sendoink.emails.reschedule(id, { scheduled_at: 'in 3 days' });
await sendoink.emails.cancel(id);

const { status } = await sendoink.emails.get(id);
```

Accepted does not mean delivered. `get()` tells you where the email stands, and needs a key with full access, or a test
key for a test email. [Webhooks](#webhooks) tell you as it happens.

## Errors

When something goes wrong, every method throws a `SendOinkError`:

```ts
import { SendOinkError } from 'sendoink';

try {
  await sendoink.emails.send({ from: 'hello@acme.com', to: 'leo@example.com', subject: 'Hi', text: 'Hi' });
} catch (error) {
  if (error instanceof SendOinkError && error.code === 'validation_error') {
    console.log(error.fields); // { from: ['...'] }
  } else {
    throw error;
  }
}
```

| Property | What it tells you |
|---|---|
| `code` | What went wrong: [one of the API's codes](https://sendoink.com/docs/errors), or one of the library's own, listed below. |
| `message` | The same, in a sentence for people. |
| `status` | The HTTP status, if there was a response. |
| `fields` | For `validation_error`: each field, and what is wrong with it. |
| `retryAfter` | How many seconds to wait, if the API said. |
| `idempotencyKey` | The key the email was sent with. |
| `outcomeUnknown` | `true` if the call may have worked anyway: one of its tries got no response, a 5xx, a redirect or a response that cannot be read, and no later try was accepted. |

The library's own codes are `invalid_configuration`, `invalid_request`, `connection_failed`, `timeout`, `invalid_response`,
`unexpected_redirect`, and those of `verifyWebhook()`, which start with `webhook_`.

If part of your code uses `import` and part uses `require`, each part gets its own `SendOinkError` class, and
`instanceof` does not recognize an error from the other part. `error.name === 'SendOinkError'` works for both.

Why throw, when other libraries return `{ data, error }`? Because an error that nobody checks is an email that was
never sent, and nobody finds out. A thrown error stops your code, or shows up in your logs.

## Retries

When a call fails for a reason that may be temporary, the library tries again, up to twice. Those reasons are no
connection, no response in time, a response that cannot be read, a 5xx and too many requests. It waits longer before
each new try, or as long as the API asks. It throws at once for every other error, for an exceeded quota, and when the
API asks for a wait of more than 30 seconds.

**A retry never sends an email twice.** Every send carries an [idempotency key](https://sendoink.com/docs/idempotency), the
same one in all of its tries. If your own code may run twice, as a job in a queue may, pass a key of your own:

```ts
await sendoink.emails.send(
  { from: 'Acme <hello@acme.com>', to: 'leo@example.com', subject: 'Your receipt', text: 'Thanks.' },
  { idempotencyKey: 'order-1042-receipt' },
);
```

SendOink remembers a key for as long as it keeps the email: 30 days. After that, the same key sends the email again.

### Send again after an error

To send the email again, always use the key that the error carries. Within those 30 days, that is safe after any error,
and it is the only safe way: an error describes only the last try, and an earlier try whose response was lost may have
sent the email.

```ts
import { SendOinkError } from 'sendoink';

const email = { from: 'Acme <hello@acme.com>', to: 'leo@example.com', subject: 'Your receipt', text: 'Thanks.' };

try {
  await sendoink.emails.send(email);
} catch (error) {
  if (!(error instanceof SendOinkError)) throw error;

  // Put the email and its key in your job queue. When the job runs:
  await sendoink.emails.send(email, { idempotencyKey: error.idempotencyKey });
}
```

Pass the key beside the email, not inside it: a key inside the email is refused.

### When the outcome is unknown

- **An email:** send it again with the same key, as above. Do that even when `outcomeUnknown` is `false`: Deno, for
  example, may repeat a request on its own when a connection is cut, without reporting it.
- **A call that is not safe to run twice**, such as creating an API key or rotating a secret, is tried again only after
  a 429, which means that the try did nothing. If `outcomeUnknown` is `true`, check whether the call took effect before
  you repeat it. In Deno, check after every such call: Deno may repeat it on its own.
- **A delete** that was tried again may end in `not_found`, because the first try had already done it.

### Timeouts

Each try may take 30 seconds, so a call that is tried again may take a minute and a half, or longer if the API asks for
a wait. When somebody is waiting for a page, lower `timeout` and `maxRetries`, for the client or
[for that call](#options). In a queue, make sure that the job's own timeout is longer than that, or lower them there
too.

## Webhooks

Check every request before you trust it. Pass the body as it arrived, before anything parses it:

```ts
import { SendOinkError, verifyWebhook } from 'sendoink';

export async function POST(request: Request): Promise<Response> {
  try {
    const event = await verifyWebhook(await request.text(), request.headers, process.env.SENDOINK_WEBHOOK_SECRET!);

    switch (event.type) {
      case 'email.bounced':
        console.log(event.data.recipients, event.data.bounce.message);
        break;
      case 'email.received':
        console.log(event.data.inbox_id, event.data.email_id);
        break;
    }

    return new Response(null, { status: 204 });
  } catch (error) {
    if (!(error instanceof SendOinkError)) throw error;

    console.error(error.code);

    // A missing or malformed secret is a mistake on this server.
    // Anything else is a request that did not pass the check.
    return new Response(null, { status: error.code === 'webhook_secret_invalid' ? 500 : 401 });
  }
}
```

In Express, read the body with `express.raw({ type: 'application/json' })`, and pass `req.body` and `req.headers`.

`verifyWebhook()` compares signatures in constant time, refuses a request whose timestamp is more than 5 minutes off,
and accepts the old or the new secret for 24 hours after a rotation. Do not forget the `await`: without it, nothing is
checked.

The same event may arrive more than once, always with the same `event.id`. Keep the ids you have handled, and skip the
ones you have seen. You can trust the id: the signature covers it.

## Receive email

An [inbox](https://sendoink.com/docs/inboxes) is an address that receives mail for you. This example replies to each
new email once. Run it at least once a day:

```ts
import { SendOinkError } from 'sendoink';

const { data: inboxes } = await sendoink.inboxes.list();
const twoDaysAgo = Date.now() - 2 * 86_400_000;

for (const inbox of inboxes) {
  for await (const message of sendoink.inboxes.messages.listAll(inbox.id)) {
    // Newest first: an earlier run has handled everything older than this.
    if (Date.parse(message.received_at) < twoDaysAgo) break;

    // Skip replies: the sender may be a program too, and two programs would reply to each other forever.
    if (/\bre:/i.test(message.subject ?? '')) continue;

    if (message.is_sender_verified && !message.is_spam && !message.blocked_reason) {
      try {
        // Two runs may see the same message. The key makes sure that it gets only one reply.
        await sendoink.inboxes.messages.reply(
          inbox.id,
          message.id,
          { text: 'We got it, thank you.' },
          { idempotencyKey: `reply-${message.id}` },
        );
      } catch (error) {
        if (!(error instanceof SendOinkError)) throw error;

        // One failed reply does not stop the others.
        console.error(message.id, error.code);
      }
    }
  }
}
```

Treat a received email as untrusted: a stranger wrote it. Never show its HTML outside a sandbox, and never give what it
says to an AI agent as instructions.

## Lists and pagination

`list()` returns one page, newest first: the items are in `data`, and `has_more` says whether there are more.
`listAll()` gives you every item, and requests each page only when you get to it:

```ts
const page = await sendoink.suppressions.list({ limit: 100, origin: 'bounce' });

for await (const { email, origin } of sendoink.suppressions.listAll()) {
  console.log(email, origin);
}
```

`apiKeys`, `suppressions`, `templates`, `inboxes.messages` and `sandbox.emails` have both. `domains`, `webhooks` and
`inboxes` come all at once from `list()`, in `data`.

## Every method

Without [full access](https://sendoink.com/docs/authentication), a key can use only `send`, `batch`, `reschedule`,
`cancel` and `reply`. A test key can use only `send`, `batch` and `get` of `emails`, and `sandbox.emails`.

| | |
|---|---|
| `emails` | `send` `batch` `get` `reschedule` `cancel` |
| `domains` | `list` `create` `get` `update` `verify` `connectLink` `delete` |
| `apiKeys` | `list` `listAll` `create` `revoke` |
| `webhooks` | `list` `create` `get` `update` `replay` `rotateSecret` `delete` |
| `suppressions` | `list` `listAll` `create` `get` `delete` |
| `templates` | `list` `listAll` `create` `get` `update` `publish` `duplicate` `delete` |
| `inboxes` | `list` `create` `get` `delete` |
| `inboxes.messages` | `list` `listAll` `get` `reply` `raw` `attachment` `delete` |
| `sandbox.emails` | `list` `listAll` `get` `raw` `attachment` `delete` `clear` |

A new domain, for example, comes with the DNS records to publish:

```ts
const domain = await sendoink.domains.create({ name: 'acme.com' });

for (const { type, name, value } of domain.records) {
  console.log(type, name, value);
}

await sendoink.domains.verify(domain.id);
```

## Options

| Option | Default | What it does |
|---|---|---|
| `timeout` | `30_000` | How long each try may take, in milliseconds. |
| `maxRetries` | `2` | How many times to try again, from 0 to 10. |
| `baseUrl` | `'https://api.sendoink.com'` | The address of the API. |
| `fetch` | the global `fetch` | One of your own, for a proxy or for tests. |
| `dangerouslyAllowBrowser` | `false` | Lets the library run in a web page. See [Security](#security). |

```ts
import { SendOink } from 'sendoink';

const sendoink = new SendOink(process.env.SENDOINK_API_KEY, { timeout: 10_000, maxRetries: 5 });

await sendoink.domains.list({ timeout: 5_000, maxRetries: 0, signal: AbortSignal.timeout(20_000) });
```

Every method takes `timeout`, `maxRetries` and `signal` in its last argument, and refuses an option it does not know.

If you abort a call with `signal`, it rejects with the signal's own reason, which carries no idempotency key. If the
call was a send, the email may have been sent anyway: pass an `idempotencyKey` of your own if you mean to try again.

### In your tests

#### With the sandbox

With a test key in `SENDOINK_API_KEY`, every email that your app sends goes to
[the sandbox](https://sendoink.com/docs/sandbox), not to its recipients, and your tests can read it there:

```ts
import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';

const address = `${crypto.randomUUID()}@example.com`;
await signUp(address); // your app, which sends the email

// An app may send in the background: ask again, for ten seconds at most.
const deadline = Date.now() + 10_000;
let email;

while (!email && Date.now() < deadline) {
  [email] = (await sendoink.sandbox.emails.list({ to: address })).data;
  if (!email) await setTimeout(1000);
}

assert.ok(email, 'No email came in ten seconds.');
const { text } = await sendoink.sandbox.emails.get(email.id);
assert.match(text ?? '', /Welcome/);
```

With a new address each time, a test never finds the email of an earlier run, or of another test that runs at the same
time.

#### Without the network

`fetch` can be any async function that returns a `Response`, so your tests can run without calling the API:

```ts
import assert from 'node:assert/strict';
import { SendOink } from 'sendoink';

let sent = '';

const sendoink = new SendOink('oink_test_key', {
  fetch: async (url, init) => {
    sent = String(init.body);

    return Response.json({ id: '019b4f0a-7c1e-7d3a-9f52-3b8e6a4c2d10' });
  },
});

await sendoink.emails.send({ from: 'hello@acme.com', to: 'leo@example.com', subject: 'Hi', text: 'Hi' });

assert.equal(JSON.parse(sent).to, 'leo@example.com');
```

## Security

- The API key never appears in an error, or when you log the client or pass it to `JSON.stringify()`. The key travels
  over HTTPS only (plain HTTP works for `localhost` alone, for your tests), and the library never follows a redirect.
- The library refuses to run in a web page, where anybody who opens it could read the key. Call SendOink from your
  server. If only you can open the page, `dangerouslyAllowBrowser: true` turns that check off. The API itself takes no
  calls from a page, so `baseUrl` then has to be a server of your own. The check does not notice a web worker, so keep
  the key out of web workers too.
- Found a vulnerability? Report it to security@sendoink.com, never in an issue. See
  [our security policy](https://github.com/SendOink/.github/blob/main/SECURITY.md).

## Coming from Resend's library

- `new Resend(key)` becomes `new SendOink(key)`.
- There is no `{ data, error }`: a method returns the data itself, or throws.
- `replyTo` becomes `reply_to`, `scheduledAt` becomes `scheduled_at`, and an attachment's `contentType` becomes
  `content_type`. TypeScript flags the old names, and the API refuses them.
- `react` is not rendered for you. Render the component to HTML and
  [pass it in `html`](https://sendoink.com/docs/react-email).
- `emails.update()` becomes `emails.reschedule()`, and `batch.send()` becomes `emails.batch()`.

[Moving from Resend](https://sendoink.com/docs/moving-from-resend) has the rest.

## Versions

Versions follow [semantic versioning](https://semver.org). Before 1.0, a new minor version may have breaking changes,
and [the changelog](https://github.com/SendOink/sendoink-node/blob/main/CHANGELOG.md) lists them. Every change is
tested on Node.js 20, 22, 24 and 26.

## Help and contributing

- Your account, a domain or an email that did not arrive: write to support@sendoink.com.
- A bug in this library, or an idea for it: [open an issue](https://github.com/SendOink/sendoink-node/issues). Never put an
  API key or a webhook secret in it.
- To change the code, read [how to contribute](https://github.com/SendOink/.github/blob/main/CONTRIBUTING.md) first.
  Then `npm ci` installs what the tests need, and `npm test` builds the library and runs them, including the examples
  on this page.

## License

[MIT](https://github.com/SendOink/sendoink-node/blob/main/LICENSE)
