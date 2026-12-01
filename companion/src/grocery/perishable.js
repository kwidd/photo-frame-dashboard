// Judges a grocery item name as perishable (buy closer to the day it is needed), pantry (buy now),
// or unknown. Matching is by whole word, so "can" does not match inside "cantaloupe". Pantry-form
// markers are checked first, so "Canned tomatoes" is pantry even though "tomatoes" is fresh.
// Never throws: anything that is not a usable string reads as unknown.

export const PANTRY_MARKERS = [
  'canned', 'can', 'dry', 'dried', 'jar', 'frozen', 'pods', 'towels',
  'salt', 'rice', 'chickpeas',
];

export const FRESH_MARKERS = [
  'fresh', 'raw', 'fillet', 'fillets', 'shrimp', 'cod', 'salmon',
  'basil', 'spinach', 'tomato', 'tomatoes',
];

const words = (s) => s.toLowerCase().split(/[^a-z]+/);

export function classify(itemName) {
  if (typeof itemName !== 'string') return 'unknown';
  const tokens = words(itemName);
  if (tokens.some((t) => PANTRY_MARKERS.includes(t))) return 'pantry';
  if (tokens.some((t) => FRESH_MARKERS.includes(t))) return 'perishable';
  return 'unknown';
}
