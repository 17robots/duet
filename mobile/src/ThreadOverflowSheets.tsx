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
import { useMobileActions, useThreadActions } from "./MobileContexts";
import { isRunSettled } from "./runFilters";
import { MONO_FONT, useTheme } from "./theme";
import type { RunRecord } from "./types";
import { ChipPill, deferModal, SheetActionRow, SheetModal } from "./ui";

const HTML_PREVIEW_PATH_RE = /^\/api\/(?:html|uploads)\/[A-Za-z0-9._-]+$/;
const MAX_HTML_PREVIEW_BYTES = 512 * 1024;
const SNOOZE_CHIPS = [
  { lbl: "30m", mins: 30 },
  { lbl: "2h", mins: 120 },
  { lbl: "Tomorrow", mins: 60 * 16 },
] as const;

export interface ThreadOverflowSheetsHandle {
  openHtmlPreview: (titleText: string, rawUrl: string) => void;
  openLightbox: (source: AuthImageSource, name: string) => void;
}

export interface ThreadOverflowSheetsProps {
  run: RunRecord | null;
  title: string;
  stepCount: number;
  menuOpen: boolean;
  workspaces: string[];
  isParked: boolean;
  isUnread: boolean;
}

export const ThreadOverflowSheets = memo(
  forwardRef<ThreadOverflowSheetsHandle, ThreadOverflowSheetsProps>(function ThreadOverflowSheets(
    { run, title, stepCount, menuOpen, workspaces, isParked, isUnread },
    ref,
  ) {
    const { theme } = useTheme();
    const insets = useSafeAreaInsets();
    const { height: winHeight } = useWindowDimensions();
    const {
      host,
      openPalette,
      startSideChat,
      toggleParkRun,
      moveRunToWorkspace,
      regenerateTitle,
      toggleUnread,
      snoozeRun,
      wakeRun,
      openGuestShare,
      openUsageControls,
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
    const [menuBusy, setMenuBusy] = useState(false);
    const [lightbox, setLightbox] = useState<{ source: AuthImageSource; name: string } | null>(null);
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
      closeMenu();
      setMoveWsExpanded(false);
    }, [closeMenu]);

    const runAction = (fn: () => void, deferred = false) => {
      handleCloseMenu();
      if (deferred) deferModal(fn);
      else fn();
    };

    const snoozedActive = Boolean(run?.snoozed_until && run.snoozed_until > Date.now());
    const settled = run ? isRunSettled(run) : false;

    return (
      <>
        {/* In-App HTML Preview Sheet */}
        <Modal
          visible={!!htmlPreview}
          transparent
          animationType="slide"
          onRequestClose={closeHtmlPreview}
        >
          <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: Math.max(12, insets.top + 8) }}>
            <View style={[styles.htmlHead, { borderBottomColor: theme.border }]}>
              <Text style={{ flex: 1, fontSize: 14, fontWeight: "600", color: theme.text }} numberOfLines={1}>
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
                style={[styles.retryBtn, { borderColor: theme.accent, backgroundColor: theme.accent }]}
                onPress={() => {
                  if (htmlPreview?.url) void openSafeExternalUrl(htmlPreview.url, host.activeUrl);
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: theme.accentText }}>
                  Browser ↗
                </Text>
              </Pressable>
              <Pressable hitSlop={8} onPress={closeHtmlPreview}>
                <Text style={{ fontSize: 16, color: theme.textMuted, paddingHorizontal: 6 }}>✕</Text>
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
                      style={{ width: "100%", height: Math.max(360, winHeight * 0.65), borderRadius: 10 }}
                      resizeMode="contain"
                    />
                  ) : (
                    <Text style={{ color: theme.textMuted }}>Could not load rendered image.</Text>
                  );
                })()
              ) : htmlPreview?.viewMode === "source" ? (
                <Text selectable style={{ fontFamily: MONO_FONT, fontSize: 11.5, color: theme.textSoft }}>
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
              <SheetActionRow variant="list" label="Refresh Thread" onPress={() => runAction(syncRun)} />
              <SheetActionRow
                variant="list"
                tone="accent"
                label="Command Palette ⌘K"
                onPress={() => runAction(openPalette, true)}
              />
              {run && (
                <>
                  <SheetActionRow
                    variant="list"
                    tone="accent"
                    label="Start Side Chat ↳"
                    onPress={() => runAction(() => startSideChat(run))}
                  />
                  <SheetActionRow
                    variant="list"
                    label={isParked ? "Unpark Thread" : "Park Thread (Hide from Strip)"}
                    onPress={() => runAction(() => toggleParkRun(run.id))}
                  />
                  <SheetActionRow
                    variant="list"
                    label="Snooze / Rate-Limit Auto-Resume…"
                    onPress={() => runAction(openSnoozeModal, true)}
                  />
                  <SheetActionRow
                    variant="list"
                    label={run.pinned ? "Unpin Thread" : "Pin Thread 📌"}
                    onPress={() => runAction(togglePin)}
                  />
                  <SheetActionRow
                    variant="list"
                    label="Rename Thread"
                    onPress={() => runAction(openRenameModal, true)}
                  />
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
                  <SheetActionRow
                    variant="list"
                    label="Delegate Subagent…"
                    onPress={() => runAction(openDelegateModal, true)}
                  />
                  <SheetActionRow
                    variant="list"
                    label="Blackboard & Memory"
                    onPress={() => runAction(openBoardModal, true)}
                  />
                  <SheetActionRow
                    variant="list"
                    tone="accent"
                    label="Context, Tokens & Compact…"
                    onPress={() => runAction(openContextModal, true)}
                  />
                  <SheetActionRow
                    variant="list"
                    label="Run Project Verify ✓"
                    onPress={() => runAction(runVerify)}
                  />
                  <SheetActionRow
                    variant="list"
                    label="Fork Thread"
                    onPress={() => runAction(forkThread)}
                  />
                  <SheetActionRow
                    variant="list"
                    label="Export Markdown (.md)"
                    onPress={() => runAction(exportMarkdown)}
                  />
                  <SheetActionRow
                    variant="list"
                    label="Hand Off to Remote…"
                    onPress={() => runAction(openHandoffModal, true)}
                  />
                  {workspaces.length > 1 && (
                    <View style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border }}>
                      <SheetActionRow
                        variant="list"
                        last
                        haptic
                        label={`Move to Workspace ${moveWsExpanded ? "▾" : "›"}`}
                        onPress={() => setMoveWsExpanded((v) => !v)}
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
                                style={!current ? { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong } : undefined}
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
                    label="Regenerate Title ✨"
                    onPress={() => runAction(() => void regenerateTitle(run.id))}
                  />
                  <SheetActionRow
                    variant="list"
                    label={isUnread ? "Mark Read" : "Mark Unread"}
                    onPress={() => runAction(() => toggleUnread(run.id))}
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
                      SNOOZE_CHIPS.map((s) => (
                        <ChipPill
                          key={s.lbl}
                          label={s.lbl}
                          active
                          tone="neutral"
                          onPress={() => runAction(() => void snoozeRun(run.id, s.mins))}
                        />
                      ))
                    )}
                  </View>
                  <SheetActionRow
                    variant="list"
                    tone="accent"
                    label="Guest Share Link ›"
                    onPress={() => runAction(() => openGuestShare(run.id, title))}
                  />
                </>
              )}
              <SheetActionRow
                variant="list"
                label="Usage & Quotas ›"
                onPress={() => runAction(openUsageControls)}
              />
              {run && (
                <>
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
                          setActionErr(err instanceof Error ? err.message : "Vault archive failed"),
                        );
                    }}
                  />
                  <SheetActionRow
                    variant="list"
                    tone="accent"
                    haptic
                    label="Compact Context"
                    onPress={() => {
                      handleCloseMenu();
                      void duetApi
                        .compactRun(host, run.id)
                        .then(() => refreshThread())
                        .catch((err) =>
                          setActionErr(err instanceof Error ? err.message : "Compact failed"),
                        );
                    }}
                  />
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
                                  setActionErr(err instanceof Error ? err.message : "Rewind failed"),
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
                    tone="ok"
                    disabled={menuBusy}
                    label={settled ? "Reopen Thread" : "Settle Thread…"}
                    onPress={() => {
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
                  />
                  <SheetActionRow
                    variant="list"
                    tone="err"
                    last
                    label="Delete Thread"
                    onPress={() => runAction(deleteRun)}
                  />
                </>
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
  moveWsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 7, paddingHorizontal: 16, paddingBottom: 14 },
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
  lightboxBg: { flex: 1, backgroundColor: "rgba(0,0,0,0.95)", justifyContent: "center" },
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
  lightboxClose: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.14)" },
  lightboxCloseTxt: { color: "#ffffff", fontSize: 13, fontWeight: "600" },
  lightboxImg: { width: "100%", height: "78%" },
});
