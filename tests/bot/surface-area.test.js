import assert from "node:assert/strict";
import test from "node:test";
import { MASTER_LOG_NAME, parseMasterLog, surfaceAreaFile } from "../../bot/lib/surface-area.js";

const HEADER = ["WO:", "LINE ITEM:", "P/N:", "QTY:", "DIMENSIONS:", "SA:", "NOTES:", "DATE:"];
const log = (source, ...rows) => [
  ["WO 1001 - LAB - ACME | Master Log"],
  [source],
  HEADER,
  ...rows,
  [null, null, "PO TOTAL QTY"],
  ["Notes swept from chat:"],
  ["- Estimator: 'PO TOTAL QTY 30'."],
];
const NAME = "1001 - LAB - ACME - MASTER LOG.xlsx";

test("a master log gives one entry per line with a surface area", () => {
  const { entries, skipped } = parseMasterLog(log(
    "Source: Microsoft Teams chat '1001 - LAB - ACME' (posted by Pat Example-Lopez, 2026-07-27). Dimensions parsed from the posted photos.",
    ["1001", 1, "AB-1234-005 REV.1", 15, "PENDING - calc image not yet read", 0.025, "SA FOR 1FT QTY 15: 0.375.", "2026-07-27"],
    ["1001", 2, "FEMALE COUPLER", 1, 'ID 0.38" / OD 1.19"', "0.05", null, "2026-07-27"],
  ), NAME);
  assert.deepEqual(skipped, []);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], {
    wo: "1001", line: 1, pn: "AB-1234-005 REV.1", qty: 15, sa: 0.025, dimensions: "", notes: "SA FOR 1FT QTY 15: 0.375.",
    date: "2026-07-27", customer: "ACME", postedBy: "Pat Example-Lopez", review: "", source: NAME,
  });
  assert.equal(entries[1].sa, 0.05);
  assert.equal(entries[1].dimensions, 'ID 0.38" / OD 1.19"');
});

test("the source line's other forms still name who posted and who checked", () => {
  const row = ["1001", 1, "AB-1", 2, "", 0.5, "", null];
  const checked = parseMasterLog(log("Source: Microsoft Teams chat '1001 - LAB - ACME' (Pat Example-Lopez; approved by Dana Check, 2026-07-21). Parsed from photos.", row), NAME).entries[0];
  assert.equal(checked.postedBy, "Pat Example-Lopez");
  assert.equal(checked.review, "approved by Dana Check, 2026-07-21");
  const images = parseMasterLog(log("Source: Microsoft Teams chat '1001 - LAB - ACME' (images posted by Pat Example-Lopez, 2026-07-16; verified table by Dana Check 2026-07-17). Data read.", row), NAME).entries[0];
  assert.equal(images.postedBy, "Pat Example-Lopez");
  assert.equal(images.review, "verified table by Dana Check 2026-07-17");
  // No date on the row: the posting date in the source line stands in.
  assert.equal(images.date, "2026-07-16");
});

test("rows without a usable surface area are listed, never guessed", () => {
  const { entries, skipped } = parseMasterLog(log(
    "Source: Microsoft Teams chat '1001 - LAB - ACME' (posted by Pat Example-Lopez, 2026-07-27).",
    ["1001", 1, "AB-1", 2, "", null, "", "2026-07-27"],
    ["1001", 2, "AB-2", 2, "", "TBD", "", "2026-07-27"],
    ["1001", 3, "AB-3", 2, "", 0, "", "2026-07-27"],
    ["1001", 4, null, 2, "", 0.4, "", "2026-07-27"],
    ["1001", 5, "AB-5", 2, "", 0.4, "", "2026-07-27"],
  ), NAME);
  assert.deepEqual(entries.map((entry) => entry.pn), ["AB-5"]);
  assert.deepEqual(skipped.map((item) => item.reason.split(":")[0]), ["no surface area", "surface area is not a positive number", "surface area is not a positive number", "no P/N"]);
});

