export interface AnsiStyle {
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  inverse?: boolean;
}

export interface AnsiSpan {
  text: string;
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
}

export interface AnsiTermLine {
  id: number;
  plain: string;
  spans: AnsiSpan[];
}

export interface AnsiPalette {
  isDark: boolean;
  fg: string;
  bg: string;
  colors: readonly string[]; // 16 colors: 0..7 normal, 8..15 bright
}

export const DARK_ANSI_PALETTE: AnsiPalette = {
  isDark: true,
  fg: "#e4e4e7",
  bg: "#121214",
  colors: [
    "#18181b", // 0 black
    "#f87171", // 1 red
    "#4ade80", // 2 green
    "#fbbf24", // 3 yellow
    "#60a5fa", // 4 blue
    "#c084fc", // 5 magenta
    "#67e8f9", // 6 cyan
    "#e4e4e7", // 7 white
    "#71717a", // 8 bright black
    "#fca5a5", // 9 bright red
    "#86efac", // 10 bright green
    "#fde68a", // 11 bright yellow
    "#93c5fd", // 12 bright blue
    "#d8b4fe", // 13 bright magenta
    "#a5f3fc", // 14 bright cyan
    "#fafafa", // 15 bright white
  ],
};

export const LIGHT_ANSI_PALETTE: AnsiPalette = {
  isDark: false,
  fg: "#14171f",
  bg: "#ffffff",
  colors: [
    "#1e293b", // 0 black
    "#dc2626", // 1 red
    "#059669", // 2 green
    "#b45309", // 3 yellow
    "#0284c7", // 4 blue
    "#7c3aed", // 5 magenta
    "#0e7490", // 6 cyan
    "#475569", // 7 white
    "#64748b", // 8 bright black
    "#ef4444", // 9 bright red
    "#10b981", // 10 bright green
    "#d97706", // 11 bright yellow
    "#0ea5e9", // 12 bright blue
    "#8b5cf6", // 13 bright magenta
    "#06b6d4", // 14 bright cyan
    "#0f172a", // 15 bright white
  ],
};

export function xterm256ToHex(n: number, palette: AnsiPalette): string | undefined {
  if (!Number.isFinite(n) || n < 0 || n > 255) return undefined;
  const idx = Math.floor(n);
  if (idx < 16) return palette.colors[idx];
  if (idx >= 232) {
    const v = 8 + (idx - 232) * 10;
    const h = v.toString(16).padStart(2, "0");
    return `#${h}${h}${h}`;
  }
  const c = idx - 16;
  const rIdx = Math.floor(c / 36);
  const gIdx = Math.floor((c % 36) / 6);
  const bIdx = c % 6;
  const step = (v: number) => (v === 0 ? 0 : 55 + v * 40);
  const r = step(rIdx).toString(16).padStart(2, "0");
  const g = step(gIdx).toString(16).padStart(2, "0");
  const b = step(bIdx).toString(16).padStart(2, "0");
  return `#${r}${g}${b}`;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

function applySgrParams(style: AnsiStyle, paramsRaw: string, palette: AnsiPalette): AnsiStyle {
  const parts = paramsRaw.length === 0 ? [0] : paramsRaw.split(";").map((s) => (s === "" ? 0 : Number.parseInt(s, 10)));
  let next: AnsiStyle = { ...style };

  for (let i = 0; i < parts.length; i++) {
    const code = Number.isFinite(parts[i]) ? parts[i] : 0;
    if (code === 0) {
      next = {};
    } else if (code === 1) {
      next.bold = true;
    } else if (code === 2) {
      next.dim = true;
    } else if (code === 3) {
      next.italic = true;
    } else if (code === 4) {
      next.underline = true;
    } else if (code === 7) {
      next.inverse = true;
    } else if (code === 9) {
      next.strike = true;
    } else if (code === 22) {
      next.bold = false;
      next.dim = false;
    } else if (code === 23) {
      next.italic = false;
    } else if (code === 24) {
      next.underline = false;
    } else if (code === 27) {
      next.inverse = false;
    } else if (code === 29) {
      next.strike = false;
    } else if (code >= 30 && code <= 37) {
      next.fg = palette.colors[code - 30];
    } else if (code === 39) {
      next.fg = undefined;
    } else if (code >= 40 && code <= 47) {
      next.bg = palette.colors[code - 40];
    } else if (code === 49) {
      next.bg = undefined;
    } else if (code >= 90 && code <= 97) {
      next.fg = palette.colors[8 + (code - 90)];
    } else if (code >= 100 && code <= 107) {
      next.bg = palette.colors[8 + (code - 100)];
    } else if (code === 38 || code === 48) {
      const isFg = code === 38;
      const mode = parts[i + 1];
      if (mode === 5 && i + 2 < parts.length) {
        const hex = xterm256ToHex(parts[i + 2], palette);
        if (isFg) next.fg = hex;
        else next.bg = hex;
        i += 2;
      } else if (mode === 2 && i + 4 < parts.length) {
        const hex = rgbToHex(parts[i + 2], parts[i + 3], parts[i + 4]);
        if (isFg) next.fg = hex;
        else next.bg = hex;
        i += 4;
      }
    }
  }
  return next;
}

function resolveSpanStyle(style: AnsiStyle, palette: AnsiPalette): Omit<AnsiSpan, "text"> {
  const fg = style.inverse ? (style.bg ?? palette.bg) : style.fg;
  const bg = style.inverse ? (style.fg ?? palette.fg) : style.bg;
  return {
    fg,
    bg,
    bold: style.bold || undefined,
    dim: style.dim || undefined,
    italic: style.italic || undefined,
    underline: style.underline || undefined,
    strike: style.strike || undefined,
  };
}

function sameSpanStyle(a: AnsiSpan, b: Omit<AnsiSpan, "text">): boolean {
  return (
    a.fg === b.fg &&
    a.bg === b.bg &&
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.dim) === Boolean(b.dim) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    Boolean(a.strike) === Boolean(b.strike)
  );
}

