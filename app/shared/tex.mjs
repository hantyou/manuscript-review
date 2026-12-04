// Source-aware LaTeX helpers shared by the server and the browser.
// No Node imports here: this file is also served to the page.
//
// Nothing in this file uses a regular expression to find macro arguments. It
// masks comments, skips escaped characters, and matches braces by depth.

const DEF_COMMANDS = new Set([
  "newcommand", "renewcommand", "providecommand", "DeclareRobustCommand",
  "NewDocumentCommand", "RenewDocumentCommand", "ProvideDocumentCommand",
  "DeclareDocumentCommand", "newenvironment", "renewenvironment",
  "def", "gdef", "edef", "xdef", "pdfstringdefDisableCommands",
  "DeclareMathOperator", "newtheorem", "newif", "AtBeginDocument",
  "definechangesauthor",
]);
const MARKUP = { added: 1, deleted: 1, replaced: 2 };
const HEADINGS = { part: 0, chapter: 0, section: 1, subsection: 2, subsubsection: 3, paragraph: 4 };
const INCLUDES = new Set(["input", "include"]);
// The import package takes a path and a file: \includefrom{dir/}{file}. The
// sub* variants resolve the path against the including file's directory.
const IMPORTS = new Set(["import", "subimport", "includefrom", "subincludefrom", "inputfrom", "subinputfrom"]);

/** Replace comment text by spaces (same length), so offsets stay valid. */
export function maskComments(src) {
  const out = src.split("");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") { i++; continue; }
    if (c === "%") {
      while (i < src.length && src[i] !== "\n") { if (src[i] !== "\r") out[i] = " "; i++; }
      i--;
    }
  }
  return out.join("");
}

/** Remove comments, keeping the line break that ends each one. */
export function stripComments(src) {
  let out = ""; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "\\") { out += src.slice(i, i + 2); i += 2; continue; }
    if (c === "%") { const e = src.indexOf("\n", i); if (e < 0) return out; i = e; continue; }
    out += c; i++;
  }
  return out;
}

/** Index just after the brace group starting at `i` (src[i] === "{"), or -1. */
export function skipGroup(m, i, open = "{", close = "}") {
  if (m[i] !== open) return -1;
  let depth = 0;
  for (let k = i; k < m.length; k++) {
    const c = m[k];
    if (c === "\\") { k++; continue; }
    if (c === open) depth++;
    else if (c === close) { depth--; if (depth === 0) return k + 1; }
  }
  return -1;
}

function skipWs(m, i) { while (i < m.length && /\s/.test(m[i])) i++; return i; }

/** Skip one optional [key=value] argument, including braces inside it. */
function skipOptional(m, i) {
  i = skipWs(m, i);
  if (m[i] !== "[") return i;
  let depth = 0;
  for (let k = i; k < m.length; k++) {
    const c = m[k];
    if (c === "\\") { k++; continue; }
    if (c === "{") { const e = skipGroup(m, k); if (e < 0) return i; k = e - 1; continue; }
    if (c === "[") depth++;
    else if (c === "]") { depth--; if (depth === 0) return k + 1; }
  }
  return i;
}

/** Read a command name at m[i] === "\\". Returns {name, end}. */
function readCommand(m, i) {
  let k = i + 1;
  if (k >= m.length) return { name: "", end: k };
  if (/[A-Za-z@]/.test(m[k])) {
    while (k < m.length && /[A-Za-z@]/.test(m[k])) k++;
    return { name: m.slice(i + 1, k), end: k };
  }
  return { name: m[k], end: k + 1 };
}

/** End offset of a definition command (so its body is not scanned). */
function skipDefinition(m, nameEnd, name) {
  let i = nameEnd;
  if (name === "def" || name === "gdef" || name === "edef" || name === "xdef") {
    while (i < m.length && m[i] !== "{") i++;
    const e = skipGroup(m, i); return e < 0 ? m.length : e;
  }
  if (name === "newif") { return i; }
  if (name === "pdfstringdefDisableCommands" || name === "AtBeginDocument") {
    i = skipWs(m, i); const e = skipGroup(m, i); return e < 0 ? i : e;
  }
  // \newcommand*{\x}[n][d]{body}, \newcommand\x{body}, \newenvironment{x}{b}{e}
  i = skipWs(m, i);
  if (m[i] === "*") i = skipWs(m, i + 1);
  if (m[i] === "{") { const e = skipGroup(m, i); if (e < 0) return m.length; i = e; }
  else if (m[i] === "\\") { i = readCommand(m, i).end; }
  const wanted = /environment|theorem/.test(name) ? 2 : /Document/.test(name) ? 2 : 1;
  let groups = 0;
  while (i < m.length && groups < wanted) {
    i = skipWs(m, i);
    if (m[i] === "[") { const e = m.indexOf("]", i); if (e < 0) break; i = e + 1; continue; }
    if (m[i] === "{") { const e = skipGroup(m, i); if (e < 0) return m.length; i = e; groups++; continue; }
    break;
  }
  return i;
}

