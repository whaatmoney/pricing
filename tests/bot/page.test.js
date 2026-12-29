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
  assert.deepEqual(blocks, ["order", "customer", "part", "ran", "history", "further"]);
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
