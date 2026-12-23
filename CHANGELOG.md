# Changelog

What changes in each version. Versions follow [semantic versioning](https://semver.org): before 1.0, a new minor version
may have breaking changes.

## Unreleased

- A page of a list that does not say whether there is another (`has_more`) is an `invalid_response`. `listAll()` used to
  take it for the last one, and the rest of the list was lost in silence.

## 0.1.0

The first version: emails, domains, API keys, webhooks, suppressions, templates and inboxes, retries that never send twice,
and `verifyWebhook()`.
