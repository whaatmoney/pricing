// Customer notes for Part Memory. The ticket ledger keeps confirmed facts about each customer:
// what it requires, its terms, its contacts. These join those facts to line items by customer
// name, so whoever opens a line sees what that customer asks for beside what was typed on the
// order. Kept apart from core.js on purpose: the pricing bot fingerprints core.js, and a change
// there would reissue its price pages.

const text = (value) => (value == null ? "" : String(value)).trim();

// The four kinds of fact the ledger keeps, in the order the page lists them.
export const KINDS = ["requirement", "terms", "contact", "note"];
export const KIND_LABELS = { requirement: "Requirements", terms: "Terms", contact: "Contacts", note: "Notes" };

// What identifies a customer: the letters and digits of its name, with "&" read as "AND", and the
// company-form words at the end ("INC", "LLC", "CORP") set apart. "Acme Mfg, LLC" and "ACME MFG"
// have the same key. Nothing looser than that joins: a name that only starts the same, or shares
// a word, is a different customer until a person says otherwise (see `matches` below).
//
// The form is kept because two companies can differ in nothing else: "Acme Engineering Corp" and
// "Acme Engineering LLC" are two customers. See buildCustomerNotesIndex for how it is used.
const FORMS = { INC: "INC", INCORPORATED: "INC", LLC: "LLC", "L L C": "LLC", CORP: "CORP", CORPORATION: "CORP", CO: "CO", COMPANY: "CO", LTD: "LTD", LP: "LP" };
const FORM = /(?: (?:INC|INCORPORATED|LLC|L L C|CORP|CORPORATION|CO|COMPANY|LTD|LP))+$/;
//
// Letters and digits of any alphabet count. An accent is folded onto its letter ("É" reads as
// "E"), so "Éon Fixtures" is EONFIXTURES and can never be taken for "On Fixtures".
export function customerName(value) {
  const words = text(value).normalize("NFKD").replace(/\p{M}+/gu, "").toUpperCase().replace(/&/g, " AND ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const tail = (FORM.exec(words) || [""])[0];
  const form = (tail.match(/L L C|[A-Z]+/g) || []).map((word) => FORMS[word]).join(" ");
  return { key: words.slice(0, words.length - tail.length).replace(/ /g, ""), form };
}
export const customerKey = (value) => customerName(value).key;

// An end-user cell that names nobody.
const NOBODY = new Set(["NA", "NONE", "TBD", "UNKNOWN", "SAME", "SEEABOVE"]);

// A date the page can print: YYYY-MM-DD that is a real calendar day, else blank.
export function isoDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value ? value : "";
}

const MAX_SOURCE = 200;

// Only a fact the page can show is kept: a known kind and some text. A fact is never dropped for
// its length: a long requirement is still a requirement, and leaving it out would read as the
// customer having none.
function usableFacts(list) {
  const facts = [];
  for (const raw of Array.isArray(list) ? list : []) {
    if (!raw || typeof raw !== "object" || !KINDS.includes(raw.kind)) continue;
    const body = text(raw.text);
    if (!body) continue;
    facts.push({
      id: Number.isInteger(raw.id) && raw.id > 0 ? raw.id : null,
      kind: raw.kind,
      text: body,
      date: isoDate(raw.date),
      source: text(raw.source).slice(0, MAX_SOURCE),
    });
  }
  return facts;
}

