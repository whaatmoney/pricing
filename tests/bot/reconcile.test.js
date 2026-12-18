import test from "node:test";
import assert from "node:assert/strict";
import { reconcile, isOrderWork, threadKey } from "../../bot/lib/reconcile.js";

// Made-up companies and numbers throughout.
const link = "https://outlook.office365.com/owa/?ItemID=x";
const ev = (id, at, kind, subject, extra = {}) => ({ id, itemId: null, at, kind, subject, customerDomain: "acme.example", from: kind === "quote-sent" || kind === "ack" ? "sales@shop.example" : "buyer@acme.example", to: kind === "quote-sent" || kind === "ack" ? ["buyer@acme.example"] : [], partNumbers: [], rfqNumbers: [], note: "", link, ...extra });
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
  assert.equal(item(result, "case:ACME-5001").lane, "needs-pricing", "wording never moves a request");
  assert.deepEqual(item(result, "case:ACME-5001").flags, ["may be withdrawn"]);
  assert.deepEqual(item(result, "case:ACME-5002").flags, []);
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

test("a refusal to cancel, a part of the request dropped or a new ask withdraws nothing", () => {
  const drop = (note) => {
    const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-12T17:00:00Z", "other", "Re: Need quote", { partNumbers: ["AB-1000"], note })];
    const found = item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], events), { sourceIds: () => ["m1"] }), "case:ACME-1");
    assert.equal(found.lane, "needs-pricing", "wording never moves a request");
    return found.flags.includes("may be withdrawn") ? "withdrawn" : "needs-pricing";
  };
  assert.equal(drop("Says to disregard this RFQ."), "withdrawn");
  assert.equal(drop("Says they no longer need the quote."), "withdrawn");
  assert.equal(drop("Do not cancel the request; pricing is still needed."), "needs-pricing");
  assert.equal(drop("No longer need expedited delivery; please quote standard service."), "needs-pricing");
  assert.equal(drop("Cancels the request for line 2 only."), "needs-pricing");
  assert.equal(drop("Withdraws the request and asks for a quote on the other part instead."), "needs-pricing");
});

test("a message that asks for a price is a pricing matter whatever order it names", () => {
  assert.equal(isOrderWork({ kind: "question", subject: "PO 40001", note: "asks for a quote for additional parts" }), false);
  assert.equal(isOrderWork({ kind: "followup", subject: "RE: PO 40001 shipment", note: "asks QPC for pricing on 20 more" }), false);
  assert.equal(isOrderWork({ kind: "question", subject: "RE: RFQ 5001 / PO 40001", note: "asks when the order ships" }), false, "an RFQ in the subject keeps it a pricing matter");
  assert.equal(isOrderWork({ kind: "question", subject: "RE: PO 40001", note: "asks when the order ships" }), true);
});

test("any word from the customer after we asked ends the wait: a logged call or a message of any kind", () => {
  const base = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-11T17:00:00Z", "ack", "Re: Need quote", { partNumbers: ["AB-1000"], reply: "asked", note: "asks for the drawing" })];
  const called = { ...kase("ACME-1", "2026-03-10T17:00:00Z"), followup: { id: "c9", lastAt: "2026-03-12T18:00:00Z", note: "called about the quote" } };
  assert.equal(item(reconcile(board([called], base), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-pricing");
  const wrote = [...base, ev("m3", "2026-03-12T17:00:00Z", "other", "Re: Need quote", { partNumbers: ["AB-1000"], note: "sends the drawing" })];
  assert.equal(item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], wrote), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-pricing");
  assert.equal(item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], base), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "waiting");
});

test("a front desk chase with a later price in the thread goes to confirm, never to sent", () => {
  const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Bracket cleaning"), ev("m2", "2026-03-14T17:00:00Z", "quote-sent", "RE: Bracket cleaning", { note: "quotes $20.00 each" })];
  const chat = { id: "c1", company: "Acme", contact: "Pat", subject: "Bracket cleaning", firstAt: "2026-03-13T18:00:00Z", lastAt: "2026-03-13T18:00:00Z", label: "Follow-up", note: "" };
  const result = reconcile(board([], events, { chats: [chat] }));
  assert.equal(item(result, "chat:c1").lane, "confirm");
});

test("a message naming a part the request does not cover keeps its own row", () => {
  const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-11T17:00:00Z", "quote-sent", "Re: Need quote", { partNumbers: ["AB-1000"] }),
    ev("m3", "2026-03-15T17:00:00Z", "rfq", "More parts", { partNumbers: ["AB-1000", "ZZ-9000"], note: "asks for a quote on both" })];
  const result = reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z", { sent: "2026-03-11T17:00:00Z" })], events, { found: [events[2]] }), { sourceIds: () => ["m1"] });
  assert.equal(item(result, "mail:m3").mergedInto, undefined);
  assert.equal(item(result, "mail:m3").lane, "needs-pricing");
  const whole = [events[0], events[1], ev("m4", "2026-03-15T17:00:00Z", "question", "Other subject", { partNumbers: ["AB-1000"], note: "asks about the quote" })];
  assert.equal(item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z", { sent: "2026-03-11T17:00:00Z" })], whole, { found: [whole[2]] }), { sourceIds: () => ["m1"] }), "mail:m4").mergedInto, "case:ACME-1");
});

test("a record with pieces missing still gets a place and stops nothing", () => {
  const sparse = { caseId: "ACME-9", customer: "Acme Tooling Inc.", open: true };
  const closed = { caseId: "ACME-8", customer: "Acme Tooling Inc.", open: false };
  const result = reconcile(board([sparse, closed], []));
  assert.equal(item(result, "case:ACME-9").lane, "needs-pricing");
  assert.ok(item(result, "case:ACME-8").lane);
});

