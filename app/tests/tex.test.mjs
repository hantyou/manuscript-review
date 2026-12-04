import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { walk, flatten, maskComments, sentenceRanges, extractMacros, hasMarkup, extractChangesAuthors, collectChangesAuthors, stripMathMeta, stripComments } from "../shared/tex.mjs";
import { renderTex } from "../public/tex-render.js";
import { wordDiff } from "../shared/worddiff.mjs";
import { applyEdits, replacementFor } from "../core/apply.mjs";
import { detectChangesPackage } from "../core/build.mjs";
import { scanProject } from "../core/scan.mjs";
import { buildArticle, extractTikz } from "../core/article.mjs";

const nodes = (s) => { const out = []; walk(s, (e) => e.type === "node" && out.push(e)); return out; };

test("finds replaced with nested braces, math, citations", () => {
  const s = String.raw`A \replaced{new $x_{i}^{2}$ \textbf{bold}~\cite{a,b}}{old \mbox{\cite{c}} $\{y\}$} B`;
  const n = nodes(s); assert.equal(n.length, 1);
  assert.equal(flatten(s, "new"), String.raw`A new $x_{i}^{2}$ \textbf{bold}~\cite{a,b} B`);
  assert.equal(flatten(s, "old"), String.raw`A old \mbox{\cite{c}} $\{y\}$ B`);
});

test("nested markup flattens without nested replaced in output", () => {
  const s = String.raw`\replaced{one \added{two} three}{one \deleted{zero} three}`;
  assert.equal(flatten(s, "new"), "one two three");
  assert.equal(flatten(s, "old"), "one zero three");
  assert.ok(!hasMarkup(flatten(s, "new")));
});

test("comments and escaped percent", () => {
  const s = String.raw`50\% % \added{hidden}
\added{shown}`;
  assert.equal(nodes(s).length, 1);
  assert.equal(maskComments(s).length, s.length);
});

test("comments never become wording", () => {
  const s = String.raw`A % note \added{hidden}
\replaced{new % inner note
text}{old} B.`;
  assert.equal(flatten(s, "new"), "A \nnew \ntext B.");
  assert.equal(flatten(s, "old"), "A \nold B.");
  assert.equal(stripComments(String.raw`50\% % comment`), String.raw`50\% `);
});

test("reading view omits LaTeX comments", () => {
  const html = renderTex("Visible.% A note\nNext sentence.");
  assert.ok(!html.includes("A note"));
  assert.ok(html.includes("Visible."));
  assert.ok(html.includes("Next sentence."));
});

test("macro definitions are not review units", () => {
  const s = String.raw`\DeclareRobustCommand{\added}[1]{\ifx{\color{g}#1}\fi}
\newcommand{\replaced}[2]{\deleted{#2}\added{#1}}
\def\deleted#1{}
Text \added{real}.`;
  const n = nodes(s); assert.equal(n.length, 1); assert.equal(s.slice(n[0].args[0][0], n[0].args[0][1]), "real");
});

test("unbalanced brace in comment does not break matching", () => {
  const s = String.raw`\replaced{a % } oops
b}{c}`;
  assert.equal(nodes(s).length, 1);
});

test("sentence ranges keep abbreviations and math together", () => {
  const r = sentenceRanges(String.raw`See Fig. 3 for $a.b$ results. Then we continue e.g. here. Last one.`);
  assert.equal(r.length, 3);
});

test("macro extraction skips presentation macros", () => {
  const m = extractMacros(String.raw`\newcommand{\vect}[1]{\mathbf{#1}} \newcommand{\hl}[1]{\colorbox{y}{#1}}`);
  assert.ok(m["\\vect"]); assert.equal(m["\\hl"], undefined);
});

test("word diff isolates a changed word and keeps whitespace neutral", () => {
  const ops = wordDiff("or its eight cells", "and its eight cells");
  assert.deepEqual(ops.filter((o) => o.t !== "eq").map((o) => [o.t, o.s]), [["del", "or"], ["ins", "and"]]);
});

test("applyEdits preserves CRLF and removes blank line on deletion", () => {
  const text = "a\r\nB \\added{x}\r\nc\r\n";
  const start = text.indexOf("\\added"), end = start + "\\added{x}".length;
  assert.equal(applyEdits(text, [{ start, end, text: "y\nz" }], "\r\n"), "a\r\nB y\r\nz\r\nc\r\n");
  const t2 = "a\r\n\\deleted{x}\r\nc\r\n"; const s2 = t2.indexOf("\\deleted");
  assert.equal(applyEdits(t2, [{ start: s2, end: s2 + 11, text: "" }], "\r\n"), "a\r\nc\r\n");
});

