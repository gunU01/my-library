# 003 Multi-site crawler

Status: Approved (Draft → Approved → Implementing → Done)

## Problem

The local crawler can only read one site. Its selectors, link checks and ordering are fixed to `primary`, so a page with a different structure fails even when the user is allowed to collect it.

## Behavior

The user enters a work page address as before. The crawler picks the site profile and the way of reading the page by itself. Nothing in the app screens changes.

- **Profiles.** `primary` works as it does today. A second profile, `novel`, reads a structure with a `section.novel-detail` work page, a `ul.novel-eps` list whose links look like `/novel/{workId}/{episodeId}`, episode numbers in `data-ep` and text in `article.novel-viewer`.
- **Detection.** A profile is chosen by the share of its page signatures found in the DOM, not by the domain alone. The first threshold is 70%, tuned with tests. The highest share wins; an equal share between two profiles is a failure.
- **Generic fallback.** For a page that matches neither profile well enough, a cautious generic reader looks for a work title, a list of same-origin episode links and a text body. If it cannot identify them with confidence, it collects nothing and says the structure is not recognized.
- **Reading engines.** The default engine is the current browser one. A second engine that reads through the browser's debugging protocol is used only for hosts the user has listed as owned or explicitly permitted. It is chosen before the first visit, never after a failure. It does not read anything the page hides from scripts, such as closed shadow roots.
- **Episodes.** Lists that load on scroll are read to the end, duplicates are dropped and episodes are stored oldest first.
- **Failures.** Each failure names its cause (unrecognized structure, missing element, empty text, access restriction and so on) in the message and the log. Logs hold no addresses with query strings and no text.

Unchanged safety rules, applying to every profile and engine:

- HTTPS only and only allowed hosts. A new site is reachable only after the user adds its host to `CRAWLER_ALLOWED_HOSTS`.
- Request spacing, page and size limits, and time limits stay.
- CAPTCHA, login wall, check page and access-restriction responses stop collection. No other profile, engine or fallback is tried afterwards.
- A saved login is used only for `primary`, as today.
- Existing job databases resume, and exports and job results keep their current fields. For other sites `cid` holds the site's episode id and `order` the site's episode number.

## Out of scope

- Getting around bot blocking, CAPTCHA, login or paid limits, or copy protection.
- Sites that forbid automated collection.
- Login for sites other than `primary`, and app screen changes.
- Live access to any `novel` site. This feature is built and tested against made-up sites in local fixtures.
- Relaxing the HTTPS or allowed-host rules for local testing. A site served on this computer stays refused.

## Acceptance criteria

All checks use local fixtures.

- [ ] 1. Tests that exist today still pass, with changes only to import paths, names or the address used by saved-login tests.
- [ ] 2. A `primary` fixture yields the same episodes, order, text and work info as before.
- [ ] 3. A `novel` fixture yields its title, episodes ordered by `data-ep` and the text of each episode.
- [ ] 4. A fixture with 3 of 4 `novel` signatures is detected as `novel`; with 2 of 4 it is not.
- [ ] 5. A page with the signatures of one profile is detected the same on any allowed host.
- [ ] 6. A plain unregistered fixture is collected by the generic reader; an ambiguous one fails with "unrecognized structure" and stores nothing.
- [ ] 7. Episode links outside the origin, outside the profile's path shape or from another work are ignored; repeated ones are stored once.
- [ ] 8. A list that adds episodes on scroll is read to the end.
- [ ] 9. For CAPTCHA, login wall and HTTP 401, 403, 429 and 451 fixtures, collection stops and no other profile or engine runs.
- [ ] 10. The debugging-protocol engine is never used for an unlisted host, and on a listed host returns the same result as the default engine for both profile fixtures.
- [ ] 11. A job database made by the current version resumes and exports without loss.
- [ ] 12. A non-HTTPS address or a host not allowed is refused before the browser opens.

## Open questions

None. Answered on 2026-12-04:

1. Build and test locally with fixtures first. A real `novel` site needs a named permission before any visit.
2. The debugging-protocol engine is included; trying this technique is a goal of the feature.
3. The generic reader collects, with the confidence check.
