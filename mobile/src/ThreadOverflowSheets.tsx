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
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  authImageSource,
  duetApi,
  fetchWithTimeout,
  openSafeExternalUrl,
  type AuthImageSource,
} from "./api";
import { isRunSettled } from "./runFilters";
import { MONO_FONT, useTheme } from "./theme";
import type { PairedHost, RunRecord } from "./types";
import { deferModal, SheetModal } from "./ui";

const HTML_PREVIEW_PATH_RE = /^\/api\/(?:html|uploads)\/[A-Za-z0-9._-]+$/;
const MAX_HTML_PREVIEW_BYTES = 512 * 1024;

export interface ThreadOverflowSheetsHandle {
  openHtmlPreview: (titleText: string, rawUrl: string) => void;
  openLightbox: (source: AuthImageSource, name: string) => void;
}

export interface ThreadOverflowSheetsProps {
  host: PairedHost;
  run: RunRecord | null;
  title: string;
  stepCount: number;
  menuOpen: boolean;
  onCloseMenu: () => void;
  workspaces: string[];
  isParked: boolean;
  isUnread: boolean;
  onSync: () => void;
  onOpenCommandPalette?: () => void;
  onStartSideChat?: (parentRun: RunRecord) => void;
  onParkRun?: (runId: string) => void;
  onOpenSnoozeModal: () => void;
  onTogglePin: () => void;
  onOpenRenameModal: () => void;
  onOpenFind: () => void;
  onOpenOutlineModal: () => void;
  onOpenDelegateModal: () => void;
  onOpenBoardModal: () => void;
  onOpenContextModal: () => void;
  onRunVerify: () => void;
  onForkThread: () => void;
  onExportMarkdown: () => void;
  onOpenHandoffModal: () => void;
  onMoveRunToWorkspace?: (run: RunRecord, targetWorkspace: string) => void | Promise<void>;
  onRegenerateTitle?: (runId: string) => void | Promise<void>;
  onToggleUnread?: (runId: string) => void;
  onSnoozeRun?: (runId: string, durationMins: number) => void | Promise<void>;
  onWakeRun?: (runId: string) => void | Promise<void>;
  onOpenGuestShare?: (runId: string, title: string) => void;
  onOpenUsage?: () => void;
  onVaultArchiveRun?: (runId: string) => boolean | void | Promise<boolean | void>;
  onOpenSettleModal: () => void;
  onDeleteRun: () => void;
  onRefresh: () => void;
  onBack: () => void;
  onSetActionErr: (msg: string) => void;
}

