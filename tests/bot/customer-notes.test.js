import assert from "node:assert/strict";
import test from "node:test";
import { customerNotesFile, notesBuiltOn, parseCustomerNote } from "../../bot/lib/customer-notes.js";
import { buildCustomerNotesIndex, customerKey, customerName, customerNotesFor, NOTE_TOPICS, noteTopics, notesByTopic } from "../../customer-notes.js";

// Invented customers and facts only.
const note = (name, body) => `---\ncustomer: ${JSON.stringify(name)}\nconfirmed_facts: 2\n---\n\n# ${name}\n\n1 open\n\n## What we know\n\n${body}\n\n## Open (1)\n\n- [[T-9|#9 A ticket]] · new\n\n---\n\n*Generated 2026-01-05 from the ledger.*\n`;

test("a customer note gives its confirmed facts, by kind, as plain words", () => {
  const parsed = parseCustomerNote(note("Acme Valve", [
    "### Requirements",
    "",
    "- Certs show the lot number; a miss drew a \\$50 charge. *(fact 12, 2026-01-02 · [[T-40|#40]])*",
    "",
    "### Contacts",
    "",
    "- Invoices go to ap@acme.example. *(fact 13, 2026-01-03 · Company DB note, customer [[T-7|#7]])*",
    "",
    "### Notes",
    "",
    "- Part numbers appear as ITEM CODE. *(fact 14, 2026-01-04)*",
  ].join("\n")), "Acme Valve (customer).md");
  assert.equal(parsed.name, "Acme Valve");
  assert.deepEqual(parsed.skipped, []);
  assert.deepEqual(parsed.facts, [
    { id: 12, kind: "requirement", text: "Certs show the lot number; a miss drew a $50 charge.", date: "2026-01-02", source: "ticket #40" },
    { id: 13, kind: "contact", text: "Invoices go to ap@acme.example.", date: "2026-01-03", source: "Access customer note · ticket #7" },
    { id: 14, kind: "note", text: "Part numbers appear as ITEM CODE.", date: "2026-01-04", source: "" },
  ]);
});

test("a fact's source keeps its tickets and nothing else the ledger wrote there", () => {
  const parsed = parseCustomerNote(note("Acme Valve", [
    "### Requirements",
    "",
    "- One. *(fact 1, 2026-01-02 · [[T-22|#22]], [[T-466|#466]], [[T-22|#22]])*",
    "- Two. *(fact 2, 2026-01-02 · 01-01 Meeting- Acme kickoff.md)*",
    "- Three. *(fact 3, 2026-01-02 · Pat, chat 1/2; [[T-5|#5]])*",
  ].join("\n")));
  assert.deepEqual(parsed.facts.map((fact) => fact.source), ["tickets #22, #466", "", "ticket #5"]);
});

test("proposed and retired facts are left out, and counted", () => {
  const parsed = parseCustomerNote(note("Acme Valve", [
    "### Terms",
    "",
    "- Net 30. *(fact 20, 2026-01-02 · [[T-41|#41]])*",
    "",
    "> [!question]- Proposed by a sweep, not confirmed (1)",
    "> - Always will call. *(terms, fact 21)*",
    "",
    "> [!note]- Retired (1)",
    "> - Net 45. *(terms, fact 19)*",
  ].join("\n")));
  assert.deepEqual(parsed.facts.map((fact) => fact.id), [20]);
  assert.equal(parsed.held, 2);
  assert.deepEqual(parsed.skipped, []);
});

test("a line that does not read as a fact is reported, not dropped in silence", () => {
  const parsed = parseCustomerNote(note("Acme Valve", [
    "### Requirements",
    "",
    "- A fact with no fact number.",
    "",
    "### Preferences",
    "",
    "- Likes blue bags. *(fact 30, 2026-01-02)*",
  ].join("\n")), "a.md");
  assert.deepEqual(parsed.facts, []);
  assert.deepEqual(parsed.skipped.map((item) => item.reason), ["not written as a fact", "under a heading this reader does not know: Preferences"]);
});

test("a note with no facts section, and a file that is not a customer note", () => {
  assert.deepEqual(parseCustomerNote("---\ncustomer: \"Acme Valve\"\n---\n\n# Acme Valve\n\n## Open (0)\n").facts, []);
  assert.equal(parseCustomerNote("# Just a page\n"), null);
  assert.equal(parseCustomerNote("---\ntags:\n  - x\n---\n"), null);
});

