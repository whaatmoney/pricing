import assert from "node:assert/strict";
import test from "node:test";
import { extractPartNumbers } from "../../core.js";
import { buildPartIndex, foldText, listPreviews, partHistory, partKey, partNumberLines, pinnedColumnCount, routerStepCount, singleCustomer, typedWorkOrder, workOrderCount, workOrderKey, isFeeItemLine, partCount, workOrderRefs, priceIdentity, pricedPart, priceScope } from "../../record-view.js";

// Invented lines only: no real customer, part number or price.
let row = 0;
const line = (wo, date, partNumbers, price, customer = "ACME ORBITAL") => ({ sourceRow: ++row, wo, date, partNumbers, price, customer });

test("part history is one row per work order, newest first", () => {
  const records = [
    line("1001", "2026-01-05", ["AB-100"], 9),
    line("1002", "2026-03-10", ["AB-100"], 12),
    line("1002", "2026-03-10", ["AB-100"], 12),
    line("1002", "2026-03-11", ["AB-100"], 14),
    line("1003", "2026-02-01", ["ZZ-9"], 50),
  ];
  const history = partHistory(buildPartIndex(records), "ab-100");
  assert.equal(history.lines, 4);
  assert.deepEqual(history.visits.map((visit) => visit.wo), ["1002", "1001"]);
  assert.equal(history.visits[0].lines, 3);
  assert.equal(history.visits[0].date, "2026-03-11");
  assert.deepEqual([history.visits[0].priceMin, history.visits[0].priceMax], [12, 14]);
  assert.equal(history.since, "2026-01-05");
  assert.deepEqual([history.priceMin, history.priceMax], [9, 14]);
});

test("nine lot lines of one work order read as one visit", () => {
  const records = Array.from({ length: 9 }, () => line("2001", "2026-06-01", ["LOT-7"], 18.5));
  const history = partHistory(buildPartIndex(records), "LOT-7");
  assert.equal(history.visits.length, 1);
  assert.equal(history.visits[0].lines, 9);
  assert.equal(history.visits[0].first, records[0]);
});

test("a part number is matched whatever its case, and an unknown one has no history", () => {
  const index = buildPartIndex([line("3001", "2026-01-01", ["Mixed-Case-1"], 5)]);
  assert.equal(partHistory(index, " MIXED-CASE-1 ").visits.length, 1);
  assert.deepEqual(partHistory(index, "NOT-HERE").visits, []);
  assert.equal(partHistory(index, "NOT-HERE").since, "");
  assert.equal(partHistory(null, "ANY").lines, 0);
});

test("a line that names the same part twice is counted once", () => {
  const index = buildPartIndex([line("3101", "2026-01-01", ["DUP-1", "dup-1"], 5)]);
  assert.equal(partHistory(index, "DUP-1").lines, 1);
});

test("unpriced and undated lines are kept without inventing a price or a date", () => {
  const records = [
    line("4001", "", ["NP-1"], null),
    line("4002", "2026-05-05", ["NP-1"], 0),
    line("", "2026-04-04", ["NP-1"], 7),
    line("", "2026-04-03", ["NP-1"], 8),
  ];
  const history = partHistory(buildPartIndex(records), "NP-1");
  // Two lines with no work order cannot be called the same visit.
  assert.equal(history.visits.length, 4);
  assert.deepEqual(history.visits.map((visit) => visit.date), ["2026-05-05", "2026-04-04", "2026-04-03", ""]);
  assert.equal(history.visits[0].priceMin, null);
  assert.deepEqual([history.priceMin, history.priceMax], [7, 8]);
  assert.equal(history.since, "2026-04-03");
});

test("a visit names every customer it was for", () => {
  const records = [line("5001", "2026-01-01", ["SH-1"], 5, "ACME ORBITAL"), line("5001", "2026-01-01", ["SH-1"], 5, "BETA LAUNCH")];
  assert.deepEqual(partHistory(buildPartIndex(records), "SH-1").visits[0].customers, ["ACME ORBITAL", "BETA LAUNCH"]);
});

test("a short instruction is shown whole", () => {
  assert.deepEqual(foldText("Bag each part.\nLabel the bag."), { head: "Bag each part.\nLabel the bag.", folded: false, length: 29 });
  assert.deepEqual(foldText(""), { head: "", folded: false, length: 0 });
  assert.deepEqual(foldText(null), { head: "", folded: false, length: 0 });
});

