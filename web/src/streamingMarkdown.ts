/**
 * Helpers for smooth, flicker-free live markdown streaming:
 * 1. `stabilizeStreamingMarkdown`: softly closes/masks incomplete inline markdown
 *    constructs on the trailing active line so raw `**`, `` ` ``, `~~`, or half-typed
 *    `[label](https://...` URLs do not flash and reflow line wraps mid-token.
 * 2. `patchStreamingDom`: diffs and patches a live prose container in-place instead
 *    of replacing `innerHTML` on every 30Hz chunk, keeping unchanged `<p>` / `<ul>` /
 *    `<li>` / `<code>` DOM nodes alive (no WebKitGTK paint flashes or selection loss).
 */

export type MarkdownSegment =
  | { kind: "markdown"; text: string }
  | { kind: "code"; lang: string; text: string; closed: boolean };

export interface IncrementalSplitState {
  rawSource: string;
  segments: MarkdownSegment[];
  frozenCount: number;
  frozenOffset: number;
  frozenOrderedNum?: number;
}

interface PositionedSegment {
  seg: MarkdownSegment;
  startOffset: number;
  orderedNumBefore: number;
}

const MAX_PROSE_SEGMENT_CHARS = 4096;
const LIST_CONT_RE = /^(\s*(?:[-*+]|\d+\.)\s|\s{2,})/;
const TOP_ORDERED_ITEM_RE = /^(\d+)(\.\s.*)$/;
const TOP_UNORDERED_ITEM_RE = /^[-*+]\s/;
const TOP_HEADING_RE = /^#{1,6}\s/;