test("the day the ledger built its notes", () => {
  assert.equal(notesBuiltOn("---\nbuilt: 2026-01-05\ntickets: 9\n---\n\n# Ledger\n"), "2026-01-05");
  assert.equal(notesBuiltOn("# Ledger\n"), "");
});

test("the table carries listed matches, and reports a match for a customer with no facts", () => {
  const customers = [{ name: "Acme Valve", facts: [{ id: 1, kind: "note", text: "x", date: "2026-01-02", source: "" }] }];
  const { file, unused } = customerNotesFile(customers, {
    asOf: "2026-01-05", source: "test",
    matches: { "Acme Valve": [{ name: "ACME VALVE & FITTING", confirmed: false }, { name: " " }], "Nobody Corp": [{ name: "NOBODY", confirmed: true }] },
  });
  assert.equal(file.kind, "customer-notes");
  assert.equal(file.version, 1);
  assert.deepEqual(file.customers[0].matches, [{ name: "ACME VALVE & FITTING", confirmed: false }]);
  assert.deepEqual(unused, ["Nobody Corp"]);
});

test("a customer's key drops the company form and punctuation, and nothing else", () => {
  assert.equal(customerKey("Acme Mfg, LLC"), customerKey("ACME MFG"));
  assert.equal(customerKey("Acme Corp."), customerKey("ACME CORPORATION"));
  assert.equal(customerKey("B&D Tool Co., Inc."), customerKey("B & D TOOL"));
  assert.equal(customerKey("Acme/Bolt Supply"), customerKey("ACME BOLT SUPPLY"));
  assert.notEqual(customerKey("Acme"), customerKey("Acme Valve"));
  assert.notEqual(customerKey("Acme Company Stores"), customerKey("Acme Stores"));
  assert.equal(customerKey(null), "");
  assert.deepEqual(customerName("Acme Mfg Co., Inc."), { key: "ACMEMFG", form: "CO INC" });
  assert.deepEqual(customerName("Acme L.L.C."), { key: "ACME", form: "LLC" });
  assert.deepEqual(customerName("Acme Incorporated"), customerName("ACME, INC"));
});

const fact = (id, kind, text = `fact ${id}`) => ({ id, kind, text, date: "2026-01-02", source: `#${id}` });
const FILE = {
  kind: "customer-notes", version: 1, asOf: "2026-01-05",
  customers: [
    { name: "Acme Valve", facts: [fact(1, "terms"), fact(2, "requirement"), fact(3, "contact"), fact(4, "requirement")] },
    { name: "Bolt Space", facts: [fact(5, "requirement"), fact(6, "terms")], matches: [{ name: "BOLT SPACE EXPLORATION", confirmed: false }] },
    { name: "Cog Launch", facts: [fact(7, "requirement"), fact(8, "contact")], matches: [{ name: "COG LAUNCH ALLIANCE", confirmed: true }] },
    { name: "Dyne Only Terms", facts: [fact(9, "terms")] },
  ],
};

test("a line shows its own customer's notes, grouped in the page's order", () => {
  const index = buildCustomerNotesIndex(FILE);
  assert.equal(index.customers, 4);
  assert.equal(index.facts, 9);
  const { customer, endUser } = customerNotesFor({ customer: "ACME VALVE, INC.", endUser: "N/A" }, index);
  assert.equal(customer.name, "Acme Valve");
  assert.equal(customer.matchedFrom, "");
  assert.equal(customer.count, 4);
  assert.deepEqual(customer.groups.map((group) => [group.label, group.facts.map((item) => item.id)]), [["Requirements", [2, 4]], ["Terms", [1]], ["Contacts", [3]]]);
  assert.equal(endUser, null);
});

test("a customer that only shares a word, or is not in the ledger, gets nothing", () => {
  const index = buildCustomerNotesIndex(FILE);
  for (const name of ["ACME", "ACME VALVE WEST", "BOLT", "", null]) assert.equal(customerNotesFor({ customer: name }, index).customer, null, String(name));
  assert.deepEqual(customerNotesFor(null, index), { customer: null, endUser: null });
  assert.deepEqual(customerNotesFor({ customer: "ACME VALVE" }, null), { customer: null, endUser: null });
});

