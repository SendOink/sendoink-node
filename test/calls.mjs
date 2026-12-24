// Every method there is, for the tests that ask something of each: what it is called with, and the request that makes.
import { EMAIL, ID } from './fake-api.mjs';

export const OTHER = '019b4f0a-7c1e-7d3a-9f52-ffffffffffff';
const template = { name: 'Receipt', html: '<p>{{NAME}}</p>', variables: [{ key: 'NAME', type: 'string', fallback_value: 'you' }] };
const webhook = { endpoint: 'https://acme.com/hooks', events: ['email.delivered', 'email.bounced'] };

export const CALLS = {
  'emails.send': [[EMAIL], 'POST /emails', EMAIL],
  'emails.batch': [[[EMAIL, EMAIL]], 'POST /emails/batch', [EMAIL, EMAIL]],
  'emails.get': [[ID], `GET /emails/${ID}`],
  'emails.reschedule': [[ID, { scheduled_at: 'in 2 hours' }], `PATCH /emails/${ID}`, { scheduled_at: 'in 2 hours' }],
  'emails.cancel': [[ID], `POST /emails/${ID}/cancel`],
  'domains.list': [[], 'GET /domains'],
  'domains.create': [[{ name: 'acme.com', return_path: 'mail' }], 'POST /domains', { name: 'acme.com', return_path: 'mail' }],
  'domains.get': [[ID], `GET /domains/${ID}`],
  'domains.update': [[ID, { click_tracking: true }], `PATCH /domains/${ID}`, { click_tracking: true }],
  'domains.verify': [[ID], `POST /domains/${ID}/verify`],
  'domains.connectLink': [[ID], `GET /domains/${ID}/connect-link`],
  'domains.delete': [[ID], `DELETE /domains/${ID}`],
  'apiKeys.list': [[{ limit: 10, after: ID }], `GET /api-keys?limit=10&after=${ID}`],
  'apiKeys.create': [[{ name: 'Store', domain_id: ID }], 'POST /api-keys', { name: 'Store', domain_id: ID }],
  'apiKeys.revoke': [[ID], `DELETE /api-keys/${ID}`],
  'webhooks.list': [[], 'GET /webhooks'],
  'webhooks.create': [[webhook], 'POST /webhooks', webhook],
  'webhooks.get': [[ID], `GET /webhooks/${ID}`],
  'webhooks.update': [[ID, { status: 'disabled' }], `PATCH /webhooks/${ID}`, { status: 'disabled' }],
  'webhooks.replay': [[ID, { since: '2026-12-20T10:00:00Z' }], `POST /webhooks/${ID}/replay`, { since: '2026-12-20T10:00:00Z' }],
  'webhooks.rotateSecret': [[ID], `POST /webhooks/${ID}/rotate-secret`],
  'webhooks.delete': [[ID], `DELETE /webhooks/${ID}`],
  'suppressions.list': [[{ origin: 'bounce', before: ID }], `GET /suppressions?origin=bounce&before=${ID}`],
  'suppressions.create': [[{ email: 'leo@example.com' }], 'POST /suppressions', { email: 'leo@example.com' }],
  'suppressions.get': [['leo+news@example.com'], 'GET /suppressions/leo%2Bnews%40example.com'],
  'suppressions.delete': [[ID], `DELETE /suppressions/${ID}`],
  'templates.list': [[{ limit: 1 }], 'GET /templates?limit=1'],
  'templates.create': [[template], 'POST /templates', template],
  'templates.get': [['receipt'], 'GET /templates/receipt'],
  'templates.update': [[ID, { alias: null }], `PATCH /templates/${ID}`, { alias: null }],
  'templates.publish': [['receipt'], 'POST /templates/receipt/publish'],
  'templates.duplicate': [[ID], `POST /templates/${ID}/duplicate`],
  'templates.delete': [[ID], `DELETE /templates/${ID}`],
  'inboxes.list': [[], 'GET /inboxes'],
  'inboxes.create': [[{ username: 'support' }], 'POST /inboxes', { username: 'support' }],
  'inboxes.get': [[ID], `GET /inboxes/${ID}`],
  'inboxes.delete': [[ID], `DELETE /inboxes/${ID}`],
  'inboxes.messages.list': [[ID, { limit: 5 }], `GET /inboxes/${ID}/messages?limit=5`],
  'inboxes.messages.get': [[ID, OTHER], `GET /inboxes/${ID}/messages/${OTHER}`],
  'inboxes.messages.reply': [[ID, OTHER, { text: 'Hello' }], `POST /inboxes/${ID}/messages/${OTHER}/reply`, { text: 'Hello' }],
  'inboxes.messages.raw': [[ID, OTHER], `GET /inboxes/${ID}/messages/${OTHER}/raw`],
  'inboxes.messages.attachment': [[ID, OTHER, 0], `GET /inboxes/${ID}/messages/${OTHER}/attachments/0`],
  'inboxes.messages.delete': [[ID, OTHER], `DELETE /inboxes/${ID}/messages/${OTHER}`],
  'sandbox.emails.list': [[{ to: 'leo@example.com', limit: 5 }], 'GET /sandbox/emails?to=leo%40example.com&limit=5'],
  'sandbox.emails.get': [[ID], `GET /sandbox/emails/${ID}`],
  'sandbox.emails.raw': [[ID], `GET /sandbox/emails/${ID}/raw`],
  'sandbox.emails.attachment': [[ID, 0], `GET /sandbox/emails/${ID}/attachments/0`],
  'sandbox.emails.delete': [[ID], `DELETE /sandbox/emails/${ID}`],
  'sandbox.emails.clear': [[], 'DELETE /sandbox/emails'],
};

export const SENDS = ['emails.send', 'emails.batch', 'inboxes.messages.reply'];
export const BYTES = ['inboxes.messages.raw', 'inboxes.messages.attachment', 'sandbox.emails.raw', 'sandbox.emails.attachment'];

/** What a test key can use, as the README says. The live tests ask the API for all the rest, and are refused. */
export const WITH_A_TEST_KEY = ['emails.send', 'emails.batch', 'emails.get', ...Object.keys(CALLS).filter((name) => name.startsWith('sandbox.emails.'))];

/** Those that go on to the end of a list, which make the requests of its `list()`. */
export const LISTS = ['apiKeys.listAll', 'suppressions.listAll', 'templates.listAll', 'inboxes.messages.listAll', 'sandbox.emails.listAll'];

export const method = (client, name) => {
  const names = name.split('.');
  const last = names.pop();
  const owner = names.reduce((object, part) => object[part], client);

  return owner[last].bind(owner);
};
