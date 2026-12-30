import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  FlatList,
  Image,
  Keyboard,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { ActivityDrawer, formatDuration } from "./ActivityDrawer";
import { type AuthImageSource, authImageSource } from "./api";
import { HORIZONTAL_SWIPE_LOCK_PROPS, MarkdownView, type MarkdownTableData } from "./MarkdownView";
import { MobileHtmlRenderCard, type MobileHtmlFullscreenPayload } from "./MobileHtmlRenderCard";
import { MobilePromptCard } from "./MobilePromptCard";
import { extractProposedPlan, ProposedPlanCard } from "./ProposedPlanCard";
import {
  type PrReference,
  extractPrsFromDetail,
  prCacheKey,
  prChecksSummary,
  prStateKind,
  prStateLabel,
  usePrInspect,
} from "./prUtils";
import { MONO_FONT, type ThemePalette, useTheme } from "./theme";
import {
  annotateDiffLines,
  isMobileToolApprovalPrompt,
  parseTurnDiffFiles,
  parseUserTextAndImages,
  resolveStepUserPrompt,
  splitSearchHighlights,
  summarizeMobileApproval,
  summarizePendingApprovalDetail,
  type MobileTurnDiffFile,
  type ParsedAttachment,
  type ParsedUserChip,
} from "./threadUtils";
export {
  formatDuration,
  isMobileToolApprovalPrompt,
  MobilePromptCard,
  parseUserTextAndImages,
  summarizeMobileApproval,
  type ParsedAttachment,
  type ParsedUserChip,
};
import { animateLayoutEase, contrastOnFill, pressStyle } from "./ui";
import type {
  EventRecord,
  PairedHost,
  RunDetailResponse,
  RunPromptRecord,
  StepRecord,
} from "./types";

export interface HtmlRenderCardItem {
  id: string;
  title: string;
  url: string;
  height?: number;
}

export interface TurnActionTarget {
  role: "user" | "assistant";
  step: StepRecord;
  prevStepId: string;
  text: string;
  bookmarked: boolean;
  speaking: boolean;
}

const detailPrsMemo = new WeakMap<RunDetailResponse, PrReference[]>();
export function getCachedDetailPrs(detail: RunDetailResponse | undefined): PrReference[] {
  if (!detail) return [];
  const cached = detailPrsMemo.get(detail);
  if (cached) return cached;
  const extracted = extractPrsFromDetail(detail);
  detailPrsMemo.set(detail, extracted);
  return extracted;
}

export function hasRichMarkdown(text: string): boolean {
  if (!text) return false;
  if (/(?:^|\n)\s*```/.test(text)) return true;
  if (/(?:^|\n)\s*(?:[-*+]|\d+\.)\s+\S/.test(text)) return true;
  if (/(?:^|\n)\s*(?:#{1,6}|>)\s+\S/.test(text)) return true;
  if (/`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~/.test(text)) return true;
  if (/(?:^|[\s(])\*[^\s*\n][^*\n]*\*(?=[\s).,!?:;]|$)/.test(text)) return true;
  if (/\[[^\]\n]+\]\(https?:\/\/[^)\n]+\)/.test(text)) return true;
  return false;
}

const EMPTY_PROMPTS: RunPromptRecord[] = [];
const LONG_USER_CHAR_LIMIT = 650;
const LONG_USER_LINE_LIMIT = 10;

const InlinePrCard = memo(function InlinePrCard({
  host,
  pr,
  dir,
  onOpenPr,
}: {
  host: PairedHost;
  pr: PrReference;
  dir: string;
  onOpenPr: (pr: PrReference) => void;
}) {
  const { theme } = useTheme();
  const { data: cached, loading } = usePrInspect(host, pr, { dir });
  const kind = prStateKind(cached, pr.draftHint);
  const checks = prChecksSummary(cached);
  const dotC =
    kind === "merged"
      ? "#c084fc"
      : kind === "closed"
        ? theme.err
        : kind === "draft"
          ? theme.textMuted
          : theme.ok;

  const pendingChecks = (cached?.checks_pending ?? 0) > 0;
  const failedChecks = (cached?.checks_fail ?? 0) > 0;
  const hasChecks = (cached?.checks?.length ?? 0) > 0;
  const showSpinner = (loading && !cached) || pendingChecks;

  const ciPillText =
    loading && !cached
      ? "checking…"
      : pendingChecks
        ? "checks running…"
        : failedChecks
          ? `${cached?.checks_fail ?? 1} failed`
          : hasChecks && checks.tone === "pass"
            ? "checks passed"
            : "";

  const ciPillColor =
    loading && !cached
      ? theme.accent
      : pendingChecks
        ? theme.warn
        : failedChecks
          ? theme.err
          : theme.ok;

  return (
    <Pressable
      style={({ pressed }) => [
        styles.inlinePrRow,
        { borderColor: theme.border, backgroundColor: theme.bgCard },
        pressStyle(pressed, 0.985),
      ]}
      onPress={() => {
        void Haptics.selectionAsync();
        onOpenPr(pr);
      }}
    >
      <View style={[styles.inlinePrDot, { backgroundColor: dotC }]} />
      <Text style={[styles.inlinePrNum, { color: dotC }]}>#{pr.number}</Text>
      <Text style={[styles.inlinePrTitle, { color: theme.textSoft }]} numberOfLines={1}>
        {cached?.title || pr.titleHint || pr.repo}
      </Text>
      {ciPillText ? (
        <View
          style={[
            styles.inlinePrCiPill,
            {
              borderColor: ciPillColor,
              backgroundColor:
                failedChecks
                  ? theme.errBg
                  : pendingChecks
                    ? theme.warnBg
                    : loading && !cached
                      ? theme.accentBg
                      : theme.okBg,
            },
          ]}
        >
          {showSpinner && (
            <ActivityIndicator
              size="small"
              color={ciPillColor}
              style={styles.inlinePrSpinner}
            />
          )}
          <Text style={[styles.inlinePrCiTxt, { color: ciPillColor }]} numberOfLines={1}>
            {ciPillText}
          </Text>
        </View>
      ) : (
        <Text style={[styles.inlinePrState, { color: dotC }]}>{prStateLabel(kind)}</Text>
      )}
      <Text style={{ color: theme.textDim, fontSize: 13 }}>›</Text>
    </Pressable>
  );
});

