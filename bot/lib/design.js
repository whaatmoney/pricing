import { escapeHtml } from "./render.js";

// The shared design system for the decision pages and the pricing board:
// tokens, components, icons and the small script behind copy buttons, the
// before-you-send checklist and the section tabs.

// Where an RFQ stands: RFQ in -> Priced -> Decided -> Quote sent. Each step
// is done, current (the first not done) or ahead; a partly done step says so.
const stepDay = (iso) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
const stepEsc = (text) => String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
export function progressHtml(steps, { compact = false } = {}) {
  if (!steps?.length) return "";
  const current = steps.findIndex((step) => !step.done);
  if (compact) {
    // One line for a card still waiting: four dots and the current step's name;
    // every step's date is in the tooltip. The price page keeps the full view.
    const now = steps[current] || steps.at(-1);
    const title = steps.map((step, index) => `${step.done ? step.label : step.pending || step.label}${step.done && step.at ? ` ${stepDay(step.at)}` : index === current ? " (now)" : ""}`).join(" → ");
    const dots = steps.map((step, index) => `<span class="mini-dot ${step.done ? "done" : index === current ? `current${step.tone ? ` ${step.tone}` : ""}` : "ahead"}"></span>`).join("");
    return `<span class="tracker-mini${now.tone && !now.done ? ` ${now.tone}` : ""}" title="${stepEsc(title)}" aria-label="Progress: ${stepEsc(title)}">${dots}<span class="mini-label">${stepEsc(now.done ? now.label : now.pending || now.label)}</span></span>`;
  }
  return `<ol class="tracker" aria-label="Progress">${steps.map((step, index) => {
    const state = step.done ? "done" : index === current ? "current" : "ahead";
    const label = step.done ? step.label : step.pending || step.label;
    return `<li class="step ${state}${!step.done && step.tone ? ` ${step.tone}` : ""}"${index === current ? ' aria-current="step"' : ""}><span class="dot" aria-hidden="true"></span><span class="step-label">${stepEsc(label)}</span>${step.done && step.at ? `<span class="step-when">${stepDay(step.at)}</span>` : ""}</li>`;
  }).join("")}</ol>`;
}

export const ICON = {
  attach: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 4.5 5.8 9.2a1.4 1.4 0 0 0 2 2l5-5a2.8 2.8 0 0 0-4-4l-5 5a4.2 4.2 0 0 0 6 6l4.2-4.2"/></svg>',
  copy: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M10.5 5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5H5"/></svg>',
  check: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7"/></svg>',
  alert: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 5.5v3.5M8 11.5v.01"/><path d="M7.1 2.6L1.7 12a1 1 0 0 0 .9 1.5h10.8a1 1 0 0 0 .9-1.5L8.9 2.6a1 1 0 0 0-1.8 0z"/></svg>',
  chevron: '<svg class="icon chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4"/></svg>',
  external: '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M9 3h4v4M13 3L7.5 8.5M11.5 9.5V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1h2.5"/></svg>',
};

export const copyButton = (text, label, variant = "ghost") => `<button type="button" class="btn ${variant}" data-copy="${escapeHtml(text)}" data-label="${escapeHtml(label)}">${ICON.copy}<span>${escapeHtml(label)}</span></button>`;

