import { renderTex, diffHtml } from "./tex-render.js";
import { wordDiff } from "../shared/worddiff.mjs";
import { icon } from "./icons.js";
import { api, onEvent, openPdf, exportState } from "./transport.mjs";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem("mr." + k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem("mr." + k, JSON.stringify(v)); } catch {} } };

let P = null, A = null, C = {}, env = { macros: {}, bib: {}, labels: {}, katex: false };
let activeId = null, agentsInfo = null, thread = [], order = [];
const aiDrafts = new Map(), aiSubmitting = new Set();
let threadUnit = null;
let filter = store.get("filter", "all"), query = "";
const view = { mode: store.get("mode", "compare"), hide: store.get("hide", false), src: store.get("src", false), ai: store.get("ai", true), changes: store.get("changes", false), theme: store.get("theme", "auto"), drawer: store.get("drawer", true) };
const openEd = new Set(), forceCard = new Set(), collapsed = new Set(), timers = {};
let blockEls = [], unitBlock = {}, renderToken = 0, pumpAll = null;

const R = (s) => renderTex(s, env);
const debounce = (k, fn, ms) => { clearTimeout(timers[k]); timers[k] = setTimeout(fn, ms); };
const cssId = (id) => CSS.escape(id);
function scrollToEl(el, where = "center", behavior = "smooth") {
  const art = $("#article"); const top = el.getBoundingClientRect().top - art.getBoundingClientRect().top + art.scrollTop;
  art.scrollTo({ top: where === "center" ? Math.max(0, top - (art.clientHeight - el.offsetHeight) / 2) : Math.max(0, top - 16), behavior });
}

// ---------- chrome ----------
function toast(msg, label, fn, ms = 6000) {
  const s = $("#snack"); s.hidden = false; s.innerHTML = `<span>${esc(msg)}</span>${label ? `<button id="snackBtn">${esc(label)}</button>` : ""}`;
  if (label) $("#snackBtn").onclick = () => { s.hidden = true; fn?.(); };
  clearTimeout(timers.snack); timers.snack = setTimeout(() => (s.hidden = true), ms);
}
let lastSaved = null;
function setSave(state) { const el = $("#saveStatus"); el.classList.toggle("err", state === "error"); el.textContent = state === "saving" ? "Saving…" : state === "error" ? "Save failed" : lastSaved ? "Saved " + new Date(lastSaved).toLocaleTimeString() : "Saved"; }
async function afterMutation() {
  setSave("saving");
  setTimeout(async () => {
    try { const s = await api("GET", "/status"); lastSaved = s.saved.at || lastSaved; setSave(s.saved.error ? "error" : "saved"); P.counts = s.counts; renderProgress(); if (s.changed.length) banner(`These files changed outside the tool: ${s.changed.join(", ")}.`, { action: "reloadnow", actionLabel: "Reload now" }); }
    catch { setSave("error"); }
  }, 450);
}
function banner(msg, { action = "reloadnow", actionLabel = "Reload now" } = {}) {
  $("#bannerHost")?.remove(); if (!msg) return;
  const b = document.createElement("div"); b.id = "bannerHost"; b.className = "banner";
  b.innerHTML = `<span>${esc(msg)}</span><span class="spacer"></span>${action ? `<button class="btn tonal sm" data-act="${action}">${esc(actionLabel)}</button>` : ""}<button class="btn text sm" data-act="dismiss">Dismiss</button>`;
  $("#doc").prepend(b);
}
function setTheme() { const t = view.theme; if (t === "auto") document.documentElement.removeAttribute("data-theme"); else document.documentElement.dataset.theme = t; $("#btnTheme").innerHTML = icon(t === "dark" ? "dark" : "light"); $("#btnTheme").title = "Theme: " + t + " (click to change)"; }
function initChrome() {
  $("#btnMenu").innerHTML = icon("menu"); $("#btnPreview").innerHTML = icon("pdf"); $("#btnState").innerHTML = icon("tune"); $("#btnAi").innerHTML = icon("ai"); $("#icSearch").innerHTML = icon("search");
  const segIcons = { compare: ["compare", "Compare"], final: ["book", "Read result"] };
  $$(".seg button").forEach((b) => { const [ic, label] = segIcons[b.dataset.mode]; b.innerHTML = icon(ic) + `<span class="lbl">${label}</span>`; });
  $("#btnApply").innerHTML = icon("doneAll") + '<span class="lbl">Apply reviewed changes</span>';
  $("#prevPending").innerHTML = icon("prev") + " Previous"; $("#nextPending").innerHTML = "Next pending " + icon("next");
  $("#hideHl").checked = view.hide; $("#srcMode").checked = view.src; $("#changesOnly").checked = view.changes;
  document.body.classList.toggle("nohl", view.hide); setTheme(); applyPanels(); markMode();
  const bar = $(".appbar");
  if (bar && window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty("--appbar", Math.round(bar.getBoundingClientRect().height) + "px")).observe(bar);
  $("#btnSyncSources").onclick = syncAllSources;
  $("#btnReloadSources").innerHTML = icon("refresh");
  $("#btnReloadSources").onclick = reloadNow;
  document.addEventListener("pointerdown", (e) => { const b = e.target.closest(".btn,.icon-btn,.seg button"); if (!b || b.disabled) return; const s = document.createElement("span"); s.className = "ripple"; if (e.target === b) { s.style.setProperty("--rx", e.offsetX + "px"); s.style.setProperty("--ry", e.offsetY + "px"); } b.appendChild(s); setTimeout(() => s.remove(), 600); });
  document.addEventListener("click", (e) => { const a = e.target.closest('a[href^="/api/build/"][target="_blank"]'); if (!a) return; e.preventDefault(); openPdf(a.getAttribute("href")); });
}
function applyPanels() { $("#drawer").classList.toggle("closed", !view.drawer); $("#ai").classList.toggle("closed", !view.ai); $("#btnAi").classList.toggle("on", view.ai); }
function markMode() { $$(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.mode === view.mode)); }

// ---------- boot ----------
async function boot() {
  initChrome();
  await loadProject(); await loadAgents(); await loadArticle();
  renderAi();
  const first = order.find((id) => ["pending", "stale"].includes(C[id].status)) || order[0];
  const saved = store.get("cur:" + P.id, null);
  const start = order.includes(saved) ? saved : first;
  if (start) { await setActive(start); if (saved && start === saved) goto(start, "auto"); }
  onEvent(async (ev) => {
    if (ev.type === "chat" && ev.unitId === activeId) {
      const id = activeId, messages = await api("GET", `/units/${id}/chat`);
      if (activeId === id) { thread = messages; renderThread(); }
    }
    if (ev.type === "build") renderPreviewModal(true);
    if (ev.type === "scan" && ev.auto) reloadSources(ev.files);
  });
  window.addEventListener("focus", afterMutation); setInterval(afterMutation, 20000); afterMutation();
}
async function loadProject() {
  P = await api("GET", "/project");
  env = { macros: P.macros, bib: P.bib, labels: P.labels, katex: P.katex };
  $("#paperName").textContent = P.name;
  const b = P.baseline; $("#baselinePill").textContent = b.short ? `Git baseline ${b.short}${b.moved ? " · HEAD moved" : ""}` : "No Git baseline";
  $("#baselinePill").title = b.hash ? `${b.hash}\n${b.subject}\nFrozen ${b.frozenAt}` : "";
  if (P.note) toast(P.note);
  renderProgress(); renderAuthorControls();
}
const authorLabel = (a) => (a.name && a.name !== a.id ? `${a.name} (${a.id})` : a.id);
function authorOptions(current) {
  const list = P?.changesAuthors || [];
  const opts = [`<option value=""${current ? "" : " selected"}>Default (no author id)</option>`];
  for (const a of list) opts.push(`<option value="${esc(a.id)}"${a.id === current ? " selected" : ""}>${esc(authorLabel(a))}</option>`);
  if (current && !list.some((a) => a.id === current)) opts.push(`<option value="${esc(current)}" selected>${esc(current)}</option>`);
  return opts.join("");
}
function renderAuthorControls() {
  const host = $("#authorPick"); if (!host) return;
  const show = !!(P && P.changesPackage);
  host.hidden = !show;
  if (!show) return;
  const top = $("#changesAuthorTop");
  if (top) { top.innerHTML = authorOptions(P.changesAuthor || ""); top.value = P.changesAuthor || ""; }
}
async function setChangesAuthor(id) {
  try {
    const settings = await api("PUT", "/settings", { changesAuthor: id });
    P.settings = settings; P.changesAuthor = settings.changesAuthor || "";
    renderAuthorControls();
    const sel = $("#changesAuthorState");
    if (sel) { sel.innerHTML = authorOptions(P.changesAuthor); sel.value = P.changesAuthor; }
    toast(P.changesAuthor ? `Tracked-changes author: ${P.changesAuthor}` : "Tracked-changes author: default");
  } catch (e) { toast(e.message); }
}
function renderProgress() { const c = P.counts; const done = c.decided + c.applied; $("#progFill").style.width = c.total ? (100 * done) / c.total + "%" : "0"; $("#progText").textContent = `${done} of ${c.total} decided`; }
async function loadAgents(refresh) { agentsInfo = await api("GET", "/agents" + (refresh ? "?refresh=1" : "")); }
let articleKey = null;
async function loadArticle() {
  const next = await api("GET", "/article");
  // The hash poll runs every 1.5 s and a LaTeX compile rewrites the .aux file
  // once per pass. Rebuilding every block (26k nodes, KaTeX for 534 formulas)
  // because a page number moved is what made the panel stutter while typing and
  // compiling, so rebuild only when the article or what it renders changed.
  const key = [JSON.stringify(next), JSON.stringify(env.macros), JSON.stringify(env.labels), JSON.stringify(env.bib)].join("\u0000");
  if (key === articleKey) return false;
  articleKey = key;
  A = next; C = A.cards;
  order = []; unitBlock = {};
  A.blocks.forEach((b, i) => { for (const id of unitsOf(b)) { order.push(id); unitBlock[id] = i; } });
  for (const id of A.orphans || []) order.push(id);
  renderDoc(); renderOutline(); renderFilters(); updateSourceSyncButton();
  return true;
}
function updateSourceSyncButton() {
  const b = $("#btnSyncSources"); if (!b) return;
  const n = Object.values(C).filter((c) => c.sourceChangedInfo).length;
  b.hidden = n === 0;
  b.textContent = `Update all from source (${n})`;
  b.title = `Copy the wording now in the file into all ${n} card${n === 1 ? "" : "s"} marked as source changed`;
}
async function syncAllSources() {
  const b = $("#btnSyncSources"); const n = Object.values(C).filter((c) => c.sourceChangedInfo).length;
  if (!n) return toast("No cards have a changed source.");
  b.disabled = true;
  try {
    const r = await api("POST", "/units/take-source-all");
    await loadProject(); await loadArticle();
    toast(`Updated ${r.updated} card${r.updated === 1 ? "" : "s"} with the wording now in the file.`);
  } catch (e) { toast(e.message); }
  finally { b.disabled = false; updateSourceSyncButton(); }
}
let reloadSourcesTimer = null, lastSourceNote = 0, waitingNote = false;
let reloadChain = Promise.resolve();
let reloadBusy = false, reloadQueued = null, reloadPending = null, reloadPendingSince = 0, reloadPromise = Promise.resolve(true);
const sourceList = (files) => (files?.length ? files.join(", ") : "the source files");
/** Notice a save at once, even when the re-read has to wait for an open edit. */
function noteSourcesChanged(files, waiting = false) {
  if (waiting) {
    if (waitingNote) return;
    waitingNote = true;
    banner("Source files changed outside the tool. The review will re-read them when you close the open edit or dialog.", { action: "reloadnow", actionLabel: "Reload now" });
    toast("Sources changed. Waiting for the open edit or dialog to close.");
    return;
  }
  // Editors with autosave save often; one short note per burst is enough.
  if (Date.now() - lastSourceNote > 4000) {
    lastSourceNote = Date.now();
    toast(`Sources updated (${sourceList(files)}).`);
  }
}
/** Re-read project and article, keeping the active card when it still exists. */
async function reReadSources(files) {
  const cur = activeId;
  await loadProject();
  if (!(await loadArticle())) { banner(""); waitingNote = false; return; }
  for (const id of [...openEd]) if (!C[id]) openEd.delete(id);
  // The card state is already in C: do not re-fetch the chat and re-render the
  // thread for every scan, that was a 100–700 ms stall per save.
  if (cur && C[cur]) { highlightActive(); renderAiHead(); }
  else { activeId = null; renderAiHead(); renderThread(); }
  banner(""); waitingNote = false;
  noteSourcesChanged(files);
}
/**
 * The paper was saved outside the tool: re-read it without losing the current
 * card. `force` skips the open-edit wait; the caller must have flushed the
 * open textareas first.
 */