test("changes package optional author arguments are parsed and stripped", () => {
  const s = String.raw`A \added[id=alice]{new} B \deleted[id=bob]{old} C \replaced[id=carol,remark={note}]{new2}{old2} D`;
  const n = nodes(s); assert.equal(n.length, 3);
  assert.equal(flatten(s, "new"), "A new B C new2 D");
  assert.equal(flatten(s, "old"), "A B old C old2 D");
  assert.ok(hasMarkup(s));
});

test("changes package definition is skipped", () => {
  const s = String.raw`\definechangesauthor[name={Alice}, color=blue]{alice}
Text \added[id=alice]{real}.`;
  const n = nodes(s); assert.equal(n.length, 1);
  assert.ok(flatten(s, "new").endsWith("Text real."));
});

const unit = (original, proposed, importedOriginal = original) => ({
  decision: { choice: "proposed" },
  original: { versions: [{ text: original }], head: 0 },
  proposed: { versions: [{ text: proposed }], head: 0 },
  custom: { versions: [{ text: proposed }], head: 0 },
  imported: { original: importedOriginal },
});

test("tracked output uses changes package commands and author id", () => {
  const exact = { status: "exact", text: "old" };
  assert.equal(replacementFor(unit("old", "new"), "tracked", exact), "\\replaced{new}{old}");
  assert.equal(replacementFor(unit("old", "new"), "tracked", exact, "alice"), "\\replaced[id=alice]{new}{old}");
  assert.equal(replacementFor(unit("", "new", ""), "tracked", null, "alice"), "\\added[id=alice]{new}");
  assert.equal(replacementFor(unit("old", "", "old"), "tracked", null, "alice"), "\\deleted[id=alice]{old}");
  assert.equal(replacementFor(unit("old", "new"), "clean", exact, "alice"), "new");
});

test("clean builds detect the changes package", () => {
  const yes = { files: new Map([["main.tex", { text: "\\documentclass{article}\n\\usepackage[final]{changes}" }]]) };
  const no = { files: new Map([["main.tex", { text: "\\documentclass{article}" }]]) };
  assert.equal(detectChangesPackage(yes), true);
  assert.equal(detectChangesPackage(no), false);
});

test("changes authors are extracted from definechangesauthor", () => {
  const s = String.raw`\definechangesauthor[name={Alice}, color=blue]{alice}
\definechangesauthor[color=red]{bob}
\definechangesauthor[name={Alice}, color=blue]{alice}`;
  assert.deepEqual(extractChangesAuthors(s), [
    { id: "alice", name: "Alice", color: "blue" },
    { id: "bob", name: "", color: "red" },
  ]);
});

