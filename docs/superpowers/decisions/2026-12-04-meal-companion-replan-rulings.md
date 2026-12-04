# Replan path: rulings taken during execution

Decisions I made on the owner's behalf while executing
`docs/superpowers/plans/2026-12-03-meal-companion-replan.md`, in the order made,
each with what it costs if it was wrong. The owner reads this and reworks
whatever I got wrong. Nothing here is a decision the owner made.

Review seats: each of the seven tasks had a fresh implementer and a fresh
reviewer, then a whole-branch review, a fix wave, and a re-review of the wave.
Six rulings were overturned mid-execution by implementers or reviewers who
pushed back with evidence; each overturn is recorded as such below.

## Setup

1. **Work in place on the existing feature branch, no new worktree.** The branch
   already held the app and the plan. *Cost if wrong: a messier branch history
   than an isolated worktree would have given.*

## Task 1 — the repair engine

2. **T1-a: the slide is conditional, not +1 day per chain member.** My plan's
   wording invited an unconditional shift, which evicts Saturday's dinner when a
   Tuesday source cooks double for Friday. A dependent that still falls after its
   source's new date stays put. **My defect; the implementer's reading was fair.**
   *Cost if wrong: a repair that needlessly takes a night away from an untouched
   dinner.*
3. **T1-b: a failed check must make `ok` false.** The preview hides Approve on
   `ok: false`, so leaving `ok` true would have offered approval on a repair the
   engine already knew was broken. Narrowed the source-first check to touched
   edges. *Cost if wrong: an un-approvable repair the owner must resolve by hand.*
4. **Six Minor findings parked rather than fixed** (fixture duplication, two
   unreachable guards, calendar edges, an ICU-dependent weekday name, duplicate
   id conflation). *Cost if wrong: each is a nice-to-have; the whole-branch review
   re-triaged the list and confirmed the parks.*

## Task 2 — the grocery delta

5. **T2-a: an item needed by both a held meal and an untouched meal stays in
   "still buy".** Anything else tells the owner not to buy food another night
   needs. *Cost if wrong: an item listed as still needed when nothing needs it.*

## Task 3 — the guarded write client

6. **T3-a: the brief's POST test was mine and was wrong.** Its fake answered the
   collision GET with `{}`, which is correctly a collision, so no POST was sent
   and the assertions inspected the GET. The implementer fixed the fake and left
   the implementation alone — the right call. *Cost if wrong: none; the fix was
   verified.*
7. **T3-b: keep the implementer's null-vs-undefined distinction on
   `expectedDate`.** `null` means "expect no date"; `undefined` skips the check.
   **Later proved load-bearing:** `undefined` was the dangerous one, because it
   issues a POST with no preceding GET. *Cost if wrong: none; this is what made
   the later fail-closed fix possible.*
8. **T3-c: replace my mandated `slice(0,10)` comparison.** Wrong for a
   zone-suffixed datetime: it yields the UTC day, and the dangerous direction is a
   false *match*, which overwrites a night someone else moved. **My defect.**
   *Cost if wrong: a silent overwrite of a change the partner made.*
9. **T3-d: a missing or empty token must not reach the network.** *Cost if wrong:
   a pointless live request answered 401.*

## Task 4 — the approval preview

10. **T4-a: two Minor wording findings ride along** because they were the same
    sentences being rewritten. *Cost if wrong: a slightly larger diff.*
11. **T4-b: when `ok` is false, suppress every outcome section.** A test written to
    two named examples went green while holds rows and grocery buckets still said
    "loses its night" under a "cannot be applied" banner. **My defect: I asked for
    a test written to examples instead of a property.** *Cost if wrong: a screen
    describing consequences of a repair that cannot happen.*

## Task 5 — the route

12. **T5-a: the grocery delta must not be cache-only.** Reading the cache alone
    showed an EMPTY groceries section when Shop had never been opened — which on a
    consent screen reads as "nothing to worry about" when the truth is "we did not
    look". *Cost if wrong: one extra request on a rarely-opened screen.*
13. **T5-b: gate the replan link on the Dinner section.** On a lunch it led to a
    screen saying the meal is not in this week's dinners — a dead end the app
    offered itself. *Cost if wrong: no way to replan a non-dinner, which the plan
    never promised.*
14. **T5-c: two tests that pass with the source changes stashed pin nothing.**
    *Cost if wrong: two tests kept that would not catch a regression.*

