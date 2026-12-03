# Meal companion

A phone-sized, installable web app that **reads** a meal plan out of Todoist: the
week's dinners, each recipe laid out for reading at the stove, a one-step-at-a-time
cooking mode, and the grocery list split into what to buy now and what to buy
closer to the day it is needed.

It exists because Todoist is a good place to *keep* a meal plan and a poor place to
*read* one: a recipe arrives as one long plain-text task description, and a grocery
list arrives as a flat set of bare strings.

## It never writes to Todoist

This is the single most important fact about this app, so it comes first.

Every request it makes is a `GET`. There is no code path that calls Todoist with any
other method — no create, no update, no complete, no delete. It cannot move a task,
rename a project or tick anything off in Todoist, by accident or otherwise.

Ticking an item off the grocery list is therefore **local to the phone**. The tick is
written to a queue in that browser's own storage and nothing sends it anywhere. The
app says so on screen: a banner counts the unsynced checks and says they live only on
this phone. That queue is deliberately never drained. Writing back to shared household
projects is a separate piece of work that is not in this app.

Practical consequences, so none of them is a surprise:

- Checking something off here does **not** check it off for anyone else.
- Checking it off in the Todoist app does not un-tick it here; the next successful
  refresh simply forgets the local tick, because the item is already gone from the list.
- Nothing here can damage the shared projects. Point it at a household's real data
  without ceremony.

It also does not plan anything. It has no opinion about what should be for dinner; it
reads what is already there.

## What it needs in Todoist

The app resolves everything **by name**, so no ids live in this repository:

| Needs | Name | Why |
|---|---|---|
| A project | `Meals` | One task per meal, with a due date. The recipe is the task's description. |
| A section of `Meals` | `Dinner` | The week view shows this section only. Tasks in other sections stay loaded but are not drawn. |
| A project | `Grocery List` | One task per item. A section or label naming a store becomes the store filter. |

Rename `Meals` or `Grocery List` and the app says on screen that it could not find the
project, rather than rendering an empty week or an empty list (and the saved grocery list
is left alone). Rename `Dinner` and, as long as the project has meals in other sections,
the week says none were found in that section. "Could not reach Todoist" and "there is
nothing planned" are never allowed to look the same.

Recipe descriptions are expected in a specific plain-text shape (a title line, a
nutrition line, timing, an `INGREDIENTS` block of `• name — quantity` lines, a numbered
`STEPS` block, then per-eater variant paragraphs). A description that does not match is
shown as plain text with a note saying why, and step mode is unavailable for it — never
a half-built cooking view. `companion/test/fixtures/recipes.js` holds synthetic examples
of the shape.

Per-item grocery provenance (which meal and day an item is for, and whether it is
perishable) is read from the grocery task's **description**, as a
`for: <task-id>, <task-id> | perishable: true` line. Items without one are matched
against the week's meals and classified by keyword instead. An item whose provenance
cannot be established is shown untagged and treated as buy-now, which is the safe
answer: a missing ingredient at the stove costs a second trip, while buying a cabbage
two days early costs nothing.

Matching reads the meal's **whole description**, not only a parsed `INGREDIENTS` block,
because a meal does not have to be a full recipe to account for a grocery item — a
lunch or snack that names what is in it in one prose line is enough. The item's name
must still appear in full, as whole words, with only its head noun's plural allowed to
differ (`Limes` matches `Lime`). Nothing looser: an item that matches nothing today
would, on one spurious match to a meal late in the week, be pushed into buy-later, and
telling someone to delay buying something they need tonight is the one error this
feature must not make.

So an item is only datable if some meal's text actually names it. If an item sits
untagged in buy-now and you expected a date, the meal it belongs to probably doesn't
mention it — add it to that meal's description, or put a `for:` line on the item.

The week view shows seven days, but grocery dating looks **14 days ahead**
(`UPCOMING_HORIZON_DAYS` in `src/model/week.js`), because the case this app exists for is
buying fish on a Saturday for the following Friday — impossible to warn about if the only
meals in memory end on Sunday. `loadWeek` already fetches every dated task in the project,
so those extra meals cost no additional request and survive offline in the same cache. A
need seven or more days out is labelled `next Sat · <dish>` rather than `Sat · <dish>`,
since a bare weekday would otherwise name two different days in one list. Meals beyond the
14 days are left out: past that, even a qualified weekday stops meaning anything useful.

