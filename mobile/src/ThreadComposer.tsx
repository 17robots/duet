import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import * as ImagePicker from "expo-image-picker";
import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  Keyboard,
  LayoutAnimation,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { authImageSource, duetApi } from "./api";
import {
  canAutoDispatchQueuedFollowUp,
  DEFAULT_FOLLOW_UP_MODE,
  editQueuedItem,
  extractContextTokens,
  formatAttachmentLines,
  formatResolvedFileContext,
  makeQueuedItem,
  removeContextToken,
  reorderQueuedItem,
  resolveComposerContextDir,
  swapComposerRunState,
  type FollowUpMode,
  type QueuedFollowUpItem,
} from "./composerState";
import { loadComposerState, saveComposerState, saveFollowUpMode } from "./composerStorage";
import { HORIZONTAL_SWIPE_LOCK_PROPS } from "./MarkdownView";
import { resolveComposerFlick } from "./mobileNavHelpers";
import { useMobileActions, useThreadActions, type ThreadMode, type ToolId } from "./MobileContexts";
import { MONO_FONT, useTheme } from "./theme";
import {
  extractDraftCodeBlocks,
  formatVoiceDuration,
  isOffsetInsideFence,
  type DraftCodeBlock,
  type ParsedAttachment,
} from "./threadUtils";
import { cycleTtsSpeed, stopTts, toggleTtsSkipCode, type MobileTtsState } from "./tts";
import {
  workflowDisplayName,
  type CommandInfo,
  type FileTreeEntry,
  type PromptSnippet,
  type ProviderStatus,
  type SkillInfo,
  type WorkflowFileInfo,
} from "./types";
import { ChipPill, contrastOnFill, pressStyle, PulseDot, SectionLabel, SheetModal } from "./ui";

const SLASH_TOOL_MAP: Record<string, ToolId> = {
  "/files": "files",
  "/diff": "diff",
  "/pr": "diff",
  "/terminal": "terminal",
  "/term": "terminal",
  "/preview": "preview",
  "/devices": "devices",
  "/screen": "screen",
};

const ACTIVE_RUN_ONLY_CMDS = new Set([
  "/settle",
  "/compact",
  "/fork",
  "/export",
  "/side",
  "/branch",
  "/delegate",
  "/subagent",
  "/loop",
]);

const BUILTIN_SLASH_SUGGESTIONS: ReadonlyArray<{
  key: string;
  label: string;
  desc: string;
  kind: "cmd";
  insert: string;
}> = (
  [
    ["settle", "/settle", "Settle thread with optional commit & cleanup"],
    ["verify", "/verify", "Run project verification check"],
    ["loop", "/loop 3", "Arm verify-until-green loop"],
    ["compact", "/compact", "Compact conversation context", "/compact "],
    ["fork", "/fork", "Fork thread into a new branch"],
    ["export", "/export", "Export Markdown transcript"],
    ["side", "/side", "Open exploratory side chat"],
    ["delegate", "/delegate", "Spawn subagent worker"],
    ["board", "/board", "Open shared blackboard & memory"],
    ["files", "/files", "Open Files explorer & editor"],
    ["diff", "/diff", "Open Git / jj / PRs / Radar"],
    ["terminal", "/terminal", "Open live PTY terminal"],
    ["preview", "/preview", "Open Live Dev Preview browser"],
    ["devices", "/devices", "Open Android Device Hub"],
    ["overview", "/overview", "Zoom out to Workspace Overview"],
    ["settings", "/settings", "Open Settings & Controls"],
  ] as ReadonlyArray<readonly [string, string, string, string?]>
).map(([k, label, desc, insert]) => ({
  key: `cmd:${k}`,
  label,
  desc,
  kind: "cmd" as const,
  insert: insert ?? label,
}));

const DYNAMIC_MENTIONS = [
  { key: "at:diff", label: "@diff", desc: "Include current Git working diff", kind: "mention" as const, insert: "@diff " },
  { key: "at:terminal", label: "@terminal", desc: "Include recent live terminal output", kind: "mention" as const, insert: "@terminal " },
  { key: "at:pr", label: "@pr", desc: "Include open PR summary", kind: "mention" as const, insert: "@pr " },
];

const INTERACTION_MODE_OPTIONS: ReadonlyArray<{
  id: ThreadMode;
  label: string;
  desc: string;
}> = [
  {
    id: "conductor",
    label: "Conductor",
    desc: "Coordinates multi-step work and can delegate tasks to subagents.",
  },
  {
    id: "default",
    label: "Default",
    desc: "Standard coding agent with approval prompts for risky actions.",
  },
  {
    id: "plan",
    label: "Plan",
    desc: "Read-only research and architecture planning before editing files.",
  },
  {
    id: "auto",
    label: "Auto",
    desc: "Autonomous execution with minimal interruptions.",
  },
];

const FOLLOW_UP_MODE_OPTIONS: ReadonlyArray<{
  id: FollowUpMode;
  label: string;
  desc: string;
}> = [
  {
    id: "queue",
    label: "Queue",
    desc: "Waits for the current turn to finish before sending your follow-up.",
  },
  {
    id: "steer",
    label: "Steer",
    desc: "Interrupts the running turn immediately with your new guidance.",
  },
];

export { extractDraftCodeBlocks, isOffsetInsideFence, type DraftCodeBlock };

export interface ThreadComposerHandle {
  setReply: (text: string) => void;
  setReplyAndFocus: (text: string, focusDelayMs?: number) => void;
  appendQuote: (quote: string) => void;
  focus: () => void;
}

export interface ThreadComposerProps {
  runId: string;
  runStatus: string;
  runCwd: string;
  runWorktreePath: string;
  hasSteps: boolean;
  lastStepId: string;
  lastStepFinishedAt: number;
  lastStepHasOutput: boolean;
  isBusy: boolean;
  isRunning: boolean;
  isT3Synced: boolean;
  draftWorkspace: string;
  draftDir?: string;
  providers: ProviderStatus[];
  workflows: WorkflowFileInfo[];
  defaultProvider: string;
  selectedProvider: string;
  selectedModel: string;
  selectedEffort: string;
  selectedMode: ThreadMode;
  loopMax: number;
  loopBusy: boolean;
  savedSnippets: PromptSnippet[];
  tts: MobileTtsState;
  keyboardVisible: boolean;
  bottomInset: number;
  draftAppendText?: string;
  queuedMsgs?: QueuedFollowUpItem[];
  queuedMsgsByRun?: Record<string, QueuedFollowUpItem[]>;
}

const EMPTY_QUEUED_LIST: QueuedFollowUpItem[] = [];

