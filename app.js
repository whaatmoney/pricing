import { buildDataset, calculateStats, csvCell, exportAgeDays, extractPartNumbers, findHeaderRow, parseRouterSteps, parseSnapshotText, percentile, priceRuns, rowsFromSnapshot } from "./core.js?v=20261111b";
import { buildSurfaceAreaIndex, formatSurfaceArea, isoDate, surfaceAreaFor, surfaceAreaSummary } from "./surface-area.js?v=20261218a";
import { buildCustomerNotesIndex, customerNotesFor, notesByTopic } from "./customer-notes.js?v=20261229a";
import { buildPartIndex, historyScope, foldText, isFeeItemLine, listPreviews, partHistory, partLines, priceHeadline, priceScope, pricedPart, partKey, partNumberLines, pinnedColumnCount, routerStepCount, singleCustomer, staleExportDays, typedWorkOrder, workOrderCount, workOrderKey, workOrderRefs } from "./record-view.js?v=20261229a";

const MAX_FILE_BYTES = 25 * 1024 * 1024;
// The signed-in site carries the latest export beside the app; the public page has no such file.
const HOSTED_INFO_URL = "./data/latest.json";
// A weekly export is old after this many days. The published export can carry a shorter limit: see staleExportDays.
const STALE_EXPORT_DAYS = 8;
// Mirrors the Operations Center Find tool (whaatmoney.github.io/qpct) — same
// URL scheme and localStorage keys, so lookups and group choice are shared.
const VIVA_GROUPS = [
  { key: "all", label: "All groups", short: "All", groupId: null },
  { key: "inspection", label: "Inspection", short: "Inspection", groupId: "14999188" },
  { key: "ncr", label: "NCR", short: "NCR", groupId: "14824878" },
  { key: "packaging", label: "Packaging Inspection", short: "Packaging", groupId: "15414084" },
];
const VIVA_SEARCH_BASE = "https://engage.cloud.microsoft/main/search";
const VIVA_RECENT_KEY = "pnwiki:recent";
const VIVA_DEPT_KEY = "pnwiki:lastDept";
const PAGE_SIZE = 500;
const $ = (id) => document.getElementById(id);
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("en-US");

const COLUMN_DEFAULTS = { date: 104, wo: 68, customer: 132, part: 84, description: 204, surfaceArea: 112, price: 100, process: 220, router: 300, special: 240, endUser: 130 };
const COLUMN_LIMITS = { min: 64, max: 900 };
const MIN_VISIBLE_COLUMNS = 2;
// The list opens on the columns that say which line it is. The rest are on the record beside it,
// and one click away under Columns. The key is new so an older saved choice does not hide that.
const DEFAULT_HIDDEN = ["part", "surfaceArea", "process", "router", "special", "endUser"];
const COLUMNS_KEY = "qpc-pm-columns-2";
const DENSITY_KEY = "qpc-pm-density";
// Past this many days old, the record says the lab's surface-area log may be behind.
const STALE_SURFACE_AREA_DAYS = 30;

const state = {
  records: [],
  filtered: [],
  quality: null,
  file: null,
  sheetName: "",
  sort: { field: "date", direction: -1 },
  selectedRow: null,
  // The line the record is showing, so a new line opens at the top and a redraw keeps its place.
  shownRow: null,
  // How many lines the list draws. It starts at PAGE_SIZE with every search and grows by the
  // "Show more" row, or to reach a line that was asked for by name.
  limit: PAGE_SIZE,
  // The description column's width while it is fitting itself to the list, else null.
  fittedDescription: null,
  // Every line that names a part number, by part number: the record's "been before" list.
  partIndex: null,
  vivaExact: true,
  vivaDept: null,
  chart: null,
  current: null,
  // The lab's surface-area log, when the hosted copy carries one: { index, asOf }.
  surfaceArea: null,
  // The ticket ledger's customer notes, when the hosted copy carries them: { index, asOf }.
  customerNotes: null,
  layout: { paneWidth: null, workspaceHeight: null, chartHeight: null },
  linkedPart: null,
  mentionsFor: null,
  typedWo: null,
  columns: { widths: { ...COLUMN_DEFAULTS }, hidden: [...DEFAULT_HIDDEN] },
  density: "comfortable",
};

const columns = [
  ["date", "Received"], ["wo", "WO"], ["customer", "Customer"],
  ["part", "Part ID"], ["description", "Line description"], ["surfaceArea", "SA per piece"], ["price", "Unit price"],
  ["process", "Process"], ["router", "Router forms"],
  ["special", "Special instructions"], ["endUser", "End user"],
];

document.addEventListener("DOMContentLoaded", () => {
  initializeTheme();
  initColumns();
  initDensity();
  initAppMenu();
  buildTableHead();
  bindEvents();
  initSelectionLookup();
  bindChartHover();
  initResizers();
  updateActionStates();
  loadHosted();
});

function bindEvents() {
  $("welcomeLoadBtn").addEventListener("click", chooseFile);
  $("reloadBtn").addEventListener("click", chooseFile);
  $("fileInput").addEventListener("change", (event) => loadFile(event.target.files?.[0]));
  $("welcomeCard").addEventListener("dragover", dragOver);
  $("welcomeCard").addEventListener("dragleave", dragLeave);
  $("welcomeCard").addEventListener("drop", dropFile);
  document.addEventListener("dragover", (event) => event.preventDefault());
  document.addEventListener("drop", (event) => {
    event.preventDefault();
    if (document.body.classList.contains("no-data")) return;
    loadFile(event.dataTransfer?.files?.[0]);
  });

  // A link in a record can set the part number filter. Typing a new search lets go of it, so the
  // search is not narrowed by a filter the person never set.
  $("q").addEventListener("input", () => {
    if (state.linkedPart && $("pn").value === state.linkedPart) $("pn").value = "";
    state.linkedPart = null;
    state.mentionsFor = null;
    // The search box stays in view while the page is scrolled down to price history. A new
    // search goes back up, where its answer is.
    if (window.scrollY > 0) window.scrollTo({ top: 0 });
  });
  $("pn").addEventListener("input", () => { state.linkedPart = null; });
  ["q", "pn", "process", "dateFrom", "dateTo"].forEach((id) => $(id).addEventListener("input", debounce(applyFilters, 80)));
  $("recordPane").addEventListener("scroll", () => $("recordPane").classList.toggle("is-scrolled", $("recordPane").scrollTop > 4), { passive: true });
  $("customer").addEventListener("change", applyFilters);
  $("customerBtn").addEventListener("click", () => toggleCustomerPop());
  $("customerSearch").addEventListener("input", debounce(() => renderCustomerList($("customerSearch").value), 60));
  $("customerSearch").addEventListener("input", () => $("customerSearchChip").classList.toggle("active", Boolean($("customerSearch").value.trim())));
  $("customerList").addEventListener("click", (event) => {
    const option = event.target.closest("[data-value]");
    if (option) selectCustomer(option.dataset.value);
  });
  $("customerCombo").addEventListener("keydown", customerKeydown);
  document.addEventListener("click", (event) => {
    if (!$("customerPop").hidden && !$("customerCombo").contains(event.target)) toggleCustomerPop(false);
  });
  $("showZero").addEventListener("change", applyFilters);
  $("showZeroChip").addEventListener("click", () => {
    $("showZero").checked = !$("showZero").checked;
    $("showZero").dispatchEvent(new Event("change"));
  });
  $("hideFees").addEventListener("change", applyFilters);
  $("listHeightBtn").addEventListener("click", () => {
    const tall = $("referenceWorkspace").classList.toggle("list-tall");
    $("listHeightBtn").setAttribute("aria-pressed", String(tall));
    $("listHeightBtn").textContent = tall ? "Show fewer lines" : "Show more lines";
    revealSelectedRow();
  });
  $("hideFeesChip").addEventListener("click", () => {
    $("hideFees").checked = !$("hideFees").checked;
    $("hideFees").dispatchEvent(new Event("change"));
  });
  $("filterChips").addEventListener("click", removeFilterChip);
  $("quickSpecs").addEventListener("click", applyQuickSpec);
  $("clearBtn").addEventListener("click", clearFilters);
  $("copyBtn").addEventListener("click", copySummary);
  $("exportBtn").addEventListener("click", exportCsv);
  $("qualityToggle").addEventListener("click", () => { toggleQuality(); toggleAppMenu(false); });
  $("qualityClose").addEventListener("click", () => toggleQuality(false));
  $("columnsReset").addEventListener("click", resetColumns);
  $("advancedFiltersToggle").addEventListener("click", toggleAdvancedFilters);
  $("partHistoryBtn").addEventListener("click", () => { if (state.priceView?.scopeTo) openPriceHistory(state.priceView.scopeTo, state.selectedRow); });
  $("pricingAnalysis").addEventListener("toggle", () => {
    // The bar sits at the foot of the screen, so what it opens is brought into view.
    const panel = $("pricingAnalysis");
    if (panel.open && panel.getBoundingClientRect().top > window.innerHeight * .4) panel.scrollIntoView({ behavior: "smooth", block: "start" });
    if ($("pricingAnalysis").open) requestAnimationFrame(renderChart);
  });
  $("reviewEvidenceBtn").addEventListener("click", () => $("results").scrollIntoView({ behavior: "smooth", block: "start" }));
  document.querySelectorAll("[data-copy-stat]").forEach((button) => button.addEventListener("click", copyStat));
  window.addEventListener("resize", debounce(renderChart, 100));
  // A saved record width is fitted again whenever the workspace changes size, and once it first
  // appears: before a file is loaded it has no width to fit to.
  const refitPane = debounce(() => { if (state.layout.paneWidth != null) applyLayout("paneWidth", state.layout.paneWidth, false); }, 60);
  if (typeof ResizeObserver === "function") new ResizeObserver(refitPane).observe($("referenceWorkspace"));
  else window.addEventListener("resize", refitPane);
  // The list changes width when the window does, when the record is dragged wider, and when a
  // page scrollbar comes or goes. The columns are fitted again each time.
  if (typeof ResizeObserver === "function") new ResizeObserver(debounce(applyStickyOffsets, 60)).observe($("tableWrap"));
  else window.addEventListener("resize", debounce(applyStickyOffsets, 100));
  // The list and record take the screen that is left under the filters, so the page still fits
  // one screen when the filter chips wrap to a second row.
  if (typeof ResizeObserver === "function") {
    const above = new ResizeObserver(fitWorkspace);
    document.querySelectorAll(".scope-bar, .import-check").forEach((node) => above.observe(node));
  }
  // "/" puts the cursor in the search box from anywhere on the page.
  $("q").addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown") return;
    const open = $("tableBody").querySelector(".reference-row.selected");
    const row = open || $("tableBody").querySelector(".reference-row");
    if (!row) return;
    event.preventDefault();
    if (!open) row.click();
    row.focus({ preventScroll: true });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (document.body.classList.contains("no-data") || /^(input|textarea|select)$/i.test(event.target?.tagName || "")) return;
    event.preventDefault();
    $("q").focus();
    $("q").select();
  });
}

function fitWorkspace() {
  const top = $("referenceWorkspace").getBoundingClientRect().top + window.scrollY;
  if (top > 0) document.documentElement.style.setProperty("--above-workspace", `${Math.round(top)}px`);
}

function initializeTheme() {
  let saved = "system";
  try { saved = localStorage.getItem("qpc-price-theme") || "system"; } catch { /* Preference storage is optional. */ }
  if (!["system", "light", "dark"].includes(saved)) saved = "system";
  const control = $("themeControl");
  [["system", "System"], ["light", "Light"], ["dark", "Dark"]].forEach(([mode, label]) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "theme-chip";
    chip.dataset.mode = mode;
    chip.setAttribute("role", "radio");
    chip.title = `${label} theme`;
    const text = document.createElement("span");
    text.textContent = label;
    chip.append(text);
    chip.addEventListener("click", () => setTheme(mode, true));
    control.append(chip);
  });
  setTheme(saved, false);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if ($("themeControl").dataset.mode === "system") setTheme("system", false);
  });
}

function setTheme(mode, persist) {
  const resolved = mode === "system"
    ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : mode;
  document.documentElement.dataset.theme = resolved;
  const control = $("themeControl");
  control.dataset.mode = mode;
  control.querySelectorAll(".theme-chip").forEach((chip) => {
    const active = chip.dataset.mode === mode;
    chip.classList.toggle("active", active);
    chip.setAttribute("aria-checked", String(active));
  });
  if (persist) {
    try { localStorage.setItem("qpc-price-theme", mode); } catch { /* Keep the selected theme for this visit. */ }
  }
  if (state.records.length) requestAnimationFrame(renderChart);
}

function chooseFile() {
  $("fileInput").value = "";
  $("fileInput").click();
}

function dragOver(event) {
  event.preventDefault();
  $("welcomeCard").classList.add("drag-active");
}

function dragLeave() {
  $("welcomeCard").classList.remove("drag-active");
}

function dropFile(event) {
  event.preventDefault();
  dragLeave();
  loadFile(event.dataTransfer?.files?.[0]);
}

async function loadFile(file) {
  if (!file) return;
  if (file.size > MAX_FILE_BYTES) return showToast("That file is larger than 25 MB. Export a smaller history file and try again.", "error");
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (!["xlsx", "xls", "xlsm", "csv"].includes(extension)) return showToast("Choose an Excel or CSV file.", "error");

  setLoading(true, `Checking ${file.name}…`);
  await nextPaint();
  try {
    const parsed = extension === "csv" ? await readCsv(file) : await readWorkbook(file);
    const dataset = buildDataset(parsed.rows, parsed.header.index, parsed.sheetName);
    dataset.quality.workbookSheets = parsed.sheetCount;
    dataset.quality.selectedSheet = parsed.sheetName;
    showDataset(dataset, { name: file.name, sheetName: parsed.sheetName });
    setSourceSummary(`${file.name} · ${whole.format(state.records.length)} accepted lines · ${parsed.sheetName}`, "success");
    showToast(`Loaded ${whole.format(state.records.length)} usable line items.`, "success");
  } catch (error) {
    console.error(error);
    showToast(error?.message || "The spreadsheet could not be read.", "error");
  } finally {
    setLoading(false);
  }
}

function showDataset(dataset, source) {
  // The customer notes ride with the hosted export only; a file the person picks has none.
  state.customerNotes = null;
  if (state.surfaceArea) {
    state.surfaceArea = null;
    // The column goes with the log; a sort on it goes back to newest first.
    if (state.sort.field === "surfaceArea") state.sort = { field: "date", direction: -1 };
    renderColumnMenu();
    buildTableHead();
  }
  // A line under a fee item that names no part is a charge too, however it is worded.
  // The customer's work order reference identifies the part on the traveler, but it is not a
  // second part number. It is kept on the line under its own name, out of the part numbers.
  // This comes first: a fee line that carries only a reference names no part.
  for (const record of dataset.records) {
    if (record.refs) continue;
    record.refs = workOrderRefs(record, extractPartNumbers);
    if (record.refs.length) record.partNumbers = record.partNumbers.filter((partNumber) => !record.refs.includes(partNumber));
  }
  for (const record of dataset.records) if (!record.isCharge && isFeeItemLine(record)) record.isCharge = true;
  state.records = dataset.records;
  // Fee and charge lines are not visits of the part, so they stay out of its history.
  state.partIndex = buildPartIndex(dataset.records.filter((record) => !record.isCharge));
  state.quality = dataset.quality;
  state.file = { name: source.name };
  state.sheetName = source.sheetName;
  populateCustomers();
  renderQuality();
  document.body.classList.remove("no-data");
  applyFilters();
  // The search box is where the page starts. Not on a touch screen, where it would raise the keyboard.
  if (!window.matchMedia("(pointer: coarse)").matches) $("q").focus({ preventScroll: true });
}