function reloadSources(files, { force = false } = {}) {
  // Never discard a card edit or an open dialog; look again a moment later.
  if (!force && (openEd.size || !$("#modal").hidden)) {
    noteSourcesChanged(files, true);
    clearTimeout(reloadSourcesTimer);
    reloadSourcesTimer = setTimeout(() => reloadSources(files), 2000);
    return Promise.resolve(false);
  }
  clearTimeout(reloadSourcesTimer);
  // Autosave fires per keystroke and a compile writes .aux once per pass. Wait
  // for a quiet moment first, so a burst costs one rebuild instead of one each,
  // but never leave the panel more than 2 s behind the file.
  if (!force) {
    if (reloadPending === null) { reloadPending = []; reloadPendingSince = Date.now(); }
    reloadPending = [...new Set([...reloadPending, ...(files || [])])];
    const wait = Date.now() - reloadPendingSince > 2000 ? 0 : 600;
    clearTimeout(reloadSourcesTimer);
    reloadSourcesTimer = setTimeout(() => {
      const f = reloadPending; reloadPending = null;
      // An editor may have opened during the quiet period: keep waiting for it
      // instead of replacing the card the reviewer is typing into.
      if (openEd.size || !$("#modal").hidden) { reloadSources(f); return; }
      startReload(f);
    }, wait);
    return Promise.resolve(false);
  }
  reloadPending = null;
  return startReload(files);
}
function startReload(files) {
  // Fold everything that arrives during a re-read into one trailing re-read.
  if (reloadBusy) {
    reloadQueued = [...new Set([...(reloadQueued || []), ...(files || [])])];
    return reloadPromise;
  }
  reloadBusy = true;
  // Serialise re-reads: two events must not interleave two loadProject/loadArticle pairs.
  reloadPromise = reloadChain.then(async () => {
    let next = files;
    try {
      for (;;) {
        await reReadSources(next);
        if (reloadQueued === null) return true;
        next = reloadQueued; reloadQueued = null;
      }
    } catch (e) {
      toast(e.message); return false;
    } finally {
      reloadBusy = false; reloadQueued = null;
    }
  });
  reloadChain = reloadPromise.then(() => {});
  return reloadPromise;
}
/** Save every open card editor now, so a forced re-read keeps the typed text. */
async function flushCardEdits() {
  const jobs = [];
  for (const ta of $$("textarea[data-edit]")) {
    const id = ta.closest(".ucard")?.dataset.id, k = ta.dataset.edit;
    if (!id || !k || !C[id] || ta.value === C[id][k].text) continue;
    clearTimeout(timers["e" + id + k]);
    jobs.push(saveCandidate(id, k, ta.value, ta));
  }
  await Promise.all(jobs);
}
/** Re-read the files on demand, even while a card editor is open. */
async function reloadNow() {
  if (!$("#modal").hidden) return toast("Close the open dialog, then reload the source files.");
  const b = $("#btnReloadSources"); if (b?.disabled) return;
  if (b) b.disabled = true;
  try {
    await flushCardEdits();
    const r = await api("POST", "/sync");
    if (!(await reloadSources([], { force: true }))) return;
    const n = Object.values(C).filter((c) => c.sourceChangedInfo).length;
    if (n) toast(`Reloaded the latest files. ${n} card${n === 1 ? " has" : "s have"} new source wording.`, "Use file wording", syncAllSources, 12000);
    else toast(r.rescanned ? "Reloaded the latest source files." : "The review already matches the files.");
  } catch (e) { toast(e.message); }
  finally { if (b) b.disabled = false; }
}
const unitsOf = (b) => (b.t === "para" ? b.items.filter((x) => x.t === "unit").map((x) => x.id) : b.units || []);

// ---------- matching and filters ----------
const FILTERS = [["all", "All"], ["pending", "Pending"], ["decided", "Decided"], ["stale", "Re-review"], ["applied", "Applied"], ["edited", "Edited"], ["differs", "Differs from Git"]];
function cardMatch(c) {
  if (!c) return false;
  if (filter === "edited" && !(c.original.edited || c.proposed.edited)) return false;
  if (filter === "differs" && !["differs", "missing", "ambiguous", "loose"].includes(c.provenance)) return false;
  if (["pending", "decided", "stale", "applied", "detached"].includes(filter) && c.status !== filter) return false;
  if (query && !(c.original.text + " " + c.proposed.text).toLowerCase().includes(query.toLowerCase())) return false;
  return true;
}
const filtering = () => filter !== "all" || !!query;
function renderFilters() { $("#filters").innerHTML = FILTERS.map(([k, l]) => `<button class="chip ${filter === k ? "on" : ""}" data-filter="${k}">${l}</button>`).join(""); }

// ---------- TikZ figures ----------
// The server compiles a picture once and caches the SVG by content hash. The
// frame reserves the picture's aspect ratio before the image fades in, so the
// article does not jump when a figure arrives.
const tikzCache = new Map();
let tikzObserver = null;
function svgSize(text) {
  const w = /<svg\b[^>]*\bwidth="([\d.]+)/i.exec(text);
  const h = /<svg\b[^>]*\bheight="([\d.]+)/i.exec(text);
  if (w && h) return { w: +w[1], h: +h[1] };
  const vb = /viewBox="\s*[-.\d]+\s+[-.\d]+\s+([\d.]+)\s+([\d.]+)\s*"/i.exec(text);
  return vb ? { w: +vb[1], h: +vb[2] } : {};
}
function observeTikz(frame) {
  if (!("IntersectionObserver" in window)) { loadTikz(frame); return; }
  tikzObserver ||= new IntersectionObserver((entries, obs) => {
    for (const e of entries) if (e.isIntersecting) { obs.unobserve(e.target); loadTikz(e.target); }
  }, { root: $("#article"), rootMargin: "600px 0px" });
  tikzObserver.observe(frame);
}
async function loadTikz(frame) {
  if (frame.dataset.loading) return;
  frame.dataset.loading = "1";
  try {
    let item = tikzCache.get(frame.dataset.tikz);
    if (!item) {
      const svg = await api("GET", `/tikz/${frame.dataset.tikz}.svg`);
      if (typeof svg !== "string" || !/<svg[\s>]/i.test(svg)) throw new Error("No figure preview returned.");
      item = { url: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), ...svgSize(svg) };
      tikzCache.set(frame.dataset.tikz, item);
    }
    if (item.w && item.h) frame.style.aspectRatio = `${item.w} / ${item.h}`;
    const img = document.createElement("img");
    img.alt = frame.dataset.alt || "TikZ figure";
    img.decoding = "async";
    img.onload = () => { frame.querySelector(".tikz-state")?.remove(); frame.classList.add("ready"); };
    img.onerror = () => tikzFail(frame);
    img.src = item.url;
    frame.appendChild(img);
  } catch (e) {
    tikzFail(frame, e.message);
  }
}
function tikzFail(frame, message) {
  frame.classList.add("failed");
  const s = frame.querySelector(".tikz-state") || frame.appendChild(document.createElement("span"));
  s.className = "tikz-state";
  s.textContent = "Figure preview unavailable. The LaTeX source is shown below.";
  if (message) s.title = message;
  const block = frame.closest(".tikz-block");
  block?.classList.add("tikz-failed");
  const src = block?.querySelector(".tikz-src"); if (src) src.open = true;
}


