# Progress

## 2026-12-03 — Heading numbers in the outline

- Requested on the dissertation and IEEE papers: the outline listed only titles, so chapters and sections could not be located by their printed numbers. Reported with the dissertation outline (`Introduction`, `Motivation`, …).
- `scanProject` now numbers each heading while it walks the sources: per-level counters and resets, starred headings skipped, `\frontmatter` / `\mainmatter` / `\backmatter` honoured, `\appendix` / `\appendices` switching to letters, and `secnumdepth` applied. Class defaults are read from `\documentclass`: book-like 2, article-like 3, IEEEtran 4 (3 for technote and compsoc conference). `\setcounter{secnumdepth}` and direct counter changes are followed.
- Formatting follows the class: book `1`, `1.1`, `1.1.1`; IEEEtran `I`, `II-A`, `II-A1`, appendix `A`, `A-A`; compsoc keeps Arabic `1.1`. Numbers come from the source, so they show before a compile; a stale `.toc` is not used.
- The heading number travels through `buildArticle` and `/api/article` to both surfaces: the outline prefixes it in the primary color, and the article prints it before the heading title. Headings without a number keep their previous layout.
- Verified against the dissertation (128 headings: chapters 1–6, sections `3.4.4`, unnumbered subsubsections because book `secnumdepth` is 2) and `Papers/JVer_DOGM` (36 headings: `I`–`VI`, `II-A`, `III-C1a`, appendix `A`, `A-A`), matching `main.toc` and `root.aux` respectively. New book and IEEEtran tests; 63 tests and `npm run check` pass. Version 0.1.23; packaged and installed locally.

## 2026-12-03 — Dissertation opened with no body text

- Reported on `Personal/Peiyuan-PhD-dissertation`: the article showed only four read-only blocks and no prose. Its `main.tex` includes every chapter with `\includefrom{chapter/}{file}` from the `import` package, and `walk` only recognised `\input` and `\include`, so `scanProject` never left `main.tex`: 1 file, 0 headings, 0 equations.
- `walk` now reports `\includefrom`, `\subincludefrom`, `\import`, `\subimport`, `\inputfrom` and `\subinputfrom` as include events with their path prefix; `sub*` resolves against the including file. `scanProject` resolves an imported file against the current base directory, then makes the imported file's folder the base for its own relative `\input` calls, matching the `import` package. A plain `\input` still resolves against the project root.
- The dissertation now scans 28 files with 128 headings, 97 equations and 462 KB of article JSON (702 blocks: 458 paragraphs, 128 headings, 116 figure/table disclosures). No `\includefrom` or raw `\input` remains in prose, and the chapter figures under `chapter_work_2/includes/` are found.
- New regression test in `app/tests/tex.test.mjs` covers `\includefrom` plus a nested `\input` against the imported folder, and the event shape of the import family. 61 tests and `npm run check` pass. Version 0.1.22; packaged and installed locally, so the VS Code window needs **Developer: Reload Window** before reopening the paper.

## 2026-12-01 — The panel rebuilding the article on every wake-up