test("a request with no price page reads our reply labels and carries its due date", () => {
  const ask = ev("m1", "2026-03-10T17:00:00Z", "rfq", "Flange cleaning", { note: "asks for a quote", dueDate: "2026-03-25" });
  const lane = (more) => item(reconcile(board([], [ask, ...more], { found: [ask] })), "mail:m1");
  assert.equal(lane([]).lane, "needs-pricing");
  assert.equal(lane([]).due, "2026-03-25");
  assert.equal(lane([ev("m2", "2026-03-11T17:00:00Z", "ack", "RE: Flange cleaning", { reply: "asked", note: "asks for the size" })]).lane, "waiting");
  assert.equal(lane([ev("m2", "2026-03-11T17:00:00Z", "ack", "RE: Flange cleaning", { reply: "asked" }), ev("m3", "2026-03-12T17:00:00Z", "other", "RE: Flange cleaning", { note: "sends the size" })]).lane, "needs-pricing");
  assert.equal(lane([ev("m2", "2026-03-11T17:00:00Z", "ack", "RE: Flange cleaning", { reply: "unread" })]).lane, "confirm");
  assert.equal(lane([ev("m2", "2026-03-11T17:00:00Z", "ack", "RE: Flange cleaning", { reply: "receipt" })]).lane, "needs-pricing");
});

test("a request only the mail monitor lists gets a row of its own", () => {
  const row = (reference, extra = {}) => ({ customer: "Acme Tooling Inc.", reference, status: "waiting for a price", pricing: true, lastActivityAt: "2026-03-18T17:00:00Z", dueDate: null, rfqLink: link, ...extra });
  const b = { ...board([], []), monitor: { withoutPage: [row("RFQ 7001"), row("PO 7002 paperwork", { pricing: false })], owed: [row("RFQ 7003")], openAfterQuote: [row("RFQ 7004")] } };
  const result = reconcile(b);
  assert.equal(item(result, "monitor:Acme Tooling Inc.|RFQ 7001").lane, "needs-pricing");
  assert.equal(item(result, "monitor:Acme Tooling Inc.|PO 7002 paperwork").lane, "needs-pricing");
  assert.deepEqual(item(result, "monitor:Acme Tooling Inc.|PO 7002 paperwork").flags, ["may be order work"]);
  assert.equal(item(result, "monitor:Acme Tooling Inc.|RFQ 7003").lane, "needs-pricing");
  assert.equal(item(result, "monitor:Acme Tooling Inc.|RFQ 7004").lane, "needs-follow-up");
});

test("a price seen only in the thread never clears a question asked after the last known quote", () => {
  const events = [ev("m1", "2026-03-01T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-02T17:00:00Z", "quote-sent", "Re: Need quote", { partNumbers: ["AB-1000"] }),
    ev("m3", "2026-03-10T17:00:00Z", "followup", "Re: Need quote", { partNumbers: ["AB-1000"], note: "asks whether the price holds for 50" }), ev("m4", "2026-03-11T17:00:00Z", "quote-sent", "Re: Need quote", { note: "sends a quote" })];
  const result = reconcile(board([kase("ACME-1", "2026-03-01T17:00:00Z", { sent: "2026-03-02T17:00:00Z", subject: "Need quote" })], events), { sourceIds: () => ["m1"] });
  assert.equal(item(result, "case:ACME-1").lane, "needs-follow-up");
});

test("a new request in an old thread that names a part the old request lacks keeps its own row; a near-miss number is not a match", () => {
  const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-15T17:00:00Z", "rfq", "RE: Need quote", { partNumbers: ["ZZ-9000"], note: "asks for a quote on another part" }),
    ev("m3", "2026-03-16T17:00:00Z", "rfq", "Other subject", { partNumbers: ["AB-10000"], note: "asks for a quote" })];
  const result = reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z", { subject: "Need quote" })], events, { found: [events[1], events[2]] }), { sourceIds: () => ["m1"] });
  assert.equal(item(result, "mail:m2").lane, "needs-pricing");
  assert.equal(item(result, "mail:m3").lane, "needs-pricing");
});

test("pricing asked for anywhere in the note keeps the row out of order and support; swapping a drawing withdraws nothing", () => {
  assert.equal(isOrderWork({ kind: "question", subject: "PO 40001", note: "asks for delivery and pricing on additional parts" }), false);
  const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-12T17:00:00Z", "other", "Re: Need quote", { partNumbers: ["AB-1000"], note: "Customer withdrew the old drawing and requests pricing against revision B." })];
  const result = reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], events), { sourceIds: () => ["m1"] });
  assert.equal(item(result, "case:ACME-1").lane, "needs-pricing");
  assert.equal(item(result, "case:ACME-1").lastHeard, "2026-03-12T17:00:00.000Z", "any customer message counts as recent word for the age rule");
});

test("a price for an expedite is a price owed; a changed deadline withdraws nothing", () => {
  assert.equal(isOrderWork({ kind: "question", subject: "PO 40001", note: "asks for a price for expedited delivery" }), false);
  assert.equal(isOrderWork({ kind: "question", subject: "PO 40001", note: "asks what the expedite fee would cost" }), false);
  const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-12T17:00:00Z", "other", "Re: Need quote", { partNumbers: ["AB-1000"], note: "Customer no longer needs the quote by Friday; Monday is fine." })];
  assert.equal(item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], events), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-pricing");
});

test("any customer message after the quote brings the request back, and an unreadable reply after it is checked by a person", () => {
  const base = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-11T17:00:00Z", "quote-sent", "Re: Need quote", { partNumbers: ["AB-1000"] })];
  const sent = () => kase("ACME-1", "2026-03-10T17:00:00Z", { sent: "2026-03-11T17:00:00Z" });
  const after = (more) => item(reconcile(board([sent()], [...base, ...more]), { sourceIds: () => ["m1"] }), "case:ACME-1").lane;
  assert.equal(after([]), "sent");
  assert.equal(after([ev("m3", "2026-03-15T17:00:00Z", "other", "Re: Need quote", { partNumbers: ["AB-1000"], note: "sends revised requirements" })]), "needs-follow-up");
  assert.equal(after([ev("m3", "2026-03-15T17:00:00Z", "ack", "Re: Need quote", { partNumbers: ["AB-1000"], reply: "unread", note: "sent encrypted" })]), "confirm");
});