/**
 * Walk a (masked) source in order. `on` receives events:
 *   {type:"node", cmd, start, end, args:[[s,e],...]}   markup command
 *   {type:"include", name, start, end}
 *   {type:"heading", level, title, start, end}
 * Definitions are skipped, so \replaced inside a \DeclareRobustCommand body is
 * not reported. Markup commands are reported at top level only.
 */
export function walk(src, on, masked = maskComments(src)) {
  const m = masked;
  let i = 0;
  while (i < m.length) {
    const c = m[i];
    if (c !== "\\") { i++; continue; }
    const { name, end } = readCommand(m, i);
    if (DEF_COMMANDS.has(name)) { i = Math.max(skipDefinition(m, end, name), end); continue; }
    if (name === "begin" || name === "end") {
      const j = skipWs(m, end);
      if (m[j] === "{") {
        const e = skipGroup(m, j);
        const env = e > 0 ? m.slice(j + 1, e - 1) : "";
        if (env === "document") on({ type: "document", edge: name, start: i, end: e });
        if (name === "begin" && env === "abstract") on({ type: "heading", cmd: "abstract", level: 1, title: "Abstract", start: i, end: e, unnumbered: true });
        if (name === "begin" && (env === "verbatim" || env === "lstlisting")) {
          const close = m.indexOf("\\end{" + env + "}", e);
          i = close < 0 ? m.length : close; continue;
        }
        i = e > 0 ? e : end; continue;
      }
    }
    if (name === "frontmatter" || name === "mainmatter" || name === "backmatter") {
      on({ type: "structure", cmd: name, start: i, end }); i = end; continue;
    }
    if (name === "appendix" || name === "appendices") {
      on({ type: "structure", cmd: name, start: i, end });
      on({ type: "heading", cmd: name, level: 1, title: name === "appendix" ? "Appendix" : "Appendices", start: i, end, unnumbered: true });
      i = end; continue;
    }
    if (name === "setcounter") {
      const j = skipWs(m, end);
      if (m[j] === "{") {
        const e1 = skipGroup(m, j); const k = e1 > 0 ? skipWs(m, e1) : -1;
        if (k >= 0 && m[k] === "{") {
          const e2 = skipGroup(m, k);
          if (e2 > 0) {
            on({ type: "structure", cmd: "setcounter", name: src.slice(j + 1, e1 - 1).trim(), value: src.slice(k + 1, e2 - 1).trim(), start: i, end: e2 });
            i = e2; continue;
          }
        }
      }
    }
    if (name in MARKUP) {
      const j = skipWs(m, skipOptional(m, end));
      if (m[j] === "{") {
        const args = []; let k = j;
        for (let a = 0; a < MARKUP[name]; a++) {
          k = skipWs(m, k);
          if (m[k] !== "{") { args.length = 0; break; }
          const e = skipGroup(m, k);
          if (e < 0) { args.length = 0; break; }
          args.push([k + 1, e - 1]); k = e;
        }
        if (args.length === MARKUP[name]) {
          on({ type: "node", cmd: name, start: i, end: k, args });
          i = k; continue;
        }
      }
    }
    if (INCLUDES.has(name) || IMPORTS.has(name)) {
      let j = skipWs(m, end);
      // \import* and \includefrom* are accepted by the import package.
      if (IMPORTS.has(name) && m[j] === "*") j = skipWs(m, j + 1);
      if (m[j] === "{") {
        const e = skipGroup(m, j);
        if (e > 0) {
          if (INCLUDES.has(name)) {
            on({ type: "include", name: src.slice(j + 1, e - 1).trim(), start: i, end: e }); i = e; continue;
          }
          const k = skipWs(m, e);
          if (m[k] === "{") {
            const e2 = skipGroup(m, k);
            if (e2 > 0) {
              on({
                type: "include", prefix: src.slice(j + 1, e - 1).trim(), name: src.slice(k + 1, e2 - 1).trim(),
                sub: name.startsWith("sub"), start: i, end: e2,
              });
              i = e2; continue;
            }
          }
        }
      }
    }
    if (name in HEADINGS) {
      let j = skipWs(m, end);
      const starred = m[j] === "*";
      if (starred) j = skipWs(m, j + 1);
      if (m[j] === "[") { const e = m.indexOf("]", j); if (e > 0) j = skipWs(m, e + 1); }
      if (m[j] === "{") {
        const e = skipGroup(m, j);
        if (e > 0) {
          const from = j + 1, to = e - 1;
          on({ type: "heading", cmd: name, level: HEADINGS[name], starred, title: flatten(src.slice(from, to), "new").replace(/\s+/g, " ").trim(), start: i, end: e, titleRange: [from, to] });
          // Markup inside the title is a review unit too, as in
          // \subsection{\replaced{New title}{Old title}}.
          walk(src.slice(from, to), (ev) => {
            if (ev.type !== "node") return;
            on({ ...ev, start: ev.start + from, end: ev.end + from, args: ev.args.map(([a, b]) => [a + from, b + from]) });
          }, m.slice(from, to));
          i = e; continue;
        }
      }
    }
    i = end;
  }
}