test("a listed match joins, and says whether a person has confirmed it", () => {
  const index = buildCustomerNotesIndex(FILE);
  const proposed = customerNotesFor({ customer: "BOLT SPACE EXPLORATION" }, index).customer;
  assert.deepEqual([proposed.name, proposed.matchedFrom, proposed.confirmed], ["Bolt Space", "BOLT SPACE EXPLORATION", false]);
  const settled = customerNotesFor({ customer: "Cog Launch-Alliance" }, index).customer;
  assert.deepEqual([settled.name, settled.matchedFrom, settled.confirmed], ["Cog Launch", "COG LAUNCH ALLIANCE", true]);
});

test("the end user's requirements show when it is a different customer with a settled name", () => {
  const index = buildCustomerNotesIndex(FILE);
  const found = customerNotesFor({ customer: "ACME VALVE", endUser: "COG LAUNCH ALLIANCE" }, index);
  assert.equal(found.endUser.name, "Cog Launch");
  assert.deepEqual(found.endUser.facts.map((item) => item.id), [7]);
  // The same customer twice is shown once.
  assert.equal(customerNotesFor({ customer: "COG LAUNCH", endUser: "Cog Launch" }, index).endUser, null);
  // An end user with terms only has nothing that applies to its supplier's order.
  assert.equal(customerNotesFor({ customer: "ACME VALVE", endUser: "DYNE ONLY TERMS" }, index).endUser, null);
  // A proposed match is not used for an end user.
  assert.equal(customerNotesFor({ customer: "ACME VALVE", endUser: "BOLT SPACE EXPLORATION" }, index).endUser, null);
  // Cells that name nobody.
  for (const cell of ["N/A", "n/a", "NONE", "TBD", "", null]) assert.equal(customerNotesFor({ customer: "ACME VALVE", endUser: cell }, index).endUser, null, String(cell));
  // The end user shows even when the line's own customer has no notes.
  assert.equal(customerNotesFor({ customer: "UNKNOWN SHOP", endUser: "COG LAUNCH" }, index).endUser.name, "Cog Launch");
});

test("two ledger names for one customer are shown together; a match never takes a customer's own name", () => {
  const index = buildCustomerNotesIndex({ customers: [
    { name: "Echo Mfg", facts: [fact(1, "note")] },
    { name: "Echo Mfg, LLC", facts: [fact(2, "terms")] },
    { name: "Fern Tool", facts: [fact(3, "note")], matches: [{ name: "ECHO MFG", confirmed: true }, { name: "SHARED NAME", confirmed: true }] },
    { name: "Gale Works", facts: [fact(4, "note")], matches: [{ name: "Shared Name", confirmed: true }] },
  ] });
  const echo = customerNotesFor({ customer: "ECHO MFG" }, index).customer;
  assert.equal(echo.name, "Echo Mfg");
  assert.equal(echo.count, 2);
  assert.equal(customerNotesFor({ customer: "SHARED NAME" }, index).customer, null);
  assert.equal(index.customers, 3);
});

test("two companies that differ only in their company form keep their own notes", () => {
  const index = buildCustomerNotesIndex({ customers: [
    { name: "Jet Engineering Corp", facts: [fact(1, "contact")] },
    { name: "Jet Engineering LLC", facts: [fact(2, "terms")] },
    { name: "Kite Design", facts: [fact(3, "note")] },
    { name: "Kite Design, LLC", facts: [fact(4, "terms")] },
  ] });
  assert.equal(index.customers, 3);
  const ids = (name) => customerNotesFor({ customer: name }, index).customer?.groups.flatMap((group) => group.facts.map((item) => item.id)) ?? null;
  assert.deepEqual(ids("JET ENGINEERING CORPORATION"), [1]);
  assert.deepEqual(ids("JET ENGINEERING LLC"), [2]);
  // No form, or a third form: it could be either company, so it joins to neither.
  assert.equal(ids("JET ENGINEERING"), null);
  assert.equal(ids("JET ENGINEERING INC"), null);
  // One form between the two names: one customer, whatever form the export writes.
  assert.deepEqual(ids("KITE DESIGN, LLC"), [4, 3]);
  assert.deepEqual(ids("KITE DESIGN"), [4, 3]);
  // The end user rule keeps them apart too.
  assert.deepEqual(customerNotesFor({ customer: "KITE DESIGN", endUser: "JET ENGINEERING" }, index).endUser, null);
});