// file.customers: [{ name, facts: [{ id, kind, text, date, source }], matches: [{ name, confirmed }] }]
// `name` is the customer as the ledger writes it. `matches` lists other names the export uses for
// the same customer, each one a person's call: confirmed is true only once that person agreed.
//
// Ledger names with the same key are one customer, and their facts are shown together, as long as
// they carry at most one company form between them ("Acme Mfg" and "Acme Mfg, LLC"). When two of
// them carry different forms ("Corp" and "LLC") they are different companies: each keeps its own
// facts, and a line joins only to the one whose form it has.
// The same holds for the export's name. A line whose name carries a form joins only to a ledger
// customer with that form or with none: "Acme Engineering LLC" never takes the notes of "Acme
// Engineering Corp", whether or not the ledger also holds an LLC. Only a listed match can say
// the two are one customer.
// A match is the export's name in full, form included. It never takes a name some customer
// already answers to, and a name two different customers both list as a match joins to neither.
export function buildCustomerNotesIndex(file) {
  const groups = new Map();
  let facts = 0;
  const withMatches = [];
  for (const raw of Array.isArray(file?.customers) ? file.customers : []) {
    const name = text(raw?.name);
    const { key, form } = customerName(name);
    const list = usableFacts(raw?.facts);
    if (!key || !list.length) continue;
    facts += list.length;
    if (!groups.has(key)) groups.set(key, []);
    const customer = { name, form, facts: list };
    groups.get(key).push(customer);
    withMatches.push([customer, raw.matches]);
  }
  // own: key -> { one } when the names are one customer, or { byForm } when they are several.
  const own = new Map();
  const merged = new Map();
  const customers = new Set();
  for (const [key, list] of groups) {
    const forms = new Set(list.map((customer) => customer.form).filter(Boolean));
    const byForm = new Map();
    for (const customer of list) {
      const slot = forms.size > 1 ? customer.form : "";
      const kept = byForm.get(slot);
      if (kept) kept.facts.push(...customer.facts); else byForm.set(slot, { name: customer.name, facts: [...customer.facts] });
      if (customer.form) byForm.get(slot).form = customer.form;
      merged.set(customer, byForm.get(slot));
    }
    for (const customer of byForm.values()) customers.add(customer);
    own.set(key, forms.size > 1 ? { byForm } : { one: byForm.get("") });
  }
  for (const customer of customers) customer.form = customer.form || "";
  const matched = new Map();
  const contested = new Set();
  for (const [source, matches] of withMatches) {
    const customer = merged.get(source);
    for (const match of Array.isArray(matches) ? matches : []) {
      const matchedFrom = text(match?.name);
      const { key, form } = customerName(matchedFrom);
      const full = `${key}|${form}`;
      if (!key || ownCustomer(own, key, form) || contested.has(full)) continue;
      const other = matched.get(full);
      if (other && other.customer !== customer) { matched.delete(full); contested.add(full); continue; }
      matched.set(full, { customer, matchedFrom, confirmed: match.confirmed === true });
    }
  }
  return { own, matched, customers: customers.size, facts };
}

// The ledger customer that answers to this key and company form by its own name, or null. Two
// different forms never answer to each other; a name with no form answers to the one customer
// that holds the key.
function ownCustomer(own, key, form) {
  const group = own.get(key);
  if (!group) return null;
  if (group.byForm) return group.byForm.get(form) || null;
  return form && group.one.form && group.one.form !== form ? null : group.one;
}

// The ledger customer for a name as the export writes it: { customer, matchedFrom, confirmed }, or null.
function findCustomer(index, value) {
  const { key, form } = customerName(value);
  if (!key) return null;
  const customer = ownCustomer(index.own, key, form);
  if (customer) return { customer, matchedFrom: "", confirmed: true };
  return index.matched.get(`${key}|${form}`) || null;
}

// Where in a job a note matters. The ledger files a note by kind (requirement, terms, contact,
// note), which is how the ledger is kept; a person working a job looks by the step they are on.
// The order here is the order a job runs, and the order the page lists the steps in.
export const NOTE_TOPICS = [
  { key: "order", label: "Order and contract review", short: "Order" },
  { key: "receive", label: "Receiving", short: "Receiving" },
  { key: "clean", label: "Cleaning and inspection", short: "Cleaning" },
  { key: "pack", label: "Packaging and labels", short: "Packaging" },
  { key: "paper", label: "Certs and paperwork", short: "Paperwork" },
  { key: "ship", label: "Shipping", short: "Shipping" },
  { key: "bill", label: "Billing", short: "Billing" },
  { key: "problem", label: "Damage, NCRs and scrap", short: "Problems" },
  { key: "general", label: "General", short: "General" },
  { key: "people", label: "Contacts", short: "Contacts" },
];