const TurnDiffFileRow = memo(function TurnDiffFileRow({
  file,
  isFileOpen,
  onToggleFile,
  onOpenFile,
  theme,
  addBg,
  delBg,
  hunkBg,
}: {
  file: MobileTurnDiffFile;
  isFileOpen: boolean;
  onToggleFile: (path: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
  theme: ThemePalette;
  addBg: string;
  delBg: string;
  hunkBg: string;
}) {
  const numbered = useMemo(
    () => (isFileOpen ? annotateDiffLines(file.patch, 160) : []),
    [file.patch, isFileOpen],
  );
  const canOpenFile = Boolean(onOpenFile && file.path && file.path !== "changes.patch");

  return (
    <View
      style={[styles.diffFileBlock, { borderColor: theme.border, backgroundColor: theme.bgCode }]}
    >
      <View style={styles.diffFileBar}>
        <Pressable
          style={styles.diffFileToggle}
          onPress={() => {
            void Haptics.selectionAsync();
            animateLayoutEase(180);
            onToggleFile(file.path);
          }}
        >
          <Text style={{ color: theme.textDim, fontSize: 10 }}>
            {isFileOpen ? "▾" : "▸"}
          </Text>
          <Text
            style={[styles.diffFilePath, { color: theme.textSoft }]}
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            {file.path}
          </Text>
          <Text style={[styles.diffFileChipNum, { color: theme.ok }]}>+{file.added}</Text>
          <Text style={[styles.diffFileChipNum, { color: theme.err }]}>-{file.removed}</Text>
        </Pressable>
        {canOpenFile && (
          <Pressable
            hitSlop={6}
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenFile?.(file.path, 1);
            }}
            style={[styles.diffOpenBtn, { borderColor: theme.border }]}
          >
            <Text style={{ fontSize: 10.5, fontWeight: "600", color: theme.accent }}>
              Open
            </Text>
          </Pressable>
        )}
      </View>

      {isFileOpen && (
        <ScrollView
          horizontal
          nestedScrollEnabled
          directionalLockEnabled
          bounces={Platform.OS === "ios"}
          decelerationRate="normal"
          showsHorizontalScrollIndicator
          indicatorStyle={theme.mode === "light" ? "black" : "white"}
          style={{ flexGrow: 0, flexShrink: 0, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }}
          {...HORIZONTAL_SWIPE_LOCK_PROPS}
        >
          <View style={{ paddingVertical: 4, minWidth: "100%" }}>
            {numbered.map((ln, idx) => {
              const rowBg =
                ln.kind === "add"
                  ? addBg
                  : ln.kind === "del"
                    ? delBg
                    : ln.kind === "hunk"
                      ? hunkBg
                      : "transparent";
              const txtCol =
                ln.kind === "add"
                  ? theme.ok
                  : ln.kind === "del"
                    ? theme.err
                    : ln.kind === "hunk"
                      ? theme.accent
                      : ln.kind === "meta"
                        ? theme.textDim
                        : theme.textSoft;
              return (
                <View
                  key={idx}
                  style={[styles.diffLineRow, { backgroundColor: rowBg }]}
                >
                  <Text style={[styles.diffLineNum, { color: theme.textDim }]}>
                    {ln.oldNum ?? ""}
                  </Text>
                  <Text style={[styles.diffLineNum, { color: theme.textDim }]}>
                    {ln.newNum ?? ""}
                  </Text>
                  <Text
                    selectable
                    style={[styles.diffLineTxt, { color: txtCol }]}
                  >
                    {ln.text || " "}
                  </Text>
                </View>
              );
            })}
          </View>
        </ScrollView>
      )}
    </View>
  );
});

