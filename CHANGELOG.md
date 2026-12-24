# Changelog

What changes in each version. Versions follow [semantic versioning](https://semver.org): before 1.0, a new minor version
may have breaking changes.

## 0.2.0

- `sandbox.emails` reads, in your tests, what you sent with a [test key](https://sendoink.com/docs/sandbox).
- The types have the fields `is_parsed`, `is_truncated` and `test`.
- A page of a list that does not say whether there is another one is now an `invalid_response`, and no longer the end of
  the list.
- Clearer error messages. The codes are the same.

## 0.1.0

The first version: emails, domains, API keys, webhooks, suppressions, templates and inboxes, retries that never send twice,
and `verifyWebhook()`.