## The API token

You need a Todoist API token:

1. Open Todoist in a browser.
2. Go to **Settings → Integrations**, then the **Developer** tab. (Todoist moves this
   wording occasionally — look for "API token".)
3. Copy the API token.

Paste it into the app's setup screen on first run.

**Where it is stored, and what that means.** The token is kept in `localStorage` on the
origin the app is deployed to, on that device only. It is never sent anywhere except
Todoist, never logged, and never leaves the device otherwise. There is no server
component holding it.

A Todoist API token is full-scope: it can read and write everything in that account.
This app only reads, but anything that achieved script execution on the deploying origin
could read the token out of storage and then write. So:

- **Deploy to an origin you control and do not share with anything else.** Do not put
  this on a host that serves other people's content from the same origin.
- `public/_headers` ships a `Content-Security-Policy` with no `unsafe-inline` and no
  `unsafe-eval`, plus `Referrer-Policy` and `X-Content-Type-Options`, exactly for this
  reason. Keep it. Confirmed applied on a real Workers static-assets deployment, which
  is worth re-checking after any change to the build output or `wrangler.jsonc`:

  ```sh
  curl -sI https://<your-deployment>/ | grep -i content-security-policy
  ```

  `connect-src` is pinned to `'self'` and `https://api.todoist.com`, so script running
  on this origin cannot post the stored token to any other host. That pin is the main
  thing protecting a full-scope token; do not widen it to add an analytics or error
  reporting endpoint without deciding you accept that.
- To revoke, reset the token in Todoist's developer settings. Clearing the site's data
  in the browser removes the stored copy — along with any unsynced local ticks.

Each person using the app enters their own token on their own device.

## Running it

From `companion/`:

```sh
npm install
npm run dev      # Vite dev server
npm test         # Vitest, jsdom, no network
npm run build    # -> dist/
npm run deploy   # build, then wrangler deploy (Cloudflare Workers static assets)
```

There are **no runtime dependencies** — plain ES modules and CSS custom properties.
Everything in `package.json` is a dev dependency.

The build target is `safari15`, because iOS Safari is the floor this app is written
against. Installing is Add to Home Screen: open it in Safari on the phone, then Share →
Add to Home Screen. A service worker keeps the shell (HTML, JS, CSS, fonts, icons)
available offline; it deliberately never caches `api.todoist.com`, because a
worker-cached API response would show an old plan as if it were current. Data staleness
is handled by the app, which labels a saved plan as saved.

## `npm run smoke`

```sh
TODOIST_TOKEN=<token> npm run smoke
```

Not part of `npm test`. Every unit test mocks `fetch`, which is exactly how a whole
green suite once failed to notice that the Todoist REST v2 API had been removed and was
returning `410 Gone`. This script is the only thing that checks the app's assumptions
against the live API: the response envelope, pagination, the shape of `due.date`, and
the presence of every field the app joins on — including `section_id`, whose
disappearance would quietly degrade the app into an untagged, apparently-empty week with
no error anywhere. It also checks that the three names above resolve.

It prints counts and shapes only, never a field value, so its output is safe to paste
into a bug report.

Run it after any change to `src/todoist/`, and whenever the app starts behaving as
though the data were empty.

## Layout

```
src/todoist/   read-only api/v1 client; GET only, follows cursors
src/model/     week and project lookups; cache-first, Todoist wins on refresh
src/recipe/    the plain-text recipe parser and chain-edge detection
src/grocery/   provenance, the one food vocabulary (aisle + freshness), grouping
src/store/     eviction-tolerant localStorage cache and the local tick queue
src/views/     week, meal (reading + step mode), shop
src/app/       hash router, tab bar, setup screen, install prompt
scripts/       the live-contract smoke test
```

`dashboard/`, in the repository root, is a separate app for a kitchen frame. These two
share a repository and nothing else.

## Privacy

This repository is public and holds no household data: no tokens, no project or section
ids, no recipe text, no names. Test fixtures are synthetic and invented. Captured real
descriptions, if you make any, belong in `fixtures/real/`, which is git-ignored.
