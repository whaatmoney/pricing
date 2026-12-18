import { BOARD_FILE, businessDaysSince } from "./board.js";
import { lifecycleView } from "./lifecycle.js";
import { describeDecision, describeReview, displayStatus, escapeHtml, revSuffix, sizeText, sizeWithSource, STATUS_LABEL, summarizeLine, whyNot } from "./render.js";
import { assumptions, methodPath, poTotal, pricedEnvelope, quoteSummary, reviewCard } from "./review-card.js";
import { caseConfidence, reasonsText } from "./confidence.js";
import { copyButton, ICON, progressHtml, SCRIPT as PAGE_SCRIPT, STYLE as PAGE_STYLE } from "./design.js";

// The decision page, laid out in the order a reviewer works: what is being
// asked and where it stands, the quote ready to paste with the checks to do
// before sending, the reasoning in plain words, the decision, and the full
// evidence folded away at the end. Everything shown comes from the saved
// record and its lifecycle file; nothing here prices anything.

const usd = (value) => (value == null ? "—" : `$${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const pct = (value) => `${(value * 100).toFixed(1)}%`;
const day = (iso) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "—");
const isBlocked = (result) => Boolean(result?.blocked?.length);
const esc = (value) => escapeHtml(value);



// Method notation stays in the evidence; decisions read in plain words.
const plain = (text) => String(text).replace(/ \(Price Lab chain \(SQ5, SQ6 pending\)\)/g, " (method price)").replace(/Price Lab chain \(SQ5, SQ6 pending\)/g, "method price");


// Lines that describe the same part and process (quantity tiers)
// share one story; only what differs per quantity is shown per line.
// "12 pieces", not "12 EA"; any other unit is shown as written.
const pieces = (quantity, uom) => (/^ea(ch)?$/i.test(String(uom || "")) ? `${quantity} ${Number(quantity) === 1 ? "piece" : "pieces"}` : `${quantity} ${uom}`);

// The calculator's own wording, in the reader's words. Only for text shown on
// the page before a fold is opened; the full working keeps the original.
const plainWords = (text) => String(text)
  .replace(/\bEnvelope L x W x H is required\.?/g, "the part's size (length, width, height) is needed.")
  .replace(/\bEnvelope\b/g, "Size").replace(/\benvelope\b/g, "size");
// "the 003-A, 12 pieces line", not "L1".
// The part's name is the one its price row carries (with "option N" when the
// same part is asked for under two processes), so every mention matches.
function lineNamer(decision) {
  const groups = groupLines(decision.lines);
  const names = groupNames(groups);
  const byLine = new Map(groups.flatMap((group, at) => group.map((line) => [line.lineId, names[at]])));
  return (line) => `${byLine.get(line.lineId) || line.request.partNumber}, ${pieces(line.request.quantity, line.request.uom)}`;
}

// One readable name per priced group. The same part asked for under two
// processes is "… · option 1" and "… · option 2" everywhere it is named, so a
// price row can always be matched to its process.
function groupNames(groups) {
  const base = groups.map((group) => `${group[0].request.partNumber}${revSuffix(group[0].request)}`);
  const seen = new Map();
  return base.map((name) => {
    if (base.filter((other) => other === name).length === 1) return name;
    seen.set(name, (seen.get(name) || 0) + 1);
    return `${name} · option ${seen.get(name)}`;
  });
}

function groupLines(lines) {
  const groups = new Map();
  for (const line of lines) {
    const key = [line.request.partNumber, line.request.process.verbatim].join("|");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(line);
  }
  return [...groups.values()];
}

// A timestamp as the board and the tracker show it: in local time.
const localDay = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

// The page's own status line, built from the recorded entries rather than from
// the shared text: it names the part and quantity instead of a line id, and it
// says nothing about sending (the price section says that once). A decision on
// an earlier version is counted, not described: this version's lines may have
// changed since. Markdown and stored records keep the shared wording.
function stateOf(decision, view) {
  const version = decision.lifecycle.recommendationVersion;
  const tone = displayStatus(decision, view).tone;
  const lineName = lineNamer(decision);
  const current = decision.lines.map((line) => ({ line, entry: view.current.get(line.lineId) })).filter((item) => item.entry);
  if (!current.length) {
    const versions = [...new Set(view.earlier.map((entry) => `v${entry.version}`))].join(", ");
    const text = view.earlier.length ? `${view.earlier.length === 1 ? "A decision was" : `${view.earlier.length} decisions were`} recorded on ${versions}. Earlier decisions do not carry over to v${version}.` : "";
    return { tone: "warn", label: "Not sent yet", status: { tone, text } };
  }
  const corrections = current.filter((item) => item.entry.choice === "correction");
  if (corrections.length) return { tone: "alert", label: "Correction requested", status: { tone, text: `Correction requested on ${corrections.map((item) => lineName(item.line)).join("; ")}: a fact is wrong, so this version cannot be approved. Correct the case file and rebuild.` } };
  const open = decision.lines.filter((line) => !view.current.get(line.lineId));
  if (open.length) {
    const summary = current.map((item) => `${lineName(item.line)} at ${usd(item.entry.unitPrice)} each, ${item.entry.choice} by ${item.entry.decidedBy}`).join("; ");
    return { tone: "warn", label: "Partly decided", status: { tone, text: `Partly decided: ${summary}. Still needs review: ${open.map(lineName).join("; ")}.` } };
  }
  const names = [...new Set(current.map((item) => item.entry.decidedBy))].join(" and ");
  const when = current.map((item) => item.entry.decidedAt).sort().at(-1);
  return { tone: "ok", label: "Approved", status: { tone, text: `Decided by ${names}, ${localDay(when)}.` } };
}

// The reasoning in plain words, one short sentence per step. The method's own
// notation stays in "Show the math".
const num4 = (value) => Number(value).toFixed(2);

function story(group, decision) {
  const first = group[0];
  const { recommendation: rec, calculations: calc } = first;
  const steps = [];
  const customer = decision.customer.name.replace(/\.$/, "");
  const orders = [...new Set(rec.repeatCandidates.map((po) => po.poNumber))];
  if (orders.length) {
    const po = rec.repeatCandidates[0];
    steps.push(["History", `${customer} accepted ${usd(po.unitPrice)} on ${orders.length === 1 ? "a PO" : `${orders.length} POs`} in the last 12 months for this exact part and scope (newest ${po.poNumber}, ${po.quantity} pcs, ${day(po.date)}).`]);
  } else {
    steps.push(["History", "No accepted price for this part from this customer in the last 12 months."]);
  }
  if (isBlocked(calc.sq2)) {
    steps.push(["Size", `Can't price by size yet: ${plainWords(calc.sq2.blocked[0])}`]);
  } else if (calc.sq2.source === "calculator") {
    const c = calc.sq2.components;
    const complexity = c.complexityKey !== "Standard" ? `, ${c.complexityKey.toLowerCase()} complexity${c.complexityReason ? ` (${c.complexityReason})` : ""}` : "";
    steps.push(["Size", `By size the calculator prices it at ${usd(calc.sq2.price)}: ${num4(c.volume)} in³ with the 1.1 buffer${complexity}. Holes and bores count only through complexity.`]);
  } else {
    const c = calc.sq2.components;
    const geometry = c.geometry.multiplier !== 1 ? `, ${String(c.geometry.class).toLowerCase()} internal geometry` : "";
    steps.push(["Size", `By size the part prices at ${usd(calc.sq2.price)}: the ${c.bracket.min}–${c.bracket.max} in³ bracket with level ${c.cleanliness.level} cleaning${geometry}.`]);
  }
  if (!isBlocked(calc.sq3)) {
    const handsOn = calc.sq3.handsOnPrice ?? calc.sq3.price;
    const below = !isBlocked(calc.sq2) && handsOn < calc.sq2.price;
    steps.push(["Labor", `Hands-on labor is ${usd(handsOn)} a part${below ? ", under the size price, so it doesn't raise it" : ""}.${calc.sq3.handsOnPrice != null ? " Setup time is covered by the lot minimum." : ""}`]);
  }
  if (!isBlocked(calc.sq5) && !isBlocked(calc.sq2) && calc.sq5.settled !== calc.sq2.price) steps.push(["Balance", `Weighing size against labor settles at ${usd(calc.sq5.settled)}.`]);
  if (rec.preferred?.basis.startsWith("PREVIOUS-QUOTE")) {
    const quote = rec.quoteCandidates?.find((item) => item.unitPrice === rec.preferred.unitPrice);
    steps.push(["Pick", `Match QPC's previous quote to ${customer}, ${usd(rec.preferred.unitPrice)}${quote ? ` (${quote.quantity ?? "?"} pcs, ${day(quote.date)})` : ""}. The method alone gives ${usd(calc.sq5.settled)}.`]);
  }
  if (rec.preferred?.basis.startsWith("OTHER-CUSTOMER")) {
    const other = (rec.otherCustomerCandidates || []).find((item) => item.eligible && item.unitPrice === rec.preferred.unitPrice);
    steps.push(["Pick", `Nothing from ${customer} for this part, so use what another customer was ${other?.source === "QPC quote" ? "quoted" : "charged"} for the same part number: ${usd(rec.preferred.unitPrice)}${other ? ` (${other.customer}, ${other.evidence}, ${day(other.date)})` : ""}.${other?.flags?.length ? ` Check: ${other.flags.join("; ")}.` : ""} The method alone gives ${usd(calc.sq5.settled)}.`]);
  }
  if (rec.preferred?.basis.startsWith("REPEAT-ACCEPTED")) steps.push(["Pick", `Hold the price ${customer} already accepted, ${usd(rec.preferred.unitPrice)}. The method alone gives ${usd(calc.sq5.settled)}.`]);
  const results = group.map((line) => {
    const p = line.recommendation.preferred;
    if (!p) return `${pieces(line.request.quantity, line.request.uom)}: no price — ${line.recommendation.uncalculated}`;
    return p.lotCharge != null
      ? `${pieces(line.request.quantity, line.request.uom)}: ${usd(p.unitPrice)} × ${line.request.quantity} = ${usd(p.extended)}, under the ${usd(p.lotCharge)} lot minimum, so ${usd(p.lotCharge)} total.`
      : `${pieces(line.request.quantity, line.request.uom)}: ${usd(p.unitPrice)} each, ${usd(p.extended)} total.`;
  });
  steps.push(["Result", results]);
  return steps;
}

