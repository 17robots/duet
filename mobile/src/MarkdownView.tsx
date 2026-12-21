import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { type AuthImageSource, authImageSource, duetApi, openSafeExternalUrl } from "./api";
import { MONO_FONT, useTheme } from "./theme";
import { formatInlinePillText } from "./threadUtils";
import type { PairedHost } from "./types";

let swipeLockUntil = 0;

export function lockHorizontalSwipe(locked: boolean) {
  swipeLockUntil = locked ? Date.now() + 900 : 0;
}

export function isHorizontalSwipeLocked(): boolean {
  return Date.now() < swipeLockUntil;
}

/** Shared gesture props for nested horizontal ScrollViews to suppress parent column swipe. */
export const HORIZONTAL_SWIPE_LOCK_PROPS = {
  onTouchStart: () => lockHorizontalSwipe(true),
  onTouchEnd: () => lockHorizontalSwipe(false),
  onTouchCancel: () => lockHorizontalSwipe(false),
  onScrollBeginDrag: () => lockHorizontalSwipe(true),
  onScrollEndDrag: () => lockHorizontalSwipe(false),
} as const;

type ListItem = { depth: number; marker: string; text: string };

type Block =
  | { type: "code"; lang?: string; text: string }
  | { type: "duet_ask"; title: string; questions: string[] }
  | { type: "visual_card"; label: string; lang: string; code: string }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "heading"; level: number; text: string }
  | { type: "quote"; text: string }
  | { type: "hr" }
  | { type: "list"; items: ListItem[] }
  | { type: "image"; alt: string; url: string }
  | { type: "paragraph"; text: string };

const FILE_REF_RE =
  /^([A-Za-z0-9_./-]+\.(?:dyn|dcf|tsx?|jsx?|css|scss|html|json|md|py|rs|go|c|cc|cpp|h|hpp|zig|lua|sh|bash|sql|toml|ya?ml|txt|env|lock))(?::(\d+)(?:-\d+)?)?$/;

const IMG_LINE_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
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

function parseDuetAskBlock(raw: string): { title: string; questions: string[] } | null {
  try {
    const obj = JSON.parse(raw) as {
      title?: string;
      question?: string;
      questions?: Array<{ question?: string; header?: string }>;
    };
    if (!obj || typeof obj !== "object") return null;
    const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : "Interactive Question";
    const qs: string[] = [];
    if (Array.isArray(obj.questions)) {
      for (const q of obj.questions) {
        if (q && typeof q.question === "string" && q.question.trim()) {
          qs.push(q.question.trim());
        }
      }
    } else if (typeof obj.question === "string" && obj.question.trim()) {
      qs.push(obj.question.trim());
    }
    if (qs.length === 0) return null;
    return { title, questions: qs };
  } catch {
    return null;
  }
}

function parseBlocks(raw: string, alreadyCleaned = false): Block[] {
  const blocks: Block[] = [];
  const cleaned = alreadyCleaned
    ? raw || ""
    : (raw || "").replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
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
      if (i < lines.length) i += 1;
      const body = buf.join("\n");
      if (lang === "duet-ask" || lang === "question" || lang === "ask-question") {
        const parsedAsk = parseDuetAskBlock(body);
        if (parsedAsk) {
          blocks.push({ type: "duet_ask", title: parsedAsk.title, questions: parsedAsk.questions });
          continue;
        }
      }
      if (lang === "html-render" || lang === "html-preview" || lang === "duet-html" || lang === "svg") {
        blocks.push({
          type: "visual_card",
          label: lang === "svg" ? "SVG Graphic" : "Interactive HTML Visual",
          lang,
          code: body,
        });
        continue;
      }
      blocks.push({ type: "code", lang, text: body });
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

    const hMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (hMatch) {
      blocks.push({ type: "heading", level: Math.min(3, hMatch[1].length), text: hMatch[2] });
      i += 1;
      continue;
    }

    // GFM Markdown table: header row + separator row + body rows
    if (trimmed.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const headers = parseTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && !lines[i].trimStart().startsWith("```")) {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", text: qLines.join("\n") });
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
      if (/^#{1,4}\s+/.test(ct)) break;
      if (/^([-*_])\1{2,}$/.test(ct)) break;
      if (ct.startsWith(">")) break;
      if (/^\s*[-*+•]\s+/.test(cur) || /^\s*\d+\.\s+/.test(cur)) break;
      if (ct.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) break;
      pBuf.push(cur);
      i += 1;
    }
    // Guarantee forward progress even on unexpected edge-case lines
    if (i === startI) {
      pBuf.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: pBuf.join("\n") });
  }
  return blocks;
}

