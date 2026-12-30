import { parsePromptSpec } from "@duet/core/prompts";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { type AuthImageSource, authImageSource, openSafeExternalUrl } from "./api";
import { MobileHtmlRenderCard, type MobileHtmlFullscreenPayload } from "./MobileHtmlRenderCard";
import { MobilePromptCard } from "./MobilePromptCard";
import {
  getInlinePromptResolution,
  makeInlinePromptKey,
  setInlinePromptResolution,
} from "./promptUtils";
import { isShellLang, tokenizeCode, type SyntaxTokenKind } from "./syntaxHighlight";
import {
  computeTableColumnWidths,
  formatTableAsMarkdown,
  HORIZONTAL_SWIPE_LOCK_PROPS,
  isHorizontalSwipeLocked,
  lockHorizontalSwipe,
  type MarkdownTableData,
  type TableAlign,
} from "./tableUtils";
import { MONO_FONT, type ReadingScale, type ThemePalette, useTheme } from "./theme";
import { formatInlinePillText, parseThreadRefHref, splitSearchHighlights } from "./threadUtils";
import type { PairedHost } from "./types";
import { animateLayoutEase, contrastOnFill, pressStyle } from "./ui";

export type { MarkdownTableData, TableAlign };
export { HORIZONTAL_SWIPE_LOCK_PROPS, isHorizontalSwipeLocked, lockHorizontalSwipe };

type ListItem = { depth: number; marker: string; text: string };
type CalloutKind = "NOTE" | "TIP" | "IMPORTANT" | "WARNING" | "CAUTION";

type Block =
  | { type: "code"; lang?: string; text: string; closed: boolean }
  | { type: "duet_ask"; specJson: string; title: string; questions: string[] }
  | { type: "visual_card"; label: string; lang: string; code: string; closed: boolean }
  | { type: "table"; headers: string[]; aligns: TableAlign[]; rows: string[][] }
  | { type: "heading"; level: number; text: string }
  | { type: "callout"; kind: CalloutKind; text: string }
  | { type: "quote"; text: string }
  | { type: "hr" }
  | { type: "list"; items: ListItem[] }
  | { type: "image"; alt: string; url: string }
  | { type: "paragraph"; text: string };

const FILE_REF_RE =
  /^([A-Za-z0-9_./-]+\.(?:dyn|dcf|tsx?|jsx?|css|scss|html|json|md|py|rs|go|c|cc|cpp|h|hpp|zig|lua|sh|bash|sql|toml|ya?ml|txt|env|lock))(?::(\d+)(?:-\d+)?)?$/;

const IMG_LINE_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const CALLOUT_HEAD_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i;
const COLLAPSE_CODE_LINES = 24;
const COLLAPSE_TABLE_ROWS = 10;
const COLLAPSE_TABLE_PREVIEW_ROWS = 8;

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function parseTableAligns(sepLine: string, count: number): TableAlign[] {
  const rawCells = parseTableRow(sepLine);
  const out: TableAlign[] = [];
  for (let i = 0; i < count; i++) {
    const cell = (rawCells[i] || "").trim();
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    out.push(left && right ? "center" : right ? "right" : "left");
  }
  return out;
}

function parseLocalHref(rawHref: string): { path: string; line: number } | null {
  const href = rawHref.trim();
  if (!href || /^(?:https?|mailto|tel|data):/i.test(href) || href.startsWith("#") || href.startsWith("/api/")) {
    return null;
  }
  let decoded = href;
  try {
    decoded = decodeURIComponent(href);
  } catch {}
  let isFile = false;
  if (/^file:\/\//i.test(decoded)) {
    isFile = true;
    decoded = decoded.replace(/^file:\/\//i, "");
  }
  let line = 0;
  const hashLine = decoded.match(/#L(\d+)(?:-L?\d+)?$/i);
  if (hashLine) {
    line = Number(hashLine[1]);
    decoded = decoded.slice(0, -hashLine[0].length);
  }
  const colonLine = decoded.match(/:(\d+)(?:-\d+)?$/);
  if (colonLine) {
    if (!line) line = Number(colonLine[1]);
    decoded = decoded.slice(0, -colonLine[0].length);
  }
  if (!decoded) return null;
  if (isFile || decoded.startsWith("/") || FILE_REF_RE.test(decoded)) {
    return { path: decoded, line };
  }
  return null;
}

function parseDuetAskBlock(raw: string): { specJson: string; title: string; questions: string[] } | null {
  const spec = parsePromptSpec(raw, "Interactive Question");
  if (!spec || spec.questions.length === 0) return null;
  return {
    specJson: raw,
    title: spec.title || "Interactive Question",
    questions: spec.questions.map((q) => q.question),
  };
}

function parseBlocks(raw: string, alreadyCleaned = false): Block[] {
  const blocks: Block[] = [];
  let cleaned = raw || "";
  if (!alreadyCleaned) {
    if (cleaned.includes("\r")) cleaned = cleaned.replace(/\r\n/g, "\n");
    if (cleaned.includes("<!--")) cleaned = cleaned.replace(/<!--[\s\S]*?-->/g, "");
  }
  const lines = cleaned.split("\n");
  let i = 0;

  while (i < lines.length) {
    const startI = i;
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim().toLowerCase();
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        buf.push(lines[i]);
        i += 1;
      }
      const closed = i < lines.length;
      if (closed) i += 1;
      const body = buf.join("\n");
      if (lang === "duet-ask" || lang === "question" || lang === "ask-question") {
        const parsedAsk = parseDuetAskBlock(body);
        if (parsedAsk) {
          blocks.push({
            type: "duet_ask",
            specJson: parsedAsk.specJson,
            title: parsedAsk.title,
            questions: parsedAsk.questions,
          });
          continue;
        }
      }
      if (
        lang === "html-render" ||
        lang === "html-preview" ||
        lang === "duet-html" ||
        lang === "svg" ||
        lang === "mermaid"
      ) {
        blocks.push({
          type: "visual_card",
          label:
            lang === "svg"
              ? "SVG Graphic"
              : lang === "mermaid"
                ? "Mermaid Diagram"
                : "Interactive HTML Visual",
          lang,
          code: body,
          closed,
        });
        continue;
      }
      blocks.push({ type: "code", lang, text: body, closed });
      continue;
    }

    const imgMatch = IMG_LINE_RE.exec(trimmed);
    if (imgMatch) {
      blocks.push({ type: "image", alt: imgMatch[1] || "Image", url: imgMatch[2] });
      i += 1;
      continue;
    }

    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    const hMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (hMatch) {
      blocks.push({ type: "heading", level: Math.min(4, hMatch[1].length), text: hMatch[2] });
      i += 1;
      continue;
    }

    // GFM Markdown table: header row + separator row + body rows
    if (trimmed.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const headers = parseTableRow(line);
      const aligns = parseTableAligns(lines[i + 1], headers.length);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && !lines[i].trimStart().startsWith("```")) {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", headers, aligns, rows });
      continue;
    }

    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const firstLine = (qLines[0] || "").trim();
      const calloutMatch = CALLOUT_HEAD_RE.exec(firstLine);
      if (calloutMatch) {
        const kind = calloutMatch[1].toUpperCase() as CalloutKind;
        const restFirst = calloutMatch[2].trim();
        const bodyLines = restFirst ? [restFirst, ...qLines.slice(1)] : qLines.slice(1);
        blocks.push({ type: "callout", kind, text: bodyLines.join("\n").trim() });
      } else {
        blocks.push({ type: "quote", text: qLines.join("\n") });
      }
      continue;
    }

    if (/^\s*[-*+•]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const rawItems: Array<{ indentCols: number; rawMarker: string; text: string }> = [];
      while (i < lines.length && (/^\s*[-*+•]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i]))) {
        const m = /^(\s*)([-*+•]|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (m) {
          const indentCols = m[1].replace(/\t/g, "  ").length;
          rawItems.push({ indentCols, rawMarker: m[2], text: m[3] });
        }
        i += 1;
      }
      const baseIndent = rawItems.reduce((min, it) => Math.min(min, it.indentCols), rawItems[0]?.indentCols ?? 0);
      const items: ListItem[] = rawItems.map((it) => {
        const relCols = Math.max(0, it.indentCols - baseIndent);
        const depth = Math.min(4, Math.floor(relCols / 2));
        const isOrdered = /^\d+\.$/.test(it.rawMarker);
        const marker = isOrdered ? it.rawMarker : depth === 0 ? "•" : depth === 1 ? "◦" : "▪";
        return { depth, marker, text: it.text };
      });
      blocks.push({ type: "list", items });
      continue;
    }

    if (!trimmed) {
      i += 1;
      continue;
    }

    const pBuf: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const ct = cur.trim();
      if (!ct) break;
      if (ct.startsWith("```")) break;
      if (IMG_LINE_RE.test(ct)) break;
      if (/^#{1,6}\s+/.test(ct)) break;
      if (/^([-*_])\1{2,}$/.test(ct)) break;
      if (ct.startsWith(">")) break;
      if (/^\s*[-*+•]\s+/.test(cur) || /^\s*\d+\.\s+/.test(cur)) break;
      if (ct.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) break;
      pBuf.push(cur);
      i += 1;
    }
    if (i === startI) {
      pBuf.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: pBuf.join("\n") });
  }
  return blocks;
}

