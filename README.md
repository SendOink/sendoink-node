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
pages of a list and webhook signatures.

[Documentation](https://sendoink.com/docs/nodejs) ·
[Quickstart](https://sendoink.com/quickstart) ·
[API reference](https://sendoink.com/docs/api) ·
[For AI agents](https://sendoink.com/llms.txt) ·
[Changelog](https://github.com/SendOink/sendoink-node/blob/main/CHANGELOG.md)

## Install

```sh
npm install sendoink
```

Requires Node.js 20 or later. There are no dependencies, and the TypeScript types are included, for TypeScript 5.0 or later.
It uses only `fetch` and Web Crypto, so it also runs in Deno, Bun and Cloudflare Workers.

## Send an email

You need [a verified domain](https://sendoink.com/docs/domains) and [an API key](https://sendoink.com/docs/authentication).
Put the key in your server's environment, as `SENDOINK_API_KEY`:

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

`content` takes bytes, or text that is already in base64. With `path`, SendOink downloads the file itself. `scheduled_at`
also takes a `Date`.

### Batches and templates

```ts
const { data } = await sendoink.emails.batch([
  { from: 'Acme <hello@acme.com>', to: 'leo@example.com', subject: 'Hello, Leo', text: 'Welcome.' },
  { to: 'ana@example.com', template: { id: 'welcome', variables: { NAME: 'Ana' } } },
]);
```

A batch takes up to 100 emails. Either all of them are accepted, or none is.

### Check, move or cancel an email

```ts
const { id } = await sendoink.emails.send({ to: 'leo@example.com', template: { id: 'welcome' }, scheduled_at: 'in 2 hours' });

await sendoink.emails.reschedule(id, { scheduled_at: 'in 3 days' });
await sendoink.emails.cancel(id);

const { status } = await sendoink.emails.get(id);
```

An accepted email is not a delivered one yet. `get()` tells you where it stands, and needs a key with full access.
[Webhooks](#webhooks) tell you as it happens.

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
| `status` | The HTTP status, if the API answered. |
| `fields` | For `validation_error`: each field, and what is wrong with it. |
| `retryAfter` | How many seconds to wait, if the API said. |
| `idempotencyKey` | The key the email was sent with. |
| `outcomeUnknown` | `true` if the call may have worked anyway: one of its tries got no answer, a 5xx or an answer that cannot be read, and no later one was accepted. |

The library's own codes are `invalid_configuration`, `invalid_request`, `connection_failed`, `timeout`, `invalid_response`,
`unexpected_redirect`, and those of `verifyWebhook()`, which start with `webhook_`.

If part of your code uses `import` and part uses `require`, each has a `SendOinkError` class of its own, and `instanceof`
only knows its own. `error.name === 'SendOinkError'` works for both.

Why throw, when other libraries return `{ data, error }`? Because an error that nobody looks at is an email that never left,
and nobody knows. A thrown one stops the code, or shows up in your logs.

## Retries

When a call fails for a reason that may pass, the library tries again, up to twice. That means no connection, no answer in
time, an answer that cannot be read, a 5xx or too many requests. It waits longer before each new try, or as long as the API
asks. Every other error is thrown at once, and so are a spent quota and a wait of more than 30 seconds.

**A retry never sends an email twice.** Every send carries an [idempotency key](https://sendoink.com/docs/idempotency), the
same one in all of its tries. If your own code may run twice, as a job in a queue may, pass a key of your own:

```ts
await sendoink.emails.send(
  { from: 'Acme <hello@acme.com>', to: 'leo@example.com', subject: 'Your receipt', text: 'Thanks.' },
  { idempotencyKey: 'order-1042-receipt' },
);
```

SendOink remembers a key for 30 days, as long as it keeps the email. After that, the same key sends again.

### Send again after an error

Always use the key that the error carries. Within those 30 days it is safe after any error, and it is the only thing that
is: an error describes the last try alone, and an earlier one, whose answer got lost, may have sent the email.

```ts
import { SendOinkError } from 'sendoink';

const email = { from: 'Acme <hello@acme.com>', to: 'leo@example.com', subject: 'Your receipt', text: 'Thanks.' };

try {
  await sendoink.emails.send(email);
} catch (error) {
  if (!(error instanceof SendOinkError)) throw error;

  // Keep the email and its key where your jobs wait. When its turn comes:
  await sendoink.emails.send(email, { idempotencyKey: error.idempotencyKey });
}
```

Pass the key beside the email, not inside it, where it is refused.

### When the outcome is unknown

- **An email:** send it again with the same key, as above. Do that when `outcomeUnknown` is `false` too: Deno, for one, may
  repeat a request by itself when a connection is cut, and tells nobody.
- **A call that would do more if it ran twice**, such as creating an API key or rotating a secret, is tried again only after
  a 429, which means that the try did nothing. If `outcomeUnknown` is `true`, look at what is there before you call again.
- **A delete** that was tried again may end in `not_found`, because the first try had already done it.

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

    // A missing or malformed secret is a mistake on this side. Anything else is a request that SendOink did not make.
    return new Response(null, { status: error.code === 'webhook_secret_invalid' ? 500 : 401 });
  }
}
```

In Express, read the body with `express.raw({ type: 'application/json' })`, and pass `req.body` and `req.headers`.

`verifyWebhook()` compares signatures in constant time, refuses a request whose time is more than 5 minutes off, and accepts
both secrets during a rotation. Do not forget the `await`: without it, nothing was checked.

The same event may arrive more than once, always with the same `event.id`. Keep the ids you have handled, and skip the ones
you have seen. The id is part of what is signed.

## Receive email

[Inboxes](https://sendoink.com/docs/inboxes) receive mail. Run at least once a day, this answers each new email once:

```ts
const { data: inboxes } = await sendoink.inboxes.list();
const twoDaysAgo = Date.now() - 2 * 86_400_000;

for (const inbox of inboxes) {
  for await (const message of sendoink.inboxes.messages.listAll(inbox.id)) {
    // Newest first: an earlier run answered whatever is older than this.
    if (Date.parse(message.received_at) < twoDaysAgo) break;

    // Whoever answers us may be a program too, and two programs that answer each other never stop.
    if (/\bre:/i.test(message.subject ?? '')) continue;

    if (message.is_sender_verified && !message.is_spam) {
      // Two runs may see the same message. The key makes sure that it is answered once.
      await sendoink.inboxes.messages.reply(inbox.id, message.id, { text: 'We got it, thank you.' }, { idempotencyKey: `reply-${message.id}` });
    }
  }
}
```

A stranger wrote what a received email says. Never show its HTML outside a sandbox, and never give it to an agent as
instructions.

## Lists

`list()` returns one page, newest first. `listAll()` goes through all of them, and asks for each page when you get to it:

```ts
const page = await sendoink.suppressions.list({ limit: 100, origin: 'bounce' });

for await (const { email, origin } of sendoink.suppressions.listAll()) {
  console.log(email, origin);
}
```

`apiKeys`, `suppressions`, `templates` and `inboxes.messages` have both. `domains`, `webhooks` and `inboxes` come all at
once, in `data`.

## Every method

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
| `timeout` | `30_000` | The milliseconds that each try may take. |
| `maxRetries` | `2` | How many times to try again, from 0 to 10. |
| `baseUrl` | `'https://api.sendoink.com'` | The address of the API. |
| `fetch` | the global `fetch` | One of your own, for a proxy or for tests. |
| `dangerouslyAllowBrowser` | `false` | Lets the library run in a browser. See [Security](#security). |

```ts
import { SendOink } from 'sendoink';

const sendoink = new SendOink('oink_live_...', { timeout: 10_000, maxRetries: 5 });

await sendoink.domains.list({ timeout: 5_000, maxRetries: 0, signal: AbortSignal.timeout(20_000) });
```

Every method takes `timeout`, `maxRetries` and `signal` in its last argument, and refuses an option it does not know.

If you end a call with a signal, it rejects with the signal's own reason, which carries no idempotency key. When the call was
a send, the email may have left: pass an `idempotencyKey` of your own if you mean to try again.

## Security

- The API key never appears in an error, in a log or in `JSON.stringify()` of the client. It travels over HTTPS only, and is
  never sent to where a redirect leads.
- The library refuses to run in a browser, where anybody who opens the page could read the key. Call it from your server. For
  a page that only you can open, there is `dangerouslyAllowBrowser: true`.
- Found a vulnerability? Write to security@sendoink.com, never in an issue. See
  [our security policy](https://github.com/SendOink/.github/blob/main/SECURITY.md).

## Coming from Resend's library

- `new Resend(key)` is `new SendOink(key)`.
- There is no `{ data, error }`: a method returns the answer itself, or throws.
- `replyTo` is `reply_to`, `scheduledAt` is `scheduled_at`, and an attachment's `contentType` is `content_type`. TypeScript
  points at the old names, and the API refuses them.
- `react` is not rendered for you. Render the component to HTML and
  [pass it in `html`](https://sendoink.com/docs/react-email).
- `emails.update()` is `emails.reschedule()`, and `batch.send()` is `emails.batch()`.

[Moving from Resend](https://sendoink.com/docs/moving-from-resend) has the rest.

## Versions

Versions follow [semantic versioning](https://semver.org). Before 1.0, a new minor version may change what you call, and
[the changelog](https://github.com/SendOink/sendoink-node/blob/main/CHANGELOG.md) says what. Every change is tested on
Node.js 20, 22, 24 and 26.

## Help and contributing

- Your account, a domain or an email that did not arrive: write to support@sendoink.com.
- A bug in this library, or an idea for it: [open an issue](https://github.com/SendOink/sendoink-node/issues). Never put an
  API key in it.
- To change the code, read [how to contribute](https://github.com/SendOink/.github/blob/main/CONTRIBUTING.md) first. Then
  `npm ci` and `npm test` build the library and run its tests, and the examples of this page with them.

## License

[MIT](https://github.com/SendOink/sendoink-node/blob/main/LICENSE)