test("a workbook without the log's header is reported", () => {
  const { entries, skipped } = parseMasterLog([["Something else"], ["A", "B"]], NAME);
  assert.equal(entries.length, 0);
  assert.equal(skipped[0].reason, "no header row with P/N and SA");
});

test("only per-work-order logs are read, and the file states its unit", () => {
  assert.equal(MASTER_LOG_NAME.test("43661-2 - LAB - ACME - MASTER LOG.xlsx"), true);
  assert.equal(MASTER_LOG_NAME.test("LAB - MASTER MASTER LOG.xlsx"), false);
  const file = surfaceAreaFile([{ wo: "1001" }], { asOf: "2026-08-04", source: "Lab master logs" });
  assert.deepEqual({ unit: file.unit, per: file.per, rows: file.rows, asOf: file.asOf }, { unit: "ft2", per: "piece", rows: 1, asOf: "2026-08-04" });
});

test("a comma in a surface area is read only as a thousands separator", () => {
  const { entries, skipped } = parseMasterLog(log(
    "Source: Microsoft Teams chat '1001 - LAB - ACME' (posted by Pat Example-Lopez, 2026-07-27).",
    ["1001", 1, "AB-1001", 2, "", "0,05", "", "2026-07-27"],
    ["1001", 2, "AB-1002", 2, "", "1,250.5", "", "2026-07-27"],
    ["1001", 3, "AB-1003", 2, "", "1,25", "", "2026-07-27"],
    ["1001", 4, "AB-1004", 2, "", 0.0000001, "", "2026-07-27"],
    ["1001", 5, "AB-1005", 2, "", 2500000, "", "2026-07-27"],
  ), NAME);
  assert.deepEqual(entries.map((entry) => [entry.pn, entry.sa]), [["AB-1002", 1250.5]]);
  assert.deepEqual(skipped.map((item) => item.pn), ["AB-1001", "AB-1003", "AB-1004", "AB-1005"]);
});

// ---- The join the page uses (surface-area.js at the repo root) ----
import {
  buildSurfaceAreaIndex, formatSurfaceArea, isoDate, isPartNumberText, partKey, sameSurfaceArea, surfaceAreaFor, surfaceAreaSummary, usableSurfaceArea,
} from "../../surface-area.js";

test("a row the page cannot print never reaches it", () => {
  assert.equal(isoDate("2026-07-20"), "2026-07-20");
  assert.equal(isoDate("not-a-date"), "");
  assert.equal(isoDate("2026-13-45"), "");
  assert.equal(isoDate("2026-02-30"), "");
  assert.equal(isoDate("2028-02-29"), "2028-02-29");
  assert.equal(isoDate(20260720), "");
  const index = buildSurfaceAreaIndex([
    { wo: "1001", line: 1, pn: "AB-1234-005", sa: 0.0625, date: "soon" },
    { wo: "1001", line: 2, pn: "AB-1234-006", sa: "0.07", date: "2026-07-20" },
    { wo: "1001", line: 3, pn: "AB-1234-007", sa: Infinity, date: "2026-07-20" },
    null, "text",
  ]);
  assert.equal(index.count, 1);
  const found = surfaceAreaFor({ wo: "2000", partNumbers: ["AB-1234-005"] }, index);
  assert.equal(found.parts[0].lead.date, "");
  assert.deepEqual(surfaceAreaFor({ wo: "2000", partNumbers: ["AB-1234-006"] }, index).parts, []);
});

test("a part key drops the label, revision, trailing note and punctuation", () => {
  assert.equal(partKey("AB-1234-005 REV. C"), "AB1234005");
  assert.equal(partKey("ab-1234-005 rev.1"), "AB1234005");
  assert.equal(partKey("55-000-1111-001 (SPACER, HEX) - HEAT NO ZZ123"), "550001111001");
  assert.equal(partKey("ITEM NO 123456"), "123456");
  assert.equal(partKey("P/N: 123456"), "123456");
  assert.equal(partKey("12345/9Z00011-1"), "123459Z000111");
  // A label is dropped only when something separates it from the number.
  assert.equal(partKey("PN123456"), "PN123456");
  assert.equal(partKey("PN-123456"), "PN123456");
  assert.notEqual(partKey("PN123456"), partKey("123456"));
});