- Reported while reviewing `Papers/JVer_DOGM-nuscenes-preview`: every click in the panel paused for a moment, and the panel got worse while `root.tex` was edited or compiled.
- The panel's webview held 45–62% of one core while nothing on screen moved. The article had three TikZ placeholders at y ≈ 9263, 12145 and 16080 in a 40 618 px document, none within the intersection observer's 600 px margin, yet `tikz-shimmer` was attached to `.tikz-frame:not(.ready):not(.failed)` and started when the article rendered. An animated `background-position` is painted on the main thread and invalidates the article layer, so a placeholder that is still far off screen costs more than a visible one. Measured in headless Chrome on the same page: 52.8% of a core as shipped, 0.3% with the animations paused and 1.1% with animations removed by CSS. The shimmer now matches `[data-loading]`, the flag `loadTikz` already sets when the observer asks for a figure.
- The clicks and the compile had a second cause: every `scan` event ran `loadProject()` + `loadArticle()`, and `loadArticle` rebuilt all 26 010 nodes and re-typeset 534 formulas whether or not anything had changed. A compile rewrites `root.aux` once per pdflatex pass and autosave fires per keystroke, so a save or a build became a burst of full rebuilds. `loadArticle` now fingerprints the article together with the macros, labels and citations it renders and returns early when they match; `reReadSources` keeps the active card and the AI thread when the article did not change.
- A burst of events used to queue one re-read per event through `reloadChain`. `reloadSources` now folds everything that arrives during a re-read into one trailing re-read, so a compile produces at most two rebuilds instead of one per `.aux` write.
- `fillCard` rebuilt both wordings with KaTeX on every decision, which is the pause when clicking **Use proposed**. The compare columns are now reused while their text and the view flags are unchanged; only the chosen class and pill are updated in place.
- A timing probe inside the running webview showed where the remaining 10.8 s of long tasks in two minutes went: `reReadSources` 15 calls / 4.7 s (max 822 ms), `setActive` 18 / 2.4 s (max 717 ms), `updateSpy` 13 / 0.9 s (max 406 ms), with input delays up to 226 ms. Three of those did no useful work per event.
- `reReadSources` no longer calls `setActive` for an unchanged card: the card state is already in `C`, and the call re-fetched the chat and rendered the thread twice. It now refreshes the highlight and the AI header only. `setActive` itself renders the thread once, after the chat fetch, instead of clearing it first.
- `updateSpy` now runs from `requestIdleCallback` (500 ms timeout) instead of inline after a rebuild and after every scroll tick. Its rect reads forced a full layout of the 26k-node article, which is the 400 ms spike right after a re-read.
- A second probe round on the same machine: long tasks 50 → 45 (max 696 → 407 ms), `reReadSources` 15 / 4.7 s → 18 / 3.0 s (max 822 → 334 ms), `setActive` 18 / 2.4 s → 2 / 0.73 s, `updateSpy` 13 / 0.9 s → 4 / 0.44 s. What was left was one rebuild per event, and each rebuild is 260–285 ms (script 155, layout 80, style 45) because the DOM is rebuilt whole.
- `content-visibility: auto` was measured as the only lever on that layout cost (rebuild 285 → 119 ms, layout 85 → 18 ms) but it was not taken: an off-screen block then reports a placeholder height, so `scrollIntoView` on card 12 landed at 2093 px instead of the viewport, and the outline spy reads those same rects.
- Auto re-reads now wait for a 600 ms quiet period (at most 2 s behind the file), so autosave bursts and the `.aux` writes of a compile collapse into one rebuild. Forced re-reads from **Reload the latest source files** stay immediate.
- A four-way read-only review of the panel then found the compile path: `watch.mjs` already had the two lists (`changed` for `.tex`, `moved` for `.bib`/`.aux`) and threw the distinction away at the `rescan` call. A latexmk run rewrites the main `.aux` two to four times, so every pass cost a 21–30 ms `scanProject`, a 5 ms bib/label parse, a 35–50 ms `buildArticle`, a 206–268 KB fetch and a full DOM rebuild, for page numbers that `\ref` does not show. `watchSources` now sends an `.aux`-only change to `Session.relabelFromAux`, which re-reads the labels and broadcasts only when one of them differs; `.bib` keeps the rescan. New test in `sync.test.mjs`.
- The same review also found, and this commit does not change: `renderDoc` has no block identity (editing one `.tex` paragraph makes 140 of 212 blocks look changed because `fileSha` is per file), `/api/article` is fetched before the client asks whether anything changed, and `buildArticle` runs synchronously on the extension host for every request. Those are the next lever, tracked here so the numbers are not re-derived.
- Resizing the window was still clearly laggy, and there is no resize handler in the panel, so it was pure layout: a width change re-breaks every line of the 40k px document. Measured in headless Chrome over an 18-step drag, 1200 → 843 px, forcing layout after each step: **920 ms of main-thread work, 40–50 ms per step**.
- `content-visibility: auto` on the block level cuts that to 118 ms (86 %), but it was already rejected for steady state because off-screen blocks then report placeholder heights and `scrollIntoView` lands wrong. Scoped to the drag it is safe: `html.resizing` applies it to `#doc > .para/.h-wrap/.aux/.tikz-block`, a resize handler sets the class and clears it 160 ms after the last event, and the settle re-runs the outline spy. Measured: **277–364 ms for the same drag, 11–20 ms per step**, with the occasional 35–41 ms step where a media query switches the grid.
- Kept out of this fix: `.katex-mathml { display: none }` would have given another 23 % on resize, but MathML is the accessible copy of each formula.
- New `app/tests/panel.test.mjs` pins the animated rule to the load flag. Version 0.1.21; `npm run check` and the new test pass, and the suite still reports the failures this Windows checkout had before the change (a worktree tag on a submodule-style `.git` file, and intermittently the timing-sensitive `watchSources` stop test).

