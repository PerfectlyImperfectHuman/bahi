# Built-in barcode lists

Two lists ship inside the app, so these products are found with no internet.

**`pk-products.json`**: about 2,800 products with a Pakistani barcode
(starting 896) or marked as sold in Pakistan. It is loaded the first time a
barcode or name is looked up, and its names can be searched.

**`public/barcodes/`**: about 150,000 imported products that Pakistani shops
commonly carry, grouped by where they come from: the Gulf (UAE, Saudi
Arabia, Kuwait), Turkey, Malaysia, Indonesia, Thailand, Vietnam, Korea,
Taiwan, Hong Kong, India and China. There is one file per barcode prefix
(`8690.json`, `62910.json`, ...) and an `index.json` that lists them. The app
reads only the one file a scanned barcode needs, and keeps the last few in
memory.

Rows are `[barcode, name, brand, size, category tags, database]`, where the
last field is empty for food, `b` for beauty, `p` for pet food and `o` for
other products.

A barcode that is in neither list is looked up online (the shop's shared
Munshi catalog, then Open Food Facts and its sister projects). No open list
has every barcode in the world; the lookup chain is how the rest are found.

**Source and licence.** The data comes from [Open Food Facts](https://world.openfoodfacts.org),
Open Beauty Facts, Open Pet Food Facts and Open Products Facts: free, open
databases of products made by everyone. They are available under the
[Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Individual contents are under the
[Database Contents License](https://opendatacommons.org/licenses/dbcl/1-0/).
These files are derived databases and are shared under the same licence.

Rebuild both with `python3 scripts/build-barcodes.py <folder with food.parquet, beauty.parquet, petfood.parquet>`
(see the script for where to download those files).