test("a sent request with no dated quote of its own is not cleared by the board's progress date", () => {
  const undated = { ...kase("ACME-1", "2026-03-01T17:00:00Z", { sent: "2026-03-18T17:00:00Z" }), lastSentAt: null };
  const events = [ev("m1", "2026-03-01T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-10T17:00:00Z", "question", "Re: Need quote", { partNumbers: ["AB-1000"], note: "asks whether the price covers both steps" })];
  assert.equal(item(reconcile(board([undated], events), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-follow-up");
});

test("the withdrawal list is narrow: only a plain statement about the whole request, with nothing else asked", () => {
  const drop = (note, more = [], extra = {}) => {
    const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-12T17:00:00Z", "other", "Re: Need quote", { partNumbers: ["AB-1000"], note }), ...more];
    const found = item(reconcile(board([{ ...kase("ACME-1", "2026-03-10T17:00:00Z"), ...extra }], events), { sourceIds: () => ["m1"] }), "case:ACME-1");
    assert.equal(found.lane, "needs-pricing", "wording never moves a request");
    return found.flags.includes("may be withdrawn") ? "withdrawn" : "needs-pricing";
  };
  for (const note of ["Says to disregard RFQ 5001: \"It's a no bid.\"", "Cancels the request.", "Pat withdrew their request", "They no longer need this quote.", "Says it is a no-bid."]) assert.equal(drop(note), "withdrawn", note);
  for (const note of ["Customer no longer needs the quote urgently.", "No longer needs the quote by Friday; Monday is fine.", "Cancels the request for line 2 only.", "Says to disregard the request if the price is over budget.", "Will not cancel the request.",
    "Cancels the request. Asks for a quote on the larger size.", "Withdrew the old drawing.", "Says the last order was cancelled.", "Disregard the request to expedite."]) assert.equal(drop(note), "needs-pricing", note);
  // Any later word from the customer undoes it: an email of any kind or a logged call.
  assert.equal(drop("Cancels the request.", [ev("m3", "2026-03-14T17:00:00Z", "other", "Re: Need quote", { partNumbers: ["AB-1000"], note: "sends the drawing after all" })]), "needs-pricing");
  assert.equal(drop("Cancels the request.", [], { followup: { id: "c9", lastAt: "2026-03-14T18:00:00Z", note: "called: they need the quote" } }), "needs-pricing");
});

test("the order list is narrow: any word about money keeps a row a pricing matter", () => {
  const order = (note, subject = "PO 40001") => isOrderWork({ kind: "question", subject, note });
  for (const note of ["Can you quote 20 additional pieces?", "asks if the expedite can meet Friday", "declines the $300 option", "asks whether the lot charge applies", "sends revised PO and asks about the fee", "asks for a refund", ""]) assert.equal(order(note), false, note);
  for (const note of ["sends the revised PO", "asks when the order ships", "asks for the completion date", "says the parts were dropped off for the purchase order"]) assert.equal(order(note), true, note);
});

test("every reply counts: a receipt after an ask or after an unreadable reply changes nothing", () => {
  const base = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] })];
  const reply = (id, at, label) => ev(id, at, "ack", "Re: Need quote", { partNumbers: ["AB-1000"], reply: label, note: label });
  const lane = (cases, events) => item(reconcile(board(cases, events), { sourceIds: () => ["m1"] }), "case:ACME-1");
  const open = () => [kase("ACME-1", "2026-03-10T17:00:00Z")];
  assert.equal(lane(open(), [...base, reply("a1", "2026-03-11T17:00:00Z", "asked"), reply("a2", "2026-03-12T17:00:00Z", "working")]).lane, "waiting");
  assert.equal(lane(open(), [...base, reply("a1", "2026-03-11T17:00:00Z", "asked"), reply("a2", "2026-03-12T17:00:00Z", "working")]).reply.waitingOn.id, "a1");
  assert.equal(lane(open(), [...base, reply("a1", "2026-03-11T17:00:00Z", "unread"), reply("a2", "2026-03-12T17:00:00Z", "receipt")]).lane, "confirm");
  const sent = () => [kase("ACME-1", "2026-03-10T17:00:00Z", { sent: "2026-03-11T17:00:00Z" })];
  const quoted = [...base, ev("q1", "2026-03-11T17:00:00Z", "quote-sent", "Re: Need quote", { partNumbers: ["AB-1000"] })];
  assert.equal(lane(sent(), [...quoted, reply("a1", "2026-03-12T17:00:00Z", "unread"), reply("a2", "2026-03-13T17:00:00Z", "receipt")]).lane, "confirm");
  assert.equal(lane(sent(), [reply("a0", "2026-03-10T18:00:00Z", "unread"), ...quoted]).lane, "sent", "a readable quote after it settles an unreadable reply");
});

test("a sent request with no dated quote shows no sent date, so nothing moves it off the page on a guess", () => {
  const undated = { ...kase("ACME-1", "2026-01-01T17:00:00Z", { sent: "2026-01-05T17:00:00Z" }), lastSentAt: null };
  const found = item(reconcile(board([undated], [])), "case:ACME-1");
  assert.equal(found.lane, "sent");
  assert.equal(found.lastPriceSent, null);
});

