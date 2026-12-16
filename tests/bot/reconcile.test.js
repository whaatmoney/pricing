import test from "node:test";
import assert from "node:assert/strict";
import { reconcile, isOrderWork, threadKey } from "../../bot/lib/reconcile.js";

// Made-up companies and numbers throughout.
const link = "https://outlook.office365.com/owa/?ItemID=x";
const ev = (id, at, kind, subject, extra = {}) => ({ id, itemId: null, at, kind, subject, customerDomain: "acme.example", from: kind === "quote-sent" || kind === "ack" ? "sales@shop.example" : "buyer@acme.example", to: [], partNumbers: [], rfqNumbers: [], note: "", link, ...extra });
const kase = (caseId, askedAt, { sent = null, parts = ["AB-1000"], reference = "", subject = null } = {}) => ({
  caseId, customer: "Acme Tooling Inc.", customerRecord: { name: "Acme Tooling Inc.", emailDomains: ["acme.example"] }, reference, monitorReference: null, askedAt,
  open: !sent, tone: sent ? "ok" : "warn", state: sent ? "Quote sent (per mail check)" : "Waiting on you", reopened: false, lastSentAt: sent, dueDate: null,
  lines: parts.map((partNumber, index) => ({ lineId: `L${index + 1}`, partNumber, quantity: 5, suggested: 10, decided: null })), partNumbers: parts,
  progress: [{ key: "sent", done: Boolean(sent), at: sent }], email: { subject },
});
const board = (cases, events, { chats = [], found = [], triage = {} } = {}) => ({ generatedAt: "2026-03-20T20:00:00Z", cases, mailPlacements: events.map((event) => ({ event, place: "found" })), mailFound: found, chasing: { unmatched: chats }, triage });
const item = (result, key) => result.items.find((entry) => entry.key === key);

test("a price with no number, sent in the request's own thread, moves it to confirm and never to sent", () => {
  const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Clean and Pack."), ev("m2", "2026-03-11T17:00:00Z", "quote-sent", "RE: Clean and Pack", { note: "sends the attached quote" })];
  const result = reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], events), { sourceIds: () => ["m1"] });
  assert.equal(item(result, "case:ACME-1").lane, "confirm");
  assert.equal(item(result, "case:ACME-1").firstPriceSent, "2026-03-11T17:00:00.000Z");
});

test("a price that names another request's part is not this request's, whatever the thread", () => {
  const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "RFQ"), ev("m2", "2026-03-12T17:00:00Z", "rfq", "RFQ", { partNumbers: ["CD-2000"] }), ev("m3", "2026-03-13T17:00:00Z", "quote-sent", "Re: RFQ", { partNumbers: ["CD-2000"] })];
  const cases = [kase("ACME-1", "2026-03-10T17:00:00Z"), kase("ACME-2", "2026-03-12T17:00:00Z", { parts: ["CD-2000"] })];
  const result = reconcile(board(cases, events), { sourceIds: (k) => (k.caseId === "ACME-1" ? ["m1"] : ["m2"]) });
  assert.equal(item(result, "case:ACME-1").lane, "needs-pricing");
});

test("a chase by email and one by the front desk are two reminders on one request", () => {
  const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Clean and Pack."), ev("m2", "2026-03-13T17:00:00Z", "followup", "RE: Clean and Pack.", { note: "asks for an update" })];
  const chat = { id: "c1", company: "Acme", contact: "Pat", subject: "Clean and Pack", firstAt: "2026-03-13T18:00:00Z", lastAt: "2026-03-13T18:00:00Z", label: "Follow-up", note: "" };
  const result = reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], events, { chats: [chat], found: [events[1]] }), { sourceIds: () => ["m1"] });
  assert.equal(item(result, "case:ACME-1").lane, "needs-pricing");
  assert.deepEqual(item(result, "case:ACME-1").reminders.map((r) => r.source), ["email", "front desk chat"]);
  assert.equal(item(result, "mail:m2").mergedInto, "case:ACME-1");
  assert.equal(item(result, "chat:c1").mergedInto, "case:ACME-1");
});

test("a customer who writes after the quote opens a follow-up; the first price date stays", () => {
  const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-11T17:00:00Z", "quote-sent", "Re: Need quote", { partNumbers: ["AB-1000"] }), ev("m3", "2026-03-16T17:00:00Z", "followup", "Re: Need quote", { note: "asks for any update" })];
  const result = reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z", { sent: "2026-03-11T17:00:00Z" })], events), { sourceIds: () => ["m1"] });
  assert.equal(item(result, "case:ACME-1").lane, "needs-follow-up");
  assert.equal(item(result, "case:ACME-1").firstPriceSent, "2026-03-11T17:00:00.000Z");
});

