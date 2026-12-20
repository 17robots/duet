import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { type AuthImageSource, duetApi } from "./api";
import { MarkdownView } from "./MarkdownView";
import { MONO_FONT, useTheme } from "./theme";
import type { PairedHost } from "./types";

export interface ExtractedProposedPlan {
  title: string;
  content: string;
  before: string;
  after: string;
  lineCount: number;
}

function extractHeadingFromPlan(content: string): string {
  for (const line of content.split("\n")) {
    const m = line.trim().match(/^#{1,3}\s+(.+)$/);
    if (m && m[1].trim()) return m[1].trim().replace(/\*+/g, "");
  }
  return "Proposed Plan";
}

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "proposed-plan";
}

export function extractProposedPlan(markdown: string): ExtractedProposedPlan | null {
  if (!markdown || !markdown.trim()) return null;

  const xmlMatch = markdown.match(/<proposed_plan>([\s\S]*?)<\/proposed_plan>/i);
  if (xmlMatch && xmlMatch[1].trim()) {
    const content = xmlMatch[1].trim();
    const idx = xmlMatch.index ?? 0;
    return {
      title: extractHeadingFromPlan(content),
      content,
      before: markdown.slice(0, idx).trim(),
      after: markdown.slice(idx + xmlMatch[0].length).trim(),
      lineCount: content.split("\n").length,
    };
  }

  const fenceMatch = markdown.match(/```(?:proposed-plan|duet-plan)\s*\n([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1].trim()) {
    const content = fenceMatch[1].trim();
    const idx = fenceMatch.index ?? 0;
    return {
      title: extractHeadingFromPlan(content),
      content,
      before: markdown.slice(0, idx).trim(),
      after: markdown.slice(idx + fenceMatch[0].length).trim(),
      lineCount: content.split("\n").length,
    };
  }

  const headingMatch = markdown.match(
    /(?:^|\n)(#{1,2}\s+(?:(?:Proposed|Implementation|Execution|Migration|Refactor)\s+Plan|Plan\s*:\s*[^\n]+)\b[^\n]*)/i,
  );
  if (headingMatch && headingMatch.index !== undefined) {
    const startIdx = headingMatch.index + (headingMatch[0].startsWith("\n") ? 1 : 0);
    const content = markdown.slice(startIdx).trim();
    const hasSteps = /(?:^|\n)\s*(?:\d+\.|[-*]\s+\[[ xX]\])\s+/m.test(content);
    if (hasSteps && content.length >= 120) {
      return {
        title: extractHeadingFromPlan(content),
        content,
        before: markdown.slice(0, startIdx).trim(),
        after: "",
        lineCount: content.split("\n").length,
      };
    }
  }

  return null;
}

interface ProposedPlanCardProps {
  plan: ExtractedProposedPlan;
  host: PairedHost;
  runId: string;
  onImplement: (content: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
  onPreviewImage?: (source: AuthImageSource, alt: string) => void;
}

export function ProposedPlanCard({
  plan,
  host,
  runId,
  onImplement,
  onOpenFile,
  onPreviewImage,
}: ProposedPlanCardProps) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState(true);
  const [copied, setCopied] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [savePath, setSavePath] = useState(`docs/plans/${slugifyTitle(plan.title)}.md`);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");
  const [saveErr, setSaveErr] = useState("");
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleCopy = async () => {
    await Clipboard.setStringAsync(plan.content);
    void Haptics.selectionAsync();
    setCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1600);
  };

  const handleSave = async () => {
    const target = savePath.trim();
    if (!target || saving) return;
    setSaving(true);
    setSaveErr("");
    setSavedMsg("");
    try {
      const res = await duetApi.savePlanToFile(host, runId, target, plan.content);
      if (res.ok) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setSavedMsg(`Saved to ${target}`);
        setSaveOpen(false);
      } else {
        setSaveErr("Could not save plan");
      }
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={[styles.card, { borderColor: theme.accentBorder, backgroundColor: theme.bgCard }]}>
      <Pressable
        style={[styles.header, { borderBottomColor: expanded ? theme.border : "transparent" }]}
        onPress={() => {
          void Haptics.selectionAsync();
          setExpanded((v) => !v);
        }}
      >
        <View style={[styles.badge, { backgroundColor: theme.accentBg }]}>
          <Text style={[styles.badgeTxt, { color: theme.accent }]}>PLAN</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
            {plan.title}
          </Text>
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            {plan.lineCount} lines · Tap to {expanded ? "collapse" : "expand"}
          </Text>
        </View>
        <Text style={{ color: theme.textMuted, fontSize: 13 }}>{expanded ? "▾" : "▸"}</Text>
      </Pressable>

      {expanded && (
        <View style={styles.body}>
          <MarkdownView
            text={plan.content}
            host={host}
            onOpenFile={onOpenFile}
            onPreviewImage={onPreviewImage}
          />
        </View>
      )}

      <View style={[styles.actions, { borderTopColor: theme.border }]}>
        <Pressable
          style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            onImplement(plan.content);
          }}
        >
          <Text style={[styles.primaryTxt, { color: theme.accentText }]}>▶ Implement Plan</Text>
        </Pressable>
        <Pressable
          style={[styles.secBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
          onPress={() => void handleCopy()}
        >
          <Text style={[styles.secTxt, { color: copied ? theme.ok : theme.textSoft }]}>
            {copied ? "Copied" : "Copy"}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.secBtn, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}
          onPress={() => {
            void Haptics.selectionAsync();
            setSaveOpen((v) => !v);
            setSaveErr("");
          }}
        >
          <Text style={[styles.secTxt, { color: theme.textSoft }]}>Save .md</Text>
        </Pressable>
      </View>

      {saveOpen && (
        <View style={[styles.saveRow, { borderTopColor: theme.border }]}>
          <TextInput
            style={[
              styles.saveInput,
              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
            value={savePath}
            onChangeText={setSavePath}
            placeholder="docs/plans/plan.md"
            placeholderTextColor={theme.textDim}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Pressable
            style={[styles.saveGoBtn, { backgroundColor: theme.accent }]}
            disabled={saving || !savePath.trim()}
            onPress={() => void handleSave()}
          >
            <Text style={[styles.primaryTxt, { color: theme.accentText }]}>
              {saving ? "…" : "Save"}
            </Text>
          </Pressable>
        </View>
      )}
      {savedMsg ? (
        <Text style={[styles.feedbackTxt, { color: theme.ok }]}>{savedMsg}</Text>
      ) : null}
      {saveErr ? (
        <Text style={[styles.feedbackTxt, { color: theme.err }]}>{saveErr}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: 1,
    marginVertical: 6,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  badgeTxt: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.6,
  },
  title: {
    fontSize: 13.5,
    fontWeight: "700",
  },
  meta: {
    fontSize: 11,
    marginTop: 1,
  },
  body: {
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  primaryBtn: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
  },
  primaryTxt: {
    fontSize: 12,
    fontWeight: "700",
  },
  secBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  secTxt: {
    fontSize: 11.8,
    fontWeight: "600",
  },
  saveRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  saveInput: {
    flex: 1,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 9,
    fontSize: 12,
    fontFamily: MONO_FONT,
  },
  saveGoBtn: {
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  feedbackTxt: {
    fontSize: 11.5,
    paddingHorizontal: 11,
    paddingBottom: 8,
  },
});