const CodeBlock = memo(function CodeBlock({
  lang,
  code,
  onRunInLab,
}: {
  lang?: string;
  code: string;
  onRunInLab?: (lang: string, code: string) => void;
}) {
  const { theme } = useTheme();
  const [copied, setCopied] = useState(false);
  const [wrapped, setWrapped] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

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

  return (
    <View
      style={[styles.codeBox, { borderColor: theme.border, backgroundColor: theme.bgCode }]}
      onTouchStart={() => lockHorizontalSwipe(true)}
      onTouchEnd={() => lockHorizontalSwipe(false)}
      onTouchCancel={() => lockHorizontalSwipe(false)}
    >
      <View style={[styles.codeHeader, { borderBottomColor: theme.border }]}>
        <Text style={[styles.codeLang, { color: theme.textMuted }]}>{lang || "code"}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          {onRunInLab && lang && !/^(text|txt|markdown|md|diff|json|yaml|toml)$/i.test(lang) ? (
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                onRunInLab(lang, code);
              }}
              hitSlop={8}
            >
              <Text style={[styles.codeCopy, { color: theme.accent }]}>▶ Lab</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={() => setWrapped((v) => !v)} hitSlop={8}>
            <Text style={[styles.codeCopy, { color: wrapped ? theme.accent : theme.textMuted }]}>
              Wrap
            </Text>
          </Pressable>
          <Pressable onPress={() => void onCopy()} hitSlop={8}>
            <Text style={[styles.codeCopy, { color: copied ? theme.ok : theme.textSoft }]}>
              {copied ? "Copied" : "Copy"}
            </Text>
          </Pressable>
        </View>
      </View>
      {wrapped ? (
        <Text style={[styles.codeText, { color: theme.text }]}>{code}</Text>
      ) : (
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          onScrollBeginDrag={() => lockHorizontalSwipe(true)}
          onScrollEndDrag={() => lockHorizontalSwipe(false)}
        >
          <Text style={[styles.codeText, { color: theme.text }]}>{code}</Text>
        </ScrollView>
      )}
    </View>
  );
});