test("a long instruction opens on its first lines and reports its full length", () => {
  const text = Array.from({ length: 30 }, (_, index) => `${index + 1}) Clean and package step ${index + 1}.`).join("\n");
  const fold = foldText(text);
  assert.equal(fold.folded, true);
  assert.equal(fold.length, text.length);
  assert.equal(fold.head.split("\n").length, 8);
  assert.ok(text.startsWith(fold.head));
});

test("one very long line is cut at a word, within the limit", () => {
  const text = "word ".repeat(400).trim();
  const fold = foldText(text);
  assert.equal(fold.folded, true);
  assert.ok(fold.head.length <= 560);
  assert.ok(fold.head.endsWith("word"));
  assert.ok(text.startsWith(fold.head));
});

test("a fold that would hide only a few characters is not made", () => {
  const text = `${Array.from({ length: 8 }, (_, index) => `Line ${index + 1}`).join("\n")}\nEnd.`;
  assert.equal(foldText(text).folded, false);
  assert.equal(foldText(text).head, text);
});

test("router steps are counted across every segment", () => {
  assert.equal(routerStepCount([{ steps: [{}, {}, {}] }, { steps: [{}] }]), 4);
  assert.equal(routerStepCount([]), 0);
  assert.equal(routerStepCount(undefined), 0);
});

test("a list is one customer's only when every line has that customer", () => {
  assert.equal(singleCustomer([{ customer: "ACME ORBITAL" }, { customer: "ACME ORBITAL" }]), "ACME ORBITAL");
  assert.equal(singleCustomer([{ customer: "ACME ORBITAL" }, { customer: "BETA LAUNCH" }]), "");
  assert.equal(singleCustomer([{ customer: "ACME ORBITAL" }, { customer: "" }]), "");
  assert.equal(singleCustomer([]), "");
});

test("work orders are counted once each, and blank ones not at all", () => {
  assert.equal(workOrderCount([{ wo: "1001" }, { wo: "1001" }, { wo: "wo-2" }, { wo: "WO-2" }, { wo: "" }, {}]), 2);
  assert.equal(workOrderCount([]), 0);
});

test("a typed work order number finds that work order apart from lines that only mention it", () => {
  const records = [
    { sourceRow: 1, wo: "290038" },
    { sourceRow: 2, wo: "90038" },
    { sourceRow: 3, wo: "90038" },
    { sourceRow: 4, wo: "91001" },
  ];
  const found = typedWorkOrder(records, " 90038 ");
  assert.equal(found.key, "90038");
  assert.deepEqual(found.own.map((record) => record.sourceRow), [2, 3]);
  assert.deepEqual(found.others.map((record) => record.sourceRow), [1, 4]);
});

test("a work order is matched with or without WO in front, in any case", () => {
  assert.equal(workOrderKey(" wo 90015-21wa "), "90015-21WA");
  assert.equal(workOrderKey("WO#90038"), "90038");
  assert.equal(typedWorkOrder([{ sourceRow: 1, wo: "90015-21WA" }], "wo 90015-21wa").own.length, 1);
});

test("a search that is not a work order in the results is left alone", () => {
  const records = [{ sourceRow: 1, wo: "90038" }];
  assert.equal(typedWorkOrder(records, "3103"), null);
  assert.equal(typedWorkOrder(records, "90038 seal"), null);
  assert.equal(typedWorkOrder(records, ""), null);
  assert.equal(typedWorkOrder([], "90038"), null);
});

test("lot lines of one work order show the line that tells them apart", () => {
  const lot = (row, number) => ({ sourceRow: row, wo: "7001", description: `ITEM NO: AB-100\nSEAT, TEST\nDRAWING NO: AB-100 REV. 03\nLOT NO: ${number}` });
  const previews = listPreviews([lot(1, "L-001"), lot(2, "L-002"), lot(3, "L-003")]);
  assert.equal(previews.get(1), "ITEM NO: AB-100\nLOT\u00a0NO:\u00a0L-001");
  assert.equal(previews.get(2), "ITEM NO: AB-100\nLOT\u00a0NO:\u00a0L-002");
  assert.equal(previews.get(3), "ITEM NO: AB-100\nLOT\u00a0NO:\u00a0L-003");
});