interface StyledChar {
  ch: string;
  style: Omit<AnsiSpan, "text">;
}

function charsToLine(id: number, cells: StyledChar[]): AnsiTermLine {
  if (cells.length === 0) {
    return { id, plain: "", spans: [] };
  }
  let plain = "";
  const spans: AnsiSpan[] = [];
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    plain += cell.ch;
    const prev = spans.length > 0 ? spans[spans.length - 1] : null;
    if (prev && sameSpanStyle(prev, cell.style)) {
      prev.text += cell.ch;
    } else {
      spans.push({ text: cell.ch, ...cell.style });
    }
  }
  return { id, plain, spans };
}

function spansToCells(spans: readonly AnsiSpan[]): StyledChar[] {
  const cells: StyledChar[] = [];
  for (let s = 0; s < spans.length; s++) {
    const sp = spans[s];
    const style: Omit<AnsiSpan, "text"> = {
      fg: sp.fg,
      bg: sp.bg,
      bold: sp.bold,
      dim: sp.dim,
      italic: sp.italic,
      underline: sp.underline,
      strike: sp.strike,
    };
    const text = sp.text;
    for (let i = 0; i < text.length; i++) {
      cells.push({ ch: text[i], style });
    }
  }
  return cells;
}

export interface AnsiParserState {
  style: AnsiStyle;
  pendingEsc: string;
  cursorCol: number;
}

export function createAnsiParserState(): AnsiParserState {
  return { style: {}, pendingEsc: "", cursorCol: 0 };
}