test("only text that reads as a part number joins across work orders", () => {
  assert.equal(isPartNumberText("AB-1234-005 REV. C"), true);
  assert.equal(isPartNumberText("123456 C01 T3"), true);
  // A label or a trailing note is taken off before the words are looked at.
  assert.equal(isPartNumberText("ITEM NO 123456"), true);
  assert.equal(isPartNumberText("PART NUMBER 123456"), true);
  assert.equal(isPartNumberText("PART # 123456"), true);
  assert.equal(isPartNumberText("123456 - HEAT NO ZZ123"), true);
  assert.equal(isPartNumberText("P/N: 10 MM BOLT"), false);
  assert.equal(isPartNumberText("FEMALE COUPLER"), false);
  assert.equal(isPartNumberText('HP TUBE, 4" LONG'), false);
  assert.equal(isPartNumberText('1/2" CAP'), false);
  assert.equal(isPartNumberText("OXYGEN PRESSURE GAUGE 0-160 PSI"), false);
  assert.equal(isPartNumberText("10 MM BOLT"), false);
  assert.equal(isPartNumberText("10 MM BOLT."), false);
  assert.equal(isPartNumberText("10 MM BOLT-A"), false);
  assert.equal(isPartNumberText("TUBE-1000"), true);
  // A cell listing several numbers is not one part number, and must not join as their digits run together.
  assert.equal(isPartNumberText("1234, 5678"), false);
  assert.equal(isPartNumberText("123456; 654321"), false);
  assert.equal(isPartNumberText("123456, REV C"), true);
  // The list is looked for before notes and revisions are cut off, since the cut would hide it.
  assert.equal(isPartNumberText("123456 (SEAL), 654321 (RING)"), false);
  assert.equal(isPartNumberText("123456 REV A, 654321 REV B"), false);
  assert.equal(isPartNumberText("123456 & 654321"), false);
  assert.equal(isPartNumberText("123456 654321"), false);
  assert.equal(isPartNumberText("123456 / 654321"), false);
  assert.equal(isPartNumberText("123456 (SEAL, RING)"), true);
  // Anything outside the one shape does not join, even when it might be one part: a note inside a
  // note, a parenthesis never closed, something after the revision.
  assert.equal(isPartNumberText("123456 (SEAL (INNER), RING)"), false);
  assert.equal(isPartNumberText("123456 REV A / AB-1"), false);
  assert.equal(isPartNumberText("123456 - 654321"), false);
  assert.equal(isPartNumberText("123456 REVISED DRAWING 654321"), false);
  // What does fit: short pieces beside the number, a revision of "-", a worded last note.
  assert.equal(isPartNumberText("1234 B"), true);
  assert.equal(isPartNumberText("KC 123-4-5"), true);
  assert.equal(isPartNumberText("123456 REV.-"), true);
  assert.equal(isPartNumberText("AB-123A-0000 (ALT P/N 9V123-001) - INNER TUBE"), true);
  assert.equal(partKey("AB-123A-0000 (ALT P/N 9V123-001) - INNER TUBE"), "AB123A0000");
  assert.equal(isPartNumberText("123456 (SEAL (INNER)), 654321 (RING)"), false);
  assert.equal(isPartNumberText("123456 (SEAL, 654321"), false);
  assert.equal(isPartNumberText("123456 (SEAL"), false);
  // Text that is not one part number keeps every letter and digit, so it is never taken for a number inside it.
  assert.notEqual(partKey("123456 (SEAL), 654321 (RING)"), "123456");
  assert.equal(isPartNumberText("MODEL 500C"), false);
  // Under four characters never joins across work orders; it still shows on its own work order.
  assert.equal(isPartNumberText("AB-1"), false);
  assert.equal(isPartNumberText("123"), false);
});