// On the signed-in site the latest export loads by itself. Anywhere else the info file is
// missing and the page waits for a file, as before.
async function loadHosted() {
  let info;
  try {
    const response = await fetch(HOSTED_INFO_URL, { cache: "no-store" });
    if (!response.ok) return;
    info = await response.json();
  } catch { return; }
  if (!/^[\w.-]+$/.test(info?.file || "")) return;

  setLoading(true, `Loading the ${formatDate(info.exportDate)} export…`);
  await nextPaint();
  try {
    const response = await fetch(`./data/${info.file}`, { cache: "no-store" });
    if (!response.ok) throw new Error("The hosted export could not be downloaded. Choose the file instead.");
    const text = await readMaybeGzip(await response.arrayBuffer());
    const dataset = buildDataset(rowsFromSnapshot(parseSnapshotText(text)), 0, "Hosted export");
    dataset.quality.workbookSheets = 1;
    dataset.quality.selectedSheet = "Hosted export";
    // A file the person picked while this was downloading wins, even one with no usable lines.
    if (state.file) return;
    showDataset(dataset, { name: info.fileName || info.file, sheetName: "Hosted export" });
    const age = exportAgeDays(info.exportDate);
    const stale = age != null && age > staleExportDays(info, STALE_EXPORT_DAYS);
    setSourceSummary([
      `Export of ${formatDate(info.exportDate)}`,
      stale ? `${age} days old, a newer export is missing` : "",
      `${whole.format(state.records.length)} lines`,
    ].filter(Boolean).join(" · "), stale ? "warning" : "success");
    // The top bar already says which export is loaded. Only an old one is worth a notice.
    if (stale) showToast(`The newest export on hand is from ${formatDate(info.exportDate)}, ${age} days ago.`);
    loadSurfaceArea(info.surfaceArea);
    loadCustomerNotes(info.customerNotes);
  } catch (error) {
    console.error(error);
    showToast(error?.message || "The hosted export could not be read. Choose the file instead.", "error");
  } finally {
    setLoading(false);
  }
}

// The lab's surface-area log rides beside the export when the hosted copy has one. It is an
// extra: if it is missing or unreadable the page works as before, without the surface-area parts.
async function loadSurfaceArea(info) {
  if (!/^[\w.-]+$/.test(info?.file || "")) return;
  const records = state.records;
  try {
    const response = await fetch(`./data/${info.file}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const file = JSON.parse(await readMaybeGzip(await response.arrayBuffer()));
    if (file.unit !== "ft2" || file.per !== "piece" || !Array.isArray(file.entries)) throw new Error("not a surface-area file this page knows");
    // A file the person picked while this was downloading has no surface-area log.
    if (state.records !== records) return;
    const index = buildSurfaceAreaIndex(file.entries, records);
    // What the table shows: a value where the line names one part with one agreed value, else a
    // count. surfaceArea is only the sort position; a count sorts by its newest logged value.
    for (const record of records) {
      const found = surfaceAreaFor(record, index);
      const summary = surfaceAreaSummary(found);
      record.surfaceArea = summary.value ?? found.parts[0]?.lead.sa ?? null;
      record.surfaceAreaValue = summary.value;
      record.surfaceAreaText = summary.text;
      record.surfaceAreaDiffer = summary.differ;
    }
    state.surfaceArea = { index, asOf: isoDate(file.asOf) || isoDate(info.asOf) };
    renderColumnMenu();
    buildTableHead();
    renderTable();
  } catch (error) {
    console.warn("Surface area was not loaded:", error);
  }
}

// The hosted copy is gzip-compressed; a server may also have unpacked it already.
// The ticket ledger's customer notes ride beside the export when the hosted copy has them. They
// are an extra, like surface area: missing or unreadable, the page works as before without them.
async function loadCustomerNotes(info) {
  // No notes file named: this copy has none, and the record shows no customer section.
  if (info == null || info.file == null || info.file === "") return;
  const records = state.records;
  try {
    // A file that is named but is not one this page will fetch is a failed load, and is said so.
    if (typeof info.file !== "string" || !/^[\w.-]+$/.test(info.file)) throw new Error("the notes file has a name this page does not load");
    const response = await fetch(`./data/${info.file}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const file = JSON.parse(await readMaybeGzip(await response.arrayBuffer()));
    if (file.kind !== "customer-notes" || file.version !== 1 || !Array.isArray(file.customers)) throw new Error("not a customer-notes file this page knows");
    // A file the person picked while this was downloading has no customer notes.
    if (state.records !== records) return;
    state.customerNotes = { index: buildCustomerNotesIndex(file), asOf: isoDate(file.asOf) || isoDate(info.asOf) };
  } catch (error) {
    console.warn("Customer notes were not loaded:", error);
    // The hosted copy named a notes file and it did not arrive. The record says so, so that a
    // missing section is never read as a customer with nothing on file.
    if (state.records === records) state.customerNotes = { failed: true };
  }
  // The line that is already open gets its notes now.
  if (state.records === records) renderTable();
}

async function readMaybeGzip(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  if (!window.DecompressionStream) throw new Error("This browser cannot open the hosted export. Choose the file instead.");
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

async function readCsv(file) {
  const text = await file.text();
  if (!window.XLSX) throw new Error("The spreadsheet reader did not initialize. Refresh and try again.");
  const workbook = window.XLSX.read(text, { type: "string", cellDates: true });
  return chooseDataSheet(workbook);
}

async function readWorkbook(file) {
  if (!window.XLSX) throw new Error("The spreadsheet reader did not initialize. Check your connection, refresh, and try again.");
  const data = new Uint8Array(await file.arrayBuffer());
  const workbook = window.XLSX.read(data, { type: "array", cellDates: true, dense: true });
  return chooseDataSheet(workbook);
}

function chooseDataSheet(workbook) {
  let best = null;
  for (const sheetName of workbook.SheetNames) {
    const rows = window.XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: null, raw: true });
    const header = findHeaderRow(rows);
    const score = Object.values(header.columns || {}).filter((index) => index >= 0).length;
    if (!best || score > best.score) best = { rows, header, score, sheetName };
    if (!header.missing?.length) return { rows, header, sheetName, sheetCount: workbook.SheetNames.length };
  }
  if (!best) throw new Error("The workbook has no readable sheets.");
  throw new Error(`No sheet contains the required columns. Missing: ${best.header.missing.join(", ")}.`);
}

function populateCustomers() {
  const counts = new Map();
  state.records.forEach((record) => record.customer && counts.set(record.customer, (counts.get(record.customer) || 0) + 1));
  state.customers = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  renderCustomerList("");
}

function renderCustomerList(query) {
  const q = query.trim().toLowerCase();
  const current = $("customer").value;
  const entries = [["", state.records.length]]
    .concat((state.customers || []).filter(([name]) => !q || name.toLowerCase().includes(q)));
  $("customerList").replaceChildren(...entries.map(([name, count]) => {
    const li = document.createElement("li");
    li.setAttribute("role", "option");
    li.dataset.value = name;
    li.setAttribute("aria-selected", String(name === current));
    const label = document.createElement("span");
    label.className = "combo-option-label";
    label.textContent = name || "All customers";
    const badge = document.createElement("span");
    badge.className = "combo-count";
    badge.textContent = whole.format(count);
    li.append(label, badge);
    return li;
  }));
}

function syncCustomerTrigger() {
  const value = $("customer").value;
  const label = $("customerLabel");
  label.replaceChildren();
  const name = document.createElement("span");
  name.className = "combo-value-text";
  name.textContent = value || "All customers";
  label.append(name);
  const count = value
    ? (state.customers || []).find(([customer]) => customer === value)?.[1]
    : state.records.length;
  if (count != null) {
    const badge = document.createElement("span");
    badge.className = "combo-count";
    badge.textContent = whole.format(count);
    label.append(badge);
  }
}

function toggleCustomerPop(open = $("customerPop").hidden) {
  $("customerPop").hidden = !open;
  $("customerBtn").setAttribute("aria-expanded", String(open));
  if (open) {
    $("customerSearch").value = "";
    $("customerSearchChip").classList.remove("active");
    renderCustomerList("");
    $("customerSearch").focus();
  }
}

function selectCustomer(value) {
  $("customer").value = value;
  toggleCustomerPop(false);
  $("customerBtn").focus();
  $("customer").dispatchEvent(new Event("change"));
}

function customerKeydown(event) {
  if (event.key === "Escape" && !$("customerPop").hidden) {
    event.preventDefault();
    toggleCustomerPop(false);
    $("customerBtn").focus();
    return;
  }
  if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key) || $("customerPop").hidden) return;
  const options = [...$("customerList").querySelectorAll("[data-value]")];
  if (!options.length) return;
  let index = options.findIndex((option) => option.classList.contains("focused"));
  if (event.key === "Enter") {
    event.preventDefault();
    if (index >= 0) selectCustomer(options[index].dataset.value);
    return;
  }
  event.preventDefault();
  index = event.key === "ArrowDown" ? Math.min(index + 1, options.length - 1) : Math.max(index - 1, 0);
  options.forEach((option, i) => option.classList.toggle("focused", i === index));
  options[index].scrollIntoView({ block: "nearest" });
}