/** Resolve the markup in `text` to its "new" or "old" reading. */
export function flatten(text, side) {
  const masked = maskComments(text);
  const nodes = [];
  walk(text, (ev) => { if (ev.type === "node") nodes.push(ev); }, masked);
  if (!nodes.length) return stripComments(text);
  let out = ""; let pos = 0;
  for (const n of nodes) {
    out += text.slice(pos, n.start);
    let piece = "";
    const arg = (k) => flatten(text.slice(n.args[k][0], n.args[k][1]), side);
    if (n.cmd === "added") piece = side === "new" ? arg(0) : "";
    else if (n.cmd === "deleted") piece = side === "old" ? arg(0) : "";
    else piece = side === "new" ? arg(0) : arg(1);
    if (piece === "") {
      const next = text[n.end];
      if (/[ \t]$/.test(out) && (next === undefined || /\s/.test(next))) out = out.replace(/[ \t]+$/, "");
    }
    out += piece; pos = n.end;
  }
  return stripComments(out + text.slice(pos));
}

/** True when text still contains tracked-change commands at the top level. */
export function hasMarkup(text) {
  let found = false;
  walk(text, (ev) => { if (ev.type === "node") found = true; });
  return found;
}


/** Authors declared by the LaTeX changes package in one source file. */
export function extractChangesAuthors(src) {
  const m = maskComments(src);
  const out = []; const seen = new Set();
  const re = /\\definechangesauthor\b/g;
  let mm;
  while ((mm = re.exec(m))) {
    let i = skipWs(m, mm.index + mm[0].length);
    let opts = "";
    if (m[i] === "[") {
      const e = skipOptional(m, i);
      if (e === i) continue;
      opts = src.slice(i + 1, e - 1); i = skipWs(m, e);
    }
    if (m[i] !== "{") continue;
    const e = skipGroup(m, i); if (e < 0) continue;
    const id = src.slice(i + 1, e - 1).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const grab = (key) => {
      const r = new RegExp(`(?:^|,)\\s*${key}\\s*=\\s*(?:\\{([^}]*)\\}|([^,]*))`).exec(opts);
      return (r?.[1] ?? r?.[2] ?? "").trim();
    };
    out.push({ id, name: grab("name"), color: grab("color") });
  }
  return out;
}

/** Authors declared across all files of a scan. */
export function collectChangesAuthors(scan) {
  const out = []; const seen = new Set();
  for (const f of scan.files.values()) for (const a of extractChangesAuthors(f.text)) {
    if (seen.has(a.id)) continue;
    seen.add(a.id); out.push(a);
  }
  return out;
}

/**
 * Remove display-only commands KaTeX rejects (\label) and TeX conditional
 * switches, keeping the math itself. `\iff` is a relation symbol, not a switch.
 */
export function stripMathMeta(tex) {
  let out = ""; let i = 0;
  while (i < tex.length) {
    if (tex[i] !== "\\") { out += tex[i++]; continue; }
    const { name, end } = readCommand(tex, i);
    if (name === "label") {
      const j = skipWs(tex, end); const e = j < tex.length && tex[j] === "{" ? skipGroup(tex, j) : -1;
      if (e > 0) { i = e; continue; }
    }
    if ((name !== "iff" && /^if[A-Za-z@]*$/.test(name)) || name === "else" || name === "fi" || name === "or" || name === "begingroup" || name === "endgroup") {
      i = end; continue;
    }
    out += tex.slice(i, end); i = end;
  }
  return out;
}

