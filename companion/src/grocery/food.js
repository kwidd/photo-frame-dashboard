// The one food vocabulary. It answers both questions the grocery list asks of an item name:
//
//   which aisle is it in?   -> aisleOf   (group.js)
//   how fresh is it?        -> freshnessOf (perishable.js)
//
// There used to be two lists that disagreed: perishable.js knew tomatoes were fresh while group.js
// knew beef and lettuce existed but not that they were, so the buy-later bucket held one item in
// fifteen against the live list. One table, two readings, no drift.
//
// `freshness` is deliberately conservative. **Buy-now is the safe bucket**: a missing ingredient at
// the stove costs a second trip, while buying a cabbage two days early costs nothing. So
//
//   'pantry'     -- never perishable, never tied to a dated meal. Form words ("canned", "dried",
//                   "sauce", "honey") sit here and are checked FIRST, so "Tomato sauce" and "Raw
//                   honey" are pantry even though "tomato" and "raw" are fresh words.
//   'perishable' -- only where "buy it closer to the day" is genuinely better advice: fish, fresh
//                   meat, leaves, soft fruit, herbs, milk, bread.
//   null         -- the word places the item in an aisle but says nothing about freshness. Onions,
//                   apples, carrots, bacon and hard cheese keep for a week, so they are aisled but
//                   never deferred.
//
// An unrecognised word stays 'unknown', which lands in buy-now. That is the point: the classifier
// guesses nothing in the dangerous direction.
//
// Aisles are limited to CATEGORY_ORDER's four. Dairy and bakery have no aisle of their own here, so
// they carry `aisle: null` and fall through to Pantry, which is this taxonomy's "everything else".
// Giving them their own section means changing CATEGORY_ORDER, which is out of scope.

// Checked first, and they win: the form of a food outranks the food.
const PANTRY = [
  'canned', 'can', 'tinned', 'jar', 'jarred', 'bottled', 'bottle', 'dry', 'dried', 'frozen',
  'instant', 'powder', 'powdered', 'flour', 'oil', 'vinegar', 'sauce', 'paste', 'honey', 'syrup',
  'jam', 'marmalade', 'extract', 'pickled', 'preserved', 'stock', 'broth', 'salt', 'peppercorns',
  'sugar', 'rice', 'pasta', 'noodles', 'couscous', 'quinoa', 'lentils', 'chickpeas', 'oats',
  'cereal', 'crackers', 'chips', 'nuts', 'almonds', 'walnuts', 'cashews', 'peanut', 'peanuts',
  'raisins', 'seeds', 'spice', 'spices', 'tea', 'coffee', 'cocoa', 'yeast', 'cornstarch',
  'breadcrumbs', 'ketchup', 'mustard', 'mayonnaise', 'mayo', 'tahini', 'olives', 'capers',
  'anchovies', 'tinfoil',
  // Plural container words. A quantity is usually written in the plural ("3 cans", "2 jars"), and
  // with only the singular here the form word was missed and the item classified off its food word
  // instead -- which filed canned tomatoes under Produce and let them be deferred.
  'cans', 'tins', 'jars', 'bottles',
];

// Two-word foods whose freshness the head noun gets wrong on its own. Checked after PANTRY, so a
// pantry form still wins ("canned green beans" is pantry), and before the single-word groups.
// Keep this list to cases where the single word is genuinely the opposite answer, not merely
// vague: `beans` belongs in the keeps-a-week group for the dried and canned kind, but green beans
// wilt in days, and they are what a recipe asking for "green beans" means.
const FRESH_PHRASES = [
  'green beans', 'runner beans', 'french beans',
  'snap peas', 'snow peas', 'sugar snap peas',
  'spring onions',
];

const HOUSEHOLD = [
  'pods', 'towels', 'soap', 'detergent', 'foil', 'sponges', 'sponge', 'bags', 'wipes', 'tissue',
  'bleach', 'cleaner', 'bulbs', 'batteries', 'toothpaste', 'shampoo',
];

// Fresh meat, poultry and seafood: the shortest shelf life in the shop.
const MEAT_FRESH = [
  'meat', 'poultry', 'seafood', 'fish', 'beef', 'veal', 'pork', 'lamb', 'mutton', 'chicken',
  'turkey', 'duck', 'mince', 'steak', 'steaks', 'chops', 'ribs', 'thighs', 'drumsticks', 'breast',
  'breasts', 'brisket', 'sausage', 'sausages', 'fillet', 'fillets', 'shrimp', 'prawn', 'prawns',
  'cod', 'salmon', 'tuna', 'halibut', 'haddock', 'tilapia', 'trout', 'scallops', 'mussels',
  'clams', 'crab', 'lobster', 'squid',
];

// Cured: the meat aisle, but it keeps, so it is never deferred.
const MEAT_KEEPS = ['bacon', 'ham', 'chorizo', 'salami', 'pepperoni', 'prosciutto', 'jerky'];