export function syntaxColorForKind(kind: SyntaxTokenKind, theme: ThemePalette): string {
  switch (kind) {
    case "keyword":
      return theme.synKeyword;
    case "string":
      return theme.synString;
    case "number":
      return theme.synNumber;
    case "comment":
      return theme.synComment;
    case "type":
      return theme.synType;
    case "func":
      return theme.synFunc;
    case "punct":
      return theme.synPunct;
    case "add":
      return theme.ok;
    case "del":
      return theme.err;
    case "hunk":
      return theme.accent;
    default:
      return theme.text;
  }
}

export function countCodeLines(code: string): number {
  if (!code) return 0;
  let count = 1;
  let pos = 0;
  while ((pos = code.indexOf("\n", pos)) !== -1) {
    count += 1;
    pos += 1;
  }
  return count;
}

function sliceFirstLines(code: string, maxLines?: number): string {
  if (!maxLines || maxLines <= 0 || !code) return code;
  let seen = 0;
  let pos = 0;
  while ((pos = code.indexOf("\n", pos)) !== -1) {
    seen += 1;
    if (seen >= maxLines) return code.slice(0, pos);
    pos += 1;
  }
  return code;
}

export const HighlightedCodeLines = memo(function HighlightedCodeLines({
  code,
  lang,
  theme,
  codeSize,
  codeLineHeight,
  showLineNumbers,
  maxLines,
  selectable = true,
  highlightQuery = "",
  closed = true,
}: {
  code: string;
  lang?: string;
  theme: ThemePalette;
  codeSize: number;
  codeLineHeight: number;
  showLineNumbers: boolean;
  maxLines?: number;
  selectable?: boolean;
  highlightQuery?: string;
  closed?: boolean;
}) {
  // Slice before tokenizing so collapsed large code blocks do not tokenize hidden lines
  const visibleCode = useMemo(() => sliceFirstLines(code, maxLines), [code, maxLines]);
  const visible = useMemo(() => {
    // Skip O(N^2) syntax highlighting on every token while a code fence is still streaming
    if (!closed) {
      return visibleCode.split("\n").map((ln) => [{ kind: "plain" as const, text: ln }]);
    }
    return tokenizeCode(visibleCode, lang);
  }, [visibleCode, lang, closed]);
  const numWidth = showLineNumbers ? Math.max(22, String(visible.length).length * 8 + 10) : 0;

  const renderTokenText = (text: string, color: string, key: string) => {
    if (!highlightQuery) {
      return (
        <Text key={key} style={{ color }}>
          {text}
        </Text>
      );
    }
    const segs = splitSearchHighlights(text, highlightQuery);
    if (segs.length === 1 && !segs[0].match) {
      return (
        <Text key={key} style={{ color }}>
          {text}
        </Text>
      );
    }
    return segs.map((seg, si) =>
      seg.match ? (
        <Text
          key={`${key}-${si}`}
          style={{
            color: theme.accentText,
            backgroundColor: theme.warn,
            fontWeight: "700",
          }}
        >
          {seg.text}
        </Text>
      ) : (
        <Text key={`${key}-${si}`} style={{ color }}>
          {seg.text}
        </Text>
      ),
    );
  };

  if (!showLineNumbers) {
    return (
      <Text
        selectable={selectable}
        style={[
          styles.codeText,
          { color: theme.text, fontSize: codeSize, lineHeight: codeLineHeight },
        ]}
      >
        {visible.map((tokens, li) => (
          <React.Fragment key={li}>
            {li > 0 ? "\n" : null}
            {tokens.map((tok, ti) =>
              renderTokenText(tok.text, syntaxColorForKind(tok.kind, theme), `${li}-${ti}`),
            )}
          </React.Fragment>
        ))}
      </Text>
    );
  }

  return (
    <View style={{ paddingVertical: 8, paddingHorizontal: 8 }}>
      {visible.map((tokens, li) => (
        <View key={li} style={styles.codeNumRow}>
          <Text
            style={[
              styles.codeLineNum,
              {
                width: numWidth,
                color: theme.textDim,
                fontSize: Math.max(10, codeSize - 1),
                lineHeight: codeLineHeight,
              },
            ]}
          >
            {li + 1}
          </Text>
          <Text
            selectable={selectable}
            style={{
              fontFamily: MONO_FONT,
              fontSize: codeSize,
              lineHeight: codeLineHeight,
              color: theme.text,
              flexShrink: 1,
            }}
          >
            {tokens.length === 1 && tokens[0].text === ""
              ? " "
              : tokens.map((tok, ti) =>
                  renderTokenText(tok.text, syntaxColorForKind(tok.kind, theme), `${li}-${ti}`),
                )}
          </Text>
        </View>
      ))}
    </View>
  );
});