// Design tokens: one sans-serif family, a 4-point spacing scale, color only
// where it means state (green done, amber waiting, red problem), depth in
// dark mode from lighter surfaces instead of shadows, and shadows in light
// mode faint enough not to be noticed.
export const STYLE = `
:root {
  --s1:4px; --s2:8px; --s3:12px; --s4:16px; --s5:20px; --s6:24px; --s8:32px; --s10:40px; --s12:48px;
  --radius:12px; --radius-sm:8px;
  --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --bg:#f5f6f8; --surface:#ffffff; --surface-2:#f0f2f5; --surface-3:#e8ebf0;
  --ink:#14171c; --ink-2:#434a57; --ink-3:#6b7280; --line:#e3e6eb; --line-2:#d3d8df;
  --ok:#15803d; --ok-bg:#e9f6ee; --warn:#9a5b00; --warn-bg:#fdf3e0; --alert:#b42318; --alert-bg:#fdecea;
  --focus:#2563eb; --link:#1d4ed8;
  --shadow:0 1px 2px rgba(16,24,40,.04), 0 2px 6px rgba(16,24,40,.04);
  --shadow-hover:0 2px 4px rgba(16,24,40,.06), 0 6px 16px rgba(16,24,40,.06);
  --topbar:rgba(245,246,248,.78);
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --bg:#0e1014; --surface:#161920; --surface-2:#1c2028; --surface-3:#232833;
  --ink:#eceef2; --ink-2:#b4bac6; --ink-3:#8a92a0; --line:#252a33; --line-2:#313744;
  --ok:#5cc98a; --ok-bg:#15261c; --warn:#e3b05c; --warn-bg:#2a2214; --alert:#f08a80; --alert-bg:#2c1816;
  --focus:#7aa2ff; --link:#9ab8ff; --shadow:none; --shadow-hover:none; --topbar:rgba(14,16,20,.72);
} }
:root[data-theme="dark"] {
  --bg:#0e1014; --surface:#161920; --surface-2:#1c2028; --surface-3:#232833;
  --ink:#eceef2; --ink-2:#b4bac6; --ink-3:#8a92a0; --line:#252a33; --line-2:#313744;
  --ok:#5cc98a; --ok-bg:#15261c; --warn:#e3b05c; --warn-bg:#2a2214; --alert:#f08a80; --alert-bg:#2c1816;
  --focus:#7aa2ff; --link:#9ab8ff; --shadow:none; --shadow-hover:none; --topbar:rgba(14,16,20,.72);
}
* { box-sizing:border-box; }
html { scroll-behavior:smooth; scroll-padding-top:112px; }
body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.55 var(--font); -webkit-font-smoothing:antialiased; }
main { max-width:880px; margin:0 auto; padding:var(--s8) var(--s4) var(--s12); display:grid; grid-template-columns:minmax(0,1fr); gap:var(--s6); }
main > *, .hero > *, .panel > *, .fold > *, .case > * { min-width:0; }
h1, h2, h3, h4 { margin:0; letter-spacing:-.011em; line-height:1.25; }
h1 { font-size:24px; font-weight:700; letter-spacing:-.02em; }
h2 { font-size:17px; font-weight:650; }
h3 { font-size:15px; font-weight:650; }
h4 { font-size:13px; font-weight:650; color:var(--ink-2); margin-top:var(--s4); }
p { margin:0; }
a { color:var(--link); text-underline-offset:2px; }
code { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; }
.icon { width:16px; height:16px; flex:none; fill:none; stroke:currentColor; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round; vertical-align:-3px; }
.eyebrow { font-size:12px; font-weight:600; letter-spacing:.06em; text-transform:uppercase; color:var(--ink-3); }
.muted { color:var(--ink-3); } .small { font-size:13px; } .strong { font-weight:650; }
.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }

/* Top bar: stays in reach; the blur keeps text under it readable, the
   gradient fades content as it slides beneath. */
.topbar { position:sticky; top:0; z-index:10; background:var(--topbar); -webkit-backdrop-filter:saturate(1.4) blur(14px); backdrop-filter:saturate(1.4) blur(14px); border-bottom:1px solid var(--line); }
.topbar::after { content:""; position:absolute; left:0; right:0; top:100%; height:var(--s4); background:linear-gradient(var(--bg), transparent); opacity:.6; pointer-events:none; }
.topbar-inner, .tabs { max-width:880px; margin:0 auto; padding:0 var(--s4); }
.topbar-inner { display:flex; align-items:center; justify-content:space-between; gap:var(--s3); padding-top:var(--s3); }
.back { display:inline-flex; align-items:center; gap:var(--s1); flex:none; font:600 13px/20px var(--font); color:var(--ink-2); text-decoration:none; padding:var(--s1) var(--s2) var(--s1) var(--s1); margin-left:calc(-1 * var(--s1)); border-radius:var(--radius-sm); }
.back:hover { color:var(--ink); background:var(--line); }
.back:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
.back .chevron { transform:rotate(180deg); }
.who { flex:1; display:flex; gap:var(--s2); align-items:baseline; min-width:0; font-size:13px; color:var(--ink-2); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.who .customer { font-weight:650; color:var(--ink); overflow:hidden; text-overflow:ellipsis; }
.sep { color:var(--ink-3); }
.tabs { display:flex; gap:var(--s1); padding-top:var(--s2); padding-bottom:var(--s2); overflow-x:auto; }
.tabs a { white-space:nowrap; font-size:13px; font-weight:550; color:var(--ink-3); text-decoration:none; padding:var(--s1) var(--s3); border-radius:999px; transition:background .15s, color .15s; }
.tabs a:hover { background:var(--surface-2); color:var(--ink); }
.tabs a.active { background:var(--surface-3); color:var(--ink); }

.pill { display:inline-flex; align-items:center; gap:var(--s1); padding:var(--s1) var(--s3); border-radius:999px; font-size:12px; font-weight:650; white-space:nowrap; }
.pill::before { content:""; width:6px; height:6px; border-radius:50%; background:currentColor; }
.pill.ok { color:var(--ok); background:var(--ok-bg); } .pill.warn { color:var(--warn); background:var(--warn-bg); } .pill.alert { color:var(--alert); background:var(--alert-bg); }

.intro { display:grid; gap:var(--s2); }
.subtitle { font-size:15px; color:var(--ink-2); }
.meta { list-style:none; margin:var(--s1) 0 0; padding:0; display:flex; flex-wrap:wrap; gap:var(--s2); }
.meta li { font-size:13px; color:var(--ink-2); background:var(--surface-2); border-radius:999px; padding:2px var(--s3); }
.tracker { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); }
.tracker .step { position:relative; display:grid; justify-items:start; gap:2px; padding-top:14px; font-size:12px; color:var(--ink-3); min-width:0; }
.tracker .step::before { content:""; position:absolute; top:4px; left:0; right:0; height:2px; background:var(--line-2); }
.tracker .step:first-child::before { left:5px; } .tracker .step:last-child::before { right:auto; width:5px; }
.tracker .step.done::before { background:var(--ok); }
.tracker .dot { position:absolute; top:0; left:0; width:10px; height:10px; border-radius:50%; background:var(--surface); border:2px solid var(--line-2); box-sizing:border-box; }
.tracker .step.done .dot { background:var(--ok); border-color:var(--ok); }
.tracker .step.current .dot { border-color:var(--ink); box-shadow:0 0 0 3px color-mix(in srgb, var(--ink) 15%, transparent); }
.tracker .step.current.warn .dot { border-color:var(--warn); box-shadow:0 0 0 3px color-mix(in srgb, var(--warn) 20%, transparent); }
.tracker .step-label { font-weight:600; color:var(--ink-2); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:100%; padding-right:var(--s2); }
.tracker .step.done .step-label { color:var(--ink); }
.tracker .step.current .step-label { color:var(--ink); }
.tracker .step.current.warn .step-label { color:var(--warn); }
.tracker .step.ahead .step-label { color:var(--ink-3); font-weight:500; }
.tracker .step-when { font-variant-numeric:tabular-nums; }
.tracker-mini { display:inline-flex; align-items:center; gap:0; font-size:12px; font-weight:600; color:var(--ink-2); padding:1px var(--s2) 1px 0; }
.tracker-mini .mini-dot { position:relative; width:8px; height:8px; border-radius:50%; border:1.5px solid var(--line-2); background:var(--surface); box-sizing:border-box; margin-right:10px; flex:none; }
.tracker-mini .mini-dot:not(:last-of-type)::after { content:""; position:absolute; left:100%; top:50%; width:10px; height:1.5px; margin-top:-.75px; margin-left:1px; background:var(--line-2); }
.tracker-mini .mini-dot.done { background:var(--ok); border-color:var(--ok); }
.tracker-mini .mini-dot.done::after { background:var(--ok); }
.tracker-mini .mini-dot.current { border-color:var(--ink); box-shadow:0 0 0 2px color-mix(in srgb, var(--ink) 15%, transparent); }
.tracker-mini .mini-dot.current.warn { border-color:var(--warn); box-shadow:0 0 0 2px color-mix(in srgb, var(--warn) 20%, transparent); }
.tracker-mini .mini-dot:last-of-type { margin-right:6px; }
.tracker-mini .mini-label { margin-left:0; }
.tracker-mini.warn .mini-label { color:var(--warn); }
.files-list { font-size:13px; color:var(--ink-2); overflow-wrap:anywhere; margin-top:calc(-1 * var(--s1)); }
.files-list b { font-weight:600; color:var(--ink); }
.mail-links { display:flex; flex-wrap:wrap; gap:var(--s2); margin:var(--s1) 0 0; }
.meta li.late { color:var(--warn); background:var(--warn-bg); font-weight:600; }
.status { font-size:13px; color:var(--ink-2); margin-top:var(--s2); padding-left:var(--s3); border-left:2px solid var(--line-2); }
.status.ok { border-left-color:var(--ok); } .status.warn { border-left-color:var(--warn); } .status.alert { border-left-color:var(--alert); color:var(--alert); }

.hero, .panel { background:var(--surface); border:1px solid var(--line); border-radius:var(--radius); box-shadow:var(--shadow); padding:var(--s6); display:grid; gap:var(--s5); }
.hero { border-top:3px solid var(--warn); } .hero.approved { border-top-color:var(--ok); }
.hero-head { display:flex; align-items:flex-end; justify-content:space-between; gap:var(--s4); }
.hero-actions { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:var(--s2); }
.panel.standing { display:grid; gap:var(--s3); }
.hero-head h2 { font-size:24px; margin-top:2px; }
.confidence { display:grid; gap:var(--s2); padding:var(--s3) var(--s4); border-radius:var(--radius-sm); background:var(--surface-2); }
.confidence ul { margin:0; padding-left:var(--s5); display:grid; gap:2px; font-size:13px; color:var(--ink-2); }
.confidence .chip { justify-self:start; }
.hint { display:flex; gap:var(--s2); align-items:flex-start; font-size:13px; color:var(--warn); }
.hint.quiet { color:var(--ink-3); }
.quote-part { display:grid; gap:var(--s4); }
.note.source { white-space:normal; } .note.source.dated { color:var(--ink-2); font-weight:600; }
.po-total { margin:0; padding:var(--s3) var(--s4); border-radius:var(--radius); background:var(--surface-2); } .po-total.below b { color:var(--warn); }
.facts { margin:0; display:grid; gap:var(--s3); }
.facts > div { display:grid; grid-template-columns:120px minmax(0,1fr); gap:var(--s4); }
.facts dt { font-size:12px; font-weight:600; letter-spacing:.06em; text-transform:uppercase; color:var(--ink-3); padding-top:2px; }
.facts dd { margin:0; min-width:0; overflow-wrap:anywhere; }
.size-fact dd { display:grid; gap:var(--s1); justify-items:start; }
.size-fact .dims { font-size:16px; font-weight:650; letter-spacing:0; line-height:1.3; color:var(--ink); font-variant-numeric:tabular-nums; }
.size-fact .dims small { font-size:13px; font-weight:600; color:var(--ink-2); letter-spacing:0; }
.size-fact .dims.unknown { font-size:17px; color:var(--warn); }
.size-fact .dims-key { display:inline-flex; flex-wrap:wrap; align-items:center; gap:var(--s2); font-size:12px; color:var(--ink-3); }
.size-fact .size-classes { display:flex; flex-wrap:wrap; gap:var(--s1) var(--s2); margin-top:var(--s1); }
.size-fact .print-note { font-size:13px; color:var(--ink-2); line-height:1.5; }
.size-fact .print-note .muted { font-size:12px; color:var(--ink-3); }
.facts .source { display:block; font-size:12px; color:var(--ink-3); margin-top:2px; }
.card.facts { background:var(--surface-2); border-radius:var(--radius-sm); padding:var(--s4); margin-top:var(--s3); }

table { border-collapse:collapse; width:100%; font-size:13px; }
th, td { text-align:left; padding:var(--s2) var(--s3); border-bottom:1px solid var(--line); vertical-align:top; }
th { font-size:12px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; color:var(--ink-3); }
.tiers td { padding-top:var(--s3); padding-bottom:var(--s3); font-size:15px; }
.tiers td.strong { font-weight:700; }
/* The price is the point of the page: the largest figures on it. */
.tiers td.price, .tiers td.strong { font-size:22px; font-weight:700; letter-spacing:-.01em; line-height:1.2; }
.tiers td.price .note, .tiers td.strong .note { font-size:12px; font-weight:400; letter-spacing:0; }
.tiers.many td.price, .tiers.many td.strong { font-size:17px; }
.tiers td.part-cell { font-size:14px; text-align:left; overflow-wrap:anywhere; }
.tiers.many tr.part-start td { border-top:1px solid var(--line); }
@media (max-width:560px) {
  /* On a phone each part's name takes its own line above its price. */
  .tiers.many thead, .tiers.many td.col-state { display:none; }
  .tiers.many tr { display:grid; grid-template-columns:auto 1fr 1fr; column-gap:var(--s3); border-top:1px solid var(--line); }
  .tiers.many td { border:0; }
  .tiers.many td.part-cell { grid-column:1 / -1; padding-bottom:0; }
  .tiers.many td.part-cell:empty { display:none; }
}
.panel.part { display:grid; gap:var(--s4); }
.unit { color:var(--ink-3); font-size:13px; }
.state-inline { display:none; }
.note { display:block; font-size:12px; font-weight:500; color:var(--ink-3); }
.scroll { overflow-x:auto; }
tr.different td, tr.excluded td { color:var(--ink-3); }
tr.alert td { background:var(--alert-bg); }
tr.pick td { font-weight:600; }
.why-not { font-size:12px; color:var(--ink-3); margin-top:2px; }

.chip { display:inline-flex; align-items:center; gap:var(--s1); border-radius:999px; padding:1px var(--s2); font-size:12px; font-weight:600; white-space:nowrap; }
.chip .icon { width:12px; height:12px; vertical-align:0; }
.chip.ok { background:var(--ok-bg); color:var(--ok); } .chip.warn { background:var(--warn-bg); color:var(--warn); } .chip.alert { background:var(--alert-bg); color:var(--alert); } .chip.muted { background:var(--surface-2); color:var(--ink-3); }

/* Buttons: one filled primary action per area; everything else is a ghost. */
.btn { display:inline-flex; align-items:center; gap:var(--s2); font:600 13px/20px var(--font); border-radius:var(--radius-sm); padding:var(--s2) var(--s3); cursor:pointer; border:1px solid transparent; transition:background .15s, border-color .15s, color .15s, box-shadow .15s, transform .08s; white-space:nowrap; }
.btn:active { transform:scale(.97); }
.btn:focus-visible, .tabs a:focus-visible, summary:focus-visible, .check input:focus-visible + .box { outline:2px solid var(--focus); outline-offset:2px; }
.btn.primary { background:var(--ink); color:var(--surface); box-shadow:var(--shadow); }
.btn.primary:hover { box-shadow:var(--shadow-hover); opacity:.92; }
.btn.ghost { background:transparent; color:var(--ink-2); border-color:var(--line-2); }
.btn.ghost:hover { background:var(--surface-2); color:var(--ink); }
.btn.done { background:var(--ok-bg); color:var(--ok); border-color:transparent; }
.btn:disabled { opacity:.45; cursor:not-allowed; }

/* Mise en place: the checks to do before sending, ticked off in place. */
.checklist { border-top:1px solid var(--line); padding-top:var(--s5); display:grid; gap:var(--s2); }
.send-block { border-top:1px solid var(--line); padding-top:var(--s4); }
.send-block h3 { margin:0 0 var(--s2); }
.short-checks { margin:0; padding-left:var(--s5); display:grid; gap:var(--s1); }
.fold.notes mark { background:var(--warn-bg, #fdf3d7); color:inherit; font-weight:650; padding:0 2px; border-radius:3px; }
.send-block p { margin:0; }
.fold.notes .full-note { margin:0; padding:var(--s3) var(--s4); border-top:1px solid var(--line); color:var(--ink-2); font-size:14px; overflow-wrap:anywhere; }
.checklist-head { display:flex; align-items:baseline; justify-content:space-between; gap:var(--s3); margin-bottom:var(--s1); }
.tracker { font-size:12px; font-weight:600; color:var(--ink-3); }
.tracker.complete { color:var(--ok); }
.check { display:flex; gap:var(--s3); align-items:flex-start; padding:var(--s2) var(--s3); margin:0 calc(-1 * var(--s3)); border-radius:var(--radius-sm); cursor:pointer; transition:background .15s; }
.check:hover { background:var(--surface-2); }
.check input { position:absolute; opacity:0; pointer-events:none; }
.box { width:20px; height:20px; flex:none; border:1.5px solid var(--line-2); border-radius:6px; display:grid; place-items:center; margin-top:1px; transition:background .15s, border-color .15s; }
.box .icon { width:14px; height:14px; stroke-width:2.2; color:var(--surface); opacity:0; transform:scale(.6); transition:opacity .15s, transform .15s; }
.check input:checked + .box { background:var(--ok); border-color:var(--ok); }
.check input:checked + .box .icon { opacity:1; transform:scale(1); }
.check input:checked ~ .check-text { color:var(--ink-3); }
.check-text { display:grid; gap:2px; font-size:13px; color:var(--ink-2); transition:color .15s; } .check-text b { color:var(--ink); font-weight:650; } .check input:checked ~ .check-text b { color:var(--ink-3); text-decoration:line-through; text-decoration-color:var(--line-2); }

.story { list-style:none; margin:0; padding:0; display:grid; gap:var(--s3); counter-reset:step; }
.story li { display:grid; grid-template-columns:88px minmax(0,1fr); gap:var(--s3); align-items:baseline; }
.tag { font-size:12px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; color:var(--ink-3); }
.result { display:block; font-weight:650; } .result + .result { margin-top:var(--s1); }
.why-group { display:grid; gap:var(--s4); }
.callout { display:flex; gap:var(--s2); padding:var(--s3) var(--s4); border-radius:var(--radius-sm); font-size:13px; }
.callout.warn { background:var(--warn-bg); color:var(--warn); } .callout ul { margin:var(--s1) 0 0; padding-left:var(--s4); }
.math { margin:var(--s2) 0 0; padding-left:var(--s5); font-size:13px; color:var(--ink-2); display:grid; gap:var(--s1); }

.fold { border:1px solid var(--line); border-radius:var(--radius-sm); background:var(--surface); transition:border-color .15s; }
.fold + .fold { margin-top:var(--s2); }
.fold[open] { border-color:var(--line-2); }
.fold > summary { list-style:none; cursor:pointer; padding:var(--s3) var(--s4); display:flex; align-items:center; gap:var(--s2); font-weight:600; font-size:13px; border-radius:var(--radius-sm); transition:background .15s; }
.fold > summary::-webkit-details-marker { display:none; }
.fold > summary:hover { background:var(--surface-2); }
.fold > summary .chevron { color:var(--ink-3); transition:transform .15s; }
.fold[open] > summary .chevron { transform:rotate(90deg); }
.fold > :not(summary) { margin-left:var(--s4); margin-right:var(--s4); }
.fold > :last-child { margin-bottom:var(--s4); }
.count { white-space:nowrap; margin-left:auto; font-size:12px; font-weight:600; color:var(--ink-3); background:var(--surface-2); border-radius:999px; padding:0 var(--s2); }
.trace { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; color:var(--ink-2); padding-left:var(--s5); }
.calc-title { margin-top:var(--s4); font-weight:600; font-size:13px; }
.plain { padding-left:var(--s5); margin:var(--s2) 0 0; display:grid; gap:var(--s1); font-size:13px; }

.decision-row { display:grid; grid-template-columns:minmax(0,200px) minmax(0,1fr); gap:var(--s4); padding-top:var(--s4); border-top:1px solid var(--line); }
.decision-line { display:grid; gap:2px; align-content:start; font-size:13px; color:var(--ink-3); min-width:0; } .line-id { font-weight:700; color:var(--ink); font-size:13px; min-width:0; overflow-wrap:anywhere; }
.decision-body { display:grid; gap:var(--s3); min-width:0; }
.ask { font-weight:550; }
.recorded { display:flex; gap:var(--s2); align-items:flex-start; padding:var(--s3) var(--s4); border-radius:var(--radius-sm); font-size:13px; }
.recorded.ok { background:var(--ok-bg); color:var(--ok); } .recorded.alert { background:var(--alert-bg); color:var(--alert); }
.review { display:flex; gap:var(--s2); align-items:flex-start; font-size:13px; } .review.ok { color:var(--ok); } .review.wrong { color:var(--alert); }
.earlier { font-size:13px; color:var(--ink-3); }
.answers { display:grid; gap:var(--s2); }
.fold .answers { margin-top:var(--s1); }
.reply { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px var(--s3); align-items:center; padding:var(--s2) var(--s3); border:1px solid var(--line); border-radius:var(--radius-sm); background:var(--surface-2); transition:border-color .15s; }
.reply:hover { border-color:var(--line-2); }
.reply .btn { grid-row:span 2; }
.reply-label { font-size:12px; color:var(--ink-3); }
.reply code { overflow-wrap:anywhere; color:var(--ink); }
.reply.all { background:var(--surface); }

/* Confirmation chip after a copy. */
.toast { position:fixed; left:50%; bottom:var(--s6); transform:translate(-50%, var(--s4)); display:flex; gap:var(--s2); align-items:center; background:var(--ink); color:var(--surface); padding:var(--s2) var(--s4); border-radius:999px; font-size:13px; font-weight:600; opacity:0; pointer-events:none; transition:opacity .18s, transform .18s; box-shadow:var(--shadow-hover); }
.toast.show { opacity:1; transform:translate(-50%, 0); }

@media (max-width:640px) {
  main { padding-top:var(--s6); gap:var(--s4); }
  .hero-head h2 { font-size:17px; }
  .hero, .panel { padding:var(--s4); }
  .facts > div, .story li, .decision-row { grid-template-columns:minmax(0,1fr); gap:var(--s1); }
  .hero-head { align-items:flex-start; flex-direction:column; }
  .col-state { display:none; }
  .state-inline { display:block; margin-top:var(--s1); }
  th, td { padding-left:var(--s2); padding-right:var(--s2); }
}
@media (prefers-reduced-motion: reduce) { * { transition:none !important; scroll-behavior:auto !important; } }
@media print { .topbar, .btn, .toast, .answers, .fold > summary .chevron { display:none !important; } .fold { border:0; } body { background:#fff; } }
`;

