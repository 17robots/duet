import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Keyboard,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  computeDockSlotModes,
  resolveDockGesture,
  type DockSurface,
} from "./mobileNavHelpers";
import { MONO_FONT, useTheme } from "./theme";
import { contrastOnFill, pressStyle, PulseDot } from "./ui";

const EXPANDED_CONTENT_HEIGHT = 56;
const COLLAPSED_GRABBER_HEIGHT = 12;

export interface MobileBottomDockProps {
  visible: boolean;
  hideOnKeyboard?: boolean;
  /** True while scrolling down to read: smoothly collapses to a thin interactive grabber strip. */
  scrollCollapsed?: boolean;
  surface?: DockSurface;
  bottomInset: number;
  activeWorkspace: string;
  tabBadgeText: string;
  hasSiblingActivity?: boolean;
  waitingCount: number;
  hasRun: boolean;
  liveSubCount?: number;
  canGlide?: boolean;
  prevTabLabel?: string | null;
  nextTabLabel?: string | null;
  onGlideTab?: (delta: -1 | 1) => void;
  onDockDragX?: (dx: number) => void;
  onDockDragCancel?: () => void;
  onRevealDock?: () => void;
  onOpenTabSwitcher: () => void;
  /** Optional double-tap on Tabs to bounce straight to the previously visited thread/pane. */
  canPingPong?: boolean;
  onPingPongLast?: () => void;
  onOpenOverview: () => void;
  onJumpNextWaiting: () => void;
  onGoHome: () => void;
  onToggleHomeViewMode: () => void;
  onQuickTerminal?: () => void;
  onNewThread: () => void;
  onOpenNewMenu: () => void;
  onOpenTools: () => void;
  onOpenPalette: () => void;
  onOpenDrawer: () => void;
}

interface DockSwipePeekState {
  dir: -1 | 1;
  label: string;
  ready: boolean;
}

/**
 * Calm, borderless thumb-zone bottom dock with native-feel Safari/Arc gestures:
 * - Swipe left/right directly on the dock -> glide adjacent tab/pane with live neighbor-peek pill & haptic detent
 * - Swipe up on the dock -> open bottom Tab & Workspace Switcher sheet
 * - Auto-collapses smoothly to a thin grabber strip while scrolling down to read
 * - Smoothly collapses to 0 height when the keyboard or terminal drawer opens
 * - Consistent 5-slot thumb layout everywhere:
 *   - Slot 1: Tabs (tap Switcher, double-tap Alt-Tab ping-pong, long-press Overview)
 *   - Slot 2: Amber `Next →` when waiting (long-press Home), else `Home` (long-press flip Board ↔ Row) or `Row` / `Board` when on Home
 *   - Slot 3: `+ New` (long-press New/Side/Tool menu)
 *   - Slot 4: `Tools` (Terminal drawer + pane, Diff, Files, Preview, Screen, Devices, Thread Info; long-press Quick Terminal)
 *   - Slot 5: `Jump` (Command Palette; long-press Navigation Drawer)
 */