// The part's size, up front where the price is decided: the L x W x H the
// volume method priced, the size, weight and complexity classes it used, and
// the print's own wording. An inferred or missing size says so.
const inches = (value) => String(Number(Number(value).toFixed(4)));
function sizeFact(line) {
  const calc = line.calculations || {};
  const envelope = pricedEnvelope(calc);
  const parts = calc.onlineCalculator?.components || {};
  const drawn = line.request.drawing?.dimensions;
  const drawnText = drawn?.summary || (drawn?.maxOdAfterCoating != null ? sizeText(drawn) : null);
  const flags = (calc.sq2?.flags || []).map(String);
  const team = flags.find((flag) => flag.startsWith("DIM: FROM TEAM"))?.match(/\((.+?)(?:, (\d{4}-\d{2}-\d{2}))?\)/);
  // measured-size-v1: "DIM: MEASURED AT RECEIVING (WO 1234, 2026-05-11)".
  const measured = flags.find((flag) => flag.startsWith("DIM: MEASURED AT RECEIVING"))?.match(/\((.+?)\)/);
  const disagreement = flags.find((flag) => flag.startsWith("DIM DISAGREES: "))?.slice("DIM DISAGREES: ".length);
  const inferred = !team && !measured && (/\b(?:inferred|assumed|estimated|approx\w*|about)\b/i.test(drawnText || "") || flags.some((flag) => flag.startsWith("DIM:")));
  const classes = [parts.sizeKey, parts.weightKey, parts.complexityKey ? `${parts.complexityKey} complexity` : null].filter(Boolean);
  const main = envelope
    ? `<span class="dims">${envelope.map(inches).join(" × ")}<small> in</small></span><span class="dims-key">Size used for the price (L × W × H)${inferred ? ' · <span class="chip warn">estimated, confirm on the drawing</span>' : ""}${measured ? ` · <span class="chip ok">measured at receiving, ${esc(measured[1])}</span>` : ""}${team ? ` · <span class="chip muted">from ${esc(team[1])}${team[2] ? `, ${esc(team[2])}` : ""}</span>` : ""}${disagreement ? ` · <span class="chip warn">disagrees: ${esc(disagreement)}</span>` : ""}</span>`
    : `<span class="dims unknown">Size unknown</span><span class="dims-key">Needed to price. Read it off the drawing or ask the customer.</span>`;
  return `<div class="size-fact"><dt>Size</dt><dd>${main}${classes.length ? `<span class="size-classes">${classes.map((item) => `<span class="chip muted">${esc(item)}</span>`).join("")}</span>` : ""}${drawnText ? `<span class="print-note">Drawing: ${esc(drawnText)}${drawn.source ? ` <span class="muted">· ${esc(drawn.source)}</span>` : ""}</span>` : ""}</dd></div>`;
}