test("a withdrawal that may happen has not happened; a near-miss number moves nothing; an undated message keeps its own row", () => {
  const drop = (note) => item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-12T17:00:00Z", "other", "Re: Need quote", { partNumbers: ["AB-1000"], note })]), { sourceIds: () => ["m1"] }), "case:ACME-1").lane;
  for (const note of ["Customer may cancel the RFQ", "Customer will cancel the RFQ", "Is planning to withdraw the request."]) assert.equal(drop(note), "needs-pricing", note);
  const near = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("a1", "2026-03-11T17:00:00Z", "ack", "Different subject", { partNumbers: ["AB-10000"], reply: "asked", note: "asks for the drawing" })];
  assert.equal(item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], near), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-pricing");
  assert.equal(isOrderWork({ kind: "followup", subject: "RFQ for cleaning and pickup", note: "asks for an update" }), false);
  const undated = ev("m9", null, "question", "Other subject", { partNumbers: ["AB-1000"], note: "asks about the part" });
  const result = reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z", { sent: "2026-03-11T17:00:00Z" })], [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), undated], { found: [undated] }), { sourceIds: () => ["m1"] });
  assert.equal(item(result, "mail:m9").lane, "needs-follow-up");
});

test("a price seen only in the thread does not settle an unreadable reply", () => {
  const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("q1", "2026-03-11T17:00:00Z", "quote-sent", "Re: Need quote", { partNumbers: ["AB-1000"] }),
    ev("a1", "2026-03-12T17:00:00Z", "ack", "Re: Need quote", { partNumbers: ["AB-1000"], reply: "unread", note: "sent encrypted" }), ev("q2", "2026-03-13T17:00:00Z", "quote-sent", "Re: Need quote", { note: "sends a quote" })];
  const result = reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z", { sent: "2026-03-11T17:00:00Z", subject: "Need quote" })], events), { sourceIds: () => ["m1"] });
  assert.equal(item(result, "case:ACME-1").lane, "confirm");
});

test("wording only labels a row: order work stays in its list, and a cancel note naming a near-miss number or sharing a sentence with an ask moves nothing", () => {
  const po = ev("m5", "2026-03-15T17:00:00Z", "question", "PO 40001", { note: "asks when the order ships" });
  const row = item(reconcile(board([], [po], { found: [po] })), "mail:m5");
  assert.equal(row.lane, "needs-follow-up");
  assert.deepEqual(row.flags, ["may be order work"]);
  const cheaper = ev("m6", "2026-03-15T17:00:00Z", "question", "PO 40001", { note: "asks whether 200 pieces would be cheaper" });
  assert.equal(item(reconcile(board([], [cheaper], { found: [cheaper] })), "mail:m6").lane, "needs-follow-up");
  for (const [note, parts] of [["Please revise pricing and disregard the quote.", ["AB-1000"]], ["Cancels the request.", ["AB-10000"]]]) {
    const events = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-12T17:00:00Z", "other", "Different subject", { partNumbers: parts, note })];
    assert.equal(item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z")], events), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-pricing", note);
  }
});

test("on a request with no price page, a reply about another RFQ number in the same thread moves nothing", () => {
  const ask = ev("m1", "2026-03-10T17:00:00Z", "rfq", "RFQ", { rfqNumbers: ["5001"], note: "asks for a quote" });
  const other = ev("a1", "2026-03-11T17:00:00Z", "ack", "RE: RFQ", { rfqNumbers: ["5002"], reply: "asked", note: "asks for the drawing" });
  assert.equal(item(reconcile(board([], [ask, other], { found: [ask] })), "mail:m1").lane, "needs-pricing");
  const same = { ...other, rfqNumbers: ["5001"] };
  assert.equal(item(reconcile(board([], [ask, same], { found: [ask] })), "mail:m1").lane, "waiting");
});

test("a reply in the thread that names another part moves nothing; a part is never matched to an RFQ number by its digits; waiting lapses", () => {
  const base = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] })];
  const other = ev("a1", "2026-03-11T17:00:00Z", "ack", "Re: Need quote", { partNumbers: ["ZZ-9000"], reply: "asked", note: "asks for the drawing" });
  assert.equal(item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z", { subject: "Need quote" })], [...base, other]), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-pricing");
  const lookalike = ev("m7", "2026-03-09T17:00:00Z", "rfq", "Other subject", { partNumbers: ["ZZ-5001"], note: "asks for a quote" });
  const sent = kase("ACME-5001", "2026-03-08T17:00:00Z", { reference: "RFQ 5001", sent: "2026-03-10T17:00:00Z" });
  assert.equal(item(reconcile(board([sent], [lookalike], { found: [lookalike] })), "mail:m7").lane, "needs-pricing");
  const old = [ev("m1", "2026-02-20T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000"] }), ev("a1", "2026-03-01T17:00:00Z", "ack", "Re: Need quote", { partNumbers: ["AB-1000"], reply: "asked", note: "asks for the drawing" })];
  const lane = (now) => item(reconcile(board([kase("ACME-1", "2026-02-20T17:00:00Z")], old), { sourceIds: () => ["m1"], now: new Date(now) }), "case:ACME-1").lane;
  assert.equal(lane("2026-03-10T20:00:00Z"), "waiting");
  assert.equal(lane("2026-03-17T20:00:00Z"), "needs-pricing", "past 14 days a phone answer could no longer be seen");
});

test("a reply moves nothing when it cannot be told which request it is about", () => {
  const two = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "RFQ"), ev("m2", "2026-03-11T17:00:00Z", "rfq", "RFQ"), ev("a1", "2026-03-12T17:00:00Z", "ack", "RE: RFQ", { reply: "asked", note: "asks for the drawing" })];
  const cases = [kase("ACME-1", "2026-03-10T17:00:00Z", { subject: "RFQ" }), kase("ACME-2", "2026-03-11T17:00:00Z", { parts: ["CD-2000"], subject: "RFQ" })];
  const result = reconcile(board(cases, two), { sourceIds: (k) => (k.caseId === "ACME-1" ? ["m1"] : ["m2"]) });
  assert.equal(item(result, "case:ACME-1").lane, "needs-pricing");
  assert.equal(item(result, "case:ACME-2").lane, "needs-pricing");
  const ask = ev("m5", "2026-03-10T17:00:00Z", "rfq", "RFQ", { partNumbers: ["AB-1000"], rfqNumbers: ["5001"], note: "asks for a quote" });
  const other = ev("a5", "2026-03-11T17:00:00Z", "ack", "RE: RFQ", { partNumbers: ["AB-1000"], rfqNumbers: ["5002"], reply: "asked", note: "asks for the drawing" });
  assert.equal(item(reconcile(board([], [ask, other], { found: [ask] })), "mail:m5").lane, "needs-pricing");
});

