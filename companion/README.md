# Meal companion

A phone-sized, installable web app that **reads** a meal plan out of Todoist: the
week's dinners, each recipe laid out for reading at the stove, a one-step-at-a-time
cooking mode, and the grocery list split into what to buy now and what to buy
closer to the day it is needed.

It exists because Todoist is a good place to *keep* a meal plan and a poor place to
*read* one: a recipe arrives as one long plain-text task description, and a grocery
list arrives as a flat set of bare strings.

## The only thing it can change in Todoist is a dinner's date

This is the single most important fact about this app, so it comes first.

By default it writes nothing at all: every request is a `GET`. One capability can be
turned on, by hand, on the device, and it is the only one:

- It is **off until someone turns it on**, on the Settings screen (linked from the week),
  and a fresh install starts off. Nothing else in the app can turn it on.
- With it on, the app can **set or clear the due date of a task in `Meals`**. That is the
  whole vocabulary — one verb, in one module (`src/todoist/write.js`). There is no create,
  no delete, no complete, no rename, no move between projects or sections, and deliberately
  no general-purpose update.
- Nothing is written until the exact change has been **shown on screen and approved**: which
  dishes move, to which nights, and which lose their night. Discard writes nothing, and once
  a change is being applied neither control is live: the run reports what it did instead.
- A night whose date changed in Todoist since that preview was drawn is **left alone**, and
  the app says which ones it left, rather than overwriting someone else's edit.
- The only task ids it can write to are the dinners of the week on screen: the apply step is
  handed that list and refuses any other id before sending anything, so nothing in the
  `Grocery List` project is written to by any path. It also refuses a change that does not
  say which day it is moving a dish to, so the one operation that takes a night away cannot
  happen except where the preview said it would.

The next section describes the one feature that uses this. Leave the toggle off and the app
is a reader: an approved repair writes nothing and says on screen that it was not allowed to.

Ticking an item off the grocery list is **local to the phone**, toggle or no toggle. The
tick is written to a queue in that browser's own storage and nothing sends it anywhere.
The app says so on screen: a banner counts the unsynced checks and says they live only on
this phone. That queue is deliberately never drained. Writing ticks back to shared
household projects is a separate piece of work that is not in this app.

Practical consequences, so none of them is a surprise:

- Checking something off here does **not** check it off for anyone else.
- Checking it off in the Todoist app does not un-tick it here; the next successful
  refresh simply forgets the local tick, because the item is already gone from the list.
- With the toggle off, nothing here can damage the shared projects. Point it at a
  household's real data without ceremony.

It also does not plan anything. It has no opinion about what should be for dinner; it
re-dates what is already there.

## Replanning a night

One dinner did not happen. This feature works out the mechanical consequence and, with
the capability above turned on, applies it to the dates in `Meals`.

**What it decides.** It follows the meal planner's own rule for "not cooking tonight",
so that what the app does is exactly what a revision of the week's plan would say:

- The skipped night becomes a night off.
- Every dinner from that night on keeps its order and moves to the next night that has a
  dinner. A night with no dinner is a night out, and is skipped over and left empty.
- The last dinner, which no longer fits, loses its night. Nothing is ever dated outside the
  current Monday–Sunday week.
- Nights before the skipped one never change, and neither does a night already past.

Any night from today to Sunday can be skipped, ahead of time as well as on the night.

Because order never changes, a dish cooked double still comes before the meal that eats
its leftovers. What a shift *can* do is make leftovers wait longer, so the app also reads
the chain wording in the recipe text it already parses — a `Makes:` line for a dish cooked
double, a `Uses leftovers from:` line for a remix — and refuses a change that would have
leftovers eaten more than 4 days after they were cooked, or 2 for seafood. The preview
shows the plan anyway, with the reason, so you can see why.

**It reminds you about the fridge.** When a fresh cook of chicken, other poultry, mince or
fish moves two or more nights later, the preview says to check whether it needs freezing
tonight. The app cannot know when it was bought, so this is a reminder to look, not a
claim that it is unsafe.

**It says when it could not read a chain line.** Matching a line to a night is wording
matching, and it can fail: a `Makes:` line naming a day with no dinner on it, or a dish
whose title it cannot find. A line it cannot place is not a link it follows, so the app
cannot check how long that dish's leftovers wait. The preview therefore names those
dinners, says it could not tell which night the line means, and tells you to check them by
hand.

The preview names four checks, and says for each whether it held. They are headed
**Checked by the app**, and only checks the app worked out itself are listed there: if a
plan ever arrives with checks of its own (the Worker's repair is a seam this app already
has), they are shown separately under *Not checked by the app*.

- *Every chain still has its source cooked first* — the dish you cook double is never
  moved to after the meal that eats the leftovers.
- *No night has two dinners*.
- *No night already past was moved* — yesterday is not re-dated, and nothing is displaced
  onto it.
- *Leftovers are eaten within their safe window* — 4 days after cooking, 2 for seafood.

It also shows what the change means for the shopping: what is still needed, what was
already bought and is now stranded, and what had not been bought yet and can wait for a
later week.