function splitMarkdownSegmentsWithOffsets(
  source: string,
  initialOrderedNum = 0,
): PositionedSegment[] {
  const out: PositionedSegment[] = [];
  if (!source) return out;

  const lines: string[] = [];
  const lineStarts: number[] = [];
  let pos = 0;
  const len = source.length;
  while (pos <= len) {
    const nl = source.indexOf("\n", pos);
    const end = nl === -1 ? len : nl;
    const lineEnd = end > pos && source.charCodeAt(end - 1) === 13 ? end - 1 : end;
    lines.push(source.slice(pos, lineEnd));
    lineStarts.push(pos);
    if (nl === -1) break;
    pos = nl + 1;
  }

  let proseLines: string[] = [];
  let proseStarts: number[] = [];
  let i = 0;
  let pendingInitialOrderedNum = initialOrderedNum;

  const flushProse = () => {
    if (proseLines.length === 0) {
      pendingInitialOrderedNum = 0;
      return;
    }
    let chunk: string[] = [];
    let chunkStart = -1;
    let chunkLen = 0;
    let chunkOrderedNumBefore = 0;
    let inMathBlock = false;
    let orderedCount = pendingInitialOrderedNum;
    pendingInitialOrderedNum = 0;
    const emitChunk = () => {
      const joined = chunk.join("\n").trim();
      if (joined.length > 0) {
        out.push({
          seg: { kind: "markdown", text: joined },
          startOffset: chunkStart >= 0 ? chunkStart : 0,
          orderedNumBefore: chunkOrderedNumBefore,
        });
      }
      chunk = [];
      chunkStart = -1;
      chunkLen = 0;
    };
    for (let j = 0; j < proseLines.length; j++) {
      const rawLine = proseLines[j];
      const trimmed = rawLine.trim();
      if (trimmed.startsWith("$$")) {
        const endsWithDouble = trimmed.length > 2 && trimmed.endsWith("$$");
        if (!endsWithDouble) {
          inMathBlock = !inMathBlock;
        }
      }
      if (!inMathBlock && trimmed.length === 0) {
        let k = j + 1;
        while (k < proseLines.length && proseLines[k].trim().length === 0) k++;
        const nextLine = k < proseLines.length ? proseLines[k] : "";
        const continuesList = LIST_CONT_RE.test(nextLine);
        if (!continuesList && chunk.length > 0) {
          emitChunk();
          orderedCount = 0;
          j = k - 1;
          continue;
        }
        if (
          continuesList &&
          chunk.length > 0 &&
          chunkLen >= MAX_PROSE_SEGMENT_CHARS &&
          (TOP_ORDERED_ITEM_RE.test(nextLine) || TOP_UNORDERED_ITEM_RE.test(nextLine))
        ) {
          emitChunk();
          if (!TOP_ORDERED_ITEM_RE.test(nextLine)) {
            orderedCount = 0;
          }
          j = k - 1;
          continue;
        }
      }
      if (
        !inMathBlock &&
        chunk.length > 0 &&
        chunkLen >= MAX_PROSE_SEGMENT_CHARS &&
        (TOP_ORDERED_ITEM_RE.test(rawLine) ||
          TOP_UNORDERED_ITEM_RE.test(rawLine) ||
          TOP_HEADING_RE.test(rawLine))
      ) {
        emitChunk();
      }
      if (chunk.length === 0) {
        if (trimmed.length === 0 && !inMathBlock) {
          continue;
        }
        chunkStart = proseStarts[j];
        chunkOrderedNumBefore = orderedCount;
      }
      let line = rawLine;
      if (!inMathBlock) {
        const ordMatch = TOP_ORDERED_ITEM_RE.exec(rawLine);
        if (ordMatch) {
          const explicitNum = Number.parseInt(ordMatch[1], 10);
          orderedCount = orderedCount > 0 ? orderedCount + 1 : explicitNum;
          if (chunk.length === 0 && explicitNum !== orderedCount) {
            line = `${orderedCount}${ordMatch[2]}`;
          }
        } else if (
          trimmed.length > 0 &&
          rawLine.charCodeAt(0) !== 32 &&
          rawLine.charCodeAt(0) !== 9
        ) {
          orderedCount = 0;
        }
      }
      chunk.push(line);
      chunkLen += line.length + 1;
    }
    emitChunk();
    proseLines = [];
    proseStarts = [];
  };

  while (i < lines.length) {
    const line = lines[i];
    const openMatch =
      (line.includes("```") || line.includes("~~~"))
        ? line.match(/^(\s*)(`{3,}|~{3,})\s*([^\s`]*)\s*$/)
        : null;
    if (openMatch) {
      flushProse();
      const startOffset = lineStarts[i];
      const fenceChar = openMatch[2][0];
      const fenceLen = openMatch[2].length;
      const lang = (openMatch[3] || "").toLowerCase();
      const codeLines: string[] = [];
      let closed = false;
      i += 1;
      while (i < lines.length) {
        const curLine = lines[i];
        const closeMatch =
          curLine.includes(fenceChar) ? curLine.match(/^\s*(`{3,}|~{3,})\s*$/) : null;
        if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(curLine);
        i += 1;
      }
      out.push({
        seg: { kind: "code", lang, text: codeLines.join("\n"), closed },
        startOffset,
        orderedNumBefore: 0,
      });
      continue;
    }
    proseLines.push(line);
    proseStarts.push(lineStarts[i]);
    i += 1;
  }
  flushProse();
  return out;
}

/**
 * Splits markdown into prose and fenced code segments. When `prev` is provided and
 * `source` is a pure append onto `prev.rawSource`, only the trailing mutable suffix
 * after `prev.frozenOffset` is re-scanned (O(tail) instead of O(N) per 60Hz frame),
 * while preserving exact segment object references for all settled prefix segments.
 */
export function splitSegmentsIncremental(
  source: string,
  prev?: IncrementalSplitState | null,
): IncrementalSplitState {
  if (prev && prev.rawSource === source) {
    return prev;
  }

  let baseFrozenSegments: MarkdownSegment[] = [];
  let baseOffset = 0;
  let baseOrderedNum = 0;

  if (
    prev &&
    prev.frozenCount > 0 &&
    prev.frozenOffset > 0 &&
    source.length > prev.rawSource.length &&
    !prev.rawSource.endsWith("\r") &&
    source.startsWith(prev.rawSource)
  ) {
    baseFrozenSegments = prev.segments.slice(0, prev.frozenCount);
    baseOffset = prev.frozenOffset;
    baseOrderedNum = prev.frozenOrderedNum ?? 0;
  }

  const tailSource = baseOffset > 0 ? source.slice(baseOffset) : source;
  const tailPositioned = splitMarkdownSegmentsWithOffsets(tailSource, baseOrderedNum);

  const segments: MarkdownSegment[] =
    baseFrozenSegments.length > 0
      ? [...baseFrozenSegments, ...tailPositioned.map((p) => p.seg)]
      : tailPositioned.map((p) => p.seg);

  // Structurally share unchanged tail segments against `prev.segments` too
  if (prev && prev.segments.length > 0) {
    for (let i = baseFrozenSegments.length; i < segments.length; i++) {
      const p = prev.segments[i];
      const n = segments[i];
      if (
        p &&
        p.kind === n.kind &&
        p.text === n.text &&
        (p.kind === "markdown" || (n.kind === "code" && p.lang === n.lang && p.closed === n.closed))
      ) {
        segments[i] = p;
      }
    }
  }

  // Advance frozen boundary across any newly settled tail segments whose following
  // segment has a terminated first line (so future appends can never alter the split).
  let frozenCount = baseFrozenSegments.length;
  let frozenOffset = baseOffset;
  let frozenOrderedNum = baseOrderedNum;
  if (tailPositioned.length >= 2) {
    const lastIdx = tailPositioned.length - 1;
    const prevTail = tailPositioned[lastIdx - 1];
    const lastTail = tailPositioned[lastIdx];
    const lastAbsStart = baseOffset + lastTail.startOffset;
    if (
      (prevTail.seg.kind === "code" && prevTail.seg.closed) ||
      source.indexOf("\n", lastAbsStart) !== -1
    ) {
      frozenCount = baseFrozenSegments.length + lastIdx;
      frozenOffset = lastAbsStart;
      frozenOrderedNum = lastTail.orderedNumBefore;
    } else if (lastIdx >= 2) {
      frozenCount = baseFrozenSegments.length + lastIdx - 1;
      frozenOffset = baseOffset + prevTail.startOffset;
      frozenOrderedNum = prevTail.orderedNumBefore;
    }
  }

  return {
    rawSource: source,
    segments,
    frozenCount,
    frozenOffset,
    frozenOrderedNum,
  };
}

/**
 * Stabilizes incomplete inline markdown syntax on the trailing line of a live
 * streaming prose segment. Completed earlier lines are left untouched.
 */
export function stabilizeStreamingMarkdown(md: string): string {
  if (!md) return md;

  const lastNl = md.lastIndexOf("\n");
  const prefix = lastNl >= 0 ? md.slice(0, lastNl + 1) : "";
  let tail = lastNl >= 0 ? md.slice(lastNl + 1) : md;
  if (!tail) return md;

  // 1. Suppress incomplete image syntax `![alt](partial-url` so we never emit a broken <img> mid-stream.
  const incompleteImg = tail.match(/!\[[^\]]*\]\([^)\n]*$/);
  if (incompleteImg && incompleteImg.index !== undefined) {
    tail = tail.slice(0, incompleteImg.index);
  }

  // 2. Mask incomplete link destination `[label](partial-url` -> `[label](#)` so long URLs
  //    don't wrap across lines and suddenly collapse when `)` arrives.
  const incompleteLink = tail.match(/(\[[^\]\n]+\])\([^)\n]*$/);
  if (incompleteLink && incompleteLink.index !== undefined) {
    tail = `${tail.slice(0, incompleteLink.index)}${incompleteLink[1]}(#)`;
  }

  // 3. Scan inline backticks on the trailing line. If an inline code span is still open,
  //    close it cleanly instead of flashing raw backtick text.
  let inCode = false;
  let openCodePos = -1;
  for (let i = 0; i < tail.length; i++) {
    const ch = tail[i];
    if (ch === "\\" && !inCode) {
      i += 1;
      continue;
    }
    if (ch === "`") {
      // Skip fenced code markers (``` or more)
      if (tail[i + 1] === "`" && tail[i + 2] === "`") {
        let j = i;
        while (j < tail.length && tail[j] === "`") j++;
        i = j - 1;
        continue;
      }
      if (!inCode) {
        inCode = true;
        openCodePos = i;
      } else {
        inCode = false;
        openCodePos = -1;
      }
    }
  }
  if (inCode) {
    // If the line ends right on the opening backtick, drop it until the first code char arrives.
    if (openCodePos === tail.length - 1) {
      tail = tail.slice(0, -1);
    } else {
      tail = `${tail}\``;
    }
    return prefix + tail;
  }

  // 4. Close unclosed `**` (bold) and `~~` (strikethrough) outside inline code spans.
  const closePairedDelimiter = (line: string, delim: "**" | "~~"): string => {
    let insideCode = false;
    let count = 0;
    let lastOpenIdx = -1;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === "\\" && !insideCode) {
        i += 1;
        continue;
      }
      if (ch === "`") {
        insideCode = !insideCode;
        continue;
      }
      if (!insideCode && line[i] === delim[0] && line[i + 1] === delim[1]) {
        count += 1;
        lastOpenIdx = i;
        i += 1;
      }
    }
    if (count % 2 === 1 && lastOpenIdx >= 0) {
      const after = line.slice(lastOpenIdx + 2);
      if (after.length === 0) {
        // Bare dangling `**` or `~~` at end of stream chunk — hide until content arrives
        return line.slice(0, lastOpenIdx);
      }
      if (after.trim().length > 0 && !/^\s/.test(after)) {
        return `${line.trimEnd()}${delim}`;
      }
    }
    return line;
  };

  tail = closePairedDelimiter(tail, "**");
  tail = closePairedDelimiter(tail, "~~");

  // Also strip a lone trailing `*` right after `**bold*` (halfway through closing `**`)
  if (tail.endsWith("*") && !tail.endsWith("**") && /\*\*[^*\n]+\*$/.test(tail)) {
    tail = `${tail}*`;
  }

  return prefix + tail;
}

function syncAttributes(target: Element, source: Element): void {
  const prevAuthSrc = target.getAttribute("data-auth-src");
  const nextAuthSrc = source.getAttribute("data-auth-src");
  const keepHydratedBlobSrc =
    Boolean(prevAuthSrc && nextAuthSrc && prevAuthSrc === nextAuthSrc) &&
    (target.getAttribute("src") || "").startsWith("blob:");

  // Remove attributes no longer present
  for (let i = target.attributes.length - 1; i >= 0; i--) {
    const attr = target.attributes[i];
    if (keepHydratedBlobSrc && attr.name === "src") continue;
    if (!source.hasAttribute(attr.name)) {
      target.removeAttribute(attr.name);
    }
  }
  // Set or update changed attributes
  for (let i = 0; i < source.attributes.length; i++) {
    const attr = source.attributes[i];
    if (keepHydratedBlobSrc && attr.name === "src") continue;
    if (target.getAttribute(attr.name) !== attr.value) {
      target.setAttribute(attr.name, attr.value);
    }
  }
}

function patchChildrenSafe(target: Node, source: Node): void {
  let oldChild: ChildNode | null = target.firstChild;
  let newChild: ChildNode | null = source.firstChild;
  while (newChild) {
    const nextNew: ChildNode | null = newChild.nextSibling;
    if (!oldChild) {
      target.appendChild(newChild);
      newChild = nextNew;
      continue;
    }
    const nextOld: ChildNode | null = oldChild.nextSibling;
    if (oldChild.nodeType === 3 && newChild.nodeType === 3) {
      if (oldChild.nodeValue !== newChild.nodeValue) {
        oldChild.nodeValue = newChild.nodeValue;
      }
      oldChild = nextOld;
      newChild = nextNew;
      continue;
    }
    if (
      oldChild.nodeType === 1 &&
      newChild.nodeType === 1 &&
      (oldChild as Element).tagName === (newChild as Element).tagName
    ) {
      const oldEl = oldChild as Element;
      const newEl = newChild as Element;
      // Never morph interactive inputs/tables that may hold user filter/sort state unless structure differs;
      // for regular prose elements, sync attributes and recurse children in-place.
      if (oldEl.tagName === "INPUT" && oldEl.classList.contains("md-table-filter")) {
        oldChild = nextOld;
        newChild = nextNew;
        continue;
      }
      syncAttributes(oldEl, newEl);
      // Fast path for leaf elements containing a single text node (most <li>, <code>, <strong>, <p> nodes)
      const oldFirst = oldEl.firstChild;
      const newFirst = newEl.firstChild;
      if (
        oldFirst &&
        newFirst &&
        oldFirst === oldEl.lastChild &&
        newFirst === newEl.lastChild &&
        oldFirst.nodeType === 3 &&
        newFirst.nodeType === 3
      ) {
        if (oldFirst.nodeValue !== newFirst.nodeValue) {
          oldFirst.nodeValue = newFirst.nodeValue;
        }
      } else {
        patchChildrenSafe(oldEl, newEl);
      }
      oldChild = nextOld;
      newChild = nextNew;
      continue;
    }
    target.replaceChild(newChild, oldChild);
    oldChild = nextOld;
    newChild = nextNew;
  }
  while (oldChild) {
    const nextOld: ChildNode | null = oldChild.nextSibling;
    target.removeChild(oldChild);
    oldChild = nextOld;
  }
}

/**
 * Patches `root` in-place to match `nextHtml` without tearing down unchanged DOM nodes.
 * Preserves live `<p>`, `<ul>`, `<li>`, `<strong>`, `<code>` nodes and updates only
 * growing text nodes and newly appended elements.
 */
export function patchStreamingDom(root: HTMLElement, nextHtml: string): void {
  if (!nextHtml) {
    if (root.childNodes.length > 0) root.textContent = "";
    return;
  }
  // Fast initial mount when container is empty
  if (root.childNodes.length === 0) {
    root.innerHTML = nextHtml;
    return;
  }
  const tpl = root.ownerDocument.createElement("template");
  tpl.innerHTML = nextHtml;
  patchChildrenSafe(root, tpl.content);
}

/**
 * Returns true when raw marked HTML requires the full DOM post-processing pass
 * (links, inputs, tables, media, code, math/link tokens, upload/file URLs,
 * classes, or GitHub alert blockquotes like `> [!NOTE]`).
 */
export function proseRawNeedsDomPass(
  raw: string,
  hasMathTokens = false,
  hasLinkTokens = false,
  linkifyFiles?: boolean,
): boolean {
  if (
    hasMathTokens ||
    hasLinkTokens ||
    /<(?:a|input|table|img|video|audio)\b/i.test(raw) ||
    (raw.includes("[!") && /<blockquote\b/i.test(raw)) ||
    raw.includes("DUETMATHTOKEN") ||
    raw.includes("DUETLINKTOKEN") ||
    raw.includes("/api/uploads/") ||
    raw.includes("/api/files/raw") ||
    /\bclass\s*=/i.test(raw)
  ) {
    return true;
  }
  if (/<code\b/i.test(raw)) {
    // When linkifyFiles is explicitly provided, only trigger the DOM file-ref pass if a
    // <code> span actually contains a dot (file extension); ordinary `foo`/`runId` stays on fast-path.
    if (linkifyFiles === false) return false;
    if (linkifyFiles === true) return /<code\b[^>]*>[^<]*\.[a-z]/i.test(raw);
    return true;
  }
  return false;
}
