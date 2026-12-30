import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { duetApi } from "./api";
import { cleanSnippet, formatRunStatusLabel } from "./runFilters";
import { MONO_FONT, type ThemePalette, useTheme } from "./theme";
import type { PairedHost, RunRecord, RunSearchHit } from "./types";
import { deferModal, SectionLabel, SheetModal } from "./ui";

export interface PaletteActionItem {
  id: string;
  label: string;
  hint: string;
  onRun: () => void;
}

export function CommandPaletteModal({
  visible,
  host,
  runs,
  recentRunIds = [],
  workspaces,
  actions,
  onSelectRun,
  onSelectWorkspace,
  onClose,
}: {
  visible: boolean;
  host: PairedHost | null;
  runs: RunRecord[];
  recentRunIds?: string[];
  workspaces: string[];
  actions: PaletteActionItem[];
  onSelectRun: (run: RunRecord) => void;
  onSelectWorkspace: (ws: string) => void;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const s = useMemo(() => makeStyles(theme), [theme]);
  const [query, setQuery] = useState("");
  const [remoteHits, setRemoteHits] = useState<RunSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const searchSeqRef = useRef(0);

  useEffect(() => {
    if (!visible) {
      searchSeqRef.current += 1;
      setQuery("");
      setRemoteHits([]);
      setSearching(false);
      return;
    }
  }, [visible]);

  useEffect(() => {
    if (!visible || !host) return;
    const q = query.trim();
    if (q.length < 2) {
      searchSeqRef.current += 1;
      setRemoteHits([]);
      setSearching(false);
      return;
    }
    const seq = ++searchSeqRef.current;
    const t = setTimeout(() => {
      setSearching(true);
      void duetApi
        .searchRuns(host, q)
        .then((hits) => {
          if (searchSeqRef.current === seq) {
            setRemoteHits(Array.isArray(hits) ? hits : []);
          }
        })
        .catch(() => {
          if (searchSeqRef.current === seq) setRemoteHits([]);
        })
        .finally(() => {
          if (searchSeqRef.current === seq) setSearching(false);
        });
    }, 220);
    return () => clearTimeout(t);
  }, [visible, host, query]);

  const q = query.trim().toLowerCase();

  const matchingActions = useMemo(
    () =>
      actions.filter(
        (a) => !q || a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q),
      ),
    [actions, q],
  );

  const matchingWorkspaces = useMemo(
    () => workspaces.filter((ws) => !q || ws.toLowerCase().includes(q)),
    [workspaces, q],
  );

  const matchingRuns = useMemo(() => {
    const byId = new Map<string, { run: RunRecord; snippet?: string }>();
    for (const h of remoteHits) {
      if (h.run?.id) byId.set(h.run.id, { run: h.run, snippet: h.snippet });
    }
    for (const r of runs) {
      if (byId.has(r.id)) continue;
      if (
        !q ||
        (r.title || "").toLowerCase().includes(q) ||
        (r.prompt || "").toLowerCase().includes(q) ||
        (r.workspace || "").toLowerCase().includes(q)
      ) {
        byId.set(r.id, { run: r });
      }
    }
    return Array.from(byId.values()).slice(0, 14);
  }, [runs, remoteHits, q]);

  const recentRuns = useMemo(() => {
    if (q || recentRunIds.length === 0) return [] as RunRecord[];
    const byId = new Map(runs.map((r) => [r.id, r]));
    return recentRunIds
      .map((id) => byId.get(id))
      .filter((r): r is RunRecord => Boolean(r))
      .slice(0, 6);
  }, [q, recentRunIds, runs]);

  return (
    <SheetModal visible={visible} onClose={onClose} keepKeyboard sheetStyle={{ maxHeight: "88%" }}>
      <View style={s.head}>
        <TextInput
          style={s.input}
          value={query}
          onChangeText={setQuery}
          placeholder="Search threads, workspaces, tools, actions…"
          placeholderTextColor={theme.textDim}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Pressable
          onPress={onClose}
          style={s.closeBtn}
          accessibilityRole="button"
          accessibilityLabel="Close command palette"
          hitSlop={6}
        >
          <Text style={s.closeTxt}>Close</Text>
        </Pressable>
      </View>

      <ScrollView style={s.body} keyboardShouldPersistTaps="handled">
        {searching && <ActivityIndicator color={theme.accent} style={{ marginVertical: 6 }} />}

        {recentRuns.length > 0 && (
          <>
            <SectionLabel style={s.sec}>RECENT THREADS</SectionLabel>
            {recentRuns.map((run) => (
              <Pressable
                key={`rec-${run.id}`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onClose();
                  onSelectRun(run);
                }}
                style={s.row}
              >
                <Text style={s.rowTitle} numberOfLines={1}>
                  {run.thread_kind === "side" ? "↳ " : run.pinned ? "Pin · " : ""}
                  {(run.title || "").trim() || cleanSnippet(run.prompt).slice(0, 50) || "Untitled"}
                </Text>
                <Text style={s.rowSub} numberOfLines={1}>
                  /{run.workspace || "home"} · {formatRunStatusLabel(run.status)}
                </Text>
              </Pressable>
            ))}
          </>
        )}

        {matchingActions.length > 0 && (
          <>
            <SectionLabel style={s.sec}>ACTIONS &amp; TOOLS</SectionLabel>
            {matchingActions.slice(0, q ? 12 : 8).map((a) => (
              <Pressable
                key={a.id}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onClose();
                  if (a.id.startsWith("ctrl:") || a.id === "connect") {
                    deferModal(() => a.onRun());
                  } else {
                    a.onRun();
                  }
                }}
                style={s.row}
              >
                <Text style={s.rowTitle}>{a.label}</Text>
                <Text style={s.rowSub}>{a.hint}</Text>
              </Pressable>
            ))}
          </>
        )}

        {matchingWorkspaces.length > 0 && (
          <>
            <SectionLabel style={s.sec}>WORKSPACES</SectionLabel>
            <View style={s.wsWrap}>
              {matchingWorkspaces.map((ws) => (
                <Pressable
                  key={ws}
                  accessibilityRole="button"
                  accessibilityLabel={`Switch to ${ws === "home" ? "Home" : `/${ws}`} workspace`}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                    onSelectWorkspace(ws);
                  }}
                  style={s.wsChip}
                >
                  <Text style={s.wsTxt}>{ws === "home" ? "Home" : `/${ws}`}</Text>
                </Pressable>
              ))}
            </View>
          </>
        )}

        {matchingRuns.length > 0 && (
          <>
            <SectionLabel style={s.sec}>THREADS ({matchingRuns.length})</SectionLabel>
            {matchingRuns.map(({ run, snippet }) => (
              <Pressable
                key={run.id}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onClose();
                  onSelectRun(run);
                }}
                style={s.row}
              >
                <View style={{ flex: 1 }}>
                  <Text style={s.rowTitle} numberOfLines={1}>
                    {run.pinned ? "Pin · " : ""}
                    {(run.title || "").trim() || cleanSnippet(run.prompt).slice(0, 50) || "Untitled"}
                  </Text>
                  <Text style={s.rowSub} numberOfLines={1}>
                    /{run.workspace || "home"} · {formatRunStatusLabel(run.status)}
                    {snippet ? ` · ${snippet.replace(/\s+/g, " ").trim()}` : ""}
                  </Text>
                </View>
              </Pressable>
            ))}
          </>
        )}
        {!searching &&
          recentRuns.length === 0 &&
          matchingActions.length === 0 &&
          matchingWorkspaces.length === 0 &&
          matchingRuns.length === 0 && (
            <View style={s.emptyWrap}>
              <Text style={s.emptyTitle}>No matching commands</Text>
              <Text style={s.emptySub}>
                {q ? `No threads, workspaces, or actions match "${query.trim()}".` : "Start typing to search threads, workspaces, or actions."}
              </Text>
            </View>
          )}
      </ScrollView>
    </SheetModal>
  );
}