// Wording in a pricing note that asks someone to decide or answer something.
// Notes are free text, so nothing is lifted out of them (any rule for where a
// sentence ends can be wrong and would show a sentence in part). The page
// counts these places and marks them where they stand, inside the full note.
const ASK = /\b(?:to|must|should|needs? to) (?:decide|answer|judge)\b|\bquestions? for\b|\bopen items? for\b|\bplease (?:decide|confirm|advise|answer)\b/gi;
export function markAsks(note) {
  const text = String(note || "");
  let count = 0, html = "", last = 0;
  for (const match of text.matchAll(ASK)) {
    html += `${esc(text.slice(last, match.index))}<mark>${esc(match[0])}</mark>`;
    last = match.index + match[0].length;
    count += 1;
  }
  return { count, html: html + esc(text.slice(last)) };
}

function quoteSection(decision, view, groups, quote, state) {
  const byLine = new Map(quote.entries.map((entry) => [entry.lineId, entry]));
  const po = poTotal(decision, view);
  const many = groups.length > 1;
  const names = groupNames(groups);
  const blocks = groups.map((group, at) => {
    const request = group[0].request;
    const rows = group.map((line, index) => {
      const entry = byLine.get(line.lineId);
      const recorded = view.current.get(line.lineId);
      const decided = recorded && recorded.choice !== "correction" ? recorded : null;
      const unit = decided ? decided.unitPrice : line.recommendation.preferred?.unitPrice ?? null;
      const extended = unit == null ? null : Math.round(unit * line.request.quantity * 100) / 100;
      const minimum = line.recommendation.lotMinimum?.minimum ?? null;
      const lot = extended != null && minimum != null && extended < minimum;
      const chip = entry.approved ? `<span class="chip ok">${ICON.check}approved</span>` : "";
      const source = entry.source ? `<span class="note source${entry.source.kind === "method" ? "" : " dated"}">${esc(entry.source.text)}</span>` : "";
      const name = many ? `<td class="part-cell">${index === 0 ? `<b>${esc(names[at])}</b>` : ""}</td>` : "";
      return `<tr${many && index === 0 ? ' class="part-start"' : ""}>${name}<td class="num">${esc(pieces(line.request.quantity, line.request.uom))}</td><td class="num price">${usd(unit)}${source}</td><td class="num strong">${usd(lot ? minimum : extended)}${lot ? `<span class="note">lot minimum</span>` : ""}<span class="state-inline">${chip}</span></td><td class="col-state">${chip}</td></tr>`;
    }).join("");
    return {
      rows,
      part: `<dl class="facts">
        <div><dt>Part</dt><dd class="strong">${esc(names[at])}</dd></div>
        ${sizeFact(group[0])}
        ${request.material?.value ? `<div><dt>Material</dt><dd>${esc(request.material.value)}</dd></div>` : ""}
        <div><dt>Process</dt><dd>${esc(request.process.verbatim)}</dd></div>
      </dl>`,
    };
  });

  const seen = new Set();
  const checks = decision.lines.flatMap((line) => summarizeLine(line, decision).checks)
    .filter((item) => !/^(Labor|Lot minimum):/.test(item))
    .filter((item) => (seen.has(item) ? false : seen.add(item)));
  // What the reader acts on before sending, kept short: the pricing step's own
  // one-sentence checks when a record carries them, and a plain line when the
  // notes ask for a decision. The notes themselves, which run long, are whole
  // and one click away, with each ask marked where it stands.
  const written = [...new Set(decision.lines.flatMap((line) => line.request.drawing?.checks || []))].slice(0, 3);
  const notes = checks.map((item) => { const at = item.indexOf(": "); return { label: item.slice(0, at), ...markAsks(item.slice(at + 2)) }; });
  const asked = notes.reduce((sum, note) => sum + note.count, 0);
  const acts = `${asked ? `<div class="send-block"><h3>Needs your answer</h3><p>The pricing notes ask for a decision in ${asked} place${asked === 1 ? "" : "s"}. ${asked === 1 ? "It is" : "They are"} marked in the full notes below.</p></div>` : ""}
    ${written.length ? `<div class="send-block"><h3>Check before sending</h3><ul class="short-checks">${written.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></div>` : ""}`;
  const notesFold = `${notes.length ? `<details class="fold notes"><summary>${ICON.chevron}Full notes from pricing <span class="count">${notes.length}</span></summary>${notes.map((note) => `<p class="full-note"><b>${esc(note.label)}</b> ${note.html}</p>`).join("")}</details>` : ""}`;

  const confidence = caseConfidence(decision.lines, view);
  const reasons = reasonsText(confidence.weakest);
  const tone = { High: "ok", Medium: "warn", Low: "alert" }[confidence.level];
  // Under the price, in this order: a correction warning, what has been recorded,
  // and one line on sending. Sending is mentioned nowhere else on the page.
  const correcting = state.tone === "alert" ? `<p class="hint">${ICON.alert}<span>A fact is being corrected. Don't send this version${state.sent ? " again" : ""}.</span></p>` : "";
  const recorded = state.status.text ? `<p class="status ${state.status.tone}">${esc(state.status.text)}</p>` : "";
  const delivery = state.sent ? `Sent${state.sent.at ? ` ${localDay(state.sent.at)}` : ""}.`
    : state.tone === "alert" ? ""
    : quote.allApproved ? "Not sent yet; the quote goes out from your mailbox."
    : "Suggested price. Not sent yet.";
  const notSent = `${correcting}${recorded}${delivery ? `<p class="hint quiet"><span>${delivery}</span></p>` : ""}`;
  const html = `<section id="quote" class="hero${quote.allApproved ? " approved" : ""}" aria-labelledby="quote-title">
    <div class="hero-head">
      <div><h2 id="quote-title">Price</h2></div>
      <div class="hero-actions">${state.mailLinks || ""}${copyButton(quote.text, "Copy quote", quote.allApproved && !state.sent ? "primary" : "ghost")}</div>
    </div>
    ${state.filesList || ""}
    <div class="quote-part"><div class="scroll"><table class="tiers${many ? " many" : ""}"><thead><tr>${many ? "<th>Part</th>" : ""}<th class="num">Qty</th><th class="num">Each</th><th class="num">Total</th><th class="col-state"></th></tr></thead><tbody>${blocks.map((block) => block.rows).join("")}</tbody></table></div></div>
    ${po ? `<p class="po-total${po.below ? " below" : ""}"><b>${usd(po.charge)}</b> ${esc(po.text.replace(/ \(((?:L\d+(?:, )?)+) not priced\)/, (_, ids) => { const n = ids.split(", ").length; return ` (${n} line${n === 1 ? "" : "s"} not priced)`; }))} The lot minimum is for the entire PO, not per line.</p>` : ""}
    ${notSent}
    <div class="confidence ${tone}">
      <span class="chip ${tone}">Confidence: ${confidence.level}</span>
      ${reasons.length ? `<ul>${reasons.map((reason) => `<li>${esc(reason)}</li>`).join("")}</ul>` : ""}
      ${confidence.lines.length > 1 && new Set(confidence.lines.map((item) => item.level)).size > 1 ? `<p class="muted small">Weakest: ${esc(lineNamer(decision)(decision.lines.find((line) => line.lineId === confidence.weakest.lineId) || decision.lines[0]))}.</p>` : ""}
    </div>
    ${acts}
  </section>`;
  const part = `<section id="part" class="panel part" aria-labelledby="part-title">
    <h2 id="part-title">${groups.length > 1 ? "The parts" : "The part"}</h2>
    ${blocks.map((block) => block.part).join("")}
  </section>`;
  return { html, part, notesFold };
}

function whySection(decision, groups) {
  return `<section id="why" class="panel" aria-labelledby="why-title">
    <h2 id="why-title">How we got this price</h2>
    ${groups.map((group, at) => {
      const first = group[0];
      const flags = summarizeLine(first, decision).flags;
      const card = reviewCard(first, decision).filter((row) => !row.steps).map((row) => `<div><dt>${esc(row.label)}</dt><dd>${esc(row.value)}${row.source ? `<span class="source">${esc(row.source)}</span>` : ""}</dd></div>`).join("");
      const checks = assumptions(first);
      return `<div class="why-group">
        ${groups.length > 1 ? `<h3>${esc(groupNames(groups)[at])}</h3>` : ""}
        <ol class="story">${story(group, decision).map(([tag, text]) => `<li><span class="tag">${esc(tag)}</span><span>${Array.isArray(text) ? text.map((item) => `<span class="result">${esc(item)}</span>`).join("") : esc(text)}</span></li>`).join("")}</ol>
        ${flags.length ? `<div class="callout warn">${ICON.alert}<div><b>Worth knowing</b><ul>${flags.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></div></div>` : ""}
        <details class="fold"><summary>${ICON.chevron}Facts and the math behind it</summary>
          <dl class="card facts">${card}</dl>
          ${group.map((line) => `<h4>${esc(line.lineId)} · ${esc(pieces(line.request.quantity, line.request.uom))}</h4><ol class="math">${methodPath(line).map((step) => `<li>${esc(step)}</li>`).join("")}</ol>`).join("")}
          ${checks.length ? `<p class="muted small">Assumptions in the method: ${esc(checks.join("; "))}</p>` : ""}
        </details>
      </div>`;
    }).join("")}
  </section>`;
}

// What has been recorded against this version, in plain words. The price a
// quote went out at is read from the sent email, so the page asks for nothing:
// no lines to copy, no commands. Nothing recorded, no section.
function decidedSection(decision, view) {
  const lineName = lineNamer(decision);
  const rows = decision.lines.map((line) => {
    const recorded = view.current.get(line.lineId);
    const decided = recorded && recorded.choice !== "correction";
    const reviews = view.reviews.filter((item) => item.lineId === line.lineId).map((item) => `<p class="review ${item.verdict}">${item.verdict === "ok" ? ICON.check : ICON.alert}<span>${esc(describeReview(item))}</span></p>`).join("");
    if (!recorded && !reviews) return "";
    return `<div class="decision-row">
      <div class="decision-line"><span class="line-id">${esc(lineName(line))}</span></div>
      <div class="decision-body">
        ${recorded ? `<div class="recorded ${decided ? "ok" : "alert"}">${decided ? ICON.check : ICON.alert}<p>${esc(plain(describeDecision(recorded, line.recommendation.lotMinimum?.minimum)))}</p></div>` : ""}
        ${reviews}
      </div>
    </div>`;
  }).join("");
  // A decision on an earlier version is listed on its own, never under one of
  // this version's parts: the line it was made on may have changed since.
  const earlier = view.earlier.length ? `<div class="decision-row">
      <div class="decision-line"><span class="line-id">Earlier versions</span></div>
      <div class="decision-body">${view.earlier.map((entry) => `<p class="earlier">Earlier: ${esc(plain(describeDecision(entry)))} It does not apply to this version.</p>`).join("")}</div>
    </div>` : "";
  if (!rows && !earlier) return "";
  return `<section id="decided" class="panel" aria-labelledby="decided-title">
    <h2 id="decided-title">What was decided</h2>
    ${rows}${earlier}
  </section>`;
}

function historyTable(line) {
  const rows = line.history.timeline.map((entry) => {
    const evidence = entry.link ? `<a href="${esc(entry.link)}" target="_blank" rel="noopener">${esc(entry.evidence)}</a>` : esc(entry.evidence);
    const reason = whyNot(entry);
    return `<tr class="${entry.status}"><td>${esc(entry.date || "—")}</td><td>${esc(entry.source)}</td><td>${evidence}</td><td class="num">${entry.quantity ?? "—"}</td><td class="num">${usd(entry.unitPrice)}</td><td>${esc(entry.scope)}</td><td><span class="chip ${entry.status === "comparable" ? "ok" : entry.status === "unverified" ? "warn" : "muted"}">${STATUS_LABEL[entry.status]}</span>${reason ? `<div class="why-not">${esc(reason)}</div>` : ""}${entry.notes.length ? `<div class="why-not">${esc(entry.notes.join("; "))}</div>` : ""}</td></tr>`;
  }).join("");
  return rows ? `<div class="scroll"><table><thead><tr><th>Date</th><th>Source</th><th>Evidence</th><th class="num">Qty</th><th class="num">Unit</th><th>Scope</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="muted">No price history for this part and customer in the checked sources.</p>`;
}

function calcBlock(line) {
  const calc = line.calculations;
  const rec = line.recommendation;
  const online = calc.onlineCalculator;
  const list = (items) => items.map((item) => `<li>${esc(item)}</li>`).join("");
  const sensitivity = (items) => items.map((item) => `${esc(item.label)} <b>${item.blocked ? "blocked" : usd(item.price)}</b>`).join(" · ");
  const options = [rec.preferred, ...rec.alternatives].filter(Boolean)
    .map((option, index) => `<tr${index === 0 ? " class=\"pick\"" : ""}><td>${esc(option.label)}${index === 0 ? ' <span class="chip ok">recommended</span>' : ""}</td><td class="num">${usd(option.unitPrice)}</td><td class="num">${usd(option.lotCharge ?? option.extended)}${option.lotCharge != null ? '<span class="note">lot minimum</span>' : ""}</td><td>${esc(option.basis)}</td></tr>`)
    .concat(calc.sq2.source === "calculator"
      ? (calc.masterSq2 && !isBlocked(calc.masterSq2) ? [`<tr><td>PriceGPT master SQ2 (reference only)</td><td class="num">${usd(calc.masterSq2.price)}</td><td class="num">${usd(calc.masterSq2.price * line.request.quantity)}</td><td>per-cavity charges; not used (ruling calculator-volume-v1)</td></tr>`] : [])
      : isBlocked(online) ? [] : [`<tr><td>Online calculator (reference)</td><td class="num">${usd(online.price)}</td><td class="num">${usd(online.price * line.request.quantity)}</td><td>${esc(online.method)}; no commercial rounding</td></tr>`]).join("");
  const steps = calc.sq3.steps.map((step) => `<tr><td>${esc(step.step)}</td><td>${esc(step.router)}</td><td>${esc(step.class)}</td><td class="num">${step.minutes}</td><td>${esc(step.basis)}</td></tr>`).join("");
  return `<h4>${esc(line.lineId)} · ${esc(pieces(line.request.quantity, line.request.uom))}</h4>
    <div class="scroll"><table><thead><tr><th>Option</th><th class="num">Unit</th><th class="num">Total</th><th>Basis</th></tr></thead><tbody>${options}</tbody></table></div>
    <p class="calc-title">Volume · ${esc(calc.sq2.method)} — <b>${isBlocked(calc.sq2) ? "blocked" : usd(calc.sq2.price)}</b></p><ul class="trace">${list(calc.sq2.trace?.length ? calc.sq2.trace : calc.sq2.blocked)}</ul><p class="muted small">${esc((calc.sq2.flags || []).join(" · "))}</p>${calc.sq2Sensitivity.length ? `<p class="small">Sensitivity: ${sensitivity(calc.sq2Sensitivity)}</p>` : ""}
    <p class="calc-title">Labor · ${esc(calc.sq3.method)} — <b>${isBlocked(calc.sq3) ? "blocked" : usd(calc.sq3.price)}</b>${calc.sq3.handsOnPrice != null ? ` · hands-on <b>${usd(calc.sq3.handsOnPrice)}</b>` : ""} <span class="chip muted">estimate · confidence ${esc(calc.sq3.confidence || "—")}</span></p>
    <p class="small">Batch ${calc.sq3.batch.size} (${esc(calc.sq3.batch.basis)}): ${esc(calc.sq3.batch.reason)}</p>
    <div class="scroll"><table><thead><tr><th>Step</th><th>Router</th><th>Class</th><th class="num">Min</th><th>Basis</th></tr></thead><tbody>${steps}</tbody></table></div>
    <ul class="trace">${list(calc.sq3.trace || [])}</ul>${calc.sq3Sensitivity.length ? `<p class="small">Sensitivity: ${sensitivity(calc.sq3Sensitivity)}</p>` : ""}
    <p class="calc-title">Settle · SQ5 — <b>${isBlocked(calc.sq5) ? "blocked" : usd(calc.sq5.settled)}</b></p><p class="small">${isBlocked(calc.sq5) ? esc(calc.sq5.blocked.join(" ")) : `${esc(calc.sq5.rule)}; divergence ${pct(calc.sq5.divergence ?? 0)}; anchor ${esc(calc.sq5.anchor?.choice || "—")}`}</p>
    ${isBlocked(calc.sq4) ? "" : `<p class="small">Negotiation band (context only): ${usd(calc.sq4.low)} · ${usd(calc.sq4.mid)} · ${usd(calc.sq4.high)}</p>`}
    <p class="calc-title">Online calculator — <b>${isBlocked(online) ? "blocked" : usd(online.price)}</b></p><ul class="trace">${list(online.trace || online.blocked || [])}</ul>`;
}

// Every other-customer match for the part (ruling other-customer-hold-v1),
// used or not, with the reason a match was skipped.
function otherCustomers(line, fold) {
  const items = line.recommendation.otherCustomerCandidates || [];
  if (!items.length) return "";
  const rows = items.map((item) => `<tr class="${item.eligible ? "" : "muted"}"><td>${esc(item.date || "—")}</td><td>${esc(item.customer)}</td><td>${item.link ? `<a href="${esc(item.link)}" target="_blank" rel="noopener">${esc(item.source)}</a>` : esc(item.source)} ${esc(item.evidence)}</td><td class="num">${item.quantity ?? "—"}</td><td class="num">${usd(item.unitPrice)}</td><td>${item.eligible ? (item.flags.length ? item.flags.map((flag) => `<span class="chip warn">${esc(flag)}</span>`).join(" ") : '<span class="chip ok">usable</span>') : `<span class="chip muted">${esc(item.why)}</span>`}</td></tr>`).join("");
  return fold("Other customers, same part number", items.length, `<div class="scroll"><table><thead><tr><th>Date</th><th>Customer</th><th>Source</th><th class="num">Qty</th><th class="num">Unit</th><th>Use</th></tr></thead><tbody>${rows}</tbody></table></div>`);
}

function evidenceSection(decision, groups, notesFold = "") {
  const fresh = decision.freshness;
  const db = fresh.database.current;
  const fold = (title, count, body) => `<details class="fold"><summary>${ICON.chevron}${esc(title)}${count != null ? ` <span class="count">${count}</span>` : ""}</summary>${body}</details>`;
  const perGroup = groups.map((group) => {
    const first = group[0];
    const request = first.request;
    const jobs = first.history.jobs.map((job) => `<tr class="${job.agree ? "" : "alert"}"><td>${esc(job.job)}</td><td>${esc(job.date)}</td><td>${job.sources.map((source) => `${esc(source.source.split(" (")[0])} ${esc(source.evidence.split(",")[0])} <b>${usd(source.unitPrice)}</b>${source.status === "excluded" ? ' <span class="chip muted">excluded</span>' : ""}`).join("<br>")}</td><td>${job.agree ? '<span class="chip ok">agree</span>' : '<span class="chip alert">disagree</span>'}</td></tr>`).join("");
    const emails = first.history.email.evidence.map((email) => `<li><a href="${esc(email.webLink)}" target="_blank" rel="noopener">${esc(email.receivedAt.slice(0, 10))} · ${esc(email.type)}</a> — ${esc(email.from)}: ${esc(email.typeReason)}</li>`).join("");
    return `${groups.length > 1 ? `<h3>${esc(request.partNumber)}</h3>` : ""}
      ${fold("Price history", first.history.timeline.length, historyTable(first))}
      ${jobs ? fold("Job cross-check", first.history.jobs.length, `<div class="scroll"><table><thead><tr><th>Job</th><th>First date</th><th>Sources</th><th>Prices</th></tr></thead><tbody>${jobs}</tbody></table></div>`) : ""}
      ${fold("Every calculation", group.length, group.map(calcBlock).join(""))}
      ${fold("Request facts", null, `<ul class="plain"><li>Drawing ${esc(request.drawing.number)} Rev. ${esc(request.drawing.revision)} ${esc(request.drawing.title)}. ${esc(request.drawing.caveat)}</li><li>Size: ${esc(sizeWithSource(request.drawing.dimensions))}</li><li>Material: ${esc(request.material.value)} — ${esc(request.material.source)}</li><li>Packaging: ${esc(request.packaging.requirement)}</li></ul>`)}
      ${otherCustomers(first, fold)}
      ${fold("Emails considered", first.history.email.evidence.length, `<ul class="plain">${emails}</ul>`)}`;
  }).join("");
  const freshness = `<ul class="plain">
      <li>Email searched ${esc(fresh.email.searchedAt)}: ${fresh.email.searches.map((item) => `${esc(item.mailbox)} “${esc(item.query)}” ${item.results}${item.complete ? "" : " (partial)"}`).join("; ")}.</li>
      ${fresh.email.monitor ? `<li>Mail monitor cutoff ${esc(fresh.email.monitor.source_cutoff)} (stale ${fresh.email.monitor.stale}).</li>` : ""}
      <li>Router History ${esc(db.fileName)}, received ${esc(db.receivedMin)}…${esc(db.receivedMax)}, ${db.rows} rows.</li>
      <li>Invoices: ${esc(fresh.invoices.fileName)} ${esc(fresh.invoices.dateMin)}…${esc(fresh.invoices.dateMax)}. ${esc(fresh.invoices.note)}</li>
      <li>Price Lab package ${esc(fresh.rules.priceLab.capturedAt)}; calculator ${esc(fresh.rules.onlineCalculator.sha256.slice(0, 12))}.</li>
    </ul><h4>Not checked / gaps</h4><ul class="plain">${(fresh.email.gaps ?? []).map((gap) => `<li>${esc(gap)}</li>`).join("")}</ul>`;
  const FILECODES = `<p class="muted small">Generated ${esc(decision.generatedAt)} · inputs ${esc(decision.inputsFingerprint.slice(0, 16))} · v${decision.lifecycle.recommendationVersion}${decision.lifecycle.supersedes ? ` supersedes v${decision.lifecycle.supersedes}` : ""} · private working file; keep inside QPC.</p>`;
  return `<section id="evidence" class="panel" aria-labelledby="evidence-title">
    <h2 id="evidence-title">The full working</h2>
    <p class="muted">Everything behind the price, with sources. Folded until you need it.</p>
    ${notesFold}
    ${perGroup}
    ${fold("What was searched, and what was not", (fresh.email.gaps ?? []).length, `${freshness}${FILECODES}`)}
  </section>`;
}

// The RFQ email and the newest message in its thread, as the board links them.
function mailLinks(mail) {
  if (!mail?.rfq && !mail?.latest && !mail?.files) return { list: "", buttons: "" };
  const files = mail.files ? `<a class="btn ghost" href="${esc(mail.files.href)}" target="_blank" rel="noopener" title="${esc(`${mail.files.from}, ${String(mail.files.at).slice(0, 10)}`)}">${ICON.attach}Attachments (${mail.files.names.length})${mail.files.owner ? ` · ${esc(mail.files.owner)} only` : ""} ${ICON.external}</a>` : "";
  const list = mail.files ? `<p class="files-list">In ${esc(mail.files.from)}'s email: ${mail.files.names.map((name) => `<b>${esc(name)}</b>`).join(", ")}</p>` : "";
  const latest = mail.latest ? `<a class="btn ghost" href="${esc(mail.latest.href)}" target="_blank" rel="noopener" title="Newest message in the thread${mail.latest.actor ? `, from ${esc(mail.latest.actor)}` : ""}, ${esc(String(mail.latest.at).slice(0, 10))}">Latest reply${mail.latest.owner ? ` · ${esc(mail.latest.owner)} only` : ""} ${ICON.external}</a>` : "";
  return { list, buttons: `${mail.rfq ? `<a class="btn ghost" href="${esc(mail.rfq)}" target="_blank" rel="noopener">Open RFQ email${mail.rfqOwner ? ` · ${esc(mail.rfqOwner)} only` : ""} ${ICON.external}</a>` : ""}${files}${latest}` };
}

export function renderHtml(decision, { lifecycle, now = new Date(), quoteTemplate = null, mail = null, progress = null } = {}) {
  const view = lifecycleView(decision, lifecycle);
  const sentStep = (progress || []).find((step) => step.key === "sent" && step.done);
  const state = stateOf(decision, view);
  const groups = groupLines(decision.lines);
  const quote = quoteSummary(decision, view, { template: quoteTemplate });
  const first = decision.lines[0].request;
  const rfqRef = (decision.rfq.reference || "").match(/RFQ\s*#?\s*\d[\w-]*/i)?.[0] || "Email RFQ";
  const waiting = businessDaysSince(decision.rfq.initiatedAt, now);
  const title = groups.length === 1 ? `${first.partNumber}${revSuffix(first)}` : `${groups.length} parts`;
  const decided = decidedSection(decision, view);
  const links = mailLinks(mail);
  const quoteParts = quoteSection(decision, view, groups, quote, { ...state, sent: sentStep ? { at: sentStep.at || null } : null, mailLinks: links.buttons, filesList: links.list });
  // The badge repeats nothing the page already says: it shows only for a state
  // worth a flag (sent, approved, partly decided, a correction).
  const pill = sentStep ? { tone: "ok", label: "Sent" } : state.label === "Not sent yet" ? null : state;
  // The page's own steps: a price is read from the quote that goes out, so there
  // is no "your decision" step to wait on here.
  const steps = (progress || []).filter((step) => step.key !== "decided" || step.done).map((step) => (step.key === "asked" ? { ...step, label: "Asked" } : step.key === "sent" ? { ...step, label: "Sent", pending: "Send the quote" } : step));
  const quantities = [...new Set(decision.lines.map((line) => pieces(line.request.quantity, line.request.uom)))].join(" / ");
  const lead = [decision.customer.name, groups.length === 1 ? first.description : null, groups.length === 1 ? quantities : null, mail?.due ? `due ${day(mail.due)}` : null, waiting >= 2 && !sentStep ? `waiting ${waiting} business days` : null].filter(Boolean).join(" · ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pricing Decision ${esc(decision.caseId)}</title>
<style>
${PAGE_STYLE}
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <a class="back" href="${BOARD_FILE}" title="Back to the board">${ICON.chevron}<span>All RFQs</span></a>
    <div class="who"><span class="customer">${esc(decision.customer.name)}</span><span class="sep">·</span><span>${esc(rfqRef)}</span></div>
    ${pill ? `<span class="pill ${pill.tone}">${esc(pill.label)}</span>` : ""}
  </div>
  <nav class="tabs" aria-label="Sections"><a href="#quote">Price</a><a href="#why">Why</a><a href="#part">${groups.length > 1 ? "Parts" : "Part"}</a>${decided ? `<a href="#decided">Decided</a>` : ""}<a href="#evidence">Full working</a></nav>
</header>
<main>
  <div class="intro">
    <h1>${esc(title)}</h1>
    <p class="subtitle">${esc(lead)}</p>
  </div>
  ${quoteParts.html}
  ${whySection(decision, groups)}
  ${quoteParts.part}
  <section id="standing" class="panel standing" aria-labelledby="standing-title">
    <h2 id="standing-title">Where it stands</h2>
    ${progressHtml(steps)}
    <ul class="meta">
      <li>Asked ${day(decision.rfq.initiatedAt)}</li>
      ${decision.rfq.latestAskAt && decision.rfq.latestAskAt !== decision.rfq.initiatedAt ? `<li>Chased ${day(decision.rfq.latestAskAt)}</li>` : ""}
      ${waiting && !sentStep ? `<li class="${waiting >= 2 ? "late" : ""}">${waiting} business day${waiting === 1 ? "" : "s"} waiting</li>` : ""}
      <li>From ${esc(decision.rfq.initiatedBy)}</li>
    </ul>
  </section>
  ${decided}
  ${evidenceSection(decision, groups, quoteParts.notesFold)}
</main>
<div class="toast" role="status" aria-live="polite">${ICON.check}<span>Copied to clipboard</span></div>
<script>
${PAGE_SCRIPT}
</script>
</body>
</html>`;
}

// For a read-only view that reuses this page's wording for how a price was reached.
export const pageParts = { story, groupLines };