## 2026-12-01 — A review per Git worktree

- Reported when opening `Papers/JVer_DOGM-nuscenes-preview` from VS Code: `Project jver-dogm-bd5862f8 is already bound to Papers/JVer_DOGM`, although the two folders are separate checkouts. Identity was `sha1(root commit : main file : instance)`; a linked worktree shares the root commit and both use `root.tex`, so the folders collided by design. The suggested `--rebind` and `--instance` exist only in `app/cli.mjs`, so the panel offered no way out.
- `resolveProject` now adds the linked worktree's Git directory name (`worktrees/<name>`) to the hash. New `worktreeTag` in `app/core/git.mjs` compares `--absolute-git-dir` with `--git-common-dir`, so a submodule (also a `.git` file) and a plain clone stay untouched. The main folder keeps `jver-dogm-bd5862f8`; the preview worktree gets `jver-dogm-nuscenes-preview-a27ecfd7` and a fresh state directory.
- Folder paths are canonicalised with `fs.realpath` before the identity, registry and conflict checks, so `/home/pzhai/Documents/docu/...` and `/home/pzhai/docu/...` no longer look like two copies of the paper.
- New `app/tests/identity.test.mjs`: worktree vs. main folder, symlinked spelling, and a submodule-style separate git dir. 57 tests and `npm run check` pass. Version 0.1.20; packaged and installed locally.

## 2026-11-30 — Manual reload while a card is being edited

- Reported: a pending card was open in edit mode when the file changed outside the tool, including the sentence being edited. The watcher did rescan, but `reloadSources` deliberately deferred the panel re-read while `openEd` was non-empty; the notice had no action, and the top-bar **Update all from source** button only appears after a re-read. The new wording could therefore stay invisible for as long as the editor stayed open.
- Added a **Reload the latest source files** icon button (refresh) to the top bar. It flushes open textareas (serialised per candidate so a debounced save cannot race a stale base version), calls `POST /api/sync`, and forces the re-read even with an editor open. The editor stays open on the same card and the draft is kept; if the card reports a source change, the toast offers **Use file wording**.
- The waiting notice and the external-change banner now carry **Reload now**; the old `rescan` action is gone. Re-reads are serialised through a promise chain so a scan arriving mid-reload cannot interleave two `loadProject`/`loadArticle` pairs.
- New test: an edited draft survives a rescan, `takeSourceAll` replaces it with the file wording, and the draft is still an undo step. 54 tests and `npm run check` pass. Version 0.1.19; packaged and installed locally.

## 2026-11-27 — Tables after a lead-in sentence

- Reported with `Table I summarizes these combinations. \begin{table}...` (`Papers/JVer_DOGM/root.tex:421`): the table was in the same paragraph as its lead-in sentence, so `buildArticle` saw a prose block and rendered the whole `tabularx` source as body text.
- `buildArticle` now cuts at the boundaries of the outermost structural environment (figure, table, algorithm, center, …), keeping nested `tabular`/`algorithmic` inside the outer block. The same pass keeps display equations as their own blocks (0.1.17).
- `tabularx` and `longtable` are now structural environments and are detected as tables; the caption and source appear in the existing read-only disclosure.
- A short lead-in sentence now stays prose instead of falling into the <5-word LaTeX-fragment heuristic.
- New regression test in `app/tests/tex.test.mjs`; the real paper now has 5 table blocks (including the previously leaking one) and 0 prose blocks with structural source. 53 tests and `npm run check` pass. Version 0.1.18; packaged and installed locally.

