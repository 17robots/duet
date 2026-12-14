import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useState } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { authAssetUrl } from "./api";
import { useTheme } from "./theme";
import type { PairedHost } from "./types";

type Block =
  | { type: "code"; lang?: string; text: string }
  | { type: "heading"; level: number; text: string }
  | { type: "list"; text: string }
  | { type: "image"; alt: string; url: string }
  | { type: "paragraph"; text: string };

const FILE_REF_RE =
  /^([A-Za-z0-9_./-]+\.(?:dyn|dcf|tsx?|jsx?|css|scss|html|json|md|py|rs|go|c|cc|cpp|h|hpp|zig|lua|sh|bash|sql|toml|ya?ml|txt|env|lock))(?::(\d+)(?:-\d+)?)?$/;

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

function parseBlocks(raw: string): Block[] {
  const blocks: Block[] = [];
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.trimStart().startsWith("```")) {
      const lang = line.trimStart().slice(3).trim();
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", lang, text: buf.join("\n") });
      continue;
    }

    const imgMatch = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/.exec(line.trim());
    if (imgMatch) {
      blocks.push({ type: "image", alt: imgMatch[1] || "Image", url: imgMatch[2] });
      i += 1;
      continue;
    }

    const hMatch = /^(#{1,3})\s+(.*)$/.exec(line.trim());
    if (hMatch) {
      blocks.push({ type: "heading", level: hMatch[1].length, text: hMatch[2] });
      i += 1;
      continue;
    }

    if (/^\s*[-*•]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && (/^\s*[-*•]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i]))) {
        items.push(lines[i].replace(/^\s*([-*•]|\d+\.)\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "list", text: items.join("\n") });
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const pBuf: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trimStart().startsWith("```") &&
      !/^!\[[^\]]*\]\([^)]+\)\s*$/.test(lines[i].trim()) &&
      !/^#{1,3}\s+/.test(lines[i].trim()) &&
      !/^\s*[-*•]\s+/.test(lines[i])
    ) {
      pBuf.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: pBuf.join("\n") });
  }
  return blocks;
}

function CodeBlock({ lang, code }: { lang?: string; code: string }) {
  const { theme } = useTheme();
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    await Clipboard.setStringAsync(code);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <View style={[styles.codeBox, { borderColor: theme.border, backgroundColor: theme.bgCode }]}>
      <View style={[styles.codeHeader, { borderBottomColor: theme.border }]}>
        <Text style={[styles.codeLang, { color: theme.textMuted }]}>{lang || "code"}</Text>
        <Pressable onPress={() => void onCopy()} hitSlop={8}>
          <Text style={[styles.codeCopy, { color: theme.textSoft }]}>{copied ? "Copied" : "Copy"}</Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Text selectable style={[styles.codeText, { color: theme.text }]}>
          {code}
        </Text>
      </ScrollView>
    </View>
  );
}

export function MarkdownView({
  text,
  host,
  onOpenFile,
  onPreviewImage,
}: {
  text: string;
  host?: PairedHost;
  onOpenFile?: (path: string, line?: number) => void;
  onPreviewImage?: (url: string, alt: string) => void;
}) {
  const { theme } = useTheme();
  const blocks = parseBlocks(text || "");
  if (blocks.length === 0) return null;

  const renderInline = (input: string): React.ReactNode[] => {
    const parts = input.split(/(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*)/g);
    return parts.map((part, idx) => {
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
              {` ${label} `}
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
              {` ${inner} `}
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
      return <Text key={idx}>{part}</Text>;
    });
  };

  return (
    <View style={styles.container}>
      {blocks.map((b, idx) => {
        if (b.type === "code") {
          return <CodeBlock key={idx} lang={b.lang} code={b.text} />;
        }
        if (b.type === "image") {
          const uri = host ? authAssetUrl(host, b.url) : b.url;
          return (
            <Pressable
              key={idx}
              style={[styles.imgCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
              onPress={() => onPreviewImage?.(uri, b.alt)}
            >
              <Image source={{ uri }} style={styles.imgPreview} resizeMode="contain" />
            </Pressable>
          );
        }
        if (b.type === "heading") {
          return (
            <Text
              key={idx}
              selectable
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
            <View key={idx} style={styles.list}>
              {b.text.split("\n").map((item, li) => (
                <View key={li} style={styles.listRow}>
                  <Text style={[styles.bullet, { color: theme.textMuted }]}>•</Text>
                  <Text selectable style={[styles.body, { color: theme.text, flex: 1 }]}>
                    {renderInline(item)}
                  </Text>
                </View>
              ))}
            </View>
          );
        }
        return (
          <Text key={idx} selectable style={[styles.body, { color: theme.text }]}>
            {renderInline(b.text)}
          </Text>
        );
      })}
    </View>
  );
}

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
    fontFamily: "monospace",
    fontSize: 13,
  },
  fileLink: {
    fontFamily: "monospace",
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
  listRow: { flexDirection: "row", gap: 8, paddingLeft: 2 },
  bullet: { fontSize: 14, lineHeight: 22 },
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
    fontFamily: "monospace",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  codeCopy: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  codeText: {
    padding: 10,
    fontFamily: "monospace",
    fontSize: 12,
    lineHeight: 18,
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
});
