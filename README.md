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
- Keeps the list of matching lines beside the record of the open line, with every exact source field and line break.
- Shows router form history (e.g. `10: PCL001 > 20: CLR001`) when the workbook includes a `ROUTER FORMS` column, searchable alongside every other field.
- Includes $0 and blank-price records by default so formatting-only history remains searchable.
- Neutralizes formula-sensitive text during CSV export.

## How the page is laid out

The page reads in one order: search, then the lines that match, then the record of the line that is open.

- **Search** is the first thing on the page and has the cursor on load. `/` returns to it. The down arrow steps from it into the list, and the up and down arrows walk the list.
- **Filters** sit in one row under it: customer, part number, spec, and More filters for dates, $0 lines, fee lines and the quick specs.
- **The list** is on the left with five columns (received, work order, customer, line description, unit price). The other columns are under Columns. When every line is one customer and the ticket ledger has notes on that customer, a line above the list says so.
- **The record** is on the right. Its title names the customer and work order, and tiles under it show only the facts this line has (customer requirements, unit price, surface area, work orders with this part, router steps). Each tile jumps to its part of the record. The record then reads: what this order asked for, what the customer needs, the part, how it ran, where it has been before, look further. Long special instructions open on their first lines with a Show all link.
- **Where it has been before** lists one row per work order for each labeled part number, newest first, and links to those lines and to the part's price history. Fee lines are left out. A line with no labeled part number has no part history.
- **Price history** is a closed bar under the list and record. It holds the reference range, its statistics and the chart for the lines in the list. The summary strip that used to sit above the range repeated it and is no longer shown; the closed bar carries the headline figure.
- **Menu** (top right) holds export, copy pricing summary, load new file, the import check, row density and theme.
- Any new search or filter opens the first line in the list and starts the record at its top. With nothing searched or filtered, no line is opened and the record says how to begin.
- **A typed work order number opens that work order.** Searching digits also finds lines of other work orders that only mention them (a lot number, a PO number). Those are held back, counted in a line above the list, and one click lists them under the work order. "WO 90012" is searched as 90012, and 90072 opens a work order stored as 90072WA. When the held-back lines carry the typed number as their part number, the line says so. Five digits that match no work order in the export are called out as no work order. When the work order exists but the other filters leave none of its lines, the line says that, and the mentions stay one click away. Sorting keeps the work order's own lines first. In a narrow list fewer of the first columns stay in place, so no other column is ever covered. Under 1,160 pixels the record sits under the list, and a record opened from another one is brought to its title.
- **Lines of one work order that open with the same words** show their first line and the first line that tells them apart, such as the lot number.
- A link in the record that sets the part number filter means that part alone ("AB-100", not "AB-1000"), and the chip reads "AB-100 only". Typed into the field, a part number is "contains". The link's filter lets go when a new search is typed, and "Price history for this part" always opens the part's whole history, whatever dates were set before.
- The list draws 500 lines at a time. A row at its end brings in the next 500, and a line opened from the record is always drawn, however far down it sorts.
- A record width saved on a wide screen is drawn narrower on a smaller one, so the list keeps its minimum width.
- Below about 1,160 pixels wide the record sits under the list.

`record-view.js` holds the record's and the list's own arithmetic (part history, the fold of long text, the typed work order, the list's preview lines, counts) with no page code in it, so it is tested by `npm test`. It is a separate file from `core.js`, which is not changed.

Column and pane sizes are saved in the browser under `qpc-pm-columns-2` and `qpc-pm-layout-2`. Sizes saved by the earlier layout are not read.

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

### Customer notes

When `data/latest.json` also names a customer-notes file (`customerNotes.file`), the app loads it and shows, on each line item's record, what the ticket ledger holds on that line's customer: confirmed facts only, grouped as requirements, terms, contacts and notes. Each note shows its own words only: the file still carries the ledger's fact number, date and ticket numbers for tracing a note back, and the page does not print them. The section sits under Special Instructions, so what the customer asks for can be read beside what was typed on the order.

- A line joins to a ledger customer by name: the letters and digits of the name, without the company-form words at the end ("INC", "LLC", "CORP") and with "&" read as "AND". Nothing looser joins. A name that only starts the same or shares a word is a different customer.
- Two names that differ only in company form are different companies when the forms differ ("Corp" and "LLC"). That holds between two ledger names, where each keeps its own facts, and between a line and the ledger: a line named "Acme LLC" never takes the notes of "Acme Corp", whether or not the ledger also holds an LLC. A name with no form and the same name with one ("Acme" and "Acme, LLC") are one customer. Only a listed match joins two forms.
- Where the export and the ledger use different names for one customer, the file lists the match by hand (`matches`), as the export's full name. A match says whether a person has confirmed it, and the page prints that beside the notes until someone has.
- The facts are about the customer, not the part, and the section says so: some apply to one part or one PO only.
- The end user's requirements are offered too, folded, when the end user is a different customer with a settled name. They were recorded for the end user's own orders, and the section says to check whether each applies. Its terms and contacts are not shown.
- Proposed and retired facts are left out. The ledger masks account numbers when it writes its notes, and the file is built from that masked copy. Of each fact's source, only its ticket numbers are carried.
- The section says when the copy was made. Past seven days old it says so at the top, and if the notes file does not load it says that instead of showing nothing.
- It is a reference: the PO and the customer's own documents decide.

The join lives in `customer-notes.js`, apart from `core.js`, for the same reason as surface area. `tools/build-customer-notes.mjs` builds the file from the ledger's own customer notes. The file holds company data and stays out of this repository.

## Calculation policy

- Price statistics use positive numeric prices only.
- Matching-line and priced-line counts are displayed separately.
- Median, P25, and P75 use inclusive linear interpolation.
- The recommendation range is P25–P75 (shown on the page as "Middle 50%") and is presented as a reference, not an automatic quote.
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

`npm test` includes two sets for the page: `tests/bot/record-view.test.js` for the record's arithmetic, and `tests/bot/page.test.js`, which reads the page's files and fails when the code reaches for a control the page no longer has, an id is used twice, a loaded file is missing, or the first screen's reading order changes. Neither opens a browser.

What only a browser can show (what fits on the first screen, whether a column is cut off, whether the record follows the open line) is checked by `tools/page-check.js`. Serve it beside the page, load the page with data, and run this in the browser console:

```js
await import("./tools/page-check.js").then((m) => m.pageCheck())
```

It reads the page, clicks nothing, and returns one pass or fail per rule. Run it at 1366 by 768 on a few hard records before a layout change goes live.

Before the hosted copy can use this layout, the publish tool's file list must include `customer-notes.js` and `record-view.js`.

The spreadsheet reader is vendored from SheetJS CE 0.20.3 so the deployed tool remains self-contained.