test("scan detects added, deleted and replaced markup as separate unit kinds", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mr-scan-"));
  try {
    await fs.writeFile(path.join(dir, "root.tex"), String.raw`\documentclass{article}
\begin{document}
\deleted{A removed sentence.}

\added{A new sentence.}

\replaced{New wording.}{Old wording.}
\end{document}
`);
    const scan = await scanProject(dir, "root.tex");
    assert.deepEqual(scan.units.map((u) => u.kind), ["delete", "add", "replace"]);
    const del = scan.units[0];
    assert.equal(del.orig, "A removed sentence.");
    assert.equal(del.prop, "");
    const block = buildArticle(scan).find((b) => (b.items || []).some((i) => i.t === "unit" && i.id === del.id));
    assert.equal(block.t, "para", "a deletion-only paragraph must stay in the reading flow");
    assert.ok(block.items.some((i) => i.t === "unit" && i.id === del.id));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("changes authors are collected across scanned files", () => {
  const scan = { files: new Map([
    ["main.tex", { text: String.raw`\definechangesauthor[name={Alice}]{alice}` }],
    ["extra.tex", { text: String.raw`\definechangesauthor[name={Bob}, color=green]{bob}` }],
  ]) };
  assert.deepEqual(collectChangesAuthors(scan).map((a) => a.id), ["alice", "bob"]);
});

test("math metadata is removed without touching the equation", () => {
  const src = String.raw`\label{equ:x} L_n=\min\left\{x,\,L_{\max}\right\}, \ifdogmtrackchanges\quad\fi`;
  assert.equal(stripMathMeta(src), String.raw` L_n=\min\left\{x,\,L_{\max}\right\}, \quad`);
  assert.equal(stripMathMeta(String.raw`a \iff b`), String.raw`a \iff b`, "\iff is a relation, not a conditional");
});

test("a paragraph that is only a display equation reads as math", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mr-math-"));
  try {
    await fs.writeFile(path.join(dir, "root.tex"), String.raw`\documentclass{article}
\begin{document}
\begin{equation}\label{equ:one}
y = Ax + n
\end{equation}
\end{document}
`);
    const scan = await scanProject(dir, "root.tex");
    const block = buildArticle(scan).find((b) => b.t === "para");
    assert.ok(block, "the equation must not be a read-only LaTeX block");
    assert.equal(block.math, true);
    assert.match(block.items[0].pieces[0].text, /\\begin\{equation\}/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("import-package includes are followed with their path", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mr-import-"));
  try {
    await fs.writeFile(path.join(dir, "main.tex"), String.raw`\documentclass{article}
\begin{document}
\includefrom{chapters/}{one}
\end{document}
`);
    await fs.mkdir(path.join(dir, "chapters", "includes"), { recursive: true });
    await fs.writeFile(path.join(dir, "chapters", "one.tex"), String.raw`\chapter{One}
The first chapter body.
\input{includes/two}
`);
    await fs.writeFile(path.join(dir, "chapters", "includes", "two.tex"), "Text from the nested include.\n");
    const scan = await scanProject(dir, "main.tex");
    assert.deepEqual(scan.order, ["main.tex", "chapters/one.tex", "chapters/includes/two.tex"]);
    assert.equal(scan.headings[0].title, "One");
    const text = buildArticle(scan).filter((b) => b.t === "para")
      .flatMap((b) => b.items).filter((i) => i.t === "text")
      .flatMap((i) => i.pieces).map((p) => p.text).join(" ");
    assert.match(text, /first chapter body/);
    assert.match(text, /nested include/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("the import family reports its prefix and sub-file flag", () => {
  const evs = []; walk(String.raw`\includefrom{sections/}{intro}\subimport{figs/}{plot}\import*{x/}{y}`, (e) => evs.push(e));
  assert.deepEqual(evs.map((e) => [e.prefix, e.name, e.sub]), [["sections/", "intro", false], ["figs/", "plot", true], ["x/", "y", false]]);
});

test("headings carry book chapter and section numbers", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mr-numbers-"));
  try {
    await fs.writeFile(path.join(dir, "main.tex"), String.raw`\documentclass{book}
\begin{document}
\frontmatter
\chapter*{Preface}
\mainmatter
\chapter{One}
\section{First}
\subsection{Detail}
\subsubsection{Too deep}
\section*{Unnumbered}
\appendix
\chapter{Extra}
\section{Proof}
\end{document}
`);
    const scan = await scanProject(dir, "main.tex");
    const num = Object.fromEntries(scan.headings.map((h) => [h.title, h.number]));
    assert.equal(num.Preface, "");
    assert.equal(num.One, "1");
    assert.equal(num.First, "1.1");
    assert.equal(num.Detail, "1.1.1");
    assert.equal(num["Too deep"], "", "book secnumdepth 2 leaves subsubsections unnumbered");
    assert.equal(num.Unnumbered, "");
    assert.equal(num.Extra, "A");
    assert.equal(num.Proof, "A.1");
    const block = buildArticle(scan).find((b) => b.t === "heading" && b.title === "One");
    assert.equal(block.number, "1");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("headings carry IEEEtran section numbers and appendix letters", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mr-ieee-numbers-"));
  try {
    await fs.writeFile(path.join(dir, "main.tex"), String.raw`\documentclass[journal]{IEEEtran}
\begin{document}
\section{Introduction}
\subsection{Setup}
\subsubsection{Detail}
\section{Model}
\appendices
\section{Proofs}
\subsection{Lemma}
\end{document}
`);
    const scan = await scanProject(dir, "main.tex");
    const num = Object.fromEntries(scan.headings.map((h) => [h.title, h.number]));
    assert.equal(num.Introduction, "I");
    assert.equal(num.Setup, "I-A");
    assert.equal(num.Detail, "I-A1");
    assert.equal(num.Model, "II");
    assert.equal(num.Proofs, "A");
    assert.equal(num.Lemma, "A-A");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("TikZ blocks keep their picture and local colors", () => {
  const raw = String.raw`\begin{figure}
\definecolor{pfRule}{HTML}{9AA3AA}
\centering
\begin{tikzpicture}[box/.style={draw=pfRule}]
\node[box] {A};
\end{tikzpicture}
\caption{A box.}
\end{figure}`;
  const t = extractTikz(raw);
  assert.ok(t);
  assert.match(t.tex, /\\definecolor\{pfRule\}/);
  assert.match(t.tex, /\\begin\{tikzpicture\}/);
  assert.match(t.tex, /\\end\{tikzpicture\}/);
  assert.equal(t.key.length, 40);
  assert.equal(extractTikz("plain prose"), null);
});

test("TikZ figures survive leading comments and inner blank lines", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mr-tikz-"));
  try {
    await fs.writeFile(path.join(dir, "root.tex"), String.raw`\documentclass{article}
\begin{document}
\input{fig}
\end{document}
`);
    await fs.writeFile(path.join(dir, "fig.tex"), String.raw`% A commented header.
% More context.

\begin{figure}
\definecolor{rule}{HTML}{999999}
\centering
\begin{tikzpicture}[box/.style={draw=rule}]

\node[box] {A};

\end{tikzpicture}
\caption{A box.}
\end{figure}
`);
    const scan = await scanProject(dir, "root.tex");
    const block = buildArticle(scan).find((b) => b.tikz);
    assert.ok(block, "the whole figure must be one aux block");
    assert.equal(block.t, "aux");
    assert.equal(block.tikz.key.length, 40);
    assert.match(block.tikzSrc, /\\end\{tikzpicture\}/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("the stylesheet does not target KaTeX's internal .base spans", async () => {
  const css = await fs.readFile(new URL("../public/styles.css", import.meta.url), "utf8");
  assert.ok(!/(^|\n)\.base\s*\{/.test(css), "a bare .base rule would box every equation");
  assert.ok(/details\.base\s*\{/.test(css));
});

test("markup inside a section heading is found and flattened", () => {
  const s = String.raw`\subsection{\replaced{New title}{Old title}}\label{x}`;
  const n = nodes(s); assert.equal(n.length, 1);
  assert.equal(flatten(s, "new"), String.raw`\subsection{New title}\label{x}`);
  assert.equal(flatten(s, "old"), String.raw`\subsection{Old title}\label{x}`);
});

test("a changed heading keeps the unit in its heading block", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mr-heading-"));
  try {
    await fs.writeFile(path.join(dir, "root.tex"), String.raw`\documentclass{article}
\begin{document}
\section{Introduction}
\subsection{\replaced{System and linear measurement model}{Sparsity-aware DOGM problem}}\label{subsec:dogm}
The section text stays.
\end{document}
`);
    const scan = await scanProject(dir, "root.tex");
    assert.equal(scan.units.length, 1);
    const u = scan.units[0];
    assert.equal(u.kind, "replace");
    assert.equal(u.orig, "Sparsity-aware DOGM problem");
    assert.equal(u.prop, "System and linear measurement model");
    assert.equal(scan.headings[u.heading].title, "System and linear measurement model");
    const blocks = buildArticle(scan);
    const block = blocks.find((b) => b.t === "heading" && b.idx === u.heading);
    assert.ok(block, "the heading must stay a heading block");
    assert.deepEqual(block.units, [u.id]);
    assert.ok(block.items.some((i) => i.t === "unit" && i.id === u.id));
    assert.ok(!blocks.some((b) => b.t === "para" && (b.items || []).some((i) => i.t === "unit" && i.id === u.id)), "the unit must not be duplicated in a paragraph");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a table after a lead-in sentence becomes a read-only table block", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mr-table-"));
  try {
    await fs.writeFile(path.join(dir, "root.tex"), String.raw`\documentclass{article}
\begin{document}
Table~\ref{tab:x} summarizes these combinations.
\begin{table}[!t]
\caption{Method names.}
\begin{tabularx}{\linewidth}{@{}lX@{}}
\toprule
A & B \\
\bottomrule
\end{tabularx}
\end{table}
After the table.
\end{document}
`);
    const scan = await scanProject(dir, "root.tex");
    const blocks = buildArticle(scan);
    const table = blocks.find((b) => b.t === "aux" && b.kind === "Table" && b.file === "root.tex");
    assert.ok(table, "the table is a read-only table block");
    assert.equal(table.caption, "Method names.");
    assert.match(table.src, /tabularx/);
    const leaks = blocks.filter((b) => b.t === "para" && (b.items || []).some((i) => i.t === "text" && (i.pieces || []).some((p) => /\\begin\{table\}/.test(p.text))));
    assert.equal(leaks.length, 0, "the table source does not flow as prose");
    const lead = blocks.find((b) => b.t === "para" && (b.items || []).some((i) => i.t === "text" && (i.pieces || []).some((p) => /summarizes these combinations/.test(p.text))));
    assert.ok(lead, "the lead-in sentence stays in prose");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("sentence ranges keep a displayed equation with a period together", () => {
  const src = String.raw`Predictions,\begin{equation}x=a.\end{equation} Next sentence.`;
  const r = sentenceRanges(src);
  assert.equal(r.length, 1, "the period inside the equation must not end the sentence");
  assert.match(src.slice(...r[0]), /\\end\{equation\}/);
});