// Any change to the search or filters opens the first matching line, so the record never shows
// a line that has scrolled out of the list. keepSelection is for a jump made from the record.
function applyFilters(options) {
  // Nothing is loaded yet. A file that loaded with no usable lines still goes through, so the
  // list, the record and the prices of the file before it are cleared.
  if (!state.records.length && !state.file) return;
  // A new search or filter starts the record at its top, even when the same line stays first.
  if (options?.keepSelection !== true) { state.selectedRow = null; state.shownRow = null; }
  state.limit = PAGE_SIZE;
  syncCustomerTrigger();
  $("showZeroChip").classList.toggle("active", $("showZero").checked);
  $("showZeroChip").setAttribute("aria-checked", String($("showZero").checked));
  $("hideFeesChip").classList.toggle("active", $("hideFees").checked);
  $("hideFeesChip").setAttribute("aria-checked", String($("hideFees").checked));
  ["dateFrom", "dateTo"].forEach((id) => $(`${id}Chip`).classList.toggle("active", Boolean($(id).value)));
  ["q", "pn", "process"].forEach((id) => $(`${id}Chip`).classList.toggle("active", Boolean($(id).value.trim())));
  // "WO 90012" is searched as 90012: the export holds the number alone.
  const tokens = $("q").value.trim().toLowerCase().replace(/^wo\s*#?\s*(?=\d)/, "").match(/"[^"]+"|\S+/g)?.map((token) => token.replace(/^"|"$/g, "")) || [];
  const customer = $("customer").value;
  const pn = $("pn").value.trim().toLowerCase();
  // A part number set by a link in the record means that part and no other: AB-100, not AB-1000.
  // It is matched as the record's own history is. Typed into the field, it is "contains".
  const exactPart = state.linkedPart && $("pn").value === state.linkedPart ? partKey(state.linkedPart) : "";
  const process = $("process").value.trim().toLowerCase();
  const from = $("dateFrom").value;
  const to = $("dateTo").value;
  const showZero = $("showZero").checked;
  const hideFees = $("hideFees").checked;

  // Fee lines are checked last so the hidden count covers only lines the other filters would show.
  const hiddenFeeLines = [];
  state.filtered = state.records.filter((record) => {
    if (!showZero && !(record.price > 0)) return false;
    if (customer && record.customer !== customer) return false;
    if (exactPart ? !(record.partNumbers || []).some((partNumber) => partKey(partNumber) === exactPart) : pn && !record.pnSearch.includes(pn)) return false;
    if (process && !record.process.toLowerCase().includes(process)) return false;
    if (from && (!record.date || record.date < from)) return false;
    if (to && (!record.date || record.date > to)) return false;
    if (!tokens.every((token) => record.search.includes(token))) return false;
    if (hideFees && record.isCharge) { hiddenFeeLines.push(record); return false; }
    return true;
  });
  state.hiddenFees = hiddenFeeLines.length;
  sortFiltered();
  narrowToTypedWorkOrder(hiddenFeeLines);
  const stats = renderAnalysis();
  renderFilterFeedback(stats);
  renderTable();
  if (options?.keepSelection === true) revealSelectedRow();
  else $("tableWrap").scrollTop = 0;
  updateActionStates();
  flashLiveUpdate();
}

// A typed work order number opens that work order. Lines of other work orders that only mention
// the same digits are held back and counted, and one click brings them in under the work order.
function narrowToTypedWorkOrder(hiddenFeeLines) {
  state.typedWo = null;
  const search = $("q").value.trim();
  const found = typedWorkOrder(state.filtered, search);
  if (!found) {
    // The work order exists, but the other filters leave none of its lines (a date range, or
    // every line a hidden fee). The lines that remain only mention its digits: they are held
    // back like any other mention, and the note says why the work order itself is not here.
    const elsewhere = typedWorkOrder(state.records, search);
    if (elsewhere) {
      const showAll = state.mentionsFor === elsewhere.key;
      state.typedWo = { key: elsewhere.key, labels: elsewhere.labels, excluded: true, others: state.filtered.length, partLines: partNumberLines(state.filtered, elsewhere.key), showAll };
      if (!showAll) {
        state.hiddenFees = typedWorkOrder(hiddenFeeLines, search)?.own.length || 0;
        state.filtered = [];
      }
      return;
    }
    // Five digits is a work order number here. When none matches, the list says so, because the
    // lines it shows only carry those digits somewhere else.
    const key = workOrderKey(search);
    if (/^\d{5}$/.test(key) && state.filtered.length) {
      state.typedWo = { key, missing: true, partLines: partNumberLines(state.filtered, key), others: state.filtered.length };
    }
    return;
  }
  if (!found.others.length) return;
  const showAll = state.mentionsFor === found.key;
  state.typedWo = { key: found.key, labels: found.labels, others: found.others.length, partLines: found.partLines, showAll };
  state.filtered = showAll ? [...found.own, ...found.others] : found.own;
  // The lines just asked for are drawn, however long the work order is.
  if (showAll) state.limit = Math.max(state.limit, found.own.length + PAGE_SIZE);
  // The hidden-fee count follows the list: only that work order's fee lines.
  if (!showAll) state.hiddenFees = typedWorkOrder(hiddenFeeLines, search)?.own.length || 0;
}

// After a sort, a typed work order's own lines still come first and the mentions after them,
// each part in the new order. The note above the list says so, and it stays true.
function keepTypedWorkOrderFirst() {
  if (!state.typedWo?.showAll || state.typedWo.excluded) return;
  const found = typedWorkOrder(state.filtered, $("q").value.trim());
  if (found) state.filtered = [...found.own, ...found.others];
}

// Says in words what the other lines are: the part's own lines when the typed number is also a
// part number, and lines that only mention the digits otherwise.
function otherLinesWording(typed, lead = "") {
  const count = (n) => `${whole.format(n)} line${n === 1 ? "" : "s"}`;
  const rest = typed.others - typed.partLines;
  if (!typed.partLines) return `${lead}${count(rest)} only mention${rest === 1 ? "s" : ""} “${typed.key}”`;
  const part = `${lead}${count(typed.partLines)} ${typed.partLines === 1 ? "is" : "are"} part number ${typed.key}`;
  return rest ? `${part}, and ${whole.format(rest)} more only mention${rest === 1 ? "s" : ""} it` : part;
}

function renderSearchNote() {
  const note = $("searchNote");
  const typed = state.typedWo;
  if (!typed) { note.hidden = true; note.replaceChildren(); return; }
  const text = document.createElement("span");
  if (typed.missing) {
    const wording = otherLinesWording(typed);
    text.textContent = `No work order ${typed.key} is in this export. Here, ${wording}.`;
    note.replaceChildren(text);
    note.hidden = false;
    return;
  }
  const one = typed.others === 1;
  const orders = `work order${typed.labels.length === 1 ? "" : "s"} ${typed.labels.slice(0, 3).join(" and ")}`;
  if (typed.excluded) {
    const gone = `${orders[0].toUpperCase()}${orders.slice(1)} ${typed.labels.length === 1 ? "has" : "have"} no lines under the filters set here.`;
    text.textContent = !typed.others ? gone : typed.showAll ? `${gone} Listed: ${otherLinesWording(typed)}.` : `${gone} On other work orders, ${otherLinesWording(typed)}.`;
    if (!typed.others) { note.replaceChildren(text); note.hidden = false; return; }
  } else text.textContent = typed.showAll
    ? `${orders[0].toUpperCase()}${orders.slice(1)} ${typed.labels.length === 1 ? "is" : "are"} listed first. After ${typed.labels.length === 1 ? "it" : "them"}: ${otherLinesWording(typed)}.`
    : `Showing ${orders}. On other work orders, ${otherLinesWording(typed)}.`;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "text-button";
  button.textContent = `${typed.showAll ? "Hide" : "Show"} ${one ? "it" : "them"}`;
  button.addEventListener("click", () => {
    state.mentionsFor = typed.showAll ? null : typed.key;
    applyFilters();
    $("searchNote").querySelector("button")?.focus({ preventScroll: true });
  });
  note.replaceChildren(text, button);
  note.hidden = false;
}

function updateActionStates() {
  const filterCount = activeFilterLabels().length;
  const hasResults = state.filtered.length > 0;
  $("clearBtn").disabled = filterCount === 0;
  $("copyBtn").disabled = !hasResults;
  $("exportBtn").disabled = !hasResults;
}

function sortFiltered() {
  const { field, direction } = state.sort;
  state.filtered.sort((a, b) => {
    let left = field === "partNumbers" ? a.partNumbers[0] || "" : a[field] ?? "";
    let right = field === "partNumbers" ? b.partNumbers[0] || "" : b[field] ?? "";
    if (field === "price" || field === "surfaceArea") {
      left = Number.isFinite(left) ? left : -Infinity;
      right = Number.isFinite(right) ? right : -Infinity;
    }
    return left < right ? -direction : left > right ? direction : 0;
  });
}

function hasComparableScope() {
  return Boolean($("q").value.trim() || $("customer").value || $("pn").value.trim() || $("process").value.trim());
}

// A current price exists only when the scope is one part; a mix of parts has no single price.
function currentPriceOf(records, part) {
  const partNumber = part ? part.label : "";
  const runs = part ? priceRuns(records) : [];
  if (!runs.length) return null;
  // Priced lines with no date can't be placed in a run, so they count toward the total only.
  const pricedLines = records.filter((record) => record.price > 0);
  const customers = new Set(pricedLines.map((record) => record.customer)).size;
  return { partNumber, runs, priced: pricedLines.length, customers, ...runs[0] };
}

function heldLabel(current) {
  if (current.priced === 1) return "Only priced line";
  if (current.count === current.priced) return `Same on all ${whole.format(current.priced)} lines since`;
  if (current.count === 1) return "Changed on latest line";
  return `Held for ${whole.format(current.count)} lines since`;
}

function currentPriceCopy(current) {
  const lines = (count) => `${whole.format(count)} line${count === 1 ? "" : "s"}`;
  const earlier = current.runs.slice(1);
  const more = earlier.length - 3;
  const before = earlier.length
    ? ` Before that: ${earlier.slice(0, 3).map((run) => `${formatMoney(run.price)} on ${lines(run.count)}`).join(", then ")}${more > 0 ? `, and ${more} earlier change${more === 1 ? "" : "s"}` : ""}.`
    : "";
  let lead = `The last ${whole.format(current.count)} priced lines for ${current.partNumber} were ${formatMoney(current.price)}, back to ${formatDate(current.from)}.`;
  if (current.priced === 1) lead = `${current.partNumber} has one priced line, from ${formatDate(current.from)}.`;
  else if (current.count === current.priced) lead = `All ${whole.format(current.priced)} priced lines for ${current.partNumber} were ${formatMoney(current.price)}, back to ${formatDate(current.from)}.`;
  else if (current.count === 1) lead = `Only the latest priced line for ${current.partNumber} (${formatDate(current.to)}) is at this price, so check whether it was a one-off.`;
  const customers = current.customers > 1 ? ` These lines span ${current.customers} customers; pick one to compare like with like.` : "";
  return `${lead}${before}${customers} Review the source work before quoting.`;
}

function renderAnalysis() {
  const stats = calculateStats(state.filtered);
  const scoped = hasComparableScope();
  // The one part the priced lines are for, if they are all one part. With nothing searched the
  // lines are every part and customer, so no part is looked for.
  const part = state.pricePart = scoped ? pricedPart(state.filtered) : null;
  const current = state.current = currentPriceOf(state.filtered, part);
  const range = stats.p25 == null ? "—" : `${formatMoney(stats.p25)}–${formatMoney(stats.p75)}`;
  $("sMatches").textContent = whole.format(stats.matches);
  $("sPriced").textContent = whole.format(stats.priced);
  $("sMedian").textContent = formatMoney(stats.median);
  $("sLatest").textContent = formatMoney(stats.latest);
  $("sRecency").textContent = formatDate(stats.latestDate);
  $("sRange").textContent = range;
  // The list may hold only some of one part's history: fewer work orders (a work order search, a
  // date filter), or fewer priced lines of the same work order (a search for one lot). Both are
  // counted over this part's own lines, so another part's lines in the list are not taken for it.
  const isPriced = (record) => Number.isFinite(record.price) && record.price > 0;
  const allLines = part?.labeled ? partLines(state.partIndex.get(partKey(part.partNumber)), part) : [];
  const hereLines = partLines(state.filtered, part);
  const visitsIn = (lines) => (lines.length ? partHistory(buildPartIndex(lines), part.partNumber).visits.length : 0);
  const allVisits = visitsIn(allLines);
  const hereVisits = visitsIn(hereLines);
  const allPriced = allLines.filter(isPriced).length;
  const herePriced = hereLines.filter(isPriced).length;
  const samePrice = stats.priced > 0 && stats.min === stats.max;
  // One decision for the panel, the chart and the copied summary.
  const scope = priceScope({ priced: stats.priced, scoped, part, allVisits, hereVisits, allPriced, herePriced, samePrice });
  const byVisits = scope.missing === "visits";
  const view = state.priceView = {
    ...scope,
    all: byVisits ? allVisits : allPriced,
    here: byVisits ? hereVisits : herePriced,
    unit: byVisits ? "work orders" : "priced lines",
    headline: priceHeadline(scope, current, stats),
    // The search that shows this part's whole history and nothing else, if there is one.
    scopeTo: historyScope(state.partIndex, part),
  };
  const headline = view.headline;
  const figure = !headline ? "" : headline.low === headline.high ? formatMoney(headline.low) : `${formatMoney(headline.low)} – ${formatMoney(headline.high)}`;
  const lines = `${whole.format(stats.priced)} priced line${stats.priced === 1 ? "" : "s"}`;
  // The strip these fill is no longer shown; they are kept in step with the panel all the same.
  $("contextLeadLabel").textContent = current ? "Current price" : "Median";
  $("contextLead").textContent = view.onePart ? formatMoney(current ? current.price : stats.median) : "—";
  $("pRangeLabel").textContent = current ? "All-time median" : "Middle 50%";
  $("pRange").textContent = view.showMedian ? (current ? formatMoney(stats.median) : range) : "—";
  $("pLatest").textContent = !view.onePart ? "—" : current ? formatDate(current.from) : formatMoney(stats.latest);
  $("pLatestWrap").classList.toggle("stat-muted", !view.onePart);
  $("pLatestLabel").textContent = current ? heldLabel(current) : "Latest";
  $("pLatestWrap").title = current ? "The most recent priced lines in a row at the current price." : "Most recent priced line in the list.";
  $("pRecency").textContent = formatDate(stats.latestDate);
  $("pPriced").textContent = whole.format(stats.priced);
  const held = current
    ? current.priced === 1 ? "on its one priced line" : current.count === current.priced ? `on all ${whole.format(current.priced)} priced lines` : current.count === 1 ? "on the latest line only" : `on the last ${whole.format(current.count)} priced lines`
    : "";
  const here = `${figure} in this list${headline && headline.kind !== "latest" ? ", undated" : ""}`;
  $("pricingSummary").textContent = {
    none: () => "No priced lines here",
    broad: () => "Search a part or customer to see its prices",
    mixed: () => `${lines}, not all one part · open one part to compare`,
    list: () => here,
    partial: () => `${here} · the part has ${whole.format(view.all)} ${view.unit}`,
    part: () => current ? `${figure} ${held}` : here,
  }[view.kind]();
  for (const id of ["sMedian", "sRange"]) $(id).closest(".stat-row").hidden = !view.showMedian;
  $("sLatest").closest(".stat-row").hidden = !view.showLatest;
  // One priced line is said once, in the sentence above; the rows would only repeat it.
  $("sMedian").closest(".stat-rows").hidden = stats.priced <= 1;
  $("scopeTitle").textContent = "These lines are";
  // The button is offered only when it can show exactly what it names.
  const offerHistory = view.kind === "partial" && Boolean(view.scopeTo);
  $("partHistoryBtn").hidden = !offerHistory;
  $("partHistoryBtn").textContent = offerHistory ? `See all ${whole.format(view.all)} ${view.unit} for this part` : "";
  renderRecommendation(stats, current);
  renderChart();
  return stats;
}

function renderRecommendation(stats, current) {
  const view = state.priceView;
  const part = state.pricePart;
  const ageDays = stats.latestDate ? Math.floor((Date.now() - new Date(`${stats.latestDate}T12:00:00`).getTime()) / 86400000) : Infinity;
  let confidence = "Limited match";
  let confidenceLevel = "low";
  if (stats.priced >= 20 && ageDays <= 730) { confidence = "Strong match"; confidenceLevel = "high"; }
  else if (stats.priced >= 5 && ageDays <= 1460) { confidence = "Useful match"; confidenceLevel = "medium"; }
  if (view.kind === "mixed") { confidence = "Different parts"; confidenceLevel = "low"; }
  else if (view.kind === "broad") { confidence = "Nothing searched"; confidenceLevel = "baseline"; }
  else if (view.kind === "partial") { confidence = "Part of its history"; confidenceLevel = "low"; }
  else if (view.kind === "list") { confidence = "This list only"; confidenceLevel = "low"; }
  $("confidenceBadge").textContent = stats.priced ? confidence : "No sample";
  $("confidenceBadge").dataset.level = stats.priced ? confidenceLevel : "low";
  $("confidenceBadge").title = view.kind === "broad"
    ? "Nothing is searched: every customer and part."
    : "Reflects how many priced lines match and how recently that work was received.";
  const headline = view.headline;
  const figure = !headline ? "" : headline.low === headline.high ? formatMoney(headline.low) : `${formatMoney(headline.low)} – ${formatMoney(headline.high)}`;
  $("recommendationTitle").textContent = {
    none: "No prices here",
    broad: "Every part and customer",
    mixed: "More than one part",
    list: "Price in this list",
    partial: "Price in this list",
    // Only a dated price for a whole part is called current.
    part: current ? "Current price" : "Price in this list",
  }[view.kind];
  $("recommendationRange").textContent = headline ? figure : "No single price";
  // With no priced line there is no number to show, so the large figure and the badge step aside.
  $("recommendationRange").hidden = !stats.priced;
  $("confidenceBadge").hidden = !stats.priced;
  const lines = `${whole.format(stats.priced)} priced line${stats.priced === 1 ? "" : "s"}`;
  const priceHere = !current
    ? headline?.low === headline?.high
      ? `Its price here is ${figure}, on ${lines} with no received date.`
      : `It has ${lines} here, with no received date to tell which is the latest.`
    : current.priced === 1
      ? `Its price here is ${formatMoney(current.price)}, from ${formatDate(current.from)}.`
      : `The latest price here is ${formatMoney(current.price)}, on ${whole.format(current.count)} priced line${current.count === 1 ? "" : "s"} back to ${formatDate(current.from)}.`;
  // A price for part numbers named together is said to be for the combination, not for one of them.
  const together = part?.combined ? "These lines name these part numbers together, so the price is for the combination. " : "";
  $("recommendationCopy").textContent = {
    none: () => "None of the lines in this list has a price.",
    broad: () => stats.priced === 1
      ? "Nothing is searched, so the one priced line here is not a price for any part you asked about. Search a part number to see its prices."
      : `Nothing is searched, so these ${lines} are every part and every customer, and no one price describes them. Search a part number to see its prices.`,
    mixed: () => `These ${lines} are not all for one part, so a median or a range across them would describe none of them. Open a line and use “Price history for this part”, or search one part number.`,
    list: () => `These lines carry no labeled part number, so Part Memory cannot tell whether this list holds everything for “${part.label}”. ${priceHere}`,
    partial: () => `${together}This list holds ${whole.format(view.here)} of the ${whole.format(view.all)} ${view.unit} for ${part.label}. ${priceHere} ${view.scopeTo
      ? "The rest of its history is one click away."
      : "Each of these part numbers is also on other lines, so no one search shows this combination alone. Search one of them to find the rest among its lines."}`,
    part: () => `${together}${current ? currentPriceCopy(current) : `${part.label}: ${priceHere} With no date, it is not called a current price.`}`,
  }[view.kind]();
}

function renderFilterFeedback(stats) {
  // The search box shows its own text and has its own clear button, so it gets no chip.
  const filters = [...activeFilters().filter((filter) => filter.key !== "q"), ...feeFilter()];
  $("filterMatchCount").textContent = `${whole.format(stats.matches)} line${stats.matches === 1 ? "" : "s"}`;
  $("filterChips").replaceChildren(...filters.map((filter) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "filter-chip";
    button.dataset.filterKey = filter.key;
    button.setAttribute("aria-label", `Remove ${filter.label} filter`);
    const text = document.createElement("span");
    text.textContent = `${filter.label}: ${filter.value}`;
    const remove = document.createElement("span");
    remove.className = "chip-remove";
    remove.setAttribute("aria-hidden", "true");
    remove.textContent = "×";
    button.append(text, remove);
    return button;
  }));

  // Only what is set is named: naming an unset filter read as if the part had no part number.
  const customer = $("customer").value;
  const pn = $("pn").value.trim() ? `P/N ${$("pn").value.trim()}` : "";
  const spec = $("process").value.trim() ? `Spec ${$("process").value.trim()}` : "";
  const search = $("q").value.trim();
  $("scopeSummary").textContent = [search ? `Search “${search}”` : "", customer, pn, spec].filter(Boolean).join(" · ") || "Every line in the export";
  $("scopeCount").textContent = `${whole.format(stats.matches)} matching · ${whole.format(stats.priced)} priced`;

  const contextParts = [];
  if (search) contextParts.push(`“${search}”`);
  if ($("customer").value) contextParts.push($("customer").value);
  if ($("pn").value.trim()) contextParts.push($("pn").value.trim());
  if ($("process").value.trim()) contextParts.push($("process").value.trim());
  $("contextScope").textContent = contextParts.join(" · ") || "All line items";
  $("contextCount").textContent = `${whole.format(stats.matches)} line${stats.matches === 1 ? "" : "s"}`;
  $("quickSpecs").querySelectorAll("[data-quick-spec]").forEach((button) => {
    button.classList.toggle("active", button.dataset.quickSpec.toLowerCase() === $("process").value.trim().toLowerCase());
  });
}

