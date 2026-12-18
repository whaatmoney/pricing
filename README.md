# QPC Part Memory

A local-only browser tool for searching prior line-item formatting, inspecting exact source records, and referencing historical pricing.

## What it does

- Loads `.xlsx`, `.xls`, `.xlsm`, or `.csv` files without uploading them.
- Finds the best matching sheet and header row.
- Normalizes Access/Excel line breaks before search and part-number extraction.
- Excludes duplicate rows case-insensitively.
- Reports accepted rows, excluded duplicates, price gaps, invalid values, and P/N extraction coverage.
- Calculates interpolated median and percentiles without discarding cents.
- Shows a traceable reference range, latest price, trimmed average, sample size, and confidence level.
- Charts the filtered price history and exposes every contributing line in the table.
- Keeps dense search results beside a persistent pane containing every exact source field and line break.
- Shows router form history (e.g. `10: PCL001 > 20: CLR001`) when the workbook includes a `ROUTER FORMS` column, searchable alongside every other field.
- Includes $0 and blank-price records by default so formatting-only history remains searchable.
- Neutralizes formula-sensitive text during CSV export.

## Privacy

The workbook is read in the browser. The app makes no request containing workbook contents and does not save workbook data to browser storage.

## Hosted copy

When the app is served with a `data/latest.json` file beside it, it loads the export that file names by itself and says in the header which export it is and how old. QPC's signed-in site is published that way by a private script; this public page has no such file and waits for a workbook as before.

### Surface area

When `data/latest.json` also names a surface-area file (`surfaceArea.file`), the app loads it and shows, on each line item, the surface area the lab has logged for that part number: one piece, in square feet, printed exactly as logged, with the work order, date and who posted it. The table gets an "SA per piece" column.

- A part number joins across work orders. A part logged by name only ("FEMALE COUPLER", "10 MM BOLT") shows on its own work order and nowhere else, and so does a cell that lists several numbers, a part number under four characters, or any text that does not fit the one shape `surface-area.js` reads as a part number. A part number under six characters joins only within the same customer.
- A line that names more than one part number never shows one value in the table; it shows how many of its part numbers have one ("1 of 2 P/Ns"), and the record lists each under its own number.
- One agreed value leads as the value to reuse. Values that differ by more than rounding (or by more than half a percent) are all listed and none is picked.
- The part numbers of a line are the ones Part Memory already reads from it (the labeled ones, as in the P/N column). A second number written in the description without a label is not seen, so the value shown belongs to the part number shown.
- It is a reference: the lab confirms each value before it is used.

The join lives in `surface-area.js`, apart from `core.js`, because the pricing bot fingerprints `core.js`. `tools/build-surface-area.mjs` builds the file from the lab's per-work-order logs. The file holds company data and stays out of this repository.

## Calculation policy

- Price statistics use positive numeric prices only.
- Matching-line and priced-line counts are displayed separately.
- Median, P25, and P75 use inclusive linear interpolation.
- The recommendation range is P25–P75 and is presented as a reference, not an automatic quote.
- The trimmed average removes the lowest and highest 10% when at least ten priced lines are available.

## Tests

Run the focused regression suite:

```powershell
npm test
```

Run the production-workbook check by supplying the workbook path:

```powershell
npm run test:production -- "C:\path\to\LINE ITEMS.xlsx"
```

The spreadsheet reader is vendored from SheetJS CE 0.20.3 so the deployed tool remains self-contained.