export const ThreadComposer = memo(
  forwardRef<ThreadComposerHandle, ThreadComposerProps>(function ThreadComposer(
    {
      runId,
      runStatus,
      runCwd,
      runWorktreePath,
      hasSteps,
      lastStepId,
      lastStepFinishedAt,
      lastStepHasOutput,
      isBusy,
      isRunning,
      isT3Synced,
      draftWorkspace,
      draftDir,
      providers,
      workflows,
      defaultProvider,
      selectedProvider,
      selectedModel,
      selectedEffort,
      selectedMode,
      loopMax,
      loopBusy,
      savedSnippets,
      tts,
      keyboardVisible,
      bottomInset,
      draftAppendText,
      queuedMsgs: syncedQueuedMsgs = EMPTY_QUEUED_LIST,
      queuedMsgsByRun: syncedQueuedByRun,
    },
    ref,
  ) {
    const { theme } = useTheme();
    const {
      host,
      consumedDraftAppend: onConsumedDraftAppend,
      startNewThread: onStartNewThread,
      startRace: onStartRace,
      startBlankChat: onNewChat,
      openOverview: onOpenOverview,
      openSettings: onOpenSettings,
      selectTool: onOpenTool,
      optimisticSteer: onOptimisticSteer,
      rollbackOptimisticSteer: onRollbackOptimisticSteer,
      updateRunQueue: onUpdateRunQueue,
      hydrateLocalQueuedFallback: onHydrateLocalQueuedFallback,
      claimRunQueue: onClaimRunQueue,
      refreshThread: onRefresh,
    } = useMobileActions();
    const {
      changeProvider: onChangeProvider,
      changeModel: onChangeModel,
      changeEffort: onChangeEffort,
      changeMode: onChangeMode,
      setLoopMax: onSetLoopMax,
      toggleVerifyLoop: onToggleVerifyLoop,
      startSideChatForCurrent: onStartSideChat,
      runVerify: onRunVerify,
      openBoardModal: onOpenBoard,
      openSettleModal: onOpenSettle,
      openDelegateModal: onOpenDelegate,
      forkThread: onForkThread,
      exportMarkdown: onExportMarkdown,
      scrollToBottom: onScrollToBottom,
      setActionErr: onSetActionErr,
    } = useThreadActions();
    const hasRun = Boolean(runId);
    const isOptimisticRun = runId.startsWith("opt-run-");

    // Composer-local state: keystrokes & cursor changes never re-render ThreadScreen!
    const [reply, setReply] = useState("");
    const [composerSelPos, setComposerSelPos] = useState(0);
    const [composerFocused, setComposerFocused] = useState(false);
    const [composerExpanded, setComposerExpanded] = useState(false);
    const [showCodePreview, setShowCodePreview] = useState(true);
    const [sending, setSending] = useState(false);
    const [stoppingRun, setStoppingRun] = useState(false);
    const [uploading, setUploading] = useState(false);
    const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
    const [recording, setRecording] = useState(false);
    const [recordingSec, setRecordingSec] = useState(0);
    const [transcribing, setTranscribing] = useState(false);
    const [pendingVoiceNote, setPendingVoiceNote] = useState<{
      uri: string;
      durationSec: number;
      draftKey: string;
    } | null>(null);
    const [slashErr, setSlashErr] = useState("");
    const [attachments, setAttachments] = useState<ParsedAttachment[]>([]);
    const [useWorktree, setUseWorktree] = useState(false);
    const [followUpMode, setFollowUpMode] = useState<FollowUpMode>(DEFAULT_FOLLOW_UP_MODE);
    const [selectedWorkflow, setSelectedWorkflow] = useState<string>("quick");
    const [raceMode, setRaceMode] = useState(false);
    const [raceProviders, setRaceProviders] = useState<string[]>([]);
    const [raceWorktree, setRaceWorktree] = useState(true);
    const [raceAutoVerify, setRaceAutoVerify] = useState(true);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [wsFilesCache, setWsFilesCache] = useState<FileTreeEntry[]>([]);
    const [wsSkillsCache, setWsSkillsCache] = useState<SkillInfo[]>([]);
    const [wsCommandsCache, setWsCommandsCache] = useState<CommandInfo[]>([]);
    const [suggestedPrompt, setSuggestedPrompt] = useState("");

    const composerInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
    const prevReplyRef = useRef("");
    const attachmentsRef = useRef<ParsedAttachment[]>([]);
    attachmentsRef.current = attachments;
    const composerSelRef = useRef(0);
    const draftsByRunRef = useRef<Record<string, string>>({});
    const attachmentsByRunRef = useRef<Record<string, ParsedAttachment[]>>({});
    const queuedMsgsByRunRef = useRef<Record<string, QueuedFollowUpItem[]>>({});
    if (syncedQueuedByRun) {
      queuedMsgsByRunRef.current = syncedQueuedByRun;
    }
    const followUpModeRef = useRef<FollowUpMode>(followUpMode);
    followUpModeRef.current = followUpMode;
    const userToggledFollowUpRef = useRef(false);
    const hydratedHostIdRef = useRef<string>("");
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const hostIdRef = useRef(host.id);
    hostIdRef.current = host.id;
    const lastDraftKeyRef = useRef<string>(runId || "__blank__");
    const lastSuggestKeyRef = useRef("");
    const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const recordingRef = useRef(false);
    const recordingSecRef = useRef(0);
    const startingRecRef = useRef(false);
    const lastRecUriRef = useRef<string | null>(null);
    const pendingVoiceNoteRef = useRef<{
      uri: string;
      durationSec: number;
      draftKey: string;
    } | null>(null);
    const handleToggleVoiceRef = useRef<() => Promise<void>>(async () => {});
    const queueDispatchInFlightRef = useRef(false);
    const queuePausedRunRef = useRef<string>("");
    const prevRunningRef = useRef(false);
    const prevRunIdRef = useRef("");
    const sendingGuardRef = useRef(false);

    const flushComposerStateNow = useCallback(() => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (hydratedHostIdRef.current !== hostIdRef.current) return;
      void saveComposerState(hostIdRef.current, {
        draftsByRun: draftsByRunRef.current,
        attachmentsByRun: attachmentsByRunRef.current,
        queuedMsgsByRun: queuedMsgsByRunRef.current,
        followUpMode: followUpModeRef.current,
      });
    }, []);

    const scheduleComposerPersist = useCallback(() => {
      if (hydratedHostIdRef.current !== hostIdRef.current) return;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        void saveComposerState(hostIdRef.current, {
          draftsByRun: draftsByRunRef.current,
          attachmentsByRun: attachmentsByRunRef.current,
          queuedMsgsByRun: queuedMsgsByRunRef.current,
          followUpMode: followUpModeRef.current,
        });
      }, 400);
    }, []);

    const queuedMsgs = runId ? syncedQueuedMsgs : EMPTY_QUEUED_LIST;
    const setQueuedMsgs = useCallback(
      (updater: QueuedFollowUpItem[] | ((prev: QueuedFollowUpItem[]) => QueuedFollowUpItem[])) => {
        if (!runId) return;
        onUpdateRunQueue(runId, updater);
        scheduleComposerPersist();
      },
      [runId, onUpdateRunQueue, scheduleComposerPersist],
    );

    // Mirror synced cross-device queue updates to local offline cache
    useEffect(() => {
      if (!syncedQueuedByRun) return;
      queuedMsgsByRunRef.current = syncedQueuedByRun;
      scheduleComposerPersist();
    }, [syncedQueuedByRun, scheduleComposerPersist]);

    const updateReply = useCallback((next: string) => {
      prevReplyRef.current = next;
      composerSelRef.current = next.length;
      setComposerSelPos(next.length);
      setReply(next);
      setSlashErr("");
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        setReply: (text: string) => {
          updateReply(text);
        },
        setReplyAndFocus: (text: string, focusDelayMs = 60) => {
          updateReply(text);
          if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
          focusTimerRef.current = setTimeout(() => {
            focusTimerRef.current = null;
            composerInputRef.current?.focus();
          }, focusDelayMs);
        },
        appendQuote: (quote: string) => {
          const prev = prevReplyRef.current;
          updateReply(prev.trim() ? `${prev.trimEnd()}\n\n${quote}\n\n` : `${quote}\n\n`);
          composerInputRef.current?.focus();
        },
        focus: () => {
          composerInputRef.current?.focus();
        },
      }),
      [updateReply],
    );

    // Fetch workspace files, skills & commands for @mention and /slash autocomplete
    useEffect(() => {
      const dir = resolveComposerContextDir(runWorktreePath, runCwd, draftDir);
      let cancelled = false;
      void Promise.all([
        duetApi.filesTree(host, dir).catch(() => []),
        duetApi.skillsList(host, dir).catch(() => []),
        duetApi.commandsList(host, dir).catch(() => []),
      ]).then(([f, sk, cm]) => {
        if (cancelled) return;
        setWsFilesCache(Array.isArray(f) ? f.filter((x) => !x.is_dir).slice(0, 400) : []);
        setWsSkillsCache(Array.isArray(sk) ? sk : []);
        setWsCommandsCache(Array.isArray(cm) ? cm : []);
      });
      return () => {
        cancelled = true;
      };
    }, [host, runCwd, runWorktreePath, draftDir, draftWorkspace]);

    // Consume external draftAppendText (e.g. quoted from Files/Terminal/CodeLab)
    useEffect(() => {
      if (!draftAppendText) return;
      const prev = prevReplyRef.current;
      const next = prev.trim() ? `${prev.trimEnd()}\n\n${draftAppendText}` : draftAppendText;
      updateReply(next);
      onConsumedDraftAppend?.();
    }, [draftAppendText, onConsumedDraftAppend, updateReply]);

    // Hydrate persisted per-run drafts, attachments, queued follow-ups & followUpMode
    useEffect(() => {
      let alive = true;
      const targetHostId = host.id;
      void loadComposerState(targetHostId).then((loaded) => {
        if (!alive) return;
        hydratedHostIdRef.current = targetHostId;
        const mergedDrafts: Record<string, string> = {
          ...loaded.draftsByRun,
          ...draftsByRunRef.current,
        };
        const mergedAttachments: Record<string, ParsedAttachment[]> = {
          ...loaded.attachmentsByRun,
          ...attachmentsByRunRef.current,
        };
        draftsByRunRef.current = mergedDrafts;
        attachmentsByRunRef.current = mergedAttachments;

        const curKey = lastDraftKeyRef.current;
        if (!prevReplyRef.current && mergedDrafts[curKey]) {
          const restored = mergedDrafts[curKey];
          prevReplyRef.current = restored;
          composerSelRef.current = restored.length;
          setComposerSelPos(restored.length);
          setReply(restored);
        }
        if (attachmentsRef.current.length === 0 && (mergedAttachments[curKey]?.length ?? 0) > 0) {
          const restoredAtts = mergedAttachments[curKey].map((a) => ({ ...a }));
          attachmentsRef.current = restoredAtts;
          setAttachments(restoredAtts);
        }

        if (Object.keys(loaded.queuedMsgsByRun).length > 0) {
          onHydrateLocalQueuedFallback(loaded.queuedMsgsByRun);
        }
        if (!userToggledFollowUpRef.current) {
          followUpModeRef.current = loaded.followUpMode;
          setFollowUpMode(loaded.followUpMode);
        }
      });
      return () => {
        alive = false;
      };
    }, [host.id]);

    // Preserve per-thread composer drafts AND attachments across thread switches & restarts
    useEffect(() => {
      if (isOptimisticRun) return;
      const key = runId || "__blank__";
      if (lastDraftKeyRef.current !== key) return;
      if (reply) draftsByRunRef.current[key] = reply;
      else delete draftsByRunRef.current[key];
      if (attachments.length > 0) {
        attachmentsByRunRef.current[key] = attachments.map((a) => ({ ...a }));
      } else {
        delete attachmentsByRunRef.current[key];
      }
      scheduleComposerPersist();
    }, [reply, attachments, runId, isOptimisticRun, scheduleComposerPersist]);

    useEffect(() => {
      if (isOptimisticRun) return;
      const nextKey = runId || "__blank__";
      if (lastDraftKeyRef.current !== nextKey) {
        const prevKey = lastDraftKeyRef.current;
        const swapped = swapComposerRunState(
          prevKey,
          nextKey,
          prevReplyRef.current,
          attachmentsRef.current,
          draftsByRunRef.current,
          attachmentsByRunRef.current,
        );
        lastDraftKeyRef.current = nextKey;
        prevReplyRef.current = swapped.reply;
        composerSelRef.current = swapped.reply.length;
        setComposerSelPos(swapped.reply.length);
        setReply(swapped.reply);
        setSlashErr("");
        attachmentsRef.current = swapped.attachments;
        setAttachments(swapped.attachments);
        scheduleComposerPersist();
      }
    }, [runId, isOptimisticRun, scheduleComposerPersist]);

    // Predictive next-prompt suggestion when idle after a completed turn
    useEffect(() => {
      if (!runId || isOptimisticRun || !hasSteps) {
        setSuggestedPrompt("");
        return;
      }
      const busyNow =
        runStatus === "running" || runStatus === "pending" || runStatus === "waiting_approval";
      if (busyNow) {
        setSuggestedPrompt("");
        return;
      }
      if (!lastStepHasOutput) return;
      const key = `${runId}:${lastStepId}:${lastStepFinishedAt}`;
      if (lastSuggestKeyRef.current === key) return;
      lastSuggestKeyRef.current = key;
      let alive = true;
      const timer = setTimeout(() => {
        void duetApi
          .suggestPrompt(host, runId)
          .then((res) => {
            if (alive && res?.suggestion?.trim()) {
              setSuggestedPrompt(res.suggestion.trim());
            }
          })
          .catch(() => {});
      }, 500);
      return () => {
        alive = false;
        clearTimeout(timer);
      };
    }, [host, runId, runStatus, hasSteps, lastStepId, lastStepFinishedAt, lastStepHasOutput]);

    // Stop active voice recording cleanly WITHOUT deleting audio & flush persisted drafts when app enters background
    useEffect(() => {
      const sub = AppState.addEventListener("change", (nextState) => {
        if (nextState === "background" || nextState === "inactive") {
          flushComposerStateNow();
        }
        if (nextState === "background" && recordingRef.current) {
          if (recTimerRef.current) {
            clearInterval(recTimerRef.current);
            recTimerRef.current = null;
          }
          const capturedSec = recordingSecRef.current;
          const capturedDraftKey = lastDraftKeyRef.current;
          recordingRef.current = false;
          recordingSecRef.current = 0;
          setRecording(false);
          setRecordingSec(0);
          void audioRecorder
            .stop()
            .catch(() => {})
            .finally(() => {
              const uri = audioRecorder.uri || lastRecUriRef.current;
              lastRecUriRef.current = null;
              if (uri) {
                const prevPending = pendingVoiceNoteRef.current;
                if (prevPending && prevPending.uri !== uri) {
                  try {
                    new File(prevPending.uri).delete();
                  } catch {}
                }
                const saved = {
                  uri,
                  durationSec: capturedSec,
                  draftKey: capturedDraftKey,
                };
                pendingVoiceNoteRef.current = saved;
                setPendingVoiceNote(saved);
              }
            });
          void setAudioModeAsync({
            allowsRecording: false,
            playsInSilentMode: true,
          }).catch(() => {});
        }
      });
      return () => sub.remove();
    }, [audioRecorder, flushComposerStateNow]);

    // Stop active voice recording, flush drafts, delete temp file & clear timers on unmount so microphone/storage aren't leaked
    useEffect(() => {
      return () => {
        flushComposerStateNow();
        startingRecRef.current = false;
        if (recTimerRef.current) {
          clearInterval(recTimerRef.current);
          recTimerRef.current = null;
        }
        if (focusTimerRef.current) {
          clearTimeout(focusTimerRef.current);
          focusTimerRef.current = null;
        }
        const cleanupTempFile = (uri: string | null | undefined) => {
          if (!uri) return;
          try {
            new File(uri).delete();
          } catch {}
        };
        if (pendingVoiceNoteRef.current) {
          cleanupTempFile(pendingVoiceNoteRef.current.uri);
          pendingVoiceNoteRef.current = null;
        }
        if (recordingRef.current) {
          recordingRef.current = false;
          recordingSecRef.current = 0;
          void audioRecorder
            .stop()
            .catch(() => {})
            .finally(() => {
              cleanupTempFile(audioRecorder.uri || lastRecUriRef.current);
              lastRecUriRef.current = null;
            });
          void setAudioModeAsync({
            allowsRecording: false,
            playsInSilentMode: true,
          }).catch(() => {});
        } else {
          cleanupTempFile(lastRecUriRef.current);
          lastRecUriRef.current = null;
        }
      };
    }, [audioRecorder, flushComposerStateNow]);

    const toggleRaceProvider = (id: string) => {
      setRaceProviders((prev) => {
        if (prev.includes(id)) return prev.filter((x) => x !== id);
        if (prev.length >= 3) return [...prev.slice(1), id];
        return [...prev, id];
      });
    };

    const resolveContextMentions = useCallback(
      async (rawText: string, ctxDir: string): Promise<string> => {
        const tokens = extractContextTokens(rawText);
        if (tokens.length === 0) return rawText;
        const blocks = await Promise.all(
          tokens.map(async (tok): Promise<string> => {
            try {
              if (tok.kind === "diff") {
                const ov = await duetApi.gitOverview(host, ctxDir);
                if (ov.diff) {
                  return `<git_diff branch="${ov.branch}">\n${ov.diff.slice(0, 6000)}\n</git_diff>`;
                }
              } else if (tok.kind === "terminal") {
                const tail = await duetApi.terminalTail(host, { dir: ctxDir });
                if (tail.output) {
                  return `<terminal_tail>\n${tail.output.slice(-4000)}\n</terminal_tail>`;
                }
              } else if (tok.kind === "pr") {
                const prRes = await duetApi.prsList(host, ctxDir);
                const prs = Array.isArray(prRes?.prs) ? prRes.prs.slice(0, 8) : [];
                if (prs.length > 0) {
                  const lines = prs.map(
                    (p) => `#${p.number} [${p.state}] ${p.title} (${p.head_ref || p.branch || ""})`,
                  );
                  return `<open_prs>\n${lines.join("\n")}\n</open_prs>`;
                }
              } else if (tok.kind === "file" && tok.path) {
                const f = await duetApi.filesRead(host, tok.path, ctxDir);
                if (f && !f.binary && typeof f.content === "string" && f.content.length > 0) {
                  return formatResolvedFileContext(tok.path, f.content);
                }
              }
            } catch {
              // Ignore unreachable mention target and continue sending
            }
            return "";
          }),
        );
        const nonEmpty = blocks.filter(Boolean);
        return nonEmpty.length > 0 ? `${rawText}\n\n${nonEmpty.join("\n\n")}` : rawText;
      },
      [host],
    );

    const dispatchSteer = useCallback(
      async (item: {
        text: string;
        attachments?: ParsedAttachment[];
        tags?: unknown[];
        provider?: string;
        model?: string;
        effort?: string;
        mode?: string;
      }): Promise<boolean> => {
        if (!runId) return false;
        setSending(true);
        onSetActionErr("");
        const attLines = formatAttachmentLines(item.attachments ?? []);
        const pasteLines: string[] = [];
        if (Array.isArray(item.tags)) {
          for (const rawTag of item.tags) {
            if (!rawTag || typeof rawTag !== "object") continue;
            const t = rawTag as Record<string, unknown>;
            if (t.kind === "paste" && typeof t.content === "string" && t.content.trim()) {
              pasteLines.push(`<pasted_snippet>\n${t.content}\n</pasted_snippet>`);
            }
          }
        }
        const prefix = [attLines, ...pasteLines].filter(Boolean).join("\n\n");
        const optimisticBody = prefix ? `${prefix}\n\n${item.text}`.trim() : item.text;
        const effectiveProvider = item.provider || selectedProvider || defaultProvider;
        const tempId = onOptimisticSteer
          ? onOptimisticSteer(runId, optimisticBody, effectiveProvider)
          : "";
        onScrollToBottom();
        try {
          const ctxDir = resolveComposerContextDir(runWorktreePath, runCwd, draftDir);
          const resolvedText = await resolveContextMentions(item.text, ctxDir);
          const full = prefix ? `${prefix}\n\n${resolvedText}`.trim() : resolvedText;
          await duetApi.steerRun(host, runId, {
            note: full,
            provider: item.provider || selectedProvider || undefined,
            model: (item.model ?? selectedModel).trim() || undefined,
            effort: (item.effort ?? selectedEffort) || undefined,
            mode: item.mode || selectedMode,
          });
          onRefresh();
          return true;
        } catch (err) {
          if (tempId && onRollbackOptimisticSteer) {
            onRollbackOptimisticSteer(runId, tempId);
          }
          onSetActionErr(err instanceof Error ? err.message : "Failed sending reply");
          return false;
        } finally {
          setSending(false);
        }
      },
      [
        runId,
        runCwd,
        runWorktreePath,
        draftDir,
        host,
        selectedProvider,
        defaultProvider,
        selectedModel,
        selectedEffort,
        selectedMode,
        resolveContextMentions,
        onOptimisticSteer,
        onRollbackOptimisticSteer,
        onRefresh,
        onScrollToBottom,
        onSetActionErr,
      ],
    );

    // Auto-dispatch next queued follow-up message whenever thread is idle (even after switching back)
    useEffect(() => {
      if (runId !== prevRunIdRef.current) {
        prevRunIdRef.current = runId;
        prevRunningRef.current = isBusy;
        if (queuePausedRunRef.current && queuePausedRunRef.current !== runId) {
          queuePausedRunRef.current = "";
        }
      }
      if (isBusy) {
        prevRunningRef.current = true;
        if (queuePausedRunRef.current === runId) {
          queuePausedRunRef.current = "";
        }
        return;
      }
      prevRunningRef.current = false;
      if (
        runStatus === "cancelled" ||
        runStatus === "failed" ||
        runStatus === "rate_limited"
      ) {
        if (runId) queuePausedRunRef.current = runId;
        return;
      }
      if (
        !canAutoDispatchQueuedFollowUp(runStatus, isBusy) ||
        sending ||
        queueDispatchInFlightRef.current ||
        !runId ||
        queuedMsgs.length === 0 ||
        queuePausedRunRef.current === runId
      ) {
        return;
      }
      const nextMsg = queuedMsgs[0];
      if (!nextMsg) return;
      queueDispatchInFlightRef.current = true;
      void onClaimRunQueue(runId, nextMsg.id)
        .then(async (claimed) => {
          if (!claimed) return;
          const ok = await dispatchSteer(nextMsg);
          if (!ok) {
            // Re-enqueue at the front and pause auto-retry so a failed message stays intact across devices
            setQueuedMsgs((prev) => [nextMsg, ...prev.filter((item) => item.id !== nextMsg.id)]);
            queuePausedRunRef.current = runId;
          }
        })
        .finally(() => {
          queueDispatchInFlightRef.current = false;
        });
    }, [isBusy, runStatus, queuedMsgs, sending, runId, onClaimRunQueue, setQueuedMsgs, dispatchSteer]);

    // Built-in slash command execution: returns "executed" (clear draft), "error" (keep draft), or "passthrough" (send to agent)
    const tryExecuteSlashCommand = useCallback(
      async (raw: string): Promise<"executed" | "error" | "passthrough"> => {
        const trimmed = raw.trim();
        if (!trimmed.startsWith("/")) return "passthrough";
        const parts = trimmed.split(/\s+/);
        const cmd = parts[0].toLowerCase();
        const arg = trimmed.slice(cmd.length).trim();

        const failSlash = (msg: string): "error" => {
          setSlashErr(msg);
          onSetActionErr(msg);
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          return "error";
        };

        if (cmd === "/") {
          return failSlash("Enter a command like /files, /diff, /verify, or /settings.");
        }

        const toolTarget = SLASH_TOOL_MAP[cmd];
        if (toolTarget) {
          setSlashErr("");
          onSetActionErr("");
          onOpenTool(toolTarget);
          return "executed";
        }
        const directCmds: Record<string, () => void> = {
          "/clear": () => updateReply(""),
          "/new": onNewChat,
          "/overview": onOpenOverview,
          "/settings": onOpenSettings,
          "/verify": onRunVerify,
          "/board": onOpenBoard,
          "/memory": onOpenBoard,
        };
        if (directCmds[cmd]) {
          setSlashErr("");
          onSetActionErr("");
          directCmds[cmd]();
          return "executed";
        }
        if (runId) {
          const runCmds: Record<string, () => void> = {
            "/settle": onOpenSettle,
            "/fork": onForkThread,
            "/export": onExportMarkdown,
            "/side": onStartSideChat,
            "/branch": onStartSideChat,
            "/delegate": onOpenDelegate,
            "/subagent": onOpenDelegate,
          };
          if (runCmds[cmd]) {
            setSlashErr("");
            onSetActionErr("");
            runCmds[cmd]();
            return "executed";
          }
          if (cmd === "/compact") {
            try {
              await duetApi.compactRun(host, runId, arg);
              setSlashErr("");
              onSetActionErr("");
              onRefresh();
              return "executed";
            } catch (e) {
              return failSlash(
                e instanceof Error ? e.message : "Compact failed — your draft was preserved.",
              );
            }
          }
          if (cmd === "/loop") {
            let maxIters = 3;
            if (parts[1] !== undefined) {
              const parsed = Number(parts[1]);
              if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > 10) {
                return failSlash(
                  `Invalid /loop count "${parts[1]}". Use a whole number from 0 to 10 (e.g. /loop 3).`,
                );
              }
              maxIters = parsed;
            }
            const loopCmd = parts.slice(2).join(" ");
            try {
              await duetApi.setRunLoop(host, runId, maxIters, loopCmd);
              onSetLoopMax(maxIters);
              setSlashErr("");
              onSetActionErr("");
              onRefresh();
              return "executed";
            } catch (e) {
              return failSlash(
                e instanceof Error ? e.message : "Loop update failed — your draft was preserved.",
              );
            }
          }
        } else if (ACTIVE_RUN_ONLY_CMDS.has(cmd)) {
          return failSlash(`${cmd} requires an active thread — send a message first.`);
        }
        return "passthrough";
      },
      [
        host,
        runId,
        updateReply,
        onNewChat,
        onOpenOverview,
        onOpenSettings,
        onOpenTool,
        onRunVerify,
        onOpenBoard,
        onOpenSettle,
        onForkThread,
        onExportMarkdown,
        onStartSideChat,
        onOpenDelegate,
        onSetLoopMax,
        onRefresh,
        onSetActionErr,
      ],
    );

    // Active @mention or /slash autocomplete items
    const composerSuggestions = useMemo(() => {
      const before = reply.slice(
        0,
        composerSelPos > 0 || reply.length === 0 ? composerSelPos : reply.length,
      );
      const slashM = /^\/([a-z0-9_-]*)$/i.exec(before.trimStart());
      if (slashM && !reply.includes("\n")) {
        const q = slashM[1].toLowerCase();
        const skillItems = wsSkillsCache.map((sk, idx) => ({
          key: `sk:${sk.source || "repo"}:${sk.name}:${idx}`,
          label: `/${sk.name}`,
          desc: sk.description || `Skill (${sk.source})`,
          kind: "skill" as const,
          insert: `Use skill /${sk.name}: `,
        }));
        const cmdItems = wsCommandsCache.map((cm, idx) => ({
          key: `uc:${cm.source || "repo"}:${cm.name}:${idx}`,
          label: `/${cm.name}`,
          desc: cm.description || `Command (${cm.source})`,
          kind: "skill" as const,
          insert: `/${cm.name} `,
        }));
        const snipItems = savedSnippets.map((sn) => ({
          key: `sn:${sn.id}`,
          label: `/${sn.name}`,
          desc: sn.prompt.slice(0, 60),
          kind: "snippet" as const,
          insert: sn.prompt,
        }));
        return [...BUILTIN_SLASH_SUGGESTIONS, ...skillItems, ...cmdItems, ...snipItems]
          .filter(
            (item) =>
              !q || item.label.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q),
          )
          .slice(0, 8);
      }

      const atM = /(?:^|\s)@([^\s@]*)$/.exec(before);
      if (atM) {
        const q = atM[1].toLowerCase();
        const files = wsFilesCache
          .filter((f) => !q || f.path.toLowerCase().includes(q))
          .slice(0, 12)
          .map((f) => ({
            key: `at:f:${f.path}`,
            label: `@${f.path}`,
            desc: f.name,
            kind: "mention" as const,
            insert: `@${f.path} `,
          }));
        return [
          ...DYNAMIC_MENTIONS.filter((d) => !q || d.label.toLowerCase().includes(q)),
          ...files,
        ].slice(0, 8);
      }
      return [];
    }, [reply, composerSelPos, wsFilesCache, wsSkillsCache, wsCommandsCache, savedSnippets]);

    const applyComposerSuggestion = useCallback(
      (item: { kind: "cmd" | "skill" | "snippet" | "mention"; insert: string }) => {
        void Haptics.selectionAsync();
        if (item.kind === "cmd") {
          // Parameterized commands (trailing space, e.g. "/compact ") populate the composer so the user can add arguments.
          if (item.insert.endsWith(" ")) {
            updateReply(item.insert);
            return;
          }
          void tryExecuteSlashCommand(item.insert).then((res) => {
            if (res === "executed") {
              updateReply("");
            } else if (res === "error") {
              prevReplyRef.current = item.insert;
              composerSelRef.current = item.insert.length;
              setComposerSelPos(item.insert.length);
              setReply(item.insert);
            }
          });
          return;
        }
        if (item.kind === "snippet" || item.kind === "skill") {
          updateReply(item.insert);
          return;
        }
        const pos = composerSelPos > 0 || reply.length === 0 ? composerSelPos : reply.length;
        const before = reply.slice(0, pos);
        const after = reply.slice(pos);
        const replaced = before.replace(/@[^\s@]*$/, item.insert);
        updateReply(`${replaced}${after}`);
      },
      [composerSelPos, reply, tryExecuteSlashCommand, updateReply],
    );

    const sendReply = async () => {
      const rawDraft = reply;
      const text = rawDraft.trim();
      const draftAttachments = attachments;
      const origDraftKey = runId || "__blank__";
      if ((!text && draftAttachments.length === 0) || sending || isOptimisticRun || sendingGuardRef.current) return;

      if (draftAttachments.length === 0 && text.startsWith("/")) {
        const slashRes = await tryExecuteSlashCommand(text);
        if (slashRes === "executed") {
          updateReply("");
          return;
        }
        if (slashRes === "error") {
          // Keep draft text intact so the user can inspect and fix the command.
          return;
        }
      }

      let chosenRaceProviders: string[] = [];
      if (!hasRun && raceMode) {
        const avail = providers.filter((p) => p.available).map((p) => p.id);
        chosenRaceProviders =
          raceProviders.length >= 2 ? raceProviders : avail.slice(0, Math.min(2, avail.length));
        if (chosenRaceProviders.length < 2) {
          onSetActionErr("Select at least 2 available providers to run a Race.");
          return;
        }
      }

      sendingGuardRef.current = true;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      updateReply("");
      attachmentsRef.current = [];
      setAttachments([]);
      delete draftsByRunRef.current[origDraftKey];
      delete attachmentsByRunRef.current[origDraftKey];
      scheduleComposerPersist();

      const restoreDraftIfEmpty = () => {
        draftsByRunRef.current[origDraftKey] = rawDraft;
        if (draftAttachments.length > 0) {
          attachmentsByRunRef.current[origDraftKey] = draftAttachments.map((a) => ({ ...a }));
        }
        if (lastDraftKeyRef.current === origDraftKey) {
          if (!prevReplyRef.current) {
            updateReply(rawDraft);
          }
          if (draftAttachments.length > 0) {
            setAttachments((cur) => {
              if (cur.length === 0) {
                const restored = draftAttachments.map((a) => ({ ...a }));
                attachmentsRef.current = restored;
                return restored;
              }
              return cur;
            });
          }
        }
        scheduleComposerPersist();
      };

      try {
        if (!hasRun) {
          setSending(true);
          onSetActionErr("");
          try {
            const ctxDir = resolveComposerContextDir(runWorktreePath, runCwd, draftDir);
            const resolvedText = await resolveContextMentions(text, ctxDir);
            const attLines = formatAttachmentLines(draftAttachments);
            const full = attLines ? `${attLines}\n\n${resolvedText}`.trim() : resolvedText;
            if (raceMode) {
              await onStartRace({
                workspace: draftWorkspace || "home",
                prompt: full,
                providers: chosenRaceProviders,
                useWorktree: raceWorktree && (draftWorkspace || "home") !== "home",
                autoVerify: raceAutoVerify,
                mode: selectedMode,
              });
              setRaceMode(false);
            } else {
              await onStartNewThread({
                workspace: draftWorkspace || "home",
                workflow: selectedWorkflow || "quick",
                prompt: full,
                provider: selectedProvider || defaultProvider,
                model: selectedModel.trim() || undefined,
                effort: selectedEffort || undefined,
                useWorktree: useWorktree && (draftWorkspace || "home") !== "home",
                mode: selectedMode,
                verifyLoopMax: loopMax,
              });
            }
          } catch (err) {
            restoreDraftIfEmpty();
            onSetActionErr(err instanceof Error ? err.message : "Failed starting chat");
          } finally {
            setSending(false);
          }
          return;
        }
        if (isBusy && followUpMode === "queue") {
          queuePausedRunRef.current = "";
          const queuedItem = makeQueuedItem(text, {
            attachments: draftAttachments,
            provider: selectedProvider || undefined,
            model: selectedModel.trim() || undefined,
            effort: selectedEffort || undefined,
            mode: selectedMode,
          });
          setQueuedMsgs((prev) => [...prev, queuedItem]);
          return;
        }
        // Active thread immediate steer: dispatchSteer shows optimistic bubble IMMEDIATELY
        // and resolves @file/@diff/@terminal/@pr in parallel before sending.
        const ok = await dispatchSteer({
          text,
          attachments: draftAttachments,
          provider: selectedProvider || undefined,
          model: selectedModel.trim() || undefined,
          effort: selectedEffort || undefined,
          mode: selectedMode,
        });
        if (!ok) {
          restoreDraftIfEmpty();
        }
      } finally {
        sendingGuardRef.current = false;
      }
    };

    const sendQueuedNow = async (idx: number) => {
      if (!runId || sending || queueDispatchInFlightRef.current) return;
      const msg = queuedMsgs[idx];
      if (!msg) return;
      queueDispatchInFlightRef.current = true;
      queuePausedRunRef.current = "";
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      try {
        const claimed = await onClaimRunQueue(runId, msg.id);
        if (!claimed) return;
        try {
          await duetApi.cancelRun(host, runId);
        } catch {}
        const ok = await dispatchSteer(msg);
        if (!ok) {
          setQueuedMsgs((prev) => [msg, ...prev.filter((item) => item.id !== msg.id)]);
        }
      } finally {
        queueDispatchInFlightRef.current = false;
      }
    };

    const handleEditQueued = (idx: number) => {
      const res = editQueuedItem(
        queuedMsgs,
        idx,
        prevReplyRef.current,
        attachmentsRef.current,
        {
          provider: selectedProvider || undefined,
          model: selectedModel.trim() || undefined,
          effort: selectedEffort || undefined,
          mode: selectedMode,
        },
      );
      if (!res) return;
      void Haptics.selectionAsync();
      setQueuedMsgs(res.nextQueue);
      updateReply(res.editedText);
      attachmentsRef.current = res.editedAttachments;
      setAttachments(res.editedAttachments);
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
      focusTimerRef.current = setTimeout(() => {
        focusTimerRef.current = null;
        composerInputRef.current?.focus();
      }, 60);
    };

    const handleReorderQueued = (idx: number, delta: -1 | 1) => {
      void Haptics.selectionAsync();
      setQueuedMsgs((prev) => reorderQueuedItem(prev, idx, delta));
    };

    const uploadPickedImage = async (source: "library" | "camera") => {
      const targetDraftKey = lastDraftKeyRef.current;
      onSetActionErr("");
      try {
        if (source === "camera") {
          const perm = await ImagePicker.requestCameraPermissionsAsync();
          if (!perm.granted) {
            onSetActionErr("Camera permission denied.");
            return;
          }
        } else {
          const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
          if (!perm.granted && perm.accessPrivileges !== "limited") {
            onSetActionErr("Photo library permission denied.");
            return;
          }
        }
        const pickerOpts: ImagePicker.ImagePickerOptions = {
          mediaTypes: ["images"],
          base64: true,
          quality: 0.72,
          exif: false,
        };
        const picked =
          source === "camera"
            ? await ImagePicker.launchCameraAsync(pickerOpts)
            : await ImagePicker.launchImageLibraryAsync(pickerOpts);
        if (picked.canceled || !picked.assets?.length) return;
        const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
        const asset = picked.assets[0];
        if (typeof asset.fileSize === "number" && asset.fileSize > MAX_UPLOAD_BYTES) {
          onSetActionErr("Image is too large (max 12 MB).");
          return;
        }
        setUploading(true);
        let b64 = asset.base64 || "";
        if (!b64 && asset.uri) {
          const f = new File(asset.uri);
          if (typeof f.size === "number" && f.size > MAX_UPLOAD_BYTES) {
            onSetActionErr("Image is too large (max 12 MB).");
            return;
          }
          b64 = await f.base64();
        }
        if (!b64) {
          onSetActionErr("Could not read image data.");
          return;
        }
        if (Math.floor(b64.length * 0.75) > MAX_UPLOAD_BYTES) {
          onSetActionErr("Image is too large (max 12 MB).");
          return;
        }
        let fname = asset.fileName || `photo-${Date.now()}.jpg`;
        if (!/\.(png|jpe?g|webp|gif)$/i.test(fname)) {
          const ext =
            asset.mimeType === "image/png"
              ? ".png"
              : asset.mimeType === "image/webp"
                ? ".webp"
                : asset.mimeType === "image/gif"
                  ? ".gif"
                  : ".jpg";
          fname = `${fname.replace(/\.[^.]+$/, "")}${ext}`;
        }
        const uploaded = await duetApi.uploadImage(host, fname, b64);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        const newAtt: ParsedAttachment = {
          name: uploaded.name || fname,
          url: uploaded.url,
          path: uploaded.path || undefined,
        };
        if (lastDraftKeyRef.current === targetDraftKey) {
          setAttachments((prev) => {
            const next = [...prev, newAtt];
            attachmentsRef.current = next;
            return next;
          });
        } else {
          attachmentsByRunRef.current[targetDraftKey] = [
            ...(attachmentsByRunRef.current[targetDraftKey] ?? []),
            newAtt,
          ];
          scheduleComposerPersist();
        }
      } catch (err) {
        onSetActionErr(err instanceof Error ? err.message : "Upload failed");
      } finally {
        setUploading(false);
      }
    };

    const handleAttachPhoto = () => {
      Alert.alert("Attach Image", "Choose a source", [
        { text: "Photo Library", onPress: () => void uploadPickedImage("library") },
        { text: "Take Photo", onPress: () => void uploadPickedImage("camera") },
        { text: "Cancel", style: "cancel" },
      ]);
    };

    const handleCancelVoice = async () => {
      if (!recordingRef.current || transcribing) return;
      if (recTimerRef.current) {
        clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      recordingRef.current = false;
      recordingSecRef.current = 0;
      void Haptics.selectionAsync();
      let recordedUri: string | null = null;
      try {
        await audioRecorder.stop();
        recordedUri = audioRecorder.uri || lastRecUriRef.current;
      } catch {
        recordedUri = audioRecorder.uri || lastRecUriRef.current;
      } finally {
        lastRecUriRef.current = null;
        if (recordedUri) {
          try {
            new File(recordedUri).delete();
          } catch {}
        }
        setRecording(false);
        setRecordingSec(0);
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => {});
      }
    };

    const transcribeAudioUri = async (
      uri: string,
      targetDraftKey: string,
    ): Promise<{ ok: boolean; oversized?: boolean }> => {
      const MAX_VOICE_BYTES = 12 * 1024 * 1024;
      const recFile = new File(uri);
      if (typeof recFile.size === "number" && recFile.size > MAX_VOICE_BYTES) {
        onSetActionErr("Voice recording exceeds 12 MB limit.");
        return { ok: false, oversized: true };
      }
      const b64 = await recFile.base64();
      if (Math.floor(b64.length * 0.75) > MAX_VOICE_BYTES) {
        onSetActionErr("Voice recording exceeds 12 MB limit.");
        return { ok: false, oversized: true };
      }
      const res = await duetApi.transcribeVoice(host, "audio/m4a", b64);
      const transcript = (res.text || "").trim();
      if (res.ok && transcript) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        if (lastDraftKeyRef.current === targetDraftKey) {
          const prev = prevReplyRef.current;
          const next = prev ? `${prev} ${transcript}` : transcript;
          updateReply(next);
        } else {
          const prevDraft = draftsByRunRef.current[targetDraftKey] || "";
          draftsByRunRef.current[targetDraftKey] = prevDraft
            ? `${prevDraft} ${transcript}`
            : transcript;
          scheduleComposerPersist();
        }
        return { ok: true };
      }
      onSetActionErr(res.error || "Voice transcription returned no speech");
      return { ok: false };
    };

    const handleTranscribePendingVoice = async () => {
      const pending = pendingVoiceNoteRef.current;
      if (!pending || transcribing) return;
      setTranscribing(true);
      onSetActionErr("");
      try {
        const result = await transcribeAudioUri(pending.uri, pending.draftKey);
        if (result.ok || result.oversized) {
          pendingVoiceNoteRef.current = null;
          setPendingVoiceNote(null);
          try {
            new File(pending.uri).delete();
          } catch {}
        }
      } catch (err) {
        onSetActionErr(err instanceof Error ? err.message : "Voice transcription failed");
      } finally {
        setTranscribing(false);
      }
    };

    const handleDiscardPendingVoice = () => {
      if (transcribing) return;
      void Haptics.selectionAsync();
      const pending = pendingVoiceNoteRef.current;
      pendingVoiceNoteRef.current = null;
      setPendingVoiceNote(null);
      if (pending?.uri) {
        try {
          new File(pending.uri).delete();
        } catch {}
      }
    };

    const handleToggleVoice = async () => {
      if (startingRecRef.current) return;
      startingRecRef.current = true;
      onSetActionErr("");
      try {
        if (recordingRef.current) {
          const capturedSec = recordingSecRef.current;
          recordingRef.current = false;
          recordingSecRef.current = 0;
          if (recTimerRef.current) {
            clearInterval(recTimerRef.current);
            recTimerRef.current = null;
          }
          const targetDraftKey = lastDraftKeyRef.current;
          setTranscribing(true);
          let recordedUri: string | null = null;
          let preserveForRetry = false;
          try {
            await audioRecorder.stop();
            recordedUri = audioRecorder.uri || lastRecUriRef.current;
            if (!recordedUri) return;
            const result = await transcribeAudioUri(recordedUri, targetDraftKey);
            if (!result.ok && !result.oversized) {
              preserveForRetry = true;
              const saved = {
                uri: recordedUri,
                durationSec: capturedSec,
                draftKey: targetDraftKey,
              };
              pendingVoiceNoteRef.current = saved;
              setPendingVoiceNote(saved);
            }
          } catch (err) {
            onSetActionErr(err instanceof Error ? err.message : "Voice transcription failed");
            if (recordedUri) {
              preserveForRetry = true;
              const saved = {
                uri: recordedUri,
                durationSec: capturedSec,
                draftKey: targetDraftKey,
              };
              pendingVoiceNoteRef.current = saved;
              setPendingVoiceNote(saved);
            }
          } finally {
            const uriToDelete = recordedUri || audioRecorder.uri || lastRecUriRef.current;
            lastRecUriRef.current = null;
            if (uriToDelete && !preserveForRetry) {
              try {
                new File(uriToDelete).delete();
              } catch {}
            }
            setRecording(false);
            setRecordingSec(0);
            setTranscribing(false);
            await setAudioModeAsync({
              allowsRecording: false,
              playsInSilentMode: true,
            }).catch(() => {});
          }
          return;
        }

        try {
          const perm = await requestRecordingPermissionsAsync();
          if (!perm.granted) {
            onSetActionErr("Microphone permission required for voice input.");
            return;
          }
          if (pendingVoiceNoteRef.current) {
            try {
              new File(pendingVoiceNoteRef.current.uri).delete();
            } catch {}
            pendingVoiceNoteRef.current = null;
            setPendingVoiceNote(null);
          }
          await setAudioModeAsync({
            allowsRecording: true,
            playsInSilentMode: true,
          });
          await audioRecorder.prepareToRecordAsync();
          audioRecorder.record();
          lastRecUriRef.current = audioRecorder.uri ?? null;
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          recordingRef.current = true;
          recordingSecRef.current = 0;
          setRecording(true);
          setRecordingSec(0);
          if (recTimerRef.current) {
            clearInterval(recTimerRef.current);
            recTimerRef.current = null;
          }
          const MAX_VOICE_SEC = 180;
          let elapsedSec = 0;
          recTimerRef.current = setInterval(() => {
            elapsedSec += 1;
            recordingSecRef.current = elapsedSec;
            setRecordingSec(elapsedSec);
            if (elapsedSec >= MAX_VOICE_SEC && recordingRef.current) {
              if (recTimerRef.current) {
                clearInterval(recTimerRef.current);
                recTimerRef.current = null;
              }
              void handleToggleVoiceRef.current();
            }
          }, 1000);
        } catch (err) {
          recordingRef.current = false;
          recordingSecRef.current = 0;
          if (recTimerRef.current) {
            clearInterval(recTimerRef.current);
            recTimerRef.current = null;
          }
          const failedUri = audioRecorder.uri || lastRecUriRef.current;
          lastRecUriRef.current = null;
          if (failedUri) {
            try {
              new File(failedUri).delete();
            } catch {}
          }
          setRecording(false);
          setRecordingSec(0);
          await setAudioModeAsync({
            allowsRecording: false,
            playsInSilentMode: true,
          }).catch(() => {});
          onSetActionErr(err instanceof Error ? err.message : "Could not start recording");
        }
      } finally {
        startingRecRef.current = false;
      }
    };
    handleToggleVoiceRef.current = handleToggleVoice;

    const handleReplyChange = useCallback((next: string) => {
      const prev = prevReplyRef.current;
      let out = next;

      // Auto-indent when starting a list at column 0 (`- `, `* `, `+ `, `1. `)
      if (next.length === prev.length + 1) {
        let diffIdx = 0;
        while (diffIdx < prev.length && prev[diffIdx] === next[diffIdx]) diffIdx++;
        const ch = next[diffIdx];
        if (ch === " ") {
          const lineStart = next.lastIndexOf("\n", diffIdx - 1) + 1;
          const beforeSpace = next.slice(lineStart, diffIdx);
          if (/^(?:[-*+]|\d+\.)$/.test(beforeSpace)) {
            out = next.slice(0, lineStart) + "  " + beforeSpace + " " + next.slice(diffIdx + 1);
            composerSelRef.current = diffIdx + 3;
          }
        } else if (ch === "\n") {
          // Inside a fenced code block: preserve leading indentation on newline
          if (isOffsetInsideFence(next, diffIdx)) {
            const prevLineStart = next.lastIndexOf("\n", diffIdx - 1) + 1;
            const prevLine = next.slice(prevLineStart, diffIdx);
            const indent = /^([ \t]+)/.exec(prevLine)?.[1] ?? "";
            if (indent) {
              out = next.slice(0, diffIdx + 1) + indent + next.slice(diffIdx + 1);
              composerSelRef.current = diffIdx + 1 + indent.length;
            }
          } else {
            // Smart list continuation / empty-bullet outdent-or-exit on newline
            const prevLineStart = next.lastIndexOf("\n", diffIdx - 1) + 1;
            const prevLine = next.slice(prevLineStart, diffIdx);
            const emptyM = /^(\s*)(?:[-*+]|\d+\.)\s*$/.exec(prevLine);
            if (emptyM) {
              if (emptyM[1].length > 2) {
                const reduced = prevLine.slice(2);
                out = next.slice(0, prevLineStart) + reduced + next.slice(diffIdx + 1);
                composerSelRef.current = prevLineStart + reduced.length;
              } else {
                out = next.slice(0, prevLineStart) + next.slice(diffIdx + 1);
                composerSelRef.current = prevLineStart;
              }
            } else {
              const bulletM = /^(\s*)([-*+])\s+(.+)$/.exec(prevLine);
              const numM = /^(\s*)(\d+)\.\s+(.+)$/.exec(prevLine);
              if (bulletM || numM) {
                const prefix = bulletM
                  ? `${bulletM[1]}${bulletM[2]} `
                  : `${numM![1]}${Number(numM![2]) + 1}. `;
                out = next.slice(0, diffIdx + 1) + prefix + next.slice(diffIdx + 1);
                composerSelRef.current = diffIdx + 1 + prefix.length;
              }
            }
          }
        }
      }

      prevReplyRef.current = out;
      setComposerSelPos(composerSelRef.current);
      setReply(out);
    }, []);

    const draftCodeBlocks = useMemo(() => extractDraftCodeBlocks(reply), [reply]);
    const contextTokens = useMemo(() => extractContextTokens(reply), [reply]);

    const indentReplyListLine = useCallback((dir: 1 | -1) => {
      const cur = prevReplyRef.current;
      const pos = Math.max(0, Math.min(cur.length, composerSelRef.current || cur.length));
      const lineStart = cur.lastIndexOf("\n", Math.max(0, pos - 1)) + 1;
      const lineEndRaw = cur.indexOf("\n", pos);
      const lineEnd = lineEndRaw < 0 ? cur.length : lineEndRaw;
      const curLine = cur.slice(lineStart, lineEnd);
      const inFence = isOffsetInsideFence(cur, pos);
      if (!inFence && !/^\s*(?:[-*+]|\d+\.)\s/.test(curLine)) return;
      let next = cur;
      let nextPos = pos;
      if (dir > 0) {
        next = cur.slice(0, lineStart) + "  " + curLine + cur.slice(lineEnd);
        nextPos = pos + 2;
      } else {
        const strip = curLine.startsWith("  ")
          ? 2
          : curLine.startsWith(" ") || curLine.startsWith("\t")
            ? 1
            : 0;
        if (strip === 0) return;
        next = cur.slice(0, lineStart) + curLine.slice(strip) + cur.slice(lineEnd);
        nextPos = Math.max(lineStart, pos - strip);
      }
      void Haptics.selectionAsync();
      prevReplyRef.current = next;
      composerSelRef.current = nextPos;
      setComposerSelPos(nextPos);
      setReply(next);
    }, []);

    const insertCodeFence = useCallback(() => {
      const cur = prevReplyRef.current;
      const fenceCount = (cur.match(/^\s*```/gm) ?? []).length;
      const isUnclosed = fenceCount % 2 === 1;
      let next: string;
      if (isUnclosed) {
        next = cur.endsWith("\n") ? `${cur}\`\`\`\n` : `${cur}\n\`\`\`\n`;
      } else {
        const prefix = cur.length > 0 && !cur.endsWith("\n") ? "\n" : "";
        next = `${cur}${prefix}\`\`\`\n`;
      }
      void Haptics.selectionAsync();
      prevReplyRef.current = next;
      composerSelRef.current = next.length;
      setComposerSelPos(next.length);
      setReply(next);
      setShowCodePreview(true);
      composerInputRef.current?.focus();
    }, []);

    const activeLineCanIndent = useMemo(() => {
      if (!reply) return false;
      const pos = Math.max(0, Math.min(reply.length, composerSelPos || reply.length));
      if (isOffsetInsideFence(reply, pos)) return true;
      const lineStart = reply.lastIndexOf("\n", Math.max(0, pos - 1)) + 1;
      const lineEndRaw = reply.indexOf("\n", pos);
      const curLine = reply.slice(lineStart, lineEndRaw < 0 ? reply.length : lineEndRaw);
      return /^\s*(?:[-*+]|\d+\.)\s/.test(curLine);
    }, [reply, composerSelPos]);

    const composerExpandedRef = useRef(composerExpanded);
    composerExpandedRef.current = composerExpanded;
    const keyboardVisibleRef = useRef(keyboardVisible);
    keyboardVisibleRef.current = keyboardVisible;

    // Collapse expanded composer cleanly when switching threads
    useEffect(() => {
      setComposerExpanded(false);
    }, [runId]);

    const applyComposerFlick = useCallback((dx: number, dy: number, vy: number) => {
      const act = resolveComposerFlick({
        dx,
        dy,
        vy,
        expanded: composerExpandedRef.current,
        keyboardVisible: keyboardVisibleRef.current,
      });
      if (act === "expand") {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setComposerExpanded(true);
        void Haptics.selectionAsync();
        composerInputRef.current?.focus();
      } else if (act === "collapse") {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setComposerExpanded(false);
        void Haptics.selectionAsync();
      } else if (act === "dismiss_keyboard") {
        void Haptics.selectionAsync();
        Keyboard.dismiss();
      }
    }, []);

    const composerFlickPan = useRef(
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, gs) =>
          Math.abs(gs.dy) > 14 && Math.abs(gs.dy) > Math.abs(gs.dx) * 1.35,
        onPanResponderRelease: (_evt, gs) => {
          applyComposerFlick(gs.dx, gs.dy, gs.vy);
        },
      }),
    ).current;

    return (
      <>
        {/* Bottom Unified Composer (works for Blank New Chat, Live Threads & T3 Code follow-ups) */}
        <View
          style={[
            styles.composerOuter,
            {
              borderTopColor: theme.border,
              backgroundColor: theme.bg,
              paddingBottom: keyboardVisible ? 6 : Math.max(bottomInset, 10),
            },
          ]}
          {...composerFlickPan.panHandlers}
        >
          {/* Read-Aloud TTS Mini-Player Bar */}
          {tts.speaking && (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 7,
                marginHorizontal: 12,
                marginTop: 6,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 9,
                borderWidth: 1,
                borderColor: theme.accentBorder,
                backgroundColor: theme.accentBg,
              }}
            >
              <Text
                style={{ fontSize: 11.5, fontWeight: "700", color: theme.accent, flex: 1 }}
                numberOfLines={1}
              >
                Reading {Math.min(tts.chunkIndex + 1, Math.max(1, tts.chunkCount))}/
                {Math.max(1, tts.chunkCount)}
              </Text>
              <Pressable
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 3,
                  borderRadius: 6,
                  backgroundColor: theme.bgCard,
                }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  cycleTtsSpeed();
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.text }}>
                  {tts.rate}×
                </Text>
              </Pressable>
              <Pressable
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 3,
                  borderRadius: 6,
                  backgroundColor: theme.bgCard,
                }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  toggleTtsSkipCode();
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textSoft }}>
                  {tts.skipCode ? "Skip code" : "Read code"}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Stop text-to-speech playback"
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 6,
                  backgroundColor: theme.err,
                }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  stopTts();
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: contrastOnFill(theme.err) }}>Stop</Text>
              </Pressable>
            </View>
          )}

          {/* Predictive Next-Prompt Suggestion Chip */}
          {Boolean(hasRun && suggestedPrompt && !reply.trim() && !recording) && (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                marginHorizontal: 12,
                marginTop: 6,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: theme.accentBorder,
                backgroundColor: theme.bgCard,
              }}
            >
              <Pressable
                style={{ flex: 1 }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  updateReply(suggestedPrompt);
                  setSuggestedPrompt("");
                  if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
                  focusTimerRef.current = setTimeout(() => {
                    focusTimerRef.current = null;
                    composerInputRef.current?.focus();
                  }, 60);
                }}
              >
                <Text style={{ fontSize: 12, color: theme.textSoft }} numberOfLines={1}>
                  {suggestedPrompt}
                </Text>
              </Pressable>
              <Pressable hitSlop={8} onPress={() => setSuggestedPrompt("")}>
                <Text style={{ fontSize: 13, color: theme.textMuted, paddingHorizontal: 2 }}>
                  ×
                </Text>
              </Pressable>
            </View>
          )}

          {queuedMsgs.length > 0 && (
            <View style={{ paddingHorizontal: 12, paddingTop: 6, gap: 4 }}>
              <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textMuted }}>
                Queued ({queuedMsgs.length}) · sends when turn finishes
              </Text>
              {queuedMsgs.map((qm, idx) => (
                <View
                  key={qm.id}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 8,
                    paddingVertical: 5,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.border,
                    backgroundColor: theme.bgCard,
                  }}
                >
                  <Text style={{ flex: 1, fontSize: 12, color: theme.textSoft }} numberOfLines={1}>
                    {qm.attachments?.length ? `[${qm.attachments.length}] ` : ""}
                    {qm.text || "(Image attachment)"}
                  </Text>
                  {queuedMsgs.length > 1 && (
                    <>
                      <Pressable
                        hitSlop={6}
                        disabled={idx === 0}
                        onPress={() => handleReorderQueued(idx, -1)}
                        style={{ opacity: idx === 0 ? 0.3 : 1, paddingHorizontal: 2 }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "700", color: theme.textMuted }}>
                          ↑
                        </Text>
                      </Pressable>
                      <Pressable
                        hitSlop={6}
                        disabled={idx === queuedMsgs.length - 1}
                        onPress={() => handleReorderQueued(idx, 1)}
                        style={{
                          opacity: idx === queuedMsgs.length - 1 ? 0.3 : 1,
                          paddingHorizontal: 2,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "700", color: theme.textMuted }}>
                          ↓
                        </Text>
                      </Pressable>
                    </>
                  )}
                  <Pressable hitSlop={6} onPress={() => handleEditQueued(idx)}>
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.textSoft }}>
                      Edit
                    </Text>
                  </Pressable>
                  <Pressable hitSlop={8} onPress={() => void sendQueuedNow(idx)}>
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>
                      Interrupt &amp; Send
                    </Text>
                  </Pressable>
                  <Pressable
                    hitSlop={8}
                    onPress={() => setQueuedMsgs((prev) => prev.filter((item) => item.id !== qm.id))}
                  >
                    <Text style={{ fontSize: 13, color: theme.textMuted, paddingHorizontal: 4 }}>
                      ×
                    </Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}

          {contextTokens.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.attStrip}
              {...HORIZONTAL_SWIPE_LOCK_PROPS}
            >
              {contextTokens.map((tok) => {
                const prefix =
                  tok.kind === "file"
                    ? "@ "
                    : tok.kind === "diff"
                      ? "± "
                      : tok.kind === "terminal"
                        ? ">_ "
                        : "⎇ ";
                return (
                  <Pressable
                    key={tok.token}
                    style={[
                      styles.ctxPill,
                      {
                        borderColor: theme.accentBorder,
                        backgroundColor: theme.accentBg,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      updateReply(removeContextToken(reply, tok.token));
                    }}
                  >
                    <Text style={[styles.ctxPillTxt, { color: theme.accent }]} numberOfLines={1}>
                      {prefix}
                      {tok.label}
                    </Text>
                    <Text style={[styles.ctxPillX, { color: theme.accent }]}>×</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {attachments.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.attStrip}
            >
              {attachments.map((att, idx) => {
                const attSrc = authImageSource(host, att.url, 96);
                return (
                  <Pressable
                    key={`${att.url}-${idx}`}
                    style={[
                      styles.attChip,
                      { borderColor: theme.border, backgroundColor: theme.bgCard },
                    ]}
                    onPress={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    {attSrc ? <Image source={attSrc} style={styles.attThumb} /> : null}
                    <Text style={[styles.attName, { color: theme.textSoft }]} numberOfLines={1}>
                      {att.name} ×
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {!recording && pendingVoiceNote && (
            <View
              style={[
                styles.voiceBar,
                { borderColor: theme.warn, backgroundColor: theme.warnBg },
              ]}
            >
              <Text
                style={[styles.voiceTxt, { color: theme.text }]}
                numberOfLines={1}
                ellipsizeMode="tail"
              >
                Unsent voice note ({formatVoiceDuration(pendingVoiceNote.durationSec)})
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Discard unsent voice note"
                hitSlop={6}
                style={({ pressed }) => [
                  styles.voiceCancelBtn,
                  {
                    borderColor: theme.borderStrong,
                    backgroundColor: theme.bgCard,
                    opacity: transcribing ? 0.5 : 1,
                  },
                  pressStyle(pressed, 0.94),
                ]}
                disabled={transcribing}
                onPress={handleDiscardPendingVoice}
              >
                <Text style={[styles.voiceDoneTxt, { color: theme.textSoft }]}>Discard</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Transcribe unsent voice note"
                hitSlop={6}
                style={({ pressed }) => [
                  styles.voiceDoneBtn,
                  { backgroundColor: theme.accent, opacity: transcribing ? 0.5 : 1 },
                  pressStyle(pressed, 0.94),
                ]}
                disabled={transcribing}
                onPress={() => void handleTranscribePendingVoice()}
              >
                <Text style={[styles.voiceDoneTxt, { color: theme.accentText }]}>
                  {transcribing ? "…" : "Transcribe"}
                </Text>
              </Pressable>
            </View>
          )}

          {Boolean(slashErr) && (
            <View
              accessibilityLiveRegion="polite"
              style={[
                styles.slashErrBar,
                { borderColor: theme.err, backgroundColor: theme.errBg },
              ]}
            >
              <Text style={[styles.slashErrTxt, { color: theme.err }]}>{slashErr}</Text>
              <Pressable
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Dismiss command error"
                onPress={() => setSlashErr("")}
              >
                <Text style={[styles.slashErrDismiss, { color: theme.err }]}>×</Text>
              </Pressable>
            </View>
          )}

          {recording ? (
            <View
              style={[styles.voiceBar, { borderColor: theme.err, backgroundColor: theme.errBg }]}
            >
              <PulseDot color={theme.err} size={10} active />
              <Text style={[styles.voiceTxt, { color: theme.text }]}>
                Listening… {recordingSec}s
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel voice recording"
                hitSlop={6}
                style={({ pressed }) => [
                  styles.voiceCancelBtn,
                  {
                    borderColor: theme.borderStrong,
                    backgroundColor: theme.bgCard,
                    opacity: transcribing ? 0.5 : 1,
                  },
                  pressStyle(pressed, 0.94),
                ]}
                disabled={transcribing}
                onPress={() => void handleCancelVoice()}
              >
                <Text style={[styles.voiceDoneTxt, { color: theme.textSoft }]}>Cancel</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Finish and transcribe voice recording"
                hitSlop={6}
                style={({ pressed }) => [
                  styles.voiceDoneBtn,
                  { backgroundColor: theme.accent, opacity: transcribing ? 0.5 : 1 },
                  pressStyle(pressed, 0.94),
                ]}
                disabled={transcribing}
                onPress={() => void handleToggleVoice()}
              >
                <Text style={[styles.voiceDoneTxt, { color: theme.accentText }]}>
                  {transcribing ? "…" : "Done"}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View
              style={[
                styles.composerBox,
                {
                  borderColor: composerFocused ? theme.accent : theme.borderStrong,
                  backgroundColor: theme.bgCard,
                },
              ]}
            >
              {/* Subtle vertical-flick grabber zone: swipe up to expand editor, swipe down to collapse / dismiss keyboard */}
              <Pressable
                style={styles.composerGrabberZone}
                hitSlop={{ top: 8, bottom: 4, left: 32, right: 32 }}
                accessibilityLabel={
                  composerExpanded
                    ? "Collapse composer"
                    : "Swipe up to expand composer or down to dismiss keyboard"
                }
                onPress={() => {
                  if (composerExpanded) {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setComposerExpanded(false);
                    void Haptics.selectionAsync();
                  } else if (keyboardVisible) {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setComposerExpanded(true);
                    void Haptics.selectionAsync();
                  }
                }}
              >
                <View
                  style={[
                    styles.composerGrabberPill,
                    { backgroundColor: composerExpanded ? theme.accent : theme.borderStrong },
                  ]}
                />
                {composerExpanded && (
                  <Text style={[styles.composerGrabberCollapseTxt, { color: theme.textMuted }]}>
                    ⤡
                  </Text>
                )}
              </Pressable>
              {draftCodeBlocks.length > 0 && (
                <View
                  style={[
                    styles.composerCodeEmbed,
                    { borderColor: theme.border, backgroundColor: theme.bgCode },
                  ]}
                  onTouchStart={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchStart}
                  onTouchEnd={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchEnd}
                  onTouchCancel={HORIZONTAL_SWIPE_LOCK_PROPS.onTouchCancel}
                >
                  <View
                    style={[styles.composerCodeEmbedHead, { borderBottomColor: theme.border }]}
                  >
                    <Text style={[styles.composerCodeEmbedLang, { color: theme.accent }]}>
                      {"</> "}
                      {draftCodeBlocks.length === 1
                        ? `${draftCodeBlocks[0].lang || "code"} · ${Math.max(1, draftCodeBlocks[0].code.split("\n").length)}L${draftCodeBlocks[0].closed ? "" : " · editing"}`
                        : `${draftCodeBlocks.length} code blocks`}
                    </Text>
                    <Pressable onPress={() => setShowCodePreview((v) => !v)} hitSlop={8}>
                      <Text style={{ fontSize: 11, color: theme.textMuted }}>
                        {showCodePreview ? "Hide" : "Show"}
                      </Text>
                    </Pressable>
                  </View>
                  {showCodePreview && (
                    <ScrollView
                      style={styles.composerCodeEmbedScroll}
                      nestedScrollEnabled
                      showsVerticalScrollIndicator={false}
                    >
                      {draftCodeBlocks.map((blk, bi) => (
                        <View
                          key={`draft-cb-${bi}`}
                          style={
                            bi > 0
                              ? [styles.composerCodeEmbedSep, { borderTopColor: theme.border }]
                              : undefined
                          }
                        >
                          {draftCodeBlocks.length > 1 && (
                            <Text
                              style={[styles.composerCodeEmbedSubLang, { color: theme.textDim }]}
                            >
                              {blk.lang || "code"}
                            </Text>
                          )}
                          <ScrollView
                            horizontal
                            nestedScrollEnabled
                            showsHorizontalScrollIndicator={false}
                            onScrollBeginDrag={HORIZONTAL_SWIPE_LOCK_PROPS.onScrollBeginDrag}
                            onScrollEndDrag={HORIZONTAL_SWIPE_LOCK_PROPS.onScrollEndDrag}
                          >
                            <Text style={[styles.composerCodeEmbedTxt, { color: theme.text }]}>
                              {blk.code || " "}
                            </Text>
                          </ScrollView>
                        </View>
                      ))}
                    </ScrollView>
                  )}
                </View>
              )}
              {composerSuggestions.length > 0 && (
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  style={{
                    maxHeight: 168,
                    marginRight: 10,
                    marginBottom: 6,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.border,
                    backgroundColor: theme.bgCard,
                  }}
                >
                  {composerSuggestions.map((item) => (
                    <Pressable
                      key={item.key}
                      onPress={() => applyComposerSuggestion(item)}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
                        gap: 8,
                      }}
                    >
                      <Text
                        style={{
                          fontFamily: MONO_FONT,
                          fontSize: 12.5,
                          fontWeight: "600",
                          color: theme.accent,
                        }}
                        numberOfLines={1}
                      >
                        {item.label}
                      </Text>
                      <Text
                        style={{
                          fontSize: 11.5,
                          color: theme.textMuted,
                          flex: 1,
                          textAlign: "right",
                        }}
                        numberOfLines={1}
                      >
                        {item.desc}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
              <TextInput
                ref={composerInputRef}
                style={[
                  styles.input,
                  composerExpanded && styles.inputExpanded,
                  { color: theme.text },
                ]}
                textAlignVertical={composerExpanded ? "top" : "auto"}
                placeholder={
                  !hasRun
                    ? `Message ${draftWorkspace === "home" ? "Home Conductor" : `/${draftWorkspace}`}…`
                    : isT3Synced
                      ? "Send a local Duet follow-up…"
                      : "Ask a follow-up…"
                }
                placeholderTextColor={theme.textDim}
                value={reply}
                onChangeText={handleReplyChange}
                onFocus={() => setComposerFocused(true)}
                onBlur={() => setComposerFocused(false)}
                onSelectionChange={(e) => {
                  const pos = e.nativeEvent.selection.start;
                  composerSelRef.current = pos;
                  setComposerSelPos(pos);
                }}
                multiline
                maxLength={8000}
              />
              <View style={styles.composerRow}>
                <ScrollView
                  horizontal
                  keyboardShouldPersistTaps="handled"
                  showsHorizontalScrollIndicator={false}
                  style={{ flex: 1, minWidth: 0 }}
                  contentContainerStyle={styles.composerLeft}
                  {...HORIZONTAL_SWIPE_LOCK_PROPS}
                >
                  {activeLineCanIndent && (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Outdent list item"
                        style={[
                          styles.toolBtn,
                          {
                            borderColor: theme.borderStrong,
                            backgroundColor: theme.bgElevated,
                          },
                        ]}
                        onPress={() => indentReplyListLine(-1)}
                        hitSlop={6}
                      >
                        <Text style={[styles.toolTxt, { color: theme.accent }]}>⇤</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Indent list item"
                        style={[
                          styles.toolBtn,
                          {
                            borderColor: theme.borderStrong,
                            backgroundColor: theme.bgElevated,
                          },
                        ]}
                        onPress={() => indentReplyListLine(1)}
                        hitSlop={6}
                      >
                        <Text style={[styles.toolTxt, { color: theme.accent }]}>⇥</Text>
                      </Pressable>
                    </>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Insert code block"
                    style={[
                      styles.toolBtn,
                      {
                        borderColor: draftCodeBlocks.some((b) => !b.closed)
                          ? theme.accent
                          : theme.border,
                        backgroundColor: draftCodeBlocks.some((b) => !b.closed)
                          ? theme.accentBg
                          : "transparent",
                      },
                    ]}
                    onPress={insertCodeFence}
                    hitSlop={6}
                  >
                    <Text
                      style={[
                        styles.toolTxt,
                        {
                          color: draftCodeBlocks.some((b) => !b.closed)
                            ? theme.accent
                            : theme.textSoft,
                          fontFamily: MONO_FONT,
                        },
                      ]}
                    >
                      {"</>"}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Attach image"
                    hitSlop={6}
                    style={[styles.toolBtn, { borderColor: theme.border }]}
                    onPress={() => void handleAttachPhoto()}
                    disabled={uploading}
                  >
                    <Text style={[styles.toolTxt, { color: theme.textSoft }]}>
                      {uploading ? "…" : "+"}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Record voice input"
                    hitSlop={6}
                    style={[styles.toolBtn, { borderColor: theme.border }]}
                    onPress={() => void handleToggleVoice()}
                    disabled={transcribing}
                  >
                    <Text style={[styles.toolTxt, { color: theme.textSoft }]}>
                      {transcribing ? "…" : "Mic"}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Choose model, workflow, or race mode"
                    hitSlop={4}
                    style={[
                      styles.provChip,
                      styles.modelChip,
                      { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setPickerOpen(true);
                    }}
                  >
                    <Text
                      style={[styles.provTxt, { color: theme.text }]}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                    >
                      {!hasRun && raceMode
                        ? `Race (${Math.max(2, raceProviders.length)})`
                        : !hasRun && selectedWorkflow !== "quick"
                          ? selectedWorkflow
                          : `${selectedModel.trim() || selectedProvider || defaultProvider || "model"}${
                              selectedEffort ? ` · ${selectedEffort}` : ""
                            }${!hasRun && useWorktree && draftWorkspace !== "home" ? " · worktree" : ""}${
                              !hasRun && selectedMode === "conductor" ? " · conductor" : ""
                            }`}{" "}
                      ▾
                    </Text>
                  </Pressable>
                  {isBusy && hasRun && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        followUpMode === "steer"
                          ? "Follow-up mode: Steer"
                          : "Follow-up mode: Queue"
                      }
                      accessibilityHint={
                        followUpMode === "steer"
                          ? "Interrupts the running turn immediately. Tap to switch to Queue."
                          : "Waits for the running turn to finish. Tap to switch to Steer."
                      }
                      style={[
                        styles.provChip,
                        styles.followUpChip,
                        {
                          borderColor: followUpMode === "steer" ? theme.warn : theme.border,
                          backgroundColor:
                            followUpMode === "steer" ? theme.warnBg : "transparent",
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        userToggledFollowUpRef.current = true;
                        setFollowUpMode((m) => {
                          const next: FollowUpMode = m === "queue" ? "steer" : "queue";
                          followUpModeRef.current = next;
                          void saveFollowUpMode(next);
                          scheduleComposerPersist();
                          return next;
                        });
                      }}
                    >
                      <Text
                        style={[
                          styles.provTxt,
                          { color: followUpMode === "steer" ? theme.warn : theme.textMuted },
                        ]}
                        numberOfLines={1}
                      >
                        {followUpMode === "steer" ? "Steer" : "Queue"}
                      </Text>
                    </Pressable>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      loopMax > 0 ? `Verify loop enabled (${loopMax} rounds)` : "Verify loop off"
                    }
                    accessibilityHint="Automatically re-runs project verification and fixes failures."
                    style={[
                      styles.provChip,
                      {
                        borderColor: loopMax > 0 ? theme.accent : theme.border,
                        backgroundColor: loopMax > 0 ? theme.accentBg : "transparent",
                      },
                    ]}
                    disabled={loopBusy}
                    onPress={onToggleVerifyLoop}
                  >
                    <Text
                      style={[
                        styles.provTxt,
                        { color: loopMax > 0 ? theme.accent : theme.textMuted },
                      ]}
                    >
                      {loopMax > 0 ? `↻ Loop ${loopMax}` : "↻ Loop"}
                    </Text>
                  </Pressable>
                </ScrollView>

                <View style={styles.composerRight}>
                  <View
                    style={[styles.composerRightDivider, { backgroundColor: theme.border }]}
                    pointerEvents="none"
                  />
                  {keyboardVisible && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Hide keyboard"
                      style={({ pressed }) => [
                        styles.kbDismissBtn,
                        { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                        pressStyle(pressed, 0.9),
                      ]}
                      hitSlop={{ top: 6, bottom: 8, left: 6, right: 0 }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        Keyboard.dismiss();
                      }}
                    >
                      <Text style={[styles.kbDismissTxt, { color: theme.textMuted }]}>⌄</Text>
                    </Pressable>
                  )}
                  {isRunning && hasRun && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Stop running thread"
                      style={({ pressed }) => [
                        styles.composerStopBtn,
                        {
                          borderColor: theme.err,
                          backgroundColor: theme.errBg,
                          opacity: stoppingRun ? 0.5 : 1,
                        },
                        pressStyle(pressed, 0.93),
                      ]}
                      disabled={stoppingRun || isOptimisticRun}
                      hitSlop={{ top: 6, bottom: 8, left: 6, right: 0 }}
                      onPress={() => {
                        if (stoppingRun || !runId || isOptimisticRun) return;
                        setStoppingRun(true);
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                        void duetApi
                          .cancelRun(host, runId)
                          .then(() => onRefresh())
                          .catch((err) =>
                            onSetActionErr(
                              err instanceof Error ? err.message : "Failed stopping thread",
                            ),
                          )
                          .finally(() => setStoppingRun(false));
                      }}
                    >
                      <Text style={[styles.composerStopTxt, { color: theme.err }]}>
                        {stoppingRun ? "…" : "■ Stop"}
                      </Text>
                    </Pressable>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      isBusy
                        ? followUpMode === "steer"
                          ? "Interrupt and steer"
                          : "Queue follow-up"
                        : "Send message"
                    }
                    style={styles.sendBtnTouch}
                    hitSlop={{ top: 8, right: 14, bottom: 14, left: 4 }}
                    pressRetentionOffset={{ top: 24, right: 24, bottom: 24, left: 16 }}
                    disabled={(!reply.trim() && attachments.length === 0) || sending || isOptimisticRun}
                    onPress={() => void sendReply()}
                  >
                    {({ pressed }) => (
                      <View
                        pointerEvents="none"
                        style={[
                          styles.sendBtn,
                          {
                            backgroundColor: theme.accent,
                            opacity:
                              (reply.trim() || attachments.length > 0) &&
                              !sending &&
                              !isOptimisticRun
                                ? 1
                                : 0.32,
                          },
                          pressStyle(pressed, 0.9),
                        ]}
                      >
                        {sending || isOptimisticRun ? (
                          <ActivityIndicator size="small" color={theme.accentText} />
                        ) : (
                          <Text style={[styles.sendTxt, { color: theme.accentText }]}>
                            {isBusy ? "+" : "↑"}
                          </Text>
                        )}
                      </View>
                    )}
                  </Pressable>
                </View>
              </View>
            </View>
          )}
        </View>

        {/* Provider, Workflow & Race Arena Picker Sheet (Swipe-down to dismiss) */}
        <SheetModal
          visible={pickerOpen}
          onClose={() => setPickerOpen(false)}
          sheetStyle={{ paddingHorizontal: 16, gap: 12 }}
        >
          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 12, paddingBottom: 6 }}
          >
            <Text style={[styles.promptTitle, { color: theme.text }]}>
              {!hasRun ? "Workflow, Provider & Race" : "Provider"}
            </Text>

            {!hasRun && (
              <>
                <SectionLabel>WORKFLOW / RACE ARENA</SectionLabel>
                <View style={styles.chipRow}>
                  <ChipPill
                    label="Quick Chat"
                    active={!raceMode && selectedWorkflow === "quick"}
                    haptic
                    onPress={() => {
                      setRaceMode(false);
                      setSelectedWorkflow("quick");
                    }}
                  />
                  {workflows
                    .filter((w) => workflowDisplayName(w) !== "quick")
                    .map((wf) => {
                      const wfName = workflowDisplayName(wf);
                      const active = !raceMode && selectedWorkflow === wfName;
                      return (
                        <ChipPill
                          key={wfName}
                          label={wfName}
                          active={active}
                          haptic
                          textStyle={!active ? { color: theme.text } : undefined}
                          onPress={() => {
                            setRaceMode(false);
                            setSelectedWorkflow(wfName);
                          }}
                        />
                      );
                    })}
                  {providers.filter((p) => p.available).length >= 2 && (
                    <ChipPill
                      label="Race Arena"
                      active={raceMode}
                      haptic
                      textStyle={!raceMode ? { color: theme.text } : undefined}
                      onPress={() => {
                        const next = !raceMode;
                        setRaceMode(next);
                        if (next && raceProviders.length < 2) {
                          setRaceProviders(
                            providers
                              .filter((p) => p.available)
                              .slice(0, 2)
                              .map((p) => p.id),
                          );
                        }
                      }}
                    />
                  )}
                </View>
                <Text style={[styles.modeHintTxt, { color: theme.textMuted }]}>
                  {raceMode
                    ? "Run 2–3 providers in parallel on the same prompt and compare results."
                    : selectedWorkflow === "quick"
                      ? "Direct single-agent chat in this workspace."
                      : `Multi-step workflow "${selectedWorkflow}" defined in this repository.`}
                </Text>
              </>
            )}

            <SectionLabel>
              {!hasRun && raceMode ? `RACE CONTENDERS (${raceProviders.length}/3)` : "PROVIDER"}
            </SectionLabel>
            <View style={styles.chipRow}>
              {providers
                .filter((p) => p.available)
                .map((p) => {
                  const active =
                    !hasRun && raceMode
                      ? raceProviders.includes(p.id)
                      : (selectedProvider || defaultProvider) === p.id;
                  return (
                    <ChipPill
                      key={p.id}
                      label={p.label || p.id}
                      active={active}
                      haptic
                      textStyle={!active ? { color: theme.text } : undefined}
                      onPress={() => {
                        if (!hasRun && raceMode) toggleRaceProvider(p.id);
                        else onChangeProvider(p.id);
                      }}
                    />
                  );
                })}
            </View>

            {!hasRun && raceMode && (
              <View style={{ gap: 6 }}>
                <View style={styles.chipRow}>
                  {draftWorkspace !== "home" && (
                    <ChipPill
                      label="Isolated worktrees"
                      active={raceWorktree}
                      onPress={() => setRaceWorktree((v) => !v)}
                    />
                  )}
                  <ChipPill
                    label="↻ Auto-verify"
                    active={raceAutoVerify}
                    onPress={() => setRaceAutoVerify((v) => !v)}
                  />
                </View>
                <Text style={[styles.modeHintTxt, { color: theme.textMuted }]}>
                  Isolated worktrees give each contender a clean Git branch; Auto-verify checks build/tests automatically.
                </Text>
              </View>
            )}

            {!(!hasRun && raceMode) && (
              <>
                <SectionLabel>MODEL OVERRIDE (OPTIONAL)</SectionLabel>
                <TextInput
                  style={[
                    styles.modelInput,
                    {
                      backgroundColor: theme.bgInput,
                      borderColor: theme.borderStrong,
                      color: theme.text,
                    },
                  ]}
                  value={selectedModel}
                  onChangeText={onChangeModel}
                  placeholder={
                    providers.find((p) => p.id === (selectedProvider || defaultProvider))?.model ||
                    "Provider default model"
                  }
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                <SectionLabel>REASONING EFFORT</SectionLabel>
                <View style={styles.chipRow}>
                  {["", "low", "medium", "high", "max"].map((ef) => (
                    <ChipPill
                      key={ef || "default"}
                      label={ef || "default"}
                      active={selectedEffort === ef}
                      haptic
                      onPress={() => onChangeEffort(ef)}
                    />
                  ))}
                </View>

                {!hasRun && draftWorkspace !== "home" && (
                  <View style={styles.switchRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 13, fontWeight: "600", color: theme.text }}>
                        Isolated Git Worktree
                      </Text>
                      <Text style={{ fontSize: 11, color: theme.textMuted }}>
                        Run this thread in its own clean branch & directory
                      </Text>
                    </View>
                    <Switch value={useWorktree} onValueChange={setUseWorktree} />
                  </View>
                )}
              </>
            )}

            <SectionLabel>INTERACTION MODE</SectionLabel>
            <View style={{ gap: 6 }}>
              {INTERACTION_MODE_OPTIONS.map((opt) => {
                const active = selectedMode === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onChangeMode(opt.id);
                    }}
                    style={[
                      styles.modeOptionRow,
                      {
                        borderColor: active ? theme.accent : theme.border,
                        backgroundColor: active ? theme.accentBg : theme.bgCard,
                      },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        style={[
                          styles.modeOptionTitle,
                          { color: active ? theme.accent : theme.text },
                        ]}
                      >
                        {opt.label}
                      </Text>
                      <Text style={[styles.modeOptionDesc, { color: theme.textMuted }]}>
                        {opt.desc}
                      </Text>
                    </View>
                    {active && (
                      <Text style={{ fontSize: 13, fontWeight: "700", color: theme.accent }}>✓</Text>
                    )}
                  </Pressable>
                );
              })}
            </View>

            <SectionLabel>FOLLOW-UP DELIVERY (WHILE RUNNING)</SectionLabel>
            <View style={{ gap: 6 }}>
              {FOLLOW_UP_MODE_OPTIONS.map((opt) => {
                const active = followUpMode === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      userToggledFollowUpRef.current = true;
                      followUpModeRef.current = opt.id;
                      setFollowUpMode(opt.id);
                      void saveFollowUpMode(opt.id);
                      scheduleComposerPersist();
                    }}
                    style={[
                      styles.modeOptionRow,
                      {
                        borderColor:
                          active && opt.id === "steer"
                            ? theme.warn
                            : active
                              ? theme.accent
                              : theme.border,
                        backgroundColor:
                          active && opt.id === "steer"
                            ? theme.warnBg
                            : active
                              ? theme.accentBg
                              : theme.bgCard,
                      },
                    ]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        style={[
                          styles.modeOptionTitle,
                          {
                            color:
                              active && opt.id === "steer"
                                ? theme.warn
                                : active
                                  ? theme.accent
                                  : theme.text,
                          },
                        ]}
                      >
                        {opt.label}
                      </Text>
                      <Text style={[styles.modeOptionDesc, { color: theme.textMuted }]}>
                        {opt.desc}
                      </Text>
                    </View>
                    {active && (
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: "700",
                          color: opt.id === "steer" ? theme.warn : theme.accent,
                        }}
                      >
                        ✓
                      </Text>
                    )}
                  </Pressable>
                );
              })}
            </View>

            <SectionLabel>VERIFY LOOP</SectionLabel>
            <View style={styles.switchRow}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={{ fontSize: 13, fontWeight: "600", color: theme.text }}>
                  {loopMax > 0 ? `↻ Loop enabled (${loopMax} rounds)` : "↻ Verify Loop"}
                </Text>
                <Text style={{ fontSize: 11, color: theme.textMuted }}>
                  Automatically re-runs project checks and fixes failures until green.
                </Text>
              </View>
              <Switch
                value={loopMax > 0}
                disabled={loopBusy}
                onValueChange={() => onToggleVerifyLoop()}
              />
            </View>
            <Pressable
              style={({ pressed }) => [
                styles.approveBtn,
                { backgroundColor: theme.accent, alignItems: "center", paddingVertical: 10 },
                pressStyle(pressed, 0.96),
              ]}
              onPress={() => setPickerOpen(false)}
            >
              <Text style={[styles.approveTxt, { color: theme.accentText }]}>Done</Text>
            </Pressable>
          </ScrollView>
        </SheetModal>
      </>
    );
  }),
);

const styles = StyleSheet.create({
  composerOuter: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  attStrip: { gap: 6 },
  attChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingRight: 8,
    paddingLeft: 4,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  attThumb: { width: 22, height: 22, borderRadius: 5 },
  attName: { fontSize: 11.5, maxWidth: 110 },
  ctxPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 999,
    borderWidth: 1,
  },
  ctxPillTxt: { fontSize: 11, fontFamily: MONO_FONT, fontWeight: "600", maxWidth: 150 },
  ctxPillX: { fontSize: 12.5, fontWeight: "700", lineHeight: 14 },
  composerBox: {
    borderRadius: 16,
    borderWidth: 1,
    paddingLeft: 10,
    paddingRight: 0,
    paddingTop: 2,
    paddingBottom: 0,
  },
  composerGrabberZone: {
    height: 12,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
    position: "relative",
  },
  composerGrabberPill: {
    width: 28,
    height: 3,
    borderRadius: 999,
    opacity: 0.75,
  },
  composerGrabberCollapseTxt: {
    position: "absolute",
    right: 0,
    top: -1,
    fontSize: 11,
    fontWeight: "600",
  },
  input: {
    fontSize: 14.5,
    lineHeight: 20,
    maxHeight: 110,
    paddingVertical: 2,
    marginRight: 10,
  },
  inputExpanded: {
    minHeight: 132,
    maxHeight: 240,
  },
  composerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  composerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingTop: 6,
    paddingBottom: 8,
    paddingRight: 10,
  },
  composerRight: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: 6,
  },
  composerRightDivider: {
    width: StyleSheet.hairlineWidth,
    height: 22,
    marginRight: 6,
    marginTop: 6,
    marginBottom: 8,
  },
  composerStopBtn: {
    height: 28,
    paddingHorizontal: 8,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 6,
    marginBottom: 8,
    marginRight: 1,
  },
  composerStopTxt: { fontSize: 11, fontWeight: "700" },
  toolBtn: {
    minHeight: 32,
    minWidth: 34,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  toolTxt: { fontSize: 12, fontWeight: "500" },
  provChip: {
    minHeight: 32,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  modelChip: {
    maxWidth: 152,
  },
  followUpChip: {
    flexShrink: 0,
    paddingHorizontal: 6,
  },
  provTxt: { fontSize: 11, fontFamily: MONO_FONT },
  sendBtnTouch: {
    paddingTop: 6,
    paddingBottom: 8,
    paddingLeft: 6,
    paddingRight: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  kbDismissBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 6,
    marginBottom: 8,
    marginRight: 5,
  },
  kbDismissTxt: {
    fontSize: 16,
    fontWeight: "600",
    lineHeight: 18,
    marginTop: -2,
  },
  sendTxt: { fontSize: 16, fontWeight: "700" },
  voiceBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    height: 46,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  voiceTxt: { flex: 1, fontSize: 13.5, fontWeight: "500" },
  voiceCancelBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  voiceDoneBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  voiceDoneTxt: { fontSize: 12, fontWeight: "600" },
  slashErrBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  slashErrTxt: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
    lineHeight: 16,
  },
  slashErrDismiss: {
    fontSize: 16,
    fontWeight: "700",
    paddingHorizontal: 2,
  },
  modeHintTxt: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  modeOptionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  modeOptionTitle: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  modeOptionDesc: {
    fontSize: 11.5,
    lineHeight: 15.5,
  },
  promptTitle: { fontSize: 14, fontWeight: "600" },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  modelInput: {
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontFamily: MONO_FONT,
    fontSize: 12.5,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
  },
  approveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  approveTxt: { fontSize: 12.5, fontWeight: "700" },
  composerCodeEmbed: {
    borderRadius: 9,
    borderWidth: 1,
    overflow: "hidden",
    marginRight: 10,
    marginBottom: 6,
  },
  composerCodeEmbedHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  composerCodeEmbedLang: {
    fontSize: 11,
    fontFamily: MONO_FONT,
    fontWeight: "600",
  },
  composerCodeEmbedScroll: {
    maxHeight: 150,
    paddingHorizontal: 9,
    paddingVertical: 7,
  },
  composerCodeEmbedSep: {
    marginTop: 7,
    paddingTop: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  composerCodeEmbedSubLang: {
    fontSize: 10,
    fontFamily: MONO_FONT,
    marginBottom: 3,
  },
  composerCodeEmbedTxt: {
    fontSize: 12,
    lineHeight: 17,
    fontFamily: MONO_FONT,
  },
});