export function applyAnsiChunkLines(
  prevLines: AnsiTermLine[],
  rawChunk: string,
  parser: AnsiParserState,
  palette: AnsiPalette,
  allocId: () => number,
  maxLines = 600,
): AnsiTermLine[] {
  if (!rawChunk && !parser.pendingEsc) return prevLines;
  const raw = parser.pendingEsc + rawChunk;
  parser.pendingEsc = "";

  const n = raw.length;
  const lines = prevLines.length > 0 ? prevLines.slice(0, -1) : [];
  const last = prevLines.length > 0 ? prevLines[prevLines.length - 1] : null;
  let curId = last ? last.id : allocId();
  let curPlain = last ? last.plain : "";
  let curSpans: AnsiSpan[] = last ? last.spans.map((s) => ({ ...s })) : [];
  let curCells: StyledChar[] | null = null;
  let cursorCol = Math.min(parser.cursorCol, curPlain.length);
  let style = parser.style;
  let resolvedStyle = resolveSpanStyle(style, palette);

  const activeCells = (): StyledChar[] | null => curCells;

  const ensureCells = (): StyledChar[] => {
    if (curCells === null) {
      curCells = spansToCells(curSpans);
      if (cursorCol > curCells.length) cursorCol = curCells.length;
    }
    return curCells;
  };

  const commitCurLine = (): AnsiTermLine => {
    if (curCells !== null) {
      return charsToLine(curId, curCells);
    }
    return { id: curId, plain: curPlain, spans: curSpans };
  };

  const resetCurLine = (nextId: number) => {
    curId = nextId;
    curCells = null;
    curPlain = "";
    curSpans = [];
    cursorCol = 0;
  };

  const appendRun = (run: string) => {
    curPlain += run;
    const prev = curSpans.length > 0 ? curSpans[curSpans.length - 1] : null;
    if (prev && sameSpanStyle(prev, resolvedStyle)) {
      prev.text += run;
    } else {
      curSpans.push({ text: run, ...resolvedStyle });
    }
    cursorCol += run.length;
  };

  let i = 0;
  while (i < n) {
    const code = raw.charCodeAt(i);

    if (code === 0x00 || code === 0x07) {
      i += 1;
      continue;
    }

    if (code === 0x0d) {
      // CRLF -> newline; bare CR -> return cursor to col 0 for in-place overwrite (progress bars!)
      if (i + 1 < n && raw.charCodeAt(i + 1) === 0x0a) {
        lines.push(commitCurLine());
        resetCurLine(allocId());
        i += 2;
      } else {
        cursorCol = 0;
        i += 1;
      }
      continue;
    }

    if (code === 0x0a) {
      lines.push(commitCurLine());
      resetCurLine(allocId());
      i += 1;
      continue;
    }

    if (code === 0x08 || code === 0x7f) {
      if (cursorCol > 0) {
        const cells = ensureCells();
        cursorCol -= 1;
        cells.splice(cursorCol, 1);
      }
      i += 1;
      continue;
    }

    if (code !== 0x1b) {
      // Append-mode fast path: contiguous printable runs sliced directly into plain + spans
      if (curCells === null && cursorCol === curPlain.length) {
        if (code >= 0x20 && code !== 0x7f) {
          let j = i + 1;
          while (j < n) {
            const c = raw.charCodeAt(j);
            if (c < 0x20 || c === 0x7f) break;
            j += 1;
          }
          appendRun(raw.slice(i, j));
          i = j;
        } else {
          appendRun(raw[i]);
          i += 1;
        }
        continue;
      }

      // Cell-mode fallback for mid-line overwrite (\r, \b, CSI G, etc.)
      const cells = ensureCells();
      const cell: StyledChar = { ch: raw[i], style: resolvedStyle };
      if (cursorCol < cells.length) {
        cells[cursorCol] = cell;
      } else {
        cells.push(cell);
      }
      cursorCol += 1;
      i += 1;
      continue;
    }

    // ESC sequence
    if (i + 1 >= n) {
      parser.pendingEsc = raw.slice(i);
      break;
    }
    const next = raw[i + 1];

    // CSI: ESC [ ... final byte 0x40..0x7E
    if (next === "[") {
      let j = i + 2;
      let finalByte = "";
      while (j < n) {
        const c = raw.charCodeAt(j);
        if (c >= 0x40 && c <= 0x7e) {
          finalByte = raw[j];
          j += 1;
          break;
        }
        j += 1;
      }
      if (!finalByte) {
        // Incomplete CSI split across chunks
        if (n - i <= 64) {
          parser.pendingEsc = raw.slice(i);
        }
        break;
      }
      const params = raw.slice(i + 2, j - 1);
      if (finalByte === "m") {
        style = applySgrParams(style, params, palette);
        resolvedStyle = resolveSpanStyle(style, palette);
      } else if (finalByte === "K") {
        // Erase in line
        const mode = params === "" ? 0 : Number.parseInt(params, 10);
        if (mode === 0) {
          const cells = activeCells();
          if (cells === null) {
            if (cursorCol === 0) {
              curPlain = "";
              curSpans = [];
            } else if (cursorCol < curPlain.length) {
              const mat = ensureCells();
              mat.length = cursorCol;
            }
          } else {
            cells.length = cursorCol;
          }
        } else if (mode === 2) {
          curCells = null;
          curPlain = "";
          curSpans = [];
          cursorCol = 0;
        }
      } else if (finalByte === "J") {
        const mode = params === "" ? 0 : Number.parseInt(params, 10);
        if (mode === 2 || mode === 3) {
          lines.length = 0;
          curCells = null;
          curPlain = "";
          curSpans = [];
          cursorCol = 0;
        }
      } else if (finalByte === "G") {
        const col = Math.max(1, Number.parseInt(params || "1", 10)) - 1;
        const cells = activeCells();
        const curLen = cells !== null ? cells.length : curPlain.length;
        cursorCol = Math.min(col, curLen);
      }
      i = j;
      continue;
    }

    // OSC / DCS / APC / PM / SOS
    if (next === "]" || next === "P" || next === "_" || next === "^" || next === "X") {
      let j = i + 2;
      let terminated = false;
      while (j < n) {
        const c = raw.charCodeAt(j);
        if (c === 0x07) {
          j += 1;
          terminated = true;
          break;
        }
        if (c === 0x1b && j + 1 < n && raw.charCodeAt(j + 1) === 0x5c) {
          j += 2;
          terminated = true;
          break;
        }
        j += 1;
      }
      if (!terminated) {
        if (n - i <= 256) {
          parser.pendingEsc = raw.slice(i);
        }
        break;
      }
      i = j;
      continue;
    }

    // Charset designation: ESC ( ) * + - . / followed by 1 byte
    if ("()*+-./".includes(next)) {
      if (i + 2 >= n) {
        parser.pendingEsc = raw.slice(i);
        break;
      }
      i += 3;
      continue;
    }

    if ("=>78DEHMNOPVWXYZ\\^_c".includes(next)) {
      i += 2;
      continue;
    }

    i += 1;
  }

  parser.style = style;
  parser.cursorCol = cursorCol;
  lines.push(commitCurLine());
  if (lines.length > maxLines) {
    return lines.slice(-maxLines);
  }
  return lines;
}

export function shortCwdTail(cwd: string): string {
  const trimmed = (cwd || "").trim();
  if (!trimmed || trimmed === ".") return "~";
  if (/^\/+$/.test(trimmed)) return "/";
  const clean = trimmed.replace(/\/+$/, "");
  const parts = clean.split("/").filter(Boolean);
  if (parts.length <= 2) return parts.join("/");
  return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}