const CodeBlock = memo(function CodeBlock({
  lang,
  code,
  closed = true,
  host,
  selectable = true,
  highlightQuery = "",
  onExpandCode,
  onRunCommand,
  onPreviewImage,
  onOpenHtmlFullscreen,
}: {
  lang?: string;
  code: string;
  closed?: boolean;
  host?: PairedHost;
  selectable?: boolean;
  highlightQuery?: string;
  onExpandCode?: (lang: string, code: string) => void;
  onRunCommand?: (cmd: string) => void;
  onPreviewImage?: (source: AuthImageSource, alt: string) => void;
  onOpenHtmlFullscreen?: (payload: MobileHtmlFullscreenPayload) => void;
}) {
  const { theme, readingScale } = useTheme();
  const [copied, setCopied] = useState(false);
  const [wrapped, setWrapped] = useState(false);
  const [showLineNums, setShowLineNums] = useState(false);
  const [htmlPreviewOpen, setHtmlPreviewOpen] = useState(false);
  const normLang = (lang || "").trim().toLowerCase();
  const isHtmlPreviewable = (normLang === "html" || normLang === "htm") && code.trim().length > 0;
  const lineCount = useMemo(() => countCodeLines(code), [code]);
  const isCollapsible = lineCount > COLLAPSE_CODE_LINES;
  const [expanded, setExpanded] = useState(false);
  const scrollDimsRef = useRef({ viewport: 0, content: 0, x: 0 });
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shellRunnable = Boolean(onRunCommand && isShellLang(lang) && code.trim().length > 0);
  const canScrollLeft = !wrapped && scrollEdges.left;
  const canScrollRight = !wrapped && scrollEdges.right;

  const syncScrollEdges = () => {
    const { viewport, content, x } = scrollDimsRef.current;
    const left = x > 6;
    const right = content > viewport + 8 && x < content - viewport - 6;
    setScrollEdges((cur) => (cur.left === left && cur.right === right ? cur : { left, right }));
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  // Auto-expand collapsed code blocks when active Find query matches inside them
  const queryMatchesCode = Boolean(
    highlightQuery && code.toLowerCase().includes(highlightQuery.toLowerCase()),
  );
  const isExpanded = !isCollapsible || expanded || queryMatchesCode;

  const onCopy = async () => {
    await Clipboard.setStringAsync(code);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1400);
  };

  const contentNode = (
    <HighlightedCodeLines
      code={code}
      lang={lang}
      theme={theme}
      codeSize={readingScale.codeSize}
      codeLineHeight={readingScale.codeLineHeight}
      showLineNumbers={showLineNums}
      maxLines={isExpanded ? undefined : COLLAPSE_CODE_LINES}
      selectable={selectable}
      highlightQuery={highlightQuery}
      closed={closed}
    />
  );

  return (
    <View
      style={[styles.codeBox, { borderColor: theme.border, backgroundColor: theme.bgCode }]}
      onTouchStart={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchStart}
      onTouchEnd={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchEnd}
      onTouchCancel={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchCancel}
    >
      <View style={[styles.codeHeader, { borderBottomColor: theme.border }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
          <Text style={[styles.codeLang, { color: theme.textMuted }]} numberOfLines={1}>
            {lang || "code"}
          </Text>
          {lineCount > 1 && (
            <Text style={[styles.codeLineBadge, { color: theme.textDim }]}>
              {lineCount}L
            </Text>
          )}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 11 }}>
          {isHtmlPreviewable && (
            <Pressable
              style={({ pressed }) => pressStyle(pressed, 0.92)}
              onPress={() => {
                void Haptics.selectionAsync();
                setHtmlPreviewOpen((v) => !v);
              }}
              hitSlop={8}
            >
              <Text style={[styles.codeCopy, { color: htmlPreviewOpen ? theme.accent : theme.ok }]}>
                {htmlPreviewOpen ? "Code" : "▶ Preview"}
              </Text>
            </Pressable>
          )}
          {shellRunnable && (
            <Pressable
              style={({ pressed }) => pressStyle(pressed, 0.92)}
              onPress={() => {
                void Haptics.selectionAsync();
                onRunCommand?.(code.trim());
              }}
              hitSlop={8}
            >
              <Text style={[styles.codeCopy, { color: theme.ok }]}>▶ Run</Text>
            </Pressable>
          )}
          {lineCount > 3 && (
            <Pressable
              style={({ pressed }) => pressStyle(pressed, 0.92)}
              onPress={() => {
                void Haptics.selectionAsync();
                animateLayoutEase(160);
                setShowLineNums((v) => !v);
              }}
              hitSlop={8}
            >
              <Text style={[styles.codeCopy, { color: showLineNums ? theme.accent : theme.textMuted }]}>
                #
              </Text>
            </Pressable>
          )}
          <Pressable
            style={({ pressed }) => pressStyle(pressed, 0.92)}
            onPress={() => {
              void Haptics.selectionAsync();
              animateLayoutEase(170);
              setWrapped((v) => !v);
            }}
            hitSlop={8}
          >
            <Text style={[styles.codeCopy, { color: wrapped ? theme.accent : theme.textMuted }]}>
              Wrap
            </Text>
          </Pressable>
          {onExpandCode && (
            <Pressable
              style={({ pressed }) => pressStyle(pressed, 0.92)}
              onPress={() => {
                void Haptics.selectionAsync();
                onExpandCode(lang || "code", code);
              }}
              hitSlop={8}
            >
              <Text style={[styles.codeCopy, { color: theme.textMuted }]}>⤢</Text>
            </Pressable>
          )}
          <Pressable
            style={({ pressed }) => pressStyle(pressed, 0.92)}
            onPress={() => void onCopy()}
            hitSlop={8}
          >
            <Text style={[styles.codeCopy, { color: copied ? theme.ok : theme.textSoft }]}>
              {copied ? "Copied" : "Copy"}
            </Text>
          </Pressable>
        </View>
      </View>
      {htmlPreviewOpen ? (
        <View style={{ padding: 6 }}>
          <MobileHtmlRenderCard
            title="HTML Preview"
            lang="html"
            html={code}
            host={host}
            onExpandFullscreen={onOpenHtmlFullscreen}
            onPreviewImage={onPreviewImage}
            onExpandCode={onExpandCode}
          />
        </View>
      ) : wrapped ? (
        contentNode
      ) : (
        <View
          style={{ position: "relative" }}
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (scrollDimsRef.current.viewport !== w) {
              scrollDimsRef.current.viewport = w;
              syncScrollEdges();
            }
          }}
        >
          <ScrollView
            horizontal
            nestedScrollEnabled
            directionalLockEnabled
            bounces={Platform.OS === "ios"}
            decelerationRate="normal"
            showsHorizontalScrollIndicator
            indicatorStyle={theme.mode === "light" ? "black" : "white"}
            scrollEventThrottle={32}
            style={styles.codeScroll}
            onContentSizeChange={(w) => {
              const rw = Math.round(w);
              if (scrollDimsRef.current.content !== rw) {
                scrollDimsRef.current.content = rw;
                syncScrollEdges();
              }
            }}
            onScroll={(e) => {
              scrollDimsRef.current.x = Math.round(e.nativeEvent.contentOffset.x);
              syncScrollEdges();
            }}
            {...HORIZONTAL_SWIPE_LOCK_PROPS}
          >
            {contentNode}
          </ScrollView>
          {canScrollLeft && (
            <View
              pointerEvents="none"
              style={[styles.scrollEdgeIndicatorLeft, { backgroundColor: theme.accent }]}
            />
          )}
          {canScrollRight && (
            <View
              pointerEvents="none"
              style={[styles.scrollEdgeIndicatorRight, { backgroundColor: theme.accent }]}
            />
          )}
        </View>
      )}
      {isCollapsible && !queryMatchesCode && (
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            animateLayoutEase(200);
            setExpanded((v) => !v);
          }}
          style={({ pressed }) => [
            styles.codeCollapseBar,
            { borderTopColor: theme.border, backgroundColor: theme.bgElevated },
            pressStyle(pressed, 0.99),
          ]}
        >
          <Text style={[styles.codeCollapseTxt, { color: theme.accent }]}>
            {isExpanded
              ? "Collapse code ▴"
              : `Show all ${lineCount} lines (${lineCount - COLLAPSE_CODE_LINES} more) ▾`}
          </Text>
        </Pressable>
      )}
    </View>
  );
});