// Older backends could split a display equation at a period inside the math.
// Merge the trailing continuation into the opening piece before rendering.
const DISPLAY_OPEN = /\\begin\s*\{(equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?|displaymath)\}/g;
const DISPLAY_CLOSE = /\\end\s*\{(equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?|displaymath)\}/g;
const displayDepth = (s) => (s.match(DISPLAY_OPEN) || []).length - (s.match(DISPLAY_CLOSE) || []).length;
function piecesHtml(pieces, b) {
  const merged = [];
  for (let i = 0; i < pieces.length; i++) {
    let p = pieces[i];
    let depth = displayDepth(p.text);
    if (depth > 0) {
      let text = p.text; let j = i + 1;
      while (depth > 0 && j < pieces.length && pieces[j].start == null) { text += pieces[j].text; depth = displayDepth(text); j++; }
      if (depth === 0) { p = { ...p, text }; i = j - 1; }
    }
    merged.push(p);
  }
  return merged.map((p) => (p.start != null ? `<span class="sent" data-f="${esc(b.file)}" data-s="${p.start}" data-e="${p.end}" data-sha="${b.fileSha}">${R(p.text)}</span>` : R(p.text))).join("");
}

// ---------- article ----------
function renderDoc() {
  const token = ++renderToken; const doc = $("#doc"); const anchor = firstVisibleBlock();
  tikzObserver?.disconnect(); tikzObserver = null;
  doc.innerHTML = ""; blockEls = [];
  const queue = []; let i = 0;
  while (i < A.blocks.length) {
    const b = A.blocks[i];
    if (b.t !== "heading" && hiddenBlock(b)) { const from = i; while (i < A.blocks.length && A.blocks[i].t !== "heading" && hiddenBlock(A.blocks[i])) i++; queue.push({ gap: [from, i] }); continue; }
    queue.push({ i }); i++;
  }
  let k = 0;
  const one = () => { const q = queue[k++]; doc.appendChild(q.gap ? gapEl(q.gap) : blockEl(q.i)); };
  const pump = () => {
    if (token !== renderToken) return;
    const stop = Math.min(queue.length, k + 14);
    while (k < stop) one();
    if (k < queue.length) setTimeout(pump, 0); else finish();
  };
  const finish = () => { highlightActive(); if (anchor != null && blockEls[anchor]) scrollToEl(blockEls[anchor], "start", "instant"); scheduleSpy(); };
  pumpAll = () => { if (token !== renderToken) return; while (k < queue.length) one(); if (k >= queue.length) finish(); };
  pump();
}
function hiddenBlock(b) {
  const ids = unitsOf(b);
  if (filtering()) return !ids.some((id) => cardMatch(C[id]));
  if (view.changes) return ids.length === 0;
  return false;
}
function gapEl(range) {
  const d = document.createElement("div"); d.className = "gap"; d._range = range; const n = range[1] - range[0];
  d.textContent = `${n} paragraph${n === 1 ? "" : "s"} without matches · click to show`;
  d.onclick = () => { const frag = document.createDocumentFragment(); for (let j = range[0]; j < range[1]; j++) frag.appendChild(blockEl(j)); d.replaceWith(frag); };
  return d;
}
function firstVisibleBlock() { for (let j = 0; j < blockEls.length; j++) { const el = blockEls[j]; if (el && el.isConnected && el.getBoundingClientRect().bottom > 120) return j; } return null; }

function blockEl(i) {
  const b = A.blocks[i]; let el;
  if (b.t === "heading") {
    const h = document.createElement("h2"); h.className = `h l${Math.min(b.level || 1, 4)}`; h.id = "h-" + b.idx; h.dataset.h = b.idx;
    const num = b.number ? `<span class="h-num">${esc(b.number)}</span>` : "";
    h.innerHTML = num + (b.items && view.mode !== "compare"
      ? `<span>${b.items.map((it) => (it.t === "text" ? R(it.text) : inlineUnit(it.id))).join("")}</span>`
      : R(b.title));
    if (b.units?.length && view.mode === "compare") {
      const wrap = document.createElement("section"); wrap.className = "h-wrap"; wrap.appendChild(h);
      const host = document.createElement("div"); host.className = "cards";
      for (const id of b.units) host.appendChild(unitNode(id));
      wrap.appendChild(host); el = wrap;
    } else el = h;
  } else if (b.t === "aux" && b.tikz) {
    el = document.createElement("figure"); el.className = "tikz-block";
    el.innerHTML = `<div class="tikz-frame" data-tikz="${esc(b.tikz.key)}" data-alt="${esc(b.caption || "TikZ figure")}"><span class="tikz-state">Rendering figure…</span></div>${b.caption ? `<figcaption>${R(b.caption)}</figcaption>` : ""}${b.units.length ? '<div class="cards"></div>' : ""}<details class="tikz-src"><summary>${icon("image")}<b>Figure</b><span>LaTeX source</span><span class="spacer"></span><span class="small">${esc(b.file)}:${b.line}</span></summary><pre>${esc(b.src)}</pre></details>`;
    const host = $(".cards", el); if (host) for (const id of b.units) host.appendChild(unitNode(id));
    observeTikz($(".tikz-frame", el));
  } else if (b.t === "aux") {
    el = document.createElement("details"); el.className = "aux";
    el.innerHTML = `<summary>${icon(b.kind === "Table" ? "db" : "folder")}<b>${esc(b.kind)}</b><span>${esc(b.caption || "Read-only LaTeX block").slice(0, 140)}</span><span class="spacer"></span><span class="small">${esc(b.file)}:${b.line}</span></summary>${b.units.length ? '<div class="cards"></div>' : ""}<pre>${esc(b.src)}</pre>`;
    const host = $(".cards", el); if (host) for (const id of b.units) host.appendChild(unitNode(id));
    if (b.units.length) el.open = true;
  } else {
    el = document.createElement("section"); el.className = "para" + (b.math ? " math-block" : "");
    let html = "";
    const flush = () => { if (html) { const p = document.createElement("p"); p.className = "run"; p.innerHTML = html; el.appendChild(p); html = ""; } };
    for (const it of b.items) {
      if (it.t === "text") html += piecesHtml(it.pieces, b);
      else { const n = unitNode(it.id); if (n.tagName === "ARTICLE") { flush(); el.appendChild(n); } else html += n.outerHTML; }
    }
    flush();
    if (b.math && b.start != null) {
      el.dataset.eqFile = b.file; el.dataset.eqStart = b.start; el.dataset.eqEnd = b.end; el.dataset.eqSha = b.fileSha;
      if (!b.items.some((it) => it.t === "unit")) {
        const btn = document.createElement("button");
        btn.className = "btn text sm eq-review"; btn.dataset.act = "revieweq";
        btn.innerHTML = icon("edit") + "Review this equation";
        btn.title = "Add this display equation to the review";
        el.appendChild(btn);
      }
    }
  }
  el.dataset.i = i; blockEls[i] = el; return el;
}
function unitNode(id) {
  const c = C[id];
  if (!c) { const s = document.createElement("span"); s.textContent = "[missing unit]"; return s; }
  const card = (view.mode === "compare" && (!filtering() || cardMatch(c))) || forceCard.has(id);
  if (card && !collapsed.has(id)) return cardEl(id);
  return inlineUnit(id, c);
}
function inlineUnit(id, c = C[id]) {
  if (!c) { const s = document.createElement("span"); s.textContent = "[missing unit]"; return s; }
  const s = document.createElement("span"); s.className = `u-inline st-${c.status}${collapsed.has(id) ? " collapsed" : ""}`; s.dataset.id = id; s.dataset.unit = id;
  const final = finalText(c);
  // A deletion leaves no proposed text. Show the removed wording struck through
  // so the content is never invisible in the inline reading view.
  const deletedOnly = !final && c.kind === "delete" && !!c.original.text.trim();
  if (deletedOnly) s.innerHTML = `<span class="u-gone">${R(c.original.text)}</span>`;
  else s.innerHTML = R(final) || "<i>(removed)</i>";
  const hint = deletedOnly ? "Deleted wording shown struck through. " : "";
  s.title = hint + (collapsed.has(id)
    ? `Collapsed · ${c.status}${c.decision ? " · " + c.decision.choice : ""}. Click to expand`
    : `${c.status}${c.decision ? " · " + c.decision.choice : ""}. Click to compare`);
  return s;
}
const finalText = (c) => (c.status === "applied" && c.applied ? c.applied.text : c.decision && ["decided", "stale"].includes(c.status) ? c.decision.text : c.proposed.text);

