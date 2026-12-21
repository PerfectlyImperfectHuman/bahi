#!/usr/bin/env python3
"""
Rebuild src/data/seed/pk-products.json: the built-in Pakistan product list.

Source: the Open Food Facts product database export on Hugging Face
(ODbL licence: https://opendatacommons.org/licenses/odbl/1-0/). Products
with a Pakistani barcode (896...) or marked as sold in Pakistan.

  pip install duckdb
  python3 scripts/build-pk-seed.py            # query the export (~10 min) and build
  python3 scripts/build-pk-seed.py raw.json   # build from a saved query result
"""
import json, re, sys, time

URL = "https://huggingface.co/datasets/openfoodfacts/product-database/resolve/main/food.parquet"
OUT = "src/data/seed/pk-products.json"


def query():
    import duckdb
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; SET http_timeout=600000; SET http_retries=8;")
    rows = con.execute(f"""
      SELECT code, product_name, brands, quantity, categories_tags
      FROM read_parquet('{URL}')
      WHERE code LIKE '896%' OR list_contains(countries_tags, 'en:pakistan')
    """).fetchall()
    return [dict(code=c, product_name=n, brands=b, quantity=q, categories_tags=t) for c, n, b, q, t in rows]


def check_ok(code):
    if not re.fullmatch(r"\d{8}|\d{12,14}", code):
        return False
    digits = [int(x) for x in code]
    body, check = digits[:-1], digits[-1]
    total = sum(d * (3 if i % 2 == 0 else 1) for i, d in enumerate(reversed(body)))
    return (10 - total % 10) % 10 == check


def pick_name(names):
    if isinstance(names, str):
        return names
    by = {}
    for n in names or []:
        t = (n.get("text") or "").strip()
        if t:
            by.setdefault(n.get("lang"), t)
    for lang in ("en", "main", "ur"):
        if lang in by:
            return by[lang]
    return next(iter(by.values()), "")


def clean(s, n):
    s = re.sub(r"\s+", " ", str(s or "")).strip(" ,;-")
    return s[:n]


def build(raw):
    items, seen = [], set()
    for r in raw:
        code = str(r["code"]).strip()
        if len(code) == 12:
            code = "0" + code
        if not check_ok(code) or re.match(r"^(02|2\d)\d{11}$", code) or code in seen:
            continue
        name = clean(pick_name(r.get("product_name")), 100)
        if len(name) < 2 or name.isdigit():
            continue
        brand = clean(re.sub(r"^[a-z]{2}:", "", (r.get("brands") or "").split(",")[0]), 40)
        size = clean(r.get("quantity"), 20)
        tags = [t[3:] for t in (r.get("categories_tags") or []) if t.startswith("en:")][-3:]
        seen.add(code)
        items.append([code, name, brand, size, ",".join(tags)])
    items.sort(key=lambda x: (not x[0].startswith("896"), x[2].lower(), x[1].lower()))
    return {"v": 1, "source": "Open Food Facts (ODbL), built " + time.strftime("%Y-%m-%d"), "items": items}


if __name__ == "__main__":
    raw = json.load(open(sys.argv[1])) if len(sys.argv) > 1 else query()
    out = build(raw)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(len(out["items"]), "products ->", OUT)