## 2026-11-27 — Review display equations as one block

- Reported: equation review in the body is not covered by `\added` / `\deleted` / `\replaced` — those commands cannot wrap an `equation`/`align` environment, so changed equations were only read-only math. The paper's current revision adds and changes many equations outside the tracked prose.
- Hovering a display equation in the article now shows **Review this equation**; it creates one card for the whole environment. If the Git baseline has an equation with the same `\label`, the baseline text fills the **Baseline equation** side; a labelled equation absent from the baseline is treated as an addition.
- The card renders both sides with KaTeX (no word-level markup inside math), and applying replaces the whole environment. `replacementFor` writes equations as clean text in both modes because `\replaced{...}{...}` is invalid around display math; the apply preview says so when an equation patch is present.
- Reviewed equations are re-located by `\label`, so editing the body keeps the same card. `syncUnits` keeps **Applied** only while the file still contains the applied wording; a later edit clears it and reports the new source, while the baseline side stays available.
- New `app/tests/equations.test.mjs`: equation scanning (comments, `\[`, `$$`, `\\[`), an unlabelled equation kept in review by its surrounding context, plus a Git-baseline session that adds, decides, applies in tracked mode, and reopens on a later edit. 52 tests and `npm run check` pass. Version 0.1.17; packaged and installed locally.

## 2026-11-27 — Instant source sync after a save

- Reported: after saving `root.tex`, the panel could take noticeably longer than the documented ~2 s to report a source change. The server-side watcher was healthy (hash check ~2 ms, rescan ~36 ms on `Papers/JVer_DOGM`); the delay came from waiting for the next 1.5 s tick and from the client silently deferring the reload while a card edit or dialog is open.
- Added `POST /api/sync`, which runs `watchSources.tick()` on demand. It still hashes first, so a save that changed nothing stays quiet. The VS Code panel calls it after `onDidSaveTextDocument` for `.tex/.bib/.aux` files in the paper, and also listens to a file-system watcher for `.tex/.bib` (generated `.aux` files stay on the poll, so a running `latexmk` does not churn the panel). The 1.5 s poll remains the fallback for other editors, network drives and lost events.
- The client now shows the change notice immediately; if a card edit or modal is open it shows a persistent banner saying the re-read will happen when that closes, instead of staying silent. Also fixed a reload race where a scan event arriving during an in-flight reload was dropped.
- New endpoint test in `app/tests/sync.test.mjs`; 49 tests and `npm run check` pass. Version 0.1.16; packaged and installed locally.

## 2026-11-27 — Tracked changes in section headings

- Reported on `Papers/JVer_DOGM/root.tex:159`: `\subsection{\replaced{System and linear measurement model}{Sparsity-aware DOGM problem}}` showed only the new title and produced no review card. The walker skipped the whole heading argument, so the nested markup was never a unit.
- `walk()` now reports markup nested inside a sectioning command (and keeps `titleRange`), so the heading title diff is scanned, matched against the Git baseline and can be decided/applied like any other unit. Applying rewrites only the `\replaced{...}{...}` part and leaves `\subsection{...}\label{...}` intact.
- `buildArticle` places those units in the heading block instead of dropping them; Compare renders a card directly under the heading, **Read result** uses the decision text, and the outline counts the heading's own change.
- Added two tests (nested heading flattening, heading unit kept in its heading block); 48 tests and `npm run check` pass. Version 0.1.15; packaged and installed locally.
- This commit also includes the previously uncommitted 0.1.13/0.1.14 responsive top-bar work.