test("a match is the export's name in full, company form included", () => {
  const index = buildCustomerNotesIndex({ customers: [{ name: "Lark", facts: [fact(1, "note")], matches: [{ name: "LARK TECHNOLOGIES US INC", confirmed: true }] }] });
  assert.equal(customerNotesFor({ customer: "Lark Technologies US, Inc." }, index).customer.name, "Lark");
  assert.equal(customerNotesFor({ customer: "LARK TECHNOLOGIES US LLC" }, index).customer, null);
  assert.equal(customerNotesFor({ customer: "LARK TECHNOLOGIES US" }, index).customer, null);
});

test("a file with bad rows keeps only the facts the page can show", () => {
  const index = buildCustomerNotesIndex({ customers: [
    null,
    { name: "", facts: [fact(1, "note")] },
    { name: "Hale Seals", facts: "nope" },
    { name: "Iris Pumps", facts: [null, { kind: "gossip", text: "x" }, { kind: "note", text: "  " },
      { id: "7", kind: "note", text: " kept ", date: "2026-02-30", source: 5 }] },
  ] });
  assert.equal(index.facts, 1);
  const [group] = customerNotesFor({ customer: "IRIS PUMPS" }, index).customer.groups;
  assert.deepEqual(group.facts, [{ id: null, kind: "note", text: "kept", date: "", source: "5" }]);
  assert.equal(buildCustomerNotesIndex(null).facts, 0);
  assert.equal(buildCustomerNotesIndex({ customers: "x" }).facts, 0);
});

test("a long fact is kept whole, so a customer with one long requirement still has notes", () => {
  const long = "Bag each part. ".repeat(200).trim();
  const index = buildCustomerNotesIndex({ customers: [{ name: "Juno Fittings", facts: [{ id: 3, kind: "requirement", text: long }] }] });
  const found = customerNotesFor({ customer: "JUNO FITTINGS" }, index).customer;
  assert.equal(found.count, 1);
  assert.equal(found.groups[0].facts[0].text, long);
});

test("a line's company form never takes the notes of the same name with another form", () => {
  // Only the Corp has notes. The LLC is a different company and gets none.
  const index = buildCustomerNotesIndex({ customers: [{ name: "Kite Engineering Corp", facts: [fact(1, "requirement")] }] });
  assert.equal(customerNotesFor({ customer: "KITE ENGINEERING CORP" }, index).customer.name, "Kite Engineering Corp");
  assert.equal(customerNotesFor({ customer: "Kite Engineering Corporation" }, index).customer.name, "Kite Engineering Corp");
  assert.equal(customerNotesFor({ customer: "KITE ENGINEERING" }, index).customer.name, "Kite Engineering Corp");
  assert.equal(customerNotesFor({ customer: "KITE ENGINEERING LLC" }, index).customer, null);
  assert.equal(customerNotesFor({ customer: "KITE ENGINEERING, INC." }, index).customer, null);
  // The same holds for an end user.
  assert.equal(customerNotesFor({ customer: "ACME VALVE", endUser: "KITE ENGINEERING LLC" }, index).endUser, null);
  // A ledger name with no form answers to any form of the line's name.
  const plain = buildCustomerNotesIndex({ customers: [{ name: "Moss Tooling", facts: [fact(2, "note")] }] });
  assert.equal(customerNotesFor({ customer: "MOSS TOOLING LLC" }, plain).customer.name, "Moss Tooling");
});

test("only a listed match joins two company forms of one name", () => {
  const index = buildCustomerNotesIndex({ customers: [
    { name: "Kite Engineering Corp", facts: [fact(1, "requirement")], matches: [{ name: "KITE ENGINEERING LLC", confirmed: true }, { name: "KITE ENGINEERING CORP", confirmed: true }] },
  ] });
  const joined = customerNotesFor({ customer: "KITE ENGINEERING LLC" }, index).customer;
  assert.deepEqual([joined.name, joined.matchedFrom, joined.confirmed], ["Kite Engineering Corp", "KITE ENGINEERING LLC", true]);
  // Its own name is not a match: it joins by name.
  assert.equal(customerNotesFor({ customer: "KITE ENGINEERING CORP" }, index).customer.matchedFrom, "");
  assert.equal(customerNotesFor({ customer: "KITE ENGINEERING INC" }, index).customer, null);
});