const VisualCardBlock = memo(function VisualCardBlock({
  label,
  lang,
  code,
  host,
  onPreviewImage,
}: {
  label: string;
  lang: string;
  code: string;
  host?: PairedHost;
  onPreviewImage?: (source: AuthImageSource, alt: string) => void;
}) {
  const { theme } = useTheme();
  const [showCode, setShowCode] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewErr, setPreviewErr] = useState("");

  useEffect(() => {
    setPreviewUrl("");
    setPreviewErr("");
  }, [code, lang]);

  const renderVisual = async () => {
    if (!host || rendering) return;
    setRendering(true);
    setPreviewErr("");
    try {
      const htmlDoc =
        lang === "svg"
          ? `<!doctype html><html><body style="margin:0;padding:12px;background:transparent;display:flex;justify-content:center;">${code}</body></html>`
          : code;
      const res = await duetApi.htmlPreview(host, {
        html: htmlDoc,
        width: 640,
        appearance: theme.mode === "light" ? "light" : "dark",
      });
      if (!res.ok || !res.screenshot_url) {
        throw new Error(res.error || "Preview render unavailable");
      }
      setPreviewUrl(res.screenshot_url);
    } catch (e) {
      setPreviewErr(e instanceof Error ? e.message : "Could not render visual");
    } finally {
      setRendering(false);
    }
  };

  const imgSrc = previewUrl ? authImageSource(host, previewUrl) : null;

  return (
    <View style={[styles.visualCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
      <View style={styles.visualHead}>
        <Pressable style={{ flex: 1 }} onPress={() => setShowCode((v) => !v)}>
          <Text style={[styles.visualTitle, { color: theme.accent }]}>◇ {label}</Text>
        </Pressable>
        {host && (
          <Pressable
            onPress={() => void renderVisual()}
            disabled={rendering}
            hitSlop={6}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 6,
              backgroundColor: theme.accentBg,
              borderWidth: 1,
              borderColor: theme.accentBorder,
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: "600", color: theme.accent }}>
              {rendering ? "…" : previewUrl ? "↻ Render" : "Render"}
            </Text>
          </Pressable>
        )}
        <Pressable onPress={() => setShowCode((v) => !v)} hitSlop={6}>
          <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
            {showCode ? "Hide ▾" : "Source ›"}
          </Text>
        </Pressable>
      </View>
      {rendering ? <ActivityIndicator color={theme.accent} style={{ paddingVertical: 12 }} /> : null}
      {previewErr ? (
        <Text style={{ color: theme.err, fontSize: 11, paddingHorizontal: 10, paddingBottom: 8 }}>
          {previewErr}
        </Text>
      ) : null}
      {imgSrc ? (
        <Pressable
          onPress={() => onPreviewImage?.(imgSrc, label)}
          style={{ padding: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }}
        >
          <Image source={imgSrc} style={{ width: "100%", height: 220, borderRadius: 6 }} resizeMode="contain" />
        </Pressable>
      ) : null}
      {showCode && <CodeBlock lang={lang} code={code} />}
    </View>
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
      return b.type === "visual_card" && a.label === b.label && a.lang === b.lang && a.code === b.code;
    case "heading":
      return b.type === "heading" && a.level === b.level && a.text === b.text;
    case "quote":
      return b.type === "quote" && a.text === b.text;
    case "paragraph":
      return b.type === "paragraph" && a.text === b.text;
    case "image":
      return b.type === "image" && a.alt === b.alt && a.url === b.url;
    case "duet_ask":
      return (
        b.type === "duet_ask" &&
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

function renderInlineNodes(
  input: string,
  theme: ReturnType<typeof useTheme>["theme"],
  onOpenFile?: (path: string, line?: number) => void,
  hostActiveUrl?: string,
): React.ReactNode[] {
  const parts = input.split(
    /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|~~[^~]+~~|\*(?!\s)[^*]+(?<!\s)\*)/g,
  );
  return parts.map((part, idx) => {
    if (!part) return null;
    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (linkMatch) {
      const label = linkMatch[1].replace(/^`|`$/g, "");
      const href = linkMatch[2];
      const local = parseLocalHref(href);
      if (local && onOpenFile) {
        return (
          <Text
            key={idx}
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
            key={idx}
            style={[styles.linkText, { color: theme.accent }]}
            onPress={() => {
              void Haptics.selectionAsync();
              void openSafeExternalUrl(href, hostActiveUrl);
            }}
          >
            {label}
          </Text>
        );
      }
      return (
        <Text key={idx} style={[styles.linkText, { color: theme.accent }]}>
          {label}
        </Text>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      const inner = part.slice(1, -1);
      const fm = FILE_REF_RE.exec(inner.trim());
      if (fm && onOpenFile) {
        return (
          <Text
            key={idx}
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
          key={idx}
          style={[
            styles.inlineCode,
            {
              color: theme.text,
              backgroundColor:
                theme.mode === "light" ? "rgba(15,23,42,0.07)" : "rgba(255,255,255,0.08)",
            },
          ]}
        >
          {inner}
        </Text>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <Text key={idx} style={[styles.bold, { color: theme.text }]}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    if (part.startsWith("~~") && part.endsWith("~~") && part.length > 4) {
      return (
        <Text key={idx} style={{ textDecorationLine: "line-through", color: theme.textMuted }}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <Text key={idx} style={{ fontStyle: "italic" }}>
          {part.slice(1, -1)}
        </Text>
      );
    }
    return <Text key={idx}>{part}</Text>;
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

const MarkdownBlockView = memo(
  function MarkdownBlockView({
    block: b,
    theme,
    host,
    onOpenFile,
    onPreviewImage,
    onRunInLab,
  }: {
    block: Block;
    theme: ReturnType<typeof useTheme>["theme"];
    host?: PairedHost;
    onOpenFile?: (path: string, line?: number) => void;
    onPreviewImage?: (source: AuthImageSource, alt: string) => void;
    onRunInLab?: (lang: string, code: string) => void;
  }) {
    const renderInline = (input: string) =>
      renderInlineNodes(input, theme, onOpenFile, host?.activeUrl);

    if (b.type === "code") {
      return <CodeBlock lang={b.lang} code={b.text} onRunInLab={onRunInLab} />;
    }
    if (b.type === "duet_ask") {
      return (
        <View
          style={[styles.askSummaryCard, { borderColor: theme.borderStrong, backgroundColor: theme.bgCard }]}
        >
          <Text style={[styles.askSummaryTitle, { color: theme.accent }]}>? {b.title}</Text>
          {b.questions.map((q, qi) => (
            <Text key={qi} style={[styles.askSummaryQ, { color: theme.textSoft }]}>
              {b.questions.length > 1 ? `${qi + 1}. ` : ""}
              {q}
            </Text>
          ))}
        </View>
      );
    }
    if (b.type === "visual_card") {
      return (
        <VisualCardBlock
          label={b.label}
          lang={b.lang}
          code={b.code}
          host={host}
          onPreviewImage={onPreviewImage}
        />
      );
    }
    if (b.type === "table") {
      return (
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          style={[styles.tableScroll, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
          onTouchStart={() => lockHorizontalSwipe(true)}
          onTouchEnd={() => lockHorizontalSwipe(false)}
          onTouchCancel={() => lockHorizontalSwipe(false)}
          onScrollBeginDrag={() => lockHorizontalSwipe(true)}
          onScrollEndDrag={() => lockHorizontalSwipe(false)}
        >
          <View>
            <View style={[styles.tableRow, { backgroundColor: theme.bgElevated, borderBottomColor: theme.border }]}>
              {b.headers.map((h, hi) => (
                <Text key={hi} style={[styles.tableHeadCell, { color: theme.text }]}>
                  {renderInline(h)}
                </Text>
              ))}
            </View>
            {b.rows.map((row, ri) => (
              <View
                key={ri}
                style={[
                  styles.tableRow,
                  ri < b.rows.length - 1 && { borderBottomColor: theme.border },
                ]}
              >
                {b.headers.map((_h, ci) => (
                  <Text key={ci} style={[styles.tableCell, { color: theme.textSoft }]}>
                    {renderInline(row[ci] ?? "")}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    }
    if (b.type === "hr") {
      return <View style={[styles.hr, { backgroundColor: theme.border }]} />;
    }
    if (b.type === "quote") {
      return (
        <View style={[styles.quoteBox, { borderLeftColor: theme.borderStrong }]}>
          <Text style={[styles.quoteTxt, { color: theme.textSoft }]}>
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
      // Do not auto-fetch arbitrary external images; render a tap-to-open placeholder instead
      return (
        <Pressable
          style={[styles.extImgCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
          onPress={() => {
            void Haptics.selectionAsync();
            void openSafeExternalUrl(b.url, host?.activeUrl);
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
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
      return (
        <Text
          style={[
            styles.heading,
            { color: theme.text },
            b.level === 1 ? styles.h1 : b.level === 2 ? styles.h2 : styles.h3,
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
                    { color: taskM ? (checked ? theme.ok : theme.textMuted) : theme.textMuted },
                  ]}
                >
                  {markerTxt}
                </Text>
                <Text
                  style={[
                    styles.body,
                    {
                      color: checked ? theme.textMuted : theme.text,
                      textDecorationLine: checked ? "line-through" : "none",
                      flex: 1,
                    },
                  ]}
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
      <Text style={[styles.body, { color: theme.text }]}>
        {renderInline(b.text)}
      </Text>
    );
  },
  (prev, next) =>
    prev.theme === next.theme &&
    prev.host?.id === next.host?.id &&
    prev.host?.activeUrl === next.host?.activeUrl &&
    prev.host?.token === next.host?.token &&
    prev.onOpenFile === next.onOpenFile &&
    prev.onPreviewImage === next.onPreviewImage &&
    prev.onRunInLab === next.onRunInLab &&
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

export const MarkdownView = memo(function MarkdownView({
  text,
  host,
  onOpenFile,
  onPreviewImage,
  onRunInLab,
}: {
  text: string;
  host?: PairedHost;
  onOpenFile?: (path: string, line?: number) => void;
  onPreviewImage?: (source: AuthImageSource, alt: string) => void;
  onRunInLab?: (lang: string, code: string) => void;
}) {
  const { theme } = useTheme();
  const prefixCacheRef = useRef<{ prefix: string; blocks: Block[]; isSplitPrefix: boolean }>({
    prefix: "",
    blocks: [],
    isSplitPrefix: false,
  });

  const blocks = useMemo(() => {
    const cleaned = (text || "").replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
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
      const tail = cleaned.slice(splitAt);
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
    const all = parseBlocks(cleaned, true);
    prefixCacheRef.current = { prefix: cleaned, blocks: all, isSplitPrefix: false };
    return all;
  }, [text]);

  if (blocks.length === 0) return null;

  return (
    <View style={styles.container}>
      {blocks.map((b, idx) => (
        <MarkdownBlockView
          key={idx}
          block={b}
          theme={theme}
          host={host}
          onOpenFile={onOpenFile}
          onPreviewImage={onPreviewImage}
          onRunInLab={onRunInLab}
        />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  container: { gap: 8 },
  body: {
    fontSize: 14.5,
    lineHeight: 22,
  },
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
  h1: { fontSize: 17, lineHeight: 23 },
  h2: { fontSize: 15.5, lineHeight: 21 },
  h3: { fontSize: 14.5, lineHeight: 20 },
  list: { gap: 5 },
  listRow: { flexDirection: "row", gap: 8, paddingLeft: 10 },
  bullet: { fontSize: 14, lineHeight: 22, minWidth: 14 },
  hr: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  quoteBox: { borderLeftWidth: 2.5, paddingLeft: 10, paddingVertical: 2 },
  quoteTxt: { fontSize: 13.5, lineHeight: 20 },
  codeBox: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
  },
  codeHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderBottomWidth: 1,
  },
  codeLang: {
    fontSize: 10.5,
    fontFamily: MONO_FONT,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  codeCopy: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  codeText: {
    padding: 10,
    fontFamily: MONO_FONT,
    fontSize: 12,
    lineHeight: 18,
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
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  visualTitle: {
    fontSize: 13,
    fontWeight: "600",
  },
  askSummaryCard: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 4,
  },
  askSummaryTitle: {
    fontSize: 13,
    fontWeight: "600",
  },
  askSummaryQ: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  tableScroll: {
    borderRadius: 10,
    borderWidth: 1,
  },
  tableRow: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tableHeadCell: {
    minWidth: 110,
    maxWidth: 200,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 12,
    fontWeight: "600",
  },
  tableCell: {
    minWidth: 110,
    maxWidth: 200,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 12,
    lineHeight: 17,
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
  },
});