test("a request with no price page: a quote or reply under another number settles nothing, and the source email keeps a row for a part its request lacks", () => {
  const ask = ev("m5", "2026-03-10T17:00:00Z", "rfq", "RFQ", { rfqNumbers: ["5001"], note: "asks for a quote" });
  const otherQuote = ev("q5", "2026-03-11T17:00:00Z", "quote-sent", "RE: RFQ", { rfqNumbers: ["5002"], note: "quotes $10.00 each" });
  assert.equal(item(reconcile(board([], [ask, otherQuote], { found: [ask] })), "mail:m5").lane, "needs-pricing");
  assert.equal(item(reconcile(board([], [ask, { ...otherQuote, rfqNumbers: ["5001"] }], { found: [ask] })), "mail:m5").lane, "confirm");
  const bare = ev("m6", "2026-03-10T17:00:00Z", "rfq", "RFQ", { note: "asks for a quote" });
  const named = ev("a6", "2026-03-11T17:00:00Z", "ack", "RE: RFQ", { partNumbers: ["ZZ-9000"], reply: "asked", note: "asks for the drawing" });
  assert.equal(item(reconcile(board([], [bare, named], { found: [bare] })), "mail:m6").lane, "needs-pricing");
  const both = ev("m1", "2026-03-10T17:00:00Z", "rfq", "Need quote", { partNumbers: ["AB-1000", "CD-2000"], note: "asks for a quote on both" });
  const result = reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z", { sent: "2026-03-11T17:00:00Z" })], [both], { found: [both] }), { sourceIds: () => ["m1"] });
  assert.equal(item(result, "mail:m1").lane, "needs-pricing");
});

test("a short part number still counts, a message from before the request is not its history, and an undated message takes no reply", () => {
  const short = ev("m3", "2026-03-15T17:00:00Z", "rfq", "More", { partNumbers: ["AB-1000", "X1"], note: "asks for a quote on both" });
  const sent = () => kase("ACME-1", "2026-03-10T17:00:00Z", { sent: "2026-03-11T17:00:00Z" });
  assert.equal(item(reconcile(board([sent()], [short], { found: [short] })), "mail:m3").lane, "needs-pricing");
  const early = ev("m4", "2026-03-01T17:00:00Z", "rfq", "Earlier", { partNumbers: ["AB-1000"], note: "asks for a quote" });
  assert.equal(item(reconcile(board([sent()], [early], { found: [early] })), "mail:m4").lane, "needs-pricing");
  const undated = ev("m5", null, "rfq", "RFQ", { note: "asks for a quote" });
  const reply = ev("a5", "2026-03-18T17:00:00Z", "ack", "RE: RFQ", { reply: "asked", note: "asks for the drawing" });
  assert.equal(item(reconcile(board([], [undated, reply], { found: [undated] })), "mail:m5").lane, "needs-pricing");
});

test("a reply label needs the reply to have gone to someone who wrote on the request, and short part numbers are told apart", () => {
  const base = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "RFQ", { partNumbers: ["X1"] })];
  const lane = (reply) => item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z", { parts: ["X1"], subject: "RFQ" })], [...base, reply]), { sourceIds: () => ["m1"] }), "case:ACME-1").lane;
  const asked = (extra) => ev("a1", "2026-03-11T17:00:00Z", "ack", "RE: RFQ", { reply: "asked", note: "asks for the drawing", ...extra });
  assert.equal(lane(asked({ partNumbers: ["X1"] })), "waiting");
  assert.equal(lane(asked({ partNumbers: ["X2"] })), "needs-pricing");
  assert.equal(lane(asked({ to: ["someone.else@acme.example"] })), "needs-pricing");
  assert.equal(lane(asked({ to: [] })), "needs-pricing");
});

test("a front desk call after the email is the customer's latest word on a request with no price page", () => {
  const ask = ev("m1", "2026-03-10T17:00:00Z", "followup", "Clean and Pack.", { note: "asks for an update" });
  const chat = { id: "c1", company: "Acme", contact: "Pat", subject: "Clean and Pack", firstAt: "2026-03-13T18:00:00Z", lastAt: "2026-03-13T18:00:00Z", label: "Follow-up", note: "" };
  assert.equal(item(reconcile(board([], [ask], { chats: [chat], found: [ask] })), "mail:m1").lastCustomerRequest, "2026-03-13T18:00:00Z");
});

test("a request under another RFQ number keeps its own row even when the part is the same and the numbers are short", () => {
  const other = ev("m2", "2026-03-10T18:00:00Z", "rfq", "RFQ 78", { partNumbers: ["AB-1000"], rfqNumbers: ["78"], note: "asks for a quote" });
  const sent = kase("ACME-77", "2026-03-10T17:00:00Z", { reference: "RFQ 77", sent: "2026-03-11T17:00:00Z" });
  assert.equal(item(reconcile(board([sent], [other], { found: [other] })), "mail:m2").lane, "needs-pricing");
  const same = ev("m3", "2026-03-12T18:00:00Z", "question", "RFQ 77", { partNumbers: ["AB-1000"], rfqNumbers: ["77"], note: "asks about the quote" });
  assert.equal(item(reconcile(board([sent], [same], { found: [same] })), "mail:m3").mergedInto, "case:ACME-77");
});