const VisualCardBlock = memo(function VisualCardBlock({
  label,
  lang,
  code,
  closed,
  host,
  onPreviewImage,
  onOpenHtmlFullscreen,
  onExpandCode,
}: {
  label: string;
  lang: string;
  code: string;
  closed: boolean;
  host?: PairedHost;
  onPreviewImage?: (source: AuthImageSource, alt: string) => void;
  onOpenHtmlFullscreen?: (payload: MobileHtmlFullscreenPayload) => void;
  onExpandCode?: (lang: string, code: string) => void;
}) {
  const { theme } = useTheme();
  if (!closed) {
    return (
      <View style={[styles.visualCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
        <View style={styles.visualHead}>
          <Text style={[styles.visualTitle, { color: theme.accent }]}>◇ {label}…</Text>
        </View>
        <CodeBlock lang={lang} code={code} onExpandCode={onExpandCode} />
      </View>
    );
  }
  return (
    <MobileHtmlRenderCard
      title={label}
      lang={lang}
      html={code}
      host={host}
      onExpandFullscreen={onOpenHtmlFullscreen}
      onPreviewImage={onPreviewImage}
      onExpandCode={onExpandCode}
    />
  );
});

function blockEqual(a: Block, b: Block): boolean {
  if (a === b) return true;
  if (a.type !== b.type) return false;
  switch (a.type) {
    case "hr":
      return true;
    case "code":
      return b.type === "code" && a.lang === b.lang && a.text === b.text;
    case "visual_card":
      return (
        b.type === "visual_card" &&
        a.label === b.label &&
        a.lang === b.lang &&
        a.code === b.code &&
        a.closed === b.closed
      );
    case "heading":
      return b.type === "heading" && a.level === b.level && a.text === b.text;
    case "callout":
      return b.type === "callout" && a.kind === b.kind && a.text === b.text;
    case "quote":
      return b.type === "quote" && a.text === b.text;
    case "paragraph":
      return b.type === "paragraph" && a.text === b.text;
    case "image":
      return b.type === "image" && a.alt === b.alt && a.url === b.url;
    case "duet_ask":
      return (
        b.type === "duet_ask" &&
        a.specJson === b.specJson &&
        a.title === b.title &&
        a.questions.length === b.questions.length &&
        a.questions.every((q, i) => q === b.questions[i])
      );
    case "list":
      return (
        b.type === "list" &&
        a.items.length === b.items.length &&
        a.items.every(
          (it, i) =>
            it.depth === b.items[i].depth &&
            it.marker === b.items[i].marker &&
            it.text === b.items[i].text,
        )
      );
    case "table":
      return (
        b.type === "table" &&
        a.headers.length === b.headers.length &&
        a.rows.length === b.rows.length &&
        a.headers.every((h, i) => h === b.headers[i]) &&
        a.rows.every(
          (r, ri) =>
            r.length === b.rows[ri].length && r.every((c, ci) => c === b.rows[ri][ci]),
        )
      );
  }
}

function renderPlainWithHighlight(
  text: string,
  theme: ThemePalette,
  highlightQuery: string,
  keyPrefix: string,
): React.ReactNode {
  if (!highlightQuery) return text;
  const segs = splitSearchHighlights(text, highlightQuery);
  if (segs.length === 1 && !segs[0].match) return text;
  return segs.map((seg, i) =>
    seg.match ? (
      <Text
        key={`${keyPrefix}-h-${i}`}
        style={{
          backgroundColor: theme.warn,
          color: contrastOnFill(theme.warn),
          fontWeight: "700",
        }}
      >
        {seg.text}
      </Text>
    ) : (
      <React.Fragment key={`${keyPrefix}-t-${i}`}>{seg.text}</React.Fragment>
    ),
  );
}

const INLINE_TOKEN_RE =
  /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*(?:[^*]|(?:\*(?!\*)))+\*\*|~~[^~]+~~|\*(?!\s)[^*\n]+(?<!\s)\*|https?:\/\/[^\s<>()[\]]+(?:\([^\s<>()]*\))?)/g;

export function renderInlineNodes(
  input: string,
  theme: ThemePalette,
  onOpenFile?: (path: string, line?: number) => void,
  onOpenThread?: (runId: string) => void,
  hostActiveUrl?: string,
  highlightQuery = "",
  depth = 0,
): React.ReactNode[] {
  if (!input) return [];
  const parts = input.split(INLINE_TOKEN_RE);
  return parts.map((part, idx) => {
    if (!part) return null;
    const keyPrefix = `${depth}-${idx}`;

    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (linkMatch) {
      const rawLabel = linkMatch[1];
      const label = rawLabel.replace(/^`|`$/g, "");
      const href = linkMatch[2];
      const threadId = parseThreadRefHref(href);
      if (threadId && onOpenThread) {
        return (
          <Text
            key={keyPrefix}
            style={[styles.fileLink, { color: theme.accent, backgroundColor: theme.accentBg }]}
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenThread(threadId);
            }}
          >
            {formatInlinePillText(`↳ ${label}`)}
          </Text>
        );
      }
      const local = parseLocalHref(href);
      if (local && onOpenFile) {
        return (
          <Text
            key={keyPrefix}
            style={[styles.fileLink, { color: theme.accent, backgroundColor: theme.accentBg }]}
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenFile(local.path, local.line);
            }}
          >
            {formatInlinePillText(label)}
          </Text>
        );
      }
      if (/^https?:\/\//i.test(href.trim())) {
        return (
          <Text
            key={keyPrefix}
            style={[styles.linkText, { color: theme.accent }]}
            onPress={() => {
              void Haptics.selectionAsync();
              void openSafeExternalUrl(href, hostActiveUrl);
            }}
          >
            {depth < 2
              ? renderInlineNodes(rawLabel, theme, onOpenFile, onOpenThread, hostActiveUrl, highlightQuery, depth + 1)
              : renderPlainWithHighlight(label, theme, highlightQuery, keyPrefix)}
          </Text>
        );
      }
      return (
        <Text key={keyPrefix} style={[styles.linkText, { color: theme.accent }]}>
          {renderPlainWithHighlight(label, theme, highlightQuery, keyPrefix)}
        </Text>
      );
    }

    if (/^https?:\/\//i.test(part)) {
      const cleaned = part.replace(/[.,!?;:]+$/, "");
      const trailing = part.slice(cleaned.length);
      const threadId = parseThreadRefHref(cleaned);
      if (threadId && onOpenThread) {
        return (
          <React.Fragment key={keyPrefix}>
            <Text
              style={[styles.fileLink, { color: theme.accent, backgroundColor: theme.accentBg }]}
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenThread(threadId);
              }}
            >
              {formatInlinePillText(`↳ ${cleaned}`)}
            </Text>
            {trailing || null}
          </React.Fragment>
        );
      }
      return (
        <React.Fragment key={keyPrefix}>
          <Text
            style={[styles.linkText, { color: theme.accent }]}
            onPress={() => {
              void Haptics.selectionAsync();
              void openSafeExternalUrl(cleaned, hostActiveUrl);
            }}
          >
            {renderPlainWithHighlight(cleaned, theme, highlightQuery, keyPrefix)}
          </Text>
          {trailing || null}
        </React.Fragment>
      );
    }

    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      const inner = part.slice(1, -1);
      const fm = FILE_REF_RE.exec(inner.trim());
      if (fm && onOpenFile) {
        return (
          <Text
            key={keyPrefix}
            style={[styles.fileLink, { color: theme.accent, backgroundColor: theme.accentBg }]}
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenFile(fm[1], fm[2] ? Number(fm[2]) : 0);
            }}
          >
            {formatInlinePillText(inner)}
          </Text>
        );
      }
      return (
        <Text
          key={keyPrefix}
          style={[
            styles.inlineCode,
            {
              color: theme.text,
              backgroundColor:
                theme.mode === "light" ? "rgba(15,23,42,0.07)" : "rgba(255,255,255,0.08)",
            },
          ]}
        >
          {renderPlainWithHighlight(inner, theme, highlightQuery, keyPrefix)}
        </Text>
      );
    }

    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      const inner = part.slice(2, -2);
      return (
        <Text key={keyPrefix} style={[styles.bold, { color: theme.text }]}>
          {depth < 2
            ? renderInlineNodes(inner, theme, onOpenFile, onOpenThread, hostActiveUrl, highlightQuery, depth + 1)
            : renderPlainWithHighlight(inner, theme, highlightQuery, keyPrefix)}
        </Text>
      );
    }

    if (part.startsWith("~~") && part.endsWith("~~") && part.length > 4) {
      const inner = part.slice(2, -2);
      return (
        <Text key={keyPrefix} style={{ textDecorationLine: "line-through", color: theme.textMuted }}>
          {renderPlainWithHighlight(inner, theme, highlightQuery, keyPrefix)}
        </Text>
      );
    }

    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      const inner = part.slice(1, -1);
      return (
        <Text key={keyPrefix} style={{ fontStyle: "italic" }}>
          {depth < 2
            ? renderInlineNodes(inner, theme, onOpenFile, onOpenThread, hostActiveUrl, highlightQuery, depth + 1)
            : renderPlainWithHighlight(inner, theme, highlightQuery, keyPrefix)}
        </Text>
      );
    }

    return <Text key={keyPrefix}>{renderPlainWithHighlight(part, theme, highlightQuery, keyPrefix)}</Text>;
  });
}

