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
  Alert,
  AppState,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { authImageSource, duetApi } from "./api";
import { lockHorizontalSwipe } from "./MarkdownView";
import { MONO_FONT, useTheme } from "./theme";
import {
  extractDraftCodeBlocks,
  isOffsetInsideFence,
  type DraftCodeBlock,
  type ParsedAttachment,
} from "./threadUtils";
import { cycleTtsSpeed, stopTts, toggleTtsSkipCode, type MobileTtsState } from "./tts";
import {
  workflowDisplayName,
  type CommandInfo,
  type FileTreeEntry,
  type PairedHost,
  type PromptSnippet,
  type ProviderStatus,
  type SkillInfo,
  type WorkflowFileInfo,
} from "./types";
import { pressStyle, PulseDot, SheetModal } from "./ui";

export { extractDraftCodeBlocks, isOffsetInsideFence, type DraftCodeBlock };

export interface ThreadComposerHandle {
  setReply: (text: string) => void;
  setReplyAndFocus: (text: string, focusDelayMs?: number) => void;
  appendQuote: (quote: string) => void;
  focus: () => void;
}

export interface ThreadComposerProps {
  host: PairedHost;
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
  providers: ProviderStatus[];
  workflows: WorkflowFileInfo[];
  defaultProvider: string;
  selectedProvider: string;
  onChangeProvider: (id: string) => void;
  selectedModel: string;
  onChangeModel: (model: string) => void;
  selectedEffort: string;
  onChangeEffort: (effort: string) => void;
  selectedMode: "default" | "plan" | "auto" | "conductor";
  onChangeMode: (mode: "default" | "plan" | "auto" | "conductor") => void;
  loopMax: number;
  loopBusy: boolean;
  onSetLoopMax: (max: number) => void;
  onToggleVerifyLoop: () => void;
  savedSnippets: PromptSnippet[];
  tts: MobileTtsState;
  keyboardVisible: boolean;
  bottomInset: number;
  draftAppendText?: string;
  onConsumedDraftAppend?: () => void;
  onStartNewThread: (payload: {
    workspace: string;
    workflow?: string;
    prompt: string;
    provider: string;
    model?: string;
    effort?: string;
    useWorktree?: boolean;
    mode: "default" | "plan" | "auto" | "conductor";
    verifyLoopMax: number;
  }) => Promise<void>;
  onStartRace: (payload: {
    workspace: string;
    prompt: string;
    providers: string[];
    useWorktree: boolean;
    autoVerify: boolean;
    mode: "default" | "plan" | "auto" | "conductor";
  }) => Promise<void>;
  onStartSideChat?: () => void;
  onNewChat: () => void;
  onOpenOverview: () => void;
  onOpenSettings?: () => void;
  onOpenTool?: (tool: "files" | "diff" | "terminal" | "preview" | "lab" | "screen" | "devices") => void;
  onRunVerify: () => void;
  onOpenBoard: () => void;
  onOpenSettle: () => void;
  onOpenDelegate: () => void;
  onForkThread: () => void;
  onExportMarkdown: () => void;
  onOptimisticSteer?: (runId: string, prompt: string, provider: string) => string;
  onRollbackOptimisticSteer?: (runId: string, tempStepId: string) => void;
  onRefresh: () => void;
  onScrollToBottom: () => void;
  onSetActionErr: (msg: string) => void;
}

