import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

// The page has no browser test. These read the page's own files and catch the faults a layout
// change makes most easily: a control the code reaches for that the page no longer has, an id
// used twice, a file the page loads that is not there, and the reading order of the first screen.
const root = new URL("../../", import.meta.url);
const read = (name) => readFileSync(new URL(name, root), "utf8");
const html = read("index.html");
const app = read("app.js");
const css = read("styles.css");

const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
const position = (id) => {
  const at = html.indexOf(`id="${id}"`);
  assert.notEqual(at, -1, `index.html has no #${id}`);
  return at;
};

test("every id on the page is used once", () => {
  const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
  assert.deepEqual(repeated, []);
});

test("every control the code reaches for is on the page", () => {
  const wanted = new Set([...app.matchAll(/\$\("([A-Za-z][\w-]*)"\)/g)].map((match) => match[1]));
  // Ids the code builds from a name, such as $(`${id}Chip`).
  for (const match of app.matchAll(/\[((?:"[\w-]+",?\s*)+)\]\.forEach\(\(id\) => \$\(`\$\{id\}(\w*)`\)/g)) {
    for (const name of match[1].matchAll(/"([\w-]+)"/g)) wanted.add(`${name[1]}${match[2]}`);
  }
  for (const match of app.matchAll(/data-copy-stat="(\w+)"/g)) wanted.add(match[1]);
  for (const match of html.matchAll(/data-copy-stat="(\w+)"/g)) wanted.add(match[1]);
  const missing = [...wanted].filter((id) => !ids.includes(id));
  assert.deepEqual(missing, []);
  assert.ok(wanted.size > 60, "the scan found the code's ids");
});

test("labels and aria-controls point at something on the page", () => {
  const targets = [...html.matchAll(/\s(?:for|aria-controls|aria-labelledby|aria-describedby)="([^"]+)"/g)].flatMap((match) => match[1].split(/\s+/));
  assert.deepEqual(targets.filter((id) => !ids.includes(id)), []);
});

test("every file the page and the code load is in the repository", () => {
  const files = new Set();
  for (const match of html.matchAll(/(?:src|href)="\.\/([^"?#]+)/g)) files.add(match[1]);
  for (const match of app.matchAll(/from "\.\/([^"?]+)/g)) files.add(match[1]);
  files.delete("");
  assert.ok(files.has("app.js") && files.has("styles.css") && files.has("record-view.js") && files.has("core.js"));
  assert.deepEqual([...files].filter((name) => !existsSync(new URL(name, root))), []);
});

test("the page and the code ask for the same build of each other", () => {
  const stamp = (text, name) => text.match(new RegExp(`${name}\\?v=(\\w+)`))?.[1];
  assert.ok(stamp(html, "app\\.js"));
  assert.equal(stamp(html, "app\\.js"), stamp(html, "styles\\.css"));
  // The modules the layout is built from carry the page's stamp too, so a browser holding an
  // earlier app.js or an earlier module never mixes the two.
  for (const name of ["record-view\\.js", "customer-notes\\.js"]) assert.equal(stamp(app, name), stamp(html, "app\\.js"), name);
});

test("the first screen reads search, then filters, then the list, then the record, then prices", () => {
  const order = ["q", "customerBtn", "pn", "process", "filterMatchCount", "tableWrap", "recordPane", "pricingAnalysis"].map(position);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  // The search box sits in the top bar, before the workspace begins.
  assert.ok(position("q") < html.indexOf('class="workspace"'));
  // The record is beside the list, inside the same panel.
  assert.ok(position("recordPane") < html.indexOf('data-resize="workspaceHeight"'));
});

test("the record is written in story order", () => {
  const start = app.indexOf("function renderRecordPane(");
  assert.notEqual(start, -1);
  const body = app.slice(start, app.indexOf("\n}\n", start));
  const blocks = [...body.matchAll(/block\("(\w+)", "([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(blocks, ["order", "viva", "customer", "part", "ran", "history"]);
});

test("the housekeeping stays in the menu and the import check stays closed", () => {
  const menu = html.slice(position("appMenuPop"), html.indexOf("</header>"));
  for (const id of ["exportBtn", "copyBtn", "reloadBtn", "qualityToggle", "densityControl", "themeControl"]) assert.ok(menu.includes(`id="${id}"`), `${id} is in the menu`);
  assert.match(html, /id="qualityDetails"[^>]*\shidden/);
  assert.match(html, /<details class="pricing-analysis" id="pricingAnalysis">/);
});

test("the stylesheet has a rule for each part of the new layout", () => {
  for (const name of ["header-search", "scope-bar", "list-pane", "list-head", "customer-banner", "record-head", "record-glance", "glance-tile", "record-body", "record-block", "record-history", "import-check"]) {
    assert.ok(css.includes(`.${name}`), `styles.css styles .${name}`);
    assert.ok(html.includes(name) || app.includes(name), `.${name} is used`);
  }
});

test("classes the old layout used are gone from the page and the stylesheet", () => {
  for (const name of ["import-receipt", "filters-panel", "results-heading", "table-tools", "record-pane-heading", "layout-wide"]) {
    assert.ok(!html.includes(name) && !css.includes(name) && !app.includes(name), `${name} is gone`);
  }
});

test("a customer note shows its own words, without the ledger's fact number, date or tickets", () => {
  const start = app.indexOf("function renderRecordCustomerNotes");
  const drawn = app.slice(start, app.indexOf("\nfunction ", start + 10));
  assert.ok(start > 0 && drawn.includes("fact.text"));
  for (const field of ["fact.id", "fact.date", "fact.source"]) assert.ok(!drawn.includes(field), field);
});

test("customer notes are laid out by job step, with one count and nothing folded but the end user", () => {
  const start = app.indexOf("function renderRecordCustomerNotes");
  const drawn = app.slice(start, app.indexOf("\nfunction ", start + 10));
  // The headings and the chips come from one sorting, and a chip shows its heading's own notes,
  // so a chip's count, its heading and what it shows cannot disagree.
  assert.ok(drawn.includes("notesByTopic(customer.groups") && drawn.includes("notesByTopic(endUser.facts)"));
  assert.ok(drawn.includes("chip(item.key, item.short, item.facts.length)") && drawn.includes("topic(picked.label, picked.facts)"));
  // The list is drawn whole unless a step was chosen on this same work order.
  assert.ok(drawn.includes('draw("");') && drawn.includes("state.notesStep.wo !== record.wo"));
  assert.ok(/chip\(""\s*,\s*"All"/.test(drawn));
  // A chip is a real button that says whether it is on.
  assert.ok(drawn.includes('button.type = "button"') && drawn.includes("aria-pressed"));
  // Only the end user's notes are folded: a contact note can carry an instruction.
  assert.equal(drawn.split('"details"').length - 1, 1);
  assert.ok(drawn.includes("record-notes-enduser"));
  // One kind of dot: the page does not rank a note by how the ledger filed it.
  assert.ok(!drawn.includes("is-requirement") && !css.includes("is-requirement"));
  for (const name of ["record-notes-chips", "record-notes-chip", "record-notes-topic", "record-notes-count"]) assert.ok(css.includes(`.${name}`), name);
});

test("the price panel, its chart and the copied summary share one decision", () => {
  // One part is looked for only when something is searched, and by every part number a line names.
  assert.match(app, /const part = state\.pricePart = scoped \? pricedPart\(state\.filtered\) : null;/);
  assert.match(app, /const scope = priceScope\(\{ priced: stats\.priced, scoped, part, allVisits, hereVisits, allPriced, herePriced, samePrice \}\);/);
  assert.match(app, /const view = state\.priceView = \{\n    \.\.\.scope,/);
  assert.match(app, /headline: priceHeadline\(scope, current, stats\),/);
  assert.doesNotMatch(app, /singlePartLabel/);
  // The rows, the large figure and the chart all read that decision.
  assert.match(app, /\$\(id\)\.closest\("\.stat-row"\)\.hidden = !view\.showMedian;/);
  assert.match(app, /\$\("sLatest"\)\.closest\("\.stat-row"\)\.hidden = !view\.showLatest;/);
  assert.match(app, /\$\("recommendationRange"\)\.textContent = headline \? figure : "No single price";/);
  // Only a dated price for a whole part is called current.
  assert.match(app, /part: current \? "Current price" : "Price in this list",/);
  assert.match(app, /const trend = Boolean\(state\.priceView\?\.trend\) && points\.length >= 3;/);
  // The chart panel is hidden or shown before anything returns, so an empty search leaves no old chart.
  const chart = app.slice(app.indexOf("function renderChart() {"));
  assert.ok(chart.indexOf('closest(".chart-panel").hidden = !trend;') < chart.indexOf("return clearCanvas(canvas);"));
  assert.doesNotMatch(chart.slice(0, chart.indexOf('closest(".chart-panel")')), /return clearCanvas/);
  // The part's work orders in the list are counted as its history counts them.
  assert.match(app, /const allLines = part\?\.labeled \? partLines\(state\.partIndex\.get\(partKey\(part\.partNumber\)\), part\) : \[\];\n  const hereLines = partLines\(state\.filtered, part\);/);
  assert.match(app, /const visitsIn = \(lines\) => \(lines\.length \? partHistory\(buildPartIndex\(lines\), part\.partNumber\)\.visits\.length : 0\);/);
  // A price for part numbers named together is labeled with all of them.
  assert.match(app, /const partNumber = part \? part\.label : "";/);
  // Priced lines the list leaves out count too, even inside a work order the list does show.
  assert.match(app, /const allPriced = allLines\.filter\(isPriced\)\.length;\n  const herePriced = hereLines\.filter\(isPriced\)\.length;/);
  assert.match(html, /id="partHistoryBtn"/);
  // The history button is offered only when one search shows exactly the history it names.
  assert.match(app, /scopeTo: historyScope\(state\.partIndex, part\),/);
  assert.match(app, /const offerHistory = view\.kind === "partial" && Boolean\(view\.scopeTo\);\n  \$\("partHistoryBtn"\)\.hidden = !offerHistory;/);
  assert.match(app, /if \(state\.priceView\?\.scopeTo\) openPriceHistory\(state\.priceView\.scopeTo, state\.selectedRow\);/);
  // A fee item line that names no part is hidden with the other fee lines, before anything counts it.
  assert.ok(app.indexOf("isFeeItemLine(record)) record.isCharge = true;") < app.indexOf("state.partIndex = buildPartIndex("));
  // A fee line that carries only a WO REF names no part, so references are set apart first.
  assert.ok(app.indexOf("record.refs = workOrderRefs(record, extractPartNumbers);") < app.indexOf("isFeeItemLine(record)) record.isCharge = true;"));
});

test("on a narrow window the list steps back while a record is open", () => {
  assert.match(html, /id="listHeightBtn"/);
  assert.match(css, /\.reference-workspace\.has-record:not\(\.list-tall\) \.table-wrap \{ max-height: 190px; \}/);
  assert.match(app, /classList\.toggle\("has-record", Boolean\(record\)\)/);
});


test("the page has one shape for each window width, whatever was searched", () => {
  // Nothing switches the layout on how many lines matched.
  assert.doesNotMatch(app, /short-list/);
  assert.doesNotMatch(css, /short-list/);
  assert.match(css, /@media \(max-width: 1799px\) \{\n  \.reference-workspace \{ height: auto; grid-template-columns: minmax\(0, 1fr\); \}/);
  // Opening the price bar brings what it opens into view.
  assert.match(app, /panel\.open && panel\.getBoundingClientRect\(\)\.top > window\.innerHeight \* \.4\) panel\.scrollIntoView/);
});

test("the page says where you are", () => {
  // A link that changes the list shows the list.
  assert.match(app, /overflowY === "visible"\) window\.scrollTo\(\{ top: 0, behavior: "smooth" \}\)/);
  // A line with no part number is named by its description in the record's sub-line.
  assert.match(app, /else \{\n    \/\/ A line with no part number is named by its description/);
  // The price panel names only the filters that are set, and says plainly when nothing is priced.
  assert.doesNotMatch(app, /"No P\/N"|"No spec"|No positive-priced lines/);
  assert.match(app, /None of the lines in this list has a price\./);
});

test("the record carries no builder's notes and says a date once", () => {
  assert.doesNotMatch(app, /of the export\.`\)/);
  assert.match(app, /asOf && !stale \? ` through \$\{formatDate\(asOf\)\}` : ""/);
  assert.match(app, /row\("Search for", chips\), row\("In group", groups, exactChip\)/);
});

test("a WO REF stays on the record under its own name, out of the part numbers", () => {
  assert.match(app, /record\.refs = workOrderRefs\(record, extractPartNumbers\)/);
  assert.match(app, /record\.partNumbers = record\.partNumbers\.filter\(\(partNumber\) => !record\.refs\.includes\(partNumber\)\)/);
  assert.match(app, /text\("WO REF "\), mono\(record\.refs\.join\(", "\)\)/);
  assert.match(app, /label: `WO REF \$\{ref\}`/);
});

test("the copied pricing summary follows the panel", () => {
  const body = app.slice(app.indexOf("function priceSummaryLines("), app.indexOf("async function copySummary("));
  assert.ok(body.length > 0);
  // No median or range where the panel shows none.
  for (const kind of ["none", "broad", "mixed"]) assert.ok(body.indexOf(`view.kind === "${kind}") return`) < body.indexOf("`Median:"), kind);
  assert.match(body, /\.\.\.\(view\.showMedian \? \[`Median:/);
  assert.match(body, /\.\.\.\(view\.showLatest \? \[`Latest:/);
  // A price that covers part of a part's history is not called its current price.
  assert.match(body, /const name = view\.kind === "part" && current \? "Current price" : headline\.low === headline\.high \? "Price in this list" : "Price range in this list";/);
  // The figure the panel leads with is always copied, dated or not.
  assert.match(body, /return \[\n    `\$\{name\}: \$\{figure\} \(\$\{basis\}\)`,/);
  const copy = app.slice(app.indexOf("async function copySummary("));
  assert.match(copy, /\.\.\.priceSummaryLines\(stats\)/);
  assert.doesNotMatch(copy.slice(0, copy.indexOf("clipboard")), /`Median:/);
});

test("the hosted export's age is judged by the limit that came with it", () => {
  assert.match(app, /const stale = age != null && age > staleExportDays\(info, STALE_EXPORT_DAYS\);/);
  assert.match(app, /const STALE_EXPORT_DAYS = 8;/);
});