// The words that place a note. A note is read, never reworded: these only decide which heading
// it sits under.
const TOPIC_WORDS = [
  ["bill", /\b(invoic\w*|accounts payable|ap (invoices?|email|address)|pay(s|ing|ment|ments)?|paid|net \d+|credit|cod|prepa(y|ys|id|yment)|tax\w*|w-?9|remit\w*|bill(s|ed|ing|able)?|charg(e|es|ed)|card on file)\b/g],
  ["problem", /\b(ncrs?|nonconform\w*|non-conform\w*|scrap\w*|sdrs?|mrb|rejects?|rejected|rejection|damag\w*|short counts?|shortages?|discrepan\w*|rework\w*|fail(s|ed|ure|ures)?|hard stop|escalat\w*|corrective actions?|complaints?|anomaly|extras)\b/g],
  ["receive", /\b(receiving|as received|received condition|incoming inspection)\b/g],
  ["paper", /\b(certs?|certif(y|ies|icate|icates|ication|ications)|cocs?|cofcs?|c of c|cfc|test (reports?|notes)|lab (test )?(notes|forms?)|pack(ing)? slips?|slips?|paperwork|signed|serial numbers?|photos?|pictures?|data packages?|lot[- ]trac\w+|records? (are|is) retained|forms?)\b/g],
  ["pack", /\b(packag\w*|pack(ed|ing)?|bag\w*|labels?|label(ed|ing)|tags?|tagg\w+|totes?|box(es|ed|ing)?|bubble|seal(ed|ing)|nitrogen|purg\w+|caps?|capp\w+|covers?|wrap\w*|bulk|individually|foam|tape|crat\w+|pallet\w*|desiccant|poly|nylon)\b/g],
  ["order", /\b(acknowledg\w*|portal|promise dates?|quot(e|es|ed|ing)|rfqs?|pric(e|es|ed|ing)|revised po|po numbers?|scr|contract review|travelers?|routers?|lead times?|turn(around)?|business days?|lines per day|expedit\w+|blanket|purchase orders?|pos? (must|arrive|description|quantity|call|calls)|open order|special instructions|nadcap|approved (supplier|special processor)\w*|fees?|sow|statement of work)\b/g],
  ["ship", /\b(ship\w*|fedex|ups|dhl|freight|pick ?ups?|trucks?|flatbed|deliver\w*|carriers?|courier|will[- ]call|fob|overnight|dock|drivers?|drop[- ]?offs?|tracking|asns?)\b/g],
  ["clean", /\b(class \d|level \d+\w*|wip(e|es|ed|ing)|nvr|particle\w*|particulate|rins\w+|bak(e|es|ed|ing)|passivat\w+|ultrasonic\w*|submerge\w*|solvents?|acetone|ipa|cleanroom|inspect\w*|rejectable|acceptable|scratch\w*|digs?|white light|black[- ]?light|uv|tests?|testing|hydro\w*|visual\w*|fai|sampl\w+|oxygen|lox|hydrocarbon\w*|dr(y|ied|ying)|flush\w*|disassembl\w+|reassembl\w+|esd|gloves?|techs?|magnification|pre-?clean)\b/g],
];
// Words too common to place a note against a more telling one. Each decides only when nothing
// above has: a cleaning shop's notes say "clean" everywhere, and most mention a PO.
const LAST_RESORT = [["clean", /\bclean\w*\b/], ["order", /\bpos?\b/]];
// Paperwork named with a cleaning or packing word: a "test report" is not a test, a "pack slip"
// is not packaging. These count for paperwork only.
const PAPER_NAMES = /\b(test (reports?|notes)|lab (test )?(notes|forms?)|pack(ing)? slips?)\b/g;

