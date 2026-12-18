// The board's front page: one row per request, in lists by who owes the next
// step. It reads the built board and the read-only second pass (reconcile.js)
// and changes no case, decision or stored message. The card layout it replaced
// is still written beside it (CARDS_FILE), one click away.
//
// Lists: needs a price, waiting on the customer, needs a follow-up, confirm,
// sent, and everything else (order and support, protected, withdrawn, set
// aside). Age never moves a request (owner's choice). Nothing is closed here: a row only ever sits in
// a list, and every request the board holds is in exactly one of them.
import fs from "node:fs";
import path from "node:path";
import { ICON, STYLE } from "./design.js";
import { escapeHtml } from "./render.js";
import { BOARD_STYLE, CARDS_FILE, SENT_FILE, boardAlerts, claudeRunLine, freshFooter, staleScript } from "./board.js";
import { reconcile } from "./reconcile.js";
import { pageParts } from "./page.js";
import { ownDomain } from "./org.js";

// The Sent list holds this many days; the Sent quotes page keeps every one.
export const SENT_DAYS = 30;

const esc = (value) => escapeHtml(value);
const by = (fn) => (a, b) => String(fn(a) || "").localeCompare(String(fn(b) || ""));
const short = (text, n) => { const t = String(text || "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const subject = (text) => String(text || "").replace(/^(\s*(\[external\]|external:|re:|fw:|fwd:)\s*)+/i, "").trim();
const usd = (n) => (typeof n === "number" ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—");
const AMOUNT = /\$\s?\d[\d,]*(?:\.\d+)?/;
const PRICE = /\$\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:\/\s?(?:ea|each|pc|piece|lot|unit)\b|each\b|ea\b|per (?:piece|each|lot|part)\b))?/gi;
const bold = (text) => esc(text).replace(/\$\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:\/\s?|per |each|ea\b)[a-z]*)?/gi, (m) => `<b>${m}</b>`);
const FLAG = (flag) => String(flag).replace(/^(\d+) requests share this email subject$/, "$1 requests in this one email thread").replace(/^a line has no quantity$/, "Quantity missing on a line").replace(/^may be withdrawn$/, "Customer may have withdrawn this").replace(/^may be order work$/, "May be about an order, not a price").replace(/^correction requested$/, "Correction requested");
const KIND = { rfq: "Request", followup: "Customer chase", question: "Customer question", "quote-sent": "Our price", ack: "Our reply", secure: "Protected message", other: "Message" };
const BASIS = { quote: ["ok", "Our previous quote"], po: ["ok", "Accepted order"], other: ["warn", "Other history"], method: ["muted", "Calculator, no price history"] };
// The pricing step's own terms, in plain words, wherever a person reads them.
const PLAIN = [[/\bEnvelope L x W x H\b/gi, "the part's size (L × W × H)"], [/\bdrawing envelope\b/gi, "drawing size"], [/\benvelope\b/gi, "size"], [/\bthe Price Lab chain is blocked\b/gi, "the calculator could not price it"], [/\bPrice Lab chain\b/gi, "calculator"], [/\bSQ2\b/g, "size price"], [/\bSQ3\b/g, "labor price"], [/\bSQ5\b/g, "balanced price"], [/\s*The method alone gives —\./g, ""], [/\bThe method alone gives\b/g, "The calculator alone gives"], [/\b1 EA\b/g, "1 piece"], [/\b(\d+) EA\b/g, "$1 pieces"], [/; see the missing facts\b/g, ""]];
const plainWords = (text) => PLAIN.reduce((out, [from, to]) => out.replace(from, to), String(text ?? ""));

const ACT = new Set(["needs-pricing", "waiting", "needs-follow-up"]);
const MAIN = { waiting: "rfq", "needs-pricing": "rfq", "needs-follow-up": "reply", confirm: "quote", sent: "quote" };
const C = { who: ["Customer · request", "c-who"], due: ["Due", "c-due"], wait: ["Waiting", "c-wait"], chased: ["Chased", "c-chased"], quote: ["Sent · by · to", "c-quote"], asked: ["Asked", "c-date"], last: ["Last", "c-date"] };
const COLS = {
  "needs-pricing": [C.who, ["Parts", "c-mid"], C.due, C.wait, C.chased],
  waiting: [C.who, ["What we asked for", "c-mid"], C.due, C.wait, ["Asked by", "c-by"]],
  "needs-follow-up": [C.who, ["What the customer needs", "c-mid"], C.due, C.wait, ["Quote sent", "c-quote"]],
  confirm: [C.who, ["Price seen in the email", "c-mid"], C.asked, C.quote],
  sent: [C.who, ["Price in the email", "c-mid"], C.asked, C.quote],
};
// Columns a viewer can sort a list by. The text column in the middle is not one.
const SORTABLE = new Set(["c-who", "c-due", "c-wait", "c-chased", "c-by", "c-quote", "c-date"]);
const DEFAULT_COLS = [C.who, ["What it is", "c-mid"], C.last];
// Built when a page is rendered: this module and board.js import each other.
const tabsOf = () => [
  ["needs-pricing", "Needs a price", "No price from us yet. Past due first, then the most chased."],
  ["waiting", "Waiting on customer", "We asked the customer for something and no answer has come in. Longest wait first."],
  ["needs-follow-up", "Needs a follow-up", "The customer is waiting on an answer. Longest wait first."],
  ["confirm", "Confirm", "A price from us was seen in the request's email thread, or a reply went out that could not be read. If it covered everything, mark it done."],
  ["sent", "Sent", `Quotes sent in the last ${SENT_DAYS} days, newest first. The Sent quotes page keeps every one.`],
];
const moreOf = () => [["order-support", "Order and support, not pricing"], ["protected", "Protected messages"], ["withdrawn", "Withdrawn by the customer"], ["set-aside", "Set aside"]];

// The request's own record, for the mail it was built from and its working.
const recordOf = (outputsDir, kase) => { try { return JSON.parse(fs.readFileSync(path.join(outputsDir, kase.page.replace(/\.html$/, ".json")), "utf8")); } catch { return null; } };

