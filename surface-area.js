// Surface area for Part Memory. The lab logs each part's surface area for one piece, in square
// feet, per work order. These join that log to line items: by part number across work orders, so
// a returning part shows the value already on file, and by work order for lines logged without a
// part number. Kept apart from core.js on purpose: the pricing bot fingerprints core.js, and a
// change there would reissue its price pages.

const text = (value) => (value == null ? "" : String(value)).trim();

// Reading a part number. The logs name some parts by what they are ("FEMALE COUPLER",
// '1/2" AN TEE', "10 MM BOLT"), and some cells list several numbers. A name or a list could mean
// a different part on another job, so text joins across work orders only when the WHOLE of it
// fits one shape; anything left over, anything unexpected, and it does not join. It still shows
// on its own work order. Both sides are held to this: the logged part and the part number read
// from the line item.
//
// The shape, after an optional label ("P/N:", "ITEM NO", "PART #"):
//   the number   one to three pieces with single spaces between them ("123456", "1234 B",
//                "KC 123-4-5"), letters, digits and . / _ # + - only
//   a revision   optional: "REV C", ", REV. 1", "REV.-"
//   one note     optional, in one pair of parentheses with none inside it
//   a last note  optional, after " - ": a heat, lot or serial note, or words with no digits
// And of the number itself: no piece is a word (three or more letters and no digit: "BOLT",
// "BOLT.", "BOLT-A"), at most one piece could stand as a part number on its own (four or more
// characters with a digit), and the whole has a digit and at least four characters.
// A label is dropped only when something separates it from the number, so "PN123456" stays a
// different number from "123456".
export const MIN_KEY = 4;
const LABEL = /^(?:(?:P\/?N|(?:PART|ITEM)\s*(?:NUMBER|NO\.?))[\s:#]+|(?:PART|ITEM)\s*#[\s:]*)/;
const PIECE = "[A-Z0-9][A-Z0-9./_#+-]*";
const SHAPE = new RegExp(
  `^(${PIECE}(?: (?!REV(?:ISION)?\\b)${PIECE}){0,2})`
  + "(?:[ ,]+REV(?:ISION)?\\b[.: ]*[A-Z0-9/-]{0,4})?"
  + "(?: ?\\([^()]*\\))?"
  + "(?: - (?:(?:HEAT|LOT|S/?N)\\b[^,;/&()]*|[A-Z][A-Z .]*))?$",
);
const reduce = (value) => value.replace(/[^A-Z0-9]/g, "");
const standsAlone = (piece) => reduce(piece).length >= MIN_KEY && /\d/.test(piece);
const isWord = (piece) => !/\d/.test(piece) && piece.replace(/[^A-Z]/g, "").length >= 3;

// The number in the text, as written, when the whole text fits the shape; otherwise "".
function readPartNumber(value) {
  const source = text(value).toUpperCase().replace(/\s+/g, " ").replace(LABEL, "");
  const number = (SHAPE.exec(source) || [])[1] || "";
  if (!number) return "";
  const pieces = number.split(" ");
  if (pieces.some(isWord) || pieces.filter(standsAlone).length > 1) return "";
  const key = reduce(number);
  return key.length >= MIN_KEY && /\d/.test(key) ? number : "";
}

export function isPartNumberText(value) {
  return readPartNumber(value) !== "";
}

// What identifies a part number: its letters and digits. Text that does not read as one part
// number keeps all of its letters and digits, so it is never mistaken for a number inside it.
export function partKey(value) {
  return reduce(readPartNumber(value) || text(value).toUpperCase());
}

// A usable surface area for one piece: a real number from a millionth of a square foot to a
// million square feet. Outside that it is a slip, not a measurement, and inside it JavaScript
// writes the number out in full, digit for digit, with no exponent.
export const SA_MIN = 0.000001;
export const SA_MAX = 1000000;
export function usableSurfaceArea(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= SA_MIN && value <= SA_MAX;
}

// A short part number ("1234") is only that customer's part. Longer ones join across customers,
// since a supplier and its end user send the same part.
const SHORT_KEY = 6;

// The lab writes the same area to three, four or five decimals. Two values agree when they are
// equal at the precision of the coarser one and within half a percent of each other: 0.0051 and
// 0.00511 agree, 0.0086 and 0.00877 do not. The half percent is there because a workbook does
// not keep trailing zeros: a logged 0.100 reads back as 0.1, and at one decimal 0.149 would
// pass as the same area.
const CLOSE = 0.005;
const decimals = (value) => (String(value).split(".")[1] || "").length;
export function sameSurfaceArea(a, b) {
  if (a === b) return true;
  const places = Math.min(decimals(a), decimals(b));
  return a.toFixed(places) === b.toFixed(places) && Math.abs(a - b) <= CLOSE * Math.max(Math.abs(a), Math.abs(b));
}

// Every pair has to agree. Checking against one value alone would pass 0.636 and 0.644 because
// each rounds to a 0.64 logged beside them.
function anyDisagree(values) {
  return values.some((a, index) => values.slice(index + 1).some((b) => !sameSurfaceArea(a, b)));
}

function newestFirst(a, b) {
  return (b.date || "").localeCompare(a.date || "") || String(b.wo).localeCompare(String(a.wo), "en", { numeric: true }) || (a.line || 0) - (b.line || 0);
}

// A date the page can print: YYYY-MM-DD that is a real calendar day, else blank. February 30 is
// not one: JavaScript would roll it into March, so the day has to survive a round trip.
export function isoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value ? value : "";
}

const customerKey = (value) => text(value).toUpperCase().replace(/[^A-Z0-9]/g, "");

// records, when given, supply each work order's customer as the export names it.
export function buildSurfaceAreaIndex(entries, records = []) {
  const byPart = new Map();
  const byWo = new Map();
  const woCustomer = new Map();
  for (const record of records) if (record.wo && record.customer) woCustomer.set(String(record.wo).toUpperCase(), record.customer);
  const push = (map, key, entry) => { if (!map.has(key)) map.set(key, []); map.get(key).push(entry); };
  let count = 0;
  for (const raw of entries || []) {
    // Only a row with a usable number is a logged value. A date that is not a date is dropped
    // rather than passed on to the page, which cannot print it.
    if (!raw || typeof raw !== "object" || !usableSurfaceArea(raw.sa)) continue;
    const entry = { ...raw, date: isoDate(raw.date) };
    count += 1;
    if (isPartNumberText(entry.pn)) push(byPart, partKey(entry.pn), entry);
    if (entry.wo) push(byWo, String(entry.wo).toUpperCase(), entry);
  }
  for (const list of byPart.values()) list.sort(newestFirst);
  for (const list of byWo.values()) list.sort((a, b) => (a.line || 0) - (b.line || 0));
  return { byPart, byWo, woCustomer, count };
}

// Is this logged entry from the same customer as the line item? The export's own customer for the
// entry's work order decides. When the export does not hold that work order, the customer named
// in the log has to match the line's customer exactly, letters and digits only.
function sameCustomer(entry, record, index) {
  const entryWo = String(entry.wo || "").toUpperCase();
  if (entryWo && entryWo === String(record.wo || "").toUpperCase()) return true;
  if (!record.customer) return false;
  const known = index.woCustomer.get(entryWo);
  if (known) return known === record.customer;
  return Boolean(entry.customer) && customerKey(entry.customer) === customerKey(record.customer);
}

// What is on file for one line item. parts: one group per part number the line names that has a
// logged value, each with its entries newest first, the newest as `lead`, and `differ` set when
// the logged values are not all the same area. A line can name several parts (a kit); each keeps
// its own values. named: how many different part numbers the line names, logged or not, so a
// value for one part of a kit is never read as the line's value. workOrder: the other lines
// logged on the same work order.
export function surfaceAreaFor(record, index) {
  if (!record || !index) return { parts: [], named: 0, workOrder: [] };
  const wo = String(record.wo || "").toUpperCase();
  const seen = new Set();
  const keys = new Set();
  const parts = [];
  const named = new Set((record.partNumbers || []).map((partNumber) => partKey(partNumber) || text(partNumber).toUpperCase()).filter(Boolean)).size;
  for (const partNumber of record.partNumbers || []) {
    if (!isPartNumberText(partNumber)) continue;
    const key = partKey(partNumber);
    if (keys.has(key)) continue;
    keys.add(key);
    const entries = (index.byPart.get(key) || []).filter((entry) => key.length >= SHORT_KEY || sameCustomer(entry, record, index));
    if (!entries.length) continue;
    entries.forEach((entry) => seen.add(entry));
    const values = [...new Set(entries.map((entry) => entry.sa))];
    parts.push({ partNumber, lead: entries[0], entries, values, differ: anyDisagree(values) });
  }
  const workOrder = (index.byWo.get(wo) || []).filter((entry) => !seen.has(entry));
  return { parts, named, workOrder };
}

// One line's surface area in a few words, for a table cell or an export: the value when the line
// names one part and that part has one agreed value, otherwise how many values or parts there
// are. `value` is set only then.
export function surfaceAreaSummary(found) {
  const parts = found?.parts || [];
  if (!parts.length) return { text: "", value: null, differ: false };
  const named = Math.max(found.named || 0, parts.length);
  if (named > 1) return { text: parts.length === named ? `${named} P/Ns` : `${parts.length} of ${named} P/Ns`, value: null, differ: parts.some((part) => part.differ) };
  const [part] = parts;
  if (part.differ) return { text: `${part.values.length} values`, value: null, differ: true };
  return { text: formatSurfaceArea(part.lead.sa), value: part.lead.sa, differ: false };
}

// Square feet exactly as logged: every digit, nothing rounded, so two different values never
// print alike and a small one never prints as 0.
export function formatSurfaceArea(value) {
  return usableSurfaceArea(value) ? `${String(value)} ft²` : "—";
}