export const SCRIPT = `
(() => {
  const toast = document.querySelector(".toast");
  let toastTimer;
  // A short confirmation at the bottom of the screen for any action.
  window.qpcToast = (text) => {
    if (!toast) return;
    const label = toast.querySelector("span");
    if (label) label.textContent = text;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 1600);
  };
  document.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-copy]");
    if (!button) return;
    const text = button.dataset.copy;
    try { await navigator.clipboard.writeText(text); }
    catch {
      const area = document.createElement("textarea");
      area.value = text; document.body.append(area); area.select(); document.execCommand("copy"); area.remove();
    }
    const label = button.querySelector("span");
    button.classList.add("done"); label.textContent = "Copied";
    window.qpcToast("Copied to clipboard");
    setTimeout(() => { button.classList.remove("done"); label.textContent = button.dataset.label; }, 1600);
  });

  // Checklist ticks are a per-viewer convenience; the page works without them.
  const list = document.querySelector(".checklist");
  if (list) {
    const key = "qpc-send-checks:" + list.dataset.key;
    const boxes = [...list.querySelectorAll("input[type=checkbox]")];
    const progress = list.querySelector(".progress");
    const update = () => {
      const done = boxes.filter((box) => box.checked).length;
      progress.querySelector("[data-done]").textContent = done;
      progress.classList.toggle("complete", done === boxes.length);
      try { localStorage.setItem(key, JSON.stringify(boxes.map((box) => box.checked))); } catch {}
    };
    try { (JSON.parse(localStorage.getItem(key) || "[]")).forEach((checked, index) => { if (boxes[index]) boxes[index].checked = checked; }); } catch {}
    boxes.forEach((box) => box.addEventListener("change", update));
    update();
  }

  // Highlight the section in view in the top bar.
  const links = [...document.querySelectorAll(".tabs a")];
  const sections = links.map((link) => document.querySelector(link.getAttribute("href"))).filter(Boolean);
  if ("IntersectionObserver" in window && sections.length) {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        links.forEach((link) => link.classList.toggle("active", link.getAttribute("href") === "#" + entry.target.id));
      }
    }, { rootMargin: "-40% 0px -55% 0px" });
    sections.forEach((section) => observer.observe(section));
  }
})();
`;