// The lists themselves, apart from the page, so a test or a count can read them.
export function boardLanes(board, { outputsDir = null, now = new Date(board.generatedAt) } = {}) {
  const sourceIds = (kase) => (outputsDir && kase.page ? recordOf(outputsDir, kase)?.rfq?.sourceMessageIds || [] : []);
  const result = reconcile(board, { sourceIds, now });
  const groups = {};
  for (const item of result.items.filter((entry) => entry.lane)) (groups[item.lane] ||= []).push(item);
  const sentCut = new Date(now.getTime() - SENT_DAYS * 86400e3).toISOString();
  const sentAll = groups.sent || [];
  // Only a request with a dated quote can leave for the Sent quotes page, which
  // lists requests. Anything else answered (a front desk chase) stays here.
  groups.sent = sentAll.filter((item) => item.type !== "request" || !item.lastPriceSent || item.lastPriceSent >= sentCut);
  const ackAge = (item) => (item.reply?.firstReceipt ? now.getTime() - Date.parse(item.reply.firstReceipt.at) : 0);
  const urgency = (a, b) => (a.due ? 0 : 1) - (b.due ? 0 : 1) || String(a.due || "").localeCompare(String(b.due || "")) || (b.reminders?.length || 0) - (a.reminders?.length || 0) || ackAge(b) - ackAge(a) || String(a.asked || a.lastCustomerRequest || "").localeCompare(String(b.asked || b.lastCustomerRequest || "")) || String(a.key).localeCompare(String(b.key));
  (groups["needs-pricing"] ||= []).sort(urgency);
  (groups.waiting ||= []).sort((a, b) => by((item) => item.reply?.last?.at)(a, b) || by((item) => item.key)(a, b));
  (groups["needs-follow-up"] ||= []).sort((a, b) => by((item) => item.lastCustomerRequest)(a, b) || by((item) => item.key)(a, b));
  (groups.confirm ||= []).sort((a, b) => by((item) => item.asked)(b, a) || by((item) => item.key)(a, b));
  groups.sent.sort((a, b) => by((item) => item.lastPriceSent || item.lastCustomerRequest || item.asked)(b, a) || by((item) => item.key)(a, b));
  return { result, groups, sentTotal: sentAll.length };
}

