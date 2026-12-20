import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { duetApi } from "./api";
import { MONO_FONT, type ThemePalette, useTheme } from "./theme";
import type { LabLanguageInfo, LabRunResponse, PairedHost } from "./types";
import { pressStyle } from "./ui";

const STARTERS: Record<string, string> = {
  ts: 'console.log("Hello from Duet Code Lab!", new Date().toISOString());\n',
  python: 'print("Hello from Duet Code Lab!")\n',
  bash: 'echo "Hello from $(uname -s)"\n',
  dyn: 'import io\n\nfn main() !io.IoErr {\n  try io.println("Hello from Dyn!")\n}\n',
  go: 'package main\nimport "fmt"\nfunc main() { fmt.Println("Hello from Go!") }\n',
  rust: 'fn main() {\n    println!("Hello from Rust!");\n}\n',
};

export function CodeLabScreen({
  host,
  initialLanguage,
  initialCode,
  onSendToChat,
}: {
  host: PairedHost;
  initialLanguage?: string;
  initialCode?: string;
  onSendToChat?: (prompt: string) => void;
}) {
  const { theme } = useTheme();
  const s = useMemo(() => makeStyles(theme), [theme]);
  const [languages, setLanguages] = useState<LabLanguageInfo[]>([]);
  const [lang, setLang] = useState(initialLanguage || "ts");
  const [source, setSource] = useState(initialCode || STARTERS.ts);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<LabRunResponse | null>(null);
  const [err, setErr] = useState("");
  const mountedRef = useRef(true);
  const userTouchedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void duetApi
      .labLanguages(host)
      .then((list) => {
        if (cancelled || !mountedRef.current || !Array.isArray(list)) return;
        setLanguages(list);
        if (!initialLanguage && !userTouchedRef.current && list.length > 0) {
          const firstAvail = list.find((l) => l.available) || list[0];
          setLang(firstAvail.id);
          if (!initialCode) {
            setSource(STARTERS[firstAvail.id] ?? `// ${firstAvail.label}\n`);
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [host, initialLanguage, initialCode]);

  useEffect(() => {
    if (initialLanguage) {
      userTouchedRef.current = true;
      setLang(initialLanguage);
    }
    if (initialCode) {
      userTouchedRef.current = true;
      setSource(initialCode);
    }
  }, [initialLanguage, initialCode]);

  const activeLang = languages.find((l) => l.id === lang);

  const execute = async (mode: "run" | "check") => {
    if (running || !source.trim()) return;
    setRunning(true);
    setErr("");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const res = await duetApi.labRun(host, lang, source, mode);
      if (mountedRef.current) setResult(res);
    } catch (e) {
      if (mountedRef.current) setErr(e instanceof Error ? e.message : "Execution failed");
    } finally {
      if (mountedRef.current) setRunning(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={s.wrap}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={s.langBar}
        contentContainerStyle={{ paddingHorizontal: 10, gap: 6, alignItems: "center" }}
      >
        {(languages.length > 0
          ? languages
          : Object.keys(STARTERS).map((id) => ({
              id,
              label: id.toUpperCase(),
              ext: id,
              tool: id,
              available: true,
              supports_check: false,
              detail: "",
            }))
        ).map((l) => {
          const active = l.id === lang;
          return (
            <Pressable
              key={l.id}
              onPress={() => {
                userTouchedRef.current = true;
                setLang(l.id);
                if (!source.trim() || Object.values(STARTERS).includes(source) || source.startsWith("// ")) {
                  setSource(STARTERS[l.id] ?? `// ${l.label}\n`);
                }
              }}
              style={[s.chip, active && s.chipOn, !l.available && { opacity: 0.45 }]}
            >
              <Text style={[s.chipTxt, active && s.chipTxtOn]}>{l.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 10 }} keyboardShouldPersistTaps="handled">
        <TextInput
          style={s.editor}
          value={source}
          onChangeText={(txt) => {
            userTouchedRef.current = true;
            setSource(txt);
          }}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          placeholder="Write code to run on the host…"
          placeholderTextColor={theme.textDim}
        />

        <View style={s.btnRow}>
          <Pressable
            onPress={() => void execute("run")}
            disabled={running}
            style={({ pressed }) => [s.runBtn, pressStyle(pressed)]}
          >
            <Text style={s.runBtnTxt}>{running ? "Running…" : "▶ Run"}</Text>
          </Pressable>
          {activeLang?.supports_check ? (
            <Pressable
              onPress={() => void execute("check")}
              disabled={running}
              style={({ pressed }) => [s.secBtn, pressStyle(pressed)]}
            >
              <Text style={s.secBtnTxt}>✓ Check</Text>
            </Pressable>
          ) : null}
          {result && onSendToChat ? (
            <Pressable
              onPress={() => {
                const out = [result.stdout, result.stderr].filter(Boolean).join("\n").slice(0, 3000);
                onSendToChat(
                  `Code Lab (${lang}, exit ${result.exit_code}):\n\n\`\`\`${lang}\n${source.trim()}\n\`\`\`\n\nOutput:\n\`\`\`\n${out || "(no output)"}\n\`\`\``,
                );
              }}
              style={({ pressed }) => [s.secBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }, pressStyle(pressed)]}
            >
              <Text style={[s.secBtnTxt, { color: theme.accent }]}>Send to Chat →</Text>
            </Pressable>
          ) : null}
        </View>

        {running && <ActivityIndicator color={theme.accent} />}
        {err ? <Text style={s.errTxt}>{err}</Text> : null}

        {result && (
          <View style={s.outCard}>
            <View style={s.outHead}>
              <Text
                style={[
                  s.outStatus,
                  { color: result.ok ? theme.ok : theme.err },
                ]}
              >
                {result.ok ? "✓ OK" : `✗ Exit ${result.exit_code}`}
                {result.timed_out ? " (Timed out)" : ""} · {result.duration_ms}ms
              </Text>
              <Pressable
                onPress={() => {
                  void Clipboard.setStringAsync([result.stdout, result.stderr].filter(Boolean).join("\n"));
                  void Haptics.selectionAsync();
                }}
              >
                <Text style={s.copyTxt}>Copy</Text>
              </Pressable>
            </View>
            {result.stdout ? (
              <Text selectable style={s.outText}>
                {result.stdout}
              </Text>
            ) : null}
            {result.stderr ? (
              <Text selectable style={[s.outText, { color: theme.err }]}>
                {result.stderr}
              </Text>
            ) : null}
            {!result.stdout && !result.stderr ? (
              <Text style={{ color: theme.textMuted, fontSize: 12 }}>(no output)</Text>
            ) : null}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function makeStyles(c: ThemePalette) {
  return StyleSheet.create({
    wrap: { flex: 1, backgroundColor: c.bg },
    langBar: {
      maxHeight: 46,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
      backgroundColor: c.bgCard,
    },
    chip: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 9,
      backgroundColor: c.bgElevated,
      borderWidth: 1,
      borderColor: c.border,
    },
    chipOn: { backgroundColor: c.accentBg, borderColor: c.accentBorder },
    chipTxt: { color: c.textSoft, fontSize: 12, fontWeight: "600" },
    chipTxtOn: { color: c.accent },
    editor: {
      minHeight: 200,
      backgroundColor: c.bgCode,
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: 12,
      padding: 12,
      color: c.text,
      fontFamily: MONO_FONT,
      fontSize: 12.5,
      lineHeight: 19,
      textAlignVertical: "top",
    },
    btnRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
    runBtn: {
      backgroundColor: c.accent,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: 9,
    },
    runBtnTxt: { color: c.accentText, fontSize: 13, fontWeight: "700" },
    secBtn: {
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: c.borderStrong,
      backgroundColor: c.bgElevated,
    },
    secBtnTxt: { color: c.textSoft, fontSize: 12.5, fontWeight: "600" },
    outCard: {
      backgroundColor: c.bgCard,
      borderWidth: 1,
      borderColor: c.borderStrong,
      borderRadius: 12,
      padding: 12,
      gap: 6,
    },
    outHead: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
      paddingBottom: 6,
    },
    outStatus: { fontSize: 12, fontWeight: "700", fontFamily: MONO_FONT },
    copyTxt: { color: c.textMuted, fontSize: 12, fontWeight: "600" },
    outText: {
      color: c.textSoft,
      fontFamily: MONO_FONT,
      fontSize: 11.5,
      lineHeight: 17,
    },
    errTxt: { color: c.err, fontSize: 12 },
  });
}
