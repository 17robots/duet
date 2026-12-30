import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  duetApi,
  type AuthImageSource,
} from "./api";
import { HighlightedCodeLines, renderInlineNodes, type MarkdownTableData } from "./MarkdownView";
import {
  MobileHtmlFullscreenModal,
  type MobileHtmlFullscreenPayload,
} from "./MobileHtmlRenderCard";
import { useMobileActions, useThreadActions } from "./MobileContexts";
import { isRunSettled } from "./runFilters";
import { isShellLang } from "./syntaxHighlight";
import { computeTableColumnWidths, formatTableAsCsv, formatTableAsMarkdown } from "./tableUtils";
import { MONO_FONT, useTheme } from "./theme";
import type { TurnActionTarget } from "./ThreadTurnList";
import type { RunRecord } from "./types";
import { animateLayoutEase, ChipPill, deferModal, pressStyle, SectionLabel, SheetActionRow, SheetModal } from "./ui";
import { ZoomableImage } from "./ZoomableImage";

const SNOOZE_CHIPS = [
  { lbl: "30m", mins: 30 },
  { lbl: "2h", mins: 120 },
] as const;

export interface ThreadOverflowSheetsHandle {
  openHtmlPreview: (titleOrPayload: string | MobileHtmlFullscreenPayload, rawUrl?: string) => void;
  openLightbox: (source: AuthImageSource, name: string) => void;
  openCodeViewer: (lang: string, code: string) => void;
  openTableViewer: (table: MarkdownTableData) => void;
  openTurnActions: (target: TurnActionTarget) => void;
}

export interface ThreadOverflowSheetsProps {
  run: RunRecord | null;
  title: string;
  stepCount: number;
  menuOpen: boolean;
  workspaces: string[];
  isUnread: boolean;
  ttsSupported?: boolean;
  onCopyTurn?: (key: string, text: string) => void;
  onSpeakTurn?: (stepId: string, text: string) => void;
  onToggleBookmark?: (stepId: string) => void;
  onQuoteAssistant?: (text: string) => void;
  onEditBranch?: (target: TurnActionTarget) => void;
  onSaveSnippet?: (userText: string) => void;
  onBranchSideFromTurn?: (turnOutput: string) => void;
  onRunCommand?: (cmd: string) => void;
  onOpenFile?: (path: string, line?: number) => void;
  onOpenThread?: (runId: string) => void;
}