function formatExternalImageHost(rawUrl: string): string {
  try {
    const p = new URL(rawUrl);
    return p.host + (p.pathname.length > 1 ? p.pathname.slice(0, 32) : "");
  } catch {
    return rawUrl.slice(0, 48);
  }
}

function calloutPalette(kind: CalloutKind, theme: ThemePalette): { color: string; bg: string; icon: string } {
  switch (kind) {
    case "TIP":
      return { color: theme.ok, bg: theme.okBg, icon: "✦" };
    case "WARNING":
      return { color: theme.warn, bg: theme.warnBg, icon: "!" };
    case "CAUTION":
      return { color: theme.err, bg: theme.errBg, icon: "!" };
    case "IMPORTANT":
      return { color: theme.synKeyword, bg: theme.accentBg, icon: "!" };
    case "NOTE":
    default:
      return { color: theme.accent, bg: theme.accentBg, icon: "ℹ" };
  }
}

const MarkdownTable = memo(function MarkdownTable({
  headers,
  aligns,
  rows,
  theme,
  readingScale,
  selectable,
  highlightQuery,
  hostActiveUrl,
  onOpenFile,
  onOpenThread,
  onExpandTable,
}: {
  headers: string[];
  aligns: TableAlign[];
  rows: string[][];
  theme: ThemePalette;
  readingScale: ReadingScale;
  selectable: boolean;
  highlightQuery: string;
  hostActiveUrl?: string;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenThread?: (runId: string) => void;
  onExpandTable?: (table: MarkdownTableData) => void;
}) {
  const { width: winWidth } = useWindowDimensions();
  const [cardWidth, setCardWidth] = useState(() => Math.max(240, winWidth - 30));
  const scrollXRef = useRef(0);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const tableFontSize = Math.max(11.5, Math.round((readingScale.bodySize - 2) * 10) / 10);
  const tableLineHeight = Math.round(tableFontSize * 1.42);

  const colWidths = useMemo(
    () =>
      computeTableColumnWidths(headers, rows, {
        fontSize: tableFontSize,
        containerWidth: Math.max(0, cardWidth - 2),
        minColWidth: 66,
        maxColWidth: 228,
        horizontalPadding: 20,
      }),
    [headers, rows, tableFontSize, cardWidth],
  );

  const totalTableWidth = useMemo(
    () => colWidths.reduce((sum, w) => sum + w, 0),
    [colWidths],
  );

  const isScrollable = totalTableWidth > cardWidth + 6;
  const maxScrollX = Math.max(0, totalTableWidth - cardWidth);
  const syncTableScrollEdges = (x: number, scrollable: boolean, maxX: number) => {
    const left = scrollable && x > 6;
    const right = scrollable && x < maxX - 6;
    setScrollEdges((cur) => (cur.left === left && cur.right === right ? cur : { left, right }));
  };

  useEffect(() => {
    syncTableScrollEdges(scrollXRef.current, isScrollable, maxScrollX);
  }, [isScrollable, maxScrollX]);

  const canScrollLeft = isScrollable && scrollEdges.left;
  const canScrollRight = isScrollable && scrollEdges.right;

  const queryMatchesTable = useMemo(() => {
    if (!highlightQuery) return false;
    const q = highlightQuery.toLowerCase();
    return (
      headers.some((h) => h.toLowerCase().includes(q)) ||
      rows.some((r) => r.some((c) => c.toLowerCase().includes(q)))
    );
  }, [highlightQuery, headers, rows]);

  const isCollapsible = rows.length > COLLAPSE_TABLE_ROWS;
  const isExpanded = !isCollapsible || expanded || queryMatchesTable;
  const visibleRows = useMemo(
    () => (isExpanded ? rows : rows.slice(0, COLLAPSE_TABLE_PREVIEW_ROWS)),
    [isExpanded, rows],
  );

  const zebraBg =
    theme.mode === "light" ? "rgba(15, 23, 42, 0.028)" : "rgba(255, 255, 255, 0.025)";
  const colDividerColor =
    theme.mode === "light" ? "rgba(15, 23, 42, 0.07)" : "rgba(255, 255, 255, 0.055)";

  const tableGridNode = useMemo(() => {
    const renderCellInline = (input: string) =>
      renderInlineNodes(input, theme, onOpenFile, onOpenThread, hostActiveUrl, highlightQuery);
    return (
      <View style={{ width: totalTableWidth }}>
        {/* Column Header Row */}
        <View
          style={[
            styles.tableRow,
            {
              backgroundColor: theme.bgElevated,
              borderBottomColor: theme.borderStrong,
            },
          ]}
        >
          {headers.map((h, hi) => (
            <View
              key={hi}
              style={[
                styles.tableCellWrap,
                { width: colWidths[hi] },
                hi < headers.length - 1 && {
                  borderRightWidth: StyleSheet.hairlineWidth,
                  borderRightColor: colDividerColor,
                },
              ]}
            >
              <Text
                selectable={selectable}
                style={[
                  styles.tableHeadTxt,
                  {
                    color: theme.text,
                    fontSize: tableFontSize,
                    lineHeight: tableLineHeight,
                    textAlign: aligns[hi] ?? "left",
                  },
                ]}
              >
                {renderCellInline(h)}
              </Text>
            </View>
          ))}
        </View>

        {/* Body Rows */}
        {visibleRows.map((row, ri) => (
          <View
            key={ri}
            style={[
              styles.tableRow,
              ri % 2 === 1 && { backgroundColor: zebraBg },
              ri < visibleRows.length - 1
                ? { borderBottomColor: theme.border }
                : { borderBottomWidth: 0 },
            ]}
          >
            {headers.map((_h, ci) => (
              <View
                key={ci}
                style={[
                  styles.tableCellWrap,
                  { width: colWidths[ci] },
                  ci < headers.length - 1 && {
                    borderRightWidth: StyleSheet.hairlineWidth,
                    borderRightColor: colDividerColor,
                  },
                ]}
              >
                <Text
                  selectable={selectable}
                  style={[
                    styles.tableBodyTxt,
                    {
                      color: theme.textSoft,
                      fontSize: tableFontSize,
                      lineHeight: tableLineHeight,
                      textAlign: aligns[ci] ?? "left",
                    },
                  ]}
                >
                  {renderCellInline(row[ci] ?? "")}
                </Text>
              </View>
            ))}
          </View>
        ))}
      </View>
    );
  }, [
    totalTableWidth,
    theme,
    headers,
    colWidths,
    colDividerColor,
    selectable,
    tableFontSize,
    tableLineHeight,
    aligns,
    visibleRows,
    zebraBg,
    onOpenFile,
    onOpenThread,
    hostActiveUrl,
    highlightQuery,
  ]);

  const onCopyTable = async () => {
    const md = formatTableAsMarkdown(headers, aligns, rows);
    if (!md) return;
    await Clipboard.setStringAsync(md);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1400);
  };

  return (
    <View
      style={[styles.tableCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
      onLayout={(e) => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 40 && Math.abs(w - cardWidth) > 2) setCardWidth(w);
      }}
      onTouchStart={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchStart}
      onTouchEnd={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchEnd}
      onTouchCancel={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchCancel}
    >
      {/* Calm Table Header Bar */}
      <View
        style={[
          styles.tableToolbar,
          { borderBottomColor: theme.border, backgroundColor: theme.bgElevated },
        ]}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
          <Text style={[styles.codeLang, { color: theme.textMuted }]}>TABLE</Text>
          <Text style={[styles.codeLineBadge, { color: theme.textDim }]}>
            {headers.length}×{rows.length}
          </Text>
          {isScrollable && (
            <View
              style={[
                styles.tableScrollHintPill,
                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
            >
              <Text style={[styles.tableScrollHintTxt, { color: theme.accent }]}>
                {canScrollLeft && canScrollRight
                  ? "← Scroll →"
                  : canScrollRight
                    ? "Swipe →"
                    : "← Start"}
              </Text>
            </View>
          )}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 11 }}>
          {onExpandTable && (
            <Pressable
              style={({ pressed }) => pressStyle(pressed, 0.92)}
              onPress={() => {
                void Haptics.selectionAsync();
                onExpandTable({ headers, aligns, rows });
              }}
              hitSlop={8}
            >
              <Text style={[styles.codeCopy, { color: theme.textMuted }]}>⤢</Text>
            </Pressable>
          )}
          <Pressable
            style={({ pressed }) => pressStyle(pressed, 0.92)}
            onPress={() => void onCopyTable()}
            hitSlop={8}
          >
            <Text style={[styles.codeCopy, { color: copied ? theme.ok : theme.textSoft }]}>
              {copied ? "Copied" : "Copy"}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Horizontally Scrollable Pixel-Aligned Grid */}
      <View style={{ position: "relative" }}>
        <ScrollView
          horizontal
          nestedScrollEnabled
          directionalLockEnabled
          bounces={Platform.OS === "ios"}
          decelerationRate="normal"
          showsHorizontalScrollIndicator
          indicatorStyle={theme.mode === "light" ? "black" : "white"}
          scrollEventThrottle={32}
          style={styles.tableInnerScroll}
          onScroll={(e) => {
            const x = Math.round(e.nativeEvent.contentOffset.x);
            scrollXRef.current = x;
            syncTableScrollEdges(x, isScrollable, maxScrollX);
          }}
          {...HORIZONTAL_SWIPE_LOCK_PROPS}
        >
          {tableGridNode}
        </ScrollView>

        {canScrollLeft && (
          <View
            pointerEvents="none"
            style={[styles.scrollEdgeIndicatorLeft, { backgroundColor: theme.accent }]}
          />
        )}
        {canScrollRight && (
          <View
            pointerEvents="none"
            style={[styles.scrollEdgeIndicatorRight, { backgroundColor: theme.accent }]}
          />
        )}
      </View>

      {isCollapsible && !queryMatchesTable && (
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            animateLayoutEase(200);
            setExpanded((v) => !v);
          }}
          style={({ pressed }) => [
            styles.codeCollapseBar,
            { borderTopColor: theme.border, backgroundColor: theme.bgElevated },
            pressStyle(pressed, 0.99),
          ]}
        >
          <Text style={[styles.codeCollapseTxt, { color: theme.accent }]}>
            {isExpanded
              ? "Collapse table ▴"
              : `Show all ${rows.length} rows (${rows.length - COLLAPSE_TABLE_PREVIEW_ROWS} more) ▾`}
          </Text>
        </Pressable>
      )}
    </View>
  );
});