function activeFilters() {
  const filters = [];
  if ($("q").value.trim()) filters.push({ key: "q", label: "Search", value: $("q").value.trim() });
  if ($("customer").value) filters.push({ key: "customer", label: "Customer", value: $("customer").value });
  // Set by a link in the record, the part number means that part alone, and the chip says so.
  if ($("pn").value.trim()) filters.push({ key: "pn", label: "P/N", value: state.linkedPart && $("pn").value === state.linkedPart ? `${state.linkedPart} only` : $("pn").value.trim() });
  if ($("process").value.trim()) filters.push({ key: "process", label: "Spec", value: $("process").value.trim() });
  if ($("dateFrom").value) filters.push({ key: "dateFrom", label: "From", value: $("dateFrom").value });
  if ($("dateTo").value) filters.push({ key: "dateTo", label: "To", value: $("dateTo").value });
  if (!$("showZero").checked) filters.push({ key: "showZero", label: "Prices", value: "Priced lines only" });
  return filters;
}

// On by default, so it shows as a chip but does not count toward Clear or the match wording.
function feeFilter() {
  if (!$("hideFees").checked || !state.hiddenFees) return [];
  return [{ key: "hideFees", label: "Fee lines", value: `${whole.format(state.hiddenFees || 0)} hidden` }];
}

function removeFilterChip(event) {
  const chip = event.target.closest("[data-filter-key]");
  if (!chip) return;
  const key = chip.dataset.filterKey;
  if (key === "showZero") $("showZero").checked = true;
  else if (key === "hideFees") $("hideFees").checked = false;
  else if ($(key)) $(key).value = "";
  if (key === "pn") state.linkedPart = null;
  applyFilters();
}

function applyQuickSpec(event) {
  const button = event.target.closest("[data-quick-spec]");
  if (!button) return;
  const active = $("process").value.trim().toLowerCase() === button.dataset.quickSpec.toLowerCase();
  $("process").value = active ? "" : button.dataset.quickSpec;
  applyFilters();
}

function flashLiveUpdate() {
  [$("decisionPanel"), $("filterMatchCount"), $("contextBar")].forEach((element) => {
    element.classList.remove("just-updated");
    void element.offsetWidth;
    element.classList.add("just-updated");
  });
}

function renderQuality() {
  const q = state.quality;
  const extractionRate = q.partNumberMarkerRows ? q.partNumberExtractedRows / q.partNumberMarkerRows : 1;
  const cards = [
    [whole.format(q.sourceRows), "Source rows", "neutral"],
    [whole.format(q.loadedRows), "Accepted lines", "good"],
    [whole.format(q.duplicateRows), "Duplicates excluded", q.duplicateRows ? "good" : "neutral"],
    [whole.format(q.normalizedLineBreakRows), "Rows cleaned", q.normalizedLineBreakRows ? "good" : "neutral"],
    [whole.format(q.zeroPrices + q.blankPrices), "$0 or blank prices", q.zeroPrices + q.blankPrices ? "warn" : "good"],
    [`${(extractionRate * 100).toFixed(1)}%`, "P/N marker extraction", extractionRate >= 0.98 ? "good" : "warn"],
  ];
  $("qualityGrid").replaceChildren(...cards.map(([value, label, tone]) => {
    const card = document.createElement("div"); card.className = `quality-card ${tone}`;
    const strong = document.createElement("strong"); strong.textContent = value;
    const span = document.createElement("span"); span.textContent = label;
    card.append(span, strong); return card;
  }));

  const warnings = [];
  if (q.workbookSheets > 1) warnings.push(`Selected “${q.selectedSheet}” from ${q.workbookSheets} sheets because it matched the required headers.`);
  if (q.headerRow > 1) warnings.push(`Headers were found on row ${q.headerRow}; preceding rows were ignored.`);
  if (q.invalidPrices) warnings.push(`${whole.format(q.invalidPrices)} price value${q.invalidPrices === 1 ? " was" : "s were"} rejected because the complete value was not numeric.`);
  if (q.invalidDates) warnings.push(`${whole.format(q.invalidDates)} date value${q.invalidDates === 1 ? " was" : "s were"} invalid and excluded from date filtering.`);
  if (!warnings.length) warnings.push("Required columns, prices, and dates passed validation.");
  $("warningList").replaceChildren(...warnings.map((message) => { const li = document.createElement("li"); li.textContent = message; return li; }));
  const exclusions = q.duplicateRows + q.invalidPrices + q.invalidDates;
  $("importReceiptSummary").textContent = `${whole.format(q.loadedRows)} accepted · ${whole.format(q.duplicateRows)} duplicates removed · ${whole.format(q.invalidPrices + q.invalidDates)} invalid values`;
  $("qualityTitle").textContent = exclusions ? "Import verified with notes" : "Import verified";
}