test("surface area joins a line item to every value logged for its part number, newest first", () => {
  const entries = [
    { wo: "1001", line: 1, pn: "AB-1234-005 REV. C", sa: 0.0625, date: "2026-07-16" },
    { wo: "1002", line: 1, pn: "AB-1234-005", sa: 0.075, date: "2026-07-20" },
    { wo: "1002", line: 2, pn: "FEMALE COUPLER", sa: 0.05, date: "2026-07-20" },
    { wo: "1003", line: 1, pn: "ZZ-9000", sa: 0, date: "2026-07-21" },
  ];
  const index = buildSurfaceAreaIndex(entries);
  assert.equal(index.count, 3);

  const returning = surfaceAreaFor({ wo: "2000", customer: "ACME", partNumbers: ["AB-1234-005"] }, index);
  assert.equal(returning.parts.length, 1);
  assert.equal(returning.parts[0].lead.wo, "1002");
  assert.deepEqual(returning.parts[0].entries.map((entry) => entry.wo), ["1002", "1001"]);
  assert.equal(returning.parts[0].differ, true);
  assert.deepEqual(returning.workOrder, []);

  // On the logged work order itself, the other lines show too, named parts included.
  const logged = surfaceAreaFor({ wo: "1002", customer: "ACME", partNumbers: ["AB-1234-005"] }, index);
  assert.deepEqual(logged.workOrder.map((entry) => entry.pn), ["FEMALE COUPLER"]);

  // A named part never joins across work orders, even when a line item carries the same words.
  assert.deepEqual(surfaceAreaFor({ wo: "2000", partNumbers: ["FEMALE COUPLER"] }, index).parts, []);
  assert.deepEqual(surfaceAreaFor({ wo: "2000", partNumbers: [] }, index).parts, []);
});

test("a name with a size in it does not join another work order", () => {
  const index = buildSurfaceAreaIndex([{ wo: "1001", line: 1, pn: "10 MM BOLT", sa: 0.01, date: "2026-07-20" }]);
  assert.deepEqual(surfaceAreaFor({ wo: "2000", customer: "ACME", partNumbers: ["10 MM BOLT"] }, index).parts, []);
  assert.deepEqual(surfaceAreaFor({ wo: "1001", customer: "ACME", partNumbers: ["10 MM BOLT"] }, index).workOrder.map((entry) => entry.sa), [0.01]);

  // A logged cell that lists two numbers does not join a line whose number is their digits run together.
  const listed = buildSurfaceAreaIndex([{ wo: "1001", line: 1, pn: "1234, 5678", sa: 0.01, date: "2026-07-20" }]);
  assert.deepEqual(surfaceAreaFor({ wo: "2000", customer: "ACME", partNumbers: ["12345678"] }, listed).parts, []);

  const noted = buildSurfaceAreaIndex([{ wo: "1001", line: 1, pn: "123456 (SEAL), 654321 (RING)", sa: 0.01, date: "2026-07-20" }]);
  assert.deepEqual(surfaceAreaFor({ wo: "2000", customer: "ACME", partNumbers: ["123456"] }, noted).parts, []);
  assert.deepEqual(surfaceAreaFor({ wo: "1001", customer: "ACME", partNumbers: ["123456"] }, noted).workOrder.map((entry) => entry.sa), [0.01]);

  // Nor does a name on the line item join a log entry that happens to reduce to the same letters.
  const squeezed = buildSurfaceAreaIndex([{ wo: "1001", line: 1, pn: "10MMBOLT", sa: 0.01, date: "2026-07-20" }]);
  assert.deepEqual(surfaceAreaFor({ wo: "2000", customer: "ACME", partNumbers: ["10 MM BOLT"] }, squeezed).parts, []);
  assert.equal(surfaceAreaFor({ wo: "2000", customer: "ACME", partNumbers: ["10MMBOLT"] }, squeezed).parts.length, 1);
});