const TurnDiffCard = memo(function TurnDiffCard({
  diffSnapshot,
  opId,
  onOpenFile,
  onRewindCheckpoint,
  onOpenDiff,
}: {
  diffSnapshot: string;
  opId?: string;
  onOpenFile?: (path: string, line?: number) => void;
  onRewindCheckpoint?: (opId: string) => void;
  onOpenDiff?: () => void;
}) {
  const { theme } = useTheme();
  const [diffOpen, setDiffOpen] = useState(false);
  const [expandedFile, setExpandedFile] = useState<string | null>(null);
  const handleToggleFile = useCallback((path: string) => {
    setExpandedFile((cur) => (cur === path ? null : path));
  }, []);

  const files = useMemo<MobileTurnDiffFile[]>(
    () => parseTurnDiffFiles(diffSnapshot),
    [diffSnapshot],
  );

  const totals = useMemo(() => {
    let add = 0;
    let del = 0;
    for (const f of files) {
      add += f.added;
      del += f.removed;
    }
    return { add, del, count: files.length };
  }, [files]);

  if (files.length === 0) return null;

  const basenameOf = (p: string) => p.split("/").filter(Boolean).pop() || p;

  const addBg = theme.mode === "light" ? "rgba(5, 150, 105, 0.11)" : "rgba(52, 211, 153, 0.11)";
  const delBg = theme.mode === "light" ? "rgba(220, 38, 38, 0.10)" : "rgba(248, 113, 113, 0.11)";
  const hunkBg = theme.mode === "light" ? "rgba(15, 23, 42, 0.05)" : "rgba(255, 255, 255, 0.04)";

  return (
    <View style={[styles.diffCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
      <Pressable
        onPress={() => {
          void Haptics.selectionAsync();
          animateLayoutEase(190);
          setDiffOpen((v) => !v);
        }}
        style={({ pressed }) => [styles.diffHeadRow, pressStyle(pressed, 0.99)]}
      >
        <Text style={{ fontFamily: MONO_FONT, fontSize: 11.5, color: theme.textSoft }}>
          ± {totals.count} {totals.count === 1 ? "file" : "files"} ·{" "}
          <Text style={{ color: theme.ok }}>+{totals.add}</Text>{" "}
          <Text style={{ color: theme.err }}>−{totals.del}</Text>
        </Text>
        <Text style={{ fontSize: 11, color: theme.textMuted }}>
          {diffOpen ? "Hide diff ▾" : "View diff ›"}
        </Text>
      </Pressable>

      {/* Tappable per-file quick chips when collapsed */}
      {!diffOpen && files.length > 0 && files[0].path !== "changes.patch" && (
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, flexShrink: 0 }}
          contentContainerStyle={styles.diffCollapsedChips}
          {...HORIZONTAL_SWIPE_LOCK_PROPS}
        >
          {files.slice(0, 6).map((df) => (
            <Pressable
              key={df.path}
              style={({ pressed }) => [
                styles.diffFileChip,
                { borderColor: theme.border, backgroundColor: theme.bgElevated },
                pressStyle(pressed, 0.96),
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                animateLayoutEase(190);
                setExpandedFile(df.path);
                setDiffOpen(true);
              }}
            >
              <Text style={[styles.diffFileChipName, { color: theme.textSoft }]} numberOfLines={1}>
                {basenameOf(df.path)}
              </Text>
              <Text style={[styles.diffFileChipNum, { color: theme.ok }]}>+{df.added}</Text>
              <Text style={[styles.diffFileChipNum, { color: theme.err }]}>-{df.removed}</Text>
            </Pressable>
          ))}
          {files.length > 6 && (
            <Text style={{ fontSize: 10.5, color: theme.textMuted, alignSelf: "center" }}>
              +{files.length - 6} more
            </Text>
          )}
        </ScrollView>
      )}

      {/* Expanded per-file interactive accordions */}
      {diffOpen && (
        <View style={[styles.diffBody, { borderTopColor: theme.border }]}>
          {files.map((df) => {
            const isFileOpen = expandedFile === df.path || (expandedFile === null && files.length === 1);
            return (
              <TurnDiffFileRow
                key={df.path}
                file={df}
                isFileOpen={isFileOpen}
                onToggleFile={handleToggleFile}
                onOpenFile={onOpenFile}
                theme={theme}
                addBg={addBg}
                delBg={delBg}
                hunkBg={hunkBg}
              />
            );
          })}

          <View style={styles.diffFooterRow}>
            {opId && onRewindCheckpoint ? (
              <Pressable
                onPress={() => onRewindCheckpoint(opId)}
                style={[styles.copyChipBtn, { borderColor: theme.warn, backgroundColor: theme.warnBg }]}
              >
                <Text style={[styles.copyChipTxt, { color: theme.warn }]}>↺ Rewind to here</Text>
              </Pressable>
            ) : null}
            {onOpenDiff ? (
              <Pressable
                onPress={onOpenDiff}
                style={[styles.copyChipBtn, { borderColor: theme.border }]}
              >
                <Text style={[styles.copyChipTxt, { color: theme.accent }]}>Open Diff →</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      )}
    </View>
  );
});

export interface TurnRowProps {
  runId: string;
  runDir?: string;
  step: StepRecord;
  prevStepId?: string;
  animateEntrance?: boolean;
  fallbackPrompt: string;
  isFirstStepOfRun?: boolean;
  workflowName?: string;
  acts: EventRecord[];
  approvals: RunPromptRecord[];
  prompts?: RunPromptRecord[];
  htmlRenders: HtmlRenderCardItem[];
  prs: PrReference[];
  expanded: boolean;
  copiedUser: boolean;
  copiedAssistant: boolean;
  speakingAssistant: boolean;
  ttsSupported: boolean;
  hasNextWaiting: boolean;
  host: PairedHost;
  onToggleExpand: (stepId: string) => void;
  onCopy: (key: string, text: string) => void;
  onSpeak: (stepId: string, text: string) => void;
  onImplementPlan: (planContent: string) => void;
  onSubmitInlinePrompt?: (formattedText: string) => void | Promise<void>;
  onApprove: (stepId: string, approve: boolean, jumpNext?: boolean) => void | Promise<void>;
  approving?: boolean;
  onRetry: (stepId: string) => void | Promise<void>;
  retrying?: boolean;
  onOpenFile: (path: string, line?: number) => void;
  onOpenThread?: (runId: string) => void;
  onPreviewImage: (source: AuthImageSource, name: string) => void;
  onOpenHtmlPreview: (payload: MobileHtmlFullscreenPayload) => void;
  onOpenPr: (pr: PrReference) => void;
  onExpandCode?: (lang: string, code: string) => void;
  onExpandTable?: (table: MarkdownTableData) => void;
  onRunCommand?: (cmd: string) => void;
  onOpenTurnActions?: (target: TurnActionTarget) => void;
  bookmarked?: boolean;
  isFindMatch?: boolean;
  isActiveFindMatch?: boolean;
  highlightQuery?: string;
  onToggleBookmark?: (stepId: string) => void;
  onQuoteAssistant?: (text: string) => void;
  onEditBranch?: (step: StepRecord, prevStepId: string, userText: string) => void;
  onSaveSnippet?: (userText: string) => void;
  onBranchSideFromTurn?: (turnOutput: string) => void;
  onRewindCheckpoint?: (opId: string) => void;
  onOpenDiff?: () => void;
}

export const TurnRow = memo(function TurnRow({
  runId,
  runDir = ".",
  step,
  prevStepId = "",
  animateEntrance,
  fallbackPrompt,
  isFirstStepOfRun = false,
  workflowName = "",
  acts,
  approvals,
  prompts = EMPTY_PROMPTS,
  htmlRenders,
  prs,
  expanded,
  copiedUser,
  copiedAssistant,
  speakingAssistant,
  ttsSupported,
  hasNextWaiting,
  host,
  onToggleExpand,
  onCopy,
  onSpeak,
  onImplementPlan,
  onSubmitInlinePrompt,
  onApprove,
  approving = false,
  onRetry,
  retrying = false,
  onOpenFile,
  onOpenThread,
  onPreviewImage,
  onOpenHtmlPreview,
  onOpenPr,
  onExpandCode,
  onExpandTable,
  onRunCommand,
  onOpenTurnActions,
  bookmarked = false,
  isFindMatch = false,
  isActiveFindMatch = false,
  highlightQuery = "",
  onToggleBookmark,
  onRewindCheckpoint,
  onOpenDiff,
}: TurnRowProps) {
  const { theme, readingScale } = useTheme();
  const [userExpanded, setUserExpanded] = useState(false);
  const [expandedPasteIdx, setExpandedPasteIdx] = useState<number | null>(null);
  const [approvalBusyAction, setApprovalBusyAction] = useState<
    "" | "approve" | "approve_next" | "reject"
  >("");
  const approvalActionLockRef = useRef(false);

  const isApprovalBusy = approving || approvalBusyAction !== "";
  const pendingApprovalSummary = useMemo(
    () =>
      step.status === "waiting_approval"
        ? summarizePendingApprovalDetail(step, acts, approvals)
        : "",
    [step, acts, approvals],
  );

  const runApprovalAction = useCallback(
    (action: "approve" | "approve_next" | "reject", fn: () => void | Promise<void>) => {
      if (approvalActionLockRef.current || approving) return;
      approvalActionLockRef.current = true;
      setApprovalBusyAction(action);
      void Promise.resolve(fn()).finally(() => {
        approvalActionLockRef.current = false;
        setApprovalBusyAction("");
      });
    },
    [approving],
  );

  const isCompact = step.kind === "compact" || step.step_id.startsWith("compact_");
  const rawPrompt = resolveStepUserPrompt(step, fallbackPrompt, isFirstStepOfRun, workflowName);
  const parsedUser = useMemo(
    () => (isCompact ? { text: "", images: [], chips: [] } : parseUserTextAndImages(rawPrompt)),
    [isCompact, rawPrompt],
  );
  const stepRunning = step.status === "running" || step.status === "pending";
  const shouldAnimateOnMountRef = useRef(
    animateEntrance ?? step.step_id.startsWith("opt-"),
  );
  const enterProgress = useRef(
    new Animated.Value(shouldAnimateOnMountRef.current ? 0 : 1),
  ).current;

  useEffect(() => {
    if (!shouldAnimateOnMountRef.current) return;
    Animated.timing(enterProgress, {
      toValue: 1,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [enterProgress]);

  const extractedPlan = useMemo(() => {
    if (!step.output || isCompact) return null;
    if (
      stepRunning &&
      !/<\/proposed_plan>/i.test(step.output) &&
      !/```(?:proposed-plan|duet-plan)\s*\n[\s\S]*?```/i.test(step.output)
    ) {
      return null;
    }
    return extractProposedPlan(step.output);
  }, [step.output, isCompact, stepRunning]);

  const userLineCount = useMemo(
    () => (parsedUser.text ? parsedUser.text.split("\n").length : 0),
    [parsedUser.text],
  );
  const isLongUserPrompt =
    parsedUser.text.length > LONG_USER_CHAR_LIMIT || userLineCount > LONG_USER_LINE_LIMIT;
  const userMatchesFind = Boolean(
    highlightQuery && parsedUser.text.toLowerCase().includes(highlightQuery.toLowerCase()),
  );
  const effectiveUserExpanded = userExpanded || userMatchesFind || !isLongUserPrompt;
  const displayUserText = useMemo(() => {
    if (effectiveUserExpanded) return parsedUser.text;
    const lines = parsedUser.text.split("\n");
    const clippedLines = lines.slice(0, 7).join("\n");
    return clippedLines.length > 440 ? `${clippedLines.slice(0, 440)}…` : `${clippedLines}…`;
  }, [effectiveUserExpanded, parsedUser.text]);

  if (isCompact) {
    const estK = Math.max(0.1, Math.round(((step.output?.length || 0) / 4000) * 10) / 10);
    return (
      <View style={styles.compactCardWrap}>
        <Pressable
          style={styles.compactDividerRow}
          onPress={() => {
            animateLayoutEase(190);
            onToggleExpand(step.step_id);
          }}
        >
          <View style={[styles.compactLine, { backgroundColor: theme.border }]} />
          <View
            style={[
              styles.compactPill,
              {
                borderColor: expanded ? theme.accent : theme.borderStrong,
                backgroundColor: theme.bgElevated,
              },
            ]}
          >
            <Text style={[styles.compactPillTxt, { color: theme.accent }]}>
              {step.title || "Compacted Context"} · ~{estK}k tok {expanded ? "▾" : "›"}
            </Text>
          </View>
          <View style={[styles.compactLine, { backgroundColor: theme.border }]} />
        </Pressable>
        {expanded && step.output ? (
          <View style={[styles.compactBody, { borderColor: theme.border, backgroundColor: theme.bgCard }]}>
            <MarkdownView
              text={step.output}
              stepId={`${runId}:${step.step_id}`}
              host={host}
              highlightQuery={highlightQuery}
              onOpenFile={onOpenFile}
              onOpenThread={onOpenThread}
              onPreviewImage={onPreviewImage}
              onExpandCode={onExpandCode}
              onExpandTable={onExpandTable}
              onRunCommand={onRunCommand}
            />
          </View>
        ) : null}
      </View>
    );
  }

  const entranceAnimStyle = shouldAnimateOnMountRef.current
    ? {
        opacity: enterProgress,
        transform: [
          {
            translateY: enterProgress.interpolate({
              inputRange: [0, 1],
              outputRange: [12, 0],
            }),
          },
        ],
      }
    : undefined;

  const renderPlainUserText = (txt: string) => {
    if (!highlightQuery) return txt;
    const segs = splitSearchHighlights(txt, highlightQuery);
    if (segs.length === 1 && !segs[0].match) return txt;
    return segs.map((seg, i) =>
      seg.match ? (
        <Text
          key={i}
          style={{
            backgroundColor: theme.warn,
            color: contrastOnFill(theme.warn),
            fontWeight: "700",
          }}
        >
          {seg.text}
        </Text>
      ) : (
        <React.Fragment key={i}>{seg.text}</React.Fragment>
      ),
    );
  };

  const modelBadge = (step.model || step.provider || "").trim();

  return (
    <Animated.View
      style={[
        styles.turnBlock,
        isFindMatch && {
          borderLeftWidth: isActiveFindMatch ? 3 : 2,
          borderLeftColor: isActiveFindMatch ? theme.warn : theme.accent,
          paddingLeft: 8,
        },
        entranceAnimStyle,
      ]}
    >
      {/* Right-aligned User Bubble + Uploaded Images + Attachment Chips */}
      {Boolean(parsedUser.text || parsedUser.images.length > 0 || parsedUser.chips.length > 0) && (
        <View style={styles.userRow}>
          {parsedUser.images.length > 0 && (
            <View style={styles.userImgList}>
              {parsedUser.images.map((im, i) => {
                const thumbSrc = authImageSource(host, im.url, 480);
                const fullSrc = authImageSource(host, im.url);
                if (!thumbSrc || !fullSrc) return null;
                return (
                  <Pressable
                    key={`${im.url}-${i}`}
                    style={[styles.userImgCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
                    onPress={() => onPreviewImage(fullSrc, im.name)}
                  >
                    <Image source={thumbSrc} style={styles.userImg} resizeMode="cover" />
                  </Pressable>
                );
              })}
            </View>
          )}

          {parsedUser.chips.length > 0 && (
            <View style={styles.userChipRow}>
              {parsedUser.chips.map((chip, ci) => {
                if (chip.kind === "file") {
                  return (
                    <Pressable
                      key={`f-${chip.path}-${ci}`}
                      style={[
                        styles.userCtxChip,
                        { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onOpenFile(chip.path, 1);
                      }}
                    >
                      <Text style={[styles.userCtxChipTxt, { color: theme.accent }]} numberOfLines={1}>
                        @{chip.label}
                      </Text>
                    </Pressable>
                  );
                }
                if (chip.kind === "thread") {
                  return (
                    <Pressable
                      key={`t-${chip.runId}-${ci}`}
                      style={[
                        styles.userCtxChip,
                        { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onOpenThread?.(chip.runId);
                      }}
                    >
                      <Text style={[styles.userCtxChipTxt, { color: theme.accent }]} numberOfLines={1}>
                        ↳ {chip.title}
                      </Text>
                    </Pressable>
                  );
                }
                if (chip.kind === "paste") {
                  const open = expandedPasteIdx === ci;
                  return (
                    <Pressable
                      key={`p-${ci}`}
                      style={[
                        styles.userCtxChip,
                        {
                          borderColor: open ? theme.accent : theme.borderStrong,
                          backgroundColor: open ? theme.accentBg : theme.bgElevated,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        animateLayoutEase(180);
                        setExpandedPasteIdx(open ? null : ci);
                      }}
                    >
                      <Text
                        style={[
                          styles.userCtxChipTxt,
                          { color: open ? theme.accent : theme.textSoft },
                        ]}
                      >
                        {chip.label} {open ? "▾" : "▸"}
                      </Text>
                    </Pressable>
                  );
                }
                if (chip.kind === "attachment") {
                  return (
                    <Pressable
                      key={`a-${chip.name}-${ci}`}
                      disabled={!chip.path}
                      style={[
                        styles.userCtxChip,
                        { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                      ]}
                      onPress={() => {
                        if (chip.path) {
                          void Haptics.selectionAsync();
                          onOpenFile(chip.path, 1);
                        }
                      }}
                    >
                      <Text style={[styles.userCtxChipTxt, { color: theme.textSoft }]} numberOfLines={1}>
                        {chip.name}
                        {chip.size ? ` (${chip.size})` : ""}
                      </Text>
                    </Pressable>
                  );
                }
                return (
                  <View
                    key={`sc-${chip.name}-${ci}`}
                    style={[
                      styles.userCtxChip,
                      { borderColor: theme.border, backgroundColor: theme.bgElevated },
                    ]}
                  >
                    <Text style={[styles.userCtxChipTxt, { color: theme.textMuted }]}>
                      {chip.label}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}

          {expandedPasteIdx !== null &&
            parsedUser.chips[expandedPasteIdx]?.kind === "paste" && (
              <View
                style={[
                  styles.pastePreviewBox,
                  { borderColor: theme.border, backgroundColor: theme.bgCode },
                ]}
              >
                <Text selectable style={[styles.pastePreviewTxt, { color: theme.textSoft }]}>
                  {(
                    parsedUser.chips[expandedPasteIdx] as Extract<ParsedUserChip, { kind: "paste" }>
                  ).content.slice(0, 2000)}
                </Text>
              </View>
            )}

          {parsedUser.text ? (
            <>
              <Pressable
                delayLongPress={320}
                onLongPress={() => {
                  if (!onOpenTurnActions) return;
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  onOpenTurnActions({
                    role: "user",
                    step,
                    prevStepId,
                    text: parsedUser.text,
                    bookmarked,
                    speaking: false,
                  });
                }}
                style={[
                  styles.userBubble,
                  { backgroundColor: theme.bgBubble, borderColor: theme.border },
                  /(?:^|\n)\s*```/.test(parsedUser.text) && styles.userBubbleWide,
                ]}
              >
                {hasRichMarkdown(displayUserText) ? (
                  <MarkdownView
                    text={displayUserText}
                    host={host}
                    selectable
                    highlightQuery={highlightQuery}
                    onOpenFile={onOpenFile}
                    onOpenThread={onOpenThread}
                    onPreviewImage={onPreviewImage}
                    onExpandCode={onExpandCode}
                    onExpandTable={onExpandTable}
                    onRunCommand={onRunCommand}
                  />
                ) : (
                  <Text
                    selectable
                    style={{
                      fontSize: readingScale.userSize,
                      lineHeight: readingScale.userLineHeight,
                      color: theme.text,
                    }}
                  >
                    {renderPlainUserText(displayUserText)}
                  </Text>
                )}
                {isLongUserPrompt && !userMatchesFind && (
                  <Pressable
                    hitSlop={6}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      animateLayoutEase(190);
                      setUserExpanded((v) => !v);
                    }}
                    style={styles.showMoreUserBtn}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>
                      {userExpanded ? "Show less ▴" : `Show more (${userLineCount} lines) ▾`}
                    </Text>
                  </Pressable>
                )}
              </Pressable>

              {/* Calm minimal user footer: Copy + overflow sheet trigger */}
              <View style={styles.quietActionsRowRight}>
                <Pressable
                  hitSlop={8}
                  style={styles.quietActionBtn}
                  onPress={() => onCopy(`u:${step.step_id}`, parsedUser.text)}
                >
                  <Text
                    style={[
                      styles.quietActionTxt,
                      { color: copiedUser ? theme.ok : theme.textDim },
                    ]}
                  >
                    {copiedUser ? "✓ Copied" : "Copy"}
                  </Text>
                </Pressable>
                {onOpenTurnActions && (
                  <Pressable
                    hitSlop={8}
                    style={styles.quietActionBtn}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onOpenTurnActions({
                        role: "user",
                        step,
                        prevStepId,
                        text: parsedUser.text,
                        bookmarked,
                        speaking: false,
                      });
                    }}
                  >
                    <Text style={[styles.quietActionTxt, { color: theme.textDim }]}>···</Text>
                  </Pressable>
                )}
              </View>
            </>
          ) : null}
        </View>
      )}

      {/* Collapsible Activity / Tool Trace Drawer (isolated 1s timer + filters + Zen mode) */}
      <ActivityDrawer
        stepId={step.step_id}
        acts={acts}
        approvals={approvals}
        stepRunning={stepRunning}
        startedAt={step.started_at}
        finishedAt={step.finished_at}
        expanded={expanded}
        onToggleExpand={onToggleExpand}
      />

      {/* Approval Bar */}
      {step.status === "waiting_approval" && (
        <View style={[styles.approvalBox, { borderColor: theme.warn, backgroundColor: theme.warnBg }]}>
          <View style={styles.approvalHeader}>
            <Text style={[styles.approvalTitle, { color: theme.warn }]}>Approval required</Text>
            {pendingApprovalSummary ? (
              <View
                style={[
                  styles.approvalDetailPill,
                  { borderColor: theme.border, backgroundColor: theme.bgCard },
                ]}
              >
                <Text
                  style={[styles.approvalDetailTxt, { color: theme.text }]}
                  numberOfLines={2}
                  ellipsizeMode="tail"
                >
                  {pendingApprovalSummary}
                </Text>
              </View>
            ) : null}
          </View>
          <View style={styles.approvalBtns}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Approve"
              disabled={isApprovalBusy}
              style={[
                styles.approveBtn,
                { backgroundColor: theme.ok, opacity: isApprovalBusy ? 0.55 : 1 },
              ]}
              onPress={() =>
                runApprovalAction("approve", () => onApprove(step.step_id, true))
              }
            >
              <Text style={[styles.approveTxt, { color: contrastOnFill(theme.ok) }]}>
                {approvalBusyAction === "approve" || (approving && !approvalBusyAction)
                  ? "Approving…"
                  : "Approve"}
              </Text>
            </Pressable>
            {hasNextWaiting && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Approve and jump to next waiting thread"
                disabled={isApprovalBusy}
                style={[
                  styles.approveBtn,
                  { backgroundColor: theme.accent, opacity: isApprovalBusy ? 0.55 : 1 },
                ]}
                onPress={() =>
                  runApprovalAction("approve_next", () => onApprove(step.step_id, true, true))
                }
              >
                <Text style={[styles.approveTxt, { color: contrastOnFill(theme.accent) }]}>
                  {approvalBusyAction === "approve_next" ? "Approving…" : "Approve & Next"}
                </Text>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reject approval"
              disabled={isApprovalBusy}
              style={[
                styles.rejectBtn,
                { borderColor: theme.err, opacity: isApprovalBusy ? 0.55 : 1 },
              ]}
              onPress={() => {
                if (isApprovalBusy) return;
                Alert.alert(
                  "Reject approval?",
                  pendingApprovalSummary
                    ? `Reject "${pendingApprovalSummary}"? The agent will stop or need new instructions.`
                    : "Reject this pending action? The agent will stop or need new instructions.",
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Reject",
                      style: "destructive",
                      onPress: () =>
                        runApprovalAction("reject", () => onApprove(step.step_id, false)),
                    },
                  ],
                );
              }}
            >
              <Text style={[styles.rejectTxt, { color: theme.err }]}>
                {approvalBusyAction === "reject" ? "Rejecting…" : "Reject"}
              </Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Slim Inline PR Rows pinned to the turn where created/referenced */}
      {prs.length > 0 && (
        <View style={{ gap: 4, marginVertical: 2 }}>
          {prs.map((pr) => (
            <InlinePrCard
              key={prCacheKey(pr)}
              host={host}
              pr={pr}
              dir={runDir}
              onOpenPr={onOpenPr}
            />
          ))}
        </View>
      )}

      {/* Interactive HTML Render Cards produced on this turn */}
      {htmlRenders.length > 0 && (
        <View style={{ gap: 8 }}>
          {htmlRenders.map((hr) => (
            <MobileHtmlRenderCard
              key={hr.id}
              id={hr.id}
              title={hr.title}
              url={hr.url}
              initialHeight={hr.height}
              host={host}
              onExpandFullscreen={onOpenHtmlPreview}
              onPreviewImage={onPreviewImage}
              onExpandCode={onExpandCode}
            />
          ))}
        </View>
      )}

      {/* Assistant Prose + Proposed Plan + Calm Quiet Action Bar + Interactive Diff */}
      {step.output ? (
        <View style={styles.assistantWrap}>
          {extractedPlan ? (
            <>
              {extractedPlan.before ? (
                <MarkdownView
                  text={extractedPlan.before}
                  stepId={`${runId}:${step.step_id}:before`}
                  host={host}
                  selectable
                  highlightQuery={highlightQuery}
                  onOpenFile={onOpenFile}
                  onOpenThread={onOpenThread}
                  onPreviewImage={onPreviewImage}
                  onOpenHtmlFullscreen={onOpenHtmlPreview}
                  onSubmitInlinePrompt={onSubmitInlinePrompt}
                  onExpandCode={onExpandCode}
                  onExpandTable={onExpandTable}
                  onRunCommand={onRunCommand}
                />
              ) : null}
              <ProposedPlanCard
                plan={extractedPlan}
                host={host}
                runId={runId}
                onImplement={onImplementPlan}
                onOpenFile={onOpenFile}
                onPreviewImage={onPreviewImage}
              />
              {extractedPlan.after ? (
                <MarkdownView
                  text={extractedPlan.after}
                  stepId={`${runId}:${step.step_id}:after`}
                  host={host}
                  selectable
                  highlightQuery={highlightQuery}
                  onOpenFile={onOpenFile}
                  onOpenThread={onOpenThread}
                  onPreviewImage={onPreviewImage}
                  onOpenHtmlFullscreen={onOpenHtmlPreview}
                  onSubmitInlinePrompt={onSubmitInlinePrompt}
                  onExpandCode={onExpandCode}
                  onExpandTable={onExpandTable}
                  onRunCommand={onRunCommand}
                />
              ) : null}
            </>
          ) : (
            <MarkdownView
              text={step.output}
              stepId={`${runId}:${step.step_id}`}
              host={host}
              selectable
              streaming={stepRunning}
              highlightQuery={highlightQuery}
              onOpenFile={onOpenFile}
              onOpenThread={onOpenThread}
              onPreviewImage={onPreviewImage}
              onOpenHtmlFullscreen={onOpenHtmlPreview}
              onSubmitInlinePrompt={onSubmitInlinePrompt}
              onExpandCode={onExpandCode}
              onExpandTable={onExpandTable}
              onRunCommand={onRunCommand}
            />
          )}

          {/* Calm Quiet Assistant Footer (secondary actions in long-press / ··· sheet) */}
          <View style={styles.quietActionsRow}>
            <Pressable
              hitSlop={8}
              style={styles.quietActionBtn}
              onPress={() => onCopy(`a:${step.step_id}`, step.output)}
            >
              <Text
                style={[
                  styles.quietActionTxt,
                  { color: copiedAssistant ? theme.ok : theme.textMuted },
                ]}
              >
                {copiedAssistant ? "✓ Copied" : "Copy"}
              </Text>
            </Pressable>

            {ttsSupported && (
              <Pressable
                hitSlop={8}
                style={styles.quietActionBtn}
                onPress={() => onSpeak(step.step_id, step.output)}
              >
                <Text
                  style={[
                    styles.quietActionTxt,
                    { color: speakingAssistant ? theme.accent : theme.textMuted },
                  ]}
                >
                  {speakingAssistant ? "Stop" : "Listen"}
                </Text>
              </Pressable>
            )}

            {bookmarked && onToggleBookmark && (
              <Pressable
                hitSlop={8}
                style={styles.quietActionBtn}
                onPress={() => onToggleBookmark(step.step_id)}
              >
                <Text style={[styles.quietActionTxt, { color: theme.warn }]}>★</Text>
              </Pressable>
            )}

            {onOpenTurnActions && (
              <Pressable
                hitSlop={8}
                style={styles.quietActionBtn}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenTurnActions({
                    role: "assistant",
                    step,
                    prevStepId,
                    text: step.output,
                    bookmarked,
                    speaking: speakingAssistant,
                  });
                }}
              >
                <Text style={[styles.quietActionTxt, { color: theme.textMuted }]}>···</Text>
              </Pressable>
            )}

            {modelBadge ? (
              <Text
                style={[styles.modelTag, { color: theme.textDim }]}
                numberOfLines={1}
              >
                {modelBadge}
              </Text>
            ) : null}
          </View>

          {/* Interactive Per-File Turn Diff & Checkpoint Rewind */}
          {step.diff_snapshot?.trim() ? (
            <TurnDiffCard
              diffSnapshot={step.diff_snapshot}
              opId={step.op_id}
              onOpenFile={onOpenFile}
              onRewindCheckpoint={onRewindCheckpoint}
              onOpenDiff={onOpenDiff}
            />
          ) : null}
        </View>
      ) : null}

      {/* Resolved Prompt Cards (answered / dismissed questions) attached to this turn */}
      {prompts.length > 0 && (
        <View style={{ gap: 4 }}>
          {prompts.map((prm) => (
            <MobilePromptCard
              key={prm.id}
              prompt={prm}
              hostUrl={host.activeUrl}
            />
          ))}
        </View>
      )}

      {/* Step Error + Retry */}
      {step.error ? (
        <View style={[styles.stepErrBox, { borderColor: theme.err, backgroundColor: theme.errBg }]}>
          <Text selectable style={[styles.stepErrTxt, { color: theme.err }]}>
            {step.error}
          </Text>
          <Pressable
            style={[styles.retryBtn, { borderColor: theme.borderStrong, opacity: retrying ? 0.55 : 1 }]}
            disabled={retrying}
            onPress={() => onRetry(step.step_id)}
          >
            <Text style={[styles.retryTxt, { color: theme.text }]}>{retrying ? "Retrying…" : "Retry"}</Text>
          </Pressable>
        </View>
      ) : null}
    </Animated.View>
  );
});

export interface MemoizedTurnListProps {
  listRef: React.RefObject<FlatList<StepRecord> | null>;
  scrollLocked: boolean;
  keyboardVisibleRef: React.MutableRefObject<boolean>;
  data: StepRecord[];
  renderItem: ({ item, index }: { item: StepRecord; index: number }) => React.ReactElement | null;
  refreshing: boolean;
  onPullRefresh: () => void;
  tintColor: string;
  onScroll: (e: {
    nativeEvent: {
      contentOffset: { y: number };
      contentSize: { height: number };
      layoutMeasurement: { height: number };
    };
  }) => void;
  onScrollBeginDrag?: () => void;
  onScrollEndDrag?: () => void;
  onMomentumScrollEnd?: () => void;
  onContentSizeChange: (w: number, h: number) => void;
  listHeader: React.ReactElement | undefined;
  listFooter: React.ReactElement;
}

export const keyExtractorStep = (step: StepRecord) => step.step_id;

const MAINTAIN_VISIBLE_CONTENT_POSITION = { minIndexForVisible: 0 } as const;
const LIST_FOOTER_STYLE = { flexGrow: 1 } as const;

export const MemoizedTurnList = memo(function MemoizedTurnList({
  listRef,
  scrollLocked,
  keyboardVisibleRef,
  data,
  renderItem,
  refreshing,
  onPullRefresh,
  tintColor,
  onScroll,
  onScrollBeginDrag,
  onScrollEndDrag,
  onMomentumScrollEnd,
  onContentSizeChange,
  listHeader,
  listFooter,
}: MemoizedTurnListProps) {
  const { readingScale } = useTheme();
  const dataLenRef = useRef(data.length);
  dataLenRef.current = data.length;

  const contentStyle = useMemo(
    () => [styles.scrollContent, { gap: readingScale.turnGap }],
    [readingScale.turnGap],
  );

  const handleScrollBeginDrag = useCallback(() => {
    onScrollBeginDrag?.();
    if (keyboardVisibleRef.current) Keyboard.dismiss();
  }, [onScrollBeginDrag, keyboardVisibleRef]);

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number; averageItemLength: number }) => {
      const offset = Math.max(0, info.averageItemLength * info.index);
      listRef.current?.scrollToOffset({ offset, animated: true });
      setTimeout(() => {
        if (info.index < dataLenRef.current) {
          listRef.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.2 });
        }
      }, 120);
    },
    [listRef],
  );

  const refreshControlNode = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshing}
        tintColor={tintColor}
        colors={[tintColor]}
        onRefresh={onPullRefresh}
      />
    ),
    [refreshing, tintColor, onPullRefresh],
  );

  return (
    <FlatList
      ref={listRef}
      style={styles.scroll}
      contentContainerStyle={contentStyle}
      scrollEnabled={!scrollLocked}
      scrollEventThrottle={16}
      decelerationRate="normal"
      showsVerticalScrollIndicator
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      maintainVisibleContentPosition={MAINTAIN_VISIBLE_CONTENT_POSITION}
      onScrollBeginDrag={handleScrollBeginDrag}
      onScrollEndDrag={onScrollEndDrag}
      onMomentumScrollEnd={onMomentumScrollEnd}
      windowSize={9}
      initialNumToRender={8}
      maxToRenderPerBatch={5}
      updateCellsBatchingPeriod={30}
      removeClippedSubviews={Platform.OS === "android"}
      data={data}
      keyExtractor={keyExtractorStep}
      refreshControl={refreshControlNode}
      onScroll={onScroll}
      onContentSizeChange={onContentSizeChange}
      onScrollToIndexFailed={handleScrollToIndexFailed}
      ListHeaderComponent={listHeader}
      renderItem={renderItem}
      ListFooterComponentStyle={LIST_FOOTER_STYLE}
      ListFooterComponent={listFooter}
    />
  );
});

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  scrollContent: { flexGrow: 1, paddingHorizontal: 14, paddingVertical: 12 },
  turnBlock: { gap: 8 },
  userRow: { alignItems: "flex-end", gap: 5 },
  userBubble: {
    maxWidth: "87%",
    borderRadius: 14,
    borderWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  userBubbleWide: {
    minWidth: "65%",
    maxWidth: "92%",
  },
  showMoreUserBtn: {
    marginTop: 6,
    alignSelf: "flex-start",
  },
  userImgList: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 6 },
  userImgCard: {
    width: 168,
    height: 116,
    borderRadius: 11,
    borderWidth: 1,
    overflow: "hidden",
  },
  userImg: { width: "100%", height: "100%" },
  userChipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: 5,
    maxWidth: "90%",
  },
  userCtxChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 210,
  },
  userCtxChipTxt: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    fontWeight: "600",
  },
  pastePreviewBox: {
    maxWidth: "90%",
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 8,
  },
  pastePreviewTxt: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    lineHeight: 16,
  },
  assistantWrap: { paddingVertical: 2 },
  quietActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 5,
  },
  quietActionsRowRight: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 12,
    marginTop: 1,
    paddingRight: 2,
  },
  quietActionBtn: {
    paddingVertical: 2,
    paddingHorizontal: 2,
  },
  quietActionTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  modelTag: {
    marginLeft: "auto",
    fontSize: 10,
    fontFamily: MONO_FONT,
    maxWidth: 140,
  },
  copyChipBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  copyChipTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  diffCard: {
    marginTop: 8,
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
  },
  diffHeadRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 8,
  },
  diffCollapsedChips: {
    paddingHorizontal: 10,
    paddingBottom: 8,
    gap: 6,
  },
  diffFileChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  diffFileChipName: {
    fontFamily: MONO_FONT,
    fontSize: 10.5,
    maxWidth: 130,
  },
  diffFileChipNum: {
    fontFamily: MONO_FONT,
    fontSize: 10,
    fontWeight: "600",
  },
  diffBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: 8,
    gap: 7,
  },
  diffFileBlock: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  diffFileBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 6,
  },
  diffFileToggle: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  diffFilePath: {
    flex: 1,
    fontFamily: MONO_FONT,
    fontSize: 11,
  },
  diffOpenBtn: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  diffLineRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingRight: 10,
  },
  diffLineNum: {
    width: 28,
    fontFamily: MONO_FONT,
    fontSize: 9.5,
    lineHeight: 15.5,
    textAlign: "right",
    paddingRight: 5,
  },
  diffLineTxt: {
    fontFamily: MONO_FONT,
    fontSize: 10.8,
    lineHeight: 15.5,
  },
  diffFooterRow: {
    flexDirection: "row",
    gap: 8,
    justifyContent: "flex-end",
  },
  approvalBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  approvalHeader: { gap: 6 },
  approvalTitle: { fontSize: 13, fontWeight: "600" },
  approvalDetailPill: {
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  approvalDetailTxt: {
    fontSize: 11.5,
    fontFamily: MONO_FONT,
    lineHeight: 16,
  },
  approvalBtns: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  approveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  approveTxt: { fontSize: 12.5, fontWeight: "700" },
  rejectBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  rejectTxt: { fontSize: 12.5, fontWeight: "600" },
  stepErrBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 8,
  },
  stepErrTxt: { fontSize: 12.5, fontFamily: MONO_FONT },
  retryBtn: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  retryTxt: { fontSize: 12, fontWeight: "500" },
  compactCardWrap: { gap: 8, marginVertical: 4 },
  compactDividerRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  compactLine: { flex: 1, height: StyleSheet.hairlineWidth },
  compactPill: {
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  compactPillTxt: { fontSize: 11.5, fontWeight: "600" },
  compactBody: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 11,
  },
  promptCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
    marginVertical: 6,
  },
  promptTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  inlinePrRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  inlinePrDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
  },
  inlinePrNum: {
    fontSize: 12,
    fontWeight: "700",
    fontFamily: MONO_FONT,
  },
  inlinePrTitle: {
    flex: 1,
    fontSize: 12.5,
  },
  inlinePrState: {
    fontSize: 11,
    fontWeight: "600",
  },
  inlinePrCiPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  inlinePrSpinner: {
    transform: [{ scale: 0.65 }],
    width: 12,
    height: 12,
  },
  inlinePrCiTxt: {
    fontSize: 10.5,
    fontWeight: "600",
  },
});