export const ThreadOverflowSheets = memo(
  forwardRef<ThreadOverflowSheetsHandle, ThreadOverflowSheetsProps>(function ThreadOverflowSheets(
    {
      run,
      title,
      stepCount,
      menuOpen,
      workspaces,
      isUnread,
      ttsSupported = false,
      onCopyTurn,
      onSpeakTurn,
      onToggleBookmark,
      onQuoteAssistant,
      onEditBranch,
      onSaveSnippet,
      onBranchSideFromTurn,
      onRunCommand,
      onOpenFile,
      onOpenThread,
    },
    ref,
  ) {
    const { theme, readingScale } = useTheme();
    const insets = useSafeAreaInsets();
    const { width: winWidth, height: winHeight } = useWindowDimensions();
    const {
      host,
      startSideChat,
      moveRunToWorkspace,
      regenerateTitle,
      toggleUnread,
      snoozeRun,
      wakeRun,
      openGuestShare,
      vaultArchiveRun,
      refreshThread,
      startBlankChat,
    } = useMobileActions();
    const {
      closeMenu,
      syncRun,
      openSnoozeModal,
      togglePin,
      openRenameModal,
      openFind,
      openOutlineModal,
      openDelegateModal,
      openBoardModal,
      openContextModal,
      runVerify,
      forkThread,
      exportMarkdown,
      openHandoffModal,
      openSettleModal,
      deleteRun,
      setActionErr,
    } = useThreadActions();

    const [moveWsExpanded, setMoveWsExpanded] = useState(false);
    const [moreExpanded, setMoreExpanded] = useState(false);
    const [menuBusy, setMenuBusy] = useState(false);
    const [lightbox, setLightbox] = useState<{ source: AuthImageSource; name: string } | null>(null);
    const lightboxOpenRef = useRef(false);
    lightboxOpenRef.current = Boolean(lightbox);
    const [lightboxScale, setLightboxScale] = useState(1);
    const [codeViewer, setCodeViewer] = useState<{
      lang: string;
      code: string;
      wrapped: boolean;
      lineNums: boolean;
      copied: boolean;
    } | null>(null);
    const [tableViewer, setTableViewer] = useState<{
      table: MarkdownTableData;
      compact: boolean;
      copiedMode: "" | "md" | "csv";
    } | null>(null);
    const [turnActionsTarget, setTurnActionsTarget] = useState<TurnActionTarget | null>(null);
    const [selectTextModal, setSelectTextModal] = useState<{ title: string; text: string } | null>(null);
    const [htmlModalPayload, setHtmlModalPayload] = useState<MobileHtmlFullscreenPayload | null>(null);

    const closeLightbox = useCallback(() => {
      lightboxOpenRef.current = false;
      setLightbox(null);
    }, []);

    const closeHtmlPreview = useCallback(() => {
      setHtmlModalPayload(null);
    }, []);

    const openHtmlPreview = useCallback(
      (titleOrPayload: string | MobileHtmlFullscreenPayload, rawUrl?: string) => {
        if (typeof titleOrPayload === "string") {
          setHtmlModalPayload({
            title: titleOrPayload || "Interactive HTML",
            url: rawUrl || "",
          });
        } else {
          setHtmlModalPayload(titleOrPayload);
        }
      },
      [],
    );

    useImperativeHandle(
      ref,
      () => ({
        openHtmlPreview: (titleOrPayload: string | MobileHtmlFullscreenPayload, rawUrl?: string) => {
          openHtmlPreview(titleOrPayload, rawUrl);
        },
        openLightbox: (source: AuthImageSource, name: string) => {
          if (lightboxOpenRef.current) return;
          lightboxOpenRef.current = true;
          setLightboxScale(1);
          setLightbox({ source, name });
        },
        openCodeViewer: (lang: string, code: string) => {
          setCodeViewer({
            lang: lang || "code",
            code,
            wrapped: false,
            lineNums: true,
            copied: false,
          });
        },
        openTableViewer: (table: MarkdownTableData) => {
          setTableViewer({
            table,
            compact: false,
            copiedMode: "",
          });
        },
        openTurnActions: (target: TurnActionTarget) => {
          setTurnActionsTarget(target);
        },
      }),
      [openHtmlPreview],
    );

    const handleCloseMenu = useCallback(() => {
      closeMenu();
      setMoveWsExpanded(false);
      setMoreExpanded(false);
    }, [closeMenu]);

    const runAction = (fn: () => void, deferred = false) => {
      handleCloseMenu();
      if (deferred) deferModal(fn);
      else fn();
    };

    const runTurnAction = (fn: () => void, deferred = false) => {
      setTurnActionsTarget(null);
      if (deferred) deferModal(fn);
      else fn();
    };

    const snoozedActive = Boolean(run?.snoozed_until && run.snoozed_until > Date.now());
    const settled = run ? isRunSettled(run) : false;

    return (
      <>
        {/* Fullscreen Interactive HTML Viewer (Live WebView + Zoom/Fit + Source + PNG Snapshot + Inline Lightbox) */}
        <MobileHtmlFullscreenModal
          payload={htmlModalPayload}
          host={host}
          onClose={closeHtmlPreview}
        />

        {/* Fullscreen Syntax-Highlighted Code Viewer Modal */}
        <Modal
          visible={Boolean(codeViewer)}
          transparent
          animationType="slide"
          onRequestClose={() => setCodeViewer(null)}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: theme.bgCode,
              paddingTop: Math.max(12, insets.top + 8),
              paddingBottom: Math.max(8, insets.bottom),
            }}
          >
            <View style={[styles.htmlHead, { borderBottomColor: theme.border }]}>
              <Text
                style={{
                  flex: 1,
                  fontFamily: MONO_FONT,
                  fontSize: 13,
                  fontWeight: "700",
                  color: theme.text,
                  textTransform: "uppercase",
                }}
                numberOfLines={1}
              >
                {codeViewer?.lang || "code"} ·{" "}
                {codeViewer ? `${codeViewer.code.split("\n").length}L` : ""}
              </Text>
              {codeViewer && onRunCommand && isShellLang(codeViewer.lang) && (
                <Pressable
                  style={[styles.retryBtn, { borderColor: theme.ok, backgroundColor: theme.okBg }]}
                  onPress={() => {
                    const cmd = codeViewer.code.trim();
                    setCodeViewer(null);
                    if (cmd) deferModal(() => onRunCommand(cmd));
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "700", color: theme.ok }}>▶ Run</Text>
                </Pressable>
              )}
              <Pressable
                style={[styles.retryBtn, { borderColor: codeViewer?.lineNums ? theme.accent : theme.border }]}
                onPress={() =>
                  setCodeViewer((cur) => (cur ? { ...cur, lineNums: !cur.lineNums } : null))
                }
              >
                <Text style={{ fontSize: 12, color: codeViewer?.lineNums ? theme.accent : theme.textSoft }}>
                  #
                </Text>
              </Pressable>
              <Pressable
                style={[styles.retryBtn, { borderColor: codeViewer?.wrapped ? theme.accent : theme.border }]}
                onPress={() =>
                  setCodeViewer((cur) => (cur ? { ...cur, wrapped: !cur.wrapped } : null))
                }
              >
                <Text style={{ fontSize: 12, color: codeViewer?.wrapped ? theme.accent : theme.textSoft }}>
                  Wrap
                </Text>
              </Pressable>
              <Pressable
                style={[styles.retryBtn, { borderColor: theme.border }]}
                onPress={() => {
                  if (!codeViewer) return;
                  void Clipboard.setStringAsync(codeViewer.code);
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setCodeViewer((cur) => (cur ? { ...cur, copied: true } : null));
                }}
              >
                <Text style={{ fontSize: 12, color: codeViewer?.copied ? theme.ok : theme.textSoft }}>
                  {codeViewer?.copied ? "Copied" : "Copy"}
                </Text>
              </Pressable>
              <Pressable hitSlop={8} onPress={() => setCodeViewer(null)}>
                <Text style={{ fontSize: 16, color: theme.textMuted, paddingHorizontal: 6 }}>✕</Text>
              </Pressable>
            </View>
            {codeViewer && (
              <ScrollView style={{ flex: 1 }}>
                {codeViewer.wrapped ? (
                  <HighlightedCodeLines
                    code={codeViewer.code}
                    lang={codeViewer.lang}
                    theme={theme}
                    codeSize={readingScale.codeSize + 0.5}
                    codeLineHeight={readingScale.codeLineHeight + 1}
                    showLineNumbers={codeViewer.lineNums}
                    selectable
                  />
                ) : (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator
                    indicatorStyle={theme.mode === "light" ? "black" : "white"}
                  >
                    <HighlightedCodeLines
                      code={codeViewer.code}
                      lang={codeViewer.lang}
                      theme={theme}
                      codeSize={readingScale.codeSize + 0.5}
                      codeLineHeight={readingScale.codeLineHeight + 1}
                      showLineNumbers={codeViewer.lineNums}
                      selectable
                    />
                  </ScrollView>
                )}
              </ScrollView>
            )}
          </View>
        </Modal>

        {/* Fullscreen 2D Sticky-Header Table Viewer Modal */}
        <Modal
          visible={Boolean(tableViewer)}
          transparent
          animationType="slide"
          onRequestClose={() => setTableViewer(null)}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: theme.bg,
              paddingTop: Math.max(12, insets.top + 8),
              paddingBottom: Math.max(8, insets.bottom),
            }}
          >
            <View style={[styles.htmlHead, { borderBottomColor: theme.border }]}>
              <Text
                style={{
                  flex: 1,
                  fontFamily: MONO_FONT,
                  fontSize: 12.5,
                  fontWeight: "700",
                  color: theme.text,
                  textTransform: "uppercase",
                }}
                numberOfLines={1}
              >
                TABLE ·{" "}
                {tableViewer
                  ? `${tableViewer.table.headers.length}×${tableViewer.table.rows.length}`
                  : ""}
              </Text>
              <Pressable
                style={[
                  styles.retryBtn,
                  { borderColor: tableViewer?.compact ? theme.accent : theme.border },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setTableViewer((cur) => (cur ? { ...cur, compact: !cur.compact } : null));
                }}
              >
                <Text
                  style={{
                    fontSize: 11.5,
                    color: tableViewer?.compact ? theme.accent : theme.textSoft,
                  }}
                >
                  {tableViewer?.compact ? "Compact" : "Comfy"}
                </Text>
              </Pressable>
              <Pressable
                style={[styles.retryBtn, { borderColor: theme.border }]}
                onPress={() => {
                  if (!tableViewer) return;
                  const { headers, aligns, rows } = tableViewer.table;
                  void Clipboard.setStringAsync(formatTableAsMarkdown(headers, aligns, rows));
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setTableViewer((cur) => (cur ? { ...cur, copiedMode: "md" } : null));
                }}
              >
                <Text
                  style={{
                    fontSize: 11.5,
                    color: tableViewer?.copiedMode === "md" ? theme.ok : theme.textSoft,
                  }}
                >
                  {tableViewer?.copiedMode === "md" ? "✓ MD" : "MD"}
                </Text>
              </Pressable>
              <Pressable
                style={[styles.retryBtn, { borderColor: theme.border }]}
                onPress={() => {
                  if (!tableViewer) return;
                  const { headers, rows } = tableViewer.table;
                  void Clipboard.setStringAsync(formatTableAsCsv(headers, rows));
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setTableViewer((cur) => (cur ? { ...cur, copiedMode: "csv" } : null));
                }}
              >
                <Text
                  style={{
                    fontSize: 11.5,
                    color: tableViewer?.copiedMode === "csv" ? theme.ok : theme.textSoft,
                  }}
                >
                  {tableViewer?.copiedMode === "csv" ? "✓ CSV" : "CSV"}
                </Text>
              </Pressable>
              <Pressable hitSlop={8} onPress={() => setTableViewer(null)}>
                <Text style={{ fontSize: 16, color: theme.textMuted, paddingHorizontal: 6 }}>✕</Text>
              </Pressable>
            </View>
            {tableViewer &&
              (() => {
                const { headers, aligns, rows } = tableViewer.table;
                const fontSize = tableViewer.compact
                  ? Math.max(11, readingScale.bodySize - 3)
                  : Math.max(12.5, readingScale.bodySize - 1);
                const lineHeight = Math.round(fontSize * 1.44);
                const colWidths = computeTableColumnWidths(headers, rows, {
                  fontSize,
                  containerWidth: winWidth,
                  minColWidth: tableViewer.compact ? 64 : 84,
                  maxColWidth: tableViewer.compact ? 190 : 300,
                  horizontalPadding: tableViewer.compact ? 16 : 24,
                });
                const totalWidth = colWidths.reduce((sum, w) => sum + w, 0);
                const zebraBg =
                  theme.mode === "light"
                    ? "rgba(15, 23, 42, 0.03)"
                    : "rgba(255, 255, 255, 0.025)";
                const colDiv =
                  theme.mode === "light"
                    ? "rgba(15, 23, 42, 0.08)"
                    : "rgba(255, 255, 255, 0.06)";
                const cellPadH = tableViewer.compact ? 8 : 12;
                const cellPadV = tableViewer.compact ? 6 : 9;
                const handleCellFile = onOpenFile
                  ? (path: string, line?: number) => {
                      setTableViewer(null);
                      deferModal(() => onOpenFile(path, line));
                    }
                  : undefined;
                const handleCellThread = onOpenThread
                  ? (rid: string) => {
                      setTableViewer(null);
                      deferModal(() => onOpenThread(rid));
                    }
                  : undefined;

                return (
                  <View style={{ flex: 1 }}>
                    <ScrollView
                      horizontal
                      directionalLockEnabled
                      bounces={Platform.OS === "ios"}
                      showsHorizontalScrollIndicator
                      indicatorStyle={theme.mode === "light" ? "black" : "white"}
                      style={{ flex: 1 }}
                      contentContainerStyle={{ minWidth: winWidth }}
                    >
                      <View style={{ width: totalWidth, flex: 1 }}>
                        {/* Sticky Header Row: pinned vertically, glides horizontally in lockstep */}
                        <View
                          style={{
                            flexDirection: "row",
                            backgroundColor: theme.bgElevated,
                            borderBottomWidth: 1,
                            borderBottomColor: theme.borderStrong,
                          }}
                        >
                          {headers.map((h, hi) => (
                            <View
                              key={hi}
                              style={{
                                width: colWidths[hi],
                                paddingHorizontal: cellPadH,
                                paddingVertical: cellPadV + 1,
                                justifyContent: "center",
                                borderRightWidth: hi < headers.length - 1 ? StyleSheet.hairlineWidth : 0,
                                borderRightColor: colDiv,
                              }}
                            >
                              <Text
                                selectable
                                style={{
                                  color: theme.text,
                                  fontSize,
                                  lineHeight,
                                  fontWeight: "700",
                                  textAlign: aligns[hi] ?? "left",
                                }}
                              >
                                {renderInlineNodes(
                                  h,
                                  theme,
                                  handleCellFile,
                                  handleCellThread,
                                  host.activeUrl,
                                )}
                              </Text>
                            </View>
                          ))}
                        </View>

                        {/* Vertically Scrollable Body Rows */}
                        <ScrollView
                          style={{ flex: 1 }}
                          showsVerticalScrollIndicator
                          indicatorStyle={theme.mode === "light" ? "black" : "white"}
                          contentContainerStyle={{ paddingBottom: 24 }}
                        >
                          {rows.map((row, ri) => (
                            <View
                              key={ri}
                              style={{
                                flexDirection: "row",
                                backgroundColor: ri % 2 === 1 ? zebraBg : "transparent",
                                borderBottomWidth: StyleSheet.hairlineWidth,
                                borderBottomColor: theme.border,
                              }}
                            >
                              {headers.map((_h, ci) => (
                                <View
                                  key={ci}
                                  style={{
                                    width: colWidths[ci],
                                    paddingHorizontal: cellPadH,
                                    paddingVertical: cellPadV,
                                    justifyContent: "center",
                                    borderRightWidth:
                                      ci < headers.length - 1 ? StyleSheet.hairlineWidth : 0,
                                    borderRightColor: colDiv,
                                  }}
                                >
                                  <Text
                                    selectable
                                    style={{
                                      color: theme.textSoft,
                                      fontSize,
                                      lineHeight,
                                      textAlign: aligns[ci] ?? "left",
                                    }}
                                  >
                                    {renderInlineNodes(
                                      row[ci] ?? "",
                                      theme,
                                      handleCellFile,
                                      handleCellThread,
                                      host.activeUrl,
                                    )}
                                  </Text>
                                </View>
                              ))}
                            </View>
                          ))}
                        </ScrollView>
                      </View>
                    </ScrollView>
                  </View>
                );
              })()}
          </View>
        </Modal>

        {/* Calm Turn Action Sheet (Long-press or ··· on any turn) */}
        <SheetModal
          visible={Boolean(turnActionsTarget)}
          onClose={() => setTurnActionsTarget(null)}
          sheetStyle={{ paddingHorizontal: 0, paddingBottom: 16 }}
        >
          {turnActionsTarget && (
            <View>
              <View style={[styles.turnSheetHead, { borderBottomColor: theme.border }]}>
                <Text style={{ fontSize: 12, fontWeight: "700", color: theme.textMuted, textTransform: "uppercase" }}>
                  {turnActionsTarget.role === "user" ? "Your Message" : "Assistant Reply"}
                </Text>
                <Text style={{ fontSize: 12.5, color: theme.textSoft }} numberOfLines={2}>
                  {turnActionsTarget.text.replace(/\s+/g, " ").trim().slice(0, 120)}
                </Text>
              </View>
              <SheetActionRow
                variant="list"
                label="Copy Text"
                onPress={() =>
                  runTurnAction(() =>
                    onCopyTurn?.(
                      `${turnActionsTarget.role === "user" ? "u" : "a"}:${turnActionsTarget.step.step_id}`,
                      turnActionsTarget.text,
                    ),
                  )
                }
              />
              <SheetActionRow
                variant="list"
                label="Select Text…"
                onPress={() =>
                  runTurnAction(
                    () =>
                      setSelectTextModal({
                        title: turnActionsTarget.role === "user" ? "Your Message" : "Assistant Reply",
                        text: turnActionsTarget.text,
                      }),
                    true,
                  )
                }
              />
              {turnActionsTarget.role === "assistant" && (
                <>
                  {onQuoteAssistant && (
                    <SheetActionRow
                      variant="list"
                      tone="accent"
                      label="Quote in Reply"
                      onPress={() => runTurnAction(() => onQuoteAssistant(turnActionsTarget.text))}
                    />
                  )}
                  {onBranchSideFromTurn && (
                    <SheetActionRow
                      variant="list"
                      tone="accent"
                      label="Start Side Chat from Turn ↳"
                      onPress={() => runTurnAction(() => onBranchSideFromTurn(turnActionsTarget.text))}
                    />
                  )}
                  {onToggleBookmark && (
                    <SheetActionRow
                      variant="list"
                      label={turnActionsTarget.bookmarked ? "Remove Bookmark ★" : "Bookmark Turn ☆"}
                      onPress={() => runTurnAction(() => onToggleBookmark(turnActionsTarget.step.step_id))}
                    />
                  )}
                  {ttsSupported && onSpeakTurn && (
                    <SheetActionRow
                      variant="list"
                      label={turnActionsTarget.speaking ? "Stop Reading" : "Read Aloud"}
                      onPress={() =>
                        runTurnAction(() =>
                          onSpeakTurn(turnActionsTarget.step.step_id, turnActionsTarget.text),
                        )
                      }
                    />
                  )}
                </>
              )}
              {turnActionsTarget.role === "user" && (
                <>
                  {onEditBranch && (
                    <SheetActionRow
                      variant="list"
                      tone="accent"
                      label="Edit & Branch from Here"
                      onPress={() => runTurnAction(() => onEditBranch(turnActionsTarget), true)}
                    />
                  )}
                  {onSaveSnippet && (
                    <SheetActionRow
                      variant="list"
                      label="Save as Reusable /snip"
                      onPress={() => runTurnAction(() => onSaveSnippet(turnActionsTarget.text))}
                    />
                  )}
                </>
              )}
              <SheetActionRow
                variant="list"
                last
                label="Share…"
                onPress={() =>
                  runTurnAction(() => {
                    void Share.share({ message: turnActionsTarget.text }).catch(() => {});
                  })
                }
              />
            </View>
          )}
        </SheetModal>

        {/* Dedicated Select Text Modal (rock-solid partial copy on iOS & Android) */}
        <Modal
          visible={Boolean(selectTextModal)}
          transparent
          animationType="slide"
          onRequestClose={() => setSelectTextModal(null)}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: theme.bg,
              paddingTop: Math.max(12, insets.top + 8),
              paddingBottom: Math.max(12, insets.bottom),
            }}
          >
            <View style={[styles.htmlHead, { borderBottomColor: theme.border }]}>
              <Text style={{ flex: 1, fontSize: 14, fontWeight: "600", color: theme.text }} numberOfLines={1}>
                Select Text · {selectTextModal?.title}
              </Text>
              <Pressable
                style={[styles.retryBtn, { borderColor: theme.border }]}
                onPress={() => {
                  if (!selectTextModal) return;
                  void Clipboard.setStringAsync(selectTextModal.text);
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                }}
              >
                <Text style={{ fontSize: 12, color: theme.textSoft }}>Copy All</Text>
              </Pressable>
              <Pressable hitSlop={8} onPress={() => setSelectTextModal(null)}>
                <Text style={{ fontSize: 16, color: theme.textMuted, paddingHorizontal: 6 }}>✕</Text>
              </Pressable>
            </View>
            {Platform.OS === "ios" ? (
              <TextInput
                editable={false}
                multiline
                scrollEnabled
                value={selectTextModal?.text || ""}
                style={{
                  flex: 1,
                  padding: 16,
                  color: theme.text,
                  fontSize: readingScale.bodySize,
                  lineHeight: readingScale.bodyLineHeight,
                }}
              />
            ) : (
              <ScrollView contentContainerStyle={{ padding: 16 }}>
                <Text
                  selectable
                  style={{
                    color: theme.text,
                    fontSize: readingScale.bodySize,
                    lineHeight: readingScale.bodyLineHeight,
                  }}
                >
                  {selectTextModal?.text || ""}
                </Text>
              </ScrollView>
            )}
          </View>
        </Modal>

        {/* Slim, Focused Thread Context Menu (Quick-Action Grid + Everyday Rows + Collapsed More) */}
        <SheetModal
          visible={menuOpen && Boolean(run)}
          onClose={handleCloseMenu}
          sheetStyle={{ paddingHorizontal: 0, paddingBottom: 16 }}
        >
          <ScrollView showsVerticalScrollIndicator={false}>
            {run && (
              <View>
                {/* Top 4 Daily-Driver Quick Action Tiles */}
                <View style={styles.quickGrid}>
                  <Pressable
                    disabled={menuBusy}
                    style={({ pressed }) => [
                      styles.quickTile,
                      {
                        borderColor: theme.ok,
                        backgroundColor: theme.okBg,
                        opacity: menuBusy ? 0.5 : 1,
                      },
                      pressStyle(pressed, 0.94),
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      handleCloseMenu();
                      if (settled) {
                        setMenuBusy(true);
                        void duetApi
                          .unarchiveRun(host, run.id)
                          .then(() => refreshThread())
                          .catch((err) =>
                            setActionErr(err instanceof Error ? err.message : "Reopen failed"),
                          )
                          .finally(() => setMenuBusy(false));
                      } else {
                        deferModal(openSettleModal);
                      }
                    }}
                  >
                    <Text style={[styles.quickTileGlyph, { color: theme.ok }]}>
                      {settled ? "↺" : "✓"}
                    </Text>
                    <Text style={[styles.quickTileLabel, { color: theme.ok }]} numberOfLines={1}>
                      {settled ? "Reopen" : "Settle"}
                    </Text>
                  </Pressable>

                  <Pressable
                    style={({ pressed }) => [
                      styles.quickTile,
                      { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                      pressStyle(pressed, 0.94),
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      runAction(() => startSideChat(run));
                    }}
                  >
                    <Text style={[styles.quickTileGlyph, { color: theme.accent }]}>↳</Text>
                    <Text style={[styles.quickTileLabel, { color: theme.accent }]} numberOfLines={1}>
                      Side Chat
                    </Text>
                  </Pressable>

                  <Pressable
                    style={({ pressed }) => [
                      styles.quickTile,
                      { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                      pressStyle(pressed, 0.94),
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      runAction(openRenameModal, true);
                    }}
                  >
                    <Text style={[styles.quickTileGlyph, { color: theme.text }]}>✎</Text>
                    <Text style={[styles.quickTileLabel, { color: theme.textSoft }]} numberOfLines={1}>
                      Rename
                    </Text>
                  </Pressable>

                  <Pressable
                    style={({ pressed }) => [
                      styles.quickTile,
                      {
                        borderColor: run.pinned ? theme.accent : theme.borderStrong,
                        backgroundColor: run.pinned ? theme.accentBg : theme.bgElevated,
                      },
                      pressStyle(pressed, 0.94),
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      runAction(togglePin);
                    }}
                  >
                    <Text
                      style={[
                        styles.quickTileGlyph,
                        { color: run.pinned ? theme.accent : theme.text },
                      ]}
                    >
                      {run.pinned ? "★" : "☆"}
                    </Text>
                    <Text
                      style={[
                        styles.quickTileLabel,
                        { color: run.pinned ? theme.accent : theme.textSoft },
                      ]}
                      numberOfLines={1}
                    >
                      {run.pinned ? "Unpin" : "Pin"}
                    </Text>
                  </Pressable>
                </View>

                {/* Core Everyday Actions (<= 8 primary actions total incl. 4 quick tiles + Delete) */}
                <SheetActionRow
                  variant="list"
                  label="Find in Thread"
                  onPress={() => runAction(openFind)}
                />
                <SheetActionRow
                  variant="list"
                  label={`Turns & Bookmarks (${stepCount})`}
                  onPress={() => runAction(openOutlineModal, true)}
                />
                <View style={[styles.snoozeRow, { borderBottomColor: theme.border }]}>
                  <Text style={[styles.snoozeRowTxt, { color: theme.text }]}>
                    {snoozedActive ? "Snoozed" : "Snooze"}
                  </Text>
                  {snoozedActive ? (
                    <ChipPill
                      label="Wake Now"
                      active
                      onPress={() => runAction(() => void wakeRun(run.id))}
                    />
                  ) : (
                    <>
                      {SNOOZE_CHIPS.map((s) => (
                        <ChipPill
                          key={s.lbl}
                          label={s.lbl}
                          active
                          tone="neutral"
                          onPress={() => runAction(() => void snoozeRun(run.id, s.mins))}
                        />
                      ))}
                      <ChipPill
                        label="Options…"
                        active
                        tone="accent"
                        onPress={() => runAction(openSnoozeModal, true)}
                      />
                    </>
                  )}
                </View>

                {/* Collapsible Grouped Advanced Actions */}
                <Pressable
                  style={({ pressed }) => [
                    styles.moreToggleRow,
                    { borderBottomColor: theme.border },
                    pressStyle(pressed, 0.985),
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    animateLayoutEase(180);
                    setMoreExpanded((v) => !v);
                  }}
                >
                  <Text style={[styles.moreToggleTxt, { color: theme.textMuted }]}>
                    Advanced {moreExpanded ? "▾" : "▸"}
                  </Text>
                </Pressable>

                {moreExpanded && (
                  <View style={{ backgroundColor: theme.bg }}>
                    <SectionLabel style={styles.advSecLabel}>Session &amp; Tools</SectionLabel>
                    <SheetActionRow
                      variant="list"
                      label="Refresh Thread"
                      onPress={() => runAction(syncRun)}
                    />
                    <SheetActionRow
                      variant="list"
                      label="Context, Tokens & Compact…"
                      onPress={() => runAction(openContextModal, true)}
                    />
                    <SheetActionRow
                      variant="list"
                      label="Blackboard & Memory"
                      onPress={() => runAction(openBoardModal, true)}
                    />
                    <SheetActionRow
                      variant="list"
                      label="Run Project Verify ✓"
                      onPress={() => runAction(runVerify)}
                    />
                    <SheetActionRow
                      variant="list"
                      label="Delegate Subagent…"
                      onPress={() => runAction(openDelegateModal, true)}
                    />
                    <SheetActionRow
                      variant="list"
                      label="Fork Thread"
                      onPress={() => runAction(forkThread)}
                    />

                    <SectionLabel style={styles.advSecLabel}>Organize &amp; Share</SectionLabel>
                    {workspaces.length > 1 && (
                      <View
                        style={{
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: theme.border,
                        }}
                      >
                        <SheetActionRow
                          variant="list"
                          last
                          haptic
                          label={`Move to Workspace ${moveWsExpanded ? "▾" : "›"}`}
                          onPress={() => {
                            animateLayoutEase(160);
                            setMoveWsExpanded((v) => !v);
                          }}
                        />
                        {moveWsExpanded && (
                          <View style={styles.moveWsWrap}>
                            {workspaces.map((ws) => {
                              const current = (run.workspace || "home") === ws;
                              return (
                                <ChipPill
                                  key={`move-ws-${ws}`}
                                  label={`${ws === "home" ? "Home" : `/${ws}`}${current ? " ✓" : ""}`}
                                  active={current}
                                  disabled={current}
                                  tone={current ? "accent" : "neutral"}
                                  style={
                                    !current
                                      ? {
                                          backgroundColor: theme.bgElevated,
                                          borderColor: theme.borderStrong,
                                        }
                                      : undefined
                                  }
                                  textStyle={!current ? { color: theme.text } : undefined}
                                  onPress={() => runAction(() => void moveRunToWorkspace(run, ws))}
                                />
                              );
                            })}
                          </View>
                        )}
                      </View>
                    )}
                    <SheetActionRow
                      variant="list"
                      label={isUnread ? "Mark Read" : "Mark Unread"}
                      onPress={() => runAction(() => toggleUnread(run.id))}
                    />
                    <SheetActionRow
                      variant="list"
                      label="Regenerate Title"
                      onPress={() => runAction(() => void regenerateTitle(run.id))}
                    />
                    <SheetActionRow
                      variant="list"
                      label="Export Markdown (.md)"
                      onPress={() => runAction(exportMarkdown)}
                    />
                    <SheetActionRow
                      variant="list"
                      label="Guest Share Link ›"
                      onPress={() => runAction(() => openGuestShare(run.id, title), true)}
                    />
                    <SheetActionRow
                      variant="list"
                      label="Hand Off to Remote…"
                      onPress={() => runAction(openHandoffModal, true)}
                    />

                    <SectionLabel style={styles.advSecLabel}>Archive &amp; Rewind</SectionLabel>
                    <SheetActionRow
                      variant="list"
                      tone="warn"
                      disabled={menuBusy}
                      label="Rewind Changes"
                      onPress={() => {
                        handleCloseMenu();
                        Alert.alert(
                          "Rewind Changes?",
                          "This will revert the file changes made by this thread. This action cannot be undone.",
                          [
                            { text: "Cancel", style: "cancel" },
                            {
                              text: "Rewind",
                              style: "destructive",
                              onPress: () => {
                                setMenuBusy(true);
                                void duetApi
                                  .rewindRun(host, run.id)
                                  .then(() => refreshThread())
                                  .catch((err) =>
                                    setActionErr(
                                      err instanceof Error ? err.message : "Rewind failed",
                                    ),
                                  )
                                  .finally(() => setMenuBusy(false));
                              },
                            },
                          ],
                        );
                      }}
                    />
                    <SheetActionRow
                      variant="list"
                      tone="warn"
                      label="Move to Archive Vault"
                      onPress={() => {
                        handleCloseMenu();
                        void Promise.resolve(vaultArchiveRun(run.id))
                          .then((ok) => {
                            if (ok !== false) startBlankChat();
                          })
                          .catch((err) =>
                            setActionErr(
                              err instanceof Error ? err.message : "Vault archive failed",
                            ),
                          );
                      }}
                    />
                  </View>
                )}

                <SheetActionRow
                  variant="list"
                  tone="err"
                  last
                  label="Delete Thread"
                  onPress={() => runAction(deleteRun)}
                />
              </View>
            )}
          </ScrollView>
        </SheetModal>

        {/* Fullscreen Zoomable Image Lightbox (Pinch / Double-tap / Pan / Swipe-down / Share) */}
        <Modal
          visible={Boolean(lightbox)}
          transparent
          animationType="fade"
          onRequestClose={closeLightbox}
        >
          <View style={styles.lightboxBg}>
            <View style={[styles.lightboxHead, { top: Math.max(12, insets.top + 8) }]}>
              <Text style={styles.lightboxTitle} numberOfLines={1}>
                {lightbox?.name || "Image"}
                {lightboxScale > 1.05 ? ` · ${lightboxScale.toFixed(1)}×` : ""}
              </Text>
              {lightbox?.source?.uri ? (
                <Pressable
                  hitSlop={8}
                  style={styles.lightboxClose}
                  onPress={() => {
                    void Share.share({
                      title: lightbox.name || "Image",
                      url: lightbox.source.uri,
                      message: lightbox.source.uri,
                    }).catch(() => {});
                  }}
                >
                  <Text style={styles.lightboxCloseTxt}>Share</Text>
                </Pressable>
              ) : null}
              <Pressable hitSlop={8} style={styles.lightboxClose} onPress={closeLightbox}>
                <Text style={styles.lightboxCloseTxt}>Done</Text>
              </Pressable>
            </View>
            {lightbox && (
              <ZoomableImage
                source={lightbox.source}
                onSwipeDismiss={closeLightbox}
                onScaleChange={setLightboxScale}
              />
            )}
            <Text style={[styles.lightboxHint, { bottom: Math.max(14, insets.bottom + 8) }]}>
              Pinch or double-tap to zoom · Swipe down to close
            </Text>
          </View>
        </Modal>
      </>
    );
  }),
);