// The steps a note's words name, the one it is listed under first. A contact is always under
// Contacts. A note no word places goes under General, so nothing is left out.
export function noteTopics(fact) {
  if (!fact) return [];
  if (fact.kind === "contact") return ["people"];
  const words = text(fact.text).toLowerCase();
  const rest = words.replace(PAPER_NAMES, " ");
  const found = [];
  for (const [key, pattern] of TOPIC_WORDS) {
    const source = key === "paper" ? words : rest;
    const matches = [...source.matchAll(pattern)];
    // "form" and "forms" are one word here, not two.
    const hits = new Set(matches.map((match) => match[0].replace(/s$/, ""))).size;
    if (hits) found.push({ key, hits, at: matches[0].index });
  }
  if (!found.length) return [LAST_RESORT.find(([, pattern]) => pattern.test(words))?.[0] || "general"];
  // The step a note names with the most words comes first. On a tie, a note about money is a
  // billing note, and otherwise the step it names first in the sentence wins.
  const money = (item) => (item.key === "bill" ? 1 : 0);
  return found.sort((a, b) => b.hits - a.hits || money(b) - money(a) || a.at - b.at).map((item) => item.key);
}

// Notes under the heading each belongs to, in the order a job runs. Each note appears once, and
// only a heading with a note under it is returned. Within a heading a requirement comes before a
// term, and a term before a plain note.
export function notesByTopic(facts) {
  const rank = (fact) => KINDS.indexOf(fact.kind);
  const placed = (facts || []).map((fact) => ({ fact, key: noteTopics(fact)[0] }));
  return NOTE_TOPICS.map((topic) => ({
    ...topic,
    facts: placed.filter((item) => item.key === topic.key).map((item) => item.fact).sort((a, b) => rank(a) - rank(b)),
  })).filter((topic) => topic.facts.length);
}

// The same note filed twice in the ledger shows once. Two notes are the same only when they
// read the same on the page, letter for letter: a note is a quality record, and a capital
// letter can change what it requires (a label's literal text, a unit). Runs of spaces are the
// one thing not told apart, because they never reach the reader: the ledger's notes are
// Markdown, the notes file is built from them with runs of spaces closed up (bot/lib/
// customer-notes.js), and the page shows any run as one space. Where one of the copies is a
// requirement, that copy is the one kept, in the place of the first, so a requirement is
// never lost to its duplicate.
function distinct(facts) {
  const seen = new Map();
  const kept = [];
  for (const fact of facts) {
    const key = String(fact.text).replace(/\s+/g, " ").trim();
    if (!seen.has(key)) { seen.set(key, kept.length); kept.push(fact); continue; }
    const at = seen.get(key);
    if (fact.kind === "requirement" && kept[at].kind !== "requirement") kept[at] = fact;
  }
  return kept;
}

function grouped(facts) {
  return KINDS.map((kind) => ({ kind, label: KIND_LABELS[kind], facts: facts.filter((fact) => fact.kind === kind) })).filter((group) => group.facts.length);
}

// What the ledger holds for one line item.
//   customer  the line's own customer: { name, matchedFrom, confirmed, groups, count }, or null.
//             matchedFrom is set when the join came from a listed match rather than the name
//             itself, and confirmed says whether a person has agreed to that match.
//   endUser   the line's end user, when it is a different customer with requirements on file:
//             { name, facts }. Requirements only: an end user's terms and contacts belong to its
//             own orders, not to its supplier's. Even these were recorded for the end user's own
//             orders, so the page offers them as something to check, not as this order's rules.
export function customerNotesFor(record, index) {
  if (!record || !index) return { customer: null, endUser: null };
  const own = findCustomer(index, record.customer);
  const customer = own && {
    name: own.customer.name,
    matchedFrom: own.matchedFrom,
    confirmed: own.confirmed,
    groups: grouped(distinct(own.customer.facts)),
    count: distinct(own.customer.facts).length,
  };
  let endUser = null;
  const key = customerKey(record.endUser);
  if (key && !NOBODY.has(key)) {
    const hit = findCustomer(index, record.endUser);
    // An unconfirmed match is shown for the line's own customer, where the page says so beside
    // it. For an end user there is no room to say it, so only a settled name joins.
    if (hit && hit.confirmed && hit.customer !== own?.customer) {
      const facts = distinct(hit.customer.facts.filter((fact) => fact.kind === "requirement"));
      if (facts.length) endUser = { name: hit.customer.name, facts };
    }
  }
  return { customer, endUser };
}
