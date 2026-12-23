# SendOink for Node.js

The official library for [SendOink](https://sendoink.com), the email API for developers and AI agents.

```sh
npm install sendoink
```

It needs Node.js 20 or later and has no dependencies. It asks for nothing but `fetch` and Web Crypto, so it runs in Deno,
Bun and Cloudflare Workers too. TypeScript types are included, for TypeScript 5.0 or later.

## Send an email

```ts
import { SendOink } from 'sendoink';

const sendoink = new SendOink('oink_live_...');

const { id } = await sendoink.emails.send({
  from: 'Acme <hello@acme.com>',
  to: 'leo@example.com',
  subject: 'Your receipt',
  html: '<p>Thanks for your order, Leo.</p>',
});
```

You need [a verified domain](https://sendoink.com/docs/domains) and
[an API key](https://sendoink.com/docs/authentication). Without a key in the code, the library reads `SENDOINK_API_KEY`:
`new SendOink()`.

With CommonJS: `const { SendOink } = require('sendoink')`.

Fields are written as in [the API's documentation](https://sendoink.com/docs/api), in `snake_case`: `reply_to`,
`scheduled_at`. Only the library's own options, such as `idempotencyKey`, are in `camelCase`.

### Attachments, tags and a time to send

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

`content` takes bytes, or a text that is already in base64. `scheduled_at` takes a `Date` too.

### Many at once, and from a template

```ts
const { data } = await sendoink.emails.batch([
  { from: 'Acme <hello@acme.com>', to: 'leo@example.com', subject: 'Hello, Leo', text: 'Welcome.' },
  { to: 'ana@example.com', template: { id: 'welcome', variables: { NAME: 'Ana' } } },
]);
```

A batch has up to 100 emails, accepted all together or not at all.

### Follow, move or cancel it

```ts
const { id } = await sendoink.emails.send({ to: 'leo@example.com', template: { id: 'welcome' }, scheduled_at: 'in 2 hours' });

await sendoink.emails.reschedule(id, { scheduled_at: new Date('2027-01-04T09:00:00Z') });
await sendoink.emails.cancel(id);

const { status } = await sendoink.emails.get(id);
```

An email that was accepted is not delivered yet. `get()` says where it stands, and needs a key with full access;
[webhooks](#webhooks) tell you by themselves.

## Errors

Every method throws a `SendOinkError` when something goes wrong.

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

| Property | What it has |
|---|---|
| `code` | What went wrong: [one of the API's codes](https://sendoink.com/docs/errors), or one of the library's own, below. |
| `message` | The same, for a person to read. |
| `status` | The HTTP status, when the API answered. |
| `fields` | With `validation_error`: each field, and what is wrong with it. |
| `retryAfter` | The seconds to wait, when the API said how many. |
| `idempotencyKey` | The key the email was sent with. |
| `outcomeUnknown` | `true` when it may have been done all the same: a try got no answer, a 5xx or one that cannot be read, and no later one was accepted. |

The library's own codes: `invalid_configuration`, `invalid_request`, `connection_failed`, `timeout`, `invalid_response`,
`unexpected_redirect`, and those of `verifyWebhook()`, which start with `webhook_`.

If one part of your program uses `import` and another `require`, there are two classes called `SendOinkError`, and
`instanceof` knows only its own. `error.name === 'SendOinkError'` holds for both.

Why it throws, where others return `{ data, error }`: an error nobody looked at would be an email that never left, and
nobody would know. One that is thrown stops the code, or shows in your logs.

## Retries

A call that fails for a moment (no connection, no answer in time or none that can be read, a 5xx, too many requests) is
tried again up to twice, after a pause that grows, or the one the API asks for. Any other refusal is thrown at once, and so
is a wait of more than 30 seconds or a spent quota.

**Trying again never sends an email twice.** Each send carries an [idempotency key](https://sendoink.com/docs/idempotency),
the same in all of its tries. Give one of your own when your code may run twice, as in a queue. It holds for 30 days, as
long as SendOink keeps the email: after that, the same key sends again.

```ts
await sendoink.emails.send(
  { from: 'Acme <hello@acme.com>', to: 'leo@example.com', subject: 'Your receipt', text: 'Thanks.' },
  { idempotencyKey: 'order-1042-receipt' },
);
```

**After any error of a send, sending it again with `error.idempotencyKey` within those days is safe, and it is the only safe
way.** The error is of the last try alone: a `rate_limit_exceeded` may come after a try whose answer was lost, and that one
may have sent the email. `error.outcomeUnknown` is `true` then. A `false` is no reason to use another key: Deno, for one,
sends a request again by itself when a connection it kept is cut, and tells nobody.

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

The key goes beside the email and not in it, where it is refused.

What would do more when done twice, such as making an API key or rotating a secret, is tried again only after a 429, which
says that this try did nothing. When its `outcomeUnknown` is `true`, look at what is there before you do it again. A delete
that is tried again may end in `not_found`: the first try had done it.

## Webhooks

Check each request before you trust it. Pass the body as it arrived, before anything parses it:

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

    // A secret that is missing or is not one is a mistake here. Anything else is a request SendOink did not make.
    return new Response(null, { status: error.code === 'webhook_secret_invalid' ? 500 : 401 });
  }
}
```

In Express, read the body with `express.raw({ type: 'application/json' })`, and pass `req.body` and `req.headers`.

It checks the signature in constant time, refuses a request more than 5 minutes away from now, and takes either secret
during a rotation. Do not forget the `await`: without it, nothing was checked.

The same event may come more than once, with the same `event.id`. Keep the ids of those you have handled, and pass over one
that comes again. The id is part of what was signed.

## Lists

`list()` gives a page, newest first. `listAll()` goes through every page, and asks for each one as you get there:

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

```ts
const domain = await sendoink.domains.create({ name: 'acme.com' });

for (const { type, name, value } of domain.records) {
  console.log(type, name, value);
}

await sendoink.domains.verify(domain.id);
```

```ts
const { data: inboxes } = await sendoink.inboxes.list();
const twoDaysAgo = Date.now() - 2 * 86_400_000;

for (const inbox of inboxes) {
  for await (const message of sendoink.inboxes.messages.listAll(inbox.id)) {
    // Newest first. Run every day or more often, an earlier run answered what is older than this.
    if (Date.parse(message.received_at) < twoDaysAgo) break;

    // Who answers us may be a program too, and two programs that answer each other never stop.
    if (/\bre:/i.test(message.subject ?? '')) continue;

    if (message.is_sender_verified && !message.is_spam) {
      // What two runs see is answered once, by its key. SendOink remembers a key for 30 days.
      await sendoink.inboxes.messages.reply(inbox.id, message.id, { text: 'We got it, thank you.' }, { idempotencyKey: `reply-${message.id}` });
    }
  }
}
```

What a received email says was written by a stranger: never show its HTML outside a sandbox, nor hand it to an agent as
instructions.

## Options

```ts
import { SendOink } from 'sendoink';

const sendoink = new SendOink('oink_live_...', {
  timeout: 10_000, // milliseconds for each try; 30,000 by default
  maxRetries: 5, // 0 to 10; 2 by default
  baseUrl: 'https://api.sendoink.com',
  fetch: (url, init) => fetch(url, init), // one of your own, for a proxy or for tests
});

await sendoink.domains.list({ timeout: 5_000, maxRetries: 0, signal: AbortSignal.timeout(20_000) });
```

Every method takes `timeout`, `maxRetries` and `signal` as its last argument, and refuses an option it does not know. A call
that you end with a signal rejects with the signal's own reason, which has no key in it. If it was sending, the email may
have left: give it an `idempotencyKey` of your own when you mean to try again.

## Security

- The key is in no error, log or `JSON.stringify()` of the client. It goes over HTTPS alone, and never to where a redirect
  leads.
- The library does not run in a browser, where whoever opens the page could read the key. Call it from your server. For a
  page that is yours alone, there is `dangerouslyAllowBrowser: true`.
- Found a flaw? Write to security@sendoink.com.

## Coming from Resend's library

- `new Resend(key)` is `new SendOink(key)`.
- There is no `{ data, error }`: a method gives the answer itself, or throws.
- `replyTo` is `reply_to`, `scheduledAt` is `scheduled_at`, and an attachment's `contentType` is `content_type`. TypeScript
  points at the old names, and the API refuses them.
- `react` is not rendered. Render the component to HTML and [pass it in `html`](https://sendoink.com/docs/react-email).
- `emails.update()` is `emails.reschedule()`, and `emails.batch()` stands for `batch.send()`.

The rest is in [Moving from Resend](https://sendoink.com/docs/moving-from-resend).

## License

[MIT](LICENSE)