const MarkdownBlockView = memo(
  function MarkdownBlockView({
    block: b,
    blockIdx,
    stepId,
    theme,
    readingScale,
    host,
    selectable,
    highlightQuery,
    onOpenFile,
    onOpenThread,
    onPreviewImage,
    onOpenHtmlFullscreen,
    onSubmitInlinePrompt,
    onExpandCode,
    onExpandTable,
    onRunCommand,
  }: {
    block: Block;
    blockIdx: number;
    stepId?: string;
    theme: ThemePalette;
    readingScale: ReadingScale;
    host?: PairedHost;
    selectable: boolean;
    highlightQuery: string;
    onOpenFile?: (path: string, line?: number) => void;
    onOpenThread?: (runId: string) => void;
    onPreviewImage?: (source: AuthImageSource, alt: string) => void;
    onOpenHtmlFullscreen?: (payload: MobileHtmlFullscreenPayload) => void;
    onSubmitInlinePrompt?: (formattedText: string) => void | Promise<void>;
    onExpandCode?: (lang: string, code: string) => void;
    onExpandTable?: (table: MarkdownTableData) => void;
    onRunCommand?: (cmd: string) => void;
  }) {
    const renderInline = (input: string) =>
      renderInlineNodes(input, theme, onOpenFile, onOpenThread, host?.activeUrl, highlightQuery);

    if (b.type === "code") {
      return (
        <CodeBlock
          lang={b.lang}
          code={b.text}
          closed={b.closed}
          host={host}
          selectable={selectable}
          highlightQuery={highlightQuery}
          onExpandCode={onExpandCode}
          onRunCommand={onRunCommand}
          onPreviewImage={onPreviewImage}
          onOpenHtmlFullscreen={onOpenHtmlFullscreen}
        />
      );
    }
    if (b.type === "duet_ask") {
      const inlineKey = makeInlinePromptKey(stepId, blockIdx, b.specJson);
      const savedResolution = getInlinePromptResolution(inlineKey);
      return (
        <MobilePromptCard
          specJson={b.specJson}
          title={b.title}
          status={savedResolution?.status}
          responseJson={
            savedResolution ? JSON.stringify({ answers: savedResolution.answers }) : undefined
          }
          inlineMode
          hostUrl={host?.activeUrl ?? ""}
          onSubmit={
            onSubmitInlinePrompt
              ? async (ans, formatted) => {
                  await onSubmitInlinePrompt(formatted);
                  const parsedSpec = parsePromptSpec(b.specJson, b.title);
                  const isSecret = Boolean(
                    parsedSpec?.is_secret ||
                      parsedSpec?.questions.some((q) => q.type === "secret"),
                  );
                  const persistedAnswers: Record<string, unknown> = isSecret
                    ? Object.fromEntries(Object.keys(ans).map((k) => [k, "••••••••"]))
                    : ans;
                  setInlinePromptResolution(inlineKey, {
                    status: "answered",
                    answers: persistedAnswers,
                  });
                }
              : undefined
          }
        />
      );
    }
    if (b.type === "visual_card") {
      return (
        <VisualCardBlock
          label={b.label}
          lang={b.lang}
          code={b.code}
          closed={b.closed}
          host={host}
          onPreviewImage={onPreviewImage}
          onOpenHtmlFullscreen={onOpenHtmlFullscreen}
          onExpandCode={onExpandCode}
        />
      );
    }
    if (b.type === "table") {
      return (
        <MarkdownTable
          headers={b.headers}
          aligns={b.aligns}
          rows={b.rows}
          theme={theme}
          readingScale={readingScale}
          selectable={selectable}
          highlightQuery={highlightQuery}
          hostActiveUrl={host?.activeUrl}
          onOpenFile={onOpenFile}
          onOpenThread={onOpenThread}
          onExpandTable={onExpandTable}
        />
      );
    }
    if (b.type === "hr") {
      return <View style={[styles.hr, { backgroundColor: theme.border }]} />;
    }
    if (b.type === "callout") {
      const pal = calloutPalette(b.kind, theme);
      return (
        <View
          style={[
            styles.calloutBox,
            {
              borderLeftColor: pal.color,
              borderColor: theme.border,
              backgroundColor: pal.bg,
            },
          ]}
        >
          <Text style={[styles.calloutLabel, { color: pal.color }]}>
            {pal.icon} {b.kind}
          </Text>
          {b.text ? (
            <Text
              selectable={selectable}
              style={{
                fontSize: readingScale.quoteSize,
                lineHeight: readingScale.quoteLineHeight,
                color: theme.text,
              }}
            >
              {renderInline(b.text)}
            </Text>
          ) : null}
        </View>
      );
    }
    if (b.type === "quote") {
      return (
        <View style={[styles.quoteBox, { borderLeftColor: theme.borderStrong }]}>
          <Text
            selectable={selectable}
            style={{
              fontSize: readingScale.quoteSize,
              lineHeight: readingScale.quoteLineHeight,
              color: theme.textSoft,
            }}
          >
            {renderInline(b.text)}
          </Text>
        </View>
      );
    }
    if (b.type === "image") {
      const thumbSrc = authImageSource(host, b.url, 640);
      const fullSrc = authImageSource(host, b.url);
      if (thumbSrc && fullSrc) {
        return (
          <Pressable
            style={[styles.imgCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
            onPress={() => onPreviewImage?.(fullSrc, b.alt)}
          >
            <Image source={thumbSrc} style={styles.imgPreview} resizeMode="contain" />
          </Pressable>
        );
      }
      return (
        <Pressable
          style={[styles.extImgCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
          onPress={() => {
            void Haptics.selectionAsync();
            void openSafeExternalUrl(b.url, host?.activeUrl);
          }}
        >
          <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 }}>
            <Text style={[styles.extImgTitle, { color: theme.text }]} numberOfLines={1}>
              {b.alt || "External Image"}
            </Text>
            <Text style={[styles.extImgUrl, { color: theme.textMuted }]} numberOfLines={1}>
              {formatExternalImageHost(b.url)}
            </Text>
          </View>
          <Text style={[styles.extImgAction, { color: theme.accent }]}>Open ↗</Text>
        </Pressable>
      );
    }
    if (b.type === "heading") {
      const hSize =
        b.level === 1
          ? readingScale.h1Size
          : b.level === 2
            ? readingScale.h2Size
            : b.level === 3
              ? readingScale.h3Size
              : readingScale.bodySize;
      return (
        <Text
          selectable={selectable}
          style={[
            styles.heading,
            {
              color: theme.text,
              fontSize: hSize,
              lineHeight: Math.round(hSize * 1.35),
            },
          ]}
        >
          {renderInline(b.text)}
        </Text>
      );
    }
    if (b.type === "list") {
      return (
        <View style={styles.list}>
          {b.items.map((item, li) => {
            const taskM = /^\[( |x|X)\]\s+(.*)$/.exec(item.text);
            const checked = taskM ? taskM[1].toLowerCase() === "x" : false;
            const bodyText = taskM ? taskM[2] : item.text;
            const markerTxt = taskM ? (checked ? "☑" : "☐") : item.marker;
            return (
              <View key={li} style={[styles.listRow, { paddingLeft: 10 + item.depth * 16 }]}>
                <Text
                  style={[
                    styles.bullet,
                    {
                      color: taskM ? (checked ? theme.ok : theme.textMuted) : theme.textMuted,
                      lineHeight: readingScale.bodyLineHeight,
                    },
                  ]}
                >
                  {markerTxt}
                </Text>
                <Text
                  selectable={selectable}
                  style={{
                    fontSize: readingScale.bodySize,
                    lineHeight: readingScale.bodyLineHeight,
                    color: checked ? theme.textMuted : theme.text,
                    textDecorationLine: checked ? "line-through" : "none",
                    flexShrink: 1,
                  }}
                >
                  {renderInline(bodyText)}
                </Text>
              </View>
            );
          })}
        </View>
      );
    }
    return (
      <Text
        selectable={selectable}
        style={{
          fontSize: readingScale.bodySize,
          lineHeight: readingScale.bodyLineHeight,
          color: theme.text,
        }}
      >
        {renderInline(b.text)}
      </Text>
    );
  },
  (prev, next) =>
    prev.blockIdx === next.blockIdx &&
    prev.stepId === next.stepId &&
    prev.theme === next.theme &&
    prev.readingScale === next.readingScale &&
    prev.selectable === next.selectable &&
    prev.highlightQuery === next.highlightQuery &&
    prev.host?.id === next.host?.id &&
    prev.host?.activeUrl === next.host?.activeUrl &&
    prev.host?.token === next.host?.token &&
    prev.onOpenFile === next.onOpenFile &&
    prev.onOpenThread === next.onOpenThread &&
    prev.onPreviewImage === next.onPreviewImage &&
    prev.onOpenHtmlFullscreen === next.onOpenHtmlFullscreen &&
    prev.onSubmitInlinePrompt === next.onSubmitInlinePrompt &&
    prev.onExpandCode === next.onExpandCode &&
    prev.onExpandTable === next.onExpandTable &&
    prev.onRunCommand === next.onRunCommand &&
    blockEqual(prev.block, next.block),
);

function findSafePrefixSplit(cleaned: string, startFrom = 0): number {
  let inFence = false;
  let lastBlankSplit = startFrom > 0 ? startFrom : 0;
  let pos = startFrom > 0 ? startFrom : 0;
  while (pos < cleaned.length) {
    const nl = cleaned.indexOf("\n", pos);
    const end = nl >= 0 ? nl : cleaned.length;
    const line = cleaned.slice(pos, end);
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
    } else if (!inFence && trimmed === "" && pos > 0) {
      lastBlankSplit = end + (nl >= 0 ? 1 : 0);
    }
    if (nl < 0) break;
    pos = nl + 1;
  }
  return lastBlankSplit;
}

function stabilizeStreamingTail(md: string): string {
  if (!md) return md;
  const lastNl = md.lastIndexOf("\n");
  const prefix = lastNl >= 0 ? md.slice(0, lastNl + 1) : "";
  let tail = lastNl >= 0 ? md.slice(lastNl + 1) : md;
  if (!tail) return md;
  const incompleteImg = tail.match(/!\[[^\]]*\]\([^)\n]*$/);
  if (incompleteImg && incompleteImg.index !== undefined) {
    tail = tail.slice(0, incompleteImg.index);
  }
  const incompleteLink = tail.match(/(\[[^\]\n]+\])\([^)\n]*$/);
  if (incompleteLink && incompleteLink.index !== undefined) {
    tail = `${tail.slice(0, incompleteLink.index)}${incompleteLink[1]}(#)`;
  }
  let inCode = false;
  let openCodePos = -1;
  for (let i = 0; i < tail.length; i++) {
    const ch = tail[i];
    if (ch === "\\" && !inCode) {
      i += 1;
      continue;
    }
    if (ch === "`") {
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
    return prefix + (openCodePos === tail.length - 1 ? tail.slice(0, -1) : `${tail}\``);
  }
  for (const delim of ["**", "~~"] as const) {
    let inside = false;
    let count = 0;
    let lastOpen = -1;
    for (let i = 0; i < tail.length; i++) {
      if (tail[i] === "\\" && !inside) {
        i += 1;
        continue;
      }
      if (tail[i] === "`") {
        inside = !inside;
        continue;
      }
      if (!inside && tail[i] === delim[0] && tail[i + 1] === delim[1]) {
        count += 1;
        lastOpen = i;
        i += 1;
      }
    }
    if (count % 2 === 1 && lastOpen >= 0) {
      const after = tail.slice(lastOpen + 2);
      if (after.length === 0) tail = tail.slice(0, lastOpen);
      else if (after.trim().length > 0 && !/^\s/.test(after)) tail = `${tail.trimEnd()}${delim}`;
    }
  }
  return prefix + tail;
}

