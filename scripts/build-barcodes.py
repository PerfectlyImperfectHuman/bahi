#!/usr/bin/env python3
"""
Build Munshi's offline barcode lists from the Open Food Facts family of open
databases (ODbL: https://opendatacommons.org/licenses/odbl/1-0/).

Two outputs:

  src/data/seed/pk-products.json   Products with a Pakistani barcode (896...) or
                                   marked as sold in Pakistan, from Open Food,
                                   Beauty, Pet Food and Products Facts. Built into
                                   the app; searchable by name; works offline.

  public/barcodes/<prefix>.json    Products registered in the countries Pakistani
  public/barcodes/index.json       shops import from (UAE, Saudi Arabia, Kuwait,
                                   Turkey, China, Hong Kong, Taiwan, Malaysia,
                                   Indonesia, Thailand, Vietnam, Korea, India).
                                   Split by the first digits of the barcode; the
                                   app opens one small file only when a code with
                                   that prefix is scanned. Inside the Android app
                                   they are on the phone, so they work offline.

Usage:
  pip install duckdb
  python3 scripts/build-barcodes.py               # query the exports (~10 min)
  python3 scripts/build-barcodes.py <dir>         # use saved food/beauty/petfood.parquet extracts
"""
import json, os, re, sys, time, urllib.request

HF = "https://huggingface.co/datasets/openfoodfacts/product-database/resolve/main/"
IMPORT_PREFIXES = ["629", "628", "627", "869", "955", "899", "885", "893", "880", "471", "489", "890"] + [f"69{d}" for d in range(10)]
PK_OUT = "src/data/seed/pk-products.json"
SHARD_DIR = "public/barcodes"
SHARD_MAX = 2500
DB_LETTER = {"food": "", "beauty": "b", "petfood": "p", "products": "o"}


def extract(src_dir):
    import duckdb

    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; SET http_timeout=600000; SET http_retries=8;")
    plist = ",".join(f"'{p}'" for p in IMPORT_PREFIXES)
    rows = []
    for db in ("food", "beauty", "petfood"):
        path = os.path.join(src_dir, f"{db}.parquet") if src_dir else f"{HF}{db}.parquet"
        q = f"""SELECT code, product_name, brands, quantity, categories_tags, countries_tags
                FROM read_parquet('{path}')
                WHERE code LIKE '896%' OR list_contains(countries_tags, 'en:pakistan') OR substr(code, 1, 3) IN ({plist})"""
        for code, names, brands, qty, cats, countries in con.execute(q).fetchall():
            rows.append(dict(db=db, code=code, names=names, brands=brands, quantity=qty, cats=cats, pk="en:pakistan" in (countries or [])))
    return rows


def open_products_pakistan():
    """Open Products Facts (no parquet export): the products marked as sold in Pakistan."""
    out, page = [], 1
    while page < 20:
        url = f"https://world.openproductsfacts.org/api/v2/search?countries_tags_en=pakistan&page_size=100&page={page}&fields=code,product_name,product_name_en,brands,quantity,categories_tags"
        req = urllib.request.Request(url, headers={"User-Agent": "Munshi-build/1.0"})
        data = json.load(urllib.request.urlopen(req, timeout=60))
        for p in data.get("products", []):
            names = [{"lang": "en", "text": p.get("product_name_en") or ""}, {"lang": "main", "text": p.get("product_name") or ""}]
            out.append(dict(db="products", code=p.get("code", ""), names=names, brands=p.get("brands"), quantity=p.get("quantity"), cats=p.get("categories_tags"), pk=True))
        if page >= data.get("page_count", 1):
            break
        page += 1
    return out


def check_ok(code):
    if not re.fullmatch(r"\d{8}|\d{13,14}", code):
        return False
    d = [int(x) for x in code]
    total = sum(x * (3 if i % 2 == 0 else 1) for i, x in enumerate(reversed(d[:-1])))
    return (10 - total % 10) % 10 == d[-1]


LATIN = re.compile(r"[A-Za-z]")
ARABIC = re.compile(r"[\u0600-\u06FF]")
OTHER_SCRIPT = re.compile(r"[\u0E00-\u0E7F\u1100-\u11FF\uAC00-\uD7AF\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF\u0370-\u03FF\u0900-\u0DFF]")


def readable(s):
    """A name a Pakistani shopkeeper can read: Latin or Urdu/Arabic letters, not scrambled label text."""
    if not s or OTHER_SCRIPT.search(s):
        return False
    if ARABIC.search(s):
        return True
    if not re.search(r"[A-Za-z]{2,}", s):
        return False
    size = re.compile(r"\W*\d+([.,]\d+)?(g|gm|gms|kg|mg|ml|l|ltr|cl|oz|lb|pcs|pc|s|x|mm|cm|m)?\W*", re.I)
    mixed = [t for t in s.split() if re.search(r"\d", t) and re.search(r"[A-Za-z]", t) and not size.fullmatch(t)]
    return len(mixed) < 2