// Leaves, soft fruit, soft herbs and the vegetables that wilt within days.
const PRODUCE_FRESH = [
  'lettuce', 'romaine', 'arugula', 'rocket', 'watercress', 'spinach', 'kale', 'chard', 'greens',
  'salad', 'herbs', 'basil', 'cilantro', 'coriander', 'parsley', 'mint', 'dill', 'chives',
  'tarragon', 'berries', 'strawberries', 'blueberries', 'raspberries', 'blackberries', 'cherries',
  'grapes', 'figs', 'peaches', 'plums', 'apricots', 'banana', 'bananas', 'avocado', 'avocados',
  'mushroom', 'mushrooms', 'asparagus', 'broccoli', 'cauliflower', 'zucchini', 'courgette',
  'cucumber', 'cucumbers', 'tomato', 'tomatoes', 'sprouts', 'scallion', 'scallions', 'radish',
  'radishes', 'eggplant', 'aubergine', 'bok',
];

// Produce that keeps a week or more: aisled, never deferred.
const PRODUCE_KEEPS = [
  'onion', 'onions', 'shallot', 'shallots', 'garlic', 'ginger', 'leek', 'leeks', 'carrot',
  'carrots', 'celery', 'potato', 'potatoes', 'yam', 'yams', 'cabbage', 'squash', 'pumpkin',
  'beet', 'beets', 'turnip', 'turnips', 'parsnip', 'parsnips', 'fennel', 'apple', 'apples',
  'pear', 'pears', 'orange', 'oranges', 'lemon', 'lemons', 'lime', 'limes', 'grapefruit',
  'pepper', 'peppers', 'beans', 'peas', 'corn',
];

// Dairy and bakery. Short shelf life, no aisle of its own in this taxonomy.
const CHILLED_FRESH = [
  'milk', 'cream', 'buttermilk', 'yogurt', 'yoghurt', 'kefir',
  'bread', 'sourdough', 'baguette', 'ciabatta', 'focaccia', 'pita', 'naan', 'tortillas',
  'croissants', 'pastry',
];

// Words about form rather than food: they say "fresh" without naming an aisle.
const FRESH_FORM = ['fresh', 'raw', 'chilled', 'refrigerated'];

// Order matters: freshness reads 'pantry' groups first so a pantry form beats a fresh food, and
// aisleOf reads in CATEGORY_ORDER-ish precedence (Household, Pantry, Meat, Produce).
export const GROUPS = [
  { aisle: 'Household', freshness: 'pantry', words: HOUSEHOLD },
  { aisle: 'Pantry', freshness: 'pantry', words: PANTRY },
  { aisle: 'Meat', freshness: 'perishable', words: MEAT_FRESH },
  { aisle: 'Meat', freshness: null, words: MEAT_KEEPS },
  { aisle: 'Produce', freshness: 'perishable', words: PRODUCE_FRESH },
  { aisle: 'Produce', freshness: null, words: PRODUCE_KEEPS },
  { aisle: null, freshness: 'perishable', words: CHILLED_FRESH },
  { aisle: null, freshness: 'perishable', words: FRESH_FORM },
];

// Flattened views, exported so each consumer keeps the name it has always used.
export const PANTRY_MARKERS = GROUPS.filter((g) => g.freshness === 'pantry').flatMap((g) => g.words);
export const FRESH_MARKERS = GROUPS.filter((g) => g.freshness === 'perishable').flatMap((g) => g.words);
export const HOUSEHOLD_WORDS = HOUSEHOLD;
export const MEAT_WORDS = [...MEAT_FRESH, ...MEAT_KEEPS];
export const PRODUCE_WORDS = [...PRODUCE_FRESH, ...PRODUCE_KEEPS];

// Whole words only, so "can" does not match inside "cantaloupe" and "bread" does not match inside
// "breadcrumbs". Anything that is not a usable string tokenises to nothing.
export function wordsOf(name) {
  return typeof name === 'string' ? name.toLowerCase().split(/[^a-z]+/).filter(Boolean) : [];
}

const DEFAULT_AISLE = 'Pantry';

// 'perishable' | 'pantry' | 'unknown'. Never throws.
export function freshnessOf(name) {
  const tokens = wordsOf(name);
  if (!tokens.length) return 'unknown';
  // A pantry form outranks everything, phrases included.
  for (const g of GROUPS) {
    if (g.freshness === 'pantry' && tokens.some((t) => g.words.includes(t))) return 'pantry';
  }
  // Then two-word foods, before the single words that would answer the opposite.
  // Padded both sides so a phrase matches whole words only: "green beansprouts" is not green beans.
  const joined = ` ${tokens.join(' ')} `;
  if (FRESH_PHRASES.some((p) => joined.includes(` ${p} `))) return 'perishable';
  for (const g of GROUPS) {
    if (g.freshness === 'perishable' && tokens.some((t) => g.words.includes(t))) return 'perishable';
  }
  return 'unknown';
}

// One of CATEGORY_ORDER. An item no word recognises goes to the default aisle, never to Produce or
// Meat: a mis-aisled staple is a walk across the shop, a mis-aisled perishable is a wasted trip.
export function aisleOf(name) {
  const tokens = wordsOf(name);
  for (const aisle of ['Household', 'Pantry', 'Meat', 'Produce']) {
    for (const g of GROUPS) {
      if (g.aisle === aisle && tokens.some((t) => g.words.includes(t))) return aisle;
    }
  }
  return DEFAULT_AISLE;
}
