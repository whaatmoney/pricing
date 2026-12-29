// What the record view works out from the lines already loaded: where a part has been before,
// how much of a long instruction to show first, and whether a set of lines is one customer's.
// Kept apart from core.js, and free of the page, so it can be tested without a browser.

export const partKey = (value) => String(value ?? "").trim().toUpperCase();

// The Part IDs that are the fee items themselves: lot minimum, expedite, source and cleanroom.
const FEE_ITEMS = new Set(["7330", "3", "8410"]);

// A line filed under a fee item that names no part number is a charge, whatever its description
// says: a holiday expedite, a misspelt expedite or an assembly charge is not a part's unit price.
// The description rule in core.js catches the common wordings; this catches the rest.
export function isFeeItemLine(record) {
  return FEE_ITEMS.has(String(record?.part ?? "").trim()) && !(record?.partNumbers || []).length;
}

// A line can carry the customer's own work order reference beside its part number, labeled
// "WO REF" on the traveler. It identifies the part, but it is not a second part number: it has
// no history of its own and no surface area. These are the entries of a line's part numbers
// that are such a reference. `extract` is the reader that produced the part numbers
// (extractPartNumbers in core.js), so a reference is cut where that reader cut it.
const WO_REF_AT = /\bWO\s*REF\b[^\n\r]*/gi;
export function workOrderRefs(record, extract) {
  const description = String(record?.description ?? "");
  const partNumbers = record?.partNumbers || [];
  if (typeof extract !== "function" || !partNumbers.length) return [];
  const segments = description.match(WO_REF_AT) || [];
  if (!segments.length) return [];
  const named = new Set(segments.flatMap((segment) => extract(segment)).map(partKey));
  // A value the description also gives under another label is a part number in its own right.
  const elsewhere = new Set(extract(description.replace(WO_REF_AT, "")).map(partKey));
  return partNumbers.filter((partNumber) => {
    const key = partKey(partNumber);
    return Boolean(key) && named.has(key) && !elsewhere.has(key);
  });
}

// How many different part numbers a set of lines names.
export function partCount(records) {
  const parts = new Set();
  for (const record of records || []) for (const partNumber of record.partNumbers || []) parts.add(partKey(partNumber));
  return parts.size;
}

// Every line that names a part number, by part number. Built once per export.
export function buildPartIndex(records) {
  const index = new Map();
  for (const record of records || []) {
    const seen = new Set();
    for (const partNumber of record.partNumbers || []) {
      const key = partKey(partNumber);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(record);
    }
  }
  return index;
}

// One row per work order a part number came in on, newest first. Lines of the same work order
// are counted, not repeated: nine lot lines of one job read as one visit.
export function partHistory(index, partNumber) {
  const lines = index?.get(partKey(partNumber)) || [];
  const visits = new Map();
  for (const record of lines) {
    // A line with no work order cannot be grouped with another, so it stands alone.
    const key = partKey(record.wo) || `row:${record.sourceRow}`;
    let visit = visits.get(key);
    if (!visit) {
      visit = { wo: record.wo || "", date: record.date || "", lines: 0, priceMin: null, priceMax: null, first: record, customers: new Set() };
      visits.set(key, visit);
    }
    visit.lines += 1;
    if (record.customer) visit.customers.add(record.customer);
    if ((record.date || "") > visit.date) visit.date = record.date;
    if (record.sourceRow < visit.first.sourceRow) visit.first = record;
    if (record.price > 0) {
      visit.priceMin = visit.priceMin == null ? record.price : Math.min(visit.priceMin, record.price);
      visit.priceMax = visit.priceMax == null ? record.price : Math.max(visit.priceMax, record.price);
    }
  }
  const rows = [...visits.values()].map((visit) => ({ ...visit, customers: [...visit.customers] }));
  // Undated visits go last; they cannot be placed in time.
  rows.sort((a, b) => (a.date === b.date ? 0 : !a.date ? 1 : !b.date ? -1 : a.date < b.date ? 1 : -1));
  const dated = rows.filter((row) => row.date);
  const priced = rows.filter((row) => row.priceMin != null);
  return {
    partNumber: String(partNumber ?? "").trim(),
    lines: lines.length,
    visits: rows,
    since: dated.length ? dated[dated.length - 1].date : "",
    priceMin: priced.length ? Math.min(...priced.map((row) => row.priceMin)) : null,
    priceMax: priced.length ? Math.max(...priced.map((row) => row.priceMax)) : null,
  };
}