test("a note saved with Windows line endings or a byte-order mark reads the same", () => {
  const body = ["### Requirements", "", "- Certs show the lot number. *(fact 12, 2026-01-02 · [[T-40|#40]])*"].join("\n");
  const unix = parseCustomerNote(note("Acme Valve", body), "Acme Valve (customer).md");
  const windows = parseCustomerNote("\uFEFF" + note("Acme Valve", body).replace(/\n/g, "\r\n"), "Acme Valve (customer).md");
  assert.equal(unix.facts.length, 1);
  assert.deepEqual(windows, unix);
  assert.equal(notesBuiltOn("---\r\nbuilt: 2026-01-05\r\ntickets: 3\r\n---\r\n\r\n# Ledger\r\n"), "2026-01-05");
});

test("a letter outside A to Z is part of the name, never dropped", () => {
  assert.equal(customerKey("Éon Fixtures LLC"), "EONFIXTURES");
  assert.notEqual(customerKey("Éon Fixtures LLC"), customerKey("On Fixtures LLC"));
  assert.notEqual(customerKey("Ωmega Seals"), customerKey("mega Seals"));
  assert.equal(customerKey("ＡＣＭＥ Valve"), "ACMEVALVE");
  const index = buildCustomerNotesIndex({ customers: [{ name: "Éon Fixtures LLC", facts: [fact(1, "requirement")] }] });
  assert.equal(customerNotesFor({ customer: "EON FIXTURES LLC" }, index).customer.name, "Éon Fixtures LLC");
  assert.equal(customerNotesFor({ customer: "ON FIXTURES LLC" }, index).customer, null);
  assert.equal(customerNotesFor({ customer: "ACME VALVE", endUser: "ON FIXTURES LLC" }, index).endUser, null);
  // Two such names each keep their own facts.
  const both = buildCustomerNotesIndex({ customers: [{ name: "Éon Fixtures", facts: [fact(1, "note")] }, { name: "On Fixtures", facts: [fact(2, "note")] }] });
  assert.equal(customerNotesFor({ customer: "ON FIXTURES" }, both).customer.count, 1);
  assert.equal(customerNotesFor({ customer: "EON FIXTURES" }, both).customer.count, 1);
});

const laidNote = (id, kind, words) => ({ id, kind, text: words, date: "", source: "" });

test("a note is placed by the step of the job its words name", () => {
  const first = (kind, words) => noteTopics(laidNote(1, kind, words))[0];
  assert.equal(first("requirement", "Acknowledge every PO in the supplier portal within two days."), "order");
  assert.equal(first("requirement", "Wipe test only, no particle count or NVR."), "clean");
  assert.equal(first("requirement", "Double bag in nylon and label each bag."), "pack");
  assert.equal(first("requirement", "List every serial number on the cert."), "paper");
  assert.equal(first("terms", "Ship UPS Ground on the customer's account."), "ship");
  assert.equal(first("terms", "Net 30, approved 1/2/26."), "bill");
  assert.equal(first("requirement", "Report an NCR before any rework."), "problem");
  // A contact is a person to reach, whatever the sentence about them says.
  assert.deepEqual(noteTopics(laidNote(1, "contact", "Pat handles shipping and invoices.")), ["people"]);
  // "Clean" alone places a note only when nothing more telling does.
  assert.deepEqual(noteTopics(laidNote(1, "requirement", "Clean to the customer's own standard.")), ["clean"]);
  assert.equal(first("requirement", "Precision-cleaned job certs carry the customer's wording."), "paper");
  // No word places it: it is still listed, under General.
  assert.deepEqual(noteTopics(laidNote(1, "note", "Formerly Bolt Design.")), ["general"]);
  assert.deepEqual(noteTopics(laidNote(1, "note", "")), ["general"]);
  assert.deepEqual(noteTopics(null), []);
  // What a tag must carry is a label rule, and who may clean is a cleaning rule.
  assert.equal(first("requirement", "Tags carry the part number, working pressure and test date."), "pack");
  assert.equal(first("requirement", "Only techs certified on form 12 (the one-wipe, one-inspection method) may clean these; the customer wants the signed forms."), "clean");
  // A word inside another word does not count: "upside" is not UPS, "capital" is not a cap.
  assert.deepEqual(noteTopics(laidNote(1, "note", "The upside is capital.")), ["general"]);
});

