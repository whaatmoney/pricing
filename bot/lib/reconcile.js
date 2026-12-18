// A read-only second reading of the built board: it changes no case, no
// decision and no stored message. It answers one question per request: who
// owes the next step, and why. It adds three things the board's own placement
// does not have:
//   1. a thread link: a message with no part or RFQ number still belongs to a
//      request when it is in the email thread the request came in on;
//   2. the front desk's chat chases checked against the mail (answered, on a
//      request, or still open), the way email chases already are;
//   3. lanes: pricing owed, follow-up owed, to confirm, order and support,
//      protected, withdrawn, sent.
// Nothing is closed on a guess: a quote seen only by its thread moves a
// request to "confirm", never to "sent".
import { subjectKey, ASKING_KINDS, linkParts } from "./claude-mail.js";
import { caseGroup, triageGroup } from "./board.js";
import { ownDomain } from "./org.js";

const { eventTokens, caseTokens, sharesToken, caseDomains, rfqDigits, caseRfqNumbers } = linkParts;
const lower = (value) => String(value || "").trim().toLowerCase();
const ms = (iso) => { const t = Date.parse(iso || ""); return Number.isNaN(t) ? null : t; };
const letters = (text) => String(text || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
// One key per thread whatever the punctuation: "Clean and Pack." and the
// front desk's "Clean and Pack" are one thread.
export const threadKey = (subject) => letters(subjectKey(subject));

export const LANES = ["needs-pricing", "waiting", "needs-follow-up", "confirm", "protected", "order-support", "set-aside", "withdrawn", "sent"];
const HOUR = 3600e3;
// A customer who writes after the quote keeps the request in the follow-up
// list this long. The same length as the board's age rule, so a question
// nobody answered is never moved to "sent" while it is still recent.
export const FOLLOW_DAYS = 30;
// "Waiting on the customer" holds at most this long after we asked. The board
// keeps a logged front desk call for 14 days, so past that an answer by phone
// could no longer be seen; the request goes back to the list someone acts on.
export const WAIT_DAYS = 14;

// A customer telling us to drop a request, read from the mail check's own
// one-line note. A narrow list (owner's choice, as for the board's removal
// list): the note withdraws only when one sentence, quoted words aside, ENDS
// in one of these plain statements about the whole request, and no other
// sentence asks for anything. Any other wording leaves the request where
// someone will act on it. Add a phrase here only from a real note.
const THE = "(?:the|this|that|our|their|its)\\s+";
const REQUEST = "(?:rfq|request|quote|quotation|inquiry)(?:\\s+(?:no\\.?\\s*|#\\s*)?[A-Z0-9][A-Z0-9-]*\\d[A-Z0-9-]*)?";
const END = "[\\s:.,!]*$";
const WITHDRAWN = [
  new RegExp(`\\b(?:disregard|cancel|withdraw)(?:s|ed|led|ing|ling)?\\s+(?:${THE})?${REQUEST}${END}`, "i"),
  new RegExp(`\\bwithdrew\\s+(?:${THE})?${REQUEST}${END}`, "i"),
  new RegExp(`\\bno longer (?:need|require)s?\\s+${THE}${REQUEST}${END}`, "i"),
  new RegExp(`\\b(?:it'?s|it is|this is|is now)\\s+a\\s+no[- ]bid${END}`, "i"),
];
// "Will you quote or no bid?", "do not cancel": a question or a refusal.
const UNSURE = /\?|\b(?:if|whether|or|not|never|unless|until|cannot|won'?t|\w+n'?t|may|might|will|would|could|should|can|plans?|planning|intends?|going to|about to|considering|thinking|likely|possibly|probably|perhaps|maybe)\b/i;
// Another sentence that asks for something means the request is still alive.
const STILL_ASKS = /\?|\b(?:asks?|asking|please|needs?|wants?|requests?|requesting|re-?quote|quote|pricing|price|instead|still|send|sends|revised?|revision|updated?)\b/i;
const unquoted = (text) => String(text).replace(/["“][^"”]*["”]/g, "");
const withdrawalNote = (event) => {
  const sentences = String(event.note || "").split(/(?<=[.;!?])\s+/).filter((sentence) => sentence.trim());
  const at = sentences.findIndex((sentence) => { const plain = unquoted(sentence); return (WITHDRAWN.some((phrase) => phrase.test(plain)) && !UNSURE.test(plain)) || WITHDRAWN.slice(3).some((phrase) => phrase.test(sentence.replace(/["“”]/g, "")) && !UNSURE.test(sentence)); });
  return at >= 0 && !sentences.some((sentence, index) => index !== at && STILL_ASKS.test(sentence));
};

// Work on an order already placed, not a price: the message names a PO,
// work order, invoice or shipment. A narrow list again: a row leaves the
// action lists this way only when its note says nothing at all about money.
// Any word of a price, a fee, a charge or an expedite keeps it a pricing
// matter, and so does a note that is missing.
const ORDER_REF = /\b(?:P\.?O\.?\s*(?:#|no\.?|number)?\s*[:#]?\s*[A-Z]{0,4}-?\d{3,}|POs?\b\s*[:#]|WO\s*[:#]?\s*\d{4,}|work order|purchase orders?|invoice|credit memo|refund|RMA\b)/i;
const ORDER_WORK = /\b(?:revised PO|updated (?:PO|order)|sends? (?:the |a |an |revised |updated |expedited? )?(?:PO|POs|purchase order|order)|order (?:received|update|timing)|expedite (?:accepted|authorized|declined|selected|tier|option|fee)|selects? (?:the |an )?.*expedite|ship(?:ped|ping|ment|s)?\b|pick[- ]?up|ECD\b|completion date|delivery|receipt|supplier form|NDA\b|holiday schedule|onboarding|account setup|labels?\b|paperwork|callback|call back|schedul\w+ (?:a |the )?(?:call|meeting))\b/i;
const MONEY = /\$|\b(?:quot\w*|re-?quot\w*|pric\w*|cost\w*|charg\w*|fees?|estimat\w*|rfqs?|budget\w*|bill\w*|invoic\w*|rates?|discount\w*|expedit\w*|rush\w*|how much|minimum|lot charge|refund\w*|credit\w*|amount\w*|total\w*)\b/i;
export function isOrderWork(item) {
  if (item.kind === "rfq" || item.kind === "secure") return false;
  const subject = String(item.subject || ""), note = String(item.note || "");
  if (!note.trim() || MONEY.test(note) || MONEY.test(subject)) return false;
  return ORDER_REF.test(subject) || ORDER_REF.test(note) || ORDER_WORK.test(note) || ORDER_WORK.test(subject);
}

// The front desk writes the company from the phone ("Acme tool"); mail gives
// a domain ("acmetooling.com") and the request a full name. They agree
// when one name, letters only, sits inside the other.
function companyAgrees(company, names) {
  const want = letters(company);
  if (want.length < 3) return false;
  return names.map(letters).filter((name) => name.length >= 3).some((name) => name.includes(want) || want.includes(name));
}
const domainLabel = (domain) => String(domain || "").split(".")[0];
// A record with pieces missing still gets a place: the list for a missing fact.
const groupOf = (kase) => { try { return caseGroup(kase); } catch { return "facts"; } };
const linesOf = (kase) => (Array.isArray(kase.lines) ? kase.lines : []);
// Anything a customer sent: not a price from us and not our own reply.
const inbound = (event) => event.kind !== "quote-sent" && event.kind !== "ack" && !(ownDomain() && lower(event.from).split("@")[1] === ownDomain());
const brief = (event) => (event ? { at: event.at, from: event.from || null, note: event.note || "", kind: event.reply || null, id: event.id } : null);

export function reconcile(board, { sourceIds = () => [], overrides = {}, now = new Date(board.generatedAt) } = {}) {
  const events = [...(board.mailPlacements || [])].map((placement) => placement.event).sort((a, b) => (ms(a.at) - ms(b.at)) || String(a.id).localeCompare(String(b.id)));
  const byId = new Map();
  for (const event of events) { byId.set(event.id, event); if (event.itemId) byId.set(event.itemId, event); }
  const placeOf = new Map((board.mailPlacements || []).map((placement) => [placement.event.id, placement]));
  const windowStart = now.getTime() - FOLLOW_DAYS * 86400e3;

  // ---- each request: its thread and its numbers ----------------------------
  const sourceOf = new Map();
  const cases = [...board.cases].sort((a, b) => String(a.caseId).localeCompare(String(b.caseId))).map((kase) => {
    const sources = sourceIds(kase).map((id) => byId.get(id)).filter(Boolean);
    const keys = new Set([...sources.map((event) => threadKey(event.subject)), kase.email?.subject ? threadKey(kase.email.subject) : null].filter(Boolean));
    for (const event of sources) sourceOf.set(event.id, kase.caseId);
    // Who the request came from, by address: a subject alone does not make a
    // thread when many senders share one mail domain.
    const senders = new Set([...sources.map((event) => lower(event.from)), lower(kase.email?.from)].filter(Boolean));
    // Whole identifiers written in the request's own reference ("job G40176"),
    // for an RFQ number the mail check logged that no "RFQ 1234" pattern holds.
    const named = new Set(String([kase.reference, kase.monitorReference].join(" ")).toUpperCase().split(/[^A-Z0-9-]+/).filter((word) => word.length >= 5 && /\d/.test(word)));
    return { kase, domains: caseDomains(kase), tokens: caseTokens({ lines: linesOf(kase), reference: kase.reference, monitorReference: kase.monitorReference }), rfqs: caseRfqNumbers(kase), named, keys, asked: ms(kase.askedAt), group: groupOf(kase), linked: [], chats: [], senders,
      // Every RFQ number the request's reference spells out, short ones too ("RFQ 77").
      rfqAll: new Set([...String([kase.reference, kase.monitorReference].join(" ")).matchAll(/\bRFQ\s*#?\s*-?\s*([A-Z0-9-]*\d[A-Z0-9-]*)/gi)].map((match) => rfqDigits(match[1])).filter(Boolean)),
      // Every part the request holds, short ones too ("X1"), letters and digits only.
      parts: new Set([...linesOf(kase).map((line) => line.partNumber), ...(kase.partNumbers || [])].map(letters).filter(Boolean)) };
  });
  const byCase = new Map(cases.map((entry) => [entry.kase.caseId, entry]));

  // The requests a message belongs to. A number decides when there is one: a
  // message naming numbers that are not the request's is not the request's,
  // whatever its thread. With no number, the thread decides.
  function casesOf(event) {
    const forced = overrides[event.id];
    if (forced) return { entries: forced.caseId && byCase.has(forced.caseId) ? [byCase.get(forced.caseId)] : [], by: "correction", shared: 0 };
    // The very email a request was built from is that request's.
    if (sourceOf.has(event.id)) return { entries: [byCase.get(sourceOf.get(event.id))], by: "source", shared: 0 };
    const domain = lower(event.customerDomain);
    const tokens = eventTokens(event);
    const mine = cases.filter((entry) => entry.domains.includes(domain));
    // Numbers decide only when they are a known request's. Numbers no request
    // of this customer has (a quote number, a size) leave it to the thread.
    const spelled = (event.rfqNumbers || []).map((number) => String(number).toUpperCase().replace(/\s+/g, "")).filter((number) => number.length >= 5);
    const byName = mine.filter((entry) => spelled.some((number) => entry.named.has(number)));
    if (byName.length && !mine.some((entry) => sharesToken(tokens, entry.tokens))) {
      if (byName.length > 1 && event.kind !== "quote-sent") { const open = byName.filter((entry) => entry.group !== "sent"); return { entries: open.length ? open : [[...byName].sort((a, b) => (b.asked || 0) - (a.asked || 0))[0]], by: "number", shared: 0 }; }
      return { entries: byName, by: "number", shared: 0 };
    }
    if (tokens.length && mine.some((entry) => sharesToken(tokens, entry.tokens))) {
      const numbers = (event.rfqNumbers || []).map(rfqDigits).filter(Boolean);
      const hits = mine.filter((entry) => sharesToken(tokens, entry.tokens) && !(numbers.length && entry.rfqs.length && !numbers.some((number) => entry.rfqs.some((own) => own === number || (number.length >= 4 && own.includes(number))))));
      // One email can price several requests, so a quote keeps every request it
      // names. A customer's message goes to one place: the request whose thread
      // it is in, else the ones still open, else the newest.
      if (hits.length > 1 && event.kind !== "quote-sent") {
        const key = threadKey(event.subject);
        const sameThread = hits.filter((entry) => entry.keys.has(key));
        const stillOpen = hits.filter((entry) => entry.group !== "sent");
        const narrowed = sameThread.length ? sameThread : stillOpen.length ? stillOpen : [[...hits].sort((a, b) => (b.asked || 0) - (a.asked || 0))[0]];
        return { entries: narrowed, by: "number", shared: 0 };
      }
      return { entries: hits, by: "number", shared: 0 };
    }
    const key = threadKey(event.subject);
    const inThread = mine.filter((entry) => key && entry.keys.has(key) && entry.asked != null && ms(event.at) >= entry.asked - HOUR);
    if (inThread.length <= 1) return { entries: inThread, by: "thread", shared: 0 };
    // Several requests came in under one subject ("RFQ"): the newest one asked
    // before the message is the likeliest, and the row says the thread is shared.
    const newest = [...inThread].sort((a, b) => b.asked - a.asked)[0];
    return { entries: [newest], by: "thread", shared: inThread.length };
  }
  const unlinked = [];
  for (const event of events) {
    const { entries, by, shared } = casesOf(event);
    if (!entries.length) { unlinked.push(event); continue; }
    for (const entry of entries) entry.linked.push({ event, by, shared });
  }

  // ---- front desk chat chases against the mail ------------------------------
  const chatRows = [];
  for (const thread of [...(board.chasing?.unmatched || [])].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    const key = threadKey(thread.subject);
    const forced = overrides[`chat:${thread.id}`];
    const sameThread = events.filter((event) => key.length >= 3 && (threadKey(event.subject) === key || (key.length >= 10 && threadKey(event.subject).includes(key))));
    const agreeing = sameThread.filter((event) => companyAgrees(thread.company, [domainLabel(event.customerDomain), ...cases.filter((entry) => entry.domains.includes(lower(event.customerDomain))).map((entry) => entry.kase.customer)]));
    const domains = [...new Set(agreeing.map((event) => lower(event.customerDomain)))];
    const threads = [...new Set(agreeing.map((event) => `${lower(event.customerDomain)}|${threadKey(event.subject)}`))];
    const row = { thread, key, domain: domains.length === 1 ? domains[0] : null, mailThread: threads.length === 1 ? threads[0] : null, candidates: [] };
    if (forced) { row.forced = forced; row.caseIds = forced.caseId ? [forced.caseId] : []; }
    else if (row.mailThread) {
      const at = ms(thread.firstAt) ?? ms(thread.lastAt);
      const near = agreeing.filter((event) => Math.abs(ms(event.at) - at) <= 21 * 86400e3);
      row.events = near;
      // The request behind the newest message the chase could be about.
      const upTo = [...near].filter((event) => ms(event.at) <= (ms(thread.lastAt) ?? at) + HOUR).sort((a, b) => ms(b.at) - ms(a.at));
      const hit = upTo.map((event) => casesOf(event).entries).find((entries) => entries.length) || [];
      const open = hit.filter((entry) => entry.group !== "sent");
      row.caseIds = (open.length ? open : hit).sort((a, b) => (b.asked || 0) - (a.asked || 0)).slice(0, 1).map((entry) => entry.kase.caseId);
    } else {
      row.caseIds = [];
      // No one thread to tie it to: show what could answer it, and decide nothing.
      const sameCompany = events.filter((event) => event.kind === "quote-sent" && ms(event.at) > (ms(thread.firstAt) ?? 0) && companyAgrees(thread.company, [domainLabel(event.customerDomain)]));
      row.candidates = sameCompany.slice(-3).map((event) => ({ at: event.at, subject: event.subject, note: event.note, why: threads.length > 1 ? "several threads share this subject" : "same company, different subject" }));
    }
    for (const caseId of row.caseIds) byCase.get(caseId)?.chats.push(thread);
    chatRows.push(row);
  }

  // ---- each request's state -------------------------------------------------
  const items = [];
  for (const entry of cases) {
    const { kase } = entry;
    const linked = entry.linked.filter(({ event }) => entry.asked == null || ms(event.at) >= entry.asked - HOUR);
    const asks = linked.filter(({ event }) => ASKING_KINDS.has(event.kind));
    const quotes = linked.filter(({ event }) => event.kind === "quote-sent");
    const drops = linked.filter(({ shared }) => !shared).filter(({ event, by }) => event.kind !== "quote-sent" && event.kind !== "ack" && lower(event.from).split("@")[1] !== ownDomain() && withdrawalNote(event));
    const chatAt = entry.chats.map((thread) => ms(thread.lastAt)).filter(Boolean).sort((a, b) => b - a)[0] || null;
    const boardSentAt = ms(kase.progress?.find?.((step) => step.key === "sent" && step.done)?.at);
    // A built request carries its own sent date (empty when no source dates
    // the quote). The progress step can hold the old monitor's last look
    // instead, so it dates a quote only for a record without that field.
    const stepSentAt = "lastSentAt" in kase ? null : boardSentAt;
    const firstQuoteAt = [ms(kase.lastSentAt), stepSentAt, ...quotes.map(({ event }) => ms(event.at))].filter(Boolean).sort((a, b) => a - b)[0] || null;
    const lastQuoteAt = [ms(kase.lastSentAt), stepSentAt, ...quotes.map(({ event }) => ms(event.at))].filter(Boolean).sort((a, b) => b - a)[0] || null;
    // Any word from the customer counts, whatever kind the mail check gave it:
    // an email, or a call the front desk logged.
    const heardAt = [...linked.filter(({ event }) => inbound(event)).map(({ event }) => ms(event.at)), chatAt, kase.followup ? ms(kase.followup.lastAt) : null, kase.mailChase ? ms(kase.mailChase.at) : null,
      // A later ask saved on the request itself is the customer's word too.
      kase.chasedAt && kase.chasedAt !== kase.askedAt ? ms(kase.chasedAt) : null].filter(Boolean);
    const lastInbound = linked.filter(({ event }) => inbound(event)).sort((a, b) => ms(b.event.at) - ms(a.event.at))[0] || null;
    const lastCustomerAt = heardAt.length ? Math.max(...heardAt) : null;
    const lastDrop = [...drops].sort((a, b) => ms(b.event.at) - ms(a.event.at))[0] || null;
    const reminders = [
      ...asks.filter(({ event }) => event.kind === "followup").map(({ event }) => ({ source: "email", at: event.at, note: event.note })),
      ...entry.chats.map((thread) => ({ source: "front desk chat", at: thread.lastAt, note: thread.note || thread.label })),
      ...(kase.followup && !entry.chats.includes(kase.followup) ? [{ source: "front desk chat", at: kase.followup.lastAt, note: kase.followup.note || kase.followup.label }] : []),
    ].sort((a, b) => ms(a.at) - ms(b.at));
    const shared = Math.max(0, ...linked.map((link) => link.shared));
    const proven = entry.group === "sent";
    const threadQuotes = quotes.filter(({ by }) => by !== "number");
    let lane, reason;
    // Only a quote known to be this request's answers the customer. A price
    // seen in the thread alone never clears a question asked after the last
    // known quote.
    // The board's progress date can be the monitor's last look rather than
    // the day the quote went out, so it is not used to clear anything.
    // A quote that names only other parts is another request's, even under
    // one of this request's RFQ numbers.
    const namesOurs = ({ event, by }) => { if (by === "correction" || by === "source") return true; const named = (event.partNumbers || []).map(letters).filter(Boolean); 
      // Mail writes one part several ways (a revision letter, a dash number),
      // so a part that contains the request's, or is contained in it, is the same.
      const same = (part) => entry.parts.has(part) || entry.named.has(part) || [...entry.parts].some((own) => own.length >= 4 && part.length >= 4 && (own.includes(part) || part.includes(own)));
      if (named.length && entry.parts.size) return named.some(same);
      // With no part named, a number that only falls inside a range of RFQ
      // numbers does not say which of them the quote answers.
      const theirs = (event.rfqNumbers || []).map(rfqDigits).filter(Boolean);
      return !theirs.length || !entry.rfqAll.size || theirs.some((number) => entry.rfqAll.has(number)); };
    // The board's last-sent date is the newest quote it tied to the request,
    // by RFQ number too. When that is a quote for other parts only, it dates
    // nothing here.
    const othersAt = new Set(quotes.filter((quote) => quote.by !== "thread" && !namesOurs(quote)).map(({ event }) => ms(event.at)));
    const boardKnownAt = othersAt.has(ms(kase.lastSentAt)) ? null : ms(kase.lastSentAt);
    const knownQuoteAt = [boardKnownAt, ...quotes.filter((quote) => quote.by !== "thread" && namesOurs(quote)).map(({ event }) => ms(event.at))].filter(Boolean).sort((a, b) => b - a)[0] || null;
    // A quote answers the customer's last message only when it is about the
    // same part: on a request with several parts, a later quote for one part
    // leaves a question about another unanswered.
    const askedParts = lastInbound && ms(lastInbound.event.at) === lastCustomerAt ? (lastInbound.event.partNumbers || []).map(letters).filter(Boolean) : [];
    const alike = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a)));
    const leavesItOpen = (event) => { const quoted = (event.partNumbers || []).map(letters).filter(Boolean); return ms(event.at) > lastCustomerAt && askedParts.length > 0 && quoted.length > 0 && !quoted.some((part) => askedParts.some((asked) => alike(part, asked))); };
    const known = quotes.filter((quote) => quote.by !== "thread" && namesOurs(quote));
    const openAt = new Set(known.filter(({ event }) => leavesItOpen(event)).map(({ event }) => ms(event.at)));
    const answeringAt = [openAt.has(boardKnownAt) ? null : boardKnownAt, ...known.filter(({ event }) => !leavesItOpen(event)).map(({ event }) => ms(event.at))].filter(Boolean).sort((a, b) => b - a)[0] || null;
    const answeredAt = proven ? (answeringAt || entry.asked || lastQuoteAt) : lastQuoteAt;
    const cameBack = lastCustomerAt && answeredAt && lastCustomerAt > answeredAt && lastCustomerAt >= windowStart;
    const lastWords = lastInbound && ms(lastInbound.event.at) === lastCustomerAt ? lastInbound.event.note : (reminders.at(-1)?.note || "");
    // Wording never moves a request (owner's choice): a note that reads like
    // a withdrawal is shown as a label on the row, in the list it would be in
    // anyway, for a person to judge.
    const looksWithdrawn = lastDrop && !heardAt.some((at) => at > ms(lastDrop.event.at)) ? lastDrop.event : null;
    if (proven) {
      if (cameBack) { lane = "needs-follow-up"; reason = `Quote went out; the customer wrote again after it: ${lastWords}`; }
      else { lane = "sent"; reason = kase.state; }
    } else if (kase.reopened) {
      lane = "needs-follow-up"; reason = kase.state;
    } else if (quotes.length) {
      const first = [...quotes].sort((a, b) => ms(a.event.at) - ms(b.event.at))[0];
      if (cameBack) { lane = "needs-follow-up"; reason = `A QPC price went out in this thread; the customer wrote again after it: ${lastWords}`; }
      else { lane = "confirm"; reason = `A QPC price went out in this request's email thread (${first.event.note}). Confirm it covers every line${shared > 1 ? `; ${shared} requests share this subject` : ""}.`; }
    } else if (entry.group === "decided") {
      lane = "confirm"; reason = "Price decided; no quote seen going out. Confirm it was sent.";
    } else {
      lane = "needs-pricing"; reason = entry.group === "facts" ? "No price yet: a fact is missing" : "Ready for a price decision";
    }
    // Our own replies without a price, as the mail check labelled them. They
    // move a request only out of "needs pricing", and only two ways: the last
    // reply asked the customer for something and the customer has not written
    // since (waiting), or the last reply could not be read and may be the
    // quote (confirm). A receipt or a reply with no label moves nothing.
    // A reply label moves a request only when the reply is surely about it:
    // in its own thread, or naming one of its numbers exactly. A near-miss
    // number ("AB-1000" inside "AB-10000") shows the reply and moves nothing.
    // ... and only when it went to someone who wrote on this request: a
    // shared mail domain or a reused subject is not enough.
    // A message tied to the request by its subject alone does not make its
    // sender one of them.
    const writers = new Set([...entry.senders, ...linked.filter(({ event, by }) => inbound(event) && by !== "thread").map(({ event }) => lower(event.from))].filter(Boolean));
    const surely = ({ event, by, shared: sharedThread }) => {
      if (by === "correction") return true;
      if (!(event.to || []).some((address) => writers.has(lower(address)))) return false;
      if (by === "source") return true;
      // Another RFQ number is another request, whatever part they share.
      const theirRfqs = (event.rfqNumbers || []).map(rfqDigits).filter(Boolean);
      if (theirRfqs.length && entry.rfqAll.size && !theirRfqs.some((number) => entry.rfqAll.has(number))) return false;
      // Every identifier counts, however short ("X1" is not "X2").
      const parts = (event.partNumbers || []).map(letters).filter(Boolean), numbers = (event.rfqNumbers || []).map(letters).filter(Boolean);
      // A reply that names nothing is its thread's, unless several requests
      // share that subject: then nothing says which. One that names something
      // must name this request's, exactly.
      if (!parts.length && !numbers.length) return by === "thread" && !sharedThread;
      // Naming only other parts makes it about those, even under one RFQ number.
      if (parts.length && entry.parts.size && !parts.some((part) => entry.parts.has(part) || entry.named.has(part))) return false;
      return parts.some((part) => entry.parts.has(part) || entry.named.has(part)) || numbers.some((number) => entry.tokens.includes(number) || entry.named.has(number) || (rfqDigits(number).length >= 4 && entry.rfqs.includes(rfqDigits(number))));
    };
    const sure = new Set(linked.filter(({ event }) => event.kind === "ack").filter(surely).map(({ event }) => event.id));
    const replies = linked.filter(({ event }) => event.kind === "ack").map(({ event }) => event).sort((a, b) => (ms(a.at) - ms(b.at)) || String(a.id).localeCompare(String(b.id)));
    const lastReply = replies.at(-1) || null, firstReceipt = replies.find((event) => event.reply === "receipt") || null;
    const lastAsked = replies.filter((event) => event.reply === "asked" && sure.has(event.id)).at(-1) || null;
    const wroteAfter = (event) => heardAt.some((at) => at > ms(event.at));
    // A later receipt or "working on it" from us answers neither: the ask
    // stands until the customer writes, and an unreadable reply stands until
    // a quote we can read goes out after it.
    const waitingOn = lastAsked && !wroteAfter(lastAsked) && ms(lastAsked.at) >= now.getTime() - WAIT_DAYS * 86400e3 ? lastAsked : null;
    const unreadReply = replies.filter((event) => event.reply === "unread" && sure.has(event.id) && !(knownQuoteAt && knownQuoteAt > ms(event.at))).at(-1) || null;
    if (unreadReply && (lane === "needs-pricing" || lane === "sent")) { lane = "confirm"; reason = `Our reply could not be read and may be the quote: ${unreadReply.note || "no note"}`; }
    // The customer wrote after the quote and our answer could not be read:
    // confirm it, unless the customer has written again since.
    else if (unreadReply && lane === "needs-follow-up" && !wroteAfter(unreadReply)) { lane = "confirm"; reason = `The customer wrote again after the quote (${lastWords}); our reply could not be read. Confirm it answered them.`; }
    else if (waitingOn && lane === "needs-pricing") { lane = "waiting"; reason = `Asked the customer and no answer has come in: ${waitingOn.note || "no note"}`; }
    items.push({
      key: `case:${kase.caseId}`, type: "request", lane, reason, customer: kase.customer, reference: kase.reference, caseId: kase.caseId, boardState: kase.state, boardGroup: entry.group,
      asked: kase.askedAt || null, due: kase.dueDate || null, firstPriceSent: firstQuoteAt ? new Date(firstQuoteAt).toISOString() : null, lastPriceSent: (proven ? knownQuoteAt : lastQuoteAt) ? new Date(proven ? knownQuoteAt : lastQuoteAt).toISOString() : null,
      lastCustomerRequest: lastCustomerAt ? new Date(lastCustomerAt).toISOString() : null, lastHeard: lastCustomerAt ? new Date(lastCustomerAt).toISOString() : null, reminders, shared,
      // Things to check that change no lane.
      flags: [linesOf(kase).some((line) => line.quantity == null || line.quantity === "") ? "a line has no quantity" : null, shared > 1 ? `${shared} requests share this email subject` : null, looksWithdrawn ? "may be withdrawn" : null,
        linesOf(kase).some((line) => line.decided?.choice === "correction") ? "correction requested" : null].filter(Boolean),
      looksWithdrawn: looksWithdrawn ? { at: looksWithdrawn.at, note: looksWithdrawn.note || "", id: looksWithdrawn.id } : null,
      quoteMessageIds: quotes.map(({ event }) => event.id),
      reply: lastReply ? { last: brief(lastReply), firstReceipt: brief(firstReceipt), answered: lastAsked && wroteAfter(lastAsked) ? brief(lastAsked) : null, waitingOn: brief(waitingOn), unreadReply: brief(unreadReply), unread: Boolean(unreadReply) } : null,
      evidence: linked.map(({ event, by }) => ({ id: event.id, at: event.at, kind: event.kind, by })), threadQuoteCount: threadQuotes.length,
    });
  }

  // ---- what is left with no request: mail rows and chat chases ---------------
  const setAside = (key, lastAt) => { const entry = (board.triage || {})[key]; return entry && (!lastAt || String(lastAt) <= String(entry.at)) ? entry : null; };
  // A call already on a request is that request's reminder, and no mail row's.
  const chatByMailThread = new Map(chatRows.filter((row) => row.mailThread && !row.caseIds.length).map((row) => [row.mailThread, row]));
  const usedChat = new Set();
  for (const row of [...(board.mailFound || [])].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    const key = `mail:${row.id}`;
    const base = { key, type: "message", customer: row.monitor?.customer || row.customerDomain, reference: row.subject, sourceRow: { kind: "mail", id: row.id }, due: row.dueDate || (row.monitor && row.monitor.matchedBy !== "customer" ? row.monitor.dueDate : null) || null, lastCustomerRequest: row.at, firstPriceSent: null, lastPriceSent: null, reminders: [], candidates: [] };
    const { entries, by } = casesOf(row);
    // A message is folded into a request only when the request covers every
    // part and RFQ number it names. One that also names something else keeps
    // its own row, so the rest is never hidden behind a request already sent.
    // A part number must be one of the request's own; only an RFQ number is
    // compared by its digits ("ZZ-5001" is not "RFQ 5001").
    // Every part counts, however short its number.
    const covered = (row.partNumbers || []).map(letters).filter(Boolean).every((part) => entries.some((entry) => entry.parts.has(part) || entry.named.has(part))) && (row.rfqNumbers || []).map(letters).filter(Boolean).every((number) => entries.some((entry) => entry.tokens.includes(number) || entry.named.has(number) || (rfqDigits(number) && entry.rfqAll.has(rfqDigits(number)))));
    // ... and only a message from the request's own time is in its history.
    // By thread alone, only a message from someone the request came from, or
    // one of our own to them, is the request's.
    const sameSender = by !== "thread" || entries.some((entry) => entry.senders.has(lower(row.from)));
    const inHistory = sameSender && entries.some((entry) => entry.asked == null || ms(row.at) >= entry.asked - HOUR);
    // The email a request was built from, and a hand correction, are that
    // request's whatever they name.
    // A row with no date cannot be placed in the request's history, so it
    // keeps its own row.
    // Even the email a request was built from keeps its own row when it names
    // something the request does not cover.
    // A new request matched by its part or number alone is folded in only
    // while that request is still to be priced. Once a price is decided or
    // sent, the same part asked for again is a new request and keeps its row.
    const target = entries.length ? items.find((item) => item.key === `case:${entries[0].kase.caseId}`) : null;
    const newAsk = row.kind === "rfq" && by === "number" && !["needs-pricing", "waiting"].includes(target?.lane);
    if (entries.length && (by === "correction" || (ms(row.at) != null && covered && inHistory && !newAsk))) { items.push({ ...base, lane: null, mergedInto: `case:${entries[0].kase.caseId}`, reason: `Same ${by === "number" ? "part or RFQ number" : by === "source" ? "email the request was built from" : by === "correction" ? "request (corrected by hand)" : "email thread"} as ${entries[0].kase.caseId}` }); continue; }
    const chat = chatByMailThread.get(`${lower(row.customerDomain)}|${threadKey(row.subject)}`);
    if (chat) {
      usedChat.add(chat.thread.id); base.reminders.push({ source: "front desk chat", at: chat.thread.lastAt, note: chat.thread.note || chat.thread.label });
      // The call is the customer's latest word when it came after the email.
      if (ms(chat.thread.lastAt) != null && (ms(row.at) == null || ms(chat.thread.lastAt) > ms(row.at))) base.lastCustomerRequest = chat.thread.lastAt;
    }
    const triage = row.kind === "followup" || row.kind === "question" ? null : setAside(`mail|${row.customerDomain}|${String(row.subject).replace(/^(re|fw|fwd):\s*/gi, "")}`, row.at);
    // A price that went out in the same thread after the message.
    let lane, reason;
    if (triage) { lane = /protected/i.test(triageGroup(triage.reason)) ? "protected" : "set-aside"; reason = `Set aside (${triageGroup(triage.reason)}): ${triage.reason}`; }
    else if (row.kind === "secure") { lane = "protected"; reason = "Protected message: someone with access has to open it"; }
    else if (row.kind === "rfq") { lane = "needs-pricing"; reason = `New request, no price page yet: ${row.note}`; }
    else { lane = "needs-follow-up"; reason = `${row.kind === "followup" ? "Customer is chasing" : "Customer asked"}: ${row.note}`; }
    if (row.kind === "followup") base.reminders.unshift({ source: "email", at: row.at, note: row.note });
    // Our own replies in the same thread, read the way a request's are.
    const sameThread = events.filter((event) => lower(event.customerDomain) === lower(row.customerDomain) && threadKey(event.subject) === threadKey(row.subject) && ms(row.at) != null && ms(event.at) != null && ms(event.at) > ms(row.at));
    // A reply that names a part or RFQ number this message does not is about
    // something else in the same thread, and moves nothing here.
    const partsOf = (event) => (event.partNumbers || []).map(letters).filter(Boolean);
    const digits = (event) => (event.rfqNumbers || []).map(rfqDigits).filter(Boolean);
    const aboutThis = (event) => {
      // It went to the person who wrote this message.
      if (!(event.to || []).some((address) => lower(address) === lower(row.from))) return false;
      // Two different RFQ numbers are two requests, whatever part they share.
      if (digits(event).length && digits(row).length && !digits(event).some((number) => digits(row).includes(number))) return false;
      // One that names nothing is its thread's; one that names something
      // must name what this message names, short numbers too.
      // Parts are compared with parts and RFQ numbers with RFQ numbers.
      if (!partsOf(event).length && !digits(event).length) return true;
      // Naming only other parts makes it about those, even under one RFQ number.
      if (partsOf(event).length && partsOf(row).length && !partsOf(event).some((part) => partsOf(row).includes(part))) return false;
      return partsOf(event).some((part) => partsOf(row).includes(part)) || digits(event).some((number) => digits(row).includes(number));
    };
    const replies = sameThread.filter((event) => event.kind === "ack" && aboutThis(event));
    // A price that went out in the same thread after the message, and not
    // under another part or RFQ number.
    const heard = (event) => sameThread.some((other) => inbound(other) && ms(other.at) > ms(event.at)) || Boolean(chat && ms(chat.thread.lastAt) > ms(event.at));
    const answer = sameThread.find((event) => event.kind === "quote-sent" && aboutThis(event)) || null;
    if (answer && lane !== "protected" && lane !== "set-aside") { lane = "confirm"; reason = `A QPC price went out in this thread after it (${answer.note}). Confirm it answers this.`; base.firstPriceSent = answer.at;
      // The customer came back after that price: they are owed an answer.
      if (heard(answer)) { lane = "needs-follow-up"; reason = `A price went out ${answer.at.slice(0, 10)}; the customer came back after it. Check receipt and scope before resending.`; } }
    const lastReply = replies.at(-1) || null;
    const lastAsked = replies.filter((event) => event.reply === "asked").at(-1) || null;
    const waitingOn = lastAsked && !heard(lastAsked) && ms(lastAsked.at) >= now.getTime() - WAIT_DAYS * 86400e3 ? lastAsked : null;
    const unreadReply = replies.filter((event) => event.reply === "unread" && !sameThread.some((other) => other.kind === "quote-sent" && aboutThis(other) && ms(other.at) > ms(event.at))).at(-1) || null;
    if (lane === "needs-pricing" || lane === "needs-follow-up") {
      if (unreadReply) { lane = "confirm"; reason = `Our reply could not be read and may be the quote: ${unreadReply.note || "no note"}`; }
      // Only a request still to be priced waits on the customer.
      else if (waitingOn && lane === "needs-pricing") { lane = "waiting"; reason = `Asked the customer and no answer has come in: ${waitingOn.note || "no note"}`; }
    }
    // Order work is a label too, never a move.
    const flags = [lane !== "protected" && lane !== "set-aside" && isOrderWork(row) ? "may be order work" : null].filter(Boolean);
    items.push({ ...base, lane, reason, flags, replied: row.reply ? row.reply.at : null, quoteMessageIds: answer ? [answer.id] : [],
      reply: lastReply ? { last: brief(lastReply), firstReceipt: brief(replies.find((event) => event.reply === "receipt") || null), answered: lastAsked && heard(lastAsked) ? brief(lastAsked) : null, waitingOn: brief(waitingOn), unreadReply: brief(unreadReply), unread: Boolean(unreadReply) } : null });
  }
  for (const row of chatRows) {
    const { thread } = row;
    const key = `chat:${thread.id}`;
    const base = { key, type: "front desk chase", customer: thread.company, reference: thread.subject, sourceRow: { kind: "chat", id: thread.id }, link: thread.email?.link || null, lastCustomerRequest: thread.lastAt, firstPriceSent: null, lastPriceSent: null, reminders: [{ source: "front desk chat", at: thread.lastAt, note: thread.note || thread.label }], candidates: row.candidates };
    if (row.caseIds.length) { items.push({ ...base, lane: null, mergedInto: `case:${row.caseIds[0]}`, reason: `Reminder on ${row.caseIds[0]}${row.forced ? " (corrected by hand)" : ""}` }); continue; }
    if (usedChat.has(thread.id)) { const mail = (board.mailFound || []).find((item) => `${lower(item.customerDomain)}|${threadKey(item.subject)}` === row.mailThread); items.push({ ...base, lane: null, mergedInto: `mail:${mail.id}`, reason: "Same thread as the customer's own email" }); continue; }
    const after = (row.events || []).filter((event) => event.kind === "quote-sent" && ms(event.at) > ms(thread.lastAt));
    if (after.length) { items.push({ ...base, lane: "confirm", reason: `A QPC price went out in this thread after the chase (${after[0].note}). Confirm it answers the chase.`, firstPriceSent: after[0].at, quoteMessageIds: after.map((event) => event.id) }); continue; }
    const before = (row.events || []).filter((event) => event.kind === "quote-sent");
    if (before.length) { items.push({ ...base, lane: "needs-follow-up", reason: `A price went out ${before.at(-1).at.slice(0, 10)}; the customer chased after it. Check receipt and scope before resending.`, firstPriceSent: before[0].at }); continue; }
    items.push({ ...base, lane: "needs-follow-up", reason: row.candidates.length ? `Front desk chase with no certain match. Possible answer: ${row.candidates.map((candidate) => `${candidate.at.slice(0, 10)} "${candidate.subject}" (${candidate.why})`).join("; ")}` : "Front desk chase; no reply with a price found" });
  }

  // ---- requests only the mail monitor lists (no page, no mail row) ------------
  const monitorSeen = new Set([...(board.mailFound || []), ...(board.chasing?.unmatched || [])].map((row) => row.monitor?.matchedBy !== "customer" && row.monitor?.reference).filter(Boolean));
  const monitorLists = [["withoutPage", "needs-pricing", "Waiting for a price, no price page yet"], ["owed", "needs-pricing", "Acknowledged, quote still owed"], ["openAfterQuote", "needs-follow-up", "Quote went out; a price or quantity question is open"]];
  for (const [list, into, why] of monitorLists) for (const row of board.monitor?.[list] || []) {
    const key = `monitor:${row.customer}|${row.reference}`;
    if (monitorSeen.has(row.reference) || items.some((item) => item.key === key)) continue;
    const triage = setAside(`monitor|${row.customer}|${row.reference}`, row.lastActivityAt);
    const lane = triage ? (/protected/i.test(triageGroup(triage.reason)) ? "protected" : "set-aside") : into;
    items.push({ key, type: "message", customer: row.customer, reference: row.reference, sourceRow: { kind: "monitor", id: row.reference }, link: row.rfqLink || null, due: row.dueDate || null, lane, flags: [!triage && list === "withoutPage" && row.pricing === false ? "may be order work" : null].filter(Boolean),
      reason: triage ? `Set aside (${triageGroup(triage.reason)}): ${triage.reason}` : `${why}: ${row.status || "no status recorded"}`, lastCustomerRequest: row.lastActivityAt || null, firstPriceSent: null, lastPriceSent: null, reminders: [], candidates: [] });
  }

  const shown = items.filter((item) => item.lane);
  const counts = Object.fromEntries(LANES.map((lane) => [lane, shown.filter((item) => item.lane === lane).length]));
  const quoteMessages = new Set(events.filter((event) => event.kind === "quote-sent").map((event) => event.id));
  return { items, counts, merged: items.filter((item) => item.mergedInto).length, quoteMessages: quoteMessages.size, unlinkedQuotes: unlinked.filter((event) => event.kind === "quote-sent").length };
}