// A long instruction opens on its first lines. Short ones are shown whole.
export function foldText(text, maxLines = 8, maxChars = 560) {
  const full = String(text ?? "").replace(/\s+$/, "");
  const lines = full.split("\n");
  if (lines.length <= maxLines && full.length <= maxChars) return { head: full, folded: false, length: full.length };
  let head = lines.slice(0, maxLines).join("\n");
  if (head.length > maxChars) {
    // Cut at a word, not through one.
    const cut = head.slice(0, maxChars);
    const space = cut.lastIndexOf(" ");
    head = space > maxChars * 0.6 ? cut.slice(0, space) : cut;
  }
  head = head.replace(/\s+$/, "");
  // Nothing worth folding if the cut would hide only a few characters.
  if (full.length - head.length < 40) return { head: full, folded: false, length: full.length };
  return { head, folded: true, length: full.length };
}

// The steps on a router, across every WoID segment the line carries.
export function routerStepCount(segments) {
  return (segments || []).reduce((total, segment) => total + (segment.steps?.length || 0), 0);
}

// The one customer every line belongs to, or "" when the lines are mixed or there are none.
export function singleCustomer(records) {
  let name = "";
  for (const record of records || []) {
    if (!record.customer) return "";
    if (!name) name = record.customer;
    else if (record.customer !== name) return "";
  }
  return name;
}

// How many different work orders a set of lines covers. Lines with no work order are not counted.
export function workOrderCount(records) {
  const seen = new Set();
  for (const record of records || []) {
    const key = partKey(record.wo);
    if (key) seen.add(key);
  }
  return seen.size;
}

// A work order number as typed or as stored: no "WO" in front, no stray spaces, one case.
export function workOrderKey(value) {
  return String(value ?? "").trim().toUpperCase().replace(/^WO\s*#?\s*/, "");
}

// A stored work order answers to the typed number when it is that number, or that number with
// a suffix: 90072 finds 90072WA and 90050 finds 90050-RW, but 9007 does not find 90072.
const sameWorkOrder = (stored, typed) => stored === typed
  || (/^\d+$/.test(typed) && stored.startsWith(typed) && !/^\d/.test(stored.slice(typed.length)));

// The lines of the work order that was typed, when the search is one work order number and the
// results hold that work order. Searching digits also finds lines that only mention them (a lot
// number, a PO number); those are `others`, and `partLines` counts the ones that carry the typed
// text as their own part number. Null when the search is not a work order in the results.
export function typedWorkOrder(records, search) {
  const typed = workOrderKey(search);
  if (!typed || /\s/.test(typed)) return null;
  const own = [];
  const others = [];
  for (const record of records || []) (sameWorkOrder(workOrderKey(record.wo), typed) ? own : others).push(record);
  if (!own.length) return null;
  const labels = [...new Set(own.map((record) => String(record.wo).trim()))];
  return { key: typed, own, others, labels, partLines: partNumberLines(others, typed) };
}

// How many of these lines carry the text as a labeled part number.
export function partNumberLines(records, text) {
  const key = partKey(text);
  if (!key) return 0;
  return (records || []).filter((record) => (record.partNumbers || []).some((partNumber) => partKey(partNumber) === key)).length;
}

const textLines = (text) => String(text ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

// What the list shows for each line: its first two lines of text, blank lines dropped. Lines of
// one work order often open with the same words and differ further down (a lot number, a dash
// number). Those show their first line and the first line that tells them apart.
export function listPreviews(records, field = "description") {
  const previews = new Map();
  const groups = new Map();
  for (const record of records || []) {
    const lines = textLines(record[field]);
    previews.set(record.sourceRow, lines.slice(0, 2).join("\n"));
    const key = workOrderKey(record.wo);
    if (!key || lines.length < 3) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ record, lines });
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const { record, lines } of group) {
      const alike = group.filter((other) => other.lines[0] === lines[0] && other.lines[1] === lines[1]);
      if (alike.length < 2) continue;
      const own = lines.slice(1).find((line) => alike.some((other) => !other.lines.includes(line)));
      // Held together with non-breaking spaces, so a narrow column cuts the end of the line and
      // not everything after its label.
      if (own) previews.set(record.sourceRow, `${lines[0]}\n${own.replace(/ /g, "\u00a0")}`);
    }
  }
  return previews;
}

// How many of the first three columns stay in place: as many as still leave the widest column
// that scrolls, a released one included, in full view beside them. An unmeasured list keeps all.
export function pinnedColumnCount(widths, room) {
  let pinned = Math.min(3, widths.length);
  if (!(room > 0)) return pinned;
  const held = (count) => widths.slice(0, count).reduce((total, width) => total + width, 0);
  while (pinned > 0 && room - held(pinned) < Math.max(0, ...widths.slice(pinned)) + 16) pinned -= 1;
  return pinned;
}
