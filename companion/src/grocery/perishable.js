// Judges a grocery item name as perishable (buy closer to the day it is needed), pantry (buy now),
// or unknown. Matching is by whole word, so "can" does not match inside "cantaloupe". Pantry-form
// markers are checked first, so "Canned tomatoes" is pantry even though "tomatoes" is fresh, and so
// are "Tomato sauce", "Raw honey" and "Raw almonds" -- all three of which would otherwise be
// deferred, which is the unsafe direction.
// Never throws: anything that is not a usable string reads as unknown.
//
// The vocabulary lives in food.js, which is the single source of truth for both this question and
// group.js's "which aisle". Do not add a word here.

export { PANTRY_MARKERS, FRESH_MARKERS } from './food.js';
import { freshnessOf } from './food.js';

export function classify(itemName) {
  return freshnessOf(itemName);
}