// ---------- card ----------
function cardEl(id) {
  const el = document.createElement("article"); el.className = "ucard"; el.id = "u-" + id; el.dataset.id = id; el.dataset.unit = id;
  el.innerHTML = `<header class="c-head"></header><div class="c-cmp"></div><div class="c-custom" hidden></div><footer class="c-act"></footer><div class="c-edit"></div>`;
  fillCard(el); return el;
}
const provPill = (c) => ({ exact: ["ok", "Verbatim in Git"], loose: ["ok", "In Git (spacing differs)"], differs: ["warn", "Differs from Git"], ambiguous: ["warn", "Several Git matches"], missing: ["warn", "Not in Git"], new: ["pri", "New text"], none: ["", "No Git baseline"] }[c.provenance] || ["", c.provenance]);
function fillCard(el) {
  const id = el.dataset.id, c = C[id]; if (!c) return;
  el.className = `ucard st-${c.status}${activeId === id ? " active" : ""}${openEd.has(id) ? " editing" : ""}${c.kind === "equation" ? " eq-card" : ""}`;
  const [pc, pl] = provPill(c);
  const sp = { pending: ["", "Pending"], decided: ["ok", "Using " + (c.choice || "")], stale: ["bad", "Re-review"], applied: ["pri", "Applied"], detached: ["", "Detached"] }[c.status];
  $(".c-head", el).innerHTML = `<span class="pill ${sp[0]}">${c.status === "decided" ? icon("check") : c.status === "stale" ? icon("warn") : ""}${esc(sp[1])}</span>
    <span class="pill">${{ replace: "Replacement", add: "Addition", delete: "Deletion", manual: "Unmarked text", equation: "Equation" }[c.kind]}</span>
    <span class="pill ${pc}" title="${esc(c.baseline?.note || "")}">${esc(pl)}</span>
    ${c.original.edited ? '<span class="pill warn">original edited</span>' : ""}${c.proposed.edited ? '<span class="pill warn">proposed edited</span>' : ""}${c.comments.length ? `<span class="pill">${icon("comment")}${c.comments.length}</span>` : ""}
    <span class="loc">${esc(c.file)}:${c.line ?? "?"}</span>${c.sourceChangedInfo ? '<button class="btn tonal sm" data-act="takesource">Source changed. Use it</button>' : ""}
    <button class="icon-btn sm" data-act="collapse" title="Collapse this change" aria-label="Collapse this change">${icon("collapse")}</button>`;
  const eq = c.kind === "equation";
  const ops = eq ? null : wordDiff(c.original.text, c.proposed.text);
  const col = (k) => {
    const x = c[k], isO = k === "original", empty = !x.text.trim();
    const body = empty ? `<div class="read empty">${isO ? "No previous text. This is an addition." : "Text removed in this revision."}</div>` : view.src ? `<div class="mono">${esc(x.text)}</div>` : eq ? `<div class="read eq">${R(x.text)}</div>` : `<div class="read">${diffHtml(ops, isO ? "del" : "ins", env, view.hide)}</div>`;
    const chosen = c.decision?.choice === k && ["decided", "stale"].includes(c.status);
    const name = isO ? (eq ? "Baseline equation" : "Original wording") : (eq ? "Current equation" : "Proposed wording");
    return `<div class="col ${isO ? "orig" : "prop"}${chosen ? " chosen" : ""}"><div class="lbl">${name}${x.edited ? '<span class="pill warn">edited</span>' : ""}${chosen ? `<span class="pill pri">${icon("check")}chosen</span>` : ""}</div>${body}</div>`;
  };
  // Picking a wording or collapsing a card changes the status, not the text.
  // Reuse the rendered columns while the wording and view flags are unchanged,
  // so a click no longer runs KaTeX over both paragraphs again.
  const cmp = $(".c-cmp", el);
  const cmpKey = [eq ? "eq" : "diff", view.src, view.hide, c.original.text, c.proposed.text, c.original.edited, c.proposed.edited].join("\u0000");
  if (cmp.dataset.key !== cmpKey) {
    cmp.dataset.key = cmpKey;
    cmp.innerHTML = col("original") + col("proposed");
  } else {
    for (const [k, sel] of [["original", ".col.orig"], ["proposed", ".col.prop"]]) {
      const node = $(sel, cmp); if (!node) continue;
      const chosen = c.decision?.choice === k && ["decided", "stale"].includes(c.status);
      node.classList.toggle("chosen", chosen);
      const lbl = $(".lbl", node);
      const pill = lbl?.querySelector(".pill.pri");
      if (chosen && !pill) { const s = document.createElement("span"); s.className = "pill pri"; s.innerHTML = icon("check") + "chosen"; lbl.appendChild(s); }
      else if (!chosen && pill) pill.remove();
    }
  }
  const cu = $(".c-custom", el); const showCustom = c.decision?.choice === "custom" || c.custom.touched;
  cu.hidden = !showCustom; if (showCustom) cu.innerHTML = `<div class="lbl small"><b>Custom final wording</b>${c.decision?.choice === "custom" ? " · chosen" : ""}</div><div class="read">${view.src ? esc(c.custom.text) : R(c.custom.text)}</div>`;
  const ch = c.decision?.choice, ok = !["applied", "detached"].includes(c.status), dec = c.status === "decided";
  $(".c-act", el).innerHTML = `
    <button class="btn tonal ${ch === "original" && dec ? "chosen" : ""}" data-act="use" data-k="original" ${ok ? "" : "disabled"}>${ch === "original" && dec ? icon("check") : ""}Use original</button>
    <button class="btn tonal ${ch === "proposed" && dec ? "chosen" : ""}" data-act="use" data-k="proposed" ${ok ? "" : "disabled"}>${ch === "proposed" && dec ? icon("check") : ""}Use proposed</button>
    <button class="btn tonal ${ch === "custom" && dec ? "chosen" : ""}" data-act="custom" ${ok ? "" : "disabled"}>${ch === "custom" && dec ? icon("check") : ""}Custom…</button>
    <span class="sp"></span>
    <button class="btn text sm" data-act="pending" ${c.decision && ok ? "" : "disabled"}>Leave pending</button>
    <button class="icon-btn sm" data-act="undodec" title="Undo last decision" ${c.canUndoDecision ? "" : "disabled"}>${icon("undo")}</button>
    <button class="icon-btn sm ${openEd.has(id) ? "on" : ""}" data-act="edit" title="Edit both wordings">${icon("edit")}</button>
    <button class="icon-btn sm ${activeId === id && view.ai ? "on" : ""}" data-act="ai" title="Ask an AI about this unit">${icon("ai")}</button>`;
  if (openEd.has(id)) fillEditor(el);
}
function fillEditor(el) {
  const id = el.dataset.id, c = C[id], host = $(".c-edit", el);
  const tb = (k, label) => {
    const x = c[k];
    return `<b>${label}</b>${k !== "custom" ? (x.edited ? '<span class="pill warn">edited, not the Git text</span>' : '<span class="pill">as imported</span>') : ""}<span class="spacer"></span>
      <button class="icon-btn sm" data-act="undo" data-k="${k}" title="Undo" ${x.canUndo ? "" : "disabled"}>${icon("undo")}</button>
      <button class="icon-btn sm" data-act="redo" data-k="${k}" title="Redo" ${x.canRedo ? "" : "disabled"}>${icon("redo")}</button>
      <button class="icon-btn sm" data-act="restore" data-k="${k}" title="Restore the imported text" ${k !== "custom" && x.edited ? "" : "disabled"}>${icon("restore")}</button>`;
  };
  if (!host.dataset.built) {
    host.dataset.built = "1";
    host.innerHTML = `<div class="ed-grid"><div class="ed" data-k="original"><div class="tb"></div><textarea class="tx" data-edit="original" spellcheck="true" aria-label="Original wording"></textarea></div>
      <div class="ed" data-k="proposed"><div class="tb"></div><textarea class="tx" data-edit="proposed" spellcheck="true" aria-label="Proposed wording"></textarea></div></div>
      <div class="ed" data-k="custom" style="margin-top:12px"><div class="tb"></div><div class="rowf small" style="margin-bottom:4px"><button class="btn text sm" data-act="seedcustom" data-k="original">Start from original</button><button class="btn text sm" data-act="seedcustom" data-k="proposed">Start from proposed</button><span class="spacer"></span><button class="btn tonal sm" data-act="use" data-k="custom">Use custom wording</button></div>
      <textarea class="tx" data-edit="custom" style="min-height:80px" spellcheck="true" aria-label="Custom final wording"></textarea></div><div class="base-host"></div>`;
  }
  $$(".ed", host).forEach((ed) => { const k = ed.dataset.k; $(".tb", ed).innerHTML = tb(k, { original: "Original wording", proposed: "Proposed wording", custom: "Custom final wording" }[k]); const ta = $("textarea", ed); if (document.activeElement !== ta && ta.value !== c[k].text) ta.value = c[k].text; });
  const b = c.baseline;
  $(".base-host", host).innerHTML = b ? `<details class="base" ${["differs", "ambiguous", "missing"].includes(b.status) ? "open" : ""}><summary>Git baseline (read-only) · ${esc(provPill(c)[1])} ${b.file ? `· ${esc(b.file)}:${b.line} at ${esc(c.baselineCommit)}` : ""}</summary><p class="small muted">${esc(b.note || "")}</p>${b.text ? (view.src ? `<div class="mono">${esc(b.text)}</div>` : `<div class="read">${diffHtml(wordDiff(b.text, c.original.text), "del", env, view.hide)}</div><div class="small muted">Highlights show where the Git text differs from the original wording above.</div>`) : ""}</details>` : "";
}
function refreshUnit(id) {
  $$(`[data-unit="${cssId(id)}"]`).forEach((el) => {
    if (el.classList.contains("ucard") && !collapsed.has(id)) fillCard(el);
    else el.replaceWith(unitNode(id));
  });
  renderOutline(); renderProgress(); updateSourceSyncButton();
}
function setCard(id, d) { C[id] = d; refreshUnit(id); if (id === activeId) renderAiHead(); }

