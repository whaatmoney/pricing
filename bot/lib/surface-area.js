import fs from "node:fs";
import path from "node:path";
import { normalizeDate, normalizeText } from "../../core.js";
import { readWorkbook, sheetRows } from "./xlsx.js";
import { SA_MAX, SA_MIN, usableSurfaceArea } from "../../surface-area.js";

// Reads the lab's per-work-order master logs (one workbook per LAB chat, written by the lab chat
// sweep) into one surface-area table. Each log has a title row, a "Source:" row naming the chat
// and who posted, a header row, then one row per line item; SA is for one piece, in square feet.
// Nothing here guesses: a row without a usable surface area is listed in `skipped` with the reason.

export const MASTER_LOG_NAME = /^(.+?) - LAB - (.+?) - MASTER LOG\.xlsx$/i;
const HEADER_FIELDS = { "wo": "wo", "line item": "line", "p/n": "pn", "qty": "qty", "dimensions": "dimensions", "sa": "sa", "notes": "notes", "date": "date" };
const REQUIRED_FIELDS = ["pn", "sa"];

const label = (value) => normalizeText(value).toLowerCase().replace(/:$/, "").trim();

export function parseMasterLog(rows, fileName) {
  const named = MASTER_LOG_NAME.exec(fileName) || [];
  const fileWo = named[1] || "";
  const customer = named[2] || "";
  const entries = [];
  const skipped = [];

  const headerIndex = rows.findIndex((row) => {
    const labels = (row || []).map(label);
    return labels.includes("sa") && labels.includes("p/n");
  });
  if (headerIndex < 0) return { entries, skipped: [{ file: fileName, row: 0, reason: "no header row with P/N and SA" }] };

  const columns = {};
  rows[headerIndex].forEach((value, index) => { const field = HEADER_FIELDS[label(value)]; if (field && !(field in columns)) columns[field] = index; });
  const missing = REQUIRED_FIELDS.filter((field) => !(field in columns));
  if (missing.length) return { entries, skipped: [{ file: fileName, row: headerIndex + 1, reason: `header is missing ${missing.join(", ")}` }] };

  const source = rows.slice(0, headerIndex).map((row) => normalizeText(row?.[0])).find((text) => /^source:/i.test(text)) || "";
  // "(posted by NAME, DATE)" and its variants: "(NAME; approved by NAME, DATE)", "(images posted by NAME, DATE; ...)".
  const credit = /'\s*\(([^)]*)\)/.exec(source)?.[1] || "";
  const [who, ...rest] = credit.split(";");
  const postedBy = (/([A-Z][A-Za-z'.-]+(?: [A-Z][A-Za-z'.-]+)+)/.exec(who) || [])[1] || "";
  const postedDate = (/\d{4}-\d{2}-\d{2}/.exec(who) || [])[0] || "";
  // A check the log records in its own words, such as "approved by NAME, DATE".
  const review = rest.map((part) => part.trim()).find((part) => /approv|verif|review|correct/i.test(part)) || "";
  const read = (row, field) => (field in columns ? row[columns[field]] : null);

  for (let index = headerIndex + 1; index < rows.length; index += 1) {
    const row = rows[index] || [];
    const first = normalizeText(row[0]);
    if (/^notes swept from chat/i.test(first)) break;
    const pn = normalizeText(read(row, "pn")).replace(/\s+/g, " ");
    if (!row.some((value) => value != null && value !== "") || /^PO TOTAL QTY$/i.test(pn)) continue;

    const rawSa = read(row, "sa");
    // A comma is read only as a thousands separator ("1,250.5"). "0,05" could mean 0.05 or be a
    // slip, so it is left out and listed, not guessed.
    const saText = normalizeText(rawSa);
    const sa = typeof rawSa === "number" ? rawSa : Number(/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(saText) ? saText.replace(/,/g, "") : saText);
    const at = { file: fileName, row: index + 1 };
    if (!pn) { skipped.push({ ...at, reason: "no P/N" }); continue; }
    if (normalizeText(rawSa) === "") { skipped.push({ ...at, pn, reason: "no surface area" }); continue; }
    if (!Number.isFinite(sa) || sa <= 0) { skipped.push({ ...at, pn, reason: `surface area is not a positive number: ${normalizeText(rawSa).slice(0, 40)}` }); continue; }
    if (!usableSurfaceArea(sa)) { skipped.push({ ...at, pn, reason: `surface area is outside ${SA_MIN} to ${SA_MAX} square feet: ${normalizeText(rawSa).slice(0, 40)}` }); continue; }

    const dimensions = normalizeText(read(row, "dimensions"));
    const rawQty = read(row, "qty");
    const rawLine = read(row, "line");
    entries.push({
      wo: normalizeText(read(row, "wo")) || fileWo,
      line: Number.isFinite(Number(rawLine)) && rawLine !== null && rawLine !== "" ? Number(rawLine) : null,
      pn,
      qty: Number.isFinite(Number(rawQty)) && rawQty !== null && rawQty !== "" ? Number(rawQty) : null,
      sa,
      dimensions: /^pending\b/i.test(dimensions) ? "" : dimensions,
      notes: normalizeText(read(row, "notes")),
      date: normalizeDate(read(row, "date")) || postedDate,
      customer,
      postedBy,
      review,
      source: fileName,
    });
  }
  return { entries, skipped };
}

// Every per-work-order log in a folder. The combined "MASTER MASTER LOG" is left out: it repeats
// the same rows without the source line.
export function readMasterLogs(folder) {
  const entries = [];
  const skipped = [];
  const files = fs.readdirSync(folder).filter((name) => MASTER_LOG_NAME.test(name)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  for (const name of files) {
    let rows;
    try {
      const workbook = readWorkbook(fs.readFileSync(path.join(folder, name)));
      rows = sheetRows(workbook, workbook.SheetNames[0]) || [];
    } catch (error) {
      skipped.push({ file: name, row: 0, reason: `could not be read: ${error.message}` });
      continue;
    }
    const parsed = parseMasterLog(rows, name);
    entries.push(...parsed.entries);
    skipped.push(...parsed.skipped);
  }
  return { files: files.length, entries, skipped };
}

// The file the app loads: what the numbers are, where they came from, and the rows.
export function surfaceAreaFile(entries, { asOf, source }) {
  return { unit: "ft2", per: "piece", asOf, source, rows: entries.length, entries };
}