## Task 6 — applying a repair

15. **R-H: `applyRepair` refuses a repair whose `ok` is not true and writes
    nothing.** The UI gate is one layer; this function is the last thing between a
    known-broken repair and the shared list. *Cost if wrong: one guard and one
    test.*
16. **R-I: when the capability is off, the revised plan is not published.** Nothing
    reached Todoist, so publishing would make the planner believe a repair
    happened that did not. *Cost if wrong: none identified.*
17. **R-J: the revised plan carries what actually landed, not what was proposed.**
    The spec's reason for that second write is that without it "every app repair
    would quietly corrupt the planner's history input"; publishing the proposal
    after a partial run records nights Todoist never accepted. *Cost if wrong: a
    planner history that disagrees with Todoist.*
18. **R-K: the result entries carry the date each write set.** A list of meal ids
    with no dates cannot express what the week now is, so the payload would have
    defeated R-J's own purpose. *Cost if wrong: two lines of payload nobody reads
    until the Worker exists.*
19. **T6-a: the outcome screen must not say "The Todoist change stands" when
    nothing landed.** *Cost if wrong: the screen asserts a write that did not
    happen.*
20. **T6-b: validate `from` before it becomes `expectedDate`.** An entry missing it
    turned the collision guard off and overwrote whatever was in Todoist.
    **Incomplete: I required `ok` and `from` and did not ask about `to` — see
    F-5.** *Cost if wrong: a silent overwrite.*
21. **T6-c: a throwing writer must not discard the record of what already landed;
    catch per entry and continue**, so every entry ends with a verdict. *Cost if
    wrong: the app knows which night changed and says nothing.*
22. **T6-d: the outcome markup moves out of the router into a view** (a Minor
    promoted, because the fix for an Important needed those tests either way).
    *Cost if wrong: churn in a file Task 7 then edited.*
23. **T6-e: rename a local `paint` that shadowed the shell's own.** *Cost if wrong:
    none.*

## Task 7 — the capability toggle and the docs

24. **R-L: the refusal sentence is extended where it lives**, in the outcome view,
    not duplicated. *Cost if wrong: the app gives two answers to the same
    question.*
25. **R-M: the shell must pass the stored value into `createWriter` as `enabled`.**
    Without it the test "approving with the guard off sends no request" passes
    while proving nothing, because the writer could never write. *Cost if wrong:
    the guard is untested and could regress silently.*
26. **R-N: the README must say the hold path is unverified against the live API.**
    Clearing a date uses a field Todoist does not document, and every test mocks
    `fetch`. Someone deciding whether to let this app touch a shared plan is
    entitled to know the "not happening" path has never run for real. *Cost if
    wrong: nothing; the warning is true.*
27. **T7-a: the README named three checks that were not the three the preview
    shows.** *Cost if wrong: a verifiable false statement in the consent document.*
28. **T7-b: re-read the capability at the tap, not only at paint** (a Minor
    promoted). A tab left on a painted preview would otherwise spend a capability
    the owner had just withdrawn. The reviewer graded it Minor on risk and said it
    becomes Important if post-revocation writes are weighted at the top of the
    scale as a rule. **They are.** The implementer's stated reason for leaving it
    (an existing `built === 1` contract) was checked and was wrong. *Cost if wrong:
    two lines and one test.*
29. **T7-c: qualify "every change is reversible by setting the date back by hand"**
    to a dinner task with a plain due date, since it sat beside the admission that
    the clearing path is unproven. *Cost if wrong: none.*
30. **T7-e, T7-i: two rounds where a correct fix removed the only pin on an
    adjacent property** — the tap-time read alibied the paint-time read, and a test
    default alibied the shell's own writer factory, letting a writer that ignores
    the capability pass the whole suite. Both repinned. *Cost if wrong: the gate
    regresses with nothing failing.*
31. **T7-f: the grant-after-paint screen told the owner to enable a toggle already
    on.** Fail-closed, so safe, but a false instruction on the screen whose job is
    to report truthfully. *Cost if wrong: none.*
32. **T7-g, T7-h, T7-j, T7-k: one exported `disabled` constant instead of three
    copies; a throwing default `fetchImpl` so no test can reach the network; two
    stale comments corrected.** *Cost if wrong: none.*

## Whole-branch review

33. **F-1 (Critical): "Discard, change nothing" was tappable while writes were in
    flight**, landing writes and then suppressing every word about them, while the
    README said "Discard writes nothing". *Cost if wrong: the one path that both
    writes silently and asserts the opposite.*
