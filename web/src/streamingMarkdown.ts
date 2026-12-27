/**
 * Helpers for smooth, flicker-free live markdown streaming:
 * 1. `stabilizeStreamingMarkdown`: softly closes/masks incomplete inline markdown
 *    constructs on the trailing active line so raw `**`, `` ` ``, `~~`, or half-typed
 *    `[label](https://...` URLs do not flash and reflow line wraps mid-token.
 * 2. `patchStreamingDom`: diffs and patches a live prose container in-place instead
 *    of replacing `innerHTML` on every 30Hz chunk, keeping unchanged `<p>` / `<ul>` /
 *    `<li>` / `<code>` DOM nodes alive (no WebKitGTK paint flashes or selection loss).
 */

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
  const incoming = Array.from(source.childNodes);
  for (let i = 0; i < incoming.length; i++) {
    const newChild = incoming[i];
    const oldChild = target.childNodes[i];
    if (!oldChild) {
      target.appendChild(newChild);
      continue;
    }
    if (oldChild.nodeType === 3 && newChild.nodeType === 3) {
      if (oldChild.nodeValue !== newChild.nodeValue) {
        oldChild.nodeValue = newChild.nodeValue;
      }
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
        continue;
      }
      syncAttributes(oldEl, newEl);
      patchChildrenSafe(oldEl, newEl);
      continue;
    }
    target.replaceChild(newChild, oldChild);
  }
  while (target.childNodes.length > incoming.length) {
    const last = target.lastChild;
    if (!last) break;
    target.removeChild(last);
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
): boolean {
  return (
    hasMathTokens ||
    hasLinkTokens ||
    /<(?:a|input|table|img|video|audio|code)\b/i.test(raw) ||
    (raw.includes("[!") && /<blockquote\b/i.test(raw)) ||
    raw.includes("DUETMATHTOKEN") ||
    raw.includes("DUETLINKTOKEN") ||
    raw.includes("/api/uploads/") ||
    raw.includes("/api/files/raw") ||
    /\bclass\s*=/i.test(raw)
  );
}
