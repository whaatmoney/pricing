import test from "node:test";
import assert from "node:assert/strict";
import { boardLanes, renderLanes } from "../../bot/lib/lanes-page.js";
import { useOrg } from "../../bot/lib/org.js";

// Made-up companies, people and numbers throughout.
const link = "https://outlook.office365.com/owa/?ItemID=x";
const ev = (id, at, kind, subject, extra = {}) => ({ id, itemId: null, at, kind, subject, customerDomain: "acme.example", from: kind === "quote-sent" || kind === "ack" ? "pat@shop.example" : "buyer@acme.example", to: kind === "quote-sent" || kind === "ack" ? ["buyer@acme.example"] : [], partNumbers: [], rfqNumbers: [], note: "", link, ...extra });
const kase = (caseId, askedAt, { sent = null, parts = [`${caseId}-PART`], customer = "Acme Tooling Inc." } = {}) => ({
  caseId, customer, customerRecord: { name: customer, emailDomains: ["acme.example"] }, reference: "", monitorReference: null, askedAt, page: null,
  open: !sent, tone: sent ? "ok" : "warn", state: sent ? "Quote sent (per mail check)" : "Waiting on you", reopened: false, lastSentAt: sent, dueDate: null,
  lines: parts.map((partNumber, index) => ({ lineId: `L${index + 1}`, partNumber, quantity: 5, suggested: 10, decided: null })), partNumbers: parts,
  progress: [{ key: "sent", done: Boolean(sent), at: sent }], email: { subject: null }, feedback: [],
});
const board = (cases, events) => ({ generatedAt: "2026-03-20T20:00:00Z", cases, mailPlacements: events.map((event) => ({ event, place: "found" })), mailFound: [], chasing: { unmatched: [] }, triage: {}, monitor: null, claudeMail: null, lastSync: null, history: [], codeVersion: "abc1234" });
// One request per list: each has its own thread ("T-<id>") and part number.
const thread = (id, at, more = []) => [ev(`${id}-ask`, at, "rfq", `T-${id}`, { partNumbers: [`${id}-PART`] }), ...more.map(([kind, when, extra]) => ev(`${id}-${kind}-${when}`, when, kind, `RE: T-${id}`, { partNumbers: [`${id}-PART`], ...extra }))];
const world = () => {
  const events = [
    ...thread("PRICE", "2026-03-10T17:00:00Z", [["ack", "2026-03-10T18:00:00Z", { reply: "receipt", note: "says the request was received" }]]),
    ...thread("PLAIN", "2026-03-12T17:00:00Z", [["ack", "2026-03-12T18:00:00Z", { note: "replies without a price" }]]),
    ...thread("WAIT", "2026-03-11T17:00:00Z", [["ack", "2026-03-12T17:00:00Z", { reply: "asked", note: "asks for the drawing" }]]),
    ...thread("BACK", "2026-03-11T17:00:00Z", [["ack", "2026-03-12T17:00:00Z", { reply: "asked", note: "asks for the drawing" }], ["question", "2026-03-13T17:00:00Z", { note: "sends the drawing" }]]),
    ...thread("LOCKED", "2026-03-11T17:00:00Z", [["ack", "2026-03-12T17:00:00Z", { reply: "unread", note: "sent encrypted, not opened" }]]),
    ...thread("CHASE", "2026-03-01T17:00:00Z", [["quote-sent", "2026-03-02T17:00:00Z", { note: "quotes $12.00 each" }], ["question", "2026-03-05T17:00:00Z", { note: "asks whether the quote covers every step" }]]),
    ...thread("DONE", "2026-03-01T17:00:00Z", [["quote-sent", "2026-03-03T17:00:00Z", { note: "quotes $9.50 each" }]]),
    ...thread("OLD", "2026-01-05T17:00:00Z"),
  ];
  const cases = [kase("PRICE", "2026-03-10T17:00:00Z"), kase("PLAIN", "2026-03-12T17:00:00Z"), kase("WAIT", "2026-03-11T17:00:00Z"), kase("BACK", "2026-03-11T17:00:00Z"), kase("LOCKED", "2026-03-11T17:00:00Z"),
    kase("CHASE", "2026-03-01T17:00:00Z", { sent: "2026-03-02T17:00:00Z" }), kase("DONE", "2026-03-01T17:00:00Z", { sent: "2026-03-03T17:00:00Z" }), kase("OLD", "2026-01-05T17:00:00Z")];
  return board(cases, events);
};
const where = (groups) => Object.fromEntries(Object.entries(groups).flatMap(([lane, items]) => items.map((item) => [item.caseId, lane])));
const tab = (html, key) => html.split(`<div class="pv-tab" data-tab="${key}"`)[1].split('<div class="pv-tab"')[0];