function makeStyles(c: ThemePalette) {
  return StyleSheet.create({
    head: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      paddingBottom: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    input: {
      flex: 1,
      backgroundColor: c.bgInput,
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      color: c.text,
      fontSize: 14,
    },
    closeBtn: {
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 8,
      backgroundColor: c.bgElevated,
    },
    closeTxt: { color: c.textMuted, fontSize: 12, fontWeight: "600", fontFamily: MONO_FONT },
    body: { paddingHorizontal: 14, paddingVertical: 10 },
    sec: { fontSize: 10.5, letterSpacing: 0.7, marginTop: 10, marginBottom: 6 },
    row: {
      paddingVertical: 9,
      paddingHorizontal: 10,
      borderRadius: 9,
      backgroundColor: c.bgCard,
      borderWidth: 1,
      borderColor: c.border,
      marginBottom: 6,
      gap: 2,
    },
    rowTitle: { color: c.text, fontSize: 13.5, fontWeight: "600" },
    rowSub: { color: c.textMuted, fontSize: 11.5 },
    wsWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 4 },
    wsChip: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: c.bgElevated,
      borderWidth: 1,
      borderColor: c.borderStrong,
    },
    wsTxt: { color: c.accent, fontSize: 12, fontWeight: "600" },
    emptyWrap: {
      paddingVertical: 32,
      paddingHorizontal: 16,
      alignItems: "center",
      gap: 6,
    },
    emptyTitle: { color: c.textSoft, fontSize: 14, fontWeight: "600" },
    emptySub: { color: c.textMuted, fontSize: 12.5, textAlign: "center" },
  });
}