test("another RFQ number is another request even when short; an unrelated quote settles no unreadable reply; a chase and its monitor entry share one row", () => {
  const base = [ev("m1", "2026-03-10T17:00:00Z", "rfq", "RFQ 77", { partNumbers: ["AB-1000"], rfqNumbers: ["77"] })];
  const reply = ev("a1", "2026-03-11T17:00:00Z", "ack", "RE: RFQ 78", { partNumbers: ["AB-1000"], rfqNumbers: ["78"], reply: "asked", note: "asks for the drawing" });
  assert.equal(item(reconcile(board([kase("ACME-77", "2026-03-10T17:00:00Z", { reference: "RFQ 77" })], [...base, reply]), { sourceIds: () => ["m1"] }), "case:ACME-77").lane, "needs-pricing");
  const ask = ev("m5", "2026-03-10T17:00:00Z", "rfq", "RFQ", { rfqNumbers: ["5001"], note: "asks for a quote" });
  const locked = ev("a5", "2026-03-11T17:00:00Z", "ack", "RE: RFQ", { rfqNumbers: ["5001"], reply: "unread", note: "sent encrypted" });
  const otherQuote = ev("q5", "2026-03-12T17:00:00Z", "quote-sent", "RE: RFQ", { rfqNumbers: ["5002"], note: "quotes $10.00 each" });
  assert.equal(item(reconcile(board([], [ask, locked, otherQuote], { found: [ask] })), "mail:m5").lane, "confirm");
  const chat = { id: "c1", company: "Acme", contact: "Pat", subject: "Valve job", firstAt: "2026-03-13T18:00:00Z", lastAt: "2026-03-13T18:00:00Z", label: "Follow-up", note: "", monitor: { reference: "RFQ 7001" } };
  const b = { ...board([], [], { chats: [chat] }), monitor: { withoutPage: [{ customer: "Acme Tooling Inc.", reference: "RFQ 7001", status: "waiting", pricing: true, lastActivityAt: "2026-03-12T17:00:00Z" }], owed: [], openAfterQuote: [] } };
  const result = reconcile(b);
  assert.ok(item(result, "chat:c1").lane);
  assert.equal(item(result, "monitor:Acme Tooling Inc.|RFQ 7001"), undefined);
});

test("by thread alone, a message from another sender at a shared mail domain keeps its own row", () => {
  const first = ev("m1", "2026-03-10T17:00:00Z", "rfq", "RFQ", { from: "pat@mail.example", customerDomain: "mail.example" });
  const stranger = ev("m2", "2026-03-12T17:00:00Z", "rfq", "RFQ", { from: "lee@mail.example", customerDomain: "mail.example", note: "asks for a quote" });
  const again = ev("m3", "2026-03-13T17:00:00Z", "followup", "RE: RFQ", { from: "pat@mail.example", customerDomain: "mail.example", note: "asks for an update" });
  const one = { ...kase("MAIL-1", "2026-03-10T17:00:00Z", { subject: "RFQ" }), customerRecord: { name: "Pat", emailDomains: ["mail.example"] } };
  const result = reconcile(board([one], [first, stranger, again], { found: [stranger, again] }), { sourceIds: () => ["m1"] });
  assert.equal(item(result, "mail:m2").lane, "needs-pricing");
  assert.equal(item(result, "mail:m3").mergedInto, "case:MAIL-1");
});

test("a sender tied in by subject alone is not one of the request's people, and a part is not an RFQ number on a request with no page", () => {
  const first = ev("m1", "2026-03-10T17:00:00Z", "rfq", "RFQ", { from: "pat@acme.example" });
  const second = ev("m2", "2026-03-11T17:00:00Z", "question", "RE: RFQ", { from: "lee@acme.example", note: "asks about a job" });
  const reply = ev("a1", "2026-03-12T17:00:00Z", "ack", "RE: RFQ", { to: ["lee@acme.example"], reply: "asked", note: "asks for the drawing" });
  assert.equal(item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z", { subject: "RFQ" })], [first, second, reply]), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-pricing");
  const ask = ev("m5", "2026-03-10T17:00:00Z", "rfq", "RFQ", { partNumbers: ["AB-1000"], rfqNumbers: ["5001"], note: "asks for a quote" });
  const mixed = ev("a5", "2026-03-11T17:00:00Z", "ack", "RE: RFQ", { partNumbers: ["5001"], reply: "asked", note: "asks for the drawing" });
  assert.equal(item(reconcile(board([], [ask, mixed], { found: [ask] })), "mail:m5").lane, "needs-pricing");
});

test("a follow-up naming one number of an RFQ range is the request's; a sent request takes no date from a thread-only price; a chase keeps its email link", () => {
  const range = kase("ACME-R", "2026-02-09T17:00:00Z", { reference: "RFQ 5120-5125", sent: "2026-02-10T17:00:00Z" });
  const events = [ev("m1", "2026-02-09T17:00:00Z", "rfq", "RFQ 5120-5125", { partNumbers: ["AB-1000"] }), ev("m2", "2026-03-02T17:00:00Z", "followup", "Other subject", { partNumbers: ["AB-1000"], rfqNumbers: ["5120"], note: "asks about the quote" })];
  assert.equal(item(reconcile(board([range], events), { sourceIds: () => ["m1"] }), "case:ACME-R").lane, "needs-follow-up");
  const undated = { ...kase("ACME-1", "2026-01-01T17:00:00Z", { sent: "2026-01-05T17:00:00Z", subject: "Need quote" }), lastSentAt: null };
  const stray = [ev("m1", "2026-01-01T17:00:00Z", "rfq", "Need quote"), ev("q1", "2026-01-06T17:00:00Z", "quote-sent", "Re: Need quote", { note: "sends a quote" })];
  assert.equal(item(reconcile(board([undated], stray), { sourceIds: () => ["m1"] }), "case:ACME-1").lastPriceSent, null);
  const chat = { id: "c1", company: "Acme", contact: "Pat", subject: "Valve job", firstAt: "2026-03-13T18:00:00Z", lastAt: "2026-03-13T18:00:00Z", label: "Follow-up", note: "", email: { link } };
  assert.equal(item(reconcile(board([], [], { chats: [chat] })), "chat:c1").link, link);
});