test("every request sits in exactly one list, and nothing leaves the page", () => {
  useOrg({ domain: "shop.example" });
  const { groups } = boardLanes(world());
  assert.deepEqual(where(groups), { PRICE: "needs-pricing", PLAIN: "needs-pricing", BACK: "needs-pricing", WAIT: "waiting", LOCKED: "confirm", CHASE: "needs-follow-up", DONE: "sent", OLD: "needs-pricing" });
  const html = renderLanes(world());
  for (const id of ["PRICE", "PLAIN", "BACK", "WAIT", "LOCKED", "CHASE", "DONE", "OLD"]) assert.equal(html.split(`id="case-${id}"`).length, 2, `${id} is on the page once`);
});

test("age never moves a request: one asked months ago with no quote is still in Needs a price", () => {
  useOrg({ domain: "shop.example" });
  const html = renderLanes(world());
  assert.ok(tab(html, "needs-pricing").includes('id="case-OLD"'));
  assert.ok(!html.includes("Older than"));
});

test("a row says what our reply without a price did, and only when the mail check said", () => {
  useOrg({ domain: "shop.example" });
  const html = renderLanes(world());
  const rowOf = (id) => html.split(`id="case-${id}"`)[1].split('<tr class="pv-detail"')[0];
  assert.match(rowOf("PRICE"), /Acknowledged 8 days ago/);
  assert.match(rowOf("PLAIN"), /We replied Mar 12/, "a reply with no label is shown, and sorted nowhere");
  assert.match(rowOf("BACK"), /Customer answered Mar 13/);
  assert.match(rowOf("LOCKED"), /Reply could not be read/);
  assert.ok(tab(html, "waiting").includes('id="case-WAIT"'));
  assert.match(tab(html, "waiting"), /asks for the drawing/);
  assert.ok(tab(html, "confirm").includes('id="case-LOCKED"'), "a reply nobody could read is to confirm, never sent");
});

test("the page carries the board's own warnings, its refresh check and the links to the other pages", () => {
  useOrg({ domain: "shop.example" });
  const stale = { ...world(), claudeMail: { stale: true, cutoff: "2026-03-18T20:00:00Z", failed: [], run: null } };
  const html = renderLanes(stale);
  assert.match(html, /<div class="status alert">[^<]*mail check last reached/);
  assert.match(html, /<span class="pill alert">Needs attention<\/span>/);
  assert.match(html, /id="board-stale"/);
  assert.match(html, /document\.getElementById\("board-stale"\)/);
  assert.match(html, /<a href="CLAUDE-DECISIONS-CARDS\.html">Card view<\/a>/);
  assert.match(html, /board code abc1234/);
  assert.match(renderLanes(world()), /<span class="pill warn">5 waiting on us<\/span>/);
});

test("text from a customer or an email never becomes markup", () => {
  useOrg({ domain: "shop.example" });
  const b = world();
  b.cases[0].customer = 'Acme <img src=x onerror="alert(1)">';
  b.mailPlacements[0].event.subject = "<script>alert(2)</script>";
  b.mailPlacements[1].event.note = '"><script>alert(3)</script>';
  const html = renderLanes(b);
  assert.ok(!html.includes("<img src=x"));
  assert.ok(!html.includes("<script>alert("));
  assert.ok(html.includes("Acme &lt;img src=x"));
});

test("a due date is its own calendar day, and late only once that day is over where the board is read", () => {
  useOrg({ domain: "shop.example" });
  const b = { ...world(), generatedAt: "2026-03-21T03:00:00Z", refreshSchedule: { timeZone: "America/Los_Angeles" } };
  b.cases[0].dueDate = "2026-03-20";
  const rowOf = (html) => html.split('id="case-PRICE"')[0].split("<tr").at(-1) + html.split('id="case-PRICE"')[1].split('<tr class="pv-detail"')[0];
  const sameDay = rowOf(renderLanes(b));
  assert.match(sameDay, /Mar 20/);
  assert.ok(!sameDay.includes("past due"), "8 PM on the due date in Los Angeles is not late");
  assert.match(rowOf(renderLanes({ ...b, generatedAt: "2026-03-21T16:00:00Z" })), /past due/);
});

test("a Done mark belongs to what the viewer saw: new customer word on the request gives a fresh mark", () => {
  useOrg({ domain: "shop.example" });
  const key = (html) => html.split('id="case-DONE"')[1].match(/data-done-key="([^"]+)"/)[1];
  const before = key(renderLanes(world()));
  const b = world();
  b.mailPlacements.push({ event: ev("DONE-question-late", "2026-03-18T17:00:00Z", "question", "RE: T-DONE", { partNumbers: ["DONE-PART"], note: "asks about the quote" }), place: "found" });
  assert.notEqual(key(renderLanes(b)), before);
});

