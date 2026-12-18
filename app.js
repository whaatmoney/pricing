import { buildDataset, calculateStats, csvCell, exportAgeDays, findHeaderRow, parseRouterSteps, parseSnapshotText, percentile, priceRuns, rowsFromSnapshot, singlePartLabel } from "./core.js?v=20261111b";
import { buildSurfaceAreaIndex, formatSurfaceArea, isoDate, surfaceAreaFor, surfaceAreaSummary } from "./surface-area.js?v=20261218a";

const MAX_FILE_BYTES = 25 * 1024 * 1024;
// The signed-in site carries the latest export beside the app; the public page has no such file.
const HOSTED_INFO_URL = "./data/latest.json";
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

const COLUMN_DEFAULTS = { date: 112, wo: 96, customer: 168, part: 84, description: 300, surfaceArea: 112, price: 108, process: 220, router: 300, special: 240, endUser: 130 };
const COLUMN_LIMITS = { min: 64, max: 900 };
const MIN_VISIBLE_COLUMNS = 2;
const COLUMNS_KEY = "qpc-pm-columns";
const DENSITY_KEY = "qpc-pm-density";
const WIDE_LAYOUT = "(min-width: 1600px)";

const state = {
  records: [],
  filtered: [],
  quality: null,
  file: null,
  sheetName: "",
  sort: { field: "date", direction: -1 },
  selectedRow: null,
  vivaExact: true,
  vivaDept: null,
  chart: null,
  current: null,
  // The lab's surface-area log, when the hosted copy carries one: { index, asOf }.
  surfaceArea: null,
  layout: { paneWidth: null, workspaceHeight: null, chartHeight: null },
  columns: { widths: { ...COLUMN_DEFAULTS }, hidden: [] },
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
  initWideLayout();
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

  ["q", "pn", "process", "dateFrom", "dateTo"].forEach((id) => $(id).addEventListener("input", debounce(applyFilters, 80)));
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
  $("hideFeesChip").addEventListener("click", () => {
    $("hideFees").checked = !$("hideFees").checked;
    $("hideFees").dispatchEvent(new Event("change"));
  });
  $("filterChips").addEventListener("click", removeFilterChip);
  $("quickSpecs").addEventListener("click", applyQuickSpec);
  $("clearBtn").addEventListener("click", clearFilters);
  $("copyBtn").addEventListener("click", copySummary);
  $("exportBtn").addEventListener("click", exportCsv);
  $("qualityToggle").addEventListener("click", toggleQuality);
  $("columnsReset").addEventListener("click", resetColumns);
  $("advancedFiltersToggle").addEventListener("click", toggleAdvancedFilters);
  $("pricingJumpBtn").addEventListener("click", () => {
    $("pricingAnalysis").open = true;
    $("pricingAnalysis").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("pricingAnalysis").addEventListener("toggle", () => {
    if ($("pricingAnalysis").open) requestAnimationFrame(renderChart);
  });
  $("reviewEvidenceBtn").addEventListener("click", () => $("results").scrollIntoView({ behavior: "smooth", block: "start" }));
  document.querySelectorAll("[data-copy-stat]").forEach((button) => button.addEventListener("click", copyStat));
  window.addEventListener("resize", debounce(renderChart, 100));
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
  if (state.surfaceArea) {
    state.surfaceArea = null;
    // The column goes with the log; a sort on it goes back to newest first.
    if (state.sort.field === "surfaceArea") state.sort = { field: "date", direction: -1 };
    renderColumnMenu();
    buildTableHead();
  }
  state.records = dataset.records;
  state.quality = dataset.quality;
  state.file = { name: source.name };
  state.sheetName = source.sheetName;
  populateCustomers();
  renderQuality();
  document.body.classList.remove("no-data");
  applyFilters();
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
    // A file the person picked while this was downloading wins.
    if (state.records.length) return;
    showDataset(dataset, { name: info.fileName || info.file, sheetName: "Hosted export" });
    const age = exportAgeDays(info.exportDate);
    const stale = age != null && age > STALE_EXPORT_DAYS;
    setSourceSummary([
      `Export of ${formatDate(info.exportDate)}`,
      stale ? `${age} days old, a newer export is missing` : "loaded automatically",
      `${whole.format(state.records.length)} accepted lines`,
    ].join(" · "), stale ? "warning" : "success");
    showToast(`Loaded the ${formatDate(info.exportDate)} export: ${whole.format(state.records.length)} line items.`, stale ? "" : "success");
    loadSurfaceArea(info.surfaceArea);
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

function applyFilters() {
  if (!state.records.length) return;
  syncCustomerTrigger();
  $("showZeroChip").classList.toggle("active", $("showZero").checked);
  $("showZeroChip").setAttribute("aria-checked", String($("showZero").checked));
  $("hideFeesChip").classList.toggle("active", $("hideFees").checked);
  $("hideFeesChip").setAttribute("aria-checked", String($("hideFees").checked));
  ["dateFrom", "dateTo"].forEach((id) => $(`${id}Chip`).classList.toggle("active", Boolean($(id).value)));
  ["q", "pn", "process"].forEach((id) => $(`${id}Chip`).classList.toggle("active", Boolean($(id).value.trim())));
  const tokens = $("q").value.trim().toLowerCase().match(/"[^"]+"|\S+/g)?.map((token) => token.replace(/^"|"$/g, "")) || [];
  const customer = $("customer").value;
  const pn = $("pn").value.trim().toLowerCase();
  const process = $("process").value.trim().toLowerCase();
  const from = $("dateFrom").value;
  const to = $("dateTo").value;
  const showZero = $("showZero").checked;
  const hideFees = $("hideFees").checked;

  // Fee lines are checked last so the hidden count covers only lines the other filters would show.
  state.hiddenFees = 0;
  state.filtered = state.records.filter((record) => {
    if (!showZero && !(record.price > 0)) return false;
    if (customer && record.customer !== customer) return false;
    if (pn && !record.pnSearch.includes(pn)) return false;
    if (process && !record.process.toLowerCase().includes(process)) return false;
    if (from && (!record.date || record.date < from)) return false;
    if (to && (!record.date || record.date > to)) return false;
    if (!tokens.every((token) => record.search.includes(token))) return false;
    if (hideFees && record.isCharge) { state.hiddenFees += 1; return false; }
    return true;
  });
  sortFiltered();
  const stats = renderAnalysis();
  renderFilterFeedback(stats);
  renderTable();
  updateActionStates();
  flashLiveUpdate();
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
function currentPriceOf(records) {
  const partNumber = singlePartLabel(records);
  const runs = partNumber ? priceRuns(records) : [];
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
  const current = state.current = currentPriceOf(state.filtered);
  const range = stats.p25 == null ? "—" : `${formatMoney(stats.p25)}–${formatMoney(stats.p75)}`;
  $("sMatches").textContent = whole.format(stats.matches);
  $("sPriced").textContent = whole.format(stats.priced);
  $("sMedian").textContent = formatMoney(stats.median);
  $("sLatest").textContent = formatMoney(stats.latest);
  $("sRecency").textContent = formatDate(stats.latestDate);
  $("sRange").textContent = range;
  const scoped = hasComparableScope();
  // One part leads with its current price and how long it has held; a mixed scope leads with the median.
  $("contextLeadLabel").textContent = current ? "Current price" : "Median";
  $("contextLead").textContent = formatMoney(current ? current.price : stats.median);
  $("pRangeLabel").textContent = current ? "All-time median" : "P25–P75";
  $("pRange").textContent = current ? formatMoney(stats.median) : range;
  $("pLatest").textContent = current ? formatDate(current.from) : formatMoney(stats.latest);
  $("pLatestWrap").classList.toggle("stat-muted", !current && !scoped);
  $("pLatestLabel").textContent = current ? heldLabel(current) : scoped ? "Latest" : "Latest line";
  $("pLatestWrap").title = current
    ? "The most recent priced lines in a row at the current price."
    : scoped
      ? "Most recent priced line in the current scope."
      : "Most recent single priced line across the whole file — search, or pick a customer, P/N, or process to make this comparable.";
  $("pRecency").textContent = formatDate(stats.latestDate);
  $("pPriced").textContent = whole.format(stats.priced);
  $("pricingSummary").textContent = !stats.priced
    ? "No priced lines in this scope"
    : current
      ? `Current ${formatMoney(current.price)} · ${current.count === 1 ? "latest line only" : `last ${whole.format(current.count)} priced lines`}`
      : `Median ${formatMoney(stats.median)} · ${whole.format(stats.priced)} priced lines`;
  renderRecommendation(stats, current);
  renderChart();
  return stats;
}

function renderRecommendation(stats, current) {
  const active = activeFilterLabels();
  const scoped = hasComparableScope();
  const ageDays = stats.latestDate ? Math.floor((Date.now() - new Date(`${stats.latestDate}T12:00:00`).getTime()) / 86400000) : Infinity;
  let confidence = "Limited match";
  let confidenceLevel = "low";
  if (!scoped && stats.priced) {
    confidence = "Broad baseline";
    confidenceLevel = "baseline";
  } else if (stats.priced >= 20 && ageDays <= 730) {
    confidence = "Strong match";
    confidenceLevel = "high";
  } else if (stats.priced >= 5 && ageDays <= 1460) {
    confidence = "Useful match";
    confidenceLevel = "medium";
  }
  $("confidenceBadge").textContent = stats.priced ? confidence : "No sample";
  $("confidenceBadge").dataset.level = stats.priced ? confidenceLevel : "low";
  $("confidenceBadge").title = scoped
    ? "Confidence reflects sample size and how recently matching work was received."
    : "Unfiltered — all customers and parts.";
  $("recommendationTitle").textContent = current ? "Current price" : "Pricing reference range";
  $("recommendationRange").textContent = current
    ? formatMoney(current.price)
    : stats.p25 == null ? "—" : `${formatMoney(stats.p25)} – ${formatMoney(stats.p75)}`;
  if (!stats.priced) {
    $("recommendationCopy").textContent = "No positive-priced lines match the current filters.";
  } else if (current) {
    $("recommendationCopy").textContent = currentPriceCopy(current);
  } else if (!scoped) {
    $("recommendationCopy").textContent = `Portfolio-wide baseline from ${whole.format(stats.priced)} priced lines. Search, or pick a customer, P/N, or process above, before using the range to support a quote.`;
  } else {
    $("recommendationCopy").textContent = `Observed range from ${whole.format(stats.priced)} priced line${stats.priced === 1 ? "" : "s"}${active.length ? ` matching ${active.join(", ")}` : ""}. The range blends every line in this scope, so narrow to one part number to see its current price.`;
  }
}

function renderFilterFeedback(stats) {
  const filters = [...activeFilters(), ...feeFilter()];
  $("filterMatchCount").textContent = `${whole.format(stats.matches)} line${stats.matches === 1 ? "" : "s"} match`;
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

  const customer = $("customer").value || "All customers";
  const pn = $("pn").value.trim() ? `P/N ${$("pn").value.trim()}` : "No P/N";
  const spec = $("process").value.trim() ? `Spec ${$("process").value.trim()}` : "No spec";
  const search = $("q").value.trim();
  $("scopeSummary").textContent = [search ? `Search “${search}”` : "", customer, pn, spec].filter(Boolean).join(" · ");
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
  if ($("pn").value.trim()) filters.push({ key: "pn", label: "P/N", value: $("pn").value.trim() });
  if ($("process").value.trim()) filters.push({ key: "process", label: "Spec", value: $("process").value.trim() });
  if ($("dateFrom").value) filters.push({ key: "dateFrom", label: "From", value: $("dateFrom").value });
  if ($("dateTo").value) filters.push({ key: "dateTo", label: "To", value: $("dateTo").value });
  if (!$("showZero").checked) filters.push({ key: "showZero", label: "Prices", value: "Priced lines only" });
  return filters;
}

// On by default, so it shows as a chip but does not count toward Clear or the match wording.
function feeFilter() {
  if (!$("hideFees").checked) return [];
  return [{ key: "hideFees", label: "Fee lines", value: `${whole.format(state.hiddenFees || 0)} hidden` }];
}

function removeFilterChip(event) {
  const chip = event.target.closest("[data-filter-key]");
  if (!chip) return;
  const key = chip.dataset.filterKey;
  if (key === "showZero") $("showZero").checked = true;
  else if (key === "hideFees") $("hideFees").checked = false;
  else if ($(key)) $(key).value = "";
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
  if (!canvas || !state.filtered.length) return clearCanvas(canvas);
  const points = state.filtered.filter((record) => record.price > 0 && record.date).sort((a, b) => a.date.localeCompare(b.date));
  if (!points.length) return clearCanvas(canvas);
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

const LAYOUT_KEY = "qpc-pm-layout";
const LAYOUT_LIMITS = {
  paneWidth: { min: 300, max: 640, step: 16, target: () => $("referenceWorkspace"), prop: "--pane-w", defaultValue: 380 },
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
    target.style.setProperty(spec.prop, `${clamped}px`);
    state.layout[key] = clamped;
  }
  if (key === "chartHeight" && state.records.length) requestAnimationFrame(renderChart);
  if (persist) {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(state.layout)); } catch { /* Layout memory is optional. */ }
  }
}

function currentLayoutValue(key) {
  const spec = LAYOUT_LIMITS[key];
  if (state.layout[key] != null) return state.layout[key];
  if (key === "paneWidth") return $("recordPane").getBoundingClientRect().width || spec.defaultValue;
  if (key === "workspaceHeight") return $("tableWrap").getBoundingClientRect().height || 480;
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
      state.sort.field = field; sortFiltered(); renderTable(); updateSortHeaders();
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
  const width = (index) => (visible[index] ? state.columns.widths[visible[index][0]] : 0);
  table.style.setProperty("--sticky-1-w", `${width(0)}px`);
  table.style.setProperty("--sticky-2-w", `${width(0) + width(1)}px`);
}

function setColumnWidth(field, value, persist) {
  const clamped = Math.round(Math.min(COLUMN_LIMITS.max, Math.max(COLUMN_LIMITS.min, value)));
  state.columns.widths[field] = clamped;
  const col = document.querySelector(`.history-table col[data-field="${field}"]`);
  if (col) col.style.width = `${clamped}px`;
  applyStickyOffsets();
  if (persist) saveColumns();
}

function bindColumnResizer(grip, field) {
  let origin = null;
  grip.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    origin = { x: event.clientX, width: state.columns.widths[field] };
    try { grip.setPointerCapture(event.pointerId); } catch { /* Synthetic or stale pointer. */ }
    grip.classList.add("is-dragging");
    document.body.classList.add("is-resizing-x");
    event.preventDefault();
    event.stopPropagation();
  });
  grip.addEventListener("pointermove", (event) => {
    if (!origin) return;
    setColumnWidth(field, origin.width + (event.clientX - origin.x), false);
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
    if (event.key === "ArrowRight") setColumnWidth(field, state.columns.widths[field] + 16, true);
    else if (event.key === "ArrowLeft") setColumnWidth(field, state.columns.widths[field] - 16, true);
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
  if (stayingColumnCount() < MIN_VISIBLE_COLUMNS) state.columns.hidden = [];
  renderColumnMenu();
  $("columnsBtn").addEventListener("click", () => toggleColumnMenu());
  document.addEventListener("click", (event) => {
    if (!$("columnsPop").hidden && !$("columnsMenu").contains(event.target)) toggleColumnMenu(false);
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
  $("columnsReset").disabled = !hiddenCount && columns.every(([field]) => state.columns.widths[field] === COLUMN_DEFAULTS[field]);
}

function resetColumns() {
  state.columns = { widths: { ...COLUMN_DEFAULTS }, hidden: [] };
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

// On wide screens the pricing analysis becomes a persistent side panel, so the
// details element stays open and the collapsed summary is hidden by CSS.
function initWideLayout() {
  const query = window.matchMedia(WIDE_LAYOUT);
  const apply = () => {
    document.body.classList.toggle("layout-wide", query.matches);
    if (query.matches) $("pricingAnalysis").open = true;
    if (state.records.length) requestAnimationFrame(renderChart);
  };
  query.addEventListener("change", apply);
  apply();
}

function updateSortHeaders() {
  $("tableHead").querySelectorAll("button").forEach((button) => {
    const active = button.dataset.field === state.sort.field;
    button.parentElement.setAttribute("aria-sort", active ? (state.sort.direction === 1 ? "ascending" : "descending") : "none");
  });
}

function renderTable() {
  const showing = state.filtered.slice(0, PAGE_SIZE);
  const mostRecentSort = state.sort.field === "date" && state.sort.direction === -1;
  $("resultCount").textContent = state.filtered.length > PAGE_SIZE
    ? `Showing ${whole.format(PAGE_SIZE)} ${mostRecentSort ? "most recent " : ""}source lines of ${whole.format(state.filtered.length)} — filter to narrow`
    : `${whole.format(state.filtered.length)} complete source line${state.filtered.length === 1 ? "" : "s"}`;
  if (!showing.length) {
    const tr = document.createElement("tr"); const td = document.createElement("td"); td.colSpan = visibleColumns().length; td.className = "empty-cell"; td.textContent = "No line items match these filters."; tr.append(td); $("tableBody").replaceChildren(tr); renderRecordPane(null); return;
  }
  const selected = showing.find((record) => record.sourceRow === state.selectedRow) || showing[0];
  state.selectedRow = selected.sourceRow;
  $("tableBody").replaceChildren(...showing.map((record) => {
    const tr = document.createElement("tr");
    tr.className = "reference-row";
    tr.tabIndex = 0;
    tr.dataset.sourceRow = String(record.sourceRow);
    tr.setAttribute("aria-selected", String(record.sourceRow === state.selectedRow));
    if (record.sourceRow === state.selectedRow) tr.classList.add("selected");
    visibleColumns().forEach(([field], index) => {
      const td = document.createElement("td");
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
        preview.textContent = value || "—";
        td.append(preview);
      } else {
        td.textContent = value || "—";
      }
      tr.append(td);
    });
    const select = () => selectRecord(record, tr);
    tr.addEventListener("click", select);
    tr.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(); }
    });
    return tr;
  }));
  renderRecordPane(selected);
}

function selectRecord(record, row) {
  state.selectedRow = record.sourceRow;
  $("tableBody").querySelectorAll(".reference-row").forEach((candidate) => {
    const selected = candidate === row;
    candidate.classList.toggle("selected", selected);
    candidate.setAttribute("aria-selected", String(selected));
  });
  renderRecordPane(record);
}

function renderRecordPane(record) {
  if (!record) {
    $("recordPaneTitle").textContent = "No matching line item";
    $("recordPaneMeta").textContent = "";
    $("recordPaneFields").replaceChildren();
    return;
  }
  const woLabel = !record.wo ? "WO —" : /^wo/i.test(record.wo) ? record.wo : `WO ${record.wo}`;
  $("recordPaneTitle").textContent = `${record.customer || "Unknown customer"} · ${woLabel}`;
  $("recordPaneMeta").textContent = `Source row ${whole.format(record.sourceRow)}`;
  const fields = [
    ["Received", formatDate(record.date)],
    ["WO", record.wo],
    ["Customer", record.customer],
    ["Part ID", record.part],
    ["Line Description", record.description],
    ["Unit Price", formatMoney(record.price)],
    ["Process", record.process],
    ["Router Forms", record.router],
    ["Special Instructions", record.special],
    ["End User", record.endUser],
  ];
  const lookup = renderRecordLookup(record);
  const surfaceArea = renderRecordSurfaceArea(record);
  const sections = fields.flatMap(([label, value]) => {
    const section = document.createElement("section");
    section.className = "record-field";
    const heading = document.createElement("strong"); heading.textContent = label;
    section.append(heading);
    const chips = label === "Router Forms" ? renderRouterChips(value, false) : null;
    if (chips) {
      chips.title = value;
      section.append(chips);
    } else {
      const content = document.createElement("p"); content.textContent = value || "—";
      section.append(content);
    }
    return label === "Line Description" && surfaceArea ? [section, surfaceArea] : [section];
  });
  $("recordPaneFields").replaceChildren(...(lookup ? [lookup, ...sections] : sections));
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

  // One agreed value leads as the number to reuse. Values that differ are all listed, none picked.
  for (const part of parts) {
    if (parts.length > 1 || record.partNumbers.length > 1) line("record-sa-sub", `P/N ${part.partNumber}`);
    if (part.differ) {
      line("record-sa-differ", `${part.values.length} different values are on file for this part number, so none is picked. Each is listed with where it came from.`);
      for (const entry of part.entries) line("record-sa-row", `${formatSurfaceArea(entry.sa)} · ${surfaceAreaSource(entry, record)}`);
      continue;
    }
    line("record-sa-value", `${formatSurfaceArea(part.lead.sa)} per piece`);
    line("record-sa-source", surfaceAreaSource(part.lead, record));
    if (part.lead.dimensions) line("record-sa-note", part.lead.dimensions);
    if (part.lead.notes) line("record-sa-note", part.lead.notes);
    if (part.entries.length > 1) {
      line("record-sa-sub", "Also on file");
      for (const entry of part.entries.slice(1)) line("record-sa-row", `${formatSurfaceArea(entry.sa)} · ${surfaceAreaSource(entry, record)}`);
    }
  }
  if (!parts.length) line("record-sa-none", record.partNumbers.length ? "None on file for this part number." : "None on file. This line has no labeled part number to match.");
  if (workOrder.length) {
    line("record-sa-sub", parts.length ? "Other lines logged on this work order" : "Logged on this work order");
    for (const entry of workOrder) line("record-sa-row", `Line ${entry.line ?? "—"} · ${entry.pn} · ${formatSurfaceArea(entry.sa)}`);
  }
  line("record-sa-foot", `From the lab's logs${state.surfaceArea.asOf ? ` through ${formatDate(state.surfaceArea.asOf)}` : ""}. A reference: the lab confirms each value before it is used.`);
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
  if (!targets.length) return null;
  const section = document.createElement("section");
  section.className = "record-field record-lookup";
  const head = document.createElement("div");
  head.className = "record-lookup-head";
  const heading = document.createElement("strong");
  heading.textContent = "Look up in Viva Engage";
  const exactChip = document.createElement("button");
  exactChip.type = "button";
  exactChip.className = "toggle-chip";
  exactChip.title = "On: exact phrase. Off: looser match for spacing or format variants.";
  exactChip.setAttribute("role", "switch");
  const exactText = document.createElement("span");
  exactText.textContent = "Exact";
  exactChip.append(exactText);
  const syncExact = () => {
    exactChip.classList.toggle("active", state.vivaExact);
    exactChip.setAttribute("aria-checked", String(state.vivaExact));
  };
  exactChip.addEventListener("click", () => { state.vivaExact = !state.vivaExact; syncExact(); });
  syncExact();
  head.append(heading, exactChip);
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
  section.append(head, groups, chips);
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
  $("customer").value = ""; $("showZero").checked = true; $("hideFees").checked = true; applyFilters();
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

async function copySummary() {
  const stats = calculateStats(state.filtered);
  const text = [
    "QPC Part Memory — pricing reference",
    `Source: ${state.file?.name || "—"}`,
    `Filters: ${activeFilterLabels().join(", ") || "none"}`,
    `Fee lines: ${$("hideFees").checked ? `${state.hiddenFees} hidden` : "included"}`,
    `Matching lines: ${stats.matches}`,
    `Priced lines: ${stats.priced}`,
    ...(state.current ? [`Current price: ${formatMoney(state.current.price)} (last ${state.current.count} priced line${state.current.count === 1 ? "" : "s"}, since ${state.current.from})`] : []),
    `Median: ${formatMoney(stats.median)}`,
    `Trimmed average: ${formatMoney(stats.trimmedAverage)}`,
    `P25–P75: ${formatMoney(stats.p25)}–${formatMoney(stats.p75)}`,
    `Latest: ${formatMoney(stats.latest)} (${stats.latestDate || "no date"})`,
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

function toggleQuality() {
  const hidden = $("qualityDetails").hidden;
  $("qualityDetails").hidden = !hidden;
  $("qualityToggle").setAttribute("aria-expanded", String(hidden));
  $("qualityToggle").textContent = hidden ? "Hide details" : "View details";
  $("qualityToggle").dataset.icon = hidden ? "chevron-up" : "chevron-down";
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
  const text = document.createElement("span");
  text.textContent = message;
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
