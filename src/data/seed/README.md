# Built-in Pakistan product list

`pk-products.json` lists products that have a Pakistani barcode (starting 896)
or that are marked as sold in Pakistan. Each row is
`[barcode, name, brand, size, category tags]`.

It ships inside the app, so these products are found instantly, with no
internet. It is downloaded by the app only the first time a barcode or name
is looked up.

**Source and licence.** The data comes from [Open Food Facts](https://world.openfoodfacts.org),
a free, open database of food products made by everyone. It is available
under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Individual contents are under the
[Database Contents License](https://opendatacommons.org/licenses/dbcl/1-0/).
This file is a derived database and is shared under the same licence.

Rebuild it with `python3 scripts/build-pk-seed.py` (see the script for details).