const styles = StyleSheet.create({
  htmlHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  retryBtn: { alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 7, borderWidth: 1 },
  turnSheetHead: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 3,
  },
  moveWsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 7, paddingHorizontal: 16, paddingBottom: 14 },
  advSecLabel: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 },
  quickGrid: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 4,
    paddingBottom: 12,
  },
  quickTile: {
    flex: 1,
    minWidth: 0,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  quickTileGlyph: { fontSize: 16, fontWeight: "700", lineHeight: 18 },
  quickTileLabel: { fontSize: 11.5, fontWeight: "600" },
  moreToggleRow: {
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  moreToggleTxt: { fontSize: 13.5, fontWeight: "600" },
  snoozeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  snoozeRowTxt: { fontSize: 15, fontWeight: "500", marginRight: "auto" },
  lightboxBg: { flex: 1, backgroundColor: "rgba(0,0,0,0.96)", justifyContent: "center" },
  lightboxHead: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  lightboxTitle: { color: "#e4e4e7", fontSize: 13.5, fontFamily: MONO_FONT, flex: 1 },
  lightboxClose: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.14)" },
  lightboxCloseTxt: { color: "#ffffff", fontSize: 12.5, fontWeight: "600" },
  lightboxHint: {
    position: "absolute",
    left: 0,
    right: 0,
    textAlign: "center",
    color: "rgba(255,255,255,0.48)",
    fontSize: 11.5,
  },
});