test("a withdrawal closes only the request whose number it names; asking 'quote or no bid?' withdraws nothing", () => {
  const events = [
    ev("m1", "2026-03-10T17:00:00Z", "rfq", "RFQ - 5001", { rfqNumbers: ["5001"] }), ev("m2", "2026-03-10T18:00:00Z", "rfq", "RFQ - 5002", { rfqNumbers: ["5002"] }),
    ev("m3", "2026-03-12T17:00:00Z", "other", "RE: RFQ - 5001", { rfqNumbers: ["5001"], note: "says to disregard RFQ 5001: it's a no bid." }),
    ev("m4", "2026-03-12T18:00:00Z", "followup", "RE: RFQ - 5002", { rfqNumbers: ["5002"], note: "asks whether the shop will quote or no bid" }),
  ];
  const cases = [kase("ACME-5001", "2026-03-10T17:00:00Z", { reference: "RFQ 5001", parts: ["AB-1000"] }), kase("ACME-5002", "2026-03-10T18:00:00Z", { reference: "RFQ 5002", parts: ["CD-2000"] })];
  const result = reconcile(board(cases, events), { sourceIds: (k) => (k.caseId === "ACME-5001" ? ["m1"] : ["m2"]) });
  assert.equal(item(result, "case:ACME-5001").lane, "withdrawn");
  assert.equal(item(result, "case:ACME-5002").lane, "needs-pricing");
});

test("order work is routed apart from pricing; a new price asked on a PO thread is not", () => {
  assert.equal(isOrderWork({ kind: "question", subject: "RE: PO: 40001 WO: 45001", note: "sends revised PO and asks for the completion date" }), true);
  assert.equal(isOrderWork({ kind: "rfq", subject: "PO 40001", note: "asks for a quote" }), false);
  assert.equal(isOrderWork({ kind: "question", subject: "Quote", note: "asks whether the price holds for 200" }), false);
});

test("the same inputs in any order give the same result, and a hand correction holds", () => {
  const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Clean and Pack."), ev("m2", "2026-03-13T17:00:00Z", "followup", "RE: Clean and Pack.")];
  const make = (list) => reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], list, { found: [events[1]] }), { sourceIds: () => ["m1"] });
  assert.deepEqual(make(events).items, make([...events].reverse()).items);
  const corrected = reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], events, { found: [events[1]] }), { sourceIds: () => ["m1"], overrides: { m2: { caseId: null, by: "reviewer", at: "2026-03-14", why: "another job" } } });
  assert.equal(item(corrected, "mail:m2").mergedInto, undefined);
  assert.equal(threadKey("RE: [EXTERNAL] Clean and Pack."), threadKey("Clean and Pack"));
});

test("a customer question after the quote stays a follow-up for 30 days, then the request reads as sent", () => {
  const events = (asked) => [ev("m1", "2026-02-01T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-02-02T17:00:00Z", "quote-sent", "Re: Need quote", { partNumbers: ["AB-1000"] }), ev("m3", asked, "question", "Re: Need quote", { partNumbers: ["AB-1000"], note: "asks whether the quote covers every operation" })];
  const lane = (asked) => item(reconcile(board([kase("ACME-1", "2026-02-01T17:00:00Z", { sent: "2026-02-02T17:00:00Z" })], events(asked)), { sourceIds: () => ["m1"] }), "case:ACME-1").lane;
  assert.equal(lane("2026-03-02T17:00:00Z"), "needs-follow-up", "18 days old: still owed an answer");
  assert.equal(lane("2026-02-10T17:00:00Z"), "sent", "38 days old: past the window");
});

test("a reply that asks the customer for something moves the request to waiting until the customer writes again", () => {
  const ask = ev("m2", "2026-03-11T17:00:00Z", "ack", "RE: Need quote", { reply: "asked", note: "asks for the drawing" });
  const base = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote"), ask];
  const run = (events) => item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], events), { sourceIds: () => ["m1"] }), "case:ACME-1");
  assert.equal(run(base).lane, "waiting");
  assert.equal(run(base).reply.last.kind, "asked");
  const answered = run([...base, ev("m3", "2026-03-12T17:00:00Z", "question", "RE: Need quote", { note: "sends the drawing" })]);
  assert.equal(answered.lane, "needs-pricing", "the customer answered: it is ours again");
  assert.equal(answered.reply.answered.at, "2026-03-11T17:00:00Z");
});

test("a receipt or an unlabelled reply moves nothing; a reply that could not be read goes to confirm, never to sent", () => {
  const run = (reply) => item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote"), ev("m2", "2026-03-11T17:00:00Z", "ack", "RE: Need quote", reply ? { reply } : {})]), { sourceIds: () => ["m1"] }), "case:ACME-1");
  assert.equal(run("receipt").lane, "needs-pricing");
  assert.equal(run("receipt").reply.firstReceipt.at, "2026-03-11T17:00:00Z");
  assert.equal(run(null).lane, "needs-pricing");
  assert.equal(run("working").lane, "needs-pricing");
  assert.equal(run("unread").lane, "confirm");
});