test("a kit line keeps each part's surface area apart", () => {
  const index = buildSurfaceAreaIndex([
    { wo: "1001", line: 1, pn: "7001-10 (Seal)", sa: 0.0225, date: "2026-07-20" },
    { wo: "1001", line: 2, pn: "7002-10 (Seal)", sa: 0.008, date: "2026-07-20" },
  ]);
  const kit = surfaceAreaFor({ wo: "1001", partNumbers: ["KIT-100-A", "7002-10", "7001-10"] }, index);
  assert.deepEqual(kit.parts.map((part) => [part.partNumber, part.lead.sa, part.differ]), [["7002-10", 0.008, false], ["7001-10", 0.0225, false]]);
  assert.deepEqual(kit.workOrder, []);
  assert.equal(kit.named, 3);
  assert.deepEqual(surfaceAreaSummary(kit), { text: "2 of 3 P/Ns", value: null, differ: false });
  const pair = surfaceAreaFor({ wo: "1001", partNumbers: ["7002-10", "7001-10"] }, index);
  assert.deepEqual(surfaceAreaSummary(pair), { text: "2 P/Ns", value: null, differ: false });
});

test("a value logged for one part of a line that names two is not the line's value", () => {
  const index = buildSurfaceAreaIndex([{ wo: "1001", line: 1, pn: "7001-10", sa: 0.0225, date: "2026-07-20" }]);
  const found = surfaceAreaFor({ wo: "2000", partNumbers: ["7001-10", "7002-10"] }, index);
  assert.equal(found.parts.length, 1);
  assert.equal(found.named, 2);
  assert.deepEqual(surfaceAreaSummary(found), { text: "1 of 2 P/Ns", value: null, differ: false });
  // The same part written two ways is still one part.
  const one = surfaceAreaFor({ wo: "2000", partNumbers: ["7001-10", "7001-10 REV B"] }, index);
  assert.deepEqual(surfaceAreaSummary(one), { text: "0.0225 ft²", value: 0.0225, differ: false });
});

test("the table summary gives a value only when one part has one agreed value", () => {
  const index = buildSurfaceAreaIndex([
    { wo: "1001", line: 1, pn: "TUBE-1000", sa: 0.15, date: "2026-07-20" },
    { wo: "1001", line: 2, pn: "TUBE-1000", sa: 0.09, date: "2026-07-20" },
    { wo: "1002", line: 1, pn: "RING-7000", sa: 0.125, date: "2026-07-20" },
  ]);
  assert.deepEqual(surfaceAreaSummary(surfaceAreaFor({ wo: "9", partNumbers: ["RING-7000"] }, index)), { text: "0.125 ft²", value: 0.125, differ: false });
  assert.deepEqual(surfaceAreaSummary(surfaceAreaFor({ wo: "9", partNumbers: ["TUBE-1000"] }, index)), { text: "2 values", value: null, differ: true });
  assert.deepEqual(surfaceAreaSummary(surfaceAreaFor({ wo: "9", partNumbers: ["NONE-0000"] }, index)), { text: "", value: null, differ: false });
});

test("equal logged values do not count as a disagreement", () => {
  const index = buildSurfaceAreaIndex([
    { wo: "1001", line: 4, pn: "000-111-2222-080", sa: 0.64, date: "2026-07-18" },
    { wo: "1001", line: 5, pn: "000-111-2222-080", sa: 0.64, date: "2026-07-18" },
  ]);
  const found = surfaceAreaFor({ wo: "3000", partNumbers: ["000-111-2222-080"] }, index);
  assert.equal(found.parts[0].entries.length, 2);
  assert.equal(found.parts[0].differ, false);
});

