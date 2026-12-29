// A check of the page as it is drawn, for the things a file test cannot see: what is on the first
// screen, whether anything is cut off, and whether the record follows the line that is open.
//
// Run it in the browser on the loaded page. Open the console and paste this file, or load it:
//   await import("./page-check.js").then((m) => m.pageCheck())
// The first-screen rules apply on a window over 1160 pixels wide. The record sits beside the list
// from 1,800 pixels and under it below that; under 1,160 only the general rules are judged.
// It reads the page and clicks nothing. It returns { pass, viewport, record, checks }, one entry per rule.
export function pageCheck() {
  const checks = [];
  const check = (name, pass, detail = "") => checks.push({ name, pass: Boolean(pass), detail: String(detail) });
  const box = (node) => node?.getBoundingClientRect();
  const $ = (id) => document.getElementById(id);
  const wide = window.innerWidth > 1160;
  const view = { width: window.innerWidth, height: window.innerHeight };

  // Nothing on the page is wider than the window.
  check("the page does not scroll sideways", document.documentElement.scrollWidth <= window.innerWidth, `${document.documentElement.scrollWidth} in ${window.innerWidth}`);

  // Search comes first and is in reach.
  const search = box($("q"));
  check("the search box is in the top bar", search && search.top < 70 && search.width >= 200, search ? `top ${Math.round(search.top)}, ${Math.round(search.width)} wide` : "missing");

  // The list starts high on the screen and shows whole rows.
  const wrap = $("tableWrap");
  const frame = box(wrap);
  const rows = [...document.querySelectorAll(".reference-row")];
  const head = wrap.querySelector("thead")?.offsetHeight || 0;
  const whole = rows.filter((row) => box(row).top >= frame.top + head - 1 && box(row).bottom <= Math.min(frame.bottom, view.height) + 1);
  if (rows.length) {
    if (wide) check("the first line is near the top", box(rows[0]).top - wrap.scrollTop < 300 || wrap.scrollTop > 0, `first row at ${Math.round(box(rows[0]).top)}`);
    // Under the list, an open record is the subject and the list steps back to a few lines on purpose.
    const steppedBack = window.innerWidth < 1800 && $("referenceWorkspace").classList.contains("has-record") && !$("referenceWorkspace").classList.contains("list-tall");
    check("the list shows whole rows on the first screen", whole.length >= Math.min(rows.length, steppedBack || !wide ? 2 : 5), `${whole.length} of ${rows.length}`);
    const selected = document.querySelector(".reference-row.selected");
    // With nothing searched or filtered, no line is opened and the record says how to begin.
    const asked = Boolean($("q").value.trim() || $("customer").value || $("pn").value.trim() || $("process").value.trim() || $("dateFrom").value || $("dateTo").value || !$("showZero").checked);
    if (!asked && !selected) {
      check("with nothing asked for, the record waits", /^Search to open a record/.test($("recordPaneTitle").textContent) && !document.querySelector(".glance-tile"), $("recordPaneTitle").textContent);
      check("the page does not scroll on load", document.documentElement.scrollHeight <= view.height + 2 || !wide, `${document.documentElement.scrollHeight} in ${view.height}`);
      return { pass: checks.every((entry) => entry.pass), viewport: view, record: null, checks };
    }
    check("one line is open", Boolean(selected) && document.querySelectorAll(".reference-row.selected").length === 1);
    // A typed work order number opens that work order, not another line that mentions the digits.
    const typed = $("q").value.trim().toUpperCase().replace(/^WO\s*#?\s*/, "");
    // The work order cell is found by its field, wherever the column sits. Hidden, these rules rest.
    // Read the way the page reads a work order: upper case, without a leading "WO".
    const woOf = (row) => row?.querySelector('td[data-field="wo"]')?.textContent.trim().toUpperCase().replace(/^WO\s*#?\s*/, "") ?? null;
    const wos = rows.map(woOf).filter((wo) => wo != null);
    // 90072 also answers to 90072WA: the number with a suffix that does not start with a digit.
    const same = (stored) => stored === typed || (/^\d+$/.test(typed) && stored.startsWith(typed) && !/^\d/.test(stored.slice(typed.length)));
    // With the WO column hidden there is no cell to read, and both rules rest.
    if (!document.querySelector('.history-table thead th[data-field="wo"]')) { /* nothing to compare */ }
    else if (typed && !/\s/.test(typed) && wos.some(same)) {
      // The typed work order always leads the list. The open line is its own, unless the person
      // has asked to see the lines that only mention it and picked one of those.
      const revealed = !$("searchNote").hidden && /^Hide/.test($("searchNote").querySelector("button")?.textContent.trim() || "");
      check("a typed work order leads the list", same(wos[0]), `typed ${typed}, first row ${wos[0]}`);
      check("a typed work order opens that work order", selected && (same(woOf(selected) || "") || revealed), `typed ${typed}, open ${woOf(selected)}`);
    }
    // Five digits that are no work order in the list must be said, not left to look like one.
    else if (/^\d{5}$/.test(typed)) check("a number that is no work order says so", !$("searchNote").hidden && /^No work order|no lines under the filters/.test($("searchNote").textContent), $("searchNote").textContent);
    check("the open line is in view in the list", selected && box(selected).top >= frame.top + head - 1 && box(selected).bottom <= frame.bottom + 1, selected ? `row ${Math.round(box(selected).top)} to ${Math.round(box(selected).bottom)}, list ${Math.round(frame.top + head)} to ${Math.round(frame.bottom)}` : "none");
    // The last visible column of the list is not cut off.
    const cells = [...rows[0].children];
    const last = box(cells[cells.length - 1]);
    const standard = wrap.scrollWidth <= wrap.clientWidth + 1;
    if (wide) check("the list's columns fit without sideways scrolling", standard || cells.length > 5, `${wrap.scrollWidth} in ${wrap.clientWidth}, ${cells.length} columns`);
    if (standard) check("the last column is not cut off", last.right <= frame.right + 1 && [...rows[0].querySelectorAll("td.number")].every((cell) => cell.scrollWidth <= cell.clientWidth + 1), `ends at ${Math.round(last.right)}, list ends at ${Math.round(frame.right)}`);
  }

  // The record names its line and puts its answers on the first screen.
  const pane = $("recordPane");
  const paneBox = box(pane);
  const title = $("recordPaneTitle");
  const selectedRow = document.querySelector(".reference-row.selected")?.dataset.sourceRow || "";
  if (rows.length) {
    // The pane carries the export row of the line it shows; it must be the line open in the list.
    check("the record is for the open line", Boolean(selectedRow) && pane.dataset.sourceRow === selectedRow, `list row ${selectedRow || "none"}, record row ${pane.dataset.sourceRow || "none"}`);
    const tiles = [...document.querySelectorAll(".glance-tile")];
    // On a screen too narrow for two panes the record sits under the list, below the first screen.
    if (wide) {
      check("the record's title is on the first screen", box(title).top >= 0 && box(title).bottom <= view.height, `title at ${Math.round(box(title).top)}`);
      check("the record's numbers are on the first screen", tiles.every((tile) => box(tile).bottom <= view.height + 1 && box(tile).right <= paneBox.right + 1), `${tiles.length} tiles: ${tiles.map((tile) => tile.innerText.replace(/\s*\n\s*/g, " ")).join(" | ")}`);
    }
    check("a tile is never empty", tiles.every((tile) => tile.querySelector("strong")?.textContent.trim() && !/^[—-]$/.test(tile.querySelector("strong").textContent.trim())));
    const blocks = [...document.querySelectorAll(".record-block")];
    const order = blocks.map((block) => block.dataset.block);
    const story = ["order", "viva", "customer", "part", "ran", "history"].filter((key) => order.includes(key));
    check("the record reads in story order", order.join() === story.join(), order.join(" > "));
    if (wide) check("the record starts with what the order asked for", blocks[0] && box(blocks[0]).top < view.height, blocks[0] ? `first block at ${Math.round(box(blocks[0]).top)}` : "no blocks");
    if (wide) {
      check("the record is wide enough to read", paneBox.width >= 560, `${Math.round(paneBox.width)} wide`);
    }
    check("nothing in the record is wider than the record", [...pane.querySelectorAll("*")].every((node) => box(node).width === 0 || box(node).right <= paneBox.right + 1), "");
  }

  // The housekeeping is out of the way until it is asked for.
  check("the menu is closed until asked for", $("appMenuPop").hidden, "");
  // On a wide monitor (1,800 pixels and up) the record is beside the list, the page is one
  // screen and only the panes scroll. Below that the record sits under the list at full width
  // and the page scrolls instead.
  const beside = window.innerWidth >= 1800;
  if (!beside && wide && rows.length) check("under the list the record uses the width", box($("recordPane")).width >= view.width * .8, `${Math.round(box($("recordPane")).width)} of ${view.width}`);
  if (beside && $("qualityDetails").hidden && $("advancedFilters").hidden && !$("pricingAnalysis").open) {
    check("the whole page fits one screen", document.documentElement.scrollHeight <= view.height + 2, `${document.documentElement.scrollHeight} in ${view.height}`);
    const prices = box(document.querySelector(".pricing-analysis > summary"));
    check("price history is one closed bar at the bottom", prices && prices.bottom <= view.height + 2, prices ? `ends at ${Math.round(prices.bottom)}` : "missing");
  }

  // How far the record scrolls is reported, not judged: a customer with many requirements is long.
  const record = { height: pane.scrollHeight, window: pane.clientHeight, width: Math.round(paneBox.width) };
  return { pass: checks.every((entry) => entry.pass), viewport: view, record, checks };
}