**What it does not decide.** It has no opinion about food. It does not choose a
replacement dinner and does not add anything to the week: the dish that no longer fits is
left with no date rather than given an invented one, and the skipped night is simply left
empty. Swapping one dish for another stays with the planner on the Mac (`/meal-change`). It reads no variant or per-eater
part of a recipe and makes no judgement about what anyone should eat. It is arithmetic on
the week's dates, nothing more — the judgement stays with the person reading the preview,
which is why approval is a separate, deliberate tap.

**It can also tell you it does not know.** Every request has a deadline. A write that was
sent and not answered for in time is reported as exactly that: these dishes' dates in
Todoist *may or may not* have changed, nothing was tried again, and you should check them.
It is not reported as a failure, because "could not be changed" about a write that landed
is the same kind of false statement as the reverse. Nothing is retried automatically, here
or anywhere else in this feature.

**The report of a run stays on the screen** until you leave it with *Back to the week* —
including across switching to another app and back, which is what step 2 below asks you to
do. That report is the only record the app keeps that the writes happened: nothing is
retried, so do not navigate away from it until you have read it.

**The planner learns about it from the Mac, not from the app.** The week in `Meals` is
produced by a separate planning system that keeps a plan file per week, and the app has no
way to reach it: no endpoint for that exists. Instead the planner's `/meal-change sync`,
run on the Mac, reads this week's dinners back out of Todoist, sees what the app changed,
and writes it up as a revision of the week's plan — groceries, carry-over and all — which
it previews and loads like any other revision. So after a successful change the app says,
on screen, that the Todoist change stands and that running that sync records it. Until it
runs, next week's plan does not know about the change; the weekly planning run checks for
an unsynced change before it plans.

**That sync is not built yet.** `/meal-change sync` and the weekly run's check live with the
planner, outside this repository, and are the next piece of work after this one. Until they
exist, nothing records an app change in the plan files: mention anything you change here to
whoever runs the plan.

**One path has never been run against the real Todoist API.** Taking a dish's night away
(every "loses its night" line in a preview) is implemented as `due_string: 'no date'`, and
that is marked `UNVERIFIED` in `src/todoist/write.js` on purpose: Todoist's documentation
does not say how to clear a due date on a task update, and every test in this repository
mocks `fetch`, so no test can tell you whether it works. Setting a date is the ordinary,
documented field. If a hold fails, the app reports that dish as not changed and changes
nothing else about it — but you should know, before turning the toggle on, that this half
of the feature is unproven.

There is partial evidence. On 2026-12-08, `due_string: 'no date'` sent through the Todoist
connector to a scratch task with a plain date cleared the date and left the title as it was.
That connector is not this app's endpoint and may translate the value on the way, and no
recurring task was tried, so the supervised first write below still stands.

**So the first real write is done deliberately, with the owner watching**, in this order,
stopping at the first surprise:

1. Approve a repair whose only change is one night losing its date (skip the last dinner
   of the week).
2. Confirm it in the Todoist app.
3. Put the date back by hand.
4. Then approve a shift of two or more nights, and run `/meal-change sync` on the Mac.

Every change to a dinner task with a plain due date is reversible by setting the date back
by hand, which is the other reason this feature only ever touches dates. That promise is
only as wide as it reads: nothing in this app handles recurring tasks, and what the
undocumented clearing field above would do to a task with a recurrence — rather than to a
plain date — is exactly what no test here can tell you, so typing a date back in might not
restore what was there. Keep the dinners in `Meals` on plain dates.

**Turning it off again.** Settings → untick *Allow this app to change my Todoist plan*.
The setting lives in that browser's `localStorage` under `writes-enabled`, on that device
only, so it is per device and per person: turning it on on one phone does not turn it on
anywhere else, and clearing the site's data turns it off. While it is off, an approved
repair writes nothing and the app says plainly that it is not allowed to change the plan.
Do not deploy this app with the toggle on by default.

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
This app reads, and with the write capability turned on can change a dinner's due date and
nothing else — but anything that achieved script execution on the deploying origin could
read the token out of storage and then do anything that token can do, whatever this app
restricts itself to. The toggle is a guard on this app's own behaviour, not on the token. So:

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
src/todoist/   api/v1 client (GET only, follows cursors) and the one write verb, guarded
src/model/     week and project lookups; cache-first, Todoist wins on refresh
src/recipe/    the plain-text recipe parser and chain-edge detection
src/grocery/   provenance, the one food vocabulary (aisle + freshness), grouping
src/replan/    the mechanical repair, its grocery delta, and applying an approved repair
src/store/     eviction-tolerant localStorage cache and the local tick queue
src/views/     week, meal (reading + step mode), shop, replan preview, outcome, settings
src/app/       hash router, tab bar, setup screen, install prompt
scripts/       the live-contract smoke test
```

`dashboard/`, in the repository root, is a separate app for a kitchen frame. These two
share a repository and nothing else.

## Privacy

This repository is public and holds no household data: no tokens, no project or section
ids, no recipe text, no names. Test fixtures are synthetic and invented. Captured real
descriptions, if you make any, belong in `fixtures/real/`, which is git-ignored.
