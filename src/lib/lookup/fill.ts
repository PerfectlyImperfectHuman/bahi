import { categoryOf, type ProductInfo } from "./index";

/** The text fields of the item form that a lookup may fill. */
export interface ItemForm {
  name: string;
  category: string;
  price: string;
  cost: string;
}

export type AutoField = "name" | "category" | "price" | "cost";

/**
 * What a lookup result puts in the form: only fields the shopkeeper left
 * empty (or that were filled earlier by a lookup) change. Prices are the
 * middle price other shops use; the shopkeeper sees them before saving.
 */
export function fillFromLookup<F extends ItemForm>(
  f: F,
  auto: Partial<Record<AutoField, string>>,
  info: ProductInfo,
  lang: "en" | "ur",
  shopCategories: string[],
): { f: F; auto: Partial<Record<AutoField, string>> } {
  const next = { ...f };
  const nextAuto = { ...auto };
  const put = (k: AutoField, field: "name" | "category" | "price" | "cost", v: string | undefined) => {
    if (!v) return;
    const cur = next[field];
    if (cur && auto[k] !== cur) return; // typed by the shopkeeper: leave it
    next[field] = v;
    nextAuto[k] = v;
  };
  put("name", "name", info.name);
  const shelf = categoryOf(info, lang);
  // Use the shop's own spelling of a category it already has.
  put("category", "category", shelf ? shopCategories.find((c) => c.toLocaleLowerCase() === shelf.toLocaleLowerCase()) ?? shelf : undefined);
  const sell = info.sell?.value ?? info.seen?.value;
  put("price", "price", sell ? String(sell) : undefined);
  put("cost", "cost", info.buy ? String(info.buy.value) : undefined);
  return { f: next, auto: nextAuto };
}

