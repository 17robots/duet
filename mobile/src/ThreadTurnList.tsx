import {
  formatClockTime,
  formatFriendlyToolSummary,
  summarizeActivityNatural,
} from "@duet/core/activity";
import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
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
  TextInput,
  View,
} from "react-native";
import { type AuthImageSource, authImageSource } from "./api";
import { isInsecureSecretTransport } from "./hosts";
import { lockHorizontalSwipe, MarkdownView } from "./MarkdownView";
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
import { MONO_FONT, useTheme } from "./theme";
import {
  isMobileToolApprovalPrompt,
  normalizeMobileActivityTimeline,
  parseTurnDiffFiles,
  parseUserTextAndImages,
  resolveStepUserPrompt,
  summarizeMobileApproval,
  type MobileActivityItem,
  type MobileTurnDiffFile,
  type ParsedAttachment,
} from "./threadUtils";
export {
  isMobileToolApprovalPrompt,
  parseUserTextAndImages,
  summarizeMobileApproval,
  type ParsedAttachment,
};
import { pressStyle, PulseDot, ShimmerText } from "./ui";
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
  if (/(?:^|\n)\s*(?:#{1,4}|>)\s+\S/.test(text)) return true;
  if (/`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~/.test(text)) return true;
  if (/(?:^|[\s(])\*[^\s*\n][^*\n]*\*(?=[\s).,!?:;]|$)/.test(text)) return true;
  if (/\[[^\]\n]+\]\(https?:\/\/[^)\n]+\)/.test(text)) return true;
  return false;
}

export function formatDuration(startMs: number, endMs: number): string {
  if (!startMs) return "";
  const diff = Math.max(0, (endMs > 0 ? endMs : Date.now()) - startMs);
  const secs = Math.floor(diff / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  return `${mins}m ${secs % 60}s`;
}

const EMPTY_NORM_ACTS: MobileActivityItem[] = [];
const EMPTY_DIFF_FILES: MobileTurnDiffFile[] = [];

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
  onApprove: (stepId: string, approve: boolean, jumpNext?: boolean) => void | Promise<void>;
  onRetry: (stepId: string) => void | Promise<void>;
  onOpenFile: (path: string, line?: number) => void;
  onPreviewImage: (source: AuthImageSource, name: string) => void;
  onOpenHtmlPreview: (title: string, url: string) => void;
  onOpenPr: (pr: PrReference) => void;
  bookmarked?: boolean;
  isFindMatch?: boolean;
  onToggleBookmark?: (stepId: string) => void;
  onQuoteAssistant?: (text: string) => void;
  onEditBranch?: (step: StepRecord, prevStepId: string, userText: string) => void;
  onSaveSnippet?: (userText: string) => void;
  onRunInLab?: (lang: string, code: string) => void;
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
  onApprove,
  onRetry,
  onOpenFile,
  onPreviewImage,
  onOpenHtmlPreview,
  onOpenPr,
  bookmarked = false,
  isFindMatch = false,
  onToggleBookmark,
  onQuoteAssistant,
  onEditBranch,
  onSaveSnippet,
  onRunInLab,
  onBranchSideFromTurn,
  onRewindCheckpoint,
  onOpenDiff,
}: TurnRowProps) {
  const { theme } = useTheme();
  const [diffOpen, setDiffOpen] = useState(false);
  const diffStats = useMemo(() => {
    const raw = (step.diff_snapshot || "").trim();
    if (!raw) return null;
    const lines = raw.split("\n");
    let add = 0;
    let del = 0;
    const files = new Set<string>();
    for (const ln of lines) {
      if (ln.startsWith("+++ b/")) files.add(ln.slice(6).trim());
      else if (ln.startsWith("+") && !ln.startsWith("+++")) add += 1;
      else if (ln.startsWith("-") && !ln.startsWith("---")) del += 1;
    }
    return { add, del, fileCount: Math.max(files.size, 1), lines: lines.slice(0, 140) };
  }, [step.diff_snapshot]);
  const diffFiles = useMemo(
    () => (diffOpen && step.diff_snapshot ? parseTurnDiffFiles(step.diff_snapshot) : EMPTY_DIFF_FILES),
    [diffOpen, step.diff_snapshot],
  );
  const isCompact = step.kind === "compact" || step.step_id.startsWith("compact_");
  const rawPrompt = resolveStepUserPrompt(step, fallbackPrompt, isFirstStepOfRun, workflowName);
  const parsedUser = useMemo(
    () => (isCompact ? { text: "", images: [] } : parseUserTextAndImages(rawPrompt)),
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

  const [nowTick, setNowTick] = useState(0);
  useEffect(() => {
    if (!stepRunning) return;
    const t = setInterval(() => setNowTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [stepRunning]);

  const shouldShowActs = expanded || (stepRunning && acts.length > 0);
  const normActs = useMemo(
    () => (shouldShowActs ? normalizeMobileActivityTimeline(acts) : EMPTY_NORM_ACTS),
    [shouldShowActs, acts],
  );
  const workSummary = useMemo(() => {
    if (stepRunning || acts.length === 0) return "";
    const flat = normalizeMobileActivityTimeline(acts, { collapseToolRuns: false });
    return summarizeActivityNatural(flat);
  }, [stepRunning, acts]);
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
  void nowTick;
  const dur = formatDuration(step.started_at, step.finished_at);
  const finishedClock = !stepRunning && step.finished_at > 0 ? formatClockTime(step.finished_at) : "";
  const latestAct = normActs.length > 0 ? normActs[normActs.length - 1] : null;
  const activeVerb = useMemo(() => {
    if (!stepRunning) return "";
    if (!latestAct) return "Working";
    if (latestAct.category === "command") return "Running command";
    if (latestAct.category === "tool") {
      const low = (latestAct.summary || "").trim().toLowerCase();
      if (/^(?:read|read_file|view|view_file|inspect|open|cat)\b/.test(low)) return "Reading";
      if (/^(?:search|search_web|grep|rg|find|glob|list|ls)\b/.test(low)) return "Searching";
      if (/^(?:edit|edit_file|write|write_file|patch|create|update|replace)\b/.test(low)) return "Editing";
      if (/^(?:invoke_subagent|delegate_task)\b/.test(low)) return "Delegating";
      return "Working";
    }
    return "Working";
  }, [stepRunning, latestAct]);

  if (isCompact) {
    const estK = Math.max(0.1, Math.round(((step.output?.length || 0) / 4000) * 10) / 10);
    return (
      <View style={styles.compactCardWrap}>
        <Pressable
          style={styles.compactDividerRow}
          onPress={() => onToggleExpand(step.step_id)}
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
              host={host}
              onOpenFile={onOpenFile}
              onPreviewImage={onPreviewImage}
            />
          </View>
        ) : null}
      </View>
    );
  }

  const shownActs = expanded ? normActs.slice(-40) : normActs.slice(-3);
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

  return (
    <Animated.View
      style={[
        styles.turnBlock,
        isFindMatch && { borderLeftWidth: 2, borderLeftColor: theme.accent, paddingLeft: 8 },
        entranceAnimStyle,
      ]}
    >
      {/* Right-aligned User Bubble + Inline Uploaded Images */}
      {Boolean(parsedUser.text || parsedUser.images.length > 0) && (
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
          {parsedUser.text ? (
            <>
              <View
                style={[
                  styles.userBubble,
                  { backgroundColor: theme.bgBubble, borderColor: theme.border },
                  /(?:^|\n)\s*```/.test(parsedUser.text) && styles.userBubbleWide,
                ]}
              >
                {hasRichMarkdown(parsedUser.text) ? (
                  <MarkdownView
                    text={parsedUser.text}
                    host={host}
                    onOpenFile={onOpenFile}
                    onPreviewImage={onPreviewImage}
                    onRunInLab={onRunInLab}
                  />
                ) : (
                  <Text style={[styles.userText, { color: theme.text }]}>
                    {parsedUser.text}
                  </Text>
                )}
              </View>
              <View style={styles.userActionsRow}>
                <Pressable
                  hitSlop={6}
                  style={[styles.copyChipBtn, { borderColor: theme.border }]}
                  onPress={() => onCopy(`u:${step.step_id}`, parsedUser.text)}
                >
                  <Text
                    style={[
                      styles.copyChipTxt,
                      { color: copiedUser ? theme.ok : theme.textMuted },
                    ]}
                  >
                    {copiedUser ? "Copied" : "Copy"}
                  </Text>
                </Pressable>
                {onEditBranch && (
                  <Pressable
                    hitSlop={6}
                    style={[styles.copyChipBtn, { borderColor: theme.border }]}
                    onPress={() => onEditBranch(step, prevStepId, parsedUser.text)}
                  >
                    <Text style={[styles.copyChipTxt, { color: theme.textMuted }]}>Edit</Text>
                  </Pressable>
                )}
                {onSaveSnippet && (
                  <Pressable
                    hitSlop={6}
                    style={[styles.copyChipBtn, { borderColor: theme.border }]}
                    onPress={() => onSaveSnippet(parsedUser.text)}
                  >
                    <Text style={[styles.copyChipTxt, { color: theme.textMuted }]}>/snip</Text>
                  </Pressable>
                )}
              </View>
            </>
          ) : null}
        </View>
      )}

      {/* Collapsible Thinking / Tool Drawer (T3-style work header + calm summary) */}
      {(acts.length > 0 || approvals.length > 0 || stepRunning) && (
        <View style={styles.activityWrap}>
          <View style={styles.activityHeaderRow}>
            <Pressable
              style={({ pressed }) => [
                styles.activityToggle,
                !stepRunning && [
                  styles.workedPill,
                  { borderColor: theme.border, backgroundColor: theme.bgCard },
                ],
                pressStyle(pressed, 0.98),
              ]}
              onPress={() => onToggleExpand(step.step_id)}
            >
              {stepRunning ? (
                <>
                  <PulseDot color={theme.accent} size={7} active style={{ marginRight: 2 }} />
                  <ShimmerText style={[styles.activityLabel, { color: theme.accent }]}>
                    {`${activeVerb}${dur ? ` for ${dur}` : ""}…`}
                    {acts.length > 0 ? ` · ${acts.length} ${acts.length === 1 ? "step" : "steps"}` : ""}
                  </ShimmerText>
                  <Text style={[styles.activityChevron, { color: theme.textMuted }]}>
                    {expanded ? "⌃" : "⌄"}
                  </Text>
                </>
              ) : (
                <Text style={[styles.activityLabel, { color: theme.textMuted }]}>
                  {`Worked${dur ? ` for ${dur}` : ""}`}
                  {approvals.length > 0
                    ? ` · ${approvals.length} ${approvals.length === 1 ? "approval" : "approvals"}`
                    : ""}{" "}
                  {expanded ? "⌃" : "⌄"}
                </Text>
              )}
            </Pressable>
            {finishedClock ? (
              <Text style={[styles.activityTimestamp, { color: theme.textDim }]}>
                {finishedClock}
              </Text>
            ) : null}
          </View>

          {!stepRunning && !expanded && workSummary ? (
            <Pressable
              onPress={() => onToggleExpand(step.step_id)}
              style={({ pressed }) => [
                styles.activitySummaryWrap,
                { borderTopColor: theme.border },
                pressStyle(pressed, 0.98),
              ]}
            >
              <Text
                style={[styles.activitySummaryTxt, { color: theme.textMuted }]}
                numberOfLines={1}
              >
                {workSummary}
              </Text>
            </Pressable>
          ) : null}

          {shouldShowActs && (
            <View style={[styles.activityDrawer, { borderLeftColor: theme.borderStrong }]}>
              {shownActs.map((item, idx) => {
                const isLivePeek = stepRunning && idx === shownActs.length - 1;
                const rawSummary =
                  item.category === "thought" && expanded ? item.text.trim() : item.summary;
                const displaySummary =
                  item.category === "tool" ? formatFriendlyToolSummary(rawSummary) : rawSummary;
                const lineText = `${
                  item.category === "command" ? "$ " : item.category === "tool" && !item.groupLabel ? "› " : ""
                }${displaySummary}`;
                const lineColor = item.failed
                  ? theme.err
                  : item.category === "thought"
                    ? theme.textMuted
                    : theme.textSoft;
                return (
                <View key={item.key} style={{ flexDirection: "row", alignItems: "flex-start", gap: 5 }}>
                  {item.groupLabel ? (
                    <Text
                      style={{
                        fontSize: 10,
                        fontWeight: "700",
                        color: theme.accent,
                        backgroundColor: theme.accentBg,
                        paddingHorizontal: 5,
                        paddingVertical: 1,
                        borderRadius: 4,
                        overflow: "hidden",
                      }}
                    >
                      {item.groupLabel}
                    </Text>
                  ) : null}
                  {item.mcpServer ? (
                    <Text
                      style={{
                        fontSize: 10,
                        fontWeight: "700",
                        color: theme.accent,
                      }}
                    >
                      [{item.mcpServer}]
                    </Text>
                  ) : null}
                  {isLivePeek ? (
                    <ShimmerText
                      style={[styles.activityLine, { flex: 1, color: lineColor }]}
                      numberOfLines={expanded ? 5 : 2}
                    >
                      {lineText}
                    </ShimmerText>
                  ) : (
                    <Text
                      style={[styles.activityLine, { flex: 1, color: lineColor }]}
                      numberOfLines={expanded ? 5 : 2}
                    >
                      {lineText}
                    </Text>
                  )}
                  {item.exitCode !== null && item.exitCode !== 0 ? (
                    <Text style={{ fontSize: 10, fontWeight: "700", color: theme.err }}>
                      exit {item.exitCode}
                    </Text>
                  ) : item.failed ? (
                    <Text style={{ fontSize: 10, fontWeight: "700", color: theme.err }}>fail</Text>
                  ) : null}
                </View>
                );
              })}
              {expanded &&
                approvals.map((prm) => {
                  const { badge, tone } = summarizeMobileApproval(prm);
                  const badgeCol =
                    tone === "err" ? theme.err : tone === "muted" ? theme.textMuted : theme.ok;
                  return (
                    <View
                      key={`apr-${prm.id}`}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        paddingVertical: 2,
                      }}
                    >
                      <View
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: badgeCol,
                        }}
                      />
                      <Text
                        style={[styles.activityLine, { color: theme.textSoft, flex: 1 }]}
                        numberOfLines={2}
                      >
                        {(prm.description || prm.title || "Tool approval").trim()}
                      </Text>
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontWeight: "600",
                          color: badgeCol,
                        }}
                      >
                        {badge}
                      </Text>
                    </View>
                  );
                })}
            </View>
          )}
        </View>
      )}

      {/* Approval Bar */}
      {step.status === "waiting_approval" && (
        <View style={[styles.approvalBox, { borderColor: theme.warn, backgroundColor: theme.warnBg }]}>
          <Text style={[styles.approvalTitle, { color: theme.warn }]}>Approval required</Text>
          <View style={styles.approvalBtns}>
            <Pressable
              style={[styles.approveBtn, { backgroundColor: theme.ok }]}
              onPress={() => onApprove(step.step_id, true)}
            >
              <Text style={styles.approveTxt}>Approve</Text>
            </Pressable>
            {hasNextWaiting && (
              <Pressable
                style={[styles.approveBtn, { backgroundColor: theme.accent }]}
                onPress={() => onApprove(step.step_id, true, true)}
              >
                <Text style={styles.approveTxt}>Approve &amp; Next</Text>
              </Pressable>
            )}
            <Pressable
              style={[styles.rejectBtn, { borderColor: theme.err }]}
              onPress={() => onApprove(step.step_id, false)}
            >
              <Text style={[styles.rejectTxt, { color: theme.err }]}>Reject</Text>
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
        <View style={{ gap: 6 }}>
          {htmlRenders.map((hr) => (
            <Pressable
              key={hr.id}
              style={[styles.promptCard, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
              onPress={() => onOpenHtmlPreview(hr.title, hr.url)}
            >
              <Text style={[styles.promptTitle, { color: theme.accent }]}>
                HTML · {hr.title} ↗
              </Text>
              <Text style={{ fontSize: 12, color: theme.textMuted }}>
                Tap to preview or open in browser
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {/* Assistant Prose + Structured Proposed Plan Card + Copy / Read-Aloud */}
      {step.output ? (
        <View style={styles.assistantWrap}>
          {extractedPlan ? (
            <>
              {extractedPlan.before ? (
                <MarkdownView
                  text={extractedPlan.before}
                  host={host}
                  onOpenFile={onOpenFile}
                  onPreviewImage={onPreviewImage}
                  onRunInLab={onRunInLab}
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
                  host={host}
                  onOpenFile={onOpenFile}
                  onPreviewImage={onPreviewImage}
                  onRunInLab={onRunInLab}
                />
              ) : null}
            </>
          ) : (
            <MarkdownView
              text={step.output}
              host={host}
              onOpenFile={onOpenFile}
              onPreviewImage={onPreviewImage}
              onRunInLab={onRunInLab}
            />
          )}
          <View style={styles.msgCopyRow}>
            {ttsSupported && (
              <Pressable
                hitSlop={8}
                style={[
                  styles.copyChipBtn,
                  {
                    borderColor: speakingAssistant ? theme.accent : theme.border,
                    backgroundColor: speakingAssistant ? theme.accentBg : "transparent",
                  },
                ]}
                onPress={() => onSpeak(step.step_id, step.output)}
              >
                <Text
                  style={[
                    styles.copyChipTxt,
                    { color: speakingAssistant ? theme.accent : theme.textMuted },
                  ]}
                >
                  {speakingAssistant ? "■ Stop" : "🔊 Listen"}
                </Text>
              </Pressable>
            )}
            {onToggleBookmark && (
              <Pressable
                hitSlop={8}
                style={[
                  styles.copyChipBtn,
                  {
                    borderColor: bookmarked ? theme.warn : theme.border,
                    backgroundColor: bookmarked ? theme.warnBg : "transparent",
                  },
                ]}
                onPress={() => onToggleBookmark(step.step_id)}
              >
                <Text style={[styles.copyChipTxt, { color: bookmarked ? theme.warn : theme.textMuted }]}>
                  {bookmarked ? "★" : "☆"}
                </Text>
              </Pressable>
            )}
            {onBranchSideFromTurn && (
              <Pressable
                hitSlop={8}
                style={[styles.copyChipBtn, { borderColor: theme.border }]}
                onPress={() => onBranchSideFromTurn(step.output)}
              >
                <Text style={[styles.copyChipTxt, { color: theme.accent }]}>↳ Side</Text>
              </Pressable>
            )}
            {onQuoteAssistant && (
              <Pressable
                hitSlop={8}
                style={[styles.copyChipBtn, { borderColor: theme.border }]}
                onPress={() => onQuoteAssistant(step.output)}
              >
                <Text style={[styles.copyChipTxt, { color: theme.textMuted }]}>Quote</Text>
              </Pressable>
            )}
            <Pressable
              hitSlop={8}
              style={[styles.copyChipBtn, { borderColor: theme.border }]}
              onPress={() => onCopy(`a:${step.step_id}`, step.output)}
            >
              <Text
                style={[
                  styles.copyChipTxt,
                  { color: copiedAssistant ? theme.ok : theme.textMuted },
                ]}
              >
                {copiedAssistant ? "Copied" : "Copy"}
              </Text>
            </Pressable>
          </View>

          {/* Per-Turn Diff Snapshot & Checkpoint Rewind */}
          {diffStats && (
            <View
              style={{
                marginTop: 8,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.bgCard,
                overflow: "hidden",
              }}
            >
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setDiffOpen((v) => !v);
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  gap: 8,
                }}
              >
                <Text style={{ fontFamily: MONO_FONT, fontSize: 11.5, color: theme.textSoft }}>
                  ± {diffStats.fileCount} {diffStats.fileCount === 1 ? "file" : "files"} ·{" "}
                  <Text style={{ color: theme.ok }}>+{diffStats.add}</Text>{" "}
                  <Text style={{ color: theme.err }}>-{diffStats.del}</Text>
                </Text>
                <Text style={{ fontSize: 11, color: theme.textMuted }}>
                  {diffOpen ? "Hide diff ▾" : "View diff ›"}
                </Text>
              </Pressable>
              {diffOpen && (
                <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border, padding: 8, gap: 6 }}>
                  {diffFiles.length > 0 && (
                    <ScrollView
                      horizontal
                      nestedScrollEnabled
                      showsHorizontalScrollIndicator={false}
                      onTouchStart={() => lockHorizontalSwipe(true)}
                      onTouchEnd={() => lockHorizontalSwipe(false)}
                      onTouchCancel={() => lockHorizontalSwipe(false)}
                      contentContainerStyle={{ gap: 6, paddingBottom: 2 }}
                    >
                      {diffFiles.map((df) => (
                        <View
                          key={df.path}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 4,
                            paddingHorizontal: 7,
                            paddingVertical: 2,
                            borderRadius: 6,
                            borderWidth: StyleSheet.hairlineWidth,
                            borderColor: theme.border,
                            backgroundColor: theme.bgElevated,
                          }}
                        >
                          <Text style={{ fontFamily: MONO_FONT, fontSize: 10, color: theme.textSoft }} numberOfLines={1}>
                            {df.path.split("/").pop() || df.path}
                          </Text>
                          <Text style={{ fontFamily: MONO_FONT, fontSize: 10, color: theme.ok }}>+{df.added}</Text>
                          <Text style={{ fontFamily: MONO_FONT, fontSize: 10, color: theme.err }}>-{df.removed}</Text>
                        </View>
                      ))}
                    </ScrollView>
                  )}
                  <ScrollView
                    horizontal
                    nestedScrollEnabled
                    showsHorizontalScrollIndicator={false}
                    onTouchStart={() => lockHorizontalSwipe(true)}
                    onTouchEnd={() => lockHorizontalSwipe(false)}
                    onTouchCancel={() => lockHorizontalSwipe(false)}
                    onScrollBeginDrag={() => lockHorizontalSwipe(true)}
                    onScrollEndDrag={() => lockHorizontalSwipe(false)}
                  >
                    <View>
                      {diffStats.lines.map((ln, idx) => (
                        <Text
                          key={idx}
                          style={{
                            fontFamily: MONO_FONT,
                            fontSize: 10.5,
                            lineHeight: 15,
                            color: ln.startsWith("+") && !ln.startsWith("+++")
                              ? theme.ok
                              : ln.startsWith("-") && !ln.startsWith("---")
                                ? theme.err
                                : ln.startsWith("@@")
                                  ? theme.accent
                                  : theme.textMuted,
                          }}
                        >
                          {ln || " "}
                        </Text>
                      ))}
                    </View>
                  </ScrollView>
                  <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
                    {step.op_id && onRewindCheckpoint ? (
                      <Pressable
                        onPress={() => onRewindCheckpoint(step.op_id!)}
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
          )}
        </View>
      ) : null}

      {/* Step Error + Retry */}
      {step.error ? (
        <View style={[styles.stepErrBox, { borderColor: theme.err, backgroundColor: theme.errBg }]}>
          <Text style={[styles.stepErrTxt, { color: theme.err }]}>
            {step.error}
          </Text>
          <Pressable
            style={[styles.retryBtn, { borderColor: theme.borderStrong }]}
            onPress={() => onRetry(step.step_id)}
          >
            <Text style={[styles.retryTxt, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : null}
    </Animated.View>
  );
});

export function MobilePromptCard({
  prompt,
  hostUrl,
  onSubmit,
  onDismiss,
}: {
  prompt: RunPromptRecord;
  hostUrl: string;
  onSubmit: (answers: Record<string, unknown>) => Promise<void>;
  onDismiss: () => Promise<void>;
}) {
  const { theme } = useTheme();
  const parsed = useMemo(() => {
    try {
      const obj = JSON.parse(prompt.spec_json) as {
        questions?: Array<{
          id?: string;
          type?: string;
          question?: string;
          options?: Array<string | { value?: string; label?: string }>;
          placeholder?: string;
          yesLabel?: string;
          noLabel?: string;
        }>;
      };
      return Array.isArray(obj?.questions) ? obj.questions : [];
    } catch {
      return [];
    }
  }, [prompt.spec_json]);

  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);

  const hasSecretField = useMemo(
    () =>
      Boolean(prompt.is_secret) ||
      parsed.some((q) => (q.type || "").toLowerCase() === "secret"),
    [prompt.is_secret, parsed],
  );
  const insecureSecretHost = hasSecretField && isInsecureSecretTransport(hostUrl);

  // Clear secret prompt input state on background or unmount
  useEffect(() => {
    if (!hasSecretField) return;
    const sub = AppState.addEventListener("change", (st) => {
      if (st !== "active") setAnswers({});
    });
    return () => {
      sub.remove();
      setAnswers({});
    };
  }, [hasSecretField]);

  const isT3Synced = prompt.id.startsWith("t3prm_");
  const resolvedAnswers = useMemo<Record<string, unknown>>(() => {
    if (!prompt.response_json) return {};
    try {
      const obj = JSON.parse(prompt.response_json) as Record<string, unknown>;
      if (obj && typeof obj === "object" && obj.answers && typeof obj.answers === "object") {
        return obj.answers as Record<string, unknown>;
      }
      return obj && typeof obj === "object" ? obj : {};
    } catch {
      return {};
    }
  }, [prompt.response_json]);

  if (prompt.status !== "pending") {
    return (
      <View
        style={[
          styles.promptCard,
          { borderColor: theme.border, backgroundColor: theme.bgCard },
        ]}
      >
        <Text style={[styles.promptTitle, { color: theme.textMuted }]}>
          {prompt.status === "answered" ? "✓ Answered · " : "Dismissed · "}
          {prompt.title}
          {isT3Synced ? " · T3 Code" : ""}
        </Text>
        {prompt.status === "answered" && !prompt.is_secret && parsed.map((q, idx) => {
          if ((q.type || "").toLowerCase() === "secret") return null;
          const qid = q.id || `q${idx + 1}`;
          const raw = resolvedAnswers[qid];
          if (raw === undefined || raw === null || raw === "") return null;
          const opts = (q.options ?? []).map((o) =>
            typeof o === "string"
              ? { value: o.replace(/^\(recommended\)\s*/i, ""), label: o.replace(/^\(recommended\)\s*/i, "") }
              : { value: o.value || o.label || "", label: (o.label || o.value || "").replace(/^\(recommended\)\s*/i, "") },
          );
          const lookup = (v: string) => opts.find((o) => o.value === v || o.label === v)?.label || v;
          const disp = Array.isArray(raw) ? raw.map((x) => lookup(String(x))).join(", ") : lookup(String(raw));
          return (
            <Text key={qid} style={{ fontSize: 12, color: theme.textMuted, marginTop: 2 }}>
              {q.question}: <Text style={{ color: theme.text }}>{disp}</Text>
            </Text>
          );
        })}
      </View>
    );
  }

  return (
    <View
      style={[
        styles.promptCard,
        {
          borderColor: prompt.is_secret ? theme.warn : theme.accent,
          backgroundColor: theme.bgCard,
        },
      ]}
    >
      <Text style={[styles.promptTitle, { color: theme.text }]}>
        {prompt.is_secret ? "Secret · " : ""}
        {prompt.title || "Question"}
      </Text>
      {insecureSecretHost ? (
        <Text style={{ fontSize: 11.5, color: theme.warn, fontWeight: "600" }}>
          Warning: {hostUrl} uses an unencrypted HTTP connection.
        </Text>
      ) : null}
      {parsed.map((q, idx) => {
        const qid = q.id || `q${idx + 1}`;
        const opts = (q.options ?? []).map((o) =>
          typeof o === "string"
            ? { value: o.replace(/^\(recommended\)\s*/i, ""), label: o.replace(/^\(recommended\)\s*/i, "") }
            : { value: o.value || o.label || "", label: o.label || o.value || "" },
        );
        const qtype = (q.type || (opts.length > 0 ? "single" : "text")).toLowerCase();
        return (
          <View key={qid} style={{ gap: 6 }}>
            <Text style={[styles.promptQ, { color: theme.text }]}>{q.question}</Text>
            {qtype === "single" || qtype === "multi" ? (
              <View style={{ gap: 6 }}>
                {opts.map((opt) => {
                  const cur = answers[qid];
                  const selected =
                    qtype === "multi"
                      ? Array.isArray(cur) && cur.includes(opt.value)
                      : cur === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      style={[
                        styles.promptOpt,
                        {
                          borderColor: selected ? theme.accent : theme.border,
                          backgroundColor: selected ? theme.accentBg : theme.bgInput,
                        },
                      ]}
                      onPress={() => {
                        if (qtype === "multi") {
                          const arr = Array.isArray(cur) ? [...(cur as string[])] : [];
                          const i = arr.indexOf(opt.value);
                          if (i >= 0) arr.splice(i, 1);
                          else arr.push(opt.value);
                          setAnswers((p) => ({ ...p, [qid]: arr }));
                        } else {
                          setAnswers((p) => ({ ...p, [qid]: opt.value }));
                        }
                      }}
                    >
                      <Text style={{ color: theme.text, fontSize: 13 }}>{opt.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : qtype === "confirm" ? (
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Pressable
                  style={[
                    styles.promptOpt,
                    {
                      flex: 1,
                      alignItems: "center",
                      borderColor: answers[qid] === true ? theme.ok : theme.border,
                      backgroundColor: answers[qid] === true ? theme.okBg : theme.bgInput,
                    },
                  ]}
                  onPress={() => setAnswers((p) => ({ ...p, [qid]: true }))}
                >
                  <Text style={{ color: theme.text, fontWeight: "600" }}>
                    {q.yesLabel || "Yes"}
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.promptOpt,
                    {
                      flex: 1,
                      alignItems: "center",
                      borderColor: answers[qid] === false ? theme.err : theme.border,
                      backgroundColor: answers[qid] === false ? theme.errBg : theme.bgInput,
                    },
                  ]}
                  onPress={() => setAnswers((p) => ({ ...p, [qid]: false }))}
                >
                  <Text style={{ color: theme.text, fontWeight: "600" }}>
                    {q.noLabel || "No"}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <TextInput
                style={[
                  styles.promptInput,
                  { borderColor: theme.borderStrong, backgroundColor: theme.bgInput, color: theme.text },
                ]}
                secureTextEntry={qtype === "secret" || prompt.is_secret}
                autoCorrect={!(qtype === "secret" || prompt.is_secret)}
                autoCapitalize={qtype === "secret" || prompt.is_secret ? "none" : "sentences"}
                spellCheck={!(qtype === "secret" || prompt.is_secret)}
                autoComplete={qtype === "secret" || prompt.is_secret ? "off" : undefined}
                textContentType={qtype === "secret" || prompt.is_secret ? "none" : undefined}
                keyboardType={qtype === "number" ? "numeric" : "default"}
                placeholder={q.placeholder || "Type answer…"}
                placeholderTextColor={theme.textDim}
                value={String(answers[qid] ?? "")}
                onChangeText={(txt) => setAnswers((p) => ({ ...p, [qid]: txt }))}
              />
            )}
          </View>
        );
      })}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
        {!isT3Synced && (
          <Pressable
            style={[styles.retryBtn, { borderColor: theme.borderStrong }]}
            disabled={busy}
            onPress={() => {
              setBusy(true);
              void onDismiss()
                .catch(() => {})
                .finally(() => setBusy(false));
            }}
          >
            <Text style={[styles.retryTxt, { color: theme.textMuted }]}>Dismiss</Text>
          </Pressable>
        )}
        <Pressable
          style={[styles.approveBtn, { backgroundColor: theme.accent }]}
          disabled={busy}
          onPress={() => {
            const runSubmit = () => {
              setBusy(true);
              const payload = answers;
              void onSubmit(payload)
                .then(() => {
                  if (hasSecretField) setAnswers({});
                })
                .catch(() => {})
                .finally(() => setBusy(false));
            };
            if (insecureSecretHost) {
              Alert.alert(
                "Unencrypted HTTP Connection",
                `This host (${hostUrl}) uses an unencrypted HTTP connection. Sending a secret without HTTPS exposes it to interception.`,
                [
                  { text: "Cancel", style: "cancel" },
                  { text: "Send Anyway", style: "destructive", onPress: runSubmit },
                ],
              );
              return;
            }
            runSubmit();
          }}
        >
          <Text style={[styles.approveTxt, { color: theme.accentText }]}>
            {busy ? "Sending…" : isT3Synced ? "Reply in Duet" : "Submit"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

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
  onContentSizeChange: () => void;
  listHeader: React.ReactElement | undefined;
  listFooter: React.ReactElement;
}

export const keyExtractorStep = (step: StepRecord) => step.step_id;

const MAINTAIN_VISIBLE_CONTENT_POSITION = { minIndexForVisible: 0 } as const;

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
  return (
    <FlatList
      ref={listRef}
      style={styles.scroll}
      contentContainerStyle={styles.scrollContent}
      scrollEnabled={!scrollLocked}
      scrollEventThrottle={48}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      maintainVisibleContentPosition={MAINTAIN_VISIBLE_CONTENT_POSITION}
      onScrollBeginDrag={() => {
        onScrollBeginDrag?.();
        if (keyboardVisibleRef.current) Keyboard.dismiss();
      }}
      onScrollEndDrag={onScrollEndDrag}
      onMomentumScrollEnd={onMomentumScrollEnd}
      windowSize={7}
      initialNumToRender={8}
      maxToRenderPerBatch={6}
      removeClippedSubviews={Platform.OS === "android"}
      data={data}
      keyExtractor={keyExtractorStep}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={tintColor}
          colors={[tintColor]}
          onRefresh={onPullRefresh}
        />
      }
      onScroll={onScroll}
      onContentSizeChange={onContentSizeChange}
      onScrollToIndexFailed={(info) => {
        const offset = Math.max(0, info.averageItemLength * info.index);
        listRef.current?.scrollToOffset({ offset, animated: true });
        setTimeout(() => {
          if (info.index < data.length) {
            listRef.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.2 });
          }
        }, 120);
      }}
      ListHeaderComponent={listHeader}
      renderItem={renderItem}
      ListFooterComponentStyle={{ flexGrow: 1 }}
      ListFooterComponent={listFooter}
    />
  );
});

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  scrollContent: { flexGrow: 1, paddingHorizontal: 14, paddingVertical: 12, gap: 14 },
  turnBlock: { gap: 8 },
  userRow: { alignItems: "flex-end", gap: 5 },
  userBubble: {
    maxWidth: "85%",
    borderRadius: 13,
    borderWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  userBubbleWide: {
    minWidth: "65%",
    maxWidth: "90%",
  },
  userText: { fontSize: 14, lineHeight: 20 },
  userImgList: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 6 },
  userImgCard: {
    width: 168,
    height: 116,
    borderRadius: 11,
    borderWidth: 1,
    overflow: "hidden",
  },
  userImg: { width: "100%", height: "100%" },
  activityWrap: { gap: 4 },
  activityHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  activityToggle: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 },
  workedPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  activityLabel: { fontSize: 12.5, fontWeight: "500" },
  activityChevron: { fontSize: 12, fontWeight: "600" },
  activityTimestamp: { fontSize: 11, fontFamily: MONO_FONT },
  activitySummaryWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 5,
    marginTop: 1,
  },
  activitySummaryTxt: { fontSize: 12, lineHeight: 16 },
  activityDrawer: {
    borderLeftWidth: 2,
    paddingLeft: 10,
    paddingVertical: 3,
    gap: 4,
  },
  activityLine: { fontSize: 12, fontFamily: MONO_FONT, lineHeight: 17 },
  assistantWrap: { paddingVertical: 2 },
  userActionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 6,
    marginTop: 4,
  },
  msgCopyRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    marginTop: 4,
  },
  copyChipBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  copyChipTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  approvalBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  approvalTitle: { fontSize: 13, fontWeight: "600" },
  approvalBtns: { flexDirection: "row", gap: 8 },
  approveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  approveTxt: { color: "#052e16", fontSize: 12.5, fontWeight: "700" },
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
  promptQ: {
    fontSize: 13.5,
    fontWeight: "500",
  },
  promptOpt: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  promptInput: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13.5,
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
