import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { COLORS } from "./theme";

interface Block {
  type: "code" | "heading" | "list" | "paragraph";
  lang?: string;
  level?: number;
  text: string;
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

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <Text key={idx} style={styles.inlineCode}>
          {part.slice(1, -1)}
        </Text>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <Text key={idx} style={styles.bold}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    return <Text key={idx}>{part}</Text>;
  });
}

function CodeBlock({ lang, code }: { lang?: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    await Clipboard.setStringAsync(code);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <View style={styles.codeBox}>
      <View style={styles.codeHeader}>
        <Text style={styles.codeLang}>{lang || "code"}</Text>
        <Pressable onPress={() => void onCopy()} hitSlop={8}>
          <Text style={styles.codeCopy}>{copied ? "Copied" : "Copy"}</Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Text selectable style={styles.codeText}>
          {code}
        </Text>
      </ScrollView>
    </View>
  );
}

export function MarkdownView({ text }: { text: string }) {
  const blocks = parseBlocks(text || "");
  if (blocks.length === 0) return null;

  return (
    <View style={styles.container}>
      {blocks.map((b, idx) => {
        if (b.type === "code") {
          return <CodeBlock key={idx} lang={b.lang} code={b.text} />;
        }
        if (b.type === "heading") {
          return (
            <Text
              key={idx}
              selectable
              style={[
                styles.heading,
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
                  <Text style={styles.bullet}>•</Text>
                  <Text selectable style={styles.body}>
                    {renderInline(item)}
                  </Text>
                </View>
              ))}
            </View>
          );
        }
        return (
          <Text key={idx} selectable style={styles.body}>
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
    color: COLORS.text,
    fontSize: 15,
    lineHeight: 22,
  },
  bold: {
    fontWeight: "700",
    color: COLORS.text,
  },
  inlineCode: {
    fontFamily: "monospace",
    fontSize: 13.5,
    color: COLORS.accent,
    backgroundColor: "rgba(255,255,255,0.07)",
  },
  heading: {
    color: COLORS.text,
    fontWeight: "700",
    marginTop: 4,
  },
  h1: { fontSize: 18, lineHeight: 24 },
  h2: { fontSize: 16.5, lineHeight: 22 },
  h3: { fontSize: 15.5, lineHeight: 21 },
  list: { gap: 4 },
  listRow: { flexDirection: "row", gap: 8, paddingLeft: 4 },
  bullet: { color: COLORS.accent, fontSize: 15, lineHeight: 22 },
  codeBox: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: "#080a0f",
    overflow: "hidden",
  },
  codeHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: "rgba(255,255,255,0.03)",
  },
  codeLang: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontFamily: "monospace",
    textTransform: "uppercase",
  },
  codeCopy: {
    color: COLORS.accent,
    fontSize: 12,
    fontWeight: "600",
  },
  codeText: {
    padding: 10,
    color: "#dbeafe",
    fontFamily: "monospace",
    fontSize: 12.5,
    lineHeight: 18,
  },
});