export const ThreadComposer = memo(
  forwardRef<ThreadComposerHandle, ThreadComposerProps>(function ThreadComposer(
    {
      host,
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
      providers,
      workflows,
      defaultProvider,
      selectedProvider,
      onChangeProvider,
      selectedModel,
      onChangeModel,
      selectedEffort,
      onChangeEffort,
      selectedMode,
      onChangeMode,
      loopMax,
      loopBusy,
      onSetLoopMax,
      onToggleVerifyLoop,
      savedSnippets,
      tts,
      keyboardVisible,
      bottomInset,
      draftAppendText,
      onConsumedDraftAppend,
      onStartNewThread,
      onStartRace,
      onStartSideChat,
      onNewChat,
      onOpenOverview,
      onOpenSettings,
      onOpenTool,
      onRunVerify,
      onOpenBoard,
      onOpenSettle,
      onOpenDelegate,
      onForkThread,
      onExportMarkdown,
      onOptimisticSteer,
      onRollbackOptimisticSteer,
      onRefresh,
      onScrollToBottom,
      onSetActionErr,
    },
    ref,
  ) {
    const { theme } = useTheme();
    const hasRun = Boolean(runId);

    // Composer-local state: keystrokes & cursor changes never re-render ThreadScreen!
    const [reply, setReply] = useState("");
    const [composerSelPos, setComposerSelPos] = useState(0);
    const [composerFocused, setComposerFocused] = useState(false);
    const [showCodePreview, setShowCodePreview] = useState(true);
    const [sending, setSending] = useState(false);
    const [stoppingRun, setStoppingRun] = useState(false);
    const [uploading, setUploading] = useState(false);
    const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
    const [recording, setRecording] = useState(false);
    const [recordingSec, setRecordingSec] = useState(0);
    const [transcribing, setTranscribing] = useState(false);
    const [attachments, setAttachments] = useState<ParsedAttachment[]>([]);
    const [useWorktree, setUseWorktree] = useState(false);
    const [followUpMode, setFollowUpMode] = useState<"queue" | "steer">("steer");
    const [selectedWorkflow, setSelectedWorkflow] = useState<string>("quick");
    const [raceMode, setRaceMode] = useState(false);
    const [raceProviders, setRaceProviders] = useState<string[]>([]);
    const [raceWorktree, setRaceWorktree] = useState(true);
    const [raceAutoVerify, setRaceAutoVerify] = useState(true);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [wsFilesCache, setWsFilesCache] = useState<FileTreeEntry[]>([]);
    const [wsSkillsCache, setWsSkillsCache] = useState<SkillInfo[]>([]);
    const [wsCommandsCache, setWsCommandsCache] = useState<CommandInfo[]>([]);
    const [queuedMsgsByRun, setQueuedMsgsByRun] = useState<Record<string, string[]>>({});
    const [suggestedPrompt, setSuggestedPrompt] = useState("");

    const composerInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
    const prevReplyRef = useRef("");
    const composerSelRef = useRef(0);
    const draftsByRunRef = useRef<Record<string, string>>({});
    const lastDraftKeyRef = useRef<string>("__blank__");
    const lastSuggestKeyRef = useRef("");
    const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const recordingRef = useRef(false);
    recordingRef.current = recording;
    const startingRecRef = useRef(false);
    const lastRecUriRef = useRef<string | null>(null);
    const handleToggleVoiceRef = useRef<() => Promise<void>>(async () => {});
    const queueDispatchInFlightRef = useRef(false);
    const queuePausedRunRef = useRef<string>("");
    const prevRunningRef = useRef(false);
    const prevRunIdRef = useRef("");
    const sendingGuardRef = useRef(false);

    const queuedMsgs = runId ? queuedMsgsByRun[runId] ?? [] : [];
    const setQueuedMsgs = useCallback(
      (updater: string[] | ((prev: string[]) => string[])) => {
        if (!runId) return;
        setQueuedMsgsByRun((prev) => {
          const cur = prev[runId] ?? [];
          const next = typeof updater === "function" ? updater(cur) : updater;
          if (next.length === 0) {
            if (!(runId in prev)) return prev;
            const copy = { ...prev };
            delete copy[runId];
            return copy;
          }
          return { ...prev, [runId]: next };
        });
      },
      [runId],
    );

    const updateReply = useCallback((next: string) => {
      prevReplyRef.current = next;
      composerSelRef.current = next.length;
      setComposerSelPos(next.length);
      setReply(next);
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
      const dir = runWorktreePath || runCwd || ".";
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
    }, [host, runCwd, runWorktreePath, draftWorkspace]);

    // Consume external draftAppendText (e.g. quoted from Files/Terminal/CodeLab)
    useEffect(() => {
      if (!draftAppendText) return;
      const prev = prevReplyRef.current;
      const next = prev.trim() ? `${prev.trimEnd()}\n\n${draftAppendText}` : draftAppendText;
      updateReply(next);
      onConsumedDraftAppend?.();
    }, [draftAppendText, onConsumedDraftAppend, updateReply]);

    // Preserve per-thread composer drafts across thread switches
    useEffect(() => {
      const key = runId || "__blank__";
      draftsByRunRef.current[key] = reply;
    }, [reply, runId]);

    useEffect(() => {
      const nextKey = runId || "__blank__";
      if (lastDraftKeyRef.current !== nextKey) {
        lastDraftKeyRef.current = nextKey;
        const restored = draftsByRunRef.current[nextKey] ?? "";
        prevReplyRef.current = restored;
        composerSelRef.current = restored.length;
        setComposerSelPos(restored.length);
        setReply(restored);
      }
      setFollowUpMode("steer");
    }, [runId]);

    // Predictive next-prompt suggestion when idle after a completed turn
    useEffect(() => {
      if (!runId || !hasSteps) {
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

    // Stop active voice recording automatically when app enters background
    useEffect(() => {
      const sub = AppState.addEventListener("change", (nextState) => {
        if (nextState === "background" && recordingRef.current) {
          if (recTimerRef.current) {
            clearInterval(recTimerRef.current);
            recTimerRef.current = null;
          }
          recordingRef.current = false;
          setRecording(false);
          setRecordingSec(0);
          void audioRecorder
            .stop()
            .catch(() => {})
            .finally(() => {
              const uri = audioRecorder.uri || lastRecUriRef.current;
              lastRecUriRef.current = null;
              if (uri) {
                try {
                  new File(uri).delete();
                } catch {}
              }
            });
          void setAudioModeAsync({
            allowsRecording: false,
            playsInSilentMode: true,
          }).catch(() => {});
        }
      });
      return () => sub.remove();
    }, [audioRecorder]);

    // Stop active voice recording, delete temp file & clear timers on unmount so microphone/storage aren't leaked
    useEffect(() => {
      return () => {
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
        if (recordingRef.current) {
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
    }, [audioRecorder]);

    const toggleRaceProvider = (id: string) => {
      setRaceProviders((prev) => {
        if (prev.includes(id)) return prev.filter((x) => x !== id);
        if (prev.length >= 3) return [...prev.slice(1), id];
        return [...prev, id];
      });
    };

    const dispatchSteer = useCallback(
      async (full: string): Promise<boolean> => {
        if (!runId) return false;
        setSending(true);
        onSetActionErr("");
        const tempId = onOptimisticSteer
          ? onOptimisticSteer(runId, full, selectedProvider || defaultProvider)
          : "";
        onScrollToBottom();
        try {
          await duetApi.steerRun(host, runId, {
            note: full,
            provider: selectedProvider || undefined,
            model: selectedModel.trim() || undefined,
            effort: selectedEffort || undefined,
            mode: selectedMode,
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
        host,
        selectedProvider,
        defaultProvider,
        selectedModel,
        selectedEffort,
        selectedMode,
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
      void dispatchSteer(nextMsg)
        .then((ok) => {
          if (ok) {
            setQueuedMsgs((prev) => (prev[0] === nextMsg ? prev.slice(1) : prev));
          } else {
            // Pause auto-retry for this run so a failed queued message stays intact without looping
            queuePausedRunRef.current = runId;
          }
        })
        .finally(() => {
          queueDispatchInFlightRef.current = false;
        });
    }, [isBusy, queuedMsgs, sending, runId, setQueuedMsgs, dispatchSteer]);

    // Built-in slash command execution
    const tryExecuteSlashCommand = useCallback(
      async (raw: string): Promise<boolean> => {
        const trimmed = raw.trim();
        if (!trimmed.startsWith("/")) return false;
        const parts = trimmed.split(/\s+/);
        const cmd = parts[0].toLowerCase();
        const arg = trimmed.slice(cmd.length).trim();

        if (cmd === "/clear") {
          updateReply("");
          return true;
        }
        if (cmd === "/new") {
          onNewChat();
          return true;
        }
        if (cmd === "/overview") {
          onOpenOverview();
          return true;
        }
        if (cmd === "/settings") {
          onOpenSettings?.();
          return true;
        }
        if (cmd === "/files") {
          onOpenTool?.("files");
          return true;
        }
        if (cmd === "/diff" || cmd === "/pr") {
          onOpenTool?.("diff");
          return true;
        }
        if (cmd === "/terminal" || cmd === "/term") {
          onOpenTool?.("terminal");
          return true;
        }
        if (cmd === "/preview") {
          onOpenTool?.("preview");
          return true;
        }
        if (cmd === "/lab") {
          onOpenTool?.("lab");
          return true;
        }
        if (cmd === "/devices") {
          onOpenTool?.("devices");
          return true;
        }
        if (cmd === "/screen") {
          onOpenTool?.("screen");
          return true;
        }
        if (cmd === "/verify") {
          onRunVerify();
          return true;
        }
        if (cmd === "/board" || cmd === "/memory") {
          onOpenBoard();
          return true;
        }
        if (cmd === "/settle" && runId) {
          onOpenSettle();
          return true;
        }
        if (cmd === "/compact" && runId) {
          void duetApi
            .compactRun(host, runId, arg)
            .then(() => onRefresh())
            .catch((e) => onSetActionErr(e instanceof Error ? e.message : "Compact failed"));
          return true;
        }
        if (cmd === "/fork" && runId) {
          onForkThread();
          return true;
        }
        if (cmd === "/export" && runId) {
          onExportMarkdown();
          return true;
        }
        if ((cmd === "/side" || cmd === "/branch") && runId && onStartSideChat) {
          onStartSideChat();
          return true;
        }
        if ((cmd === "/delegate" || cmd === "/subagent") && runId) {
          onOpenDelegate();
          return true;
        }
        if (cmd === "/loop" && runId) {
          const n = Number(parts[1] || "3");
          const maxIters = Number.isFinite(n) && n >= 0 ? Math.min(10, Math.round(n)) : 3;
          const loopCmd = parts.slice(2).join(" ");
          onSetLoopMax(maxIters);
          void duetApi
            .setRunLoop(host, runId, maxIters, loopCmd)
            .then(() => onRefresh())
            .catch((e) => onSetActionErr(e instanceof Error ? e.message : "Loop update failed"));
          return true;
        }
        if (
          !runId &&
          [
            "/settle",
            "/compact",
            "/fork",
            "/export",
            "/side",
            "/branch",
            "/delegate",
            "/subagent",
            "/loop",
          ].includes(cmd)
        ) {
          onSetActionErr(`${cmd} requires an active thread — send a message first.`);
          return true;
        }
        return false;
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
        const builtins = [
          {
            key: "cmd:settle",
            label: "/settle",
            desc: "Settle thread with optional commit & cleanup",
            kind: "cmd" as const,
            insert: "/settle",
          },
          {
            key: "cmd:verify",
            label: "/verify",
            desc: "Run project verification check",
            kind: "cmd" as const,
            insert: "/verify",
          },
          {
            key: "cmd:loop",
            label: "/loop 3",
            desc: "Arm verify-until-green loop",
            kind: "cmd" as const,
            insert: "/loop 3",
          },
          {
            key: "cmd:compact",
            label: "/compact",
            desc: "Compact conversation context",
            kind: "cmd" as const,
            insert: "/compact ",
          },
          {
            key: "cmd:fork",
            label: "/fork",
            desc: "Fork thread into a new branch",
            kind: "cmd" as const,
            insert: "/fork",
          },
          {
            key: "cmd:export",
            label: "/export",
            desc: "Export Markdown transcript",
            kind: "cmd" as const,
            insert: "/export",
          },
          {
            key: "cmd:side",
            label: "/side",
            desc: "Open exploratory side chat",
            kind: "cmd" as const,
            insert: "/side",
          },
          {
            key: "cmd:delegate",
            label: "/delegate",
            desc: "Spawn subagent worker",
            kind: "cmd" as const,
            insert: "/delegate",
          },
          {
            key: "cmd:board",
            label: "/board",
            desc: "Open shared blackboard & memory",
            kind: "cmd" as const,
            insert: "/board",
          },
          {
            key: "cmd:files",
            label: "/files",
            desc: "Open Files explorer & editor",
            kind: "cmd" as const,
            insert: "/files",
          },
          {
            key: "cmd:diff",
            label: "/diff",
            desc: "Open Git / jj / PRs / Radar",
            kind: "cmd" as const,
            insert: "/diff",
          },
          {
            key: "cmd:terminal",
            label: "/terminal",
            desc: "Open live PTY terminal",
            kind: "cmd" as const,
            insert: "/terminal",
          },
          {
            key: "cmd:preview",
            label: "/preview",
            desc: "Open Live Dev Preview browser",
            kind: "cmd" as const,
            insert: "/preview",
          },
          {
            key: "cmd:lab",
            label: "/lab",
            desc: "Open Polyglot Code Lab",
            kind: "cmd" as const,
            insert: "/lab",
          },
          {
            key: "cmd:devices",
            label: "/devices",
            desc: "Open Android Device Hub",
            kind: "cmd" as const,
            insert: "/devices",
          },
          {
            key: "cmd:overview",
            label: "/overview",
            desc: "Zoom out to Workspace Overview",
            kind: "cmd" as const,
            insert: "/overview",
          },
          {
            key: "cmd:settings",
            label: "/settings",
            desc: "Open Settings & Controls",
            kind: "cmd" as const,
            insert: "/settings",
          },
        ];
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
        return [...builtins, ...skillItems, ...cmdItems, ...snipItems]
          .filter(
            (item) =>
              !q || item.label.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q),
          )
          .slice(0, 8);
      }

      const atM = /(?:^|\s)@([^\s@]*)$/.exec(before);
      if (atM) {
        const q = atM[1].toLowerCase();
        const dynamic = [
          {
            key: "at:diff",
            label: "@diff",
            desc: "Include current Git working diff",
            kind: "mention" as const,
            insert: "@diff ",
          },
          {
            key: "at:terminal",
            label: "@terminal",
            desc: "Include recent live terminal output",
            kind: "mention" as const,
            insert: "@terminal ",
          },
          {
            key: "at:pr",
            label: "@pr",
            desc: "Include open PR summary",
            kind: "mention" as const,
            insert: "@pr ",
          },
        ];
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
          ...dynamic.filter((d) => !q || d.label.toLowerCase().includes(q)),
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
          updateReply("");
          void tryExecuteSlashCommand(item.insert);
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
      if ((!text && draftAttachments.length === 0) || sending || sendingGuardRef.current) return;

      if (draftAttachments.length === 0 && text.startsWith("/")) {
        const handled = await tryExecuteSlashCommand(text);
        if (handled) {
          updateReply("");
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
      setAttachments([]);

      const restoreDraftIfEmpty = () => {
        if (!prevReplyRef.current) {
          updateReply(rawDraft);
        }
        if (draftAttachments.length > 0) {
          setAttachments((cur) => (cur.length === 0 ? draftAttachments : cur));
        }
      };

      try {
        // Resolve dynamic @diff / @terminal / @pr context mentions before sending
        let resolvedText = text;
        const ctxDir = runWorktreePath || runCwd || ".";
        if (/(?:^|\s)@diff\b/.test(resolvedText)) {
          try {
            const ov = await duetApi.gitOverview(host, ctxDir);
            if (ov.diff) {
              resolvedText += `\n\n<git_diff branch="${ov.branch}">\n${ov.diff.slice(0, 6000)}\n</git_diff>`;
            }
          } catch {}
        }
        if (/(?:^|\s)@terminal\b/.test(resolvedText)) {
          try {
            const tail = await duetApi.terminalTail(host, { dir: ctxDir });
            if (tail.output) {
              resolvedText += `\n\n<terminal_tail>\n${tail.output.slice(-4000)}\n</terminal_tail>`;
            }
          } catch {}
        }
        if (/(?:^|\s)@pr\b/.test(resolvedText)) {
          try {
            const prRes = await duetApi.prsList(host, ctxDir);
            const prs = Array.isArray(prRes?.prs) ? prRes.prs.slice(0, 8) : [];
            if (prs.length > 0) {
              const lines = prs.map(
                (p) => `#${p.number} [${p.state}] ${p.title} (${p.head_ref || p.branch || ""})`,
              );
              resolvedText += `\n\n<open_prs>\n${lines.join("\n")}\n</open_prs>`;
            }
          } catch {}
        }

        const attLines = draftAttachments
          .map((a) =>
            a.path
              ? `[Attached image "${a.name}" saved at: ${a.path}]`
              : `[Attached image: ${a.name}](${a.url})`,
          )
          .join("\n");
        const full = attLines ? `${attLines}\n\n${resolvedText}`.trim() : resolvedText;

        if (!hasRun) {
          setSending(true);
          onSetActionErr("");
          try {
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
          setQueuedMsgs((prev) => [...prev, full]);
          return;
        }
        const ok = await dispatchSteer(full);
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
        try {
          await duetApi.cancelRun(host, runId);
        } catch {}
        const ok = await dispatchSteer(msg);
        if (ok) {
          setQueuedMsgs((prev) => prev.filter((_, i) => i !== idx));
        }
      } finally {
        queueDispatchInFlightRef.current = false;
      }
    };

    const uploadPickedImage = async (source: "library" | "camera") => {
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
        const picked =
          source === "camera"
            ? await ImagePicker.launchCameraAsync({
                mediaTypes: ["images"],
                base64: true,
                quality: 0.72,
                exif: false,
              })
            : await ImagePicker.launchImageLibraryAsync({
                mediaTypes: ["images"],
                base64: true,
                quality: 0.72,
                exif: false,
              });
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
        setAttachments((prev) => [
          ...prev,
          { name: uploaded.name || fname, url: uploaded.url, path: uploaded.path || undefined },
        ]);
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

    const handleToggleVoice = async () => {
      if (startingRecRef.current) return;
      startingRecRef.current = true;
      onSetActionErr("");
      try {
        if (recordingRef.current) {
          if (recTimerRef.current) {
            clearInterval(recTimerRef.current);
            recTimerRef.current = null;
          }
          setTranscribing(true);
          let recordedUri: string | null = null;
          try {
            const MAX_VOICE_BYTES = 12 * 1024 * 1024;
            await audioRecorder.stop();
            recordedUri = audioRecorder.uri || lastRecUriRef.current;
            if (!recordedUri) return;
            const recFile = new File(recordedUri);
            if (typeof recFile.size === "number" && recFile.size > MAX_VOICE_BYTES) {
              onSetActionErr("Voice recording exceeds 12 MB limit.");
              return;
            }
            const b64 = await recFile.base64();
            if (Math.floor(b64.length * 0.75) > MAX_VOICE_BYTES) {
              onSetActionErr("Voice recording exceeds 12 MB limit.");
              return;
            }
            const res = await duetApi.transcribeVoice(host, "audio/m4a", b64);
            if (res.ok && res.text.trim()) {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              setReply((prev) => {
                const next = prev ? `${prev} ${res.text.trim()}` : res.text.trim();
                prevReplyRef.current = next;
                composerSelRef.current = next.length;
                setComposerSelPos(next.length);
                return next;
              });
            } else if (!res.ok) {
              onSetActionErr(res.error || "Voice transcription failed");
            }
          } catch (err) {
            onSetActionErr(err instanceof Error ? err.message : "Voice transcription failed");
          } finally {
            const uriToDelete = recordedUri || audioRecorder.uri || lastRecUriRef.current;
            lastRecUriRef.current = null;
            if (uriToDelete) {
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
          await setAudioModeAsync({
            allowsRecording: true,
            playsInSilentMode: true,
          });
          await audioRecorder.prepareToRecordAsync();
          audioRecorder.record();
          lastRecUriRef.current = audioRecorder.uri ?? null;
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          setRecording(true);
          setRecordingSec(0);
          if (recTimerRef.current) {
            clearInterval(recTimerRef.current);
            recTimerRef.current = null;
          }
          const MAX_VOICE_SEC = 180;
          recTimerRef.current = setInterval(() => {
            setRecordingSec((s) => {
              const next = s + 1;
              if (next >= MAX_VOICE_SEC && recordingRef.current) {
                void handleToggleVoiceRef.current();
              }
              return next;
            });
          }, 1000);
        } catch (err) {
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
                🔊 Reading {Math.min(tts.chunkIndex + 1, Math.max(1, tts.chunkCount))}/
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
                <Text style={{ fontSize: 11, fontWeight: "700", color: "#fff" }}>Stop</Text>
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
                  ✨ {suggestedPrompt}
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
                  key={`qm-${idx}`}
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
                    {qm}
                  </Text>
                  <Pressable hitSlop={8} onPress={() => void sendQueuedNow(idx)}>
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}>
                      Interrupt &amp; Send
                    </Text>
                  </Pressable>
                  <Pressable
                    hitSlop={8}
                    onPress={() => setQueuedMsgs((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Text style={{ fontSize: 13, color: theme.textMuted, paddingHorizontal: 4 }}>
                      ×
                    </Text>
                  </Pressable>
                </View>
              ))}
            </View>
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

          {recording ? (
            <View
              style={[styles.voiceBar, { borderColor: theme.err, backgroundColor: theme.errBg }]}
            >
              <PulseDot color={theme.err} size={10} active />
              <Text style={[styles.voiceTxt, { color: theme.text }]}>
                Listening… {recordingSec}s
              </Text>
              <Pressable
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
              {draftCodeBlocks.length > 0 && (
                <View
                  style={[
                    styles.composerCodeEmbed,
                    { borderColor: theme.border, backgroundColor: theme.bgCode },
                  ]}
                  onTouchStart={() => lockHorizontalSwipe(true)}
                  onTouchEnd={() => lockHorizontalSwipe(false)}
                  onTouchCancel={() => lockHorizontalSwipe(false)}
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
                            onScrollBeginDrag={() => lockHorizontalSwipe(true)}
                            onScrollEndDrag={() => lockHorizontalSwipe(false)}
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
                style={[styles.input, { color: theme.text }]}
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
                  showsHorizontalScrollIndicator={false}
                  style={{ flex: 1 }}
                  contentContainerStyle={styles.composerLeft}
                  onTouchStart={() => lockHorizontalSwipe(true)}
                  onTouchEnd={() => lockHorizontalSwipe(false)}
                  onTouchCancel={() => lockHorizontalSwipe(false)}
                  onScrollBeginDrag={() => lockHorizontalSwipe(true)}
                  onScrollEndDrag={() => lockHorizontalSwipe(false)}
                >
                  {activeLineCanIndent && (
                    <>
                      <Pressable
                        style={[
                          styles.toolBtn,
                          {
                            borderColor: theme.borderStrong,
                            backgroundColor: theme.bgElevated,
                          },
                        ]}
                        onPress={() => indentReplyListLine(-1)}
                        hitSlop={4}
                      >
                        <Text style={[styles.toolTxt, { color: theme.accent }]}>⇤</Text>
                      </Pressable>
                      <Pressable
                        style={[
                          styles.toolBtn,
                          {
                            borderColor: theme.borderStrong,
                            backgroundColor: theme.bgElevated,
                          },
                        ]}
                        onPress={() => indentReplyListLine(1)}
                        hitSlop={4}
                      >
                        <Text style={[styles.toolTxt, { color: theme.accent }]}>⇥</Text>
                      </Pressable>
                    </>
                  )}
                  <Pressable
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
                    hitSlop={4}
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
                    style={[styles.toolBtn, { borderColor: theme.border }]}
                    onPress={() => void handleAttachPhoto()}
                    disabled={uploading}
                  >
                    <Text style={[styles.toolTxt, { color: theme.textSoft }]}>
                      {uploading ? "…" : "+"}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.toolBtn, { borderColor: theme.border }]}
                    onPress={() => void handleToggleVoice()}
                    disabled={transcribing}
                  >
                    <Text style={[styles.toolTxt, { color: theme.textSoft }]}>
                      {transcribing ? "…" : "Mic"}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.provChip,
                      { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setPickerOpen(true);
                    }}
                  >
                    <Text style={[styles.provTxt, { color: theme.text }]}>
                      {!hasRun && raceMode
                        ? `Race (${Math.max(2, raceProviders.length)})`
                        : !hasRun && selectedWorkflow !== "quick"
                          ? selectedWorkflow
                          : `${selectedModel.trim() || selectedProvider || defaultProvider || "model"}${
                              selectedEffort ? ` · ${selectedEffort}` : ""
                            }${!hasRun && useWorktree && draftWorkspace !== "home" ? " · wt" : ""}${
                              !hasRun && selectedMode === "conductor" ? " · conductor" : ""
                            }`}{" "}
                      ▾
                    </Text>
                  </Pressable>
                  {isBusy && hasRun && (
                    <Pressable
                      style={[
                        styles.provChip,
                        {
                          borderColor: followUpMode === "steer" ? theme.warn : theme.border,
                          backgroundColor:
                            followUpMode === "steer" ? theme.warnBg : "transparent",
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setFollowUpMode((m) => (m === "queue" ? "steer" : "queue"));
                      }}
                    >
                      <Text
                        style={[
                          styles.provTxt,
                          { color: followUpMode === "steer" ? theme.warn : theme.textMuted },
                        ]}
                      >
                        {followUpMode === "steer" ? "⚡ Steer" : "⏳ Queue"}
                      </Text>
                    </Pressable>
                  )}
                  <Pressable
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
                  {keyboardVisible && (
                    <Pressable
                      accessibilityLabel="Hide keyboard"
                      style={({ pressed }) => [
                        styles.kbDismissBtn,
                        { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                        pressStyle(pressed, 0.9),
                      ]}
                      hitSlop={6}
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
                      style={({ pressed }) => [
                        styles.composerStopBtn,
                        {
                          borderColor: theme.err,
                          backgroundColor: theme.errBg,
                          opacity: stoppingRun ? 0.5 : 1,
                        },
                        pressStyle(pressed, 0.93),
                      ]}
                      disabled={stoppingRun}
                      hitSlop={6}
                      onPress={() => {
                        if (stoppingRun || !runId) return;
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
                    style={({ pressed }) => [
                      styles.sendBtn,
                      {
                        backgroundColor: theme.accent,
                        opacity: (reply.trim() || attachments.length > 0) && !sending ? 1 : 0.32,
                      },
                      pressStyle(pressed, 0.9),
                    ]}
                    disabled={(!reply.trim() && attachments.length === 0) || sending}
                    onPress={() => void sendReply()}
                  >
                    <Text style={[styles.sendTxt, { color: theme.accentText }]}>
                      {sending ? "…" : isBusy ? "+" : "↑"}
                    </Text>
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
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                  WORKFLOW / RACE ARENA
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  <Pressable
                    style={[
                      styles.blankWsChip,
                      {
                        borderColor:
                          !raceMode && selectedWorkflow === "quick" ? theme.accent : theme.border,
                      },
                      !raceMode &&
                        selectedWorkflow === "quick" && { backgroundColor: theme.accentBg },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setRaceMode(false);
                      setSelectedWorkflow("quick");
                    }}
                  >
                    <Text
                      style={[
                        styles.blankWsTxt,
                        {
                          color:
                            !raceMode && selectedWorkflow === "quick"
                              ? theme.accent
                              : theme.textMuted,
                        },
                      ]}
                    >
                      Quick Chat
                    </Text>
                  </Pressable>
                  {workflows
                    .filter((w) => workflowDisplayName(w) !== "quick")
                    .map((wf) => {
                      const wfName = workflowDisplayName(wf);
                      const active = !raceMode && selectedWorkflow === wfName;
                      return (
                        <Pressable
                          key={wfName}
                          style={[
                            styles.blankWsChip,
                            { borderColor: active ? theme.accent : theme.border },
                            active && { backgroundColor: theme.accentBg },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setRaceMode(false);
                            setSelectedWorkflow(wfName);
                          }}
                        >
                          <Text
                            style={[
                              styles.blankWsTxt,
                              { color: active ? theme.accent : theme.text },
                            ]}
                          >
                            {wfName}
                          </Text>
                        </Pressable>
                      );
                    })}
                  {providers.filter((p) => p.available).length >= 2 && (
                    <Pressable
                      style={[
                        styles.blankWsChip,
                        { borderColor: raceMode ? theme.accent : theme.border },
                        raceMode && { backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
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
                    >
                      <Text
                        style={[styles.blankWsTxt, { color: raceMode ? theme.accent : theme.text }]}
                      >
                        Race Arena
                      </Text>
                    </Pressable>
                  )}
                </View>
              </>
            )}

            <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
              {!hasRun && raceMode ? `RACE CONTENDERS (${raceProviders.length}/3)` : "PROVIDER"}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {providers
                .filter((p) => p.available)
                .map((p) => {
                  const active =
                    !hasRun && raceMode
                      ? raceProviders.includes(p.id)
                      : (selectedProvider || defaultProvider) === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      style={[
                        styles.blankWsChip,
                        { borderColor: active ? theme.accent : theme.border },
                        active && { backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        if (!hasRun && raceMode) toggleRaceProvider(p.id);
                        else onChangeProvider(p.id);
                      }}
                    >
                      <Text
                        style={[styles.blankWsTxt, { color: active ? theme.accent : theme.text }]}
                      >
                        {p.label || p.id}
                      </Text>
                    </Pressable>
                  );
                })}
            </View>

            {!hasRun && raceMode && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {draftWorkspace !== "home" && (
                  <Pressable
                    style={[
                      styles.blankWsChip,
                      { borderColor: raceWorktree ? theme.accent : theme.border },
                      raceWorktree && { backgroundColor: theme.accentBg },
                    ]}
                    onPress={() => setRaceWorktree((v) => !v)}
                  >
                    <Text
                      style={[
                        styles.blankWsTxt,
                        { color: raceWorktree ? theme.accent : theme.textMuted },
                      ]}
                    >
                      Isolated worktrees
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  style={[
                    styles.blankWsChip,
                    { borderColor: raceAutoVerify ? theme.accent : theme.border },
                    raceAutoVerify && { backgroundColor: theme.accentBg },
                  ]}
                  onPress={() => setRaceAutoVerify((v) => !v)}
                >
                  <Text
                    style={[
                      styles.blankWsTxt,
                      { color: raceAutoVerify ? theme.accent : theme.textMuted },
                    ]}
                  >
                    ↻ Auto-verify
                  </Text>
                </Pressable>
              </View>
            )}

            {!(!hasRun && raceMode) && (
              <>
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                  MODEL OVERRIDE (OPTIONAL)
                </Text>
                <TextInput
                  style={{
                    backgroundColor: theme.bgInput,
                    borderWidth: 1,
                    borderColor: theme.borderStrong,
                    borderRadius: 9,
                    paddingHorizontal: 11,
                    paddingVertical: 8,
                    color: theme.text,
                    fontFamily: MONO_FONT,
                    fontSize: 12.5,
                  }}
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

                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
                  REASONING EFFORT
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {["", "low", "medium", "high", "max"].map((ef) => {
                    const active = selectedEffort === ef;
                    return (
                      <Pressable
                        key={ef || "default"}
                        style={[
                          styles.blankWsChip,
                          { borderColor: active ? theme.accent : theme.border },
                          active && { backgroundColor: theme.accentBg },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onChangeEffort(ef);
                        }}
                      >
                        <Text
                          style={[
                            styles.blankWsTxt,
                            { color: active ? theme.accent : theme.textMuted },
                          ]}
                        >
                          {ef || "default"}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {!hasRun && draftWorkspace !== "home" && (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingVertical: 4,
                    }}
                  >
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

            <Text style={{ fontSize: 11, fontWeight: "700", color: theme.textMuted }}>
              INTERACTION MODE
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {(["conductor", "default", "plan", "auto"] as const).map((m) => {
                const active = selectedMode === m;
                return (
                  <Pressable
                    key={m}
                    style={[
                      styles.blankWsChip,
                      { borderColor: active ? theme.accent : theme.border },
                      active && { backgroundColor: theme.accentBg },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onChangeMode(m);
                    }}
                  >
                    <Text
                      style={[
                        styles.blankWsTxt,
                        { color: active ? theme.accent : theme.textMuted },
                      ]}
                    >
                      {m === "conductor" ? "Conductor" : m}
                    </Text>
                  </Pressable>
                );
              })}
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
  composerBox: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    gap: 6,
  },
  input: {
    fontSize: 14.5,
    lineHeight: 20,
    maxHeight: 110,
    paddingVertical: 2,
  },
  composerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  composerLeft: { flexDirection: "row", alignItems: "center", gap: 6 },
  composerRight: { flexDirection: "row", alignItems: "center", gap: 6, marginLeft: 6 },
  composerStopBtn: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  composerStopTxt: { fontSize: 11.5, fontWeight: "700" },
  toolBtn: {
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  toolTxt: { fontSize: 12, fontWeight: "500" },
  provChip: {
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  provTxt: { fontSize: 11.5, fontFamily: MONO_FONT },
  sendBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  kbDismissBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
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
  voiceDoneBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  voiceDoneTxt: { fontSize: 12, fontWeight: "600" },
  promptTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  blankWsChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  blankWsTxt: { fontSize: 12, fontWeight: "600" },
  approveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  approveTxt: { color: "#052e16", fontSize: 12.5, fontWeight: "700" },
  composerCodeEmbed: {
    borderRadius: 9,
    borderWidth: 1,
    overflow: "hidden",
    marginBottom: 4,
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