export function renderLanes(board, { badge = null, outputsDir = null, approvers = [] } = {}) {
  const now = new Date(board.generatedAt);
  const zone = board.refreshSchedule?.timeZone || undefined;
  const { groups, sentTotal } = boardLanes(board, { outputsDir, now });
  const events = new Map((board.mailPlacements || []).map(({ event }) => [event.id, event]));
  const cases = new Map(board.cases.map((kase) => [kase.caseId, kase]));
  const own = ownDomain();

  // A date with no time ("2026-03-20") is that calendar day wherever the board
  // is read; a time is shown in the board's own time zone.
  const dateOnly = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
  const day = (iso) => { if (!iso) return ""; const at = new Date(dateOnly(iso) ? `${iso}T12:00:00Z` : iso); return Number.isNaN(at.getTime()) ? String(iso) : at.toLocaleDateString("en-US", { timeZone: dateOnly(iso) ? "UTC" : zone, month: "short", day: "numeric" }); };
  const today = now.toLocaleDateString("en-CA", { timeZone: zone });
  const stamp = (iso) => (!iso || Number.isNaN(Date.parse(iso)) ? "" : new Date(iso).toLocaleString("en-US", { timeZone: zone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
  // Our own senders by mailbox name; anyone outside by their address.
  const person = (address) => { const [local, domain] = String(address || "").toLowerCase().split("@"); if (!local) return ""; if (!own || domain !== own) return String(address).toLowerCase(); const known = (approvers || []).find((name) => local.startsWith(String(name).toLowerCase())); return ({ frontdesk: "Front desk", sales: "Sales" })[local] || known || local.replace(/^[a-z]/, (c) => c.toUpperCase()); };
  const workDays = (iso) => { if (!iso) return null; let count = 0; for (let t = Date.parse(iso) + 86400e3; t <= now.getTime(); t += 86400e3) { const w = new Date(t).toLocaleDateString("en-US", { timeZone: zone, weekday: "short" }); if (w !== "Sat" && w !== "Sun") count++; } return count; };
  const dueDay = (item) => (!item.due ? null : dateOnly(item.due) ? item.due : Number.isNaN(Date.parse(item.due)) ? null : new Date(item.due).toLocaleDateString("en-CA", { timeZone: zone }));
  const overdue = (item) => { const due = dueDay(item); return Boolean(due) && due < today; };
  const quotesOf = (item) => (item.quoteMessageIds || []).map((id) => events.get(id)).filter(Boolean).sort(by((e) => e.at));
  const decidedLines = (kase) => (kase?.lines || []).filter((line) => line.decided && line.decided.choice !== "correction");

  // Prices actually decided or sent, in the board's own lines table.
  const priceTable = (kase) => {
    const lines = decidedLines(kase);
    if (!lines.length) return "";
    const rows = lines.slice(0, 6).map((line, index) => { const d = line.decided, qty = d.quantity ?? line.quantity; // A line under the lot minimum is charged the minimum, not the multiplication.
      const lot = d.lotCharge ?? (line.lotCharge != null && d.unitPrice === line.suggested ? line.lotCharge : null);
      const total = lot ?? d.extended ?? (typeof qty === "number" && typeof d.unitPrice === "number" ? Math.round(d.unitPrice * qty * 100) / 100 : null);
      return `<tr><td class="pn">${index > 0 && lines[index - 1].partNumber === line.partNumber ? "" : esc(line.partNumber)}</td><td class="num">${esc(qty ?? "")}</td><td class="num strong">${usd(d.unitPrice)}</td><td class="num">${usd(total)}${lot != null ? '<span class="note">lot minimum</span>' : ""}</td><td class="from"><span class="chip ok">${ICON.check}${esc(d.decidedBy || "decided")} ${esc(day(d.decidedAt))}</span></td></tr>`; }).join("");
    const more = lines.length > 6 ? `<tr class="more"><td colspan="5">+ ${lines.length - 6} more line${lines.length - 6 === 1 ? "" : "s"} on the price page</td></tr>` : "";
    return `<div class="scroll"><table class="lines"><colgroup><col class="c-part"><col class="c-qty"><col class="c-unit"><col class="c-total"><col class="c-from"></colgroup><thead><tr><th>Part</th><th class="num">Qty</th><th class="num">Unit</th><th class="num">Total</th><th>Price from</th></tr></thead><tbody>${rows}${more}</tbody></table></div>`;
  };

  // The newest messages on the request; the rest fold away.
  const trailLine = (entry) => (entry.chat
    ? `<tr><td class="pn">${esc(stamp(entry.at))}</td><td>Front desk chat</td><td>Front desk</td><td class="from">${esc(entry.chat.note || "")}</td></tr>`
    : `<tr><td class="pn">${esc(stamp(entry.at))}</td><td${entry.event.kind === "quote-sent" ? ' class="strong"' : ""}>${esc(KIND[entry.event.kind] || entry.event.kind)}</td><td>${esc(person(entry.event.from))}</td><td class="from">${entry.event.link ? `<a class="above" href="${esc(entry.event.link)}" target="_blank" rel="noopener">${esc(subject(entry.event.subject) || "open email")}</a>` : esc(subject(entry.event.subject))}${entry.event.note ? `<span class="note">${esc(entry.event.note)}</span>` : ""}</td></tr>`);
  const trail = (item) => {
    const rows = (item.evidence || []).map((entry) => ({ ...entry, event: events.get(entry.id) })).filter((entry) => entry.event);
    const chat = (item.reminders || []).filter((r) => r.source !== "email").map((r) => ({ at: r.at, chat: r }));
    const all = [...rows, ...chat].sort(by((e) => e.at));
    if (!all.length) return "";
    const KEEP = 4;
    const table = (list) => `<div class="scroll"><table class="lines pv-trail"><thead><tr><th>When</th><th>What</th><th>From</th><th>Email and what it said</th></tr></thead><tbody>${list.map(trailLine).join("")}</tbody></table></div>`;
    return all.length > KEEP ? `<details class="fold pv-earlier"><summary>${ICON.chevron}${all.length - KEEP} earlier message${all.length - KEEP === 1 ? "" : "s"}</summary>${table(all.slice(0, -KEEP))}</details>${table(all.slice(-KEEP))}` : table(all);
  };

  // Lines sent back for correction, with who asked and what they said.
  const corrections = (kase) => (kase?.lines || []).filter((line) => line.decided?.choice === "correction").map((line) => { const d = line.decided, words = d.reply || d.note;
    return `<p class="hint">${ICON.alert}<span>Correction requested on ${esc(line.partNumber)}${d.decidedBy ? ` by ${esc(d.decidedBy)}` : ""}${d.decidedAt ? ` on ${esc(day(d.decidedAt))}` : ""}${words ? `: ${esc(words)}` : "."} Rebuild before pricing.</span></p>`; }).join("");

  // The proposed price, its basis, the short math and the checks, from the
  // request's own record and the price page's own wording.
  const proposal = (kase) => {
    // A line sent back for correction is not decided: it is still to be priced.
    const open = (kase?.lines || []).filter((line) => !line.decided || line.decided.choice === "correction");
    if (!open.length) return "";
    const level = kase.confidence?.level;
    const unpriced = open.filter((line) => line.suggested == null);
    const reasons = [...new Set(unpriced.map((line) => line.missing || "a fact"))];
    if (unpriced.length === open.length && reasons.length === 1) {
      return `<div class="pv-block"><h4>Proposed price</h4><p class="pv-q"><span class="strong">No price yet.</span> Missing ${open.length > 1 ? `for all ${open.length} parts` : "for this part"}: ${esc(plainWords(reasons[0]))}.</p></div>`;
    }
    open.sort((a, b) => (a.suggested == null) - (b.suggested == null));
    const rows = open.slice(0, 6).map((line, index) => {
      const [tone, label] = BASIS[line.source?.kind] || ["muted", "No basis"];
      const total = line.suggested == null ? null : line.lotCharge != null ? line.lotCharge : typeof line.quantity === "number" ? Math.round(line.suggested * line.quantity * 100) / 100 : null;
      return `<tr><td class="pn">${index > 0 && open[index - 1].partNumber === line.partNumber ? "" : esc(line.partNumber)}</td><td class="num">${esc(line.quantity ?? "")}</td><td class="num strong">${line.suggested == null ? "—" : usd(line.suggested)}</td><td class="num">${total == null ? "—" : usd(total)}${line.lotCharge != null && line.suggested != null ? '<span class="note">lot minimum</span>' : ""}</td><td class="from">${line.suggested == null ? `<span class="needs">Missing: ${esc(plainWords(line.missing || "a fact"))}</span>` : `<span class="chip ${tone}">${label}</span>${line.source?.text && line.source.kind !== "method" ? `<span class="note">${esc(line.source.text)}</span>` : ""}`}</td></tr>`;
    }).join("");
    const more = open.length > 6 ? `<tr class="more"><td colspan="5">+ ${open.length - 6} more line${open.length - 6 === 1 ? "" : "s"} in the full working</td></tr>` : "";
    let math = "", checks = "";
    const record = outputsDir && kase.page ? recordOf(outputsDir, kase) : null;
    if (record) {
      try {
        const worked = pageParts.groupLines(record.lines).filter((group) => group.some((line) => line.recommendation?.preferred));
        math = worked.slice(0, 1).map((group) => `<dl class="pv-math">${new Set(record.lines.map((l) => l.request.partNumber)).size > 1 ? `<dt class="pv-part">${esc(group[0].request.partNumber)}</dt>` : ""}${pageParts.story(group, record).map(([label, text]) => `<dt>${esc(label)}</dt><dd${label === "Result" ? ' class="strong"' : ""}>${(Array.isArray(text) ? text : [text]).map((t) => esc(plainWords(t))).join("<br>")}</dd>`).join("")}</dl>`).join("") + (worked.length > 1 ? `<p class="why-not">The other ${worked.length - 1} part${worked.length - 1 === 1 ? " is" : "s are"} worked the same way; each is in the full working.</p>` : "");
      } catch { math = ""; }
      try {
        // The pricing step's own short checks when a record has them; otherwise
        // the plain reasons behind the confidence level. Never a cut-off note.
        const written = [...new Set(record.lines.flatMap((line) => line.request?.drawing?.checks || []))];
        const why = [].concat(kase.confidence?.reasons || []).flatMap((text) => String(text).split(/(?<=\.)\s+(?=[A-Z])/)).map((text) => text.trim()).filter(Boolean);
        const list = (written.length ? written : [...new Set(why)].filter((text) => !/^No price history/i.test(text))).slice(0, 3);
        checks = list.length ? `<ul class="pv-checks">${list.map((text) => `<li>${esc(plainWords(text))}</li>`).join("")}</ul>` : "";
      } catch { checks = ""; }
    }
    return `<div class="pv-block"><h4>Proposed price${level ? ` · ${esc(level)} confidence` : ""}</h4><div class="scroll"><table class="lines"><colgroup><col class="c-part"><col class="c-qty"><col class="c-unit"><col class="c-total"><col class="c-from"></colgroup><thead><tr><th>Part</th><th class="num">Qty</th><th class="num">Unit</th><th class="num">Total</th><th>Based on</th></tr></thead><tbody>${rows}${more}</tbody></table></div></div>
      ${math ? `<div class="pv-block"><h4>How it was reached</h4>${math}</div>` : ""}
      ${checks ? `<div class="pv-block"><h4>Check before sending</h4>${checks}</div>` : ""}`;
  };

  const row = (item, lane, index) => {
    const kase = cases.get(item.caseId);
    const cols = COLS[lane] || DEFAULT_COLS;
    const action = lane === "needs-pricing" || lane === "needs-follow-up" || lane === "waiting";
    const linked = (item.evidence || []).map((entry) => events.get(entry.id)).filter(Boolean).sort(by((e) => e.at));
    const first = linked[0] || events.get(item.sourceRow?.id);
    const lastCustomer = linked.filter((e) => String(e.from || "").toLowerCase().split("@")[1] !== own).at(-1) || first;
    // Buttons that say "the customer's email" open one the customer wrote.
    const theirs = [...linked, events.get(item.sourceRow?.id)].filter((e) => e && String(e.from || "").toLowerCase().split("@")[1] !== own).sort(by((e) => e.at));
    const firstIn = theirs[0], lastIn = theirs.at(-1);
    const title = subject(first?.subject) || item.reference || "";
    const quotes = quotesOf(item), lastQuote = quotes.at(-1);
    const parts = kase?.partNumbers || [];
    const reply = item.reply;
    // The reply a row is about: the ask still open, or the one nobody could read.
    const asked = reply?.waitingOn || reply?.last, locked = reply?.unreadReply || reply?.last;
    const since = lane === "waiting" ? asked.at : lane === "needs-follow-up" ? item.lastCustomerRequest : item.asked || item.lastCustomerRequest;
    const waited = workDays(since);
    const why = String(item.reason || "").replace(/^(No price yet: a fact is missing|Ready for a price decision)$/, "").replace(/^Quote went out; the customer wrote again after it: /, "").replace(/^About an existing order, not a new price: /, "").replace(/^A QPC price went out in this request's email thread \((.*)\)\. Confirm it covers every line.*$/, "$1");
    const priceNote = quotes.filter((q) => AMOUNT.test(q.note || "")).at(-1);
    const late = overdue(item);
    const chased = item.reminders?.length || 0;
    const unread = lane === "confirm" && reply?.unread;
    const ackDays = reply?.firstReceipt ? workDays(reply.firstReceipt.at) : null;
    // What our own reply without a price did, when the mail check said.
    const stateChip = lane === "needs-pricing" && reply
      ? (reply.answered ? `<span class="chip warn">Customer answered ${esc(day(item.lastCustomerRequest))}</span>`
        : reply.last.kind === "working" ? `<span class="chip muted">${esc(person(reply.last.from))} replied ${esc(day(reply.last.at))}: working on it</span>`
        : reply.firstReceipt ? `<span class="chip ${ackDays >= 5 ? "alert" : "warn"}" title="We told the customer the request was received and that sales would follow up">Acknowledged ${ackDays} day${ackDays === 1 ? "" : "s"} ago</span>`
        : `<span class="chip muted">We replied ${esc(day(reply.last.at))}</span>`)
      : reply?.unread ? `<span class="chip warn">Reply could not be read</span>` : "";

    const amounts = priceNote ? [...new Set((priceNote.note.match(PRICE) || []).map((m) => m.replace(/[,.\s]+$/, "")))].slice(0, 3) : [];
    const middle = lane === "waiting" ? `<div class="pv-clamp">${esc(short(asked.note, 130))}</div>`
      : lane === "needs-pricing" ? (parts.length ? `<span class="muted">${esc(parts.slice(0, 2).join(" · "))}${parts.length > 2 ? ` + ${parts.length - 2} more` : ""}</span>` : `<span class="muted">${item.type === "request" ? "no part number" : "no request page yet"}</span>`)
      : lane === "confirm" || lane === "sent" ? (amounts.length ? `<span class="strong pv-amt">${esc(amounts.join(" · "))}</span><div class="why-not pv-clamp1">${esc(priceNote.note)}</div>` : unread ? `<div class="pv-clamp">${esc(short(locked.note, 130))}</div>` : `<span class="chip warn">No amount in the record</span>${lastQuote?.note ? `<div class="why-not pv-clamp1">${esc(lastQuote.note)}</div>` : ""}`)
      : `<div class="pv-clamp">${esc(short(why, 130))}</div>`;
    const flags = [stateChip, ...(item.flags || []).map((flag) => `<span class="chip warn">${esc(FLAG(flag))}</span>`), item.type !== "request" && action ? `<span class="chip muted">${item.type === "front desk chase" ? "front desk chat" : "email only"}</span>` : ""].join("");
    const cell = {
      "c-who": `<td><span class="pv-chev">${ICON.chevron}</span><span class="strong pv-name">${esc(item.customer || "Unknown sender")}</span><div class="why-not pv-subj">${esc(short(title, 90))}</div><div class="pv-flags">${flags}</div></td>`,
      "c-mid": `<td class="pv-mid">${middle}</td>`,
      "c-due": item.due ? `<td class="date"><span class="chip ${late ? "alert" : "warn"}">${esc(day(item.due))}</span>${late ? `<div class="why-not">past due</div>` : ""}</td>` : `<td class="date pv-empty"><span class="muted">—</span></td>`,
      "c-wait": `<td class="date"><span class="strong">${waited ?? 0} day${waited === 1 ? "" : "s"}</span>${chased && lane === "needs-follow-up" ? ` <span class="chip ${chased >= 3 ? "alert" : "warn"}" title="Times the customer chased">${chased}×</span>` : ""}<div class="why-not">${lane === "waiting" ? "since" : lane === "needs-follow-up" ? "wrote" : "asked"} ${esc(day(since))}</div></td>`,
      "c-by": `<td class="date">${lane === "waiting" ? `<span class="strong">${esc(person(asked.from))}</span><div class="why-not">${esc(day(asked.at))}</div>` : ""}</td>`,
      "c-chased": chased ? `<td class="date"><span class="chip ${chased >= 3 ? "alert" : "warn"}">${chased}×</span></td>` : `<td class="date pv-empty"><span class="muted">—</span></td>`,
      "c-quote": `<td class="date">${lastQuote ? `<span class="strong">${esc(day(lastQuote.at))}</span> · ${esc(person(lastQuote.from))}<div class="why-not pv-to">to ${esc(person((lastQuote.to || [])[0]) || "not recorded")}${(lastQuote.to || []).length > 1 ? ` + ${lastQuote.to.length - 1} more` : ""}</div>` : item.lastPriceSent ? `<span>${esc(day(item.lastPriceSent))}</span><div class="why-not">email not linked</div>` : `<span class="muted">none yet</span>`}</td>`,
      "c-date": `<td class="date">${esc(day(lane === "sent" || lane === "confirm" ? item.asked || item.lastCustomerRequest : item.lastCustomerRequest || item.asked))}</td>`,
    };

    // What each column sorts by: a name, a day, or a count. Empty sorts last.
    const sortValue = {
      "c-who": String(item.customer || "").toLowerCase(),
      "c-due": dueDay(item) || "",
      "c-wait": waited ?? "",
      "c-chased": chased,
      "c-by": lane === "waiting" ? String(person(asked.from) || "").toLowerCase() : "",
      "c-quote": lastQuote?.at || item.lastPriceSent || "",
      "c-date": (lane === "sent" || lane === "confirm" ? item.asked || item.lastCustomerRequest : item.lastCustomerRequest || item.asked) || "",
    };

    // The unfolded detail: reason, the quote in one line, prices, history, actions.
    const quoteLines = quotes.slice(-3).reverse().map((q) => `<p class="pv-q"><span class="strong">${esc(stamp(q.at))}</span> · ${esc(person(q.from))} to ${esc((q.to || []).map(person).join(", ") || "recipient not recorded")} · ${q.link ? `<a href="${esc(q.link)}" target="_blank" rel="noopener">${esc(subject(q.subject) || "(no subject)")}</a>` : esc(subject(q.subject))}${q.note ? `<span class="why-not">${bold(q.note)}</span>` : ""}</p>`).join("");
    const button = (kind, primary) => { const def = { rfq: [kase?.rfqLink || firstIn?.link || item.link, "Open RFQ email"], reply: [lastIn?.link || item.link, "Open the customer's last email"], quote: [lastQuote?.link, "Open quote email"] }[kind]; return def?.[0] ? `<a class="btn ${primary ? "primary" : "ghost"}" href="${esc(def[0])}" target="_blank" rel="noopener">${def[1]} ${ICON.external}</a>` : ""; };
    const main = MAIN[lane] || "rfq";
    const seen = new Set();
    const buttons = [button(main, true), ...["rfq", "reply", "quote"].filter((kind) => kind !== main).map((kind) => button(kind, false))].filter((html) => { const href = html.match(/href="([^"]+)"/)?.[1]; if (!html || seen.has(href)) return false; seen.add(href); return true; }).join("");
    const steps = trail(item), prices = priceTable(kase);
    const detail = `<div class="pv-panel">${why && !["confirm", "sent", "waiting"].includes(lane) ? `<p class="hint${lane === "needs-follow-up" ? "" : " quiet"}">${ICON.alert}<span>${esc(why)}</span></p>` : ""}
      ${lane === "waiting" ? `<p class="hint quiet">${ICON.alert}<span>${esc(person(asked.from))} asked the customer on ${esc(day(asked.at))} and no answer has come in: ${esc(asked.note)}</span></p>` : ""}
      ${reply?.unread ? `<p class="hint">${ICON.alert}<span>Our reply went out on ${esc(day(locked.at))} and the mail check could not read it. It may be the quote. ${esc(locked.note)}</span></p>` : lane === "confirm" ? `<p class="hint quiet">${ICON.alert}<span>Seen in this request's email thread, not proven to cover every line. If it did, mark the row done.</span></p>` : ""}
      ${corrections(kase)}
      ${item.looksWithdrawn ? `<p class="hint">${ICON.alert}<span>The customer may have withdrawn this on ${esc(day(item.looksWithdrawn.at))}: ${esc(item.looksWithdrawn.note)} It stays here until someone marks it done.</span></p>` : ""}
      ${parts.length > 2 ? `<p class="parts">${esc(parts.slice(0, 12).join(" · "))}${parts.length > 12 ? ` + ${parts.length - 12} more` : ""}</p>` : ""}
      ${lane === "needs-pricing" || lane === "waiting" || (lane === "needs-follow-up" && !quotes.length) ? proposal(kase) : ""}
      ${quoteLines ? `<div class="pv-block"><h4>${lane === "confirm" ? "Price seen" : "Quote sent"}</h4>${quoteLines}${quotes.length > 3 ? `<p class="why-not">+ ${quotes.length - 3} earlier price email${quotes.length - 3 === 1 ? "" : "s"}; first ${esc(stamp(quotes[0].at))}</p>` : ""}</div>` : ""}
      ${prices ? `<div class="pv-block"><h4>Prices decided</h4>${prices}</div>` : ""}
      ${steps ? `<div class="pv-block"><h4>History</h4>${steps}</div>` : ""}
      <div class="pv-foot">${buttons}${kase?.page ? `<a class="btn ghost" href="${esc(kase.page)}">Full working ${ICON.chevron}</a>` : ""}</div></div>`;
    const search = [item.customer, item.reference, title, item.caseId, parts.join(" "), ...quotes.flatMap((q) => [q.subject, q.from, ...(q.to || [])])].join(" ").toLowerCase();
    return `<tr class="pv-row${late ? " urgent" : ""}"${item.caseId ? ` id="case-${esc(item.caseId)}"` : ""} data-row-key="${esc(item.key)}" data-done-key="${esc([item.key, lane, item.lastCustomerRequest || "", item.lastPriceSent || ""].join("|"))}" data-i="${index}" data-late="${late ? 1 : 0}" data-s="${esc(search)}" tabindex="0" role="button" aria-expanded="false">
    ${cols.map(([, cls]) => (SORTABLE.has(cls) ? cell[cls].replace(/^<td/, () => `<td data-v="${esc(sortValue[cls] ?? "")}"`) : cell[cls])).join("\n    ")}
    <td class="pv-donecell"><button type="button" class="pv-pin" aria-pressed="false" aria-label="Pin ${esc(item.customer || "row")} to the top of this list" title="Keep at the top of this list">Pin</button><label class="done-check pv-donebtn"><input type="checkbox" class="pv-done" aria-label="Mark ${esc(item.customer || "row")} done"><span>Done</span></label></td>
  </tr>
  <tr class="pv-detail" hidden><td colspan="${cols.length + 1}">${detail}</td></tr>`;
  };

  const TABS = tabsOf(), MORE = moreOf();
  const count = (key) => (groups[key] || []).length;
  const moreCount = MORE.reduce((sum, [key]) => sum + count(key), 0);
  const table = (key) => { const items = groups[key] || [], cols = COLS[key] || DEFAULT_COLS;
    const pick = `<label class="pv-sortpick">Sort by <select class="pv-sortsel" data-lane="${key}"><option value="">The board's order</option>${cols.filter(([, cls]) => SORTABLE.has(cls)).map(([label, cls]) => `<option value="${cls}|1">${label}, lowest first</option><option value="${cls}|-1">${label}, highest first</option>`).join("")}</select></label>`;
    return items.length ? `${pick}<div class="scroll"><table class="queue chase pv-rows" data-lane="${key}"><thead><tr>${cols.map(([label, cls]) => (SORTABLE.has(cls) ? `<th class="${cls}" aria-sort="none"><button type="button" class="pv-sort" data-col="${cls}" title="Sort by this column">${label}<span class="pv-arrow" aria-hidden="true"></span></button></th>` : `<th class="${cls}">${label}</th>`)).join("")}<th class="c-done"><span class="visually-hidden">Pin and Done</span></th></tr></thead><tbody>${items.map((item, index) => row(item, key, index)).join("")}</tbody></table></div>` : `<p class="empty">${ICON.check}<span>Nothing here.</span></p>`; };
  const ledes = Object.fromEntries([...TABS.map(([key, , lede]) => [key, lede]), ["more", "Kept and counted, out of the lists above. Nothing is closed."]]);
  const alerts = boardAlerts(board);
  const owed = count("needs-pricing") + count("needs-follow-up");
  const pill = alerts.length ? ["alert", "Needs attention"] : owed ? ["warn", `${owed} waiting on us`] : ["ok", "Nothing waiting"];

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RFQ Pricing Board</title>
${badge ? `<link rel="icon" type="image/svg+xml" href="${badge}">` : ""}
<style>
${STYLE}
${BOARD_STYLE}
${LANES_STYLE}
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <div class="who">${badge ? `<img class="badge" src="${badge}" alt="" width="24" height="24">` : ""}<span class="customer">RFQ pricing</span><span class="sep">·</span><span>QPC</span></div>
    <input type="search" id="find" class="pv-find" placeholder="Find a customer, part or subject" aria-label="Find">
    <span class="pill ${pill[0]}">${esc(pill[1])}</span>
  </div>
  <nav class="tabs" aria-label="Sections">${[...TABS.map(([key, label]) => [key, label, count(key)]), ["more", "Everything else", moreCount]].map(([key, label, n], i) => `<a href="#${key}" data-t="${key}"${i === 0 ? ' class="active"' : ""}>${esc(label)} <small>${n}</small></a>`).join("")}</nav>
</header>
<main>
  <div class="intro">
    <div id="board-stale" class="status alert" hidden></div>
    ${alerts.map((alert) => `<div class="status alert">${esc(alert)}</div>`).join("")}
    <h1 class="summary" id="headline"></h1>
    <p class="lede"><span id="lede"></span></p>
    <p class="lede pv-links"><a href="${SENT_FILE}">Sent quotes page</a> · <a href="${CARDS_FILE}">Card view</a> (every card and the log)</p>
    ${claudeRunLine(board.claudeMail)}
    <p class="pv-none" id="none" hidden>Nothing matches.</p>
  </div>
  ${TABS.map(([key], i) => `<div class="pv-tab" data-tab="${key}"${i ? " hidden" : ""}><section class="group">${table(key)}</section></div>`).join("\n")}
  <div class="pv-tab" data-tab="more" hidden>
    <div class="pv-jump">${MORE.filter(([key]) => count(key)).map(([key, label]) => `<a class="btn ghost" href="#${key}-title">${esc(label)} <small>${count(key)}</small></a>`).join("")}</div>
    ${MORE.filter(([key]) => count(key)).map(([key, label]) => `<section class="group" aria-labelledby="${key}-title"><div class="group-head"><h2 id="${key}-title">${esc(label)}</h2><span class="count">${count(key)}</span></div>${table(key)}</section>`).join("\n")}
  </div>
  ${freshFooter(board, badge)}
</main>
<script>
${staleScript(board)}
${lanesScript({ ledes, sentTotal })}
</script>
</body>
</html>`;
}

// Layout for the lists, on the board's own colours, spacing and type.
const LANES_STYLE = `
.pv-tab[hidden],.pv-row[hidden],.pv-detail[hidden]{display:none}
.topbar-inner{gap:var(--s3)}
.tabs{gap:0}.tabs a{padding-inline:var(--s2)}
.pv-find{font:inherit;font-size:13px;padding:var(--s1) var(--s3);border:1px solid var(--line-2);border-radius:var(--radius-sm);background:var(--surface);color:var(--ink);width:min(260px,100%);margin-left:auto}
.pv-find:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.pv-rows{width:100%;table-layout:fixed}
.pv-rows th.c-who{width:25%}.pv-rows th.c-due{width:84px}.pv-rows th.c-wait{width:112px}.pv-row td.date .why-not:not(.pv-to){white-space:nowrap}.pv-rows th.c-chased{width:66px}.pv-rows th.c-quote{width:152px}.pv-rows th.c-by{width:120px}.pv-rows th.c-date{width:78px}.pv-rows th.c-done{width:148px}
.pv-row{cursor:pointer;transition:background .15s}.pv-row:hover{background:var(--surface-2)}
.pv-row:focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
.pv-row td{vertical-align:top;overflow-wrap:anywhere}
.pv-row.urgent td:first-child{box-shadow:inset 3px 0 0 var(--alert)}
.pv-chev{display:inline-flex;vertical-align:-3px;margin-right:var(--s1);color:var(--ink-3);transition:transform .15s}
.pv-row[aria-expanded=true] .pv-chev{transform:rotate(90deg)}
.pv-row[aria-expanded=true]{background:var(--surface-2)}
.pv-row.pv-opened .pv-name{font-weight:500}
.pv-row td{transition:opacity .2s}
.pv-row.pv-isdone td:not(.pv-donecell){opacity:.45}
.pv-flags{margin-top:var(--s1);display:flex;gap:var(--s1);flex-wrap:wrap}.pv-flags:empty{display:none}
.pv-amt{font-variant-numeric:tabular-nums}
.pv-clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.pv-clamp1,.pv-subj{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pv-donecell{text-align:right}
.pv-donebtn{white-space:nowrap;overflow-wrap:normal;padding:var(--s1) var(--s2);border:1px solid var(--line-2);border-radius:var(--radius-sm);background:var(--surface);transition:background .15s,border-color .15s}
.pv-donebtn:hover{background:var(--surface-2)}
.pv-donecell{white-space:nowrap}
.pv-pin{font:inherit;font-size:12px;cursor:pointer;margin-right:var(--s1);padding:var(--s1) var(--s2);border:1px solid var(--line-2);border-radius:var(--radius-sm);background:var(--surface);color:var(--ink-2);transition:background .15s,border-color .15s}
.pv-pin:hover{background:var(--surface-2)}.pv-pin:focus-visible,.pv-sort:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.pv-pin[aria-pressed=true]{background:var(--warn-bg);border-color:transparent;color:var(--warn)}
.pv-row.pv-pinned td:first-child{box-shadow:inset 3px 0 0 var(--warn)}.pv-row.pv-pinned.urgent td:first-child{box-shadow:inset 3px 0 0 var(--alert)}
.pv-sortpick{display:none;font-size:13px;color:var(--ink-2);margin:0 0 var(--s2)}
.pv-sortsel{font:inherit;font-size:13px;margin-left:var(--s1);padding:var(--s1) var(--s2);border:1px solid var(--line-2);border-radius:var(--radius-sm);background:var(--surface);color:var(--ink)}
.pv-sort{font:inherit;color:inherit;letter-spacing:inherit;text-transform:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:inherit}
.pv-sort:hover{color:var(--ink)}
.pv-arrow{display:inline-block;width:1em;margin-left:2px}
th[aria-sort=ascending] .pv-arrow::after{content:"▲";font-size:9px}th[aria-sort=descending] .pv-arrow::after{content:"▼";font-size:9px}
th[aria-sort=ascending] .pv-sort,th[aria-sort=descending] .pv-sort{color:var(--ink)}
.pv-isdone .pv-donebtn{background:var(--ok-bg);border-color:transparent;color:var(--ok)}
.pv-detail>td{padding:0 0 var(--s4)}
.pv-panel{background:var(--surface);border:1px solid var(--line-2);border-radius:var(--radius-sm);padding:var(--s4) var(--s5);box-shadow:var(--shadow)}
.pv-panel>:first-child{margin-top:0}
.pv-block{margin-top:var(--s4)}.pv-block h4{margin:0 0 var(--s2);font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-3);font-weight:650}
.pv-math{display:grid;grid-template-columns:84px 1fr;gap:var(--s1) var(--s3);margin:0 0 var(--s2);font-size:14px}.pv-math dt{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-3);font-weight:650;padding-top:3px}.pv-math dd{margin:0}.pv-math dt.pv-part{grid-column:1 / -1;text-transform:none;letter-spacing:0;font-size:13px;color:var(--ink)}
.pv-earlier{margin-bottom:var(--s2)}.pv-earlier summary{font-size:13px;color:var(--ink-2)}
.pv-checks{margin:0;padding-left:var(--s5);font-size:14px}.pv-checks li{margin-bottom:var(--s1)}
.pv-q{margin:0 0 var(--s2);font-size:14px}.pv-q .why-not{display:block}.pv-q b{font-weight:650}
.pv-trail{table-layout:fixed;width:100%}.pv-trail th:nth-child(1){width:132px}.pv-trail th:nth-child(2){width:128px}.pv-trail th:nth-child(3){width:150px}
.pv-trail td{vertical-align:top;white-space:normal;overflow-wrap:anywhere}.pv-trail td.pn{white-space:nowrap}
.pv-foot{display:flex;gap:var(--s2);flex-wrap:wrap;justify-content:flex-end;margin-top:var(--s4)}
.pv-jump{display:flex;gap:var(--s2);flex-wrap:wrap;margin:0 0 var(--s3)}
.pv-none{color:var(--ink-3);padding:var(--s5) 0}
@media (max-width:700px){
 .pv-find{width:100%;margin:var(--s2) 0 0;order:3}.topbar-inner{flex-wrap:wrap}
 .pv-sortpick{display:block}
 .pv-rows thead{display:none}.pv-rows,.pv-rows tbody{display:block}
 .pv-row{display:grid;grid-template-columns:1fr auto;gap:2px var(--s3);padding:var(--s3) 0;border-bottom:1px solid var(--line)}
 .pv-row td{display:block;border:0;padding:0}.pv-row td:first-child{grid-column:1}.pv-row .pv-donecell{grid-column:2;grid-row:1}
 .pv-row td:not(:first-child):not(.pv-donecell){grid-column:1 / -1}.pv-row td.pv-empty{display:none}
 .pv-subj,.pv-clamp1{white-space:normal}
 .pv-row.urgent td:first-child{box-shadow:none}.pv-row.urgent{box-shadow:inset 3px 0 0 var(--alert);padding-left:var(--s3)}
 .pv-detail{display:block}.pv-detail[hidden]{display:none}.pv-detail>td{display:block}.pv-panel{padding:var(--s3)}
}`;

// Tabs, search, unfolding a row, and the viewer's own Done marks. Done and
// "opened" are kept in this browser only: a convenience, never a record.
function lanesScript({ ledes, sentTotal }) {
  return `const LEDES=${JSON.stringify(ledes)};
const links=[...document.querySelectorAll(".tabs a")],tabs=[...document.querySelectorAll(".pv-tab")],find=document.getElementById("find"),none=document.getElementById("none"),headline=document.getElementById("headline"),lede=document.getElementById("lede");
const store=(k,v)=>{try{if(v===undefined)return JSON.parse(localStorage.getItem(k)||"{}");localStorage.setItem(k,JSON.stringify(v))}catch{return {}}};
const done=store("qpc-board-rows-done"),opened=store("qpc-board-rows-opened"),pins=store("qpc-board-rows-pins"),sorts=store("qpc-board-rows-sort");
let current=tabs[0].dataset.tab;
const s=(n,one,many)=>n+" "+(n===1?one:many);
const left=(key)=>{const rows=[...document.querySelectorAll('.pv-tab[data-tab="'+key+'"] .pv-row')].filter(r=>!r.classList.contains("pv-isdone"));return {n:rows.length,late:rows.filter(r=>r.dataset.late==="1").length}};
const HEAD={"needs-pricing":c=>c.n?s(c.n,"request needs","requests need")+" a price"+(c.late?", "+c.late+" past due":"")+".":"Every request has a price.",
 waiting:c=>c.n?s(c.n,"request is","requests are")+" waiting on the customer.":"Nothing is waiting on the customer.",
 "needs-follow-up":c=>c.n?s(c.n,"customer is","customers are")+" waiting on an answer"+(c.late?", "+c.late+" past due":"")+".":"No customer is waiting on an answer.",
 confirm:c=>c.n?s(c.n,"quote","quotes")+" to confirm.":"Nothing left to confirm.",
 sent:c=>s(c.n,"quote","quotes")+" sent in the last ${SENT_DAYS} days, of ${sentTotal} in all.",
 more:c=>s(c.n,"item","items")+" kept out of the lists."};
const refresh=()=>{links.forEach(a=>{a.querySelector("small").textContent=left(a.dataset.t).n});headline.textContent=HEAD[current](left(current));const own=sorts[current],th=own&&document.querySelector('.pv-tab[data-tab="'+current+'"] th.'+own[0]);lede.textContent=th?"In your order: sorted by "+th.textContent.trim()+(own[1]>0?", lowest first":", highest first")+". Pinned rows stay on top.":LEDES[current]};
const show=(key,keep)=>{if(!tabs.some(t=>t.dataset.tab===key))return;current=key;links.forEach(a=>a.classList.toggle("active",a.dataset.t===key));tabs.forEach(t=>t.hidden=t.dataset.tab!==key);refresh();if(!keep)scrollTo(0,0);history.replaceState(null,"","#"+key)};
links.forEach(a=>a.addEventListener("click",e=>{e.preventDefault();show(a.dataset.t)}));
document.querySelectorAll(".pv-jump a").forEach(a=>a.addEventListener("click",e=>{e.preventDefault();document.querySelector(a.getAttribute("href")).scrollIntoView({behavior:"smooth",block:"start"})}));
const toggle=(row)=>{const d=row.nextElementSibling,open=d.hidden;d.hidden=!open;row.setAttribute("aria-expanded",open);if(open){row.classList.add("pv-opened");opened[row.dataset.rowKey]=1;store("qpc-board-rows-opened",opened)}};
// A list's order is the viewer's own, kept in this browser only: done rows
// sink to the bottom, pinned rows stay on top in the order they were pinned,
// and the rest follow the column the viewer clicked, or the board's order.
// When the browser's storage cannot be read, the order in hand is kept.
let unsaved=false;const keep=(key,obj)=>{try{localStorage.setItem(key,JSON.stringify(obj))}catch{unsaved=true}};
const latest=(key,obj)=>{if(unsaved)return;let now;try{now=JSON.parse(localStorage.getItem(key)||"{}")}catch{return}if(!now||typeof now!=="object")return;for(const k in obj)delete obj[k];Object.assign(obj,now)};
addEventListener("storage",e=>{if(e.key==="qpc-board-rows-pins"||e.key==="qpc-board-rows-sort"){latest("qpc-board-rows-pins",pins);latest("qpc-board-rows-sort",sorts);document.querySelectorAll(".pv-row").forEach(r=>r.dispatchEvent(new Event("pv-mark")));document.querySelectorAll(".pv-rows tbody").forEach(settle);refresh()}});
const cellOf=(row,col)=>{const th=row.closest("table").querySelector("th."+col);return th?row.children[th.cellIndex]:null};
const cmp=(a,b,col,dir)=>{const x=cellOf(a,col)?.dataset.v??"",y=cellOf(b,col)?.dataset.v??"";if(x===y)return 0;if(x==="")return 1;if(y==="")return -1;const n=Number(x),m=Number(y);return (Number.isNaN(n)||Number.isNaN(m)?(x<y?-1:1):n-m)*dir};
const settle=(body)=>{const table=body.closest("table"),sort=sorts[table.dataset.lane];
 table.querySelectorAll("th[aria-sort]").forEach(th=>th.setAttribute("aria-sort",sort&&th.classList.contains(sort[0])?(sort[1]>0?"ascending":"descending"):"none"));
 const rows=[...body.querySelectorAll(".pv-row")].sort((a,b)=>(a.classList.contains("pv-isdone")-b.classList.contains("pv-isdone"))||((pins[b.dataset.rowKey]?1:0)-(pins[a.dataset.rowKey]?1:0))||((pins[a.dataset.rowKey]||0)-(pins[b.dataset.rowKey]||0))||(sort?cmp(a,b,sort[0],sort[1]):0)||(a.dataset.i-b.dataset.i));
 const picker=document.querySelector('.pv-sortsel[data-lane="'+table.dataset.lane+'"]');if(picker)picker.value=sort?sort[0]+"|"+sort[1]:"";
 const held=document.activeElement;
 for(const r of rows){const d=r.nextElementSibling;body.append(r,d)}
 if(held&&held!==document.activeElement&&body.contains(held))held.focus()};
// one click sorts, a second reverses, a third goes back to the board's order
document.querySelectorAll(".pv-sort").forEach(btn=>btn.addEventListener("click",()=>{const table=btn.closest("table"),lane=table.dataset.lane,col=btn.dataset.col;latest("qpc-board-rows-sort",sorts);const now=sorts[lane];
 if(!now||now[0]!==col)sorts[lane]=[col,1];else if(now[1]>0)sorts[lane]=[col,-1];else delete sorts[lane];
 keep("qpc-board-rows-sort",sorts);settle(table.tBodies[0]);refresh()}));
document.querySelectorAll(".pv-sortsel").forEach(sel=>sel.addEventListener("change",()=>{const lane=sel.dataset.lane,[col,dir]=sel.value.split("|");latest("qpc-board-rows-sort",sorts);
 if(col)sorts[lane]=[col,Number(dir)];else delete sorts[lane];
 keep("qpc-board-rows-sort",sorts);settle(document.querySelector('table[data-lane="'+lane+'"]').tBodies[0]);refresh()}));
document.querySelectorAll(".pv-row").forEach(row=>{const k=row.dataset.rowKey,dk=row.dataset.doneKey,box=row.querySelector(".pv-done"),pin=row.querySelector(".pv-pin");
 const mark=()=>{const on=Boolean(pins[k]);pin.setAttribute("aria-pressed",on);pin.textContent=on?"Pinned":"Pin";row.classList.toggle("pv-pinned",on)};mark();row.addEventListener("pv-mark",mark);
 pin.addEventListener("click",()=>{latest("qpc-board-rows-pins",pins);if(pins[k])delete pins[k];else pins[k]=Date.now();keep("qpc-board-rows-pins",pins);mark();settle(row.parentElement)});
 if(opened[k])row.classList.add("pv-opened");if(done[dk]){box.checked=true;row.classList.add("pv-isdone")}
 row.addEventListener("click",e=>{if(e.target.closest("a,label,input,button"))return;toggle(row)});
 row.addEventListener("keydown",e=>{if(e.target!==row)return;if(e.key==="Enter"||e.key===" "){e.preventDefault();toggle(row)}});
 box.addEventListener("change",()=>{row.classList.toggle("pv-isdone",box.checked);if(box.checked){done[dk]=1;row.nextElementSibling.hidden=true;row.setAttribute("aria-expanded","false")}else delete done[dk];store("qpc-board-rows-done",done);setTimeout(()=>{settle(row.parentElement);refresh()},box.checked?250:0)})});
document.querySelectorAll(".pv-rows tbody").forEach(settle);
find.addEventListener("input",()=>{const q=find.value.trim().toLowerCase();let hits=0;
 document.querySelectorAll(".pv-row").forEach(r=>{const hit=!q||r.dataset.s.includes(q);r.hidden=!hit;if(!hit){r.nextElementSibling.hidden=true;r.setAttribute("aria-expanded","false")}else hits++});
 none.hidden=!q||hits>0;
 if(q&&hits){const cur=tabs.find(t=>!t.hidden);if(!cur.querySelector(".pv-row:not([hidden])"))show(document.querySelector(".pv-row:not([hidden])").closest(".pv-tab").dataset.tab)}});
// a link to one request ("#case-…", from its price page) opens its list and its row
const target=location.hash.slice(1);
const landed=target.startsWith("case-")?document.getElementById(target):null;
if(landed){show(landed.closest(".pv-tab").dataset.tab,true);history.replaceState(null,"","#"+target);if(landed.nextElementSibling.hidden)toggle(landed);landed.scrollIntoView({block:"center"})}
else if(target&&tabs.some(t=>t.dataset.tab===target))show(target,true);else refresh();`;
}