/** Whitespace-insensitive comparison key. */
export function norm(s) { return s.replace(/\s+/g, " ").replace(/~/g, " ").replace(/\s+/g, " ").trim(); }
export function loose(s) { return s.replace(/%[^\n]*/g, "").replace(/[\s~]+/g, "").replace(/\\(?:,|;|!|:|space)/g, ""); }

const ABBREV = /(?:e\.g|i\.e|et al|Fig|Figs|Eq|Eqs|Sec|Tab|Ref|Refs|vs|cf|approx|resp|No|Dr)$/i;
const MATH_BLOCK = /^(?:equation|align|gather|multline|eqnarray|displaymath|math|flalign|alignat)\*?$/;

/** Sentence ranges [start,end) inside `text` (end excludes trailing whitespace). */
export function sentenceRanges(text) {
  const out = []; let start = 0; let i = 0;
  const n = text.length;
  while (start < n && /\s/.test(text[start])) start++;
  i = start;
  while (i < n) {
    const c = text[i];
    if (c === "\\") {
      // Never split a sentence inside a displayed equation: a period in the
      // math would otherwise separate \begin{equation} from \end{equation}.
      const cmd = readCommand(text, i);
      if (cmd.name === "begin") {
        const j = skipWs(text, cmd.end);
        if (text[j] === "{") {
          const e = skipGroup(text, j);
          const env = e > 0 ? text.slice(j + 1, e - 1).trim() : "";
          if (MATH_BLOCK.test(env)) {
            const endTag = "\\end{" + env + "}";
            const close = text.indexOf(endTag, e);
            if (close >= 0) { i = close + endTag.length; continue; }
          }
        }
      }
      if (cmd.name === "[") { const close = text.indexOf("\\]", cmd.end); if (close >= 0) { i = close + 2; continue; } }
      i = cmd.end; continue;
    }
    if (c === "$" && text[i + 1] === "$") { // skip display math as a unit
      const j = text.indexOf("$$", i + 2);
      if (j > 0) { i = j + 2; continue; }
    }
    if (c === "$") { // skip inline math as a unit
      const j = text.indexOf("$", i + 1);
      if (j > 0) { i = j + 1; continue; }
    }
    if (c === "." || c === "?" || c === "!") {
      let j = i + 1;
      while (j < n && /[)\]}'"]/.test(text[j])) j++;
      const before = text.slice(Math.max(0, start), i);
      if ((j >= n || /\s/.test(text[j])) && !(c === "." && ABBREV.test(before))) {
        let k = j; while (k < n && /\s/.test(text[k])) k++;
        if (k >= n || /[A-Z\\$0-9(]/.test(text[k]) ) {
          out.push([start, j]); start = k; i = k; continue;
        }
      }
    }
    i++;
  }
  if (start < n) { let e = n; while (e > start && /\s/.test(text[e - 1])) e--; if (e > start) out.push([start, e]); }
  return out;
}

/** Extract simple macro definitions for KaTeX. Only \newcommand-style ones. */
export function extractMacros(src) {
  const m = maskComments(src); const macros = {};
  const re = /\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand)\*?/g;
  let mm;
  while ((mm = re.exec(m))) {
    let i = skipWs(m, mm.index + mm[0].length);
    let name;
    if (m[i] === "{") { const e = skipGroup(m, i); if (e < 0) continue; name = m.slice(i + 1, e - 1).trim(); i = e; }
    else if (m[i] === "\\") { const r = readCommand(m, i); name = m.slice(i, r.end); i = r.end; }
    else continue;
    i = skipWs(m, i);
    let nargs = 0;
    if (m[i] === "[") { const e = m.indexOf("]", i); nargs = parseInt(m.slice(i + 1, e), 10) || 0; i = skipWs(m, e + 1); }
    if (m[i] === "[") continue; // optional default argument: not supported here
    if (m[i] !== "{") continue;
    const e = skipGroup(m, i); if (e < 0) continue;
    const body = src.slice(i + 1, e - 1);
    if (/\\(?:color|textcolor|if|fi|else|sout|colorbox)/.test(body)) continue; // presentation macros
    macros[name] = body;
  }
  return macros;
}
