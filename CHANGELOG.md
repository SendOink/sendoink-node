# Changelog

What changes in each version. Versions follow [semantic versioning](https://semver.org): before 1.0, a new minor version
may have breaking changes.

## 0.2.0

- `sandbox.emails` reads, in your tests, what you sent with a [test key](https://sendoink.com/docs/sandbox).
- The types have the fields `is_parsed`, `is_truncated` and `test`.
- A page of a list that does not say whether there is another one is now an `invalid_response`, and no longer the end of
  the list.
- Clearer error messages. The codes are the same.
- A list's parameter that is an object, an array or `NaN`, a text with half of an emoji in it, and an attachment's index
  that is not a whole number, are now an `invalid_request` that names what is wrong.
- An id with a slash in it is now an `invalid_request`. The API reads on after the slash: `get('<id>/attachments/0')`
  could return a file, which a stranger may have written, as if it were the email.
- `listAll()` requests every page with what you passed to it, even if you change the object afterwards.
- TypeScript: a received email or an `email.received` event that your own tests make up needs the new fields to compile,
  and `ApiErrorCode` has one more code, `invalid_setup_code`.

## 0.1.0

The first version: emails, domains, API keys, webhooks, suppressions, templates and inboxes, retries that never send twice,
and `verifyWebhook()`.