// ---------- outline and navigation ----------
function renderOutline() {
  if (!A) return;
  const per = {}; let h = -1;
  A.blocks.forEach((b) => {
    if (b.t === "heading") { h = b.idx; per[h] ||= { p: 0, n: 0 }; }
    for (const id of unitsOf(b)) { const k = (per[h] ||= { p: 0, n: 0 }); k.n++; if (["pending", "stale"].includes(C[id]?.status)) k.p++; }
  });
  $("#outline").innerHTML = A.headings.map((x) => { const k = per[x.idx] || { p: 0, n: 0 }; return `<div class="o-item l${Math.min(x.level || 1, 3)}" data-h="${x.idx}"><span class="t">${x.number ? `<span class="o-num">${esc(x.number)}</span> ` : ""}${esc(x.title)}</span>${k.n ? `<span class="badge-n ${k.p ? "" : "done"}">${k.p ? k.p : "✓"}</span>` : ""}</div>`; }).join("");
  scheduleSpy();
}
function updateSpy() {
  let cur = null;
  for (const e of $$(".h")) { if (e.getBoundingClientRect().top <= 140) cur = e.dataset.h; else break; }
  $$(".o-item").forEach((o) => o.classList.toggle("cur", o.dataset.h === cur));
}
// Reading rects forces a full layout of the 26k-node article (up to 400 ms), so
// do it when the main thread is idle rather than inside the click that rebuilt
// the article.
let spyIdle = 0;
function scheduleSpy() {
  if (spyIdle) return;
  const run = () => { spyIdle = 0; updateSpy(); };
  spyIdle = window.requestIdleCallback ? requestIdleCallback(run, { timeout: 500 }) : setTimeout(run, 50);
}
let spyTick = false; $("#article").addEventListener("scroll", () => { if (spyTick) return; spyTick = true; setTimeout(() => { spyTick = false; scheduleSpy(); }, 80); });
// A resize drag re-breaks every line of the article once per step. Lay out only
// the visible blocks for the duration of the drag, then settle once.
let resizeTick = 0;
window.addEventListener("resize", () => {
  document.documentElement.classList.add("resizing");
  clearTimeout(resizeTick);
  resizeTick = setTimeout(() => { document.documentElement.classList.remove("resizing"); scheduleSpy(); }, 160);
}, { passive: true });
function findUnitEl(id) { return $(`#u-${cssId(id)}`) || $(`[data-unit="${cssId(id)}"]`); }
function goto(id, behavior = "smooth") {
  pumpAll?.();
  let el = findUnitEl(id);
  if (!el) { const bi = unitBlock[id]; const gap = $$(".gap").find((g) => g._range && g._range[0] <= bi && bi < g._range[1]); if (gap) { gap.click(); el = findUnitEl(id); } }
  if (!el) { toast("That unit is hidden by the current filter."); return; }
  scrollToEl(el, "center", behavior); setActive(id);
}
function stepPending(dir) {
  const ids = order.filter((id) => ["pending", "stale"].includes(C[id]?.status));
  if (!ids.length) return toast("Nothing left to decide.");
  const pos = order.indexOf(activeId);
  const seq = dir > 0 ? order.slice(pos + 1).concat(order.slice(0, pos + 1)) : order.slice(0, Math.max(pos, 0)).reverse().concat(order.slice(Math.max(pos, 0)).reverse());
  goto(seq.find((id) => ids.includes(id) && id !== activeId) || ids[0]);
}

// ---------- delegated events ----------
document.addEventListener("change", async (e) => {
  if (e.target.id === "changesAuthorTop" || e.target.id === "changesAuthorState") await setChangesAuthor(e.target.value);
});
const savingCandidates = new Map();
async function saveCandidate(id, k, text, ta = null) {
  const key = id + "|" + k, before = savingCandidates.get(key);
  const run = (async () => {
    // Keep saves for the same candidate in order: a flush can overtake the
    // debounced save that is still in flight and would otherwise send a stale
    // base version.
    if (before) await before.catch(() => {});
    try {
      if (C[id]?.[k]?.text === text) return true;
      setSave("saving");
      setCard(id, await api("PUT", `/units/${id}/candidate/${k}`, { text, baseVersion: C[id][k].versionId }));
      afterMutation(); return true;
    } catch (er) {
      if (er.status === 409) {
        toast("This wording changed elsewhere. Reloaded the latest.");
        try {
          const d = await api("GET", `/units/${id}`);
          setCard(id, d);
          if (ta) ta.value = d[k].text;
        } catch (e2) { toast("Could not reload the latest wording: " + e2.message); }
      } else toast("Save failed: " + er.message);
      return false;
    }
  })();
  savingCandidates.set(key, run);
  const done = () => { if (savingCandidates.get(key) === run) savingCandidates.delete(key); };
  run.then(done, done);
  return run;
}
document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.matches?.("textarea[data-edit]")) {
    const id = t.closest(".ucard").dataset.id, k = t.dataset.edit;
    debounce("e" + id + k, () => saveCandidate(id, k, t.value, t), 600);
  }
  if (t.id === "search") debounce("q", () => { query = t.value.trim(); renderDoc(); }, 250);
});
async function run(id, fn, undoLabel) {
  try { setSave("saving"); const d = await fn(); setCard(id, d); afterMutation(); if (undoLabel) toast(undoLabel, "Undo", () => undoDecision(id)); }
  catch (e) { toast(e.message); }
}
function undoDecision(id) {
  return run(id, async () => {
    const d = await api("POST", `/units/${id}/decision/undo`);
    collapsed.delete(id); forceCard.add(id);
    return d;
  });
}
document.addEventListener("click", async (e) => {
  const t = e.target;
  const pop = $("#pop"); if (!pop.hidden && !t.closest("#pop")) pop.hidden = true;
  const f = t.closest("[data-filter]"); if (f) { filter = f.dataset.filter; store.set("filter", filter); renderFilters(); renderDoc(); return; }
  const o = t.closest(".o-item"); if (o) { pumpAll?.(); { const h = $("#h-" + o.dataset.h); if (h) scrollToEl(h, "start"); } if (innerWidth <= 1000) { view.drawer = false; applyPanels(); } return; }
  const sent = t.closest(".sent");
  if (sent) {
    const r = sent.getBoundingClientRect(); pop.hidden = false; pop.style.left = Math.min(r.left, innerWidth - 260) + "px"; pop.style.top = Math.min(r.bottom + 6, innerHeight - 60) + "px";
    pop.innerHTML = `<button class="btn tonal sm" id="popGo">${icon("edit")}Review this sentence</button>`;
    $("#popGo").onclick = async () => { pop.hidden = true; try { const r2 = await api("POST", "/units/manual", { file: sent.dataset.f, fileSha: sent.dataset.sha, start: +sent.dataset.s, end: +sent.dataset.e }); await loadProject(); await loadArticle(); goto(r2.id, "auto"); } catch (er) { toast(er.message); } };
    return;
  }
  const inl = t.closest(".u-inline"); if (inl) { const id = inl.dataset.id; collapsed.delete(id); forceCard.add(id); inl.replaceWith(unitNode(id)); setActive(id); return; }
  const card = t.closest(".ucard"); if (card && !t.closest("button,textarea,a,summary") && card.dataset.id !== activeId) setActive(card.dataset.id);
  const b = t.closest("[data-act]"); if (!b) return;
  const a = b.dataset.act, k = b.dataset.k, id = b.closest(".ucard")?.dataset.id;
  if (id && id !== activeId) setActive(id);
  const acts = {
    use: () => run(id, async () => {
      const d = await api("PUT", `/units/${id}/decision`, { choice: k });
      collapsed.add(id); forceCard.delete(id);
      return d;
    }, `Decided: ${k} wording for this unit`),
    custom: () => { if (!C[id].custom.touched && !C[id].decision) { openEd.add(id); fillCard(findUnitEl(id)); $(`#u-${cssId(id)} textarea[data-edit=custom]`)?.focus(); } else run(id, () => api("PUT", `/units/${id}/decision`, { choice: "custom" }), "Decided: custom wording"); },
    pending: () => run(id, () => api("PUT", `/units/${id}/decision`, { choice: "pending" })),
    undodec: () => undoDecision(id),
    collapse: () => { collapsed.add(id); forceCard.delete(id); refreshUnit(id); },
    undo: () => run(id, () => api("POST", `/units/${id}/candidate/${k}/undo`)),
    redo: () => run(id, () => api("POST", `/units/${id}/candidate/${k}/redo`)),
    restore: () => run(id, () => api("POST", `/units/${id}/candidate/${k}/restore`)),
    takesource: () => run(id, () => api("POST", `/units/${id}/take-source`)),
    seedcustom: () => run(id, () => api("PUT", `/units/${id}/candidate/custom`, { text: C[id][k].text })),
    edit: () => { openEd.has(id) ? openEd.delete(id) : openEd.add(id); const el = findUnitEl(id); fillCard(el); if (openEd.has(id)) $("textarea[data-edit=proposed]", el)?.focus(); },
    ai: () => { view.ai = true; store.set("ai", true); applyPanels(); refreshUnit(id); $("#aiText")?.focus(); },
    reloadnow: () => reloadNow(),
    revieweq: async () => {
      const block = b.closest(".math-block");
      try {
        const r = await api("POST", "/units/manual", { file: block.dataset.eqFile, fileSha: block.dataset.eqSha, start: +block.dataset.eqStart, end: +block.dataset.eqEnd });
        await loadProject(); await loadArticle(); goto(r.id, "auto");
      } catch (err) { toast(err.message); }
    },
    dismiss: () => banner(""),
    close: () => closeModal(),
  };
  acts[a]?.();
});
$(".seg").addEventListener("click", (e) => { const b = e.target.closest("button[data-mode]"); if (!b) return; view.mode = b.dataset.mode; store.set("mode", view.mode); forceCard.clear(); markMode(); renderDoc(); });
$("#hideHl").onchange = (e) => { view.hide = e.target.checked; store.set("hide", view.hide); document.body.classList.toggle("nohl", view.hide); renderDoc(); renderThread(); };
$("#srcMode").onchange = (e) => { view.src = e.target.checked; store.set("src", view.src); renderDoc(); };
$("#changesOnly").onchange = (e) => { view.changes = e.target.checked; store.set("changes", view.changes); renderDoc(); };
$("#btnMenu").onclick = () => { view.drawer = !view.drawer; store.set("drawer", view.drawer); applyPanels(); };
$("#btnAi").onclick = () => { view.ai = !view.ai; store.set("ai", view.ai); applyPanels(); };
$("#btnTheme").onclick = () => { view.theme = { auto: "light", light: "dark", dark: "auto" }[view.theme]; store.set("theme", view.theme); setTheme(); };
$("#btnApply").onclick = () => openApply(); $("#btnPreview").onclick = () => renderPreviewModal(); $("#btnState").onclick = () => openState();
$("#prevPending").onclick = () => stepPending(-1); $("#nextPending").onclick = () => stepPending(1);
document.addEventListener("keydown", (e) => {
  const typing = /^(TEXTAREA|INPUT|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === "Escape") { closeModal(); $("#pop").hidden = true; }
  if (e.altKey && e.key === "ArrowDown") { e.preventDefault(); stepPending(1); }
  if (e.altKey && e.key === "ArrowUp") { e.preventDefault(); stepPending(-1); }
  if (!typing && !e.ctrlKey && !e.metaKey && $("#modal").hidden) { if (e.key === "j") stepPending(1); if (e.key === "k") stepPending(-1); if (e.key === "/") { e.preventDefault(); $("#search").focus(); } }
});