export const MarkdownView = memo(function MarkdownView({
  text,
  stepId,
  host,
  selectable = true,
  streaming = false,
  highlightQuery = "",
  onOpenFile,
  onOpenThread,
  onPreviewImage,
  onOpenHtmlFullscreen,
  onSubmitInlinePrompt,
  onExpandCode,
  onExpandTable,
  onRunCommand,
}: {
  text: string;
  stepId?: string;
  host?: PairedHost;
  selectable?: boolean;
  streaming?: boolean;
  highlightQuery?: string;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenThread?: (runId: string) => void;
  onPreviewImage?: (source: AuthImageSource, alt: string) => void;
  onOpenHtmlFullscreen?: (payload: MobileHtmlFullscreenPayload) => void;
  onSubmitInlinePrompt?: (formattedText: string) => void | Promise<void>;
  onExpandCode?: (lang: string, code: string) => void;
  onExpandTable?: (table: MarkdownTableData) => void;
  onRunCommand?: (cmd: string) => void;
}) {
  const { theme, readingScale } = useTheme();
  const prefixCacheRef = useRef<{ prefix: string; blocks: Block[]; isSplitPrefix: boolean }>({
    prefix: "",
    blocks: [],
    isSplitPrefix: false,
  });

  const blocks = useMemo(() => {
    let cleaned = text || "";
    if (cleaned.includes("\r")) cleaned = cleaned.replace(/\r\n/g, "\n");
    if (cleaned.includes("<!--")) cleaned = cleaned.replace(/<!--[\s\S]*?-->/g, "");
    if (!cleaned) {
      prefixCacheRef.current = { prefix: "", blocks: [], isSplitPrefix: false };
      return [];
    }
    const cache = prefixCacheRef.current;
    const canResume =
      cache.isSplitPrefix &&
      cache.prefix.length > 0 &&
      cleaned.length >= cache.prefix.length &&
      cleaned.startsWith(cache.prefix);
    const scanFrom = canResume ? cache.prefix.length : 0;
    const splitAt = findSafePrefixSplit(cleaned, scanFrom);
    if (splitAt > 0 && splitAt < cleaned.length) {
      const prefix = cleaned.slice(0, splitAt);
      const rawTail = cleaned.slice(splitAt);
      const tail = streaming ? stabilizeStreamingTail(rawTail) : rawTail;
      let prefixBlocks: Block[];
      if (canResume && splitAt === cache.prefix.length) {
        prefixBlocks = cache.blocks;
      } else if (canResume && splitAt > cache.prefix.length) {
        const delta = cleaned.slice(cache.prefix.length, splitAt);
        const deltaBlocks = parseBlocks(delta, true);
        prefixBlocks = deltaBlocks.length > 0 ? [...cache.blocks, ...deltaBlocks] : cache.blocks;
        prefixCacheRef.current = { prefix, blocks: prefixBlocks, isSplitPrefix: true };
      } else {
        prefixBlocks = parseBlocks(prefix, true);
        prefixCacheRef.current = { prefix, blocks: prefixBlocks, isSplitPrefix: true };
      }
      const tailBlocks = parseBlocks(tail, true);
      return tailBlocks.length > 0 ? [...prefixBlocks, ...tailBlocks] : prefixBlocks;
    }
    const effective = streaming ? stabilizeStreamingTail(cleaned) : cleaned;
    const all = parseBlocks(effective, true);
    prefixCacheRef.current = { prefix: cleaned, blocks: all, isSplitPrefix: false };
    return all;
  }, [text, streaming]);

  if (blocks.length === 0) return null;

  return (
    <View style={{ gap: readingScale.blockGap }}>
      {blocks.map((b, idx) => (
        <MarkdownBlockView
          key={idx}
          block={b}
          blockIdx={idx}
          stepId={stepId}
          theme={theme}
          readingScale={readingScale}
          host={host}
          selectable={selectable}
          highlightQuery={highlightQuery}
          onOpenFile={onOpenFile}
          onOpenThread={onOpenThread}
          onPreviewImage={onPreviewImage}
          onOpenHtmlFullscreen={onOpenHtmlFullscreen}
          onSubmitInlinePrompt={onSubmitInlinePrompt}
          onExpandCode={onExpandCode}
          onExpandTable={onExpandTable}
          onRunCommand={onRunCommand}
        />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  bold: {
    fontWeight: "600",
  },
  inlineCode: {
    fontFamily: MONO_FONT,
    fontSize: 13,
  },
  fileLink: {
    fontFamily: MONO_FONT,
    fontSize: 12.5,
    fontWeight: "500",
  },
  linkText: {
    textDecorationLine: "underline",
  },
  heading: {
    fontWeight: "600",
    marginTop: 4,
  },
  list: { gap: 5 },
  listRow: { flexDirection: "row", gap: 8, paddingLeft: 10, maxWidth: "100%" },
  bullet: { fontSize: 14, minWidth: 14, flexShrink: 0 },
  hr: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  quoteBox: { borderLeftWidth: 2.5, paddingLeft: 10, paddingVertical: 2 },
  calloutBox: {
    borderLeftWidth: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  calloutLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  codeBox: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
  },
  codeScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  codeHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    gap: 8,
  },
  codeLang: {
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  codeLineBadge: {
    fontSize: 10,
    fontFamily: MONO_FONT,
  },
  codeCopy: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  codeText: {
    padding: 10,
    fontFamily: MONO_FONT,
  },
  codeNumRow: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  codeLineNum: {
    fontFamily: MONO_FONT,
    textAlign: "right",
    paddingRight: 8,
    userSelect: "none",
  },
  codeCollapseBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
    alignItems: "center",
  },
  codeCollapseTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  visualCard: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
  },
  visualHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 9,
    maxWidth: "100%",
  },
  visualTitle: {
    fontSize: 13,
    fontWeight: "600",
  },
  tableCard: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
  },
  tableToolbar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  tableScrollHintPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tableScrollHintTxt: {
    fontSize: 9.5,
    fontWeight: "700",
    letterSpacing: 0.2,
  },
  tableInnerScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  tableRow: {
    flexDirection: "row",
    alignItems: "stretch",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tableCellWrap: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    justifyContent: "center",
  },
  tableHeadTxt: {
    fontWeight: "600",
  },
  tableBodyTxt: {
    fontWeight: "400",
  },
  scrollEdgeIndicatorLeft: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    width: 2.5,
    opacity: 0.48,
  },
  scrollEdgeIndicatorRight: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    width: 2.5,
    opacity: 0.48,
  },
  imgCard: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
  },
  imgPreview: {
    width: "100%",
    height: 210,
  },
  extImgCard: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    maxWidth: "100%",
  },
  extImgTitle: {
    fontSize: 13,
    fontWeight: "600",
  },
  extImgUrl: {
    fontSize: 11,
    fontFamily: MONO_FONT,
  },
  extImgAction: {
    fontSize: 12,
    fontWeight: "600",
    flexShrink: 0,
  },
});
