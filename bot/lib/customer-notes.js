// Reads the customer facts out of the ticket ledger's own notes: one Markdown note per customer,
// written by the ledger, with a "What we know" section of confirmed facts. That copy is used, and
// not the ledger's database, because the ledger masks account numbers when it writes the notes.
// The result is the table the Part Memory page loads (see customer-notes.js at the top level).
import fs from "node:fs";
import path from "node:path";

const HEADINGS = { Requirements: "requirement", Terms: "terms", Contacts: "contact", Notes: "note" };
const FACT = /^- (.+) \*\(fact (\d+), (\d{4}-\d{2}-\d{2})(?: · (.+))?\)\*$/;

// Markdown as plain words: "[[T-12|#12]]" reads "#12", "[[Acme]]" reads "Acme", and a backslash
// before a punctuation mark is dropped.
function plain(value) {
  return value
    .replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1")
    .replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!$|<>~])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

// Where a fact came from, as far as the page says: the tickets it names, and whether it was carried
// over from the company database. The ledger's other source text (meeting files, recordings, who
// said it) stays in the ledger; the fact number is enough to find it there.
function ticketSource(source) {
  const tickets = [...new Set(source.match(/#\d+/g) || [])];
  const parts = [/^Company DB note\b/i.test(source) ? "Access customer note" : "", tickets.length ? `ticket${tickets.length > 1 ? "s" : ""} ${tickets.join(", ")}` : ""];
  return parts.filter(Boolean).join(" · ");
}

// One customer note. Returns { name, facts, skipped, held }, or null when the text is not a
// customer note. `held` counts the proposed and retired facts, which are left out on purpose. Any
// other line under "What we know" that does not read as a fact is reported in `skipped`, never
// dropped in silence.
// A note saved on Windows has CRLF line endings, and some editors add a byte-order mark. Both
// are read as plain lines.
const plainLines = (value) => String(value ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

export function parseCustomerNote(source, fileName = "") {
  const markdown = plainLines(source);
  const front = /^---\n([\s\S]*?)\n---/.exec(markdown);
  const quoted = front && /^customer:\s*(".*")\s*$/m.exec(front[1]);
  if (!quoted) return null;
  let name;
  try { name = JSON.parse(quoted[1]); } catch { return null; }
  if (typeof name !== "string" || !name.trim()) return null;

  const facts = [];
  const skipped = [];
  let held = 0;
  const start = markdown.search(/^## What we know\s*$/m);
  if (start < 0) return { name: name.trim(), facts, skipped, held };
  const body = markdown.slice(start).split("\n").slice(1);
  let kind = null;
  let heading = "";
  for (const line of body) {
    // The section ends at the next section or at the rule above the note's footer.
    if (/^## /.test(line) || /^---\s*$/.test(line)) break;
    if (!line.trim()) continue;
    // A quoted block holds facts that are proposed and not confirmed, or retired. Neither is shown.
    if (line.startsWith(">")) { if (/^>\s*- /.test(line)) held += 1; continue; }
    if (line.startsWith("### ")) {
      heading = line.slice(4).trim();
      kind = HEADINGS[heading] || null;
      continue;
    }
    const fact = FACT.exec(line);
    if (!kind || !fact) {
      skipped.push({ file: fileName, line: line.slice(0, 120), reason: kind ? "not written as a fact" : `under a heading this reader does not know: ${heading || "(none)"}` });
      continue;
    }
    facts.push({ id: Number(fact[2]), kind, text: plain(fact[1]), date: fact[3], source: ticketSource(plain(fact[4] || "")) });
  }
  return { name: name.trim(), facts, skipped, held };
}

// Every customer note in a folder. Customers with no confirmed fact are left out of the table.
export function readCustomerNotes(folder) {
  const customers = [];
  const skipped = [];
  let files = 0;
  let held = 0;
  for (const fileName of fs.readdirSync(folder).sort()) {
    if (!fileName.endsWith(".md")) continue;
    const note = parseCustomerNote(fs.readFileSync(path.join(folder, fileName), "utf8"), fileName);
    if (!note) { skipped.push({ file: fileName, line: "", reason: "no customer name at the top of the note" }); continue; }
    files += 1;
    skipped.push(...note.skipped);
    held += note.held;
    if (note.facts.length) customers.push({ name: note.name, facts: note.facts });
  }
  return { files, customers, skipped, held };
}

// The day the ledger built its notes, from the "built:" line of its home note. "" when absent.
export function notesBuiltOn(homeNote) {
  const front = /^---\n([\s\S]*?)\n---/.exec(plainLines(homeNote));
  const built = front && /^built:\s*(\d{4}-\d{2}-\d{2})\s*$/m.exec(front[1]);
  return built ? built[1] : "";
}

// matches: { "<ledger name>": [{ name: "<name the export uses>", confirmed: true|false }] }.
// A match for a customer that has no facts is reported back, not carried.
export function customerNotesFile(customers, { asOf, source, matches = {} }) {
  const unused = Object.keys(matches).filter((name) => !customers.some((customer) => customer.name === name));
  return {
    file: {
      kind: "customer-notes",
      version: 1,
      asOf: asOf || null,
      source,
      customers: customers.map((customer) => {
        const list = (matches[customer.name] || []).filter((match) => match && typeof match.name === "string" && match.name.trim())
          .map((match) => ({ name: match.name.trim(), confirmed: match.confirmed === true }));
        return list.length ? { ...customer, matches: list } : customer;
      }),
    },
    unused,
  };
}