## 2026-11-26 — Responsive top bar

- Fixed the review toolbar cropping control labels in narrow windows (`Read resu…`, `Apply reviewed changes` cut off). The app bar now wraps to extra rows and every control keeps its intrinsic width; the paper title truncates first and secondary controls (progress, reading-mode chips, saved time) hide at narrower widths. Apply and the AI toggle move together so no lone icon is left on a line.
- Overlay panels follow the measured bar height via a `ResizeObserver` that updates `--appbar`, so the outline drawer and AI panel stay below the toolbar when it wraps.
- Fixed the drawer's **Previous** / **Next pending** row clipping; it no longer shrinks below its labels.
- Compact mode requested by the author: at widths up to 1000 px **Compare** and **Read result** become icons (side-by-side comparison and open book); at 860 px and below **Apply reviewed changes** becomes a filled double-check button. Labels reappear when space allows; `title` tooltips and `aria-label`s preserve the accessible names.
- Verified in Chrome at 360, 480, 700, 800, 900, 1000, 1100, 1280, 1400 and 1500 px: labels stay intact or collapse to icons, one row whenever it fits, otherwise a right-aligned action row. 46 tests and `npm run check` pass.
- Version 0.1.14; packaged and installed locally with `code --install-extension`. Reload the VS Code window to pick it up.

## 2026-11-25 — Wider article column

- Raised the reading/comparison column cap in `app/public/styles.css` from `max-width: 980px` to `1200px` so the review screen uses more of a wide editor window; the 1000px breakpoint still drops the drawer and collapses cards to one column.
- Also patched the locally installed 0.1.12 copy under `~/.vscode/extensions` for immediate use (reload the VS Code window). Not version-bumped or repackaged; the source change is what the next package will ship.

## 2026-11-11 — VS Code: spawn EINVAL when opening the panel

- Fixed the review panel failing with `Could not start: spawn EINVAL` on Windows in the VS Code extension host. npm-installed agent CLIs resolve to `.cmd` shims, and Node throws `EINVAL` synchronously when such a shim is spawned without a shell (CVE-2024-27980). The `exec` helper now passes `shell: true` for `.cmd`/`.bat` and converts a synchronous throw into a failed probe, so agent detection can no longer abort `GET /agents`; `startRun` uses the same rule.
- 44 tests pass (`sync.test.mjs` needed a rerun for one pre-existing timing flake) and `npm run check` is clean. Also patched the locally installed 0.1.10 copy under `~/.vscode/extensions`; reload the VS Code window to pick it up.

## 2026-11-11 — Stale applied state on duplicate units

- Reported against `Papers/JVer_DOGM/root.tex:545`: a card showed **Applied** with disabled actions while `\replaced{0}{1}` was still in the source. A clean apply had cleaned three other identical occurrence units; when those disappeared, the surviving occurrence was rescanned as `u_80ae308142` and `syncUnits` matched it by ID to the applied state, so `statusOf` kept returning applied.
- `syncUnits` now clears `applied` when a fresh scan still finds a unit that was applied in clean mode (tracked applies legitimately remain in the source). Manual units are left alone. Added two regression tests; 46 tests pass and `npm run check` is clean.
- Not packaged or version-bumped; restart the local server/extension to load the fix. Next: verify the affected card reopens as pending or decided after reload.

## 2026-11-10 — Save reading-view improvements

- Prepared the existing math/TikZ rendering and comment-handling changes,
  documentation, tests and version 0.1.12 for the author-requested commit and
  push on `main`. Reran all 44 tests and `npm run check`; both pass, and
  `git diff --check` is clean. No release tag or Marketplace publish requested.
  Next: continue testing the reading view against manuscript sources.

## 2026-11-10 — Comments stay out of the reading view