export const MobileBottomDock = memo(function MobileBottomDock({
  visible,
  hideOnKeyboard = false,
  scrollCollapsed = false,
  surface,
  bottomInset,
  activeWorkspace,
  tabBadgeText,
  hasSiblingActivity = false,
  waitingCount,
  hasRun,
  liveSubCount = 0,
  canGlide = false,
  prevTabLabel = null,
  nextTabLabel = null,
  onGlideTab,
  onDockDragX,
  onDockDragCancel,
  onRevealDock,
  onOpenTabSwitcher,
  canPingPong = false,
  onPingPongLast,
  onOpenOverview,
  onJumpNextWaiting,
  onGoHome,
  onToggleHomeViewMode,
  onQuickTerminal,
  onNewThread,
  onOpenNewMenu,
  onOpenTools,
  onOpenPalette,
  onOpenDrawer,
}: MobileBottomDockProps) {
  const { theme } = useTheme();
  const [kbOpen, setKbOpen] = useState(false);
  const [swipePeek, setSwipePeek] = useState<DockSwipePeekState | null>(null);

  useEffect(() => {
    if (!hideOnKeyboard) {
      setKbOpen(false);
      return;
    }
    const onShow = () => setKbOpen(true);
    const onHide = () => setKbOpen(false);
    const subs = [
      Keyboard.addListener("keyboardDidShow", onShow),
      Keyboard.addListener("keyboardDidHide", onHide),
      ...(Platform.OS === "ios"
        ? [
            Keyboard.addListener("keyboardWillShow", onShow),
            Keyboard.addListener("keyboardWillHide", onHide),
          ]
        : []),
    ];
    return () => {
      for (const s of subs) s.remove();
    };
  }, [hideOnKeyboard]);

  const effectivelyVisible = visible && !(hideOnKeyboard && kbOpen);
  const safeBottom = Math.max(4, bottomInset);
  const targetHeight = !effectivelyVisible
    ? 0
    : (scrollCollapsed ? COLLAPSED_GRABBER_HEIGHT : EXPANDED_CONTENT_HEIGHT) + safeBottom;

  const heightAnim = useRef(new Animated.Value(targetHeight)).current;
  const contentAnim = useRef(
    new Animated.Value(effectivelyVisible && !scrollCollapsed ? 1 : 0),
  ).current;
  const dockOpacityAnim = useRef(new Animated.Value(effectivelyVisible ? 1 : 0)).current;
  const dragShiftX = useRef(new Animated.Value(0)).current;
  const peekAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const duration = !effectivelyVisible ? 150 : scrollCollapsed ? 175 : 205;
    Animated.parallel([
      Animated.timing(heightAnim, {
        toValue: targetHeight,
        duration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(contentAnim, {
        toValue: effectivelyVisible && !scrollCollapsed ? 1 : 0,
        duration: scrollCollapsed ? 140 : 190,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(dockOpacityAnim, {
        toValue: effectivelyVisible ? 1 : 0,
        duration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      }),
    ]).start();
  }, [effectivelyVisible, scrollCollapsed, targetHeight, heightAnim, contentAnim, dockOpacityAnim]);

  useEffect(() => {
    Animated.spring(peekAnim, {
      toValue: swipePeek ? 1 : 0,
      useNativeDriver: true,
      damping: 22,
      stiffness: 360,
      mass: 0.55,
    }).start();
  }, [Boolean(swipePeek), peekAnim]);

  // Keep gesture callbacks & labels fresh without recreating PanResponder
  const canGlideRef = useRef(canGlide);
  canGlideRef.current = canGlide;
  const prevLabelRef = useRef(prevTabLabel);
  prevLabelRef.current = prevTabLabel;
  const nextLabelRef = useRef(nextTabLabel);
  nextLabelRef.current = nextTabLabel;
  const onGlideTabRef = useRef(onGlideTab);
  onGlideTabRef.current = onGlideTab;
  const onDockDragXRef = useRef(onDockDragX);
  onDockDragXRef.current = onDockDragX;
  const onDockDragCancelRef = useRef(onDockDragCancel);
  onDockDragCancelRef.current = onDockDragCancel;
  const onOpenTabSwitcherRef = useRef(onOpenTabSwitcher);
  onOpenTabSwitcherRef.current = onOpenTabSwitcher;
  const onRevealDockRef = useRef(onRevealDock);
  onRevealDockRef.current = onRevealDock;
  const tabsTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTabsTapAtRef = useRef(0);
  useEffect(() => {
    return () => {
      if (tabsTapTimerRef.current) clearTimeout(tabsTapTimerRef.current);
    };
  }, []);
  const hDetentRef = useRef(false);
  const upDetentRef = useRef(false);
  const swipePeekRef = useRef<DockSwipePeekState | null>(null);

  const updatePeek = (next: DockSwipePeekState | null) => {
    const prev = swipePeekRef.current;
    if (
      prev?.dir === next?.dir &&
      prev?.label === next?.label &&
      prev?.ready === next?.ready
    ) {
      return;
    }
    swipePeekRef.current = next;
    setSwipePeek(next);
  };

  const dockPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, gs) =>
        Math.abs(gs.dx) > 10 || gs.dy < -10,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        hDetentRef.current = false;
        upDetentRef.current = false;
      },
      onPanResponderMove: (_evt, gs) => {
        const absX = Math.abs(gs.dx);
        const absY = Math.abs(gs.dy);
        if (absX > absY * 1.15) {
          const allow = canGlideRef.current;
          const clampedShift = Math.max(-14, Math.min(14, gs.dx * (allow ? 0.22 : 0.08)));
          dragShiftX.setValue(clampedShift);
          onDockDragXRef.current?.(allow ? gs.dx * 0.65 : gs.dx * 0.18);
          if (allow && absX >= 14) {
            const dir: -1 | 1 = gs.dx > 0 ? -1 : 1;
            const label = dir < 0 ? prevLabelRef.current : nextLabelRef.current;
            const ready = absX >= 30;
            if (label) {
              updatePeek({ dir, label, ready });
            }
          } else {
            updatePeek(null);
          }
          if (allow && absX >= 30 && !hDetentRef.current) {
            hDetentRef.current = true;
            void Haptics.selectionAsync();
          } else if (absX < 20) {
            hDetentRef.current = false;
          }
        } else if (gs.dy < -12 && absY > absX * 1.15) {
          dragShiftX.setValue(0);
          updatePeek(null);
          if (gs.dy <= -24 && !upDetentRef.current) {
            upDetentRef.current = true;
            void Haptics.selectionAsync();
          }
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        updatePeek(null);
        Animated.spring(dragShiftX, {
          toValue: 0,
          useNativeDriver: false,
          damping: 22,
          stiffness: 340,
          mass: 0.6,
        }).start();
        const res = resolveDockGesture({
          dx: gs.dx,
          dy: gs.dy,
          vx: gs.vx,
          vy: gs.vy,
          canGlide: canGlideRef.current,
        });
        if (res.action === "open_switcher") {
          onDockDragCancelRef.current?.();
          onRevealDockRef.current?.();
          if (!upDetentRef.current) void Haptics.selectionAsync();
          onOpenTabSwitcherRef.current();
        } else if (res.action === "glide_tab") {
          if (!hDetentRef.current) void Haptics.selectionAsync();
          onGlideTabRef.current?.(res.delta);
        } else {
          onDockDragCancelRef.current?.();
        }
        hDetentRef.current = false;
        upDetentRef.current = false;
      },
      onPanResponderTerminate: () => {
        updatePeek(null);
        Animated.spring(dragShiftX, {
          toValue: 0,
          useNativeDriver: false,
          damping: 22,
          stiffness: 340,
          mass: 0.6,
        }).start();
        onDockDragCancelRef.current?.();
        hDetentRef.current = false;
        upDetentRef.current = false;
      },
    }),
  ).current;

  const resolvedSurface: DockSurface = surface ?? (hasRun ? "thread" : "blank");
  const slotModes = computeDockSlotModes({
    surface: resolvedSurface,
    activeWorkspace,
  });

  const wsShort = activeWorkspace === "home" ? "Home" : activeWorkspace;

  return (
    <View style={styles.root}>
      {/* Floating Neighbor-Peek Pill during horizontal dock swipe */}
      {swipePeek && effectivelyVisible && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.peekWrap,
            {
              opacity: peekAnim,
              transform: [
                {
                  translateY: peekAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [8, 0],
                  }),
                },
                {
                  scale: peekAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.92, 1],
                  }),
                },
              ],
            },
          ]}
        >
          <View
            style={[
              styles.peekPill,
              {
                backgroundColor: swipePeek.ready ? theme.accent : theme.bgElevated,
                borderColor: swipePeek.ready ? theme.accent : theme.borderStrong,
              },
            ]}
          >
            <Text
              style={[
                styles.peekTxt,
                { color: swipePeek.ready ? contrastOnFill(theme.accent) : theme.text },
              ]}
              numberOfLines={1}
            >
              {swipePeek.dir < 0 ? `‹ ${swipePeek.label}` : `${swipePeek.label} ›`}
            </Text>
          </View>
        </Animated.View>
      )}

      <Animated.View
        pointerEvents={effectivelyVisible ? "auto" : "none"}
        style={[
          styles.outer,
          {
            height: heightAnim,
            opacity: dockOpacityAnim,
            backgroundColor: theme.bg,
            borderTopColor: theme.border,
            borderTopWidth: effectivelyVisible ? StyleSheet.hairlineWidth : 0,
            paddingBottom: effectivelyVisible ? safeBottom : 0,
          },
        ]}
        {...dockPan.panHandlers}
      >
        {/* Subtle swipe/pull grabber bar (tappable when scroll-collapsed to reveal full dock) */}
        <Pressable
          onPress={() => {
            if (scrollCollapsed) {
              void Haptics.selectionAsync();
              onRevealDock?.();
            } else {
              void Haptics.selectionAsync();
              onOpenTabSwitcher();
            }
          }}
          hitSlop={{ top: 8, bottom: 8, left: 48, right: 48 }}
          accessibilityRole="button"
          accessibilityLabel={
            scrollCollapsed
              ? "Reveal bottom navigation dock"
              : "Swipe up or tap for tab and workspace switcher"
          }
          style={styles.grabberZone}
        >
          <View style={[styles.grabberPill, { backgroundColor: theme.textDim }]} />
          {scrollCollapsed && waitingCount > 0 && (
            <View style={styles.collapsedWarnBadge}>
              <PulseDot color={theme.warn} size={5} active />
            </View>
          )}
        </Pressable>

        {/* Main 5-slot borderless thumb row */}
        <Animated.View
          pointerEvents={effectivelyVisible && !scrollCollapsed ? "auto" : "none"}
          style={[
            styles.dockRow,
            {
              opacity: contentAnim,
              transform: [
                { translateX: dragShiftX },
                {
                  translateY: contentAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [10, 0],
                  }),
                },
              ],
            },
          ]}
        >
          {/* 1. Tabs / Workspace Switcher (Double-tap: Alt-Tab ping-pong to last thread/pane) */}
          <Pressable
            style={({ pressed }) => [styles.dockBtn, pressStyle(pressed, 0.92)]}
            accessibilityRole="button"
            accessibilityLabel={`Open tabs and workspaces (${tabBadgeText})`}
            onPress={() => {
              if (!onPingPongLast || !canPingPong) {
                void Haptics.selectionAsync();
                onOpenTabSwitcher();
                return;
              }
              const now = Date.now();
              if (now - lastTabsTapAtRef.current < 240) {
                if (tabsTapTimerRef.current) {
                  clearTimeout(tabsTapTimerRef.current);
                  tabsTapTimerRef.current = null;
                }
                lastTabsTapAtRef.current = 0;
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onPingPongLast();
                return;
              }
              lastTabsTapAtRef.current = now;
              if (tabsTapTimerRef.current) clearTimeout(tabsTapTimerRef.current);
              tabsTapTimerRef.current = setTimeout(() => {
                tabsTapTimerRef.current = null;
                void Haptics.selectionAsync();
                onOpenTabSwitcher();
              }, 210);
            }}
            onLongPress={() => {
              if (tabsTapTimerRef.current) {
                clearTimeout(tabsTapTimerRef.current);
                tabsTapTimerRef.current = null;
              }
              lastTabsTapAtRef.current = 0;
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onOpenOverview();
            }}
          >
            <View style={styles.dockTopRow}>
              {hasSiblingActivity ? (
                <PulseDot color={theme.accent} size={5.5} active />
              ) : (
                <Text style={[styles.dockGlyph, { color: theme.textSoft }]}>◫</Text>
              )}
              <Text style={[styles.dockMonoCount, { color: theme.text }]} numberOfLines={1}>
                {tabBadgeText}
              </Text>
            </View>
            <Text style={[styles.dockLabel, { color: theme.textMuted }]} numberOfLines={1}>
              {wsShort}
            </Text>
          </Pressable>

          {/* 2. Next Waiting (amber ONLY when urgent) OR Home / Board ↔ Row */}
          {waitingCount > 0 ? (
            <Pressable
              style={({ pressed }) => [
                styles.dockBtn,
                styles.signalPill,
                { borderColor: theme.warn, backgroundColor: theme.warnBg },
                pressStyle(pressed, 0.92),
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Jump to next waiting thread (${waitingCount} waiting). Long press for Home.`}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onJumpNextWaiting();
              }}
              onLongPress={() => {
                void Haptics.selectionAsync();
                onGoHome();
              }}
            >
              <View style={styles.dockTopRow}>
                <PulseDot color={theme.warn} size={5.5} active />
                <Text style={[styles.dockMonoCount, { color: theme.warn }]}>{waitingCount}</Text>
              </View>
              <Text
                style={[styles.dockLabel, { color: theme.warn, fontWeight: "700" }]}
                numberOfLines={1}
              >
                Next →
              </Text>
            </Pressable>
          ) : slotModes.leftMidKind === "row" ? (
            <Pressable
              style={({ pressed }) => [styles.dockBtn, pressStyle(pressed, 0.92)]}
              accessibilityRole="button"
              accessibilityLabel="Switch Home to Row view (long press for Overview)"
              onPress={() => {
                void Haptics.selectionAsync();
                onToggleHomeViewMode();
              }}
              onLongPress={() => {
                void Haptics.selectionAsync();
                onOpenOverview();
              }}
            >
              <Text style={[styles.dockGlyph, { color: theme.textSoft }]}>▤</Text>
              <Text style={[styles.dockLabel, { color: theme.textMuted }]} numberOfLines={1}>
                Row
              </Text>
            </Pressable>
          ) : slotModes.leftMidKind === "board" ? (
            <Pressable
              style={({ pressed }) => [styles.dockBtn, pressStyle(pressed, 0.92)]}
              accessibilityRole="button"
              accessibilityLabel="Switch Home to Board view (long press for Overview)"
              onPress={() => {
                void Haptics.selectionAsync();
                onToggleHomeViewMode();
              }}
              onLongPress={() => {
                void Haptics.selectionAsync();
                onOpenOverview();
              }}
            >
              <Text style={[styles.dockGlyph, { color: theme.textSoft }]}>⊞</Text>
              <Text style={[styles.dockLabel, { color: theme.textMuted }]} numberOfLines={1}>
                Board
              </Text>
            </Pressable>
          ) : (
            <Pressable
              style={({ pressed }) => [styles.dockBtn, pressStyle(pressed, 0.92)]}
              accessibilityRole="button"
              accessibilityLabel="Go to Home (long press to switch Board and Row)"
              onPress={() => {
                void Haptics.selectionAsync();
                onGoHome();
              }}
              onLongPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onToggleHomeViewMode();
              }}
            >
              <Text style={[styles.dockGlyph, { color: theme.textSoft }]}>⌂</Text>
              <Text style={[styles.dockLabel, { color: theme.textMuted }]} numberOfLines={1}>
                Home
              </Text>
            </Pressable>
          )}

          {/* 3. Center Slot: Calm tonal + New (long press for Side Chat / Tools menu) */}
          <Pressable
            style={({ pressed }) => [
              styles.centerPill,
              { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
              pressStyle(pressed, 0.93),
            ]}
            accessibilityRole="button"
            accessibilityLabel="New thread (long press for side chat or tools)"
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onNewThread();
            }}
            onLongPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              onOpenNewMenu();
            }}
          >
            <Text style={[styles.centerPlus, { color: theme.accent }]}>+</Text>
            <Text style={[styles.centerTxt, { color: theme.accent }]} numberOfLines={1}>
              New
            </Text>
          </Pressable>

          {/* 4. Tools (Terminal, Diff, Files, Preview, Screen, Devices + Thread Info) */}
          <Pressable
            style={({ pressed }) => [styles.dockBtn, pressStyle(pressed, 0.92)]}
            accessibilityRole="button"
            accessibilityLabel="Open tools (long press for quick terminal)"
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenTools();
            }}
            onLongPress={() => {
              if (!onQuickTerminal) return;
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onQuickTerminal();
            }}
          >
            <View style={styles.dockTopRow}>
              <Text style={[styles.dockGlyph, { color: theme.textSoft }]}>⌘</Text>
              {liveSubCount > 0 && <PulseDot color={theme.accent} size={5} active />}
            </View>
            <Text style={[styles.dockLabel, { color: theme.textMuted }]} numberOfLines={1}>
              Tools
            </Text>
          </Pressable>

          {/* 5. Quick Command Palette (Mod+K) — Long-press opens Drawer */}
          <Pressable
            style={({ pressed }) => [styles.dockBtn, pressStyle(pressed, 0.92)]}
            accessibilityRole="button"
            accessibilityLabel="Command palette and search (long press for drawer)"
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenPalette();
            }}
            onLongPress={() => {
              void Haptics.selectionAsync();
              onOpenDrawer();
            }}
          >
            <Text style={[styles.dockGlyph, { color: theme.textSoft }]}>⌕</Text>
            <Text style={[styles.dockLabel, { color: theme.textMuted }]} numberOfLines={1}>
              Jump
            </Text>
          </Pressable>
        </Animated.View>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    position: "relative",
  },
  peekWrap: {
    position: "absolute",
    left: 16,
    right: 16,
    top: -38,
    alignItems: "center",
    zIndex: 30,
  },
  peekPill: {
    maxWidth: "82%",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
  },
  peekTxt: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: -0.1,
  },
  outer: {
    overflow: "hidden",
    paddingHorizontal: 8,
  },
  grabberZone: {
    height: COLLAPSED_GRABBER_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  grabberPill: {
    width: 28,
    height: 3,
    borderRadius: 2,
    opacity: 0.35,
  },
  collapsedWarnBadge: {
    alignItems: "center",
    justifyContent: "center",
  },
  dockRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: EXPANDED_CONTENT_HEIGHT - COLLAPSED_GRABBER_HEIGHT,
  },
  dockBtn: {
    flex: 1,
    minWidth: 0,
    height: 42,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
    gap: 1.5,
  },
  signalPill: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  dockTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3.5,
    height: 15,
  },
  dockGlyph: {
    fontSize: 13.5,
    fontWeight: "600",
    lineHeight: 15,
  },
  dockMonoCount: {
    fontSize: 11.5,
    fontWeight: "700",
    fontFamily: MONO_FONT,
    lineHeight: 14,
  },
  dockLabel: {
    fontSize: 10,
    fontWeight: "600",
    letterSpacing: 0.1,
  },
  centerPill: {
    flex: 1.05,
    height: 38,
    borderRadius: 11,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingHorizontal: 8,
  },
  centerPlus: {
    fontSize: 16,
    fontWeight: "700",
    lineHeight: 18,
  },
  centerTxt: {
    fontSize: 12,
    fontWeight: "700",
  },
});
