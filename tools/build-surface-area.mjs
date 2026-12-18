#!/usr/bin/env node
// Builds the surface-area table from the lab's master logs.
//   node tools/build-surface-area.mjs --logs "<TEAMS - LAB folder>" --out <file.json> [--skipped <file.json>]
// Reads the logs and writes only the two files named. The table holds company data: keep it out of this repository.
import fs from "node:fs";
import { parseArgs } from "node:util";
import { readMasterLogs, surfaceAreaFile } from "../bot/lib/surface-area.js";

const { values } = parseArgs({ options: { logs: { type: "string" }, out: { type: "string" }, skipped: { type: "string" } } });
if (!values.logs || !values.out) { console.error("Usage: node tools/build-surface-area.mjs --logs <folder> --out <file.json> [--skipped <file.json>]"); process.exit(2); }

const { files, entries, skipped } = readMasterLogs(values.logs);
const asOf = entries.reduce((latest, entry) => (entry.date > latest ? entry.date : latest), "");
fs.writeFileSync(values.out, JSON.stringify(surfaceAreaFile(entries, { asOf, source: "Lab master logs" })));
if (values.skipped) fs.writeFileSync(values.skipped, JSON.stringify(skipped, null, 2));
console.log(`${files} logs · ${entries.length} rows with a surface area · ${skipped.length} rows left out · newest ${asOf || "none"}`);
for (const item of skipped) console.log(`  left out: ${item.file} row ${item.row}${item.pn ? ` (${item.pn})` : ""}: ${item.reason}`);