test("values that differ only in rounding agree; a real difference is flagged", () => {
  assert.equal(sameSurfaceArea(0.0051, 0.00511), true);
  assert.equal(sameSurfaceArea(0.64, 0.6371), true);
  assert.equal(sameSurfaceArea(0.0086, 0.00877), false);
  assert.equal(sameSurfaceArea(8, 7.22), false);
  // A workbook drops trailing zeros, so 0.100 reads back as 0.1: precision alone would pass these.
  assert.equal(sameSurfaceArea(0.1, 0.149), false);
  assert.equal(sameSurfaceArea(0.1, 0.104), false);
  assert.equal(sameSurfaceArea(0.5, 0.504), false);
  assert.equal(sameSurfaceArea(0.1, 0.1004), true);
  assert.equal(sameSurfaceArea(0.125, 0.125), true);
  // Values written to seven decimals are compared at seven.
  assert.equal(sameSurfaceArea(0.0001231, 0.0001234), false);
  assert.equal(sameSurfaceArea(0.000123, 0.0001231), true);
  const part = (...values) => surfaceAreaFor({ wo: "3000", partNumbers: ["SEAL-100"] },
    buildSurfaceAreaIndex(values.map((sa, i) => ({ wo: String(1001 + i), line: 1, pn: "SEAL-100", sa, date: `2026-07-${10 + i}` })))).parts[0];
  assert.equal(part(0.00511, 0.0051).differ, false);
  assert.equal(part(0.00511, 0.00868, 0.0051).differ, true);
  // Every pair is compared: two older values that each round to the newest still disagree with each other.
  assert.equal(part(0.636, 0.644, 0.64).differ, true);
  assert.equal(part(0.64, 0.636, 0.644).differ, true);
});

test("a short part number joins only within the same customer", () => {
  const records = [
    { wo: "1001", customer: "ACME", partNumbers: ["1234"] },
    { wo: "2001", customer: "ACME", partNumbers: ["1234"] },
    { wo: "2002", customer: "OTHER CO", partNumbers: ["1234"] },
  ];
  const index = buildSurfaceAreaIndex([{ wo: "1001", line: 1, pn: "1234", sa: 3.5, date: "2026-07-22", customer: "Acme" }], records);
  assert.equal(surfaceAreaFor(records[0], index).parts[0].lead.sa, 3.5);
  assert.equal(surfaceAreaFor(records[1], index).parts[0].lead.sa, 3.5);
  assert.deepEqual(surfaceAreaFor(records[2], index).parts, []);

  // The export no longer holds the logged work order: the customer named in the log decides, exact match only.
  const later = buildSurfaceAreaIndex([{ wo: "1001", line: 1, pn: "1234", sa: 3.5, date: "2026-07-22", customer: "Acme" }], records.slice(1));
  assert.equal(surfaceAreaFor(records[1], later).parts[0].lead.sa, 3.5);
  assert.deepEqual(surfaceAreaFor(records[2], later).parts, []);
  assert.deepEqual(surfaceAreaFor({ wo: "2003", customer: "ACME WEST", partNumbers: ["1234"] }, later).parts, []);
});

test("surface area prints in square feet exactly as logged", () => {
  assert.equal(formatSurfaceArea(0.0625), "0.0625 ft²");
  assert.equal(formatSurfaceArea(42.5), "42.5 ft²");
  assert.equal(formatSurfaceArea(0.001234), "0.001234 ft²");
  assert.equal(formatSurfaceArea(null), "—");
  assert.equal(formatSurfaceArea(10), "10 ft²");
  assert.equal(formatSurfaceArea(1250.5), "1250.5 ft²");
  // Every digit is kept: a small value never prints as 0 and two values never print alike.
  assert.equal(formatSurfaceArea(0.000004), "0.000004 ft²");
  assert.equal(formatSurfaceArea(0.00012251), "0.00012251 ft²");
  assert.equal(formatSurfaceArea(0.00012349), "0.00012349 ft²");
  assert.equal(formatSurfaceArea(0.000001), "0.000001 ft²");
  assert.equal(formatSurfaceArea(1000000), "1000000 ft²");
  // Outside a millionth to a million square feet is a slip, not a measurement.
  assert.equal(usableSurfaceArea(0.0000009), false);
  assert.equal(usableSurfaceArea(1000001), false);
  assert.equal(usableSurfaceArea("0.5"), false);
  assert.equal(formatSurfaceArea(0.0000001), "—");
  assert.equal(buildSurfaceAreaIndex([{ wo: "1", pn: "AB-1234", sa: 0.0000001 }, { wo: "1", pn: "AB-1235", sa: 5000000 }]).count, 0);
});