- LaTeX comments were rendered as grey text in article paragraphs (for example the commented-out PSI remark after `root.tex:340`), because `renderTex` emitted a `tex-comment` span. It now skips from `%` to the line end, so comments never reach the reading view, cards, diffs or AI passages.
- `flatten` now removes comments from its result (escaped `\%` is preserved), so a comment inside `\replaced{...}` or another markup argument can no longer become wording or part of an applied patch. `flatten` without markup also strips them.
- Added two regression tests (44 total) and `npm run check` is clean. Version 0.1.12 packaged as `manuscript-review-0.1.12.vsix` and installed locally.

## 2026-11-10 — Natural math and TikZ display

- Fixed equations that fell back to raw source: `\label`, TeX conditional switches and tracked-change macros are resolved before KaTeX, and display-only paragraphs now read as math instead of read-only LaTeX blocks. Wide equations scroll inside the article.
- Added a TikZ pipeline: `app/core/tikz.mjs` wraps the picture in `standalone` with the paper's own preamble, compiles with `pdflatex` (or `lualatex`), converts to SVG with `pdftocairo`/`dvisvgm`, and caches by content hash. The server exposes `GET /api/tikz/<key>.svg`; the UI reserves the SVG aspect ratio, loads near the viewport, and fades the figure in over a skeleton. Captions are typeset with KaTeX and the LaTeX source sits behind a disclosure.
- Blank lines inside figures, tables and TikZ pictures no longer split them into several auxiliary blocks, and leading comments no longer hide a figure from the auxiliary-block path. Commented-out caption text is excluded.
- Inline math is no longer drawn inside a box: the baseline detail rule now targets `details.base` instead of KaTeX's internal `span.base`. KaTeX fonts are preloaded so math settles without a visible swap.
- `sentenceRanges` no longer ends a sentence at a period inside a display equation, which had split `\begin{equation}` from `\end{equation}` and exposed the source plus a `\label` anchor. Labels are now invisible in the reading view. The article view also merges a split display equation with its trailing `\end{...}` piece, so a panel reload fixes the view even while an older backend process is still running.
- 42 tests pass and `npm run check` is clean. Version 0.1.11 packaged and installed locally as `manuscript-review-0.1.11.vsix`.

## 2026-11-10 — Deleted wording stays visible

