import * as Haptics from "expo-haptics";
import React, { memo, useEffect, useRef } from "react";
import {
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "./theme";

/** Crisp native-feel tactile press feedback for cards, pills, and icon buttons. */
export function pressStyle(pressed: boolean, scale = 0.97): ViewStyle | undefined {
  if (!pressed) return undefined;
  return {
    opacity: 0.78,
    transform: [{ scale }],
  };
}

/**
 * Defer presenting a second `<Modal>` after dismissing an open `<Modal>`.
 * On iOS, UIKit drops or freezes modal presentation if two modals transition in the same frame.
 */
export function deferModal(fn: () => void): void {
  setTimeout(fn, Platform.OS === "ios" ? 320 : 40);
}

/** Pick crisp dark or white foreground text for a solid hex fill color (e.g. pastel ok/warn badges). */
export function contrastOnFill(hex: string): string {
  const clean = (hex || "").trim().replace(/^#/, "");
  if (clean.length !== 6 && clean.length !== 3) return "#ffffff";
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return "#ffffff";
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.58 ? "#0b0d12" : "#ffffff";
}

/** Smooth native-driver breathing dot for live running / waiting-approval states. */
export const PulseDot = memo(function PulseDot({
  color,
  size = 8,
  active = true,
  style,
}: {
  color: string;
  size?: number;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active) {
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 1100,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: 600,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [active, pulse]);

  const haloScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 2.3],
  });
  const haloOpacity = pulse.interpolate({
    inputRange: [0, 0.55, 1],
    outputRange: [0.55, 0.22, 0],
  });

  return (
    <View
      style={[
        {
          width: size,
          height: size,
          alignItems: "center",
          justifyContent: "center",
        },
        style,
      ]}
    >
      {active && (
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
            opacity: haloOpacity,
            transform: [{ scale: haloScale }],
          }}
        />
      )}
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
});

/** Slim gliding shimmer bar shown while an agent turn is actively thinking/streaming. */
export const ThinkingBar = memo(function ThinkingBar({
  color,
  trackColor,
}: {
  color: string;
  trackColor: string;
}) {
  const slide = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(slide, {
          toValue: 1,
          duration: 1150,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(slide, {
          toValue: 0,
          duration: 1150,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [slide]);

  const { width: winWidth } = useWindowDimensions();
  const barW = Math.min(180, winWidth * 0.44);
  const travel = Math.max(80, winWidth - barW - 32);

  return (
    <View style={[styles.thinkTrack, { backgroundColor: trackColor }]}>
      <Animated.View
        style={[
          styles.thinkThumb,
          {
            width: barW,
            backgroundColor: color,
            transform: [
              {
                translateX: slide.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, travel],
                }),
              },
            ],
          },
        ]}
      />
    </View>
  );
});