function highlightActive() { $$(".ucard.active").forEach((e) => e.classList.remove("active")); if (activeId) $(`#u-${cssId(activeId)}`)?.classList.add("active"); }
async function setActive(id) {
  if (!C[id]) return;
  saveAiDraft(); activeId = id; store.set("cur:" + P.id, id); highlightActive(); renderAiHead(); restoreAiDraft();
  thread = [];
  const messages = await api("GET", `/units/${id}/chat`).catch(() => []);
  if (activeId === id) { thread = messages; renderThread(); }
}

// ---------- modals ----------
function openModal(html) { $("#modalBody").innerHTML = html; $("#modal").hidden = false; }
function closeModal() { $("#modal").hidden = true; $("#modalBody").innerHTML = ""; }
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });

async function openApply(mode = "clean") {
  openModal(`<h2>Apply reviewed changes</h2><p class="muted">Computing preview…</p>`);
  try {
    const p = await api("POST", "/apply/preview", { mode });
    const patches = p.patches.map((x) => `<div class="patch"><div class="small muted">${esc(x.file)}:${x.line} · decision: ${esc(x.choice)}</div><div class="small muted">Source now</div><div class="mono del">${esc(x.before)}</div><div class="small muted">Source after applying</div><div class="mono ins">${x.text ? esc(x.text) : "(text removed)"}</div></div>`).join("") || `<p class="muted">No decided units to apply yet.</p>`;
    openModal(`<h2>Apply reviewed changes</h2>
      <div class="rowf" style="gap:16px;flex-wrap:wrap"><label><input type="radio" name="mode" value="clean" ${mode === "clean" ? "checked" : ""}> Clean text (markup removed for decided units)</label>
      <label><input type="radio" name="mode" value="tracked" ${mode === "tracked" ? "checked" : ""}> Tracked (regenerate \\replaced against the Git baseline)</label></div>
      <p class="small muted">Only decided units are written. ${p.skipped.pending} pending and ${p.skipped.stale} to re-review keep their source and markup. Files touched: ${p.files.map((f) => esc(f.rel)).join(", ") || "none"}. A checkpoint is saved first.</p>
      ${p.patches.some((x) => x.kind === "equation") ? `<p class="small muted">Display equations are written as clean text in both modes: LaTeX tracked-change markup cannot wrap an equation environment.</p>` : ""}
      ${p.conflicts.length ? `<div class="banner">${p.conflicts.map((c) => esc(c.unitId + ": " + c.reason)).join("<br>")}</div>` : ""}${patches}
      <p class="rowf" style="margin-top:16px"><button class="btn filled" data-apply="${p.token}" ${p.patches.length ? "" : "disabled"}>Apply ${p.patches.length} change${p.patches.length === 1 ? "" : "s"}</button><button class="btn text" data-act="close">Cancel</button><span class="spacer"></span><button class="btn tonal" id="btnCheckpoints">Checkpoints and undo</button></p>`);
    $$('input[name="mode"]').forEach((r) => (r.onchange = () => openApply(r.value)));
    $("[data-apply]")?.addEventListener("click", async (ev) => {
      ev.target.disabled = true;
      try { await api("POST", "/apply", { token: ev.target.dataset.apply }); closeModal(); toast("Applied. A checkpoint was saved.", "Checkpoints", openCheckpoints, 10000); await loadProject(); await loadArticle(); }
      catch (er) { closeModal(); toast(er.message); }
    });
    $("#btnCheckpoints")?.addEventListener("click", openCheckpoints);
  } catch (e) { openModal(`<h2>Apply reviewed changes</h2><p>${esc(e.message)}</p><button class="btn tonal" data-act="close">Close</button>`); }
}
async function openCheckpoints() {
  const list = await api("GET", "/checkpoints");
  openModal(`<h2>Checkpoints</h2><table class="t"><tr><th>When</th><th>Units</th><th>Files</th><th></th></tr>${list.map((c) => `<tr><td>${esc(c.ts)}</td><td>${c.units.length}</td><td>${esc(Object.keys(c.files).join(", "))}</td><td>${c.undone ? "undone" : `<button class="btn tonal sm" data-undo="${c.id}">Undo this application</button>`}</td></tr>`).join("") || "<tr><td colspan=4 class=muted>None yet.</td></tr>"}</table><p><button class="btn text" data-act="close">Close</button></p>`);
  $$("[data-undo]").forEach((b) => (b.onclick = async () => {
    const done = async () => { closeModal(); toast("Restored the files from the checkpoint."); await loadProject(); await loadArticle(); };
    try { await api("POST", `/checkpoints/${b.dataset.undo}/undo`, {}); await done(); }
    catch (e) { if (e.status === 409 && confirm(e.message + "\n\nRestore anyway and discard the newer edits to those files?")) { await api("POST", `/checkpoints/${b.dataset.undo}/undo`, { force: true }); await done(); } else if (e.status !== 409) toast(e.message); }
  }));
}
const jobs = {};
function renderPreviewModal(onlyIfOpen) {
  if (onlyIfOpen && $("#modal").hidden) return;
  const rows = Object.values(jobs).map((j) => `<tr><td>${j.view}</td><td>${j.source === "decisions" ? "with my decisions" : "current files"}</td><td>${j.status === "running" ? '<span class="spin"></span> building…' : j.status === "done" ? `<a href="${j.pdf}" target="_blank">open PDF</a> · ${j.pages ?? "?"} pages` : '<span class="pill bad">failed</span>'}</td>
    <td class="small">${j.status !== "running" ? `undefined refs ${(j.undefinedRefs || []).length}, cites ${(j.undefinedCites || []).length}${(j.undefinedRefs || []).length ? " (" + esc(j.undefinedRefs.join(", ")) + ")" : ""}${j.errors?.length ? "<br>" + esc(j.errors.join(" ")) : ""}${j.error ? "<br>" + esc(j.error) : ""}` : ""}</td></tr>`).join("");
  openModal(`<h2>PDF previews</h2><p class="small muted">Built in the tool's own staging folder with latexmk. Nothing is written to the paper folder.</p>
    <div class="rowf" style="flex-wrap:wrap"><button class="btn tonal" data-build="tracked:working">Tracked, current files</button><button class="btn tonal" data-build="clean:working" ${P.cleanSwitch ? "" : "disabled"}>Clean, current files</button>
    <button class="btn tonal" data-build="tracked:decisions">Tracked, with my decisions</button><button class="btn tonal" data-build="clean:decisions" ${P.cleanSwitch ? "" : "disabled"}>Clean, with my decisions</button></div>
    <table class="t" style="margin-top:12px"><tr><th>View</th><th>Source</th><th>Result</th><th>Log</th></tr>${rows}</table><p><button class="btn text" data-act="close">Close</button></p>`);
  $$("[data-build]").forEach((b) => (b.onclick = async () => { const [v, s] = b.dataset.build.split(":"); const j = await api("POST", "/build", { view: v, source: s }); jobs[j.id] = j; renderPreviewModal(); poll(j.id); }));
}
async function poll(id) { const j = await api("GET", `/build/${id}`); jobs[id] = j; if (j.status === "running") setTimeout(() => poll(id), 2000); else renderPreviewModal(true); }
function openState() {
  openModal(`<h2>Review state</h2>
    ${P.changesPackage ? `<p class="rowf" style="flex-wrap:wrap;gap:8px;align-items:flex-end"><label class="field" style="min-width:260px"><span>Tracked-changes author</span><select id="changesAuthorState" class="sel">${authorOptions(P.changesAuthor)}</select></label><span class="small muted">Defined by <code>\\definechangesauthor</code> in the paper.</span></p>` : ""}
    <p class="small muted">Review state lives in the tool's own folder, outside the paper. Export it to move a review to another machine.</p>
    <p class="rowf" style="flex-wrap:wrap;gap:12px"><button class="btn tonal" id="btnExport">Export review state</button><label class="btn tonal">Import<input type="file" id="importFile" accept=".json" hidden></label><label class="small"><input type="checkbox" id="importReplace"> replace existing decisions</label></p>
    <p class="rowf" style="flex-wrap:wrap;gap:12px"><button class="btn tonal" id="btnInstr">Writing instructions…</button><button class="btn tonal" id="btnRebase" ${P.baseline.moved ? "" : "disabled"} title="Freeze a new baseline at the current Git HEAD">Re-freeze baseline at HEAD</button></p>
    <p class="small muted">Project ${esc(P.id)}. Snapshot: ${P.snapshot ? P.snapshot.files + " files, " + P.snapshot.ts : "none"}.</p><p><button class="btn text" data-act="close">Close</button></p>`);
  $("#btnExport").onclick = () => exportState();
  $("#importFile").onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const r = await api("POST", "/import", { data: JSON.parse(await f.text()), replace: $("#importReplace").checked }); closeModal(); toast(`Imported ${r.imported} units.`); await loadArticle(); } catch (er) { toast(er.message); } };
  $("#btnInstr").onclick = openInstructions;
  $("#btnRebase").onclick = async () => { if (confirm("Freeze a new baseline at the current HEAD? Git matching is recomputed.")) { await api("POST", "/baseline/rebase"); closeModal(); await loadProject(); await loadArticle(); } };
}
async function openInstructions() {
  const i = await api("GET", "/instructions");
  openModal(`<h2>Writing instructions for the AI</h2><p class="small muted">Sent with every question. They apply to this paper only. Paper-specific rules belong here, not in the tool.</p><textarea class="tx" id="instrText" style="min-height:300px">${esc(i.text)}</textarea><p class="rowf" style="margin-top:12px"><button class="btn filled" id="saveInstr">Save</button><button class="btn text" data-act="close">Cancel</button></p>`);
  $("#saveInstr").onclick = async () => { await api("PUT", "/instructions", { text: $("#instrText").value }); closeModal(); toast("Instructions saved."); };
}

