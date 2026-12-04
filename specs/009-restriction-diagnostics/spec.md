# 009 Tell which request was refused

Status: Done (Draft → Approved → Implementing → Done)

## Problem

A collection stops with the same "restricted: HTTP 403" message whether the page itself, a page inside it or a background request was refused. The log keeps no address or response, so a real refusal cannot be told apart from error handling that is too wide.

## Behavior

- The stop message names the kind of failure: main document, inner document, background request (`xhr` or `fetch`), host not in the allowed list, or the local checking proxy.
- When a request that stops collection is answered with 401, 403, 429 or 451, one log entry records: time, collection stage, kind, status, method, resource type, whether it belongs to the main frame, host, address, redirect chain, response headers and the start of the response body.
- Other refused resources, such as scripts or styles, are recorded the same way as "other resource" and do not stop collection, as today.
- Addresses are recorded without user information or fragment, and every query value is replaced by a mask.
- Only listed headers are recorded as they are: content type, content length, server, date, retry-after, location (masked like an address) and cache control. Other headers are recorded by name with the value masked.
- The body start is at most 500 characters, only for text responses, with long unbroken strings, IP addresses and email addresses masked.
- Entries stay in the local, git-ignored server log. They are not returned to the app. This relaxes the current rule that logs never hold addresses or headers.
- What stops or continues a collection does not change.

## Out of scope

- Passing, avoiding or retrying around a refusal, and any change to the browser engine, identity or request pace.
- Letting a collection continue after a refused background request. That can be decided after the logs show real cases.
- Sending requests to a real site to test this.

## Acceptance criteria

- [x] 1. On a local test page whose document answers 403, collection stops and message and log say "main document".
- [x] 2. On a local test page that loads but whose background request answers 403, collection stops and message and log say "background request".
- [x] 3. A refused inner document is reported as "inner document".
- [x] 4. A refused script or style is logged as "other resource" and collection goes on.
- [x] 5. A navigation to a host outside the allowed list is reported as "host not allowed", and a proxy failure as "proxy".
- [x] 6. No log entry contains a cookie, authorization value, set-cookie value or query value used in the test.
- [x] 7. Existing stop and block tests still pass.

## Open questions

None.
