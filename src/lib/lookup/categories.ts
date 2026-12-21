/**
 * Turns a database's category tags ("en:black-teas", "en:salty-snacks") into
 * the few shelf names a Pakistani shop actually uses, in the app's language.
 * The first rule that matches any tag wins, so specific rules come first.
 */
type Shelf = readonly [en: string, ur: string];

const RULES: [RegExp, Shelf][] = [
  [/teas?$|tea-based|green-tea|black-tea|chai/, ["Tea", "چائے"]],
  [/coffee/, ["Coffee", "کافی"]],
  [/infant|baby-food|baby-milk|follow-on/, ["Baby care", "بچوں کا سامان"]],
  [/biscuit|cookie|wafer|rusk|crackers?$/, ["Biscuits", "بسکٹ"]],
  [/chocolate|cand(y|ies)|confection|toffee|chewing-gum|lollipop/, ["Sweets & chocolate", "ٹافیاں و چاکلیٹ"]],
  [/chips|crisps|salty-snack|nimko|popcorn|puffed|extruded/, ["Snacks", "نمکو و چپس"]],
  [/noodle|pasta|macaroni|vermicelli|spaghetti/, ["Noodles & pasta", "نوڈلز و پاستا"]],
  [/ketchup|sauce|mayonnaise|chutney|vinegar|pickle/, ["Sauces & pickles", "ساس و اچار"]],
  [/spice|masala|seasoning|condiment|salt|pepper|curry/, ["Spices", "مصالحے"]],
  [/oil|ghee|margarine|butter-blend|fats?$|shortening/, ["Oil & ghee", "تیل و گھی"]],
  [/milk|dair|yog(h)?urt|cheese|cream|lassi|raita|butter/, ["Dairy", "دودھ و دہی"]],
  [/juice|nectar|soda|carbonated|soft-drink|cola|energy-drink|water|syrup|squash|beverage|drink/, ["Drinks", "مشروبات"]],
  [/jam|honey|spread|marmalade|jelly|custard|dessert-mix|pudding/, ["Spreads & desserts", "جیم و میٹھا"]],
  [/bread|bakery|cake|bun|rusk|pastr/, ["Bakery", "بیکری"]],
  [/rice|flour|atta|pulse|lentil|dal|legume|bean|chickpea|cereal|oat|grain|sugar|semolina|suji|besan/, ["Grocery", "راشن"]],
  [/frozen|nugget|kebab|samosa|paratha/, ["Frozen", "فروزن"]],
  [/meat|chicken|fish|egg/, ["Meat & eggs", "گوشت و انڈے"]],
  [/fruit|vegetable|dates/, ["Fruit & veg", "پھل و سبزی"]],
];

const BY_DATABASE: Record<string, Shelf> = {
  beauty: ["Personal care", "ذاتی نگہداشت"],
  pet: ["Pet food", "پالتو جانوروں کی خوراک"],
  products: ["Household", "گھریلو سامان"],
};

export function shelfFor(tags: string[] | undefined, database: "food" | "beauty" | "pet" | "products", lang: "en" | "ur"): string {
  const i = lang === "ur" ? 1 : 0;
  if (database !== "food") return BY_DATABASE[database][i];
  const clean = (tags ?? []).map((t) => t.replace(/^[a-z]{2}:/, "").toLowerCase());
  // Most databases list tags from general to specific: try the specific end first.
  for (const t of [...clean].reverse()) for (const [re, shelf] of RULES) if (re.test(t)) return shelf[i];
  return "";
}
