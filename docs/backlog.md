# Backlog

Work that is known, agreed and deliberately not urgent. Newest first within a
section. Nothing here blocks a release; if an item starts blocking something,
it should leave this file.

## Lowest priority

### Delete the merged companion branch from the remote

`claude/meal-planner-todoist-sync-app-h1bf3k` is fully merged — its tip is an
ancestor of `main`, so the branch is pure redundancy and deleting it loses
nothing.

It could not be deleted from a Claude Code session: `git push --delete` returns
HTTP 403, because the session token can push refs but not delete them.

- **To do:** delete it from the [branch list](https://github.com/kwidd/photo-frame-dashboard/branches), or with a token that can delete refs.
- **Done when:** `git ls-remote --heads origin` no longer lists it.

No code or build impact. It is one stale entry in the branch list.

### Ask GitHub Support to garbage-collect unreachable objects

On 2026-12-04 the companion branch's history was rewritten and force-pushed,
then merged to `main`. The pre-rewrite commits are now unreachable from every
ref: no pull request was ever opened against that branch, and the repository
has no forks, so nothing pins them.

GitHub nevertheless keeps serving unreachable objects by **direct SHA** until it
garbage-collects, and that is not on a schedule you can rely on. It was
confirmed still reachable that way at the time of the rewrite.

- **To do:** ask GitHub Support to run garbage collection on this repository.
- **Done when:** fetching the pre-rewrite tip of that branch by its SHA returns
  404 instead of the commit.

The SHA is not recorded here on purpose. Support does not need it, because
garbage collection is repository-wide.

Lowest priority because anyone browsing, cloning or fetching a ref already gets
only the rewritten history. This closes the remaining direct-SHA path.