test("lines that already differ, or stand alone, show their first two lines", () => {
  const previews = listPreviews([
    { sourceRow: 1, wo: "7002", description: "P/N: AB-1\n\nBRACKET\nNOTE A" },
    { sourceRow: 2, wo: "7002", description: "P/N: AB-2\nBRACKET\nNOTE A" },
    { sourceRow: 3, wo: "7003", description: "Tubes\n\n  \nCut to length" },
    { sourceRow: 4, wo: "", description: "" },
  ]);
  assert.equal(previews.get(1), "P/N: AB-1\nBRACKET");
  assert.equal(previews.get(2), "P/N: AB-2\nBRACKET");
  assert.equal(previews.get(3), "Tubes\nCut to length");
  assert.equal(previews.get(4), "");
});

test("identical lines of one work order keep their first two lines", () => {
  const same = (row) => ({ sourceRow: row, wo: "7004", description: "P/N: AB-9\nCLAMP\nNOTE" });
  const previews = listPreviews([same(1), same(2)]);
  assert.equal(previews.get(1), "P/N: AB-9\nCLAMP");
});

test("lines of different work orders are never compared", () => {
  const previews = listPreviews([
    { sourceRow: 1, wo: "7005", description: "P/N: AB-9\nCLAMP\nLOT 1" },
    { sourceRow: 2, wo: "7006", description: "P/N: AB-9\nCLAMP\nLOT 2" },
  ]);
  assert.equal(previews.get(1), "P/N: AB-9\nCLAMP");
  assert.equal(previews.get(2), "P/N: AB-9\nCLAMP");
});

test("a typed number finds a work order stored with a suffix, and no shorter number does", () => {
  const records = [
    { sourceRow: 1, wo: "90072WA" },
    { sourceRow: 2, wo: "90050" },
    { sourceRow: 3, wo: "90050-RW" },
    { sourceRow: 4, wo: "900729" },
  ];
  assert.deepEqual(typedWorkOrder(records, "90072").own.map((record) => record.sourceRow), [1]);
  assert.deepEqual(typedWorkOrder(records, "90072").labels, ["90072WA"]);
  assert.deepEqual(typedWorkOrder(records, "90050").labels, ["90050", "90050-RW"]);
  assert.equal(typedWorkOrder(records, "4107"), null);
  assert.equal(typedWorkOrder(records, "90072W"), null);
  assert.deepEqual(typedWorkOrder(records, "90072wa").own.map((record) => record.sourceRow), [1]);
});

test("other lines that carry the typed number as their part number are counted as that part", () => {
  const records = [
    { sourceRow: 1, wo: "90024", partNumbers: ["AB-1"] },
    { sourceRow: 2, wo: "50001", partNumbers: ["90024"] },
    { sourceRow: 3, wo: "50002", partNumbers: ["90024", "ZZ-1"] },
    { sourceRow: 4, wo: "50003", partNumbers: ["LOT-290024"] },
  ];
  const found = typedWorkOrder(records, "90024");
  assert.equal(found.others.length, 3);
  assert.equal(found.partLines, 2);
  assert.equal(partNumberLines(records, ""), 0);
  assert.equal(partNumberLines([{ sourceRow: 9 }], "90024"), 0);
});

test("a part number is compared whole: AB-100 is not AB-1000", () => {
  assert.equal(partKey(" ab-100 "), "AB-100");
  assert.notEqual(partKey("AB-100"), partKey("AB-1000"));
  assert.equal(partKey(null), "");
});

test("only as many columns stay in place as leave every other column in full view", () => {
  // Received, WO, Customer, Line description, Unit price.
  const standard = [104, 68, 132, 130, 100];
  assert.equal(pinnedColumnCount(standard, 800), 3);
  assert.equal(pinnedColumnCount(standard, 450), 3);
  // 360 wide: three held leave 56, too little for the description; two held leave 188.
  assert.equal(pinnedColumnCount(standard, 360), 2);
  // A wide third column is counted once it is let go: two held would leave 188 for its 260.
  assert.equal(pinnedColumnCount([104, 68, 260, 130, 100], 360), 0);
  assert.equal(pinnedColumnCount([104, 68, 260, 130, 100], 420), 1);
  // A wide second column the same way.
  assert.equal(pinnedColumnCount([104, 240, 132, 130, 100], 380), 1);
  assert.equal(pinnedColumnCount([104, 240, 132, 130, 100], 330), 0);
  // Three columns and nothing else: all held when they fit, none when the list is narrower than
  // they are, because a held column never scrolls into view.
  assert.equal(pinnedColumnCount([104, 68, 132], 400), 3);
  assert.equal(pinnedColumnCount([104, 68, 132], 200), 0);
  // A list not yet measured, and fewer than three columns.
  assert.equal(pinnedColumnCount(standard, 0), 3);
  assert.equal(pinnedColumnCount([104, 68], 500), 2);
});