/** Subtle pulsing skeleton placeholders while an uncached thread hydrates. */
export const SkeletonThread = memo(function SkeletonThread() {
  const { theme } = useTheme();
  const shimmer = useRef(new Animated.Value(0.42)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmer, {
          toValue: 0.88,
          duration: 750,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(shimmer, {
          toValue: 0.42,
          duration: 750,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [shimmer]);

  return (
    <Animated.View style={[styles.skelWrap, { opacity: shimmer }]}>
      {/* User bubble skeleton */}
      <View style={styles.skelUserRow}>
        <View style={[styles.skelBubble, { backgroundColor: theme.bgElevated, width: "68%" }]} />
      </View>
      {/* Assistant prose lines */}
      <View style={styles.skelBlock}>
        <View style={[styles.skelLine, { backgroundColor: theme.bgElevated, width: "92%" }]} />
        <View style={[styles.skelLine, { backgroundColor: theme.bgElevated, width: "84%" }]} />
        <View style={[styles.skelLine, { backgroundColor: theme.bgElevated, width: "60%" }]} />
      </View>
      {/* Code card skeleton */}
      <View style={[styles.skelCode, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
        <View style={[styles.skelLine, { backgroundColor: theme.bgElevated, width: "42%", height: 10 }]} />
        <View style={[styles.skelLine, { backgroundColor: theme.bgElevated, width: "88%", height: 10 }]} />
        <View style={[styles.skelLine, { backgroundColor: theme.bgElevated, width: "74%", height: 10 }]} />
      </View>
      {/* Second user + assistant turn */}
      <View style={styles.skelUserRow}>
        <View style={[styles.skelBubble, { backgroundColor: theme.bgElevated, width: "52%" }]} />
      </View>
      <View style={styles.skelBlock}>
        <View style={[styles.skelLine, { backgroundColor: theme.bgElevated, width: "86%" }]} />
        <View style={[styles.skelLine, { backgroundColor: theme.bgElevated, width: "70%" }]} />
      </View>
    </Animated.View>
  );
});

/** Native-feel bottom sheet modal with grabber handle and 1:1 swipe-down-to-dismiss. */
export function SheetModal({
  visible,
  onClose,
  children,
  sheetStyle,
  keepKeyboard = false,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  sheetStyle?: StyleProp<ViewStyle>;
  keepKeyboard?: boolean;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const dragY = useRef(new Animated.Value(0)).current;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (visible) {
      if (!keepKeyboard) Keyboard.dismiss();
      dragY.setValue(0);
    }
  }, [visible, keepKeyboard, dragY]);

  const dismiss = () => {
    Animated.timing(dragY, {
      toValue: 320,
      duration: 155,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => {
      onCloseRef.current();
    });
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, gs) => gs.dy > 8 && Math.abs(gs.dy) > Math.abs(gs.dx) * 1.25,
      onPanResponderMove: (_evt, gs) => {
        dragY.setValue(Math.max(0, gs.dy));
      },
      onPanResponderRelease: (_evt, gs) => {
        if (gs.dy > 76 || (gs.dy > 24 && gs.vy > 0.55)) {
          void Haptics.selectionAsync();
          dismiss();
        } else {
          Animated.spring(dragY, {
            toValue: 0,
            useNativeDriver: true,
            damping: 24,
            stiffness: 340,
            mass: 0.65,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(dragY, {
          toValue: 0,
          useNativeDriver: true,
          damping: 24,
          stiffness: 340,
        }).start();
      },
    }),
  ).current;

  const backdropOpacity = dragY.interpolate({
    inputRange: [0, 260],
    outputRange: [1, 0.15],
    extrapolate: "clamp",
  });

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.sheetOverlay}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Animated.View style={[StyleSheet.absoluteFill, styles.sheetBackdrop, { opacity: backdropOpacity }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={dismiss} />
        </Animated.View>
        <Animated.View
          style={[
            styles.sheetCard,
            {
              backgroundColor: theme.bgCard,
              borderColor: theme.borderStrong,
              paddingBottom: Math.max(24, insets.bottom + 12),
              transform: [{ translateY: dragY }],
            },
            sheetStyle,
          ]}
        >
          <View style={styles.grabberZone} {...pan.panHandlers}>
            <View style={[styles.grabberPill, { backgroundColor: theme.borderStrong }]} />
          </View>
          {children}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  thinkTrack: {
    height: 2.5,
    borderRadius: 2,
    overflow: "hidden",
    marginHorizontal: 14,
    marginBottom: 4,
  },
  thinkThumb: {
    height: 2.5,
    borderRadius: 2,
  },
  skelWrap: {
    flex: 1,
    paddingHorizontal: 14,
    paddingTop: 22,
    gap: 18,
  },
  skelUserRow: {
    alignItems: "flex-end",
  },
  skelBubble: {
    height: 38,
    borderRadius: 16,
  },
  skelBlock: {
    gap: 9,
  },
  skelLine: {
    height: 12,
    borderRadius: 6,
  },
  skelCode: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 9,
  },
  sheetOverlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheetBackdrop: {
    backgroundColor: "rgba(0,0,0,0.52)",
  },
  sheetCard: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: 16,
    paddingBottom: 24,
    maxHeight: "82%",
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: -4 },
    elevation: 16,
  },
  grabberZone: {
    alignItems: "center",
    paddingTop: 10,
    paddingBottom: 10,
  },
  grabberPill: {
    width: 38,
    height: 4,
    borderRadius: 2,
  },
});
