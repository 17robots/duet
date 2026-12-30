import * as Haptics from "expo-haptics";
import React, { memo, useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { resolveSwipeRowGesture } from "./mobileNavHelpers";
import { contrastOnFill } from "./ui";

export interface SwipeRowActionConfig {
  label: string;
  color: string;
  textColor?: string;
  onTrigger: () => void;
}

export interface SwipeableRowProps {
  /** Action triggered by swiping LEFT (revealed on the right edge, e.g. Settle / Close). */
  leftAction?: SwipeRowActionConfig;
  /** Action triggered by swiping RIGHT (revealed on the left edge, e.g. Approve / Snooze). */
  rightAction?: SwipeRowActionConfig;
  disabled?: boolean;
  borderRadius?: number;
  containerStyle?: StyleProp<ViewStyle>;
  onSwipeStart?: () => void;
  children: React.ReactNode;
}

const MAX_DRAG = 112;
const DETENT_THRESHOLD = 64;

/**
 * Lightweight, zero-conflict horizontal swipe row for vertical lists (Tab Switcher & Drawer).
 * Only claims clear horizontal drags in enabled directions so vertical scrolling and taps stay crisp.
 */
export const SwipeableRow = memo(function SwipeableRow({
  leftAction,
  rightAction,
  disabled = false,
  borderRadius = 10,
  containerStyle,
  onSwipeStart,
  children,
}: SwipeableRowProps) {
  const translateX = useRef(new Animated.Value(0)).current;
  const [activeSide, setActiveSide] = useState<"left" | "right" | null>(null);
  const [ready, setReady] = useState(false);

  const leftRef = useRef(leftAction);
  leftRef.current = leftAction;
  const rightRef = useRef(rightAction);
  rightRef.current = rightAction;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onSwipeStartRef = useRef(onSwipeStart);
  onSwipeStartRef.current = onSwipeStart;

  const sideRef = useRef<"left" | "right" | null>(null);
  const readyRef = useRef(false);

  const setSide = (next: "left" | "right" | null) => {
    if (sideRef.current !== next) {
      sideRef.current = next;
      setActiveSide(next);
    }
  };
  const setDetentReady = (next: boolean) => {
    if (readyRef.current !== next) {
      readyRef.current = next;
      setReady(next);
      if (next) void Haptics.selectionAsync();
    }
  };

  const snapBack = () => {
    Animated.spring(translateX, {
      toValue: 0,
      useNativeDriver: true,
      damping: 24,
      stiffness: 360,
      mass: 0.55,
    }).start(() => {
      setSide(null);
      setDetentReady(false);
    });
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, gs) => {
        if (disabledRef.current) return false;
        const absX = Math.abs(gs.dx);
        const absY = Math.abs(gs.dy);
        if (absX < 18 || absX <= absY * 1.6) return false;
        if (gs.dx < 0 && !leftRef.current) return false;
        if (gs.dx > 0 && !rightRef.current) return false;
        return true;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        onSwipeStartRef.current?.();
      },
      onPanResponderMove: (_evt, gs) => {
        const allowL = Boolean(leftRef.current);
        const allowR = Boolean(rightRef.current);
        let dx = gs.dx;
        if (dx < 0 && !allowL) dx = 0;
        if (dx > 0 && !allowR) dx = 0;
        // Soft resistance beyond MAX_DRAG
        const clamped =
          Math.abs(dx) <= MAX_DRAG
            ? dx
            : Math.sign(dx) * (MAX_DRAG + (Math.abs(dx) - MAX_DRAG) * 0.2);
        translateX.setValue(clamped);
        if (clamped < -4) {
          setSide("left");
          setDetentReady(clamped <= -DETENT_THRESHOLD);
        } else if (clamped > 4) {
          setSide("right");
          setDetentReady(clamped >= DETENT_THRESHOLD);
        } else {
          setSide(null);
          setDetentReady(false);
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        const res = resolveSwipeRowGesture({
          dx: gs.dx,
          dy: gs.dy,
          vx: gs.vx,
          allowLeft: Boolean(leftRef.current),
          allowRight: Boolean(rightRef.current),
        });
        if (res === "left" && leftRef.current) {
          if (!readyRef.current) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          const fn = leftRef.current.onTrigger;
          snapBack();
          fn();
        } else if (res === "right" && rightRef.current) {
          if (!readyRef.current) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          const fn = rightRef.current.onTrigger;
          snapBack();
          fn();
        } else {
          snapBack();
        }
      },
      onPanResponderTerminate: () => {
        snapBack();
      },
    }),
  ).current;

  const activeCfg = activeSide === "left" ? leftAction : activeSide === "right" ? rightAction : null;
  const fgColor = activeCfg ? activeCfg.textColor ?? contrastOnFill(activeCfg.color) : "#fff";

  const hasAnyAction = Boolean(leftAction || rightAction);
  const panProps = !disabled && hasAnyAction ? pan.panHandlers : {};

  return (
    <View style={[styles.wrap, { borderRadius }, containerStyle]}>
      {activeCfg && (
        <View
          pointerEvents="none"
          style={[
            styles.bgLayer,
            {
              borderRadius,
              backgroundColor: activeCfg.color,
              justifyContent: activeSide === "left" ? "flex-end" : "flex-start",
              opacity: ready ? 1 : 0.72,
            },
          ]}
        >
          <Text style={[styles.actionTxt, { color: fgColor }]} numberOfLines={1}>
            {activeCfg.label}
          </Text>
        </View>
      )}
      <Animated.View style={{ transform: [{ translateX }] }} {...panProps}>
        {children}
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    position: "relative",
    overflow: "hidden",
  },
  bgLayer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
  },
  actionTxt: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.1,
  },
});