test("notes are laid out under the steps of a job, each once, and the same words show once", () => {
  const both = laidNote(2, "requirement", "Ship with the cert, the test report and the pack slip.");
  // A "test report" and a "pack slip" are paperwork: neither makes the note a cleaning or packaging one.
  assert.deepEqual(noteTopics(both), ["paper", "ship"]);
  const facts = [laidNote(1, "terms", "Ship UPS Ground."), both, laidNote(3, "contact", "Pat is the buyer."), laidNote(4, "note", "Formerly Bolt Design."), laidNote(5, "requirement", "Ship on Fridays only.")];
  const laid = notesByTopic(facts);
  // Headings come in the order a job runs, and only those with something under them.
  assert.deepEqual(laid.map((topic) => topic.key), ["paper", "ship", "general", "people"]);
  assert.deepEqual(laid.map((topic) => topic.label), ["Certs and paperwork", "Shipping", "General", "Contacts"]);
  // Each note sits under one heading, and none is dropped: the counts add up to the total.
  assert.deepEqual(laid.flatMap((topic) => topic.facts.map((item) => item.id)).sort(), [1, 2, 3, 4, 5]);
  assert.equal(laid.reduce((sum, topic) => sum + topic.facts.length, 0), facts.length);
  // Under a heading a requirement comes before a term.
  assert.deepEqual(laid.find((topic) => topic.key === "ship").facts.map((item) => item.id), [5, 1]);
  assert.deepEqual(notesByTopic([]), []);
  assert.deepEqual(notesByTopic(null), []);

  // The ledger can hold the same note twice, as a term and as a note: the line shows it once.
  const index = buildCustomerNotesIndex({ customers: [{ name: "Moss Tool", facts: [
    { id: 1, kind: "terms", text: "Closed every Friday." }, { id: 2, kind: "note", text: "Closed every Friday." }, { id: 3, kind: "requirement", text: "Bag each part." },
  ] }, { name: "Nova Launch", facts: [{ id: 4, kind: "requirement", text: "Bag each part." }, { id: 5, kind: "requirement", text: "Bag each part." }] }] });
  const moss = customerNotesFor({ customer: "MOSS TOOL", endUser: "NOVA LAUNCH" }, index);
  assert.equal(moss.customer.count, 2);
  assert.deepEqual(moss.customer.groups.flatMap((group) => group.facts.map((item) => item.id)), [3, 1]);
  assert.deepEqual(moss.endUser.facts.map((item) => item.id), [4]);
});

test("the notes a review found under the wrong step land where their reader looks", () => {
  const first = (kind, words) => noteTopics(laidNote(1, kind, words))[0];
  // What the cert must say, even when the sentence also says "label".
  assert.equal(first("requirement", "Print the cure date on every C of C, above the signature."), "paper");
  // What is rejectable is an inspection rule; what a reject costs is a billing rule.
  assert.equal(first("requirement", "Any discoloration found on a part makes it rejectable."), "clean");
  assert.equal(first("terms", "The customer is billed a flat fee for every part it rejects."), "bill");
  assert.equal(first("terms", "Reworks are charged."), "bill");
  assert.equal(first("requirement", "Two failed tests in a row mean an NCR and a hold. Extra cleaning is billable."), "problem");
  // Turnaround and capacity are settled at the order, whatever else the sentence mentions.
  assert.equal(first("terms", "Standard turnaround is 9 days from arrival, with pickup on day 10."), "order");
  assert.equal(first("terms", "Leak checks run 4 business days for up to 5 lines per drop-off."), "order");
  assert.equal(first("terms", "The customer has a 7 lines per day maximum."), "order");
  // A note that only says how the customer writes its POs is an order note, not a loose one.
  assert.equal(first("note", "The customer uses 6-digit PO numbers."), "order");
  assert.equal(first("note", "Its part numbers appear as ITEM CODE on its POs."), "order");
  // What receiving does when a job comes in has its own step.
  assert.equal(first("requirement", "Receiving photographs every crate as received, lid on and lid off."), "receive");
});

test("every topic a note can land under has a heading and a short name", () => {
  const keys = NOTE_TOPICS.map((topic) => topic.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const topic of NOTE_TOPICS) assert.ok(topic.label && topic.short);
  for (const words of ["Net 30.", "Bag it.", "Formerly Bolt.", "Wipe test.", "Ship it.", "NCR.", "Cert.", "Quote it."]) {
    for (const key of noteTopics(laidNote(1, "note", words))) assert.ok(keys.includes(key), key);
  }
  assert.ok(keys.includes("people"));
});