test("a line under a fee item that names no part is a fee line, however it is worded", () => {
  // Part ID 3 is the expedite item, 7330 the lot minimum, 8410 source and cleanroom.
  assert.equal(isFeeItemLine({ part: "3", description: "Holiday Expedite", partNumbers: [] }), true);
  assert.equal(isFeeItemLine({ part: " 7330 ", description: "Vacuum bake", partNumbers: [] }), true);
  assert.equal(isFeeItemLine({ part: "8410", description: "Assembly" }), true);
  // A lot-priced part filed under the lot minimum item still names its part, so it stays a part line.
  assert.equal(isFeeItemLine({ part: "7330", description: "P/N: AB-100 REV. C", partNumbers: ["AB-100"] }), false);
  // Any other Part ID is a part, with or without a labelled part number.
  assert.equal(isFeeItemLine({ part: "27106", description: "Bracket", partNumbers: [] }), false);
  assert.equal(isFeeItemLine({ part: "30", description: "Bracket", partNumbers: [] }), false);
  assert.equal(isFeeItemLine(null), false);
});

test("the parts a set of lines names are counted once each, whatever their case", () => {
  assert.equal(partCount([]), 0);
  assert.equal(partCount([{ partNumbers: ["AB-100"] }, { partNumbers: ["ab-100 "] }, { partNumbers: [] }]), 1);
  assert.equal(partCount([{ partNumbers: ["AB-100", "AB-200"] }, { partNumbers: ["AB-300"] }, {}]), 3);
});

test("a customer's WO REF on a line is a reference, not a second part number", () => {
  // Each line's part numbers come from the reader the page uses, as they do in the export.
  const read = (description) => ({ description, partNumbers: extractPartNumbers(description) });
  const refs = (description) => workOrderRefs(read(description), extractPartNumbers);
  const line = read("P/N: ZZ-1000-01 REV. A\nTUBE, TEST LINE\nWO REF: 9900001/T1 OP# 20\nOXYGEN CLEAN");
  assert.deepEqual(line.partNumbers, ["ZZ-1000-01", "9900001/T1 OP# 20"]);
  assert.deepEqual(workOrderRefs(line, extractPartNumbers), ["9900001/T1 OP# 20"]);
  // The reference is cut where the reader cut it: at a parenthesis, and with runs of spaces closed up.
  assert.deepEqual(refs("P/N: ZZ-1000-02\nWO REF: 9900002 (traveler)"), ["9900002"]);
  assert.deepEqual(refs("P/N: ZZ-1000-03\nWO REF:   9900003/T1   OP#  70"), ["9900003/T1 OP# 70"]);
  // A second labeled part number stays a part number, and so does one the reference only starts like.
  assert.deepEqual(refs("P/N: ZZ-1000-04\nP/N: ZZ-1000-05"), []);
  assert.deepEqual(refs("P/N: 9900006\nWO REF: 9900006/T1 OP# 20"), ["9900006/T1 OP# 20"]);
  // Another labeled value later on the same line is not part of the reference.
  assert.deepEqual(refs("WO REF: 9900010; P/N: ZZ-1000-10"), ["9900010"]);
  assert.deepEqual(refs("WO REF: 9900011, P/N: ZZ-1000-11"), ["9900011"]);
  assert.deepEqual(refs("WO REF: P/N: ZZ-1000-12"), []);
  for (const text of ["WO REF: 9900010; P/N: ZZ-1000-10", "WO REF: 9900013 P/N: ZZ-1000-13", "WO REF: P/N: ZZ-1000-12"]) {
    const kept = read(text).partNumbers.filter((value) => !refs(text).includes(value));
    assert.ok(kept.some((value) => value.startsWith("ZZ-1000-")) || !read(text).partNumbers.some((value) => value.startsWith("ZZ-1000-")), text);
  }
  // A value that is also given as the part number is the part number.
  assert.deepEqual(refs("P/N: 9900007\nWO REF: 9900007"), []);
  // A fee line that carries only a reference is left with no part number.
  const fee = read("Holiday Expedite\nWO REF: 9900008");
  assert.deepEqual(workOrderRefs(fee, extractPartNumbers), fee.partNumbers);
  assert.equal(fee.partNumbers.length, 1);
  // An empty reference, a line with none, or no reader gives nothing.
  assert.deepEqual(refs("P/N: ZZ-1000-09\nWO REF:"), []);
  assert.deepEqual(refs(""), []);
  assert.deepEqual(workOrderRefs(null, extractPartNumbers), []);
  assert.deepEqual(workOrderRefs(line), []);
});