export const ThreadOverflowSheets = memo(
  forwardRef<ThreadOverflowSheetsHandle, ThreadOverflowSheetsProps>(function ThreadOverflowSheets(
    {
      host,
      run,
      title,
      stepCount,
      menuOpen,
      onCloseMenu,
      workspaces,
      isParked,
      isUnread,
      onSync,
      onOpenCommandPalette,
      onStartSideChat,
      onParkRun,
      onOpenSnoozeModal,
      onTogglePin,
      onOpenRenameModal,
      onOpenFind,
      onOpenOutlineModal,
      onOpenDelegateModal,
      onOpenBoardModal,
      onOpenContextModal,
      onRunVerify,
      onForkThread,
      onExportMarkdown,
      onOpenHandoffModal,
      onMoveRunToWorkspace,
      onRegenerateTitle,
      onToggleUnread,
      onSnoozeRun,
      onWakeRun,
      onOpenGuestShare,
      onOpenUsage,
      onVaultArchiveRun,
      onOpenSettleModal,
      onDeleteRun,
      onRefresh,
      onBack,
      onSetActionErr,
    },
    ref,
  ) {
    const { theme } = useTheme();
    const insets = useSafeAreaInsets();
    const { height: winHeight } = useWindowDimensions();

    const [moveWsExpanded, setMoveWsExpanded] = useState(false);
    const [menuBusy, setMenuBusy] = useState(false);
    const [lightbox, setLightbox] = useState<{ source: AuthImageSource; name: string } | null>(
      null,
    );
    const htmlPreviewAbortRef = useRef<AbortController | null>(null);
    const [htmlPreview, setHtmlPreview] = useState<{
      title: string;
      url: string;
      html: string;
      loading: boolean;
      viewMode: "visual" | "reader" | "source";
      renderImgUrl?: string;
      renderingImg?: boolean;
    } | null>(null);

    const closeHtmlPreview = useCallback(() => {
      htmlPreviewAbortRef.current?.abort();
      htmlPreviewAbortRef.current = null;
      setHtmlPreview(null);
    }, []);

    useEffect(() => {
      return () => {
        htmlPreviewAbortRef.current?.abort();
        htmlPreviewAbortRef.current = null;
      };
    }, []);

    const openHtmlPreview = useCallback(
      async (titleText: string, rawUrl: string) => {
        htmlPreviewAbortRef.current?.abort();
        const cleanPath = (rawUrl || "").trim();
        let validatedUrl = "";
        try {
          if (
            !cleanPath ||
            cleanPath.includes("\\") ||
            cleanPath.startsWith("//") ||
            /^[a-z][a-z0-9+.-]*:/i.test(cleanPath)
          ) {
            throw new Error("Invalid preview path");
          }
          const normPath = cleanPath.startsWith("/") ? cleanPath : `/${cleanPath}`;
          const rawSegments = normPath.split("?")[0].split("#")[0].split("/");
          if (rawSegments.some((s) => s === ".." || s === "." || /%2e%2e|%2f|%5c/i.test(s))) {
            throw new Error("Path traversal blocked");
          }
          const baseParsed = new URL(host.activeUrl);
          const basePath = baseParsed.pathname.replace(/\/+$/, "");
          const resolved = new URL(`${basePath}${normPath}`, baseParsed.origin);
          const relPathname =
            basePath && resolved.pathname.startsWith(basePath)
              ? resolved.pathname.slice(basePath.length)
              : resolved.pathname;
          if (
            resolved.origin !== baseParsed.origin ||
            !HTML_PREVIEW_PATH_RE.test(relPathname) ||
            resolved.pathname.includes("..")
          ) {
            throw new Error("Disallowed preview path");
          }
          validatedUrl = resolved.toString();
        } catch {
          htmlPreviewAbortRef.current = null;
          setHtmlPreview({
            title: titleText,
            url: "",
            html: "Preview blocked: only host /api/html/ and /api/uploads/ artifacts are allowed.",
            loading: false,
            viewMode: "reader",
          });
          return;
        }
        const ctrl = new AbortController();
        htmlPreviewAbortRef.current = ctrl;
        setHtmlPreview({
          title: titleText,
          url: validatedUrl,
          html: "",
          loading: true,
          viewMode: "visual",
          renderingImg: true,
        });
        try {
          const res = await fetchWithTimeout(
            validatedUrl,
            {
              headers: { Authorization: `Bearer ${host.token}` },
              redirect: "error",
              signal: ctrl.signal,
            },
            10_000,
          );
          const contentLen = Number(res.headers.get("content-length") || "0");
          if (contentLen > MAX_HTML_PREVIEW_BYTES) {
            ctrl.abort();
            setHtmlPreview((cur) =>
              cur
                ? {
                    ...cur,
                    html: `Preview exceeds 512 KB limit (${Math.round(contentLen / 1024)} KB). Open in Browser ↗ to view.`,
                    loading: false,
                    renderingImg: false,
                    viewMode: "reader",
                  }
                : null,
            );
            return;
          }
          const txt = await res.text();
          if (ctrl.signal.aborted || htmlPreviewAbortRef.current !== ctrl) return;
          if (!res.ok) {
            setHtmlPreview((cur) =>
              cur
                ? {
                    ...cur,
                    html: `Failed to load preview (HTTP ${res.status}).`,
                    loading: false,
                    renderingImg: false,
                    viewMode: "reader",
                  }
                : null,
            );
            return;
          }
          const capped =
            txt.length > MAX_HTML_PREVIEW_BYTES
              ? `${txt.slice(0, MAX_HTML_PREVIEW_BYTES)}\n\n<!-- Truncated at 512 KB -->`
              : txt;
          setHtmlPreview((cur) => (cur ? { ...cur, html: capped, loading: false } : null));
          try {
            const previewRes = await duetApi.htmlPreview(host, {
              html: capped,
              width: 640,
              appearance: theme.mode === "light" ? "light" : "dark",
            });
            if (ctrl.signal.aborted || htmlPreviewAbortRef.current !== ctrl) return;
            setHtmlPreview((cur) =>
              cur
                ? {
                    ...cur,
                    renderingImg: false,
                    renderImgUrl: previewRes.ok ? previewRes.screenshot_url : "",
                    viewMode: previewRes.ok && previewRes.screenshot_url ? "visual" : "reader",
                  }
                : null,
            );
          } catch {
            if (ctrl.signal.aborted || htmlPreviewAbortRef.current !== ctrl) return;
            setHtmlPreview((cur) =>
              cur ? { ...cur, renderingImg: false, viewMode: "reader" } : null,
            );
          }
        } catch (err) {
          if (ctrl.signal.aborted || htmlPreviewAbortRef.current !== ctrl) return;
          const msg = err instanceof Error ? err.message : "Failed to load preview";
          setHtmlPreview((cur) =>
            cur
              ? { ...cur, html: msg, loading: false, renderingImg: false, viewMode: "reader" }
              : null,
          );
        } finally {
          if (htmlPreviewAbortRef.current === ctrl) {
            htmlPreviewAbortRef.current = null;
          }
        }
      },
      [host, theme.mode],
    );

    useImperativeHandle(
      ref,
      () => ({
        openHtmlPreview: (titleText: string, rawUrl: string) => {
          void openHtmlPreview(titleText, rawUrl);
        },
        openLightbox: (source: AuthImageSource, name: string) => {
          setLightbox({ source, name });
        },
      }),
      [openHtmlPreview],
    );

    const handleCloseMenu = useCallback(() => {
      onCloseMenu();
      setMoveWsExpanded(false);
    }, [onCloseMenu]);

    return (
      <>
        {/* In-App HTML Preview Sheet */}
        <Modal
          visible={!!htmlPreview}
          transparent
          animationType="slide"
          onRequestClose={closeHtmlPreview}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: theme.bg,
              paddingTop: Math.max(12, insets.top + 8),
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingHorizontal: 14,
                paddingBottom: 10,
                borderBottomWidth: 1,
                borderBottomColor: theme.border,
                gap: 8,
              }}
            >
              <Text
                style={{ flex: 1, fontSize: 14, fontWeight: "600", color: theme.text }}
                numberOfLines={1}
              >
                {htmlPreview?.title || "Interactive HTML"}
              </Text>
              <Pressable
                style={[styles.retryBtn, { borderColor: theme.border }]}
                onPress={() =>
                  setHtmlPreview((cur) => {
                    if (!cur) return null;
                    const next =
                      cur.viewMode === "visual"
                        ? "reader"
                        : cur.viewMode === "reader"
                          ? "source"
                          : cur.renderImgUrl
                            ? "visual"
                            : "reader";
                    return { ...cur, viewMode: next };
                  })
                }
              >
                <Text style={{ fontSize: 12, color: theme.textSoft }}>
                  {htmlPreview?.viewMode === "visual"
                    ? "Visual"
                    : htmlPreview?.viewMode === "source"
                      ? "Source"
                      : "Reader"}
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.retryBtn,
                  { borderColor: theme.accent, backgroundColor: theme.accent },
                ]}
                onPress={() => {
                  if (htmlPreview?.url) void openSafeExternalUrl(htmlPreview.url, host.activeUrl);
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: theme.accentText }}>
                  Browser ↗
                </Text>
              </Pressable>
              <Pressable hitSlop={8} onPress={closeHtmlPreview}>
                <Text style={{ fontSize: 16, color: theme.textMuted, paddingHorizontal: 6 }}>
                  ✕
                </Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ padding: 14 }}>
              {htmlPreview?.loading ||
              (htmlPreview?.viewMode === "visual" && htmlPreview?.renderingImg) ? (
                <ActivityIndicator color={theme.accent} style={{ marginVertical: 20 }} />
              ) : htmlPreview?.viewMode === "visual" && htmlPreview?.renderImgUrl ? (
                (() => {
                  const imgSrc = authImageSource(host, htmlPreview.renderImgUrl);
                  return imgSrc ? (
                    <Image
                      source={imgSrc}
                      style={{
                        width: "100%",
                        height: Math.max(360, winHeight * 0.65),
                        borderRadius: 10,
                      }}
                      resizeMode="contain"
                    />
                  ) : (
                    <Text style={{ color: theme.textMuted }}>Could not load rendered image.</Text>
                  );
                })()
              ) : htmlPreview?.viewMode === "source" ? (
                <Text
                  selectable
                  style={{ fontFamily: MONO_FONT, fontSize: 11.5, color: theme.textSoft }}
                >
                  {htmlPreview?.html || "(empty)"}
                </Text>
              ) : (
                <Text selectable style={{ fontSize: 13.5, lineHeight: 20, color: theme.text }}>
                  {(htmlPreview?.html || "")
                    .replace(/<style[\s\S]*?<\/style>/gi, "")
                    .replace(/<script[\s\S]*?<\/script>/gi, "")
                    .replace(/<[^>]+>/g, "\n")
                    .replace(/\n{3,}/g, "\n\n")
                    .trim() || "Tap Browser ↗ above to view full interactive visuals."}
                </Text>
              )}
            </ScrollView>
          </View>
        </Modal>

        {/* Overflow Actions Sheet (Swipe-down to dismiss) */}
        <SheetModal
          visible={menuOpen && Boolean(run)}
          onClose={handleCloseMenu}
          sheetStyle={{ paddingHorizontal: 0, paddingBottom: 16 }}
        >
          <ScrollView showsVerticalScrollIndicator={false}>
            <View>
              <Pressable
                style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                onPress={() => {
                  handleCloseMenu();
                  onSync();
                }}
              >
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Refresh Thread</Text>
              </Pressable>
              {onOpenCommandPalette && (
                <Pressable
                  style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                  onPress={() => {
                    onCloseMenu();
                    deferModal(() => onOpenCommandPalette());
                  }}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.accent }]}>
                    Command Palette ⌘K
                  </Text>
                </Pressable>
              )}
              {run && (
                <>
                  {onStartSideChat && (
                    <Pressable
                      style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                      onPress={() => {
                        onCloseMenu();
                        onStartSideChat(run);
                      }}
                    >
                      <Text style={[styles.sheetRowTxt, { color: theme.accent }]}>
                        Start Side Chat ↳
                      </Text>
                    </Pressable>
                  )}
                  {onParkRun && (
                    <Pressable
                      style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                      onPress={() => {
                        onCloseMenu();
                        onParkRun(run.id);
                      }}
                    >
                      <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                        {isParked ? "Unpark Thread" : "Park Thread (Hide from Strip)"}
                      </Text>
                    </Pressable>
                  )}
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      deferModal(onOpenSnoozeModal);
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                      Snooze / Rate-Limit Auto-Resume…
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      onTogglePin();
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                      {run.pinned ? "Unpin Thread" : "Pin Thread 📌"}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      deferModal(onOpenRenameModal);
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Rename Thread</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      onOpenFind();
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Find in Thread</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      deferModal(onOpenOutlineModal);
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                      Turns &amp; Bookmarks ({stepCount})
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      deferModal(onOpenDelegateModal);
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                      Delegate Subagent…
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      deferModal(onOpenBoardModal);
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                      Blackboard &amp; Memory
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      deferModal(onOpenContextModal);
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.accent }]}>
                      Context, Tokens &amp; Compact…
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      onRunVerify();
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                      Run Project Verify ✓
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      onForkThread();
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Fork Thread</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      onExportMarkdown();
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                      Export Markdown (.md)
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                    onPress={() => {
                      onCloseMenu();
                      deferModal(onOpenHandoffModal);
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                      Hand Off to Remote…
                    </Text>
                  </Pressable>
                </>
              )}
              {run && onMoveRunToWorkspace && workspaces.length > 1 && (
                <View
                  style={{
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.border,
                  }}
                >
                  <Pressable
                    style={styles.sheetRow}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setMoveWsExpanded((v) => !v);
                    }}
                  >
                    <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                      Move to Workspace {moveWsExpanded ? "▾" : "›"}
                    </Text>
                  </Pressable>
                  {moveWsExpanded && (
                    <View
                      style={{
                        flexDirection: "row",
                        flexWrap: "wrap",
                        gap: 7,
                        paddingHorizontal: 16,
                        paddingBottom: 14,
                      }}
                    >
                      {workspaces.map((ws) => {
                        const current = (run.workspace || "home") === ws;
                        return (
                          <Pressable
                            key={`move-ws-${ws}`}
                            disabled={current}
                            style={[
                              styles.blankWsChip,
                              {
                                borderColor: current ? theme.accent : theme.borderStrong,
                                backgroundColor: current ? theme.accentBg : theme.bgElevated,
                                opacity: current ? 0.65 : 1,
                              },
                            ]}
                            onPress={() => {
                              handleCloseMenu();
                              void onMoveRunToWorkspace(run, ws);
                            }}
                          >
                            <Text
                              style={[
                                styles.blankWsTxt,
                                { color: current ? theme.accent : theme.text },
                              ]}
                            >
                              {ws === "home" ? "Home" : `/${ws}`}
                              {current ? " ✓" : ""}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                </View>
              )}
              {run && onRegenerateTitle && (
                <Pressable
                  style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                  onPress={() => {
                    onCloseMenu();
                    void onRegenerateTitle(run.id);
                  }}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                    Regenerate Title ✨
                  </Text>
                </Pressable>
              )}
              {run && onToggleUnread && (
                <Pressable
                  style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                  onPress={() => {
                    onCloseMenu();
                    onToggleUnread(run.id);
                  }}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                    {isUnread ? "Mark Read" : "Mark Unread"}
                  </Text>
                </Pressable>
              )}
              {run && (onSnoozeRun || onWakeRun) && (
                <View
                  style={[
                    styles.sheetRow,
                    {
                      borderBottomColor: theme.border,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                    },
                  ]}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.text, marginRight: "auto" }]}>
                    {run.snoozed_until && run.snoozed_until > Date.now() ? "Snoozed" : "Snooze"}
                  </Text>
                  {run.snoozed_until && run.snoozed_until > Date.now() && onWakeRun ? (
                    <Pressable
                      style={[
                        styles.blankWsChip,
                        { borderColor: theme.accent, backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => {
                        onCloseMenu();
                        void onWakeRun(run.id);
                      }}
                    >
                      <Text style={[styles.blankWsTxt, { color: theme.accent }]}>Wake Now</Text>
                    </Pressable>
                  ) : onSnoozeRun ? (
                    <>
                      {[
                        { lbl: "30m", mins: 30 },
                        { lbl: "2h", mins: 120 },
                        { lbl: "Tomorrow", mins: 60 * 16 },
                      ].map((s) => (
                        <Pressable
                          key={s.lbl}
                          style={[
                            styles.blankWsChip,
                            { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                          ]}
                          onPress={() => {
                            onCloseMenu();
                            void onSnoozeRun(run.id, s.mins);
                          }}
                        >
                          <Text style={[styles.blankWsTxt, { color: theme.text }]}>{s.lbl}</Text>
                        </Pressable>
                      ))}
                    </>
                  ) : null}
                </View>
              )}
              {run && onOpenGuestShare && (
                <Pressable
                  style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                  onPress={() => {
                    onCloseMenu();
                    onOpenGuestShare(run.id, title);
                  }}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.accent }]}>
                    Guest Share Link ›
                  </Text>
                </Pressable>
              )}
              {onOpenUsage && (
                <Pressable
                  style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                  onPress={() => {
                    onCloseMenu();
                    onOpenUsage();
                  }}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                    Usage &amp; Quotas ›
                  </Text>
                </Pressable>
              )}
              {run && onVaultArchiveRun && (
                <Pressable
                  style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                  onPress={() => {
                    onCloseMenu();
                    void Promise.resolve(onVaultArchiveRun(run.id))
                      .then((ok) => {
                        if (ok !== false) onBack();
                      })
                      .catch((err) =>
                        onSetActionErr(
                          err instanceof Error ? err.message : "Vault archive failed",
                        ),
                      );
                  }}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.warn }]}>
                    Move to Archive Vault
                  </Text>
                </Pressable>
              )}
              {run && (
                <Pressable
                  style={[styles.sheetRow, { borderBottomColor: theme.border }]}
                  onPress={() => {
                    onCloseMenu();
                    void Haptics.selectionAsync();
                    void duetApi
                      .compactRun(host, run.id)
                      .then(() => onRefresh())
                      .catch((err) =>
                        onSetActionErr(err instanceof Error ? err.message : "Compact failed"),
                      );
                  }}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.accent }]}>Compact Context</Text>
                </Pressable>
              )}
              {run && (
                <Pressable
                  style={[
                    styles.sheetRow,
                    { borderBottomColor: theme.border, opacity: menuBusy ? 0.5 : 1 },
                  ]}
                  disabled={menuBusy}
                  onPress={() => {
                    onCloseMenu();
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
                              .then(() => onRefresh())
                              .catch((err) =>
                                onSetActionErr(
                                  err instanceof Error ? err.message : "Rewind failed",
                                ),
                              )
                              .finally(() => setMenuBusy(false));
                          },
                        },
                      ],
                    );
                  }}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.warn }]}>Rewind Changes</Text>
                </Pressable>
              )}
              {run && (
                <Pressable
                  style={[
                    styles.sheetRow,
                    { borderBottomColor: theme.border, opacity: menuBusy ? 0.5 : 1 },
                  ]}
                  disabled={menuBusy}
                  onPress={() => {
                    onCloseMenu();
                    if (isRunSettled(run)) {
                      setMenuBusy(true);
                      void duetApi
                        .unarchiveRun(host, run.id)
                        .then(() => onRefresh())
                        .catch((err) =>
                          onSetActionErr(err instanceof Error ? err.message : "Reopen failed"),
                        )
                        .finally(() => setMenuBusy(false));
                    } else {
                      deferModal(onOpenSettleModal);
                    }
                  }}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.ok }]}>
                    {isRunSettled(run) ? "Reopen Thread" : "Settle Thread…"}
                  </Text>
                </Pressable>
              )}
              {run && (
                <Pressable
                  style={styles.sheetRow}
                  onPress={() => {
                    onCloseMenu();
                    onDeleteRun();
                  }}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.err }]}>Delete Thread</Text>
                </Pressable>
              )}
            </View>
          </ScrollView>
        </SheetModal>

        {/* Fullscreen Image Lightbox */}
        <Modal
          visible={Boolean(lightbox)}
          transparent
          animationType="fade"
          onRequestClose={() => setLightbox(null)}
        >
          <View style={styles.lightboxBg}>
            <View style={[styles.lightboxHead, { top: Math.max(12, insets.top + 8) }]}>
              <Text style={styles.lightboxTitle} numberOfLines={1}>
                {lightbox?.name || "Image"}
              </Text>
              <Pressable hitSlop={8} style={styles.lightboxClose} onPress={() => setLightbox(null)}>
                <Text style={styles.lightboxCloseTxt}>Done</Text>
              </Pressable>
            </View>
            {lightbox && (
              <Image source={lightbox.source} style={styles.lightboxImg} resizeMode="contain" />
            )}
          </View>
        </Modal>
      </>
    );
  }),
);

const styles = StyleSheet.create({
  retryBtn: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  sheetRow: {
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetRowTxt: { fontSize: 15, fontWeight: "500" },
  blankWsChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  blankWsTxt: { fontSize: 12, fontWeight: "600" },
  lightboxBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.95)",
    justifyContent: "center",
  },
  lightboxHead: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  lightboxTitle: { color: "#e4e4e7", fontSize: 13.5, fontFamily: MONO_FONT, flex: 1 },
  lightboxClose: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  lightboxCloseTxt: { color: "#ffffff", fontSize: 13, fontWeight: "600" },
  lightboxImg: { width: "100%", height: "78%" },
});