test("on a request with no price page: a reply naming another part under the same RFQ moves nothing, and a front desk call after the price is owed an answer", () => {
  const ask = ev("m5", "2026-03-10T17:00:00Z", "rfq", "RFQ", { partNumbers: ["X1"], rfqNumbers: ["5001"], note: "asks for a quote" });
  const other = ev("a5", "2026-03-11T17:00:00Z", "ack", "RE: RFQ", { partNumbers: ["X2"], rfqNumbers: ["5001"], reply: "asked", note: "asks for the drawing" });
  assert.equal(item(reconcile(board([], [ask, other], { found: [ask] })), "mail:m5").lane, "needs-pricing");
  const first = ev("m1", "2026-03-10T17:00:00Z", "rfq", "Clean and Pack.", { note: "asks for a quote" });
  const quote = ev("q1", "2026-03-11T17:00:00Z", "quote-sent", "RE: Clean and Pack", { note: "quotes $10.00 each" });
  const chat = (at) => ({ id: "c1", company: "Acme", contact: "Pat", subject: "Clean and Pack", firstAt: at, lastAt: at, label: "Follow-up", note: "" });
  assert.equal(item(reconcile(board([], [first, quote], { chats: [chat("2026-03-13T18:00:00Z")], found: [first] })), "mail:m1").lane, "needs-follow-up");
  assert.equal(item(reconcile(board([], [first, quote], { chats: [chat("2026-03-10T18:00:00Z")], found: [first] })), "mail:m1").lane, "confirm");
});