test("a requirement is never lost to the same words filed under another kind", () => {
  const index = buildCustomerNotesIndex({ customers: [
    { name: "Moss Tool", facts: [{ id: 1, kind: "terms", text: "Bag each part." }, { id: 2, kind: "requirement", text: "Bag each part." }, { id: 3, kind: "note", text: "Closed Fridays." }] },
    { name: "Nova Launch", facts: [{ id: 4, kind: "terms", text: "Cap every port." }, { id: 5, kind: "requirement", text: "Cap every port." }] },
  ] });
  const found = customerNotesFor({ customer: "MOSS TOOL", endUser: "NOVA LAUNCH" }, index);
  // The customer's own notes: the words show once, as the requirement.
  assert.equal(found.customer.count, 2);
  assert.deepEqual(found.customer.groups.flatMap((group) => group.facts.map((item) => [item.id, item.kind])), [[2, "requirement"], [3, "note"]]);
  // The end user's requirement is still offered.
  assert.deepEqual(found.endUser.facts.map((item) => item.id), [5]);
});

test("two notes are one only when they read the same on the page", () => {
  // A note is a quality record: a capital letter or a unit can change what it requires.
  const texts = ['Print "abc" on every label.', 'Print "ABC" on every label.', "Bake at 5 mT for one hour.", "Bake at 5 MT for one hour.", "Tag each lot.", "Tag each lot.", "Tag  each lot."];
  const index = buildCustomerNotesIndex({ customers: [
    { name: "Moss Tool", facts: texts.map((text, at) => ({ id: at + 1, kind: "requirement", text })) },
    { name: "Nova Launch", facts: texts.map((text, at) => ({ id: at + 11, kind: "requirement", text })) },
  ] });
  const found = customerNotesFor({ customer: "MOSS TOOL", endUser: "NOVA LAUNCH" }, index);
  // The last three read the same: the page shows a run of spaces as one space.
  assert.equal(found.customer.count, 5);
  assert.deepEqual(found.customer.groups.flatMap((group) => group.facts.map((item) => item.id)).sort((a, b) => a - b), [1, 2, 3, 4, 5]);
  assert.deepEqual(found.endUser.facts.map((item) => item.id), [11, 12, 13, 14, 15]);
});

test("from the ledger's note to the page, notes that read differently both survive", () => {
  // The whole path: the ledger's Markdown, the notes file built from it, the page's lookup.
  const parsed = parseCustomerNote(note("Acme Valve", [
    "### Requirements",
    "",
    '- Print "abc" on every label. *(fact 21, 2026-01-02)*',
    '- Print "ABC" on every label. *(fact 22, 2026-01-02)*',
    "- Bake at 5 mT for one hour. *(fact 23, 2026-01-02)*",
    "- Bake at 5 MT for one hour. *(fact 24, 2026-01-02)*",
    "- Tag each lot. *(fact 25, 2026-01-02)*",
    "- Tag  each   lot. *(fact 26, 2026-01-02)*",
    "",
    "### Terms",
    "",
    "- Tag each lot. *(fact 27, 2026-01-02)*",
  ].join("\n")), "Acme Valve (customer).md");
  assert.deepEqual(parsed.skipped, []);
  // Markdown does not keep a run of spaces, and neither does the notes file: 25 and 26 are the same words there.
  assert.equal(parsed.facts.find((item) => item.id === 26).text, "Tag each lot.");
  const { file } = customerNotesFile([parsed], { asOf: "2026-01-05", source: "test" });
  const found = customerNotesFor({ customer: "ACME VALVE" }, buildCustomerNotesIndex(file));
  const shown = found.customer.groups.flatMap((group) => group.facts.map((item) => [item.id, item.kind, item.text]));
  // Every note that reads differently is there, unchanged; the one repeated note shows once, as the requirement.
  assert.deepEqual(shown, [
    [21, "requirement", 'Print "abc" on every label.'],
    [22, "requirement", 'Print "ABC" on every label.'],
    [23, "requirement", "Bake at 5 mT for one hour."],
    [24, "requirement", "Bake at 5 MT for one hour."],
    [25, "requirement", "Tag each lot."],
  ]);
  assert.equal(found.customer.count, 5);
});