- Reproduced the report against `Papers/JVer_DOGM/root.tex:282`: the `\deleted` sentence was scanned and shown in an expanded Compare card, but the inline/collapsed and **Read result** views fell back to "(removed)" because a deletion has no proposed text. Inline units now render the removed wording struck through (new `.u-gone` style, still following the Plain toggle's background rule) with a tooltip, so all three change types stay visible.
- Fixed IEEEtran reference numbers: `\newlabel` values wrapped as `\mbox  {III-B}` were truncated by the old aux regex and printed literally. Labels are now read with brace-depth matching, and `renderTex` unwraps `\mbox {…}`; the deletion example reads "Section III-B".
- Added a scan/article regression test covering `\added`, `\deleted` and `\replaced` as separate unit kinds and a deletion-only paragraph staying in the reading flow. 36 tests pass; `npm run check` is clean.
- Version 0.1.10. Packaged and installed locally. Committed, pushed and tagged; the release workflow produced [v0.1.10](https://github.com/hantyou/manuscript-review/releases/tag/v0.1.10) with `manuscript-review.vsix` attached. The Marketplace step still skips because `VSCE_PAT` is missing; run `npx @vscode/vsce login hantyou` with a Marketplace PAT, then `npm run publish`.

## 2026-11-10 — Bulk source refresh

- Added **Update all from source (N)** to the top bar. It appears only when at least one card is marked source changed, and copies the current file wording into every such card through the new `Session.takeSourceAll()` and `POST /api/units/take-source-all`.
- The single-card **Source changed. Use it** path is unchanged. The button count refreshes after loads, rescans and individual source updates.
- New test in `app/tests/sync.test.mjs` updates two `\replaced` units after an external save and confirms a second click has nothing to do; 35 tests pass and `npm run check` is clean.
- Version 0.1.9. Packaged, installed locally, committed and pushed. Tag `v0.1.9` produced the GitHub release [v0.1.9](https://github.com/hantyou/manuscript-review/releases/tag/v0.1.9) with `manuscript-review.vsix` attached; the release workflow's Marketplace step skipped because `VSCE_PAT` is still missing in the repo secrets. For the Marketplace, run `npx @vscode/vsce login hantyou` with a Marketplace PAT, then `npm run publish`.

## 2026-11-09 — Automatic source sync

- Added `app/core/watch.mjs`: a hash-based poller (1.5 s) around `session.externalChanges()` that rescans when a scanned `.tex` file or a referenced `.bib` / main `.aux` changes. It starts and stops with the local server, so the VS Code panel and the browser UI use the same path. The first look is only a baseline, so opening a paper never triggers a spurious reload.
- `Session.rescan(first, info)` now tags the existing `scan` event (`auto`, `files`); the watcher is held off by a `writing` guard that stays up through the post-apply/undo rescan, so the tool never races its own writes. The client (`app/public/app.js`) reloads project + article + active card on `scan` events with `auto`, keeps the current card, defers while a card edit or dialog is open, and notes at most one update per 4 s.
- Tests: new `app/tests/sync.test.mjs` (5 tests: change/no-change, write guard, bib/aux detection, timer start/stop, real session + external save), 34 in total, all passing. Live wiring check against the real HTTP server: an external save produced `{"type":"scan","auto":true,"files":["root.tex"]}` after ~1.5 s and `/api/article` returned the new text.
- Packaged and installed 0.1.8 locally. Version 0.1.7 was committed, pushed, and released on GitHub with the VSIX; the Marketplace publish was skipped by CI because the repo has no `VSCE_PAT` secret, so 0.1.7 is still not on the Marketplace.

## 2026-11-09 — OpenCode adapter

- Added an `opencode` entry to `ADAPTERS` in `app/core/agents.mjs`: `opencode run --format json --agent plan --dir <scratch>` with the prompt on stdin, plus `OPENCODE_PERMISSION={"*":"deny"}`, `OPENCODE_DISABLE_PROJECT_CONFIG=1` and `OPENCODE_DB=:memory:`. The parser reads the JSONL events (`text`, `error`, `step_finish`); cancellation, timeouts and error reporting reuse the existing runner, which now accepts an adapter `env`.
- Detection runs `--version`, `auth list` (credential count), `models` (dropdown, grouped by provider in `app/public/app.js`) and `debug config` (the configured default model, for the Default entry's label). No sign-in is still usable when free models are listed.
- Verified against OpenCode 1.19.5 here: a live synthetic session run returned a proposal that applied to the custom candidate, manuscript untouched, scratch folder left empty, ~12 s. The error path (unreachable default model) surfaces the API message. 29 tests pass, 14 of them new in `app/tests/agents.test.mjs` (args, permissions, event parsing, detection, and stdin/cancel/timeout/error through a stand-in CLI on PATH); `npm run check` is clean.
- Known limits: 1.19.5 `step_finish` carries no provider/model, so the message header shows the model you picked; a reply arrives as whole text parts rather than token by token; with no model chosen, OpenCode's own default is used, and on this machine that default is a stopped local Ollama, which retries for ~70 s before failing.
- Packaged and installed 0.1.7 locally. Marketplace publishing still needs refreshed publisher credentials; nothing has been published to the Marketplace.

## 2026-11-09 — AI panel layout

- Reduced crowding by moving agent/model settings and prompt suggestions into dismissible menus, collapsing passage details, and keeping a compact composer below a larger conversation area.
- Added passage-specific drafts for the current session, Ctrl/Cmd+Enter, duplicate-submit protection, and guards against showing another passage's replies after switching cards.
- Verified the shared browser/webview UI in Chrome at desktop and narrow sizes in light/dark themes, including model selection, suggestions, drafts, send failures, comments, and missing agents. Syntax checks and the existing test suite pass.
- Packaged and installed 0.1.6 locally, including the earlier toolbar/status-bar icons. Reload VS Code to use it. Marketplace publishing still needs refreshed publisher credentials; no Marketplace update has been published.