test("on a request with a price page: a reply or quote naming only another part under its RFQ number is not its own, and a call on the request is on no mail row", () => {
  const ask = ev("m1", "2026-03-10T17:00:00Z", "rfq", "RFQ 5001", { partNumbers: ["X1"], rfqNumbers: ["5001"] });
  const other = ev("a1", "2026-03-11T17:00:00Z", "ack", "RE: RFQ 5001", { partNumbers: ["X2"], rfqNumbers: ["5001"], reply: "asked", note: "asks for the drawing" });
  assert.equal(item(reconcile(board([kase("ACME-1", "2026-03-10T17:00:00Z", { parts: ["X1"], reference: "RFQ 5001" })], [ask, other]), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-pricing");
  const range = kase("ACME-R", "2026-03-01T17:00:00Z", { reference: "RFQ 5120-5125", sent: "2026-03-02T17:00:00Z" });
  const events = [ev("r1", "2026-03-01T17:00:00Z", "rfq", "RFQ 5120-5125", { partNumbers: ["AB-1000"] }),
    ev("r2", "2026-03-05T17:00:00Z", "question", "Question", { partNumbers: ["AB-1000"], rfqNumbers: ["5120"], note: "asks whether the quote covers every step" }),
    ev("r3", "2026-03-06T17:00:00Z", "quote-sent", "Quote", { partNumbers: ["CD-2000"], rfqNumbers: ["5120"], note: "quotes $10.00 each" })];
  assert.equal(item(reconcile(board([range], events), { sourceIds: () => ["r1"] }), "case:ACME-R").lane, "needs-follow-up");
  const first = ev("c1", "2026-03-10T17:00:00Z", "rfq", "Valve job", { partNumbers: ["AB-1000"] });
  const extra = ev("c2", "2026-03-12T17:00:00Z", "rfq", "RE: Valve job", { partNumbers: ["AB-1000", "ZZ-9000"], note: "adds a part" });
  const chat = { id: "c1", company: "Acme", contact: "Pat", subject: "Valve job", firstAt: "2026-03-13T18:00:00Z", lastAt: "2026-03-13T18:00:00Z", label: "Follow-up", note: "" };
  const result = reconcile(board([kase("ACME-V", "2026-03-10T17:00:00Z", { subject: "Valve job" })], [first, extra], { chats: [chat], found: [extra] }), { sourceIds: () => ["c1"] });
  assert.equal(item(result, "chat:c1").mergedInto, "case:ACME-V");
  assert.equal(item(result, "mail:c2").lane, "needs-pricing");
  assert.deepEqual(item(result, "mail:c2").reminders.filter((r) => r.source === "front desk chat"), []);
});

test("a later ask saved on the request is the customer's word; on a request with no price page only one still to be priced waits on the customer", () => {
  const sent = { ...kase("ACME-1", "2026-03-01T17:00:00Z", { sent: "2026-03-02T17:00:00Z" }), chasedAt: "2026-03-15T17:00:00Z" };
  assert.equal(item(reconcile(board([sent], [ev("m1", "2026-03-01T17:00:00Z", "rfq", "RFQ")]), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-follow-up");
  const question = ev("m5", "2026-03-10T17:00:00Z", "question", "Quote question", { note: "asks whether the quote covers every step" });
  const reply = ev("a5", "2026-03-11T17:00:00Z", "ack", "RE: Quote question", { reply: "asked", note: "asks which revision" });
  assert.equal(item(reconcile(board([], [question, reply], { found: [question] })), "mail:m5").lane, "needs-follow-up");
});

test("the same part asked for again after a price is decided or sent keeps its own row; an unreadable answer to a question after the quote goes to confirm", () => {
  const first = ev("m1", "2026-03-01T17:00:00Z", "rfq", "RFQ", { partNumbers: ["AB-1000"] });
  const again = ev("m2", "2026-03-12T17:00:00Z", "rfq", "New order quantity", { partNumbers: ["AB-1000"], note: "asks for a quote at a new quantity" });
  const sent = kase("ACME-1", "2026-03-01T17:00:00Z", { sent: "2026-03-02T17:00:00Z" });
  const after = reconcile(board([sent], [first, again], { found: [again] }), { sourceIds: () => ["m1"] });
  assert.equal(item(after, "mail:m2").lane, "needs-pricing");
  const open = reconcile(board([kase("ACME-1", "2026-03-01T17:00:00Z")], [first, again], { found: [again] }), { sourceIds: () => ["m1"] });
  assert.equal(item(open, "mail:m2").mergedInto, "case:ACME-1");
  const question = ev("m3", "2026-03-05T17:00:00Z", "question", "RE: RFQ", { partNumbers: ["AB-1000"], note: "asks whether the quote covers every step" });
  const locked = ev("a3", "2026-03-06T17:00:00Z", "ack", "RE: RFQ", { partNumbers: ["AB-1000"], reply: "unread", note: "sent encrypted" });
  assert.equal(item(reconcile(board([sent], [first, question, locked]), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "confirm");
  const more = ev("m4", "2026-03-08T17:00:00Z", "followup", "RE: RFQ", { partNumbers: ["AB-1000"], note: "asks again" });
  assert.equal(item(reconcile(board([sent], [first, question, locked, more]), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-follow-up");
});

test("on a request under a range of RFQ numbers, a quote naming one number and no part does not answer a question about another", () => {
  const range = kase("ACME-R", "2026-03-01T17:00:00Z", { reference: "RFQ 5120-5125", sent: "2026-03-02T17:00:00Z" });
  const events = [ev("r1", "2026-03-01T17:00:00Z", "rfq", "RFQ 5120-5125", { partNumbers: ["AB-1000"] }),
    ev("r2", "2026-03-03T17:00:00Z", "question", "Question", { partNumbers: ["AB-1000"], rfqNumbers: ["5125"], note: "asks whether the quote covers every step" }),
    ev("r3", "2026-03-04T17:00:00Z", "quote-sent", "Quote", { partNumbers: [], rfqNumbers: ["5120"], note: "quotes $10.00 each" })];
  assert.equal(item(reconcile(board([range], events), { sourceIds: () => ["r1"] }), "case:ACME-R").lane, "needs-follow-up");
  const single = kase("ACME-S", "2026-03-01T17:00:00Z", { reference: "RFQ 5120", sent: "2026-03-02T17:00:00Z" });
  const plain = [ev("s1", "2026-03-01T17:00:00Z", "rfq", "RFQ 5120", { partNumbers: ["AB-1000"] }), ev("s2", "2026-03-03T17:00:00Z", "question", "Question", { partNumbers: ["AB-1000"], rfqNumbers: ["5120"], note: "asks about the quote" }), ev("s3", "2026-03-04T17:00:00Z", "quote-sent", "Quote", { partNumbers: [], rfqNumbers: ["5120"], note: "quotes $10.00 each" })];
  assert.equal(item(reconcile(board([single], plain), { sourceIds: () => ["s1"] }), "case:ACME-S").lane, "sent");
});

test("the board's last-sent date does not answer a question when it is a quote for another part under the same RFQ number", () => {
  const sent = { ...kase("ACME-1", "2026-03-01T17:00:00Z", { parts: ["AA-1000"], reference: "RFQ 5001", sent: "2026-03-02T17:00:00Z" }), lastSentAt: "2026-03-06T17:00:00.000Z" };
  const events = [ev("m1", "2026-03-01T17:00:00Z", "rfq", "RFQ 5001", { partNumbers: ["AA-1000"], rfqNumbers: ["5001"] }),
    ev("m2", "2026-03-05T17:00:00Z", "question", "RE: RFQ 5001", { partNumbers: ["AA-1000"], rfqNumbers: ["5001"], note: "asks whether the quote covers every step" }),
    ev("q2", "2026-03-06T17:00:00Z", "quote-sent", "RFQ 5001", { partNumbers: ["BB-2000"], rfqNumbers: ["5001"], note: "quotes $10.00 each" })];
  assert.equal(item(reconcile(board([sent], events), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "needs-follow-up");
  const own = events.map((event) => (event.id === "q2" ? { ...event, partNumbers: ["AA-1000"] } : event));
  assert.equal(item(reconcile(board([sent], own), { sourceIds: () => ["m1"] }), "case:ACME-1").lane, "sent");
});

test("on a request with two parts, a later quote for one part leaves a question about the other unanswered", () => {
  const sent = { ...kase("ACME-2", "2026-03-01T17:00:00Z", { parts: ["AA-1000", "BB-2000"], reference: "RFQ 5001", sent: "2026-03-02T17:00:00Z" }), lastSentAt: "2026-03-06T17:00:00.000Z" };
  const events = [ev("m1", "2026-03-01T17:00:00Z", "rfq", "RFQ 5001", { partNumbers: ["AA-1000", "BB-2000"], rfqNumbers: ["5001"] }),
    ev("m2", "2026-03-05T17:00:00Z", "question", "RE: RFQ 5001", { partNumbers: ["BB-2000"], rfqNumbers: ["5001"], note: "asks for revised pricing" }),
    ev("q2", "2026-03-06T17:00:00Z", "quote-sent", "RFQ 5001", { partNumbers: ["AA-1000"], rfqNumbers: ["5001"], note: "quotes $10.00 each" })];
  assert.equal(item(reconcile(board([sent], events), { sourceIds: () => ["m1"] }), "case:ACME-2").lane, "needs-follow-up");
  const answered = events.map((event) => (event.id === "q2" ? { ...event, partNumbers: ["BB-2000 Rev A"] } : event));
  assert.equal(item(reconcile(board([sent], answered), { sourceIds: () => ["m1"] }), "case:ACME-2").lane, "sent");
});
