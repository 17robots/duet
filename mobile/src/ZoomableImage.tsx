import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useRef, useState } from "react";
import {
  Animated,
  Image,
  PanResponder,
  StyleSheet,
  useWindowDimensions,
  View,
  type ImageSourcePropType,
} from "react-native";

export interface ZoomableImageProps {
  source: ImageSourcePropType;
  maxScale?: number;
  height?: number;
  onSwipeDismiss?: () => void;
  onScaleChange?: (scale: number) => void;
}

function touchDist(touches: ReadonlyArray<{ pageX: number; pageY: number }>): number {
  if (touches.length < 2) return 0;
  const dx = touches[0].pageX - touches[1].pageX;
  const dy = touches[0].pageY - touches[1].pageY;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Zero-dependency pinch-to-zoom, double-tap-to-zoom, pan-when-zoomed,
 * and swipe-down-to-dismiss image viewer for lightboxes & HTML visual renders.
 */
export const ZoomableImage = memo(function ZoomableImage({
  source,
  maxScale = 4,
  height,
  onSwipeDismiss,
  onScaleChange,
}: ZoomableImageProps) {
  const { width: winW, height: winH } = useWindowDimensions();
  const boxH = height ?? Math.round(winH * 0.78);

  const scaleAnim = useRef(new Animated.Value(1)).current;
  const txAnim = useRef(new Animated.Value(0)).current;
  const tyAnim = useRef(new Animated.Value(0)).current;

  const scaleRef = useRef(1);
  const txRef = useRef(0);
  const tyRef = useRef(0);
  const pinchStartDistRef = useRef(0);
  const pinchStartScaleRef = useRef(1);
  const panStartTxRef = useRef(0);
  const panStartTyRef = useRef(0);
  const panBaseDxRef = useRef(0);
  const panBaseDyRef = useRef(0);
  const wasPinchingRef = useRef(false);
  const lastTapAtRef = useRef(0);
  const didMoveRef = useRef(false);
  const [zoomed, setZoomed] = useState(false);

  const onSwipeDismissRef = useRef(onSwipeDismiss);
  onSwipeDismissRef.current = onSwipeDismiss;
  const onScaleChangeRef = useRef(onScaleChange);
  onScaleChangeRef.current = onScaleChange;
  const maxScaleRef = useRef(maxScale);
  maxScaleRef.current = maxScale;
  const winWRef = useRef(winW);
  winWRef.current = winW;
  const boxHRef = useRef(boxH);
  boxHRef.current = boxH;

  const clampPan = useCallback((nx: number, ny: number, sc: number) => {
    const maxX = Math.max(0, ((sc - 1) * winWRef.current) / 2);
    const maxY = Math.max(0, ((sc - 1) * boxHRef.current) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, nx)),
      y: Math.max(-maxY, Math.min(maxY, ny)),
    };
  }, []);

  const animateTo = useCallback(
    (nextScale: number, nextX: number, nextY: number) => {
      scaleRef.current = nextScale;
      txRef.current = nextX;
      tyRef.current = nextY;
      setZoomed(nextScale > 1.05);
      onScaleChangeRef.current?.(nextScale);
      Animated.parallel([
        Animated.spring(scaleAnim, {
          toValue: nextScale,
          useNativeDriver: true,
          damping: 22,
          stiffness: 260,
          mass: 0.7,
        }),
        Animated.spring(txAnim, {
          toValue: nextX,
          useNativeDriver: true,
          damping: 22,
          stiffness: 260,
          mass: 0.7,
        }),
        Animated.spring(tyAnim, {
          toValue: nextY,
          useNativeDriver: true,
          damping: 22,
          stiffness: 260,
          mass: 0.7,
        }),
      ]).start();
    },
    [scaleAnim, txAnim, tyAnim],
  );

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_evt, gs) =>
        Math.abs(gs.dx) > 3 || Math.abs(gs.dy) > 3,
      onPanResponderGrant: (evt) => {
        didMoveRef.current = false;
        const touches = evt.nativeEvent.touches;
        if (touches.length >= 2) {
          wasPinchingRef.current = true;
          pinchStartDistRef.current = touchDist(touches);
          pinchStartScaleRef.current = scaleRef.current;
        } else {
          wasPinchingRef.current = false;
          pinchStartDistRef.current = 0;
        }
        panStartTxRef.current = txRef.current;
        panStartTyRef.current = tyRef.current;
        panBaseDxRef.current = 0;
        panBaseDyRef.current = 0;
      },
      onPanResponderMove: (evt, gs) => {
        const touches = evt.nativeEvent.touches;
        if (touches.length >= 2) {
          didMoveRef.current = true;
          wasPinchingRef.current = true;
          const dist = touchDist(touches);
          if (pinchStartDistRef.current <= 0) {
            pinchStartDistRef.current = dist;
            pinchStartScaleRef.current = scaleRef.current;
            return;
          }
          const rawScale = pinchStartScaleRef.current * (dist / Math.max(10, pinchStartDistRef.current));
          const clamped = Math.max(0.85, Math.min(maxScaleRef.current, rawScale));
          scaleRef.current = clamped;
          scaleAnim.setValue(clamped);
          onScaleChangeRef.current?.(clamped);
          return;
        }
        // Smooth 2-to-1 finger handoff after pinch without a sudden jump
        if (wasPinchingRef.current) {
          wasPinchingRef.current = false;
          pinchStartDistRef.current = 0;
          panStartTxRef.current = txRef.current;
          panStartTyRef.current = tyRef.current;
          panBaseDxRef.current = gs.dx;
          panBaseDyRef.current = gs.dy;
          return;
        }
        const relDx = gs.dx - panBaseDxRef.current;
        const relDy = gs.dy - panBaseDyRef.current;
        if (Math.abs(relDx) > 4 || Math.abs(relDy) > 4) {
          didMoveRef.current = true;
        }
        if (scaleRef.current > 1.05) {
          const next = clampPan(
            panStartTxRef.current + relDx,
            panStartTyRef.current + relDy,
            scaleRef.current,
          );
          txRef.current = next.x;
          tyRef.current = next.y;
          txAnim.setValue(next.x);
          tyAnim.setValue(next.y);
        } else if (onSwipeDismissRef.current && relDy > 0) {
          tyRef.current = relDy;
          tyAnim.setValue(relDy);
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        const hadPinch = wasPinchingRef.current;
        wasPinchingRef.current = false;
        pinchStartDistRef.current = 0;

        // Double-tap toggles 1x <-> 2.5x zoom
        if (!didMoveRef.current && Math.abs(gs.dx) < 6 && Math.abs(gs.dy) < 6) {
          const now = Date.now();
          if (now - lastTapAtRef.current < 280) {
            lastTapAtRef.current = 0;
            void Haptics.selectionAsync();
            if (scaleRef.current > 1.15) {
              animateTo(1, 0, 0);
            } else {
              animateTo(2.5, 0, 0);
            }
            return;
          }
          lastTapAtRef.current = now;
        }

        const relDy = gs.dy - panBaseDyRef.current;
        if (scaleRef.current < 1.05) {
          if (
            !hadPinch &&
            onSwipeDismissRef.current &&
            (relDy > 110 || (relDy > 45 && gs.vy > 0.6))
          ) {
            void Haptics.selectionAsync();
            onSwipeDismissRef.current();
            return;
          }
          animateTo(1, 0, 0);
          return;
        }

        const finalScale = Math.max(1, Math.min(maxScaleRef.current, scaleRef.current));
        const clamped = clampPan(txRef.current, tyRef.current, finalScale);
        animateTo(finalScale, clamped.x, clamped.y);
      },
      onPanResponderTerminate: () => {
        wasPinchingRef.current = false;
        pinchStartDistRef.current = 0;
        if (scaleRef.current < 1.05) {
          animateTo(1, 0, 0);
        }
      },
    }),
  ).current;

  void zoomed;

  return (
    <View style={[styles.wrap, { height: boxH }]} {...pan.panHandlers}>
      <Animated.View
        style={[
          styles.imgHolder,
          {
            transform: [
              { translateX: txAnim },
              { translateY: tyAnim },
              { scale: scaleAnim },
            ],
          },
        ]}
      >
        <Image source={source} style={styles.img} resizeMode="contain" />
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    width: "100%",
    overflow: "hidden",
    justifyContent: "center",
    alignItems: "center",
  },
  imgHolder: {
    width: "100%",
    height: "100%",
    justifyContent: "center",
    alignItems: "center",
  },
  img: {
    width: "100%",
    height: "100%",
  },
});