// ---------- AI panel ----------
const QUICK = [
  ["Split a long sentence", "Keep the original meaning, but split this into two sentences."],
  ["Clarify the original", "I prefer the original explanation. Make only its last clause clearer."],
  ["Combine both versions", "Combine the first sentence on the left with the second on the right."],
  ["Explain the revision", "Why was this revised? Does the proposed wording change the claim?"],
  ["Check the wording", "Check this passage for ambiguity, unsupported claims and repeated wording."],
];
const curAgent = () => $("#aiAgent")?.value;
function saveAiDraft() { if (activeId && $("#aiText")) aiDrafts.set(activeId, $("#aiText").value); }
function restoreAiDraft() {
  const text = $("#aiText"); if (!text) return;
  text.value = aiDrafts.get(activeId) || ""; syncAiComposer();
}
function clearSentDraft(id, draft) {
  if (aiDrafts.get(id) === draft) aiDrafts.delete(id);
  const input = $("#aiText");
  if (activeId === id && input?.value === draft) input.value = "";
}
function syncAiComposer() {
  if (aiComposerFrame) return;
  aiComposerFrame = requestAnimationFrame(() => { aiComposerFrame = 0; syncAiComposerNow(); });
}
let aiComposerFrame = 0;
function syncAiComposerNow() {
  const text = $("#aiText"); if (!text) return;
  const selected = !!C[activeId], hasText = !!text.value.trim(), pending = aiSubmitting.has(activeId);
  const agent = agentsInfo?.agents.find((a) => a.id === curAgent());
  text.disabled = !selected;
  text.placeholder = selected ? "Ask about this passage…" : "Select a passage to start…";
  text.style.height = "auto"; text.style.height = Math.min(160, Math.max(72, text.scrollHeight)) + "px";
  $("#aiSend").disabled = !selected || !hasText || !agent?.usable || pending;
  $("#aiSend").innerHTML = pending ? '<span class="spin"></span>Sending…' : `${icon("send")}Send`;
  $("#aiComment").disabled = !selected || !hasText || pending;
}
function modelOptions(agentId) {
  const a = agentsInfo.agents.find((x) => x.id === agentId); const list = [...(a?.models || [{ id: "", label: "Default" }])];
  const chosen = store.get("model:" + agentId, agentsInfo.defaultModels?.[agentId] ?? "");
  if (chosen && !list.some((m) => m.id === chosen)) list.push({ id: chosen, label: chosen + " (custom)" });
  const opt = (m) => `<option value="${esc(m.id)}" ${m.id === chosen ? "selected" : ""}>${esc(m.label)}</option>`;
  // An agent may report many models; `group` collects them under their provider.
  let html = "", group = null;
  for (const m of list) {
    const g = m.group || null;
    if (g !== group) { if (group) html += "</optgroup>"; group = g; if (group) html += `<optgroup label="${esc(group)}">`; }
    html += opt(m);
  }
  if (group) html += "</optgroup>";
  return `${html}<option value="__custom">Other model name…</option>`;
}
function renderAi() {
  const ai = $("#ai"); if (!agentsInfo) return;
  saveAiDraft();
  const wide = $("#aiWide")?.checked || false;
  const settingsOpen = $("#aiSettings")?.open || false;
  const preferred = store.get("agent", agentsInfo.defaultAgent);
  const sel = (agentsInfo.agents.find((a) => a.id === preferred && a.usable) || agentsInfo.agents.find((a) => a.usable))?.id;
  const opts = agentsInfo.agents.map((a) => `<option value="${a.id}" ${a.id === sel ? "selected" : ""} ${a.usable ? "" : "disabled"}>${esc(a.label)}${a.usable ? (a.status === "verified" ? "" : " (not verified)") : a.found ? " (unavailable)" : " (not installed)"}</option>`).join("");
  ai.innerHTML = `<div class="ai-top">
      <div class="ai-heading"><div class="ttl">${icon("ai")} Ask an AI</div><button class="icon-btn sm" id="aiClose" title="Close AI panel" aria-label="Close AI panel">${icon("close")}</button></div>
      <details class="ai-settings ai-disclosure" id="aiSettings" ${settingsOpen ? "open" : ""}>
        <summary title="Agent and model settings">${icon("tune")}<span id="aiModelLabel"></span>${icon("expand", "chevron")}</summary>
        <div class="ai-menu">
          <div class="ai-menu-title">Agent settings</div>
          <label class="ai-field" for="aiAgent">Agent<select class="sel" id="aiAgent">${opts || '<option value="">No agents detected</option>'}</select></label>
          <label class="ai-field" for="aiModel">Model<select class="sel" id="aiModel">${modelOptions(sel)}</select></label>
          <div class="small muted" id="aiVia"></div>
          <div class="ai-settings-actions"><button class="btn tonal sm" id="aiInstr">Writing instructions</button><button class="btn text sm" id="aiRefresh">Re-detect agents</button><button class="btn text sm" id="aiDefault" title="Use this agent and model by default for every paper on this machine">Set as default</button></div>
        </div>
      </details>
      <details class="ai-context" id="aiContext"><summary>${icon("pdf")}<span id="aiUnit"></span>${icon("expand", "chevron")}</summary><div id="aiExcerpt"></div></details>
    </div>
    <div class="ai-body" id="aiBody" role="region" aria-label="Conversation"></div>
    <div class="ai-foot">
      <div class="ai-compose-tools"><details class="ai-suggestions ai-disclosure" id="aiSuggestions"><summary>${icon("ai")}Suggestions${icon("expand", "chevron")}</summary>
        <div class="ai-menu quick" id="aiQuick"><div class="ai-menu-title">Start with a suggestion</div>${QUICK.map(([label, q]) => `<button data-q="${esc(q)}" title="${esc(q)}">${esc(label)}${icon("next")}</button>`).join("")}</div>
      </details><label class="ai-scope" title="Include the whole manuscript with your question"><input type="checkbox" id="aiWide" ${wide ? "checked" : ""}>Whole manuscript</label></div>
      <div class="ai-composer"><textarea id="aiText" rows="3" aria-label="Message about the selected passage" aria-describedby="aiShortcut"></textarea>
        <div class="ai-compose-actions"><button class="btn text sm" id="aiComment" title="Save this message as a comment without asking the AI">${icon("comment")}Comment</button><button class="btn filled sm" id="aiSend">${icon("send")}Send</button></div>
      </div><div class="ai-shortcut" id="aiShortcut">Ctrl / ⌘ + Enter to send</div>
    </div>`;
  const syncVia = () => {
    const a = agentsInfo.agents.find((x) => x.id === curAgent());
    $("#aiVia").textContent = a ? `${a.via}${a.version ? " · " + a.version : ""}` : "Install and sign in to a supported agent, then re-detect.";
    const model = $("#aiModel").selectedOptions[0]?.textContent || "Default";
    $("#aiModelLabel").textContent = a?.usable ? `${a.label} · ${model}` : "Choose an agent";
    $("#aiSettings summary").title = $("#aiModelLabel").textContent + " · Agent and model settings";
    $("#aiDefault").disabled = !a?.usable; syncAiComposer();
  };
  $("#aiAgent").onchange = (e) => { store.set("agent", e.target.value); $("#aiModel").innerHTML = modelOptions(e.target.value); syncVia(); };
  $("#aiModel").onchange = (e) => { let v = e.target.value; if (v === "__custom") { v = (prompt("Model name to pass to the agent:") || "").trim(); if (!v) { $("#aiModel").innerHTML = modelOptions(curAgent()); return; } } store.set("model:" + curAgent(), v); $("#aiModel").innerHTML = modelOptions(curAgent()); syncVia(); };
  $("#aiDefault").onclick = async () => { await api("PUT", "/settings", { defaultAgent: curAgent(), defaultModel: $("#aiModel").value }); agentsInfo.defaultAgent = curAgent(); agentsInfo.defaultModels = { ...(agentsInfo.defaultModels || {}), [curAgent()]: $("#aiModel").value }; toast("Saved as the shared default for this machine."); };
  $("#aiRefresh").onclick = async () => {
    const button = $("#aiRefresh"); button.disabled = true; button.textContent = "Detecting…";
    try { await loadAgents(true); renderAi(); } catch (e) { toast(e.message); }
    finally { button.disabled = false; button.textContent = "Re-detect agents"; }
  };
  $("#aiInstr").onclick = () => { $("#aiSettings").open = false; openInstructions(); };
  $("#aiSend").onclick = sendAi; $("#aiComment").onclick = addComment;
  $("#aiClose").onclick = () => { view.ai = false; store.set("ai", false); applyPanels(); $("#btnAi").focus(); };
  $("#aiText").addEventListener("input", () => { saveAiDraft(); syncAiComposer(); });
  $("#aiText").addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.isComposing) { e.preventDefault(); sendAi(); } });
  $("#aiQuick").onclick = (e) => {
    const b = e.target.closest("[data-q]"); if (!b || $("#aiText").disabled) return;
    const text = $("#aiText"); text.value += (text.value.trim() ? "\n\n" : "") + b.dataset.q;
    saveAiDraft(); syncAiComposer(); $("#aiSuggestions").open = false; text.focus();
  };
  $$(".ai-disclosure", ai).forEach((d) => d.addEventListener("toggle", () => { if (d.open) $$(".ai-disclosure", ai).forEach((other) => { if (other !== d) other.open = false; }); }));
  syncVia(); renderAiHead(); restoreAiDraft(); threadUnit = null; renderThread();
}
function renderAiHead() {
  const el = $("#aiUnit"); if (!el) return; const c = C[activeId];
  el.textContent = c ? c.section || "Selected passage" : "No passage selected";
  el.title = c ? `${c.section} · ${c.file}:${c.line ?? "?"}` : "Select a passage or use Ask AI on a card.";
  $("#aiExcerpt").innerHTML = c ? `<div class="small muted">${esc(c.file)}:${c.line ?? "?"}</div><p>${esc(c.preview)}</p>` : "Select a passage or use Ask AI on a card.";
}
// Keep the compact menus dismissible with either the pointer or keyboard.
document.addEventListener("click", (e) => { $$(".ai-disclosure[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; }); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") $$(".ai-disclosure[open]").forEach((d) => { const focused = d.contains(document.activeElement); d.open = false; if (focused) d.querySelector("summary").focus(); });
});
async function sendAi() {
  const input = $("#aiText"), draft = input.value, text = draft.trim(), id = activeId;
  if (!text || !id || aiSubmitting.has(id)) return;
  if (!agentsInfo.agents.find((a) => a.id === curAgent())?.usable) { $("#aiSettings").open = true; return toast("Choose an available agent in Agent settings."); }
  aiSubmitting.add(id); syncAiComposer();
  try {
    await api("POST", `/units/${id}/chat`, { text, agent: curAgent(), model: $("#aiModel").value || undefined, wide: $("#aiWide").checked });
    clearSentDraft(id, draft); syncAiComposer();
    const messages = await api("GET", `/units/${id}/chat`);
    if (activeId === id) { thread = messages; threadUnit = null; renderThread(); }
  } catch (e) { toast(e.message); }
  finally { aiSubmitting.delete(id); syncAiComposer(); }
}
async function addComment() {
  const input = $("#aiText"), draft = input.value, text = draft.trim(), id = activeId;
  if (!text || !id || aiSubmitting.has(id)) return;
  aiSubmitting.add(id); syncAiComposer();
  try {
    setCard(id, await api("POST", `/units/${id}/comments`, { author: "me", text }));
    clearSentDraft(id, draft);
    if (activeId === id) renderThread();
  } catch (e) { toast(e.message); }
  finally { aiSubmitting.delete(id); syncAiComposer(); }
}
const proseOf = (t) => esc(t).replace(/```proposal[^\n]*\n[\s\S]*?```/g, "<i>[proposal shown below]</i>");
function renderThread() {
  const body = $("#aiBody"); if (!body) return; const c = C[activeId];
  const scrollTop = body.scrollTop;
  const follow = threadUnit !== activeId || body.scrollHeight - scrollTop - body.clientHeight < 48;
  threadUnit = activeId;
  if (!c) { body.innerHTML = `<div class="ai-empty">${icon("ai")}<b>Select a passage</b><p>Use Ask AI on a comparison card to discuss its wording.</p></div>`; return; }
  const comments = c.comments.map((x) => `<div class="comment ${x.author === "ai" ? "ai" : ""}"><b>${esc(x.author)}</b>: ${esc(x.text)} <button class="icon-btn sm" data-delc="${x.id}" title="Delete">${icon("close")}</button></div>`).join("");
  const msgs = thread.filter((m) => !m.superseded).map((m) => {
    if (m.role === "user") return `<div class="msg user"><div class="who">You</div>${esc(m.text)}</div>`;
    const st = m.status === "running" ? '<span class="spin"></span> answering…' : m.status === "error" ? '<span class="pill bad">failed</span>' : m.status === "cancelled" ? '<span class="pill">cancelled</span>' : "";
    const stale = m.stale || (m.sentRev && c.rev !== m.sentRev && m.status === "done");
    const props = (m.proposals || []).map((p, i) => proposalHtml(m, p, i)).join("");
    return `<div class="msg ${m.status === "error" ? "error" : ""} ${stale ? "stale" : ""}"><div class="who"><b>${esc(m.agent)}</b>${m.modelUsed || m.model ? " · " + esc(m.modelUsed || m.model) : ""} ${st}
      ${m.status === "running" ? `<button class="btn tonal sm" data-cancel="${m.id}">${icon("stop")}Cancel</button>` : ""}${m.status === "error" || m.status === "cancelled" ? `<button class="btn tonal sm" data-retry="${m.id}">${icon("refresh")}Retry</button>` : ""}</div>
      ${stale && m.status === "done" ? '<div class="small edited-note">The candidates changed after this question was sent.</div>' : ""}${m.error ? `<div class="small">${esc(m.error)}</div>` : ""}${proseOf(m.text)}${props}</div>`;
  }).join("");
  body.innerHTML = (comments ? `<div class="small muted">Comments</div>${comments}<hr style="border:0;border-top:1px solid var(--outline-soft)">` : "") + (msgs || '<div class="ai-empty">' + icon("ai") + '<b>Talk through this passage</b><p>Ask a question or pick a suggestion below. Replies stay with this passage.</p></div>');
  body.scrollTop = follow ? body.scrollHeight : scrollTop;
  $$("[data-delc]", body).forEach((b) => (b.onclick = async () => { setCard(activeId, await api("DELETE", `/units/${activeId}/comments/${b.dataset.delc}`)); renderThread(); }));
  $$("[data-cancel]", body).forEach((b) => (b.onclick = () => api("POST", `/units/${activeId}/chat/${b.dataset.cancel}/cancel`)));
  $$("[data-retry]", body).forEach((b) => (b.onclick = async () => { await api("POST", `/units/${activeId}/chat/${b.dataset.retry}/retry`); thread = await api("GET", `/units/${activeId}/chat`); renderThread(); }));
  $$("[data-papply]", body).forEach((b) => (b.onclick = () => applyProposal(b)));
  $$("textarea[data-ptext]", body).forEach((t, i) => (t.oninput = () => debounce("pt" + i, () => { t.closest(".prop-card").querySelector(".read").innerHTML = diffHtml(wordDiff(C[activeId].proposed.text, t.value), "ins", env, view.hide); }, 180)));
}
function proposalHtml(m, p, i) {
  const c = C[activeId];
  return `<div class="prop-card" data-m="${m.id}" data-i="${i}"><div class="small muted">Proposal ${i + 1}${p.appliedTo ? ` · applied to ${p.appliedTo}` : ""} · highlights compare with the proposed wording</div>
    <textarea data-ptext>${esc(p.text)}</textarea><div class="read">${diffHtml(wordDiff(c.proposed.text, p.text), "ins", env, view.hide)}</div>
    <div class="btns">Apply to <button class="btn tonal sm" data-papply="original">Original</button><button class="btn tonal sm" data-papply="proposed">Proposed</button><button class="btn tonal sm" data-papply="custom">Custom final</button></div></div>`;
}
async function applyProposal(btn) {
  const card = btn.closest(".prop-card"); const text = card.querySelector("textarea").value; const target = btn.dataset.papply; const id = activeId;
  const go = async (force) => {
    try { const d = await api("POST", `/units/${id}/chat/${card.dataset.m}/proposal/${card.dataset.i}/apply`, { target, text, force }); setCard(id, d); thread = await api("GET", `/units/${id}/chat`); renderThread(); afterMutation(); toast(`Applied to the ${target} wording. The manuscript is unchanged until you apply decisions.`); }
    catch (e) { if (e.status === 409 && e.data?.stale) { if (confirm(e.message)) go(true); } else toast(e.message); }
  };
  go(false);
}

boot().catch((e) => { document.body.insertAdjacentHTML("afterbegin", `<div class="banner">Could not start: ${esc(e.message)}</div>`); });