test("a record with pieces missing is still drawn", () => {
  useOrg({ domain: "shop.example" });
  const b = world();
  b.cases.push({ caseId: "BARE", customer: "Acme Tooling Inc.", open: true });
  assert.ok(renderLanes(b).includes('id="case-BARE"'));
});

test("a board whose only unpriced request is an old one never says nothing is waiting", () => {
  useOrg({ domain: "shop.example" });
  const b = world();
  b.cases = b.cases.filter((k) => k.caseId === "OLD");
  b.mailPlacements = b.mailPlacements.filter(({ event }) => event.id.startsWith("OLD"));
  assert.match(renderLanes(b), /<span class="pill warn">1 waiting on us<\/span>/);
});

test("a request the mail check linked no email to still gets its Open RFQ email button from the board's own link", () => {
  useOrg({ domain: "shop.example" });
  const b = world();
  b.mailPlacements = b.mailPlacements.filter(({ event }) => !event.id.startsWith("PRICE"));
  b.cases.find((k) => k.caseId === "PRICE").rfqLink = "https://mail.example/open/price-rfq";
  const html = renderLanes(b);
  const row = html.split('id="case-PRICE"')[1].split('<tr class="pv-row')[0];
  assert.match(row, /href="https:\/\/mail\.example\/open\/price-rfq"[^>]*>Open RFQ email/);
});

test("a decided line under the lot minimum shows the lot charge as its total", () => {
  useOrg({ domain: "shop.example" });
  const b = world();
  b.cases.find((k) => k.caseId === "DONE").lines[0].decided = { choice: "approve", unitPrice: 10, quantity: 5, extended: 50, lotCharge: 100, decidedBy: "Pat", decidedAt: "2026-03-03T17:00:00Z" };
  const row = renderLanes(b).split('id="case-DONE"')[1].split('<tr class="pv-row')[0];
  assert.match(row, /\$100\.00<span class="note">lot minimum<\/span>/);
  assert.ok(!row.includes("$50.00"));
});

test("a line sent back for correction says so on the row, with who asked and why", () => {
  useOrg({ domain: "shop.example" });
  const b = world();
  b.cases.find((k) => k.caseId === "PRICE").lines[0].decided = { choice: "correction", decidedBy: "Pat", decidedAt: "2026-03-11T17:00:00Z", note: "wrong finish <b>" };
  const row = renderLanes(b).split('id="case-PRICE"')[1].split('<tr class="pv-row')[0];
  assert.match(row, /<span class="chip warn">Correction requested<\/span>/);
  assert.match(row, /Correction requested on [^<]* by Pat[^<]*: wrong finish &lt;b&gt; Rebuild before pricing\./);
});

test("each list can be sorted by its columns and every row can be pinned, with a value to sort by on each sortable cell", () => {
  useOrg({ domain: "shop.example" });
  const html = renderLanes(world());
  const list = tab(html, "needs-pricing");
  assert.match(list, /<th class="c-who" aria-sort="none"><button type="button" class="pv-sort" data-col="c-who"/);
  assert.match(list, /<th class="c-wait" aria-sort="none"><button type="button" class="pv-sort" data-col="c-wait"/);
  assert.ok(!/<th class="c-mid"[^>]*><button/.test(list));
  const row = list.split('id="case-PRICE"')[1].split('<tr class="pv-detail"')[0];
  assert.match(row, /<td data-v="acme[^"]*">/);
  assert.match(row, /<td data-v="\d+" class="date">/);
  assert.match(row, /<button type="button" class="pv-pin" aria-pressed="false"/);
  assert.equal((html.match(/class="pv-pin"/g) || []).length, (html.match(/<tr class="pv-row/g) || []).length);
  assert.match(html, /qpc-board-rows-pins/);
});

test("on a narrow screen, where the headings are hidden, each list has a sort picker with the same choices", () => {
  useOrg({ domain: "shop.example" });
  const list = tab(renderLanes(world()), "needs-pricing");
  assert.match(list, /<select class="pv-sortsel" data-lane="needs-pricing"><option value="">The board's order<\/option><option value="c-who\|1">/);
  assert.ok(!list.includes('value="c-mid|1"'));
});

test("a customer name with a dollar sign sorts by the name as written", () => {
  useOrg({ domain: "shop.example" });
  const b = world();
  b.cases.find((k) => k.caseId === "PRICE").customer = "Cash $$ & Carry $` Co";
  const row = tab(renderLanes(b), "needs-pricing").split('id="case-PRICE"')[1];
  assert.match(row, /<td data-v="cash \$\$ &amp; carry \$` co">/);
});
