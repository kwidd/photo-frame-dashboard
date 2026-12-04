// THE one reader of a Todoist `due` value. Every part of this app that answers "what night is this
// task on?" asks here, because two readers that answer differently about the same task are worse
// than either answer: the week view would preview a change to one night while the write client
// POSTs a hold for another, and then report the mismatch as somebody else having moved the dish.
//
// Todoist's `due.date` has three shapes (api/v1):
//   1. "YYYY-MM-DD"              -- a calendar day, already local
//   2. "YYYY-MM-DDTHH:MM:SS"     -- a floating datetime, no zone: also already a local day
//   3. "YYYY-MM-DDTHH:MM:SSZ" or with a +hh:mm / -hh:mm offset -- an exact instant
//
// The first two are local days, so the first ten characters are the day. The third is not: slicing
// it yields the UTC day, and near midnight that is a different day from the one the household sees.
// It has to be parsed and then formatted as its LOCAL day. `new Date(string)` is forbidden for a
// date-only string precisely because it is read as UTC midnight and shifts the day in a
// negative-offset zone; for a zone-suffixed datetime it is the correct and unambiguous parse, so
// the prohibition does not apply there. Do not "fix" it back.
//
// Anything else -- a missing value, a natural-language string, an out-of-range day, an unparseable
// instant -- is UNREADABLE, which is not the same as "no due date". A caller that cannot establish
// which day a task is on must refuse rather than assume: the dangerous direction is a false match,
// a write let through against a day nobody verified.

// Returned when the day cannot be established. Distinct from null, which means "no due date at all".
export const UNREADABLE = Symbol('unreadable');

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const FLOATING = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;
const ZONED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

// A local calendar date as YYYY-MM-DD. Never toISOString, which converts to UTC and shifts the day
// in a negative-offset zone.
export function formatLocalDay(date) {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// A due value as its local calendar day, 'YYYY-MM-DD', or UNREADABLE.
export function dueDayString(value) {
  if (typeof value !== 'string') return UNREADABLE;
  const parts = DATE_ONLY.exec(value) || FLOATING.exec(value);
  if (parts) {
    const [, y, m, d] = parts;
    // Range-checked: Date would roll 2026-13-01 forward into January and answer confidently about
    // a day the string does not name.
    if (+m < 1 || +m > 12 || +d < 1 || +d > 31) return UNREADABLE;
    return `${y}-${m}-${d}`;
  }
  if (ZONED.test(value)) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? UNREADABLE : formatLocalDay(parsed);
  }
  return UNREADABLE;
}

// A due value as a local Date at midnight, or null when there is no readable day. Built from parts,
// so the returned Date carries no time component and no zone conversion of its own.
export function dueDate(value) {
  const day = dueDayString(value);
  if (day === UNREADABLE) return null;
  const [y, m, d] = day.split('-').map(Number);
  const built = new Date(y, m - 1, d);
  return Number.isNaN(built.getTime()) ? null : built;
}

// A whole task's local due day: 'YYYY-MM-DD', null when it has no due at all, or UNREADABLE when a
// due is present but its day cannot be established.
export function taskDueDay(task) {
  if (task === null || typeof task !== 'object') return UNREADABLE;
  if (task.due === null || task.due === undefined) return null;
  if (typeof task.due !== 'object') return UNREADABLE;
  return dueDayString(task.due.date);
}
