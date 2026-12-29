#!/usr/bin/env node
// Builds the customer-notes table from the ticket ledger's own notes.
//   node tools/build-customer-notes.mjs --ledger "<QPC Ledger folder>" --out <file.json> [--matches <file.json>] [--skipped <file.json>]
// --ledger is the folder that holds "Ledger Home.md" and "Customers". --matches lists other names
// the export uses for a ledger customer: { "<ledger name>": [{ "name": "...", "confirmed": true }] }.
// Reads the notes and writes only the files named. The table holds company data: keep it out of this repository.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { customerNotesFile, notesBuiltOn, readCustomerNotes } from "../bot/lib/customer-notes.js";

const { values } = parseArgs({ options: { ledger: { type: "string" }, out: { type: "string" }, matches: { type: "string" }, skipped: { type: "string" } } });
if (!values.ledger || !values.out) { console.error("Usage: node tools/build-customer-notes.mjs --ledger <folder> --out <file.json> [--matches <file.json>] [--skipped <file.json>]"); process.exit(2); }

const { files, customers, skipped, held } = readCustomerNotes(path.join(values.ledger, "Customers"));
const home = path.join(values.ledger, "Ledger Home.md");
const asOf = fs.existsSync(home) ? notesBuiltOn(fs.readFileSync(home, "utf8")) : "";
const matches = values.matches ? JSON.parse(fs.readFileSync(values.matches, "utf8")) : {};
const { file, unused } = customerNotesFile(customers, { asOf, source: "Ticket ledger customer notes", matches });
// An empty table would read on the page as every customer having no notes. Nothing is written.
if (!file.customers.length) { console.error(`No customer with facts was found in ${files} notes under ${values.ledger}. Nothing written.`); process.exit(1); }
fs.writeFileSync(values.out, JSON.stringify(file));
if (values.skipped) fs.writeFileSync(values.skipped, JSON.stringify(skipped, null, 2));

const facts = customers.reduce((total, customer) => total + customer.facts.length, 0);
console.log(`${files} customer notes · ${customers.length} with facts · ${facts} facts · ${held} proposed or retired, not shown · ${skipped.length} lines not understood · built ${asOf || "date unknown"}`);
for (const item of skipped) console.log(`  not understood: ${item.file}: ${item.reason}${item.line ? `: ${item.line}` : ""}`);
for (const name of unused) console.log(`  match not used, no facts for: ${name}`);