function renderChart() {
  const canvas = $("priceChart");
  if (!canvas) return;
  const points = state.filtered.filter((record) => record.price > 0 && record.date).sort((a, b) => a.date.localeCompare(b.date));
  // A trend needs one part and at least three dated prices; without them the chart is left out.
  // This is settled before anything returns, so the panel never shows a chart from an earlier search.
  const trend = Boolean(state.priceView?.trend) && points.length >= 3;
  canvas.closest(".chart-panel").hidden = !trend;
  if (!trend) return clearCanvas(canvas);
  const sampled = sampleEvenly(points, Math.max(240, Math.round((canvas.clientWidth || 760) * 0.75)));
  const prices = sampled.map((record) => record.price).sort((a, b) => a - b);
  const cap = prices[Math.floor((prices.length - 1) * 0.95)] || prices.at(-1);
  const ticks = niceTicks(0, cap, 4);
  const yMax = ticks.at(-1) || cap || 1;
  const start = dayMs(sampled[0].date);
  const end = dayMs(sampled.at(-1).date);
  const span = Math.max(1, end - start);
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 760;
  const height = canvas.clientHeight || 240;
  canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d"); ctx.scale(dpr, dpr);
  const pad = { left: 58, right: 16, top: 12, bottom: 30 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const x = (ms) => pad.left + ((ms - start) / span) * plotW;
  const y = (price) => pad.top + (1 - Math.min(price, yMax) / yMax) * plotH;
  ctx.clearRect(0, 0, width, height);

  const styles = getComputedStyle(document.documentElement);
  const css = (name) => styles.getPropertyValue(name).trim();
  const surface = css("--surface");
  const hairline = css("--hairline");
  const muted = css("--muted");
  const accent = css("--accent");
  const gold = css("--gold");
  const goldWash = css("--gold-wash");
  ctx.font = `11px ${css("--mono") || "ui-monospace, monospace"}`;
  ctx.textBaseline = "middle";

  // Gridlines and y ticks: hairline, recessive, clean numbers.
  ctx.lineWidth = 1;
  ctx.strokeStyle = hairline;
  ctx.fillStyle = muted;
  ctx.textAlign = "right";
  ticks.forEach((tick) => {
    const py = Math.round(y(tick)) + .5;
    ctx.beginPath(); ctx.moveTo(pad.left, py); ctx.lineTo(width - pad.right, py); ctx.stroke();
    ctx.fillText(formatCompactMoney(tick), pad.left - 10, py);
  });

  // X ticks: one per year boundary when the span allows, else start/end.
  ctx.textAlign = "center";
  ctx.fillStyle = muted;
  const firstYear = new Date(start).getFullYear();
  const lastYear = new Date(end).getFullYear();
  const yearTicks = [];
  for (let year = firstYear + 1; year <= lastYear; year += 1) {
    const ms = new Date(year, 0, 1).getTime();
    if (ms > start && ms < end) yearTicks.push({ ms, label: String(year) });
  }
  const minGap = 64;
  const shown = yearTicks.filter((tick, index, all) => index === 0 || x(tick.ms) - x(all[index - 1].ms) >= minGap);
  if (shown.length >= 2 && x(shown[0].ms) - pad.left > minGap && width - pad.right - x(shown.at(-1).ms) > minGap) {
    shown.forEach((tick) => {
      const px = Math.round(x(tick.ms)) + .5;
      ctx.strokeStyle = hairline;
      ctx.beginPath(); ctx.moveTo(px, pad.top); ctx.lineTo(px, pad.top + plotH); ctx.stroke();
      ctx.fillText(tick.label, px, height - 12);
    });
  } else {
    ctx.textAlign = "left"; ctx.fillText(formatDate(sampled[0].date), pad.left, height - 12);
    ctx.textAlign = "right"; ctx.fillText(formatDate(sampled.at(-1).date), width - pad.right, height - 12);
  }

  // Rolling quartile band and median line, binned by period.
  const bins = binByPeriod(sampled, start, end);
  const solid = bins.filter((bin) => bin.count >= 3);
  if (solid.length >= 3) {
    ctx.fillStyle = goldWash;
    ctx.beginPath();
    solid.forEach((bin, index) => { const px = x(bin.center); const py = y(bin.p75); index ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    [...solid].reverse().forEach((bin) => ctx.lineTo(x(bin.center), y(bin.p25)));
    ctx.closePath(); ctx.fill();
  }

  // Dots: series hue, 2px surface ring so overlaps stay legible.
  const plotted = sampled.map((record) => ({ record, px: x(dayMs(record.date)), py: y(record.price), capped: record.price > yMax }));
  ctx.lineWidth = 2;
  ctx.strokeStyle = surface;
  ctx.fillStyle = accent;
  ctx.globalAlpha = plotted.length > 300 ? .55 : .8;
  plotted.forEach((point) => { ctx.beginPath(); ctx.arc(point.px, point.py, 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
  ctx.globalAlpha = 1;

  if (solid.length >= 3) {
    ctx.strokeStyle = gold; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.beginPath();
    solid.forEach((bin, index) => { const px = x(bin.center); const py = y(bin.median); index ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.stroke();
    const last = solid.at(-1);
    ctx.fillStyle = gold; ctx.strokeStyle = surface; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x(last.center), y(last.median), 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }

  const stats = calculateStats(state.filtered);
  const overCap = plotted.filter((point) => point.capped).length;
  state.chart = { plotted, pad, width, height, bins: solid, x, y };
  const periodLabel = bins.length ? bins[0].period : "quarter";
  $("chartNote").textContent = [
    solid.length >= 3 ? `Rolling median and middle 50% are computed per ${periodLabel}.` : "Not enough dated lines for a rolling trend; each dot is one priced line.",
    overCap ? `${whole.format(overCap)} line${overCap === 1 ? "" : "s"} above ${formatMoney(yMax)} sit at the top edge so the scale stays readable.` : "",
    plotted.length < points.length ? `Showing an even sample of ${whole.format(plotted.length)} of ${whole.format(points.length)} lines.` : "",
  ].filter(Boolean).join(" ");
  $("chartDescription").textContent = `${whole.format(points.length)} priced records from ${formatDate(sampled[0].date)} through ${formatDate(sampled.at(-1).date)}; median ${formatMoney(stats.median)}.`;
}

function binByPeriod(records, start, end) {
  const days = (end - start) / 86400000;
  const period = days > 365 * 3 ? "quarter" : days > 240 ? "month" : "week";
  const key = (date) => {
    const [year, month, day] = date.split("-").map(Number);
    if (period === "quarter") return `${year}-Q${Math.floor((month - 1) / 3)}`;
    if (period === "month") return `${year}-${month}`;
    const time = Date.UTC(year, month - 1, day);
    return `w${Math.floor(time / (7 * 86400000))}`;
  };
  const groups = new Map();
  records.forEach((record) => {
    const k = key(record.date);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(record);
  });
  return [...groups.values()].map((group) => {
    const prices = group.map((record) => record.price).sort((a, b) => a - b);
    const times = group.map((record) => dayMs(record.date));
    return {
      period,
      count: group.length,
      center: times.reduce((sum, value) => sum + value, 0) / times.length,
      median: percentile(prices, .5),
      p25: percentile(prices, .25),
      p75: percentile(prices, .75),
    };
  }).sort((a, b) => a.center - b.center);
}

function niceTicks(min, max, count) {
  if (!(max > min)) return [0, 1];
  const rawStep = (max - min) / count;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const residual = rawStep / magnitude;
  const step = (residual >= 5 ? 10 : residual >= 2 ? 5 : residual >= 1 ? 2 : 1) * magnitude;
  const ticks = [];
  for (let value = Math.floor(min / step) * step; value < max + step; value += step) ticks.push(Math.round(value * 100) / 100);
  return ticks;
}

function dayMs(date) { return new Date(`${date}T12:00:00`).getTime(); }

function bindChartHover() {
  const canvas = $("priceChart");
  const tooltip = $("chartTooltip");
  const hide = () => { tooltip.hidden = true; };
  canvas.addEventListener("pointerleave", hide);
  canvas.addEventListener("pointermove", (event) => {
    const chart = state.chart;
    if (!chart) return hide();
    const rect = canvas.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    let best = null;
    for (const point of chart.plotted) {
      const dx = point.px - mx; const dy = point.py - my;
      const distance = dx * dx + dy * dy;
      if (!best || distance < best.distance) best = { point, distance };
    }
    if (!best || best.distance > 18 * 18) return hide();
    const { record } = best.point;
    tooltip.replaceChildren();
    const price = document.createElement("strong"); price.textContent = formatMoney(record.price);
    const who = document.createElement("span"); who.textContent = `${record.customer || "Unknown customer"} · ${formatDate(record.date)}`;
    const woText = !record.wo ? "" : /^wo/i.test(record.wo) ? record.wo : `WO ${record.wo}`;
    const what = document.createElement("span"); what.textContent = [woText, record.partNumbers[0] || record.part || ""].filter(Boolean).join(" · ");
    tooltip.append(price, who);
    if (what.textContent) tooltip.append(what);
    tooltip.hidden = false;
    const left = Math.min(Math.max(best.point.px, chart.pad.left + 70), chart.width - 90);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${best.point.py}px`;
  });
}

// A new key: widths saved for the old narrow side pane would squeeze the record.
const LAYOUT_KEY = "qpc-pm-layout-2";
// The list's minimum width and the handle between list and record, as styles.css lays them out.
const LIST_MIN_WIDTH = 360;
const PANE_HANDLE_WIDTH = 10;
const LAYOUT_LIMITS = {
  paneWidth: { min: 420, max: 1400, step: 24, target: () => $("referenceWorkspace"), prop: "--pane-w", defaultValue: null },
  workspaceHeight: { min: 320, max: 1400, step: 24, target: () => $("referenceWorkspace"), prop: "--workspace-h", defaultValue: null },
  chartHeight: { min: 180, max: 560, step: 20, target: () => $("chartStage"), prop: "--chart-h", defaultValue: 240 },
};

function initResizers() {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || "{}");
    Object.keys(LAYOUT_LIMITS).forEach((key) => { if (Number.isFinite(saved[key])) state.layout[key] = saved[key]; });
  } catch { /* Layout memory is optional. */ }
  Object.keys(LAYOUT_LIMITS).forEach((key) => applyLayout(key, state.layout[key], false));
  document.querySelectorAll("[data-resize]").forEach((handle) => bindResizer(handle));
}

function applyLayout(key, value, persist) {
  const spec = LAYOUT_LIMITS[key];
  const target = spec.target();
  if (!target) return;
  if (value == null) {
    target.style.removeProperty(spec.prop);
    state.layout[key] = null;
  } else {
    const clamped = Math.round(Math.min(spec.max, Math.max(spec.min, value)));
    // The record never takes the list's minimum width: a size saved on a wide screen is drawn
    // narrower on a laptop, and comes back when there is room again.
    const room = key === "paneWidth" ? Math.floor(target.getBoundingClientRect().width) - LIST_MIN_WIDTH - PANE_HANDLE_WIDTH : 0;
    const drawn = room > 0 ? Math.max(Math.min(clamped, room), Math.min(spec.min, room)) : clamped;
    target.style.setProperty(spec.prop, `${drawn}px`);
    state.layout[key] = clamped;
  }
  if (key === "chartHeight" && state.records.length) requestAnimationFrame(renderChart);
  if (key === "paneWidth") applyStickyOffsets();
  if (persist) {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(state.layout)); } catch { /* Layout memory is optional. */ }
  }
}

function currentLayoutValue(key) {
  const spec = LAYOUT_LIMITS[key];
  // The record's width as drawn: on a narrow screen that is less than the size that was saved.
  if (key === "paneWidth") return $("recordPane").getBoundingClientRect().width || state.layout[key] || 640;
  if (state.layout[key] != null) return state.layout[key];
  // The height that is set is the workspace's (the list with its heading, beside the record), so
  // that is the one measured.
  if (key === "workspaceHeight") return $("referenceWorkspace").getBoundingClientRect().height || 480;
  if (key === "chartHeight") return $("priceChart").getBoundingClientRect().height || spec.defaultValue;
  return spec.defaultValue;
}

function bindResizer(handle) {
  const key = handle.dataset.resize;
  const spec = LAYOUT_LIMITS[key];
  const horizontal = handle.getAttribute("aria-orientation") === "vertical";
  let origin = null;
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    origin = { x: event.clientX, y: event.clientY, value: currentLayoutValue(key) };
    try { handle.setPointerCapture(event.pointerId); } catch { /* Synthetic or stale pointer; drag still works via bubbling. */ }
    handle.classList.add("is-dragging");
    document.body.classList.add(horizontal ? "is-resizing-x" : "is-resizing-y");
    event.preventDefault();
  });
  handle.addEventListener("pointermove", (event) => {
    if (!origin) return;
    // The record pane sits to the right of its handle, so dragging left widens it.
    const delta = horizontal ? origin.x - event.clientX : event.clientY - origin.y;
    applyLayout(key, origin.value + delta, false);
  });
  const finish = () => {
    if (!origin) return;
    origin = null;
    handle.classList.remove("is-dragging");
    document.body.classList.remove("is-resizing-x", "is-resizing-y");
    applyLayout(key, state.layout[key], true);
    if (key !== "chartHeight" && state.records.length) requestAnimationFrame(renderChart);
  };
  handle.addEventListener("pointerup", finish);
  handle.addEventListener("pointercancel", finish);
  handle.addEventListener("lostpointercapture", finish);
  handle.addEventListener("dblclick", () => applyLayout(key, spec.defaultValue, true));
  handle.addEventListener("keydown", (event) => {
    const grow = horizontal ? ["ArrowLeft"] : ["ArrowDown"];
    const shrink = horizontal ? ["ArrowRight"] : ["ArrowUp"];
    if (grow.includes(event.key)) applyLayout(key, currentLayoutValue(key) + spec.step, true);
    else if (shrink.includes(event.key)) applyLayout(key, currentLayoutValue(key) - spec.step, true);
    else if (event.key === "Home" || event.key === "Enter") applyLayout(key, spec.defaultValue, true);
    else return;
    event.preventDefault();
  });
}

function clearCanvas(canvas) {
  if (!canvas) return;
  canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
  state.chart = null;
  $("chartDescription").textContent = "No dated price records match the current filters.";
  $("chartNote").textContent = "No dated prices in this scope.";
}

// The surface-area column exists only while a surface-area log is loaded.
function activeColumns() {
  return columns.filter(([field]) => field !== "surfaceArea" || state.surfaceArea);
}

function visibleColumns() {
  return activeColumns().filter(([field]) => !state.columns.hidden.includes(field));
}

// The surface-area column comes and goes with the log, so it never counts toward the columns
// that must stay: the saved choice reads the same before the log loads and after.
function stayingColumnCount() {
  return visibleColumns().filter(([field]) => field !== "surfaceArea").length;
}

function buildTableHead() {
  const table = document.querySelector(".history-table");
  let colgroup = table.querySelector("colgroup");
  if (!colgroup) { colgroup = document.createElement("colgroup"); table.prepend(colgroup); }
  const visible = visibleColumns();
  colgroup.replaceChildren(...visible.map(([field]) => {
    const col = document.createElement("col");
    col.dataset.field = field;
    col.style.width = `${state.columns.widths[field]}px`;
    return col;
  }));
  $("tableHead").replaceChildren(...visible.map(([field, label], index) => {
    const th = document.createElement("th"); th.scope = "col"; th.dataset.field = field;
    if (index < 3) th.classList.add(`sticky-${index + 1}`);
    const button = document.createElement("button"); button.type = "button"; button.textContent = label; button.dataset.field = field;
    button.addEventListener("click", () => {
      state.sort.direction = state.sort.field === field ? -state.sort.direction : (field === "date" || field === "price" ? -1 : 1);
      state.sort.field = field; sortFiltered(); keepTypedWorkOrderFirst(); renderTable(); revealSelectedRow(); updateSortHeaders();
    });
    const grip = document.createElement("div");
    grip.className = "col-resizer";
    grip.title = `Drag to resize ${label.toLowerCase()} · double-click to reset`;
    grip.setAttribute("role", "separator");
    grip.setAttribute("aria-orientation", "vertical");
    grip.setAttribute("aria-label", `Resize ${label} column`);
    grip.tabIndex = 0;
    bindColumnResizer(grip, field);
    th.append(button, grip);
    return th;
  }));
  applyStickyOffsets();
  updateSortHeaders();
}

function applyStickyOffsets() {
  const table = document.querySelector(".history-table");
  const visible = visibleColumns();
  fitDescription(visible);
  const width = (index) => (visible[index] ? columnWidth(visible[index][0]) : 0);
  table.style.setProperty("--sticky-1-w", `${width(0)}px`);
  table.style.setProperty("--sticky-2-w", `${width(0) + width(1)}px`);
  // The first three columns stay put while the rest scroll sideways. In a narrow list they would
  // cover the others, so only as many stay put as leave the widest other column in full view.
  table.dataset.pinned = String(pinnedColumnCount(visible.map(([field]) => columnWidth(field)), $("tableWrap").clientWidth));
  // A stated width is what makes the browser hold each column to its own width.
  table.style.width = `${visible.reduce((total, [field]) => total + columnWidth(field), 0)}px`;
}

function columnWidth(field) {
  return field === "description" && state.fittedDescription ? state.fittedDescription : state.columns.widths[field];
}

// The description column takes the width the list has left over, so the price beside it is never
// cut off. It stops fitting once the person drags that column to a width of their own.
function fitDescription(visible = visibleColumns()) {
  const col = document.querySelector('.history-table col[data-field="description"]');
  state.fittedDescription = null;
  if (!col) return;
  const own = state.columns.widths.description;
  const room = $("tableWrap").clientWidth;
  if (own === COLUMN_DEFAULTS.description && room) {
    const others = visible.reduce((total, [field]) => total + (field === "description" ? 0 : state.columns.widths[field]), 0);
    state.fittedDescription = Math.max(130, Math.round(room - others));
  }
  col.style.width = `${state.fittedDescription || own}px`;
}

function setColumnWidth(field, value, persist) {
  const clamped = Math.round(Math.min(COLUMN_LIMITS.max, Math.max(COLUMN_LIMITS.min, value)));
  state.columns.widths[field] = clamped;
  const col = document.querySelector(`.history-table col[data-field="${field}"]`);
  if (col) col.style.width = `${clamped}px`;
  applyStickyOffsets();
  if (persist) saveColumns();
}

// A width the person sets by hand starts from the width on screen, which for the description is
// the fitted one. The description's default width is what means "fit the list", so a hand-set
// width that lands exactly on it is moved one pixel off and stays the person's own.
function resizeColumn(field, value, persist) {
  const asked = Math.round(Math.min(COLUMN_LIMITS.max, Math.max(COLUMN_LIMITS.min, value)));
  setColumnWidth(field, field === "description" && asked === COLUMN_DEFAULTS.description ? asked + 1 : asked, persist);
}

function bindColumnResizer(grip, field) {
  let origin = null;
  grip.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    origin = { x: event.clientX, width: columnWidth(field) };
    try { grip.setPointerCapture(event.pointerId); } catch { /* Synthetic or stale pointer. */ }
    grip.classList.add("is-dragging");
    document.body.classList.add("is-resizing-x");
    event.preventDefault();
    event.stopPropagation();
  });
  grip.addEventListener("pointermove", (event) => {
    if (!origin) return;
    resizeColumn(field, origin.width + (event.clientX - origin.x), false);
  });
  const finish = () => {
    if (!origin) return;
    origin = null;
    grip.classList.remove("is-dragging");
    document.body.classList.remove("is-resizing-x");
    saveColumns();
  };
  grip.addEventListener("pointerup", finish);
  grip.addEventListener("pointercancel", finish);
  grip.addEventListener("lostpointercapture", finish);
  grip.addEventListener("dblclick", (event) => { event.stopPropagation(); setColumnWidth(field, COLUMN_DEFAULTS[field], true); });
  grip.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight") resizeColumn(field, columnWidth(field) + 16, true);
    else if (event.key === "ArrowLeft") resizeColumn(field, columnWidth(field) - 16, true);
    else if (event.key === "Home" || event.key === "Enter") setColumnWidth(field, COLUMN_DEFAULTS[field], true);
    else return;
    event.preventDefault();
  });
}

function initColumns() {
  try {
    const saved = JSON.parse(localStorage.getItem(COLUMNS_KEY) || "{}");
    if (saved.widths) columns.forEach(([field]) => { if (Number.isFinite(saved.widths[field])) state.columns.widths[field] = saved.widths[field]; });
    if (Array.isArray(saved.hidden)) state.columns.hidden = saved.hidden.filter((field) => columns.some(([key]) => key === field));
  } catch { /* Column memory is optional. */ }
  if (stayingColumnCount() < MIN_VISIBLE_COLUMNS) state.columns.hidden = [...DEFAULT_HIDDEN];
  renderColumnMenu();
  $("columnsBtn").addEventListener("click", () => toggleColumnMenu());
  document.addEventListener("click", (event) => {
    // A tick redraws the menu's buttons, so the clicked one is gone by now: the path remembers it.
    if (!$("columnsPop").hidden && !event.composedPath().includes($("columnsMenu"))) toggleColumnMenu(false);
  });
  $("columnsMenu").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("columnsPop").hidden) { toggleColumnMenu(false); $("columnsBtn").focus(); }
  });
}

function saveColumns() {
  try { localStorage.setItem(COLUMNS_KEY, JSON.stringify(state.columns)); } catch { /* Column memory is optional. */ }
}

function toggleColumnMenu(open = $("columnsPop").hidden) {
  $("columnsPop").hidden = !open;
  $("columnsBtn").setAttribute("aria-expanded", String(open));
  if (open) $("columnsPop").querySelector("button")?.focus();
}

function renderColumnMenu() {
  const list = $("columnsList");
  const active = activeColumns();
  const visibleCount = visibleColumns().length;
  list.replaceChildren(...active.map(([field, label]) => {
    const visible = !state.columns.hidden.includes(field);
    const item = document.createElement("button");
    item.type = "button";
    item.className = `toggle-chip column-toggle${visible ? " active" : ""}`;
    item.setAttribute("role", "menuitemcheckbox");
    item.setAttribute("aria-checked", String(visible));
    item.disabled = visible && field !== "surfaceArea" && stayingColumnCount() <= MIN_VISIBLE_COLUMNS;
    const text = document.createElement("span"); text.textContent = label;
    item.append(text);
    item.addEventListener("click", () => {
      state.columns.hidden = visible
        ? [...state.columns.hidden, field]
        : state.columns.hidden.filter((key) => key !== field);
      saveColumns();
      renderColumnMenu();
      buildTableHead();
      if (state.records.length) renderTable();
    });
    return item;
  }));
  const hiddenCount = active.length - visibleCount;
  $("columnsBtn").querySelector("span").textContent = hiddenCount ? `Columns · ${visibleCount} of ${active.length}` : "Columns";
  const defaultColumns = state.columns.hidden.length === DEFAULT_HIDDEN.length && DEFAULT_HIDDEN.every((field) => state.columns.hidden.includes(field));
  $("columnsReset").disabled = defaultColumns && columns.every(([field]) => state.columns.widths[field] === COLUMN_DEFAULTS[field]);
}

function resetColumns() {
  state.columns = { widths: { ...COLUMN_DEFAULTS }, hidden: [...DEFAULT_HIDDEN] };
  saveColumns();
  renderColumnMenu();
  buildTableHead();
  if (state.records.length) renderTable();
}

function initDensity() {
  let saved = "comfortable";
  try { saved = localStorage.getItem(DENSITY_KEY) || "comfortable"; } catch { /* Preference storage is optional. */ }
  setDensity(["comfortable", "compact"].includes(saved) ? saved : "comfortable", false);
  $("densityControl").addEventListener("click", (event) => {
    const button = event.target.closest("[data-density]");
    if (button) setDensity(button.dataset.density, true);
  });
}

function setDensity(mode, persist) {
  state.density = mode;
  document.body.dataset.density = mode;
  $("densityControl").querySelectorAll("[data-density]").forEach((button) => {
    const active = button.dataset.density === mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
  if (persist) {
    try { localStorage.setItem(DENSITY_KEY, mode); } catch { /* Preference storage is optional. */ }
  }
}

function updateSortHeaders() {
  $("tableHead").querySelectorAll("button").forEach((button) => {
    const active = button.dataset.field === state.sort.field;
    button.parentElement.setAttribute("aria-sort", active ? (state.sort.direction === 1 ? "ascending" : "descending") : "none");
  });
}

function renderTable() {
  // A line opened by name from the record is always drawn: the list grows to reach it.
  const asked = state.selectedRow == null ? -1 : state.filtered.findIndex((record) => record.sourceRow === state.selectedRow);
  if (asked >= state.limit) state.limit = Math.ceil((asked + 1) / PAGE_SIZE) * PAGE_SIZE;
  const showing = state.filtered.slice(0, state.limit);
  const mostRecentSort = state.sort.field === "date" && state.sort.direction === -1;
  const workOrders = workOrderCount(state.filtered);
  $("resultCount").textContent = [
    workOrders ? `on ${whole.format(workOrders)} work order${workOrders === 1 ? "" : "s"}` : "",
    state.filtered.length > state.limit ? `showing the ${mostRecentSort ? "newest" : "first"} ${whole.format(state.limit)}` : "",
  ].filter(Boolean).join(" · ");
  renderSearchNote();
  renderCustomerBanner();
  applyStickyOffsets();
  if (!showing.length) {
    const tr = document.createElement("tr"); const td = document.createElement("td"); td.colSpan = visibleColumns().length; td.className = "empty-cell"; td.textContent = "No line items match these filters."; tr.append(td); $("tableBody").replaceChildren(tr); renderRecordPane(null); return;
  }
  // A search or filter opens its first line. With nothing asked for, no line is opened: the
  // newest line in the export is not an answer to anything.
  const selected = showing.find((record) => record.sourceRow === state.selectedRow) || (activeFilters().length ? showing[0] : null);
  state.selectedRow = selected ? selected.sourceRow : null;
  const previews = listPreviews(showing);
  const tidy = (text) => String(text || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join("\n");
  $("tableBody").replaceChildren(...showing.map((record) => {
    const tr = document.createElement("tr");
    tr.className = "reference-row";
    tr.tabIndex = 0;
    tr.dataset.sourceRow = String(record.sourceRow);
    tr.setAttribute("aria-selected", String(record.sourceRow === state.selectedRow));
    if (record.sourceRow === state.selectedRow) tr.classList.add("selected");
    visibleColumns().forEach(([field], index) => {
      const td = document.createElement("td");
      td.dataset.field = field;
      if (index < 3) td.classList.add(`sticky-${index + 1}`);
      if (field === "wo" || field === "part") td.classList.add("mono-cell");
      let value = record[field];
      if (field === "price") { td.classList.add("number"); if (!(record.price > 0)) td.classList.add("is-zero"); value = formatMoney(value); }
      if (field === "date") value = formatDate(value);
      if (field === "surfaceArea") {
        td.classList.add("number");
        value = record.surfaceAreaText || "";
        if (record.surfaceAreaDiffer) { td.classList.add("is-differ"); td.title = "The logged values for a part number on this line differ. Select the line to see each one."; }
      }
      if (field === "router") {
        td.classList.add("source-text");
        const chips = renderRouterChips(value, true);
        if (chips) { chips.title = value; td.append(chips); }
        else td.textContent = "—";
      } else if (["description", "process", "special"].includes(field)) {
        td.classList.add("source-text");
        const preview = document.createElement("span");
        preview.className = "cell-preview";
        preview.textContent = (field === "description" ? previews.get(record.sourceRow) : tidy(value)) || "—";
        td.append(preview);
      } else if (field === "customer" || field === "endUser") {
        // A long name takes two lines at most, so every row stays the same height. The record
        // carries the full name.
        const name = document.createElement("span");
        name.className = "cell-preview";
        name.textContent = value || "—";
        if (value) td.title = value;
        td.append(name);
      } else {
        td.textContent = value || "—";
      }
      tr.append(td);
    });
    const select = () => selectRecord(record, tr);
    tr.addEventListener("click", select);
    tr.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(); }
      // Up and down walk the list, and the record follows.
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const next = event.key === "ArrowDown" ? tr.nextElementSibling : tr.previousElementSibling;
        if (!next?.classList.contains("reference-row")) return;
        event.preventDefault();
        next.click();
        next.focus({ preventScroll: true });
        revealSelectedRow();
      }
    });
    return tr;
  }));
  // More lines than are drawn: one row at the end brings the next ones in. Nothing in the list
  // is out of reach.
  const left = state.filtered.length - showing.length;
  if (left > 0) {
    const tr = document.createElement("tr");
    tr.className = "more-row";
    const td = document.createElement("td");
    td.colSpan = visibleColumns().length;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-button";
    button.textContent = `Show ${whole.format(Math.min(left, PAGE_SIZE))} more`;
    button.addEventListener("click", () => {
      const from = showing.length;
      state.limit += PAGE_SIZE;
      renderTable();
      $("tableBody").children[from]?.focus({ preventScroll: true });
    });
    const note = document.createElement("span");
    note.textContent = `${whole.format(left)} more line${left === 1 ? "" : "s"} not shown`;
    td.append(note, button);
    tr.append(td);
    $("tableBody").append(tr);
  }
  renderRecordPane(selected, showing.length > 0);
}

function selectRecord(record, row) {
  state.selectedRow = record.sourceRow;
  $("tableBody").querySelectorAll(".reference-row").forEach((candidate) => {
    const selected = candidate === row;
    candidate.classList.toggle("selected", selected);
    candidate.setAttribute("aria-selected", String(selected));
  });
  renderRecordPane(record);
  // The list may just have stepped back to a few lines; the open one stays among them.
  revealSelectedRow();
}

// Keeps the open line in view when the list is re-sorted or the record jumps to another line.
// Only the list moves, never the page, and the row clears the column headings that sit over it.
function revealSelectedRow() {
  const row = $("tableBody").querySelector(".reference-row.selected");
  if (!row) return;
  const wrap = $("tableWrap");
  const frame = wrap.getBoundingClientRect();
  const top = frame.top + (wrap.querySelector("thead")?.offsetHeight || 0);
  const box = row.getBoundingClientRect();
  if (box.top < top) wrap.scrollTop -= top - box.top;
  else if (box.bottom > frame.bottom) wrap.scrollTop += box.bottom - frame.bottom;
}

// When every line in the list is one customer, the list says once what the ledger holds on them.
function renderCustomerBanner() {
  const banner = $("customerBanner");
  // One work order's record already leads with its customer's notes, so the line is kept for a
  // list that spans work orders.
  const name = state.customerNotes?.index && workOrderCount(state.filtered) > 1 ? singleCustomer(state.filtered) : "";
  const found = name ? customerNotesFor({ customer: name, endUser: "" }, state.customerNotes.index).customer : null;
  if (!found) { banner.hidden = true; banner.replaceChildren(); return; }
  const text = document.createElement("span");
  text.textContent = `Every line here is ${name}. ${whole.format(found.count)} customer note${found.count === 1 ? " is" : "s are"} on file.`;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "text-button";
  button.textContent = found.count === 1 ? "Read it" : "Read them";
  button.addEventListener("click", () => {
    // With no line open yet there is no record to read them in: the first line here is opened.
    if (!state.filtered.some((record) => record.sourceRow === state.selectedRow) && state.filtered.length) {
      state.selectedRow = state.filtered[0].sourceRow;
      renderTable();
    }
    jumpToBlock("customer");
  });
  banner.replaceChildren(text, button);
  banner.hidden = false;
}

// Beside the list the record scrolls by itself, so only it moves. Stacked under the list on a
// narrow screen it is part of the page, and the page moves.
function jumpToBlock(key) {
  const block = $("recordPaneFields").querySelector(`[data-block="${key}"]`);
  if (!block) return;
  const pane = $("recordPane");
  if (getComputedStyle(pane).overflowY === "visible") { block.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  const head = pane.querySelector(".record-head")?.offsetHeight || 0;
  pane.scrollTo({ top: block.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop - head, behavior: "smooth" });
}

// The record reads in the order the questions come up: what this order asked for, the job's posts
// and photos in Viva Engage, what the customer needs, what the part is, how it ran, where it has
// been before.
function renderRecordPane(record, waiting = false) {
  $("recordPane").classList.toggle("is-waiting", !record);
  // On a narrow window the record sits under the list, so the list steps back while one is open.
  $("referenceWorkspace").classList.toggle("has-record", Boolean(record));
  // Three lines or fewer are all on show already, so there is nothing more to offer.
  $("listHeightBtn").hidden = state.filtered.length <= 3;
  // The pane says which line it shows, so a check can tell a record left over from another line.
  if (record) $("recordPane").dataset.sourceRow = String(record.sourceRow); else delete $("recordPane").dataset.sourceRow;
  if (!record) {
    state.shownRow = null;
    $("recordPaneTitle").textContent = waiting ? "Search to open a record" : "No matching line";
    $("recordPaneMeta").replaceChildren(document.createTextNode(waiting
      ? "Type a part number, work order, customer or spec above, or pick any line in the list."
      : "Nothing in the export matches this search and these filters."));
    $("recordGlance").replaceChildren();
    const hint = document.createElement("p");
    hint.className = "record-quiet record-start";
    hint.textContent = "Check the spelling, or use Clear to start again.";
    $("recordPaneFields").replaceChildren(...(waiting ? [] : [hint]));
    $("recordPane").scrollTop = 0;
    return;
  }
  const woLabel = !record.wo ? "WO —" : /^wo/i.test(record.wo) ? record.wo : `WO ${record.wo}`;
  $("recordPaneTitle").textContent = `${record.customer || "Unknown customer"} · ${woLabel}`;
  renderRecordSub(record);

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const field = (label, ...content) => { const section = el("section", "record-field"); section.append(el("strong", "", label), ...content); return section; };
  const block = (key, title, ...content) => {
    const section = el("section", "record-block");
    section.dataset.block = key;
    section.append(el("h3", "", title), ...content.filter(Boolean));
    return section;
  };

  const customerNotes = renderRecordCustomerNotes(record);
  const chips = renderRouterChips(record.router, false);
  if (chips) chips.title = record.router;
  // The Viva Engage lookup sits high: the posts on a job carry its photos, and a picture of the
  // part answers what words on an order cannot.
  const lookup = renderRecordLookup(record);
  const first = el("div", "record-col");
  first.append(...[
    block("order", "What this order asked for", renderRecordInstructions(record)),
    lookup ? block("viva", "Posts and photos in Viva Engage", lookup) : null,
    customerNotes ? block("customer", "What the customer needs", customerNotes) : null,
  ].filter(Boolean));
  // Every line says its price here, a zero or a credit included, and says when it has none.
  const priceField = field("Unit price", el("p", "", Number.isFinite(record.price) ? formatMoney(record.price) : "No price on this line"));
  priceField.dataset.block = "price";
  const second = el("div", "record-col");
  second.append(
    block("part", "The part",
      field("Line description", el("p", "", record.description || "—")),
      record.part ? field("Part ID", el("p", "", record.part)) : null,
      priceField,
      renderRecordSurfaceArea(record)),
    block("ran", "How it ran",
      record.process ? field("Process", el("p", "", record.process)) : null,
      record.router ? field("Router forms", chips || el("p", "", record.router)) : null,
      !record.process && !record.router ? el("p", "record-quiet", "No process or router is recorded on this line.") : null),
    block("history", "Where it has been before", ...renderRecordHistory(record)),
  );
  $("recordPaneFields").replaceChildren(first, second);
  renderRecordGlance(record);
  // A different line opens at its top. The same line redrawn (its notes just arrived) stays put.
  if (state.shownRow !== record.sourceRow) {
    $("recordPane").scrollTop = 0;
    // Under the list the record is part of the page, so the page goes back to it.
    if (getComputedStyle($("recordPane")).overflowY === "visible" && $("recordPane").getBoundingClientRect().top < 0) window.scrollTo({ top: 0 });
  }
  state.shownRow = record.sourceRow;
}

// Under the title: when it came in, which part, and for whom. Only what the line has.
function renderRecordSub(record) {
  const text = (value) => document.createTextNode(value);
  const mono = (value) => { const span = document.createElement("span"); span.className = "mono"; span.textContent = value; return span; };
  const groups = [];
  if (record.date) groups.push([text(`Received ${formatDate(record.date)}`)]);
  if (record.partNumbers.length) groups.push([text(record.partNumbers.length === 1 ? "P/N " : "P/Ns "), mono(record.partNumbers.join(", "))]);
  else {
    // A line with no part number is named by its description, so the lines of one work order
    // do not all read alike.
    const name = String(record.description || "").split("\n").map((part) => part.trim()).find(Boolean) || "";
    if (name) groups.push([text(name.length > 60 ? `${name.slice(0, 59).trimEnd()}…` : name)]);
  }
  // The customer's own reference for the part, named as the traveler names it.
  if (record.refs?.length) groups.push([text("WO REF "), mono(record.refs.join(", "))]);
  if (record.endUser && !/^(n\/?a|none|-+)$/i.test(record.endUser.trim())) groups.push([text(`End user ${record.endUser}`)]);
  $("recordPaneMeta").replaceChildren(...groups.flatMap((group, index) => (index ? [text(" · "), ...group] : group)));
}

// The few numbers worth seeing before reading anything. A tile appears only when the line has
// that fact, and each one jumps to the part of the record it comes from.
function renderRecordGlance(record) {
  const tiles = [];
  const tile = (value, label, blockKey, key, before) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = key ? "glance-tile is-key" : "glance-tile";
    const strong = document.createElement("strong"); strong.textContent = value;
    const span = document.createElement("span"); span.textContent = label;
    button.append(strong, span);
    button.addEventListener("click", () => { before?.(); jumpToBlock(blockKey); });
    tiles.push(button);
  };
  if (state.customerNotes?.index) {
    const { customer, endUser } = customerNotesFor(record, state.customerNotes.index);
    // One count everywhere: the tile, the banner and the section all say how many notes there are.
    if (customer?.count) tile(whole.format(customer.count), customer.count === 1 ? "Customer note" : "Customer notes", "customer", true);
    // These notes sit folded in the record; the tile that counts them opens them.
    else if (endUser) tile(whole.format(endUser.facts.length), "End user notes to check", "customer", false, () => {
      const fold = $("recordPaneFields").querySelector(".record-notes-enduser");
      if (fold) fold.open = true;
    });
  }
  const visits = record.partNumbers.length ? partHistory(state.partIndex, record.partNumbers[0]).visits.length : 0;
  // On a repeat part the price tile leads to what the part has cost before.
  if (record.price > 0) tile(formatMoney(record.price), "Unit price", visits > 1 ? "history" : "price");
  if (state.surfaceArea && record.surfaceAreaText) tile(record.surfaceAreaText, "Surface area per piece", "part");
  if (visits > 1) tile(whole.format(visits), "Work orders, this part", "history");
  const steps = routerStepCount(parseRouterSteps(record.router));
  if (steps) tile(whole.format(steps), steps === 1 ? "Router step" : "Router steps", "ran");
  $("recordGlance").replaceChildren(...tiles);
}

// What was typed on the order. A long one opens on its first lines, with the rest one click away.
function renderRecordInstructions(record) {
  const section = document.createElement("section");
  section.className = "record-field";
  const heading = document.createElement("strong"); heading.textContent = "Special instructions";
  section.append(heading);
  const content = document.createElement("p");
  if (!record.special) {
    content.className = "record-quiet";
    content.textContent = "Nothing was typed in Special Instructions on this line.";
    section.append(content);
    return section;
  }
  const fold = foldText(record.special);
  content.textContent = fold.folded ? `${fold.head} …` : fold.head;
  section.append(content);
  if (fold.folded) {
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "text-button";
    const more = "Show full instructions";
    toggle.textContent = more;
    toggle.setAttribute("aria-expanded", "false");
    toggle.addEventListener("click", () => {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      content.textContent = open ? record.special : `${fold.head} …`;
      toggle.textContent = open ? "Show less" : more;
    });
    section.append(toggle);
  }
  return section;
}

// Every work order this line's part number has come in on, newest first. Lines of one work order
// are one row. Fee lines are left out. A line with no labeled part number has no history to show.
function renderRecordHistory(record) {
  const quiet = (text) => { const p = document.createElement("p"); p.className = "record-quiet"; p.textContent = text; return p; };
  if (!record.partNumbers.length) return [quiet("This line has no labeled part number, so there is no part history to show.")];
  const nodes = [];
  const shown = record.partNumbers.slice(0, 3);
  const listed = new Map();
  for (const partNumber of shown) {
    const history = partHistory(state.partIndex, partNumber);
    const visits = history.visits;
    // A drawing number and the customer's own number often travel together. The same work orders
    // are listed once.
    const signature = visits.map((visit) => visit.wo || visit.first.sourceRow).join("|");
    if (visits.length > 1 && listed.has(signature)) {
      nodes.push(quiet(`P/N ${partNumber} has come in on the same ${whole.format(visits.length)} work orders as P/N ${listed.get(signature)}.`));
      continue;
    }
    listed.set(signature, partNumber);
    if (visits.length <= 1) {
      nodes.push(quiet(`P/N ${partNumber} has come in on this work order only.`));
      continue;
    }
    const price = history.priceMin == null
      ? ""
      : history.priceMin === history.priceMax
        ? ` Unit price ${formatMoney(history.priceMin)} every time.`
        : ` Unit price ${formatMoney(history.priceMin)} to ${formatMoney(history.priceMax)}.`;
    nodes.push(quiet(`P/N ${partNumber} has come in on ${whole.format(visits.length)} work orders${history.since ? ` since ${formatDate(history.since)}` : ""}.${price}`));
    const list = document.createElement("ul");
    list.className = "record-history";
    for (const visit of visits.slice(0, 6)) {
      const item = document.createElement("li");
      const current = Boolean(record.wo) && String(visit.wo).toUpperCase() === String(record.wo).toUpperCase();
      if (current) item.className = "is-current";
      const button = document.createElement("button");
      button.type = "button";
      const cell = (className, text) => { const span = document.createElement("span"); if (className) span.className = className; span.textContent = text; button.append(span); };
      cell("", visit.date ? formatDate(visit.date) : "No date");
      cell("h-wo", visit.wo || "—");
      const otherCustomer = visit.customers.find((name) => name !== record.customer);
      cell("h-note", [
        current ? "this work order" : "",
        visit.lines > 1 ? `${whole.format(visit.lines)} lines` : "",
        otherCustomer || "",
      ].filter(Boolean).join(" · "));
      cell("h-price", visit.priceMin == null ? "—" : visit.priceMin === visit.priceMax ? formatMoney(visit.priceMin) : `${formatMoney(visit.priceMin)}–${formatMoney(visit.priceMax)}`);
      if (!current) button.addEventListener("click", () => openRecord(visit.first, partNumber));
      else button.disabled = true;
      item.append(button);
      list.append(item);
    }
    nodes.push(list);
    const actions = document.createElement("div");
    actions.className = "record-actions";
    const action = (label, run) => { const button = document.createElement("button"); button.type = "button"; button.className = "text-button"; button.textContent = label; button.addEventListener("click", run); actions.append(button); };
    action(visits.length > 6 ? `Show all ${whole.format(visits.length)} work orders in the list` : "Show these lines in the list", () => scopeToPart(partNumber, record.sourceRow));
    if (history.priceMin != null) action("Price history for this part", () => openPriceHistory(partNumber, record.sourceRow));
    nodes.push(actions);
  }
  if (record.partNumbers.length > shown.length) nodes.push(quiet(`${whole.format(record.partNumbers.length - shown.length)} more part numbers are named on this line.`));
  return nodes;
}

// The list becomes one part's lines, with a chosen line open. Used by the record's own links,
// so the search and other filters are cleared to keep the result what the link said it would be.
function scopeToPart(partNumber, selectRow) {
  ["q", "process", "dateFrom", "dateTo"].forEach((id) => { $(id).value = ""; });
  $("customer").value = "";
  $("showZero").checked = true;
  $("pn").value = partNumber;
  state.linkedPart = partNumber;
  state.selectedRow = selectRow;
  applyFilters({ keepSelection: true });
  // Under the list, the record is where the link was clicked and the list is above the screen:
  // the page goes back up to show what the link did.
  if (getComputedStyle($("recordPane")).overflowY === "visible") window.scrollTo({ top: 0, behavior: "smooth" });
}

// Opens a line from the record's history. If the list already holds it, the list is left alone.
function openRecord(target, partNumber) {
  if (state.filtered.slice(0, state.limit).includes(target)) {
    state.selectedRow = target.sourceRow;
    renderTable();
    revealSelectedRow();
  } else {
    scopeToPart(partNumber, target.sourceRow);
  }
  showRecordStart();
}

// Beside the list the record scrolls on its own and opens at its top. Stacked under the list it
// does not scroll: the page does, so a record opened from another one is brought to its title.
function showRecordStart() {
  const pane = $("recordPane");
  if (getComputedStyle(pane).overflowY !== "visible") return;
  const bar = document.querySelector("header");
  const covered = bar && ["sticky", "fixed"].includes(getComputedStyle(bar).position) ? bar.offsetHeight : 0;
  window.scrollTo({ top: Math.max(0, pane.getBoundingClientRect().top + window.scrollY - covered - 8), behavior: "instant" });
}

function openPriceHistory(partNumber, selectRow) {
  // The link means this part's whole history. Any other search, date range or price-gap setting
  // is replaced, not kept.
  const scoped = state.linkedPart === partNumber && $("pn").value === partNumber && $("showZero").checked
    && !["q", "customer", "process", "dateFrom", "dateTo"].some((id) => $(id).value.trim());
  if (!scoped) scopeToPart(partNumber, selectRow);
  $("pricingAnalysis").open = true;
  $("pricingAnalysis").scrollIntoView({ behavior: "smooth", block: "start" });
}

// One logged value in words: where it came from, so the lab can judge it before reuse.
function surfaceAreaSource(entry, record) {
  const sameWo = String(entry.wo).toUpperCase() === String(record.wo || "").toUpperCase();
  return [
    sameWo ? "This work order" : `WO ${entry.wo}`,
    entry.line != null ? `line ${entry.line}` : "",
    formatDate(entry.date),
    entry.postedBy ? `posted by ${entry.postedBy}` : "",
    entry.review,
  ].filter(Boolean).join(" · ");
}

// The surface area on file for this line's part number, newest first, then anything else the lab
// logged on the same work order. Absent when no surface-area log is loaded.
function renderRecordSurfaceArea(record) {
  if (!state.surfaceArea) return null;
  const { parts, workOrder } = surfaceAreaFor(record, state.surfaceArea.index);
  const section = document.createElement("section");
  section.className = "record-field record-sa";
  const heading = document.createElement("strong"); heading.textContent = "Surface area";
  section.append(heading);
  const line = (className, text) => { const p = document.createElement("p"); p.className = className; p.textContent = text; section.append(p); return p; };
  const asOf = state.surfaceArea.asOf;
  // Most lines have nothing logged. That takes one quiet line, not a section.
  if (!parts.length && !workOrder.length) {
    line("record-sa-none", `${record.partNumbers.length ? "None in the lab's logs for this part number" : "None in the lab's logs. This line has no labeled part number to match"}${asOf ? ` (logs through ${formatDate(asOf)})` : ""}.`);
    return section;
  }
  const age = exportAgeDays(asOf);
  const stale = age != null && age > STALE_SURFACE_AREA_DAYS;
  if (stale) line("record-sa-stale", `The lab's logs here stop at ${formatDate(asOf)}. A surface area posted since then is not shown.`);
  // The same value from the same place, logged more than once, is listed once with its count.
  const rows = (texts) => {
    const groups = new Map();
    for (const text of texts) {
      const found = text.match(/ · line (\S+)/);
      const key = found ? text.replace(found[0], " · line #") : text;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(found ? found[1] : "");
    }
    for (const [key, lines] of groups) {
      const named = [...new Set(lines.filter(Boolean))];
      line("record-sa-row", named.length > 1 ? key.replace(" · line #", ` · lines ${named.join(", ")}`) : named.length ? key.replace(" · line #", ` · line ${named[0]}`) : key);
    }
  };

  // One agreed value leads as the number to reuse. Values that differ are all listed, none picked.
  for (const part of parts) {
    if (parts.length > 1 || record.partNumbers.length > 1) line("record-sa-sub", `P/N ${part.partNumber}`);
    if (part.differ) {
      line("record-sa-differ", `${part.values.length} different values are on file for this part number, so none is picked. Each is listed with where it came from.`);
      rows(part.entries.map((entry) => `${formatSurfaceArea(entry.sa)} · ${surfaceAreaSource(entry, record)}`));
      continue;
    }
    line("record-sa-value", `${formatSurfaceArea(part.lead.sa)} per piece`);
    line("record-sa-source", surfaceAreaSource(part.lead, record));
    if (part.lead.dimensions) line("record-sa-note", part.lead.dimensions);
    if (part.lead.notes) line("record-sa-note", part.lead.notes);
    // An entry that says exactly what the leading one says adds nothing, so it is left out.
    const leadText = `${formatSurfaceArea(part.lead.sa)} · ${surfaceAreaSource(part.lead, record)}`;
    const others = part.entries.slice(1).map((entry) => `${formatSurfaceArea(entry.sa)} · ${surfaceAreaSource(entry, record)}`).filter((text) => text !== leadText);
    if (others.length) {
      line("record-sa-sub", "Also on file");
      rows(others);
    }
  }
  if (!parts.length) line("record-sa-none", record.partNumbers.length ? "None on file for this part number." : "None on file. This line has no labeled part number to match.");
  if (workOrder.length) {
    line("record-sa-sub", parts.length ? "Other lines logged on this work order" : "Logged on this work order");
    for (const entry of workOrder) line("record-sa-row", `Line ${entry.line ?? "—"} · ${entry.pn} · ${formatSurfaceArea(entry.sa)}`);
  }
  // The date is said once: in the warning when the logs are old, otherwise here.
  line("record-sa-foot", `From the lab's logs${asOf && !stale ? ` through ${formatDate(asOf)}` : ""}. A reference: the lab confirms each value before it is used.`);
  return section;
}

// The ledger's notes are a copy. Past this many days old, the page says so.
const STALE_NOTES_DAYS = 7;

// What the ticket ledger holds on this line's customer, laid out by the step of the job each
// note matters at. Under it, folded, the end user's requirements when the end user is a different
// customer. Absent when the hosted copy carries no customer notes. The record's block heading
// names the section, so it has none of its own.
const NOTES_CHIPS_FROM = 6;

function renderRecordCustomerNotes(record) {
  if (!state.customerNotes) return null;
  const { customer, endUser } = customerNotesFor(record, state.customerNotes.index);
  const section = document.createElement("section");
  section.className = "record-field record-notes";
  const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
  const line = (className, text) => { const p = el("p", className, text); section.append(p); return p; };
  // Each note is its own words and nothing else: the ledger's fact number, date and ticket
  // numbers are for keeping the ledger, not for reading the note.
  const list = (facts) => {
    const ul = el("ul", "record-notes-list");
    for (const fact of facts) { const li = document.createElement("li"); li.append(el("span", "record-notes-text", fact.text)); ul.append(li); }
    return ul;
  };
  const topic = (label, facts) => { const div = el("div", "record-notes-topic"); div.append(el("strong", "", label), list(facts)); return div; };
  const notes = (count) => `${whole.format(count)} ${count === 1 ? "note" : "notes"}`;

  if (state.customerNotes.failed) {
    line("record-notes-stale", "The customer notes did not load, so none are shown. Reload the page to try again.");
    return section;
  }
  const asOf = state.customerNotes.asOf;
  const age = exportAgeDays(asOf);
  if (age != null && age > STALE_NOTES_DAYS) line("record-notes-stale", `This copy of the ledger's notes is ${age} days old. Newer notes are missing, and notes withdrawn since then may still show.`);

  // A chosen step belongs to one work order: opening another starts on all of its notes, so
  // nobody meets a list that is quietly narrowed.
  if (state.notesStep && (state.notesStep.wo !== record.wo || state.notesStep.customer !== customer?.name)) state.notesStep = null;
  if (customer) {
    const topics = notesByTopic(customer.groups.flatMap((group) => group.facts));
    const who = line("record-notes-who", customer.name);
    who.append(el("span", "record-notes-count", `${notes(customer.count)} on file`));
    // Two names for one customer need a word only while nobody has confirmed they are the same.
    if (customer.matchedFrom && !customer.confirmed) {
      line("record-notes-match is-unconfirmed", `Part Memory lists this customer as ${customer.matchedFrom}. Treating it as ${customer.name} is proposed and not yet confirmed.`);
    }
    const body = el("div", "record-notes-body");
    // One step at a time: a chip narrows the list to the notes under that step's heading, so a
    // chip's count, its heading and what it shows always agree.
    const draw = (key) => {
      const picked = topics.find((item) => item.key === key);
      if (!picked) { body.replaceChildren(...topics.map((item) => topic(item.label, item.facts))); return; }
      body.replaceChildren(topic(picked.label, picked.facts), el("p", "record-notes-scope", `Showing ${whole.format(picked.facts.length)} of ${notes(customer.count)}.`));
    };
    const kept = state.notesStep && topics.some((item) => item.key === state.notesStep.key) ? state.notesStep.key : "";
    if (customer.count >= NOTES_CHIPS_FROM && topics.length > 2) {
      const chips = el("div", "record-notes-chips");
      chips.setAttribute("role", "group");
      chips.setAttribute("aria-label", "Show the notes for one step");
      const chip = (key, label, count) => {
        const button = el("button", "record-notes-chip", label);
        button.type = "button";
        button.dataset.topic = key;
        button.setAttribute("aria-pressed", String(key === kept));
        button.append(el("small", "", whole.format(count)));
        button.addEventListener("click", () => {
          for (const other of chips.children) other.setAttribute("aria-pressed", String(other === button));
          state.notesStep = key ? { wo: record.wo, customer: customer.name, key } : null;
          draw(key);
        });
        return button;
      };
      chips.append(chip("", "All", customer.count), ...topics.map((item) => chip(item.key, item.short, item.facts.length)));
      section.append(chips);
      draw(kept);
    } else {
      draw("");
    }
    section.append(body);
  } else {
    line("record-notes-none", record.customer ? `No notes on file for ${record.customer} yet. The customer may still have requirements.` : "No notes for this line: it has no customer.");
  }
  // The end user's requirements are folded and offered as something to check: they were recorded
  // for the end user's own orders with QPC, and there can be many.
  if (endUser) {
    const details = el("details", "record-notes-group record-notes-enduser");
    details.append(
      el("summary", "", `Also on file for the end user, ${endUser.name} (${whole.format(endUser.facts.length)})`),
      el("p", "record-notes-scope", `Recorded for ${endUser.name}'s own orders with QPC. Check whether each applies to this customer's order.`),
      ...notesByTopic(endUser.facts).map((item) => topic(item.label, item.facts)),
    );
    section.append(details);
  }
  line("record-notes-foot", `${customer ? "Notes on the customer, not on this part: some cover one part or one PO only. " : ""}${asOf ? `Copied ${formatDate(asOf)}` : "Copy date unknown"}. The PO and the customer's own documents decide.`);
  return section;
}

function vivaGroup(key) {
  return VIVA_GROUPS.find((group) => group.key === key) || VIVA_GROUPS[0];
}

function vivaLastDept() {
  let saved = null;
  try { saved = localStorage.getItem(VIVA_DEPT_KEY); } catch { /* Shared preference is optional. */ }
  return vivaGroup(saved || "all").key;
}

function vivaUrl(deptKey, pn, wo, exact) {
  const terms = [pn, wo].map((term) => (term || "").trim()).filter(Boolean).map((term) => exact ? `"${term}"` : term);
  if (!terms.length) return null;
  let url = `${VIVA_SEARCH_BASE}?search=${encodeURIComponent(terms.join(" "))}&type=threads`;
  const group = vivaGroup(deptKey);
  if (group.groupId) url += `&groupScope=${encodeURIComponent(btoa(JSON.stringify({ _type: "Group", id: group.groupId })))}`;
  return url;
}

function vivaLookup(pn, wo) {
  const deptKey = state.vivaDept ?? vivaLastDept();
  const exact = state.vivaExact !== false;
  const url = vivaUrl(deptKey, pn, wo, exact);
  if (!url) return;
  try {
    localStorage.setItem(VIVA_DEPT_KEY, deptKey);
    const stored = JSON.parse(localStorage.getItem(VIVA_RECENT_KEY) || "[]");
    const recent = (Array.isArray(stored) ? stored : [])
      .filter((entry) => !(entry.pn === (pn || "") && entry.wo === (wo || "") && entry.dept === deptKey));
    recent.unshift({ pn: pn || "", wo: wo || "", dept: deptKey, exact });
    localStorage.setItem(VIVA_RECENT_KEY, JSON.stringify(recent.slice(0, 10)));
  } catch { /* Shared recents are optional. */ }
  window.open(url, "_blank", "noopener");
}

function renderRecordLookup(record) {
  const targets = record.partNumbers.map((pn) => ({ label: pn, pn, wo: "" }));
  const woTerm = record.wo ? (record.wo.match(/\d+/)?.[0] || record.wo) : "";
  if (woTerm) targets.push({ label: `WO ${woTerm}`, pn: "", wo: woTerm });
  // The customer's reference is searched as it is written, and named so it is not taken for ours.
  for (const ref of record.refs || []) targets.push({ label: `WO REF ${ref}`, pn: ref, wo: "" });
  if (!targets.length) return null;
  const section = document.createElement("section");
  section.className = "record-field record-lookup";
  const exactChip = document.createElement("button");
  exactChip.type = "button";
  exactChip.className = "toggle-chip lookup-exact";
  exactChip.title = "On: exact phrase. Off: looser match for spacing or format variants.";
  exactChip.setAttribute("role", "switch");
  const exactText = document.createElement("span");
  exactText.textContent = "Exact match";
  exactChip.append(exactText);
  const syncExact = () => {
    exactChip.classList.toggle("active", state.vivaExact);
    exactChip.setAttribute("aria-checked", String(state.vivaExact));
  };
  exactChip.addEventListener("click", () => { state.vivaExact = !state.vivaExact; syncExact(); });
  syncExact();
  const groups = document.createElement("div");
  groups.className = "lookup-groups";
  groups.setAttribute("role", "radiogroup");
  groups.setAttribute("aria-label", "Viva Engage group scope");
  const currentDept = state.vivaDept ?? vivaLastDept();
  state.vivaDept = currentDept;
  VIVA_GROUPS.forEach((group) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "group-chip";
    chip.setAttribute("role", "radio");
    chip.setAttribute("aria-checked", String(group.key === currentDept));
    chip.classList.toggle("active", group.key === currentDept);
    chip.title = group.label;
    chip.textContent = group.short;
    chip.addEventListener("click", () => {
      state.vivaDept = group.key;
      try { localStorage.setItem(VIVA_DEPT_KEY, group.key); } catch { /* Shared preference is optional. */ }
      groups.querySelectorAll(".group-chip").forEach((candidate) => {
        const selected = candidate === chip;
        candidate.classList.toggle("active", selected);
        candidate.setAttribute("aria-checked", String(selected));
      });
    });
    groups.append(chip);
  });
  const chips = document.createElement("div");
  chips.className = "lookup-chips";
  targets.forEach((target) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "lookup-chip";
    chip.title = `Searches Viva Engage for: ${target.pn || target.wo}`;
    chip.setAttribute("aria-label", `Search Viva Engage for ${target.pn || target.wo}`);
    const text = document.createElement("span");
    text.textContent = target.label;
    const badge = document.createElement("span");
    badge.className = "chip-go";
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = "↗";
    chip.append(text, badge);
    chip.addEventListener("click", () => vivaLookup(target.pn, target.wo));
    chips.append(chip);
  });
  // Each row says what it is: what to search for, and where.
  const row = (label, ...nodes) => {
    const div = document.createElement("div");
    div.className = "lookup-row";
    const name = document.createElement("span");
    name.className = "lookup-label";
    name.textContent = label;
    div.append(name, ...nodes);
    return div;
  };
  section.append(row("Search for", chips), row("In group", groups, exactChip));
  return section;
}

function initSelectionLookup() {
  const popup = document.createElement("button");
  popup.type = "button";
  popup.className = "lookup-chip selection-lookup";
  popup.title = "Search Viva Engage for the selected text";
  popup.hidden = true;
  const text = document.createElement("span");
  const badge = document.createElement("span");
  badge.className = "chip-go";
  badge.setAttribute("aria-hidden", "true");
  badge.textContent = "↗";
  popup.append(text, badge);
  document.body.append(popup);
  const hide = () => { popup.hidden = true; };
  popup.addEventListener("mousedown", (event) => event.preventDefault());
  popup.addEventListener("click", () => {
    if (popup.dataset.term) vivaLookup(popup.dataset.term, "");
    window.getSelection()?.removeAllRanges();
    hide();
  });
  document.addEventListener("selectionchange", debounce(() => {
    const selection = window.getSelection();
    const term = selection?.toString().replace(/\s+/g, " ").trim() || "";
    const inPane = selection?.rangeCount && $("recordPaneFields").contains(selection.anchorNode);
    if (!term || !inPane || term.length > 80) return hide();
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    popup.dataset.term = term;
    text.textContent = term.length > 30 ? `${term.slice(0, 30)}…` : term;
    popup.hidden = false;
    popup.style.left = `${Math.max(8, Math.min(window.innerWidth - popup.offsetWidth - 8, rect.left + rect.width / 2 - popup.offsetWidth / 2))}px`;
    popup.style.top = `${Math.max(8, rect.top - popup.offsetHeight - 8)}px`;
  }, 120));
  window.addEventListener("scroll", hide, true);
  window.addEventListener("resize", hide);
}

function renderRouterChips(value, compact) {
  const segments = parseRouterSteps(value);
  if (!segments.length) return null;
  const wrap = document.createElement("div");
  wrap.className = compact ? "router-steps compact" : "router-steps";
  segments.forEach((segment) => {
    if (segment.woId && !compact) {
      const label = document.createElement("span");
      label.className = "router-woid";
      label.textContent = `WoID ${segment.woId}`;
      wrap.append(label);
    }
    segment.steps.forEach((step, index) => {
      if (index > 0) {
        const arrow = document.createElement("span");
        arrow.className = "router-arrow";
        arrow.setAttribute("aria-hidden", "true");
        arrow.textContent = "›";
        wrap.append(arrow);
      }
      const chip = document.createElement("span");
      chip.className = "router-chip";
      if (step.seq) {
        const seq = document.createElement("small");
        seq.textContent = step.seq;
        chip.append(seq);
      }
      chip.append(document.createTextNode(step.form));
      wrap.append(chip);
    });
  });
  return wrap;
}

function clearFilters() {
  ["q", "pn", "process", "dateFrom", "dateTo"].forEach((id) => { $(id).value = ""; });
  $("customer").value = ""; $("showZero").checked = true; $("hideFees").checked = true;
  state.linkedPart = null;
  state.mentionsFor = null;
  applyFilters();
  $("q").focus({ preventScroll: true });
}

async function copyStat(event) {
  const button = event.currentTarget;
  const target = $(button.dataset.copyStat);
  try {
    await navigator.clipboard.writeText(target.textContent);
    confirmAction(button, "check");
  } catch {
    showToast("Clipboard access was unavailable.", "error");
  }
}

// Swap a button into a brief confirmed state, then restore its original icon and label.
function confirmAction(button, icon, label) {
  if (button.dataset.confirming) return;
  const previous = { icon: button.dataset.icon, text: button.textContent };
  button.dataset.confirming = "true";
  button.classList.add("is-confirmed");
  if (icon) button.dataset.icon = icon;
  if (label) button.textContent = label;
  setTimeout(() => {
    button.classList.remove("is-confirmed");
    if (previous.icon) button.dataset.icon = previous.icon;
    if (label) button.textContent = previous.text;
    delete button.dataset.confirming;
  }, 1400);
}

// What the copied summary says about price. It follows the panel: no median or range across
// lines that are not all one part or across the whole export, and a price that covers only
// part of a part's history is called the price in this list.
function priceSummaryLines(stats) {
  const view = state.priceView || { ...priceScope({}), headline: null };
  const { current, pricePart: part } = state;
  if (view.kind === "none") return ["No priced lines in this list."];
  if (view.kind === "broad") return ["No single price: nothing is searched, so the lines are every part and customer."];
  if (view.kind === "mixed") return ["No single price: the priced lines are not all for one part."];
  // The figure the panel leads with is always copied, under the name the panel gives it.
  const headline = view.headline;
  const figure = headline.low === headline.high ? formatMoney(headline.low) : `${formatMoney(headline.low)}–${formatMoney(headline.high)}`;
  const name = view.kind === "part" && current ? "Current price" : headline.low === headline.high ? "Price in this list" : "Price range in this list";
  const basis = current
    ? `last ${current.count} priced line${current.count === 1 ? "" : "s"}, since ${current.from}`
    : `${stats.priced} priced line${stats.priced === 1 ? "" : "s"}, no received date`;
  const coverage = view.kind === "partial"
    ? `This list holds ${view.here} of the ${view.all} ${view.unit} for ${part.label}.`
    : view.kind === "list" ? "These lines carry no labeled part number, so the list may not hold all of this item's history." : "";
  return [
    `${name}: ${figure} (${basis})`,
    ...(part.combined ? [`The price is for ${part.label} together, not for any one of those part numbers.`] : []),
    ...(coverage ? [coverage] : []),
    ...(view.showMedian ? [`Median: ${formatMoney(stats.median)}`, `Trimmed average: ${formatMoney(stats.trimmedAverage)}`, `Middle 50%: ${formatMoney(stats.p25)}–${formatMoney(stats.p75)}`] : []),
    ...(view.showLatest ? [`Latest: ${formatMoney(stats.latest)} (${stats.latestDate || "no date"})`] : []),
  ];
}

async function copySummary() {
  const stats = calculateStats(state.filtered);
  const text = [
    "QPC Part Memory — pricing reference",
    `Source: ${state.file?.name || "—"}`,
    `Filters: ${activeFilterLabels().join(", ") || "none"}`,
    `Fee lines: ${$("hideFees").checked ? `${state.hiddenFees} hidden` : "included"}`,
    `Matching lines: ${stats.matches}`,
    `Priced lines: ${stats.priced}`,
    ...priceSummaryLines(stats),
  ].join("\n");
  try { await navigator.clipboard.writeText(text); confirmAction($("copyBtn"), "check", "Copied"); }
  catch { showToast("Clipboard access was unavailable.", "error"); }
}

function exportCsv() {
  if (!state.filtered.length) return showToast("There are no filtered rows to export.", "error");
  const header = ["RECEIVED", "WO", "CUSTOMER", "PART ID", "LINE DESCRIPTION", "UNIT PRICE", "PROCESS", "ROUTER FORMS", "SPECIAL INSTRUCTIONS", "END USER"];
  const rows = state.filtered.map((record) => [record.date, record.wo, record.customer, record.part, record.description, record.price ?? "", record.process, record.router, record.special, record.endUser]);
  if (state.surfaceArea) { header.push("SA PER PIECE (FT2)"); rows.forEach((row, index) => { const record = state.filtered[index]; row.push(record.surfaceAreaValue ?? record.surfaceAreaText ?? ""); }); }
  const csv = [header, ...rows].map((row) => row.map((cell, index) => csvCell(cell, index === 5)).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = `qpc_part_memory_${new Date().toISOString().slice(0, 10)}.csv`; link.click();
  confirmAction($("exportBtn"), "check", "Exported");
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// The import check opens from the menu, above the list, and closes from its own button.
function toggleQuality(open = $("qualityDetails").hidden) {
  $("qualityDetails").hidden = !open;
  $("qualityToggle").setAttribute("aria-expanded", String(open));
  if (open) $("qualityDetails").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function initAppMenu() {
  $("appMenuBtn").addEventListener("click", () => toggleAppMenu());
  document.addEventListener("click", (event) => {
    if (!$("appMenuPop").hidden && !$("appMenu").contains(event.target)) toggleAppMenu(false);
  });
  $("appMenu").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("appMenuPop").hidden) { toggleAppMenu(false); $("appMenuBtn").focus(); }
  });
  // Choosing a file leaves the page for the file picker, so the menu closes behind it.
  $("reloadBtn").addEventListener("click", () => toggleAppMenu(false));
}

function toggleAppMenu(open = $("appMenuPop").hidden) {
  $("appMenuPop").hidden = !open;
  $("appMenuBtn").setAttribute("aria-expanded", String(open));
}

function toggleAdvancedFilters() {
  const hidden = $("advancedFilters").hidden;
  $("advancedFilters").hidden = !hidden;
  $("advancedFiltersToggle").setAttribute("aria-expanded", String(hidden));
  $("advancedFiltersToggle").textContent = hidden ? "Fewer filters" : "More filters";
  $("advancedFiltersToggle").dataset.icon = hidden ? "minus" : "plus";
  if (hidden) $("q").focus();
}

function activeFilterLabels() {
  return activeFilters().map((filter) => `${filter.label.toLowerCase()} ${filter.value}`);
}

function setSourceSummary(message, tone = "") {
  const summary = $("sourceSummary");
  summary.replaceChildren();
  const dot = document.createElement("span");
  dot.className = "status-dot";
  if (tone) dot.dataset.tone = tone;
  dot.setAttribute("aria-hidden", "true");
  // The first part says which export this is; the rest steps aside on a narrow window.
  const [lead, ...rest] = String(message).split(" · ");
  const text = document.createElement("span");
  text.textContent = lead;
  if (rest.length) {
    const extra = document.createElement("span");
    extra.className = "source-extra";
    extra.textContent = ` · ${rest.join(" · ")}`;
    text.append(extra);
  }
  summary.title = message;
  summary.append(dot, text);
}

function formatMoney(value) { return value == null || !Number.isFinite(value) ? "—" : money.format(value); }
function formatDate(value) { return value ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(`${value}T12:00:00`)) : "—"; }
function formatCompactMoney(value) { return value >= 1000 ? `$${(value / 1000).toFixed(value >= 10000 ? 0 : 1)}k` : `$${Math.round(value)}`; }
function sampleEvenly(values, max) { if (values.length <= max) return values; const step = values.length / max; return Array.from({ length: max }, (_, index) => values[Math.floor(index * step)]); }
function debounce(fn, delay) { let timer; return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); }; }
// A background tab gets no animation frames, so a timer is the fallback and loading still starts.
function nextPaint() { return new Promise((resolve) => { const done = () => setTimeout(resolve, 0); requestAnimationFrame(done); setTimeout(done, 250); }); }
function setLoading(active, text = "Reading spreadsheet…") { $("loading").hidden = !active; $("loadingText").textContent = text; }
function showToast(message, type = "") { const toast = $("toast"); toast.textContent = message; toast.className = `toast show ${type}`; clearTimeout(showToast.timer); showToast.timer = setTimeout(() => { toast.className = "toast"; }, 4500); }