test("one part is told by every part number a line names, or by its description", () => {
  const priced = (partNumbers, price, description = "", sourceRow = 1) => ({ partNumbers, price, description, sourceRow });
  assert.equal(priceIdentity(priced(["zz-200", "ZZ-100"], 1)), "pn:ZZ-100|ZZ-200");
  assert.equal(priceIdentity(priced([], 1, "Test  bracket\nsecond line")), "text:TEST BRACKET SECOND LINE");
  assert.equal(priceIdentity(priced([], 1, "", 7)), "row:7");
  // The same part on every priced line.
  assert.deepEqual(pricedPart([priced(["ZZ-100"], 10), priced(["ZZ-100"], 20), priced(["ZZ-900"], 0)]), { identity: "pn:ZZ-100", labeled: true, partNumber: "ZZ-100", label: "ZZ-100" });
  // A kit that shares its first part number with another kit is not that part.
  assert.equal(pricedPart([priced(["ZZ-100", "ZZ-200"], 10), priced(["ZZ-100", "ZZ-300"], 30)]), null);
  assert.equal(pricedPart([priced(["ZZ-100"], 10), priced(["ZZ-100", "ZZ-200"], 30)]), null);
  // Lines with no labeled part number are one part only when their descriptions are the same.
  assert.equal(pricedPart([priced([], 10, "Bracket"), priced([], 20, "Tube"), priced([], 30, "Housing")]), null);
  assert.deepEqual(pricedPart([priced([], 10, "Test bracket"), priced([], 20, "TEST  BRACKET")]), { identity: "text:TEST BRACKET", labeled: false, partNumber: "", label: "Test bracket" });
  // Two priced lines with nothing to tell them by are not taken for one part.
  assert.equal(pricedPart([priced([], 10, "", 1), priced([], 20, "", 2)]), null);
  assert.equal(pricedPart([priced(["ZZ-100"], 0), priced(["ZZ-200"], null)]), null);
  assert.equal(pricedPart(null), null);
});

test("the price panel's decision covers every case once", () => {
  const part = { labeled: true, partNumber: "ZZ-100" };
  const unlabeled = { labeled: false, partNumber: "", label: "Test bracket" };
  const kind = (input) => priceScope(input).kind;
  assert.equal(kind({ priced: 0, scoped: true, part }), "none");
  // Nothing searched comes before any part, however few lines are priced.
  assert.equal(kind({ priced: 1, scoped: false }), "broad");
  assert.equal(kind({ priced: 9, scoped: false, part }), "broad");
  assert.equal(kind({ priced: 3, scoped: true, part: null }), "mixed");
  // A part told by description only has no history to check the list against.
  assert.equal(kind({ priced: 2, scoped: true, part: unlabeled }), "list");
  assert.equal(kind({ priced: 2, scoped: true, part, allVisits: 5, hereVisits: 1 }), "partial");
  assert.equal(kind({ priced: 2, scoped: true, part, allVisits: 2, hereVisits: 2 }), "part");
  // No median, latest or chart except for one part.
  for (const input of [{ priced: 0, scoped: true }, { priced: 9, scoped: false, part }, { priced: 3, scoped: true }]) {
    assert.deepEqual([priceScope(input).showMedian, priceScope(input).showLatest, priceScope(input).trend], [false, false, false]);
  }
  // One part: a median only when there is more than one price to speak of.
  assert.equal(priceScope({ priced: 4, scoped: true, part, samePrice: false }).showMedian, true);
  assert.equal(priceScope({ priced: 4, scoped: true, part, samePrice: true }).showMedian, false);
  assert.equal(priceScope({ priced: 4, scoped: true, part, samePrice: true }).showLatest, true);
  assert.equal(priceScope({ priced: 1, scoped: true, part }).showMedian, false);
  assert.equal(priceScope({ priced: 1, scoped: true, part }).showLatest, false);
  assert.equal(priceScope().kind, "none");
});