34. **F-2: extract one due-day reader.** The write client read the local day and
    the week model still read the UTC day, so two modules disagreed about the same
    task — surfacing as a false "already moved in Todoist since this preview" that
    blames the partner. **I parked this twice as a latent read-path nit; it stopped
    being latent when a write path began reading the same field differently. My
    error was triaging per-task when the defect existed only between two tasks.**
    *Cost if wrong: a write to the wrong night and a false accusation on screen.*
35. **F-3: the apply path needs a deadline and a new outcome word.** I had parked
    the timeout as cross-cutting. The reviewer's point I had missed: a timed-out
    write is an *unknown*, not a failure, so routing it through the existing
    vocabulary would replace a hang with a new false claim. **Their framing, not
    mine.** *Cost if wrong: a dead screen, or a false "could not be changed".*
36. **F-4: keep the run's report across an app switch**, since the README's own
    first-write procedure instructs that switch. *Cost if wrong: the only record of
    a real write is destroyed by following the documentation.*
37. **F-5: validate the date a write would set, and the id it names.** An injected
    move with a null date performed a date *clear* and reported it as a successful
    move; nothing checked the id against this week's dinners. *Cost if wrong: a
    README guarantee that is an assertion rather than an invariant.*
38. **F-6: carry the checks' provenance.** "Checked by the app" was printed over
    whatever a repair carried, which the spec names explicitly. *Cost if wrong: the
    app vouches for rules it did not check.*
39. **F-7: name the chain lines the app could not follow.** An unresolved recipe
    line yields no edge silently, so the dependent is never moved while the
    source-first check ticks — the spec's named anti-goal. *Cost if wrong: a recipe
    pointing at food that was never cooked.*
40. **F-8: pin the writer's own guard strictness**, which a relaxation survived
    across all 552 tests. *Cost if wrong: the single property the feature rests on
    is unpinned.*
41. **F-9 (a finding against my own plan): two guards are unreachable and the tests
    naming them cannot fail.** The justification I wrote for one of them cannot
    happen, because edges are resolved directionally. Code kept, tests retitled.
    *Cost if wrong: two tests that looked like pins.*
42. **F-10: the kept report was destroyed on the documented first-write path**, and
    the fix wave had added a README sentence promising the opposite. **One scoped
    exception to the no-second-wave rule, because the process itself had introduced
    a false claim into the consent document.** *Cost if wrong: the cost of a small
    extra pass.*
43. **F-11: the new unresolved-chain panel reported only false alarms on real
    data**, which teaches the owner to skip the one panel meant to catch a real
    gap. *Cost if wrong: a panel that is noise.*
44. **F-12 (privacy): tracked files in this public repository carried the
    household's private detail**, including information about a specific eater, and
    a decisions document quoted removed fixture lines and spelled out what a reader
    would conclude. Pre-existing, not introduced by this plan, fixed anyway. The
    real-prose regression pin was reworded to keep its parsing difficulty.
    **Editing these files does not remove the text from pushed public history;
    rewriting published history is the owner's decision, not mine.** *Cost if
    wrong: nothing; the sweep only removed detail.*
45. **F-13: park the Sunday-into-next-week flag.** Nothing may be dated outside the
    current week, so a dependency pointing past Sunday genuinely is not followed,
    and saying so is true. The proposed fix trades it for a new class of silence.
    *Cost if wrong: one truthful-but-unhelpful line on a Sunday preview.*
46. **F-14: park `allowedIds` failing open when omitted.** One production caller,
    its wiring pinned; an empty array already fails closed; the writer has one verb
    and can only re-date an existing task. *Cost if wrong: a future second caller
    written without it could write to a task outside this week's dinners, if it
    also stated that task's current due date correctly.*

## Left for the owner to decide

- Whether to rewrite pushed public history to remove the privacy detail (44).
- Whether to rename "allergen pacing" in the spec and four tests. It comes from
  the committed spec, so it was escalated rather than quietly changed. It is
  weaker than what was removed — a named planning rule, not a statement about a
  person — but it does imply a household practice, and it now stands alone.
- Whether `ask Sam` in one test is a real person's name. It reads as a
  placeholder and is absent from the real fixtures.
- The first real write remains a supervised manual act, deliberately not
  automated. The hold path it starts with is the unverified one.