def pick_name(names):
    if isinstance(names, str):
        names = [{"lang": "main", "text": names}]
    by = {}
    for n in names or []:
        t = re.sub(r"\s+", " ", (n.get("text") or "")).strip(" ,;-.")
        if t and readable(t):
            by.setdefault(n.get("lang"), t)
    for lang in ("en", "main", "ur"):
        if lang in by:
            return by[lang]
    return next(iter(by.values()), "")


def clean(s, n):
    s = re.sub(r"\s+", " ", str(s or "")).strip(" ,;-")
    return s[:n]


def tidy_case(name):
    """'TAPAL DANEDAR TEA' -> 'Tapal Danedar Tea' (all-caps names are hard to read on a receipt)."""
    if LATIN.search(name) and name.upper() == name and len(name) > 4:
        return " ".join(w if (len(w) <= 3 and w.isalpha() and w in {"ORS", "UHT", "XL", "XXL"}) or re.search(r"\d", w) else w.capitalize() for w in name.split(" "))
    return name


def row(r):
    code = str(r["code"] or "").strip()
    if len(code) == 12:
        code = "0" + code
    if not check_ok(code) or re.match(r"^(02|2\d)\d{11}$", code):
        return None
    name = tidy_case(clean(pick_name(r.get("names")), 100))
    brand_raw = r.get("brands") or ""
    if isinstance(brand_raw, list):
        brand_raw = ",".join(brand_raw)
    brand = clean(re.sub(r"^[a-z]{2}:", "", brand_raw.split(",")[0]), 40)
    if brand and not readable(brand):
        brand = ""
    if len(name) < 3 or name.isdigit():
        if not brand:
            return None
        name = brand
    size = clean(r.get("quantity"), 20)
    if size and not re.search(r"\d", size):
        size = ""
    tags = [t[3:] for t in (r.get("cats") or []) if isinstance(t, str) and t.startswith("en:")][-3:]
    out = [code, name, brand, size, ",".join(tags)]
    letter = DB_LETTER[r["db"]]
    if letter:
        out.append(letter)
    return out


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else None
    raw = extract(src)
    try:
        raw += open_products_pakistan()
    except Exception as e:  # the build still works without the small Products Facts list
        print("Open Products Facts skipped:", e)
    pk, world, seen = [], {}, set()
    # Pakistan first, then food before the others, so the best record for a code wins.
    raw.sort(key=lambda r: (not (str(r["code"]).startswith("896") or r["pk"]), r["db"] != "food"))
    for r in raw:
        x = row(r)
        if not x or x[0] in seen:
            continue
        seen.add(x[0])
        if x[0].startswith("896") or r["pk"]:
            pk.append(x)
        else:
            world.setdefault(x[0][:4], []).append(x)
    pk.sort(key=lambda x: (not x[0].startswith("896"), x[2].lower(), x[1].lower()))
    built = time.strftime("%Y-%m-%d")
    with open(PK_OUT, "w", encoding="utf-8") as f:
        json.dump({"v": 2, "source": f"Open Food Facts, Open Beauty Facts, Open Pet Food Facts, Open Products Facts (ODbL), built {built}", "items": pk}, f, ensure_ascii=False, separators=(",", ":"))
    os.makedirs(SHARD_DIR, exist_ok=True)
    for old in os.listdir(SHARD_DIR):
        os.remove(os.path.join(SHARD_DIR, old))
    shards = {}
    for p4, items in world.items():
        if len(items) <= SHARD_MAX:
            shards[p4] = items
        else:  # split big prefixes one digit further
            for x in items:
                shards.setdefault(x[0][:5], []).append(x)
    for key, items in shards.items():
        items.sort(key=lambda x: x[0])
        with open(os.path.join(SHARD_DIR, f"{key}.json"), "w", encoding="utf-8") as f:
            json.dump({"v": 1, "items": items}, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(SHARD_DIR, "index.json"), "w", encoding="utf-8") as f:
        json.dump({"v": 1, "built": built, "source": "Open Food Facts family (ODbL)", "count": sum(len(v) for v in shards.values()), "shards": sorted(shards)}, f, separators=(",", ":"))
    print(len(pk), "Pakistan products ->", PK_OUT)
    print(sum(len(v) for v in shards.values()), "import products in", len(shards), "files ->", SHARD_DIR)


if __name__ == "__main__":
    main()
