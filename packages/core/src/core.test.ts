import { describe, expect, test } from "bun:test";
import {
  CLEAN_SNIPPET_CACHE_MAX,
  applyBatchToDetail,
  buildCompactAnswerSummary,
  classifyRunState,
  cleanSnippet,
  cleanSnippetCacheSize,
  clearCleanSnippetCache,
  computeRunStatusTone,
  createCoreApi,
  createHostBoundCoreApi,
  DEFAULT_MOBILE_SNIPPETS,
  extractPrReferences,
  extractPrsFromDetail,
  filterTimelineByVisibility,
  filterTimelineItems,
  formatAgo,
  formatAnswersMarkdown,
  groupConsecutiveToolRuns,
  importSourceLabel,
  isPromptPending,
  isRunActive,
  isRunActiveOnStage,
  isRunSettled,
  isRunWaiting,
  isT3SyncedRun,
  isToolApprovalPrompt,
  lookupPromptAnswerValue,
  mergeStreamBatch,
  normalizeFlatActivityTimeline,
  normalizePrUrl,
  normalizeSnippetName,
  normalizeTimeline,
  normalizeWorkspaceSlug,
  parseMobileSnippets,
  parsePromptResponseAnswers,
  parsePromptSnippets,
  parsePromptSpec,
  parsePrUrl,
  partitionResolvedPromptsByStep,
  prAuthorLogin,
  prCacheKey,
  prChecksSummary,
  prStateKind,
  prStateLabel,
  pruneDetailsMap,
  resolveAnswerDisplay,
  runDisplayTitle,
  shallowRecordEquals,
  summarizeApprovalPrompt,
  upsertPromptSnippet,
  workflowDisplayDescription,
  workflowDisplayName,
  workflowStepCount,
  wsDigitForIndex,
  type CoreRequestOptions,
  type EventRecord,
  type PrInspectResponse,
  type RunDetailResponse,
  type RunPromptRecord,
  type RunRecord,
  type StepRecord,
} from "./index";

function mkRun(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id: overrides.id ?? "run-1",
    workspace: overrides.workspace ?? "duet",
    workflow_name: overrides.workflow_name ?? "quick",
    title: overrides.title ?? "Test Thread",
    prompt: overrides.prompt ?? "hello",
    status: overrides.status ?? "running",
    cwd: ".",
    created_at: 1000,
    updated_at: 2000,
    finished_at: 0,
    error: "",
    ...overrides,
  };
}

function mkStep(overrides: Partial<StepRecord> = {}): StepRecord {
  return {
    run_id: "run-1",
    step_id: "s1",
    title: "Respond",
    kind: "agent",
    provider: "claude",
    model: "sonnet",
    prompt: "hi",
    status: "running",
    approval_required: false,
    approved: true,
    output: "",
    error: "",
    started_at: 1000,
    finished_at: 0,
    seq: 1,
    ...overrides,
  };
}

describe("@duet/core types & triage", () => {
  test("importSourceLabel and isT3SyncedRun unify web and mobile conventions", () => {
    expect(importSourceLabel("t3code:abc")).toBe("T3 Code");
    expect(importSourceLabel("t3:abc")).toBe("T3 Code");
    expect(importSourceLabel("codex:1")).toBe("Codex");
    expect(importSourceLabel("claude:1")).toBe("Claude Code");
    expect(importSourceLabel("opencode:1")).toBe("OpenCode");
    expect(importSourceLabel("cursor:1")).toBe("Cursor");
    expect(importSourceLabel("", "import")).toBe("Imported");
    expect(importSourceLabel("", "imported")).toBe("Imported");
    expect(isT3SyncedRun("t3:123")).toBe(true);
    expect(isT3SyncedRun("t3code:123")).toBe(true);
    expect(isT3SyncedRun("claude:123")).toBe(false);
  });

  test("workflowDisplay helpers handle both nested and flat metadata", () => {
    const wf = {
      file: "review.dcf",
      valid: true,
      error: "",
      workflow: { name: "Review", description: "Code review", cwd: ".", steps: [] },
    };
    expect(workflowDisplayName(wf)).toBe("Review");
    expect(workflowDisplayDescription(wf)).toBe("Code review");
    expect(workflowStepCount(wf)).toBe(0);
  });

  test("triage helpers classify run states, tones, settled, and stage visibility", () => {
    expect(isRunSettled({ archived: false, settled_at: 0 })).toBe(false);
    expect(isRunSettled({ archived: true })).toBe(true);
    expect(isRunSettled({ settled_at: 123 })).toBe(true);

    expect(isRunActiveOnStage(mkRun({ status: "running" }), 5000)).toBe(true);
    expect(isRunActiveOnStage(mkRun({ thread_kind: "subagent" }), 5000)).toBe(false);
    expect(isRunActiveOnStage(mkRun({ snoozed_until: 9000 }), 5000)).toBe(false);
    expect(isRunActiveOnStage(mkRun({ vault_archived_at: 100 }), 5000)).toBe(false);

    expect(classifyRunState({ status: "waiting_input" })).toBe("input");
    expect(classifyRunState({ status: "rate_limited" })).toBe("limited");
    expect(classifyRunState({ status: "pending" })).toBe("working");
    expect(classifyRunState({ status: "completed", woke_from_snooze: true })).toBe("woke");
    expect(computeRunStatusTone({ status: "waiting_input" })).toBe("warn");
    expect(computeRunStatusTone({ status: "running" })).toBe("accent");
    expect(computeRunStatusTone({ status: "failed" })).toBe("err");
    expect(computeRunStatusTone({ status: "completed" })).toBe("ok");
    expect(isRunActive({ status: "completed" }, true)).toBe(true);
    expect(isRunWaiting({ status: "completed" }, true)).toBe(true);
    expect(isRunWaiting({ status: "running" }, false)).toBe(false);
  });

  test("cleanSnippet, formatAgo, runDisplayTitle, normalizeWorkspaceSlug, wsDigitForIndex", () => {
    const now = 1_700_000_000_000;
    expect(cleanSnippet("<tag>Hello</tag> [Attached image: a.png](/x)   world")).toBe("Hello world");
    expect(
      cleanSnippet(
        '<side_chat parent="Parent thread">\nParent prompt: Old parent prompt\n\nLatest response:\nLong reply\n</side_chat>\n\nStatus update?',
      ),
    ).toBe("Status update?");
    expect(
      cleanSnippet(
        '<duet_context>system metadata</duet_context>\n\n[Attached image "img.png" saved at: /tmp/img.png]\nCheck this',
      ),
    ).toBe("Check this");
    expect(formatAgo(0, now)).toBe("");
    expect(formatAgo(now - 1_000, now)).toBe("now");
    expect(formatAgo(now - 120_000, now)).toBe("2m");
    expect(formatAgo(now - 7_200_000, now)).toBe("2h");
    expect(formatAgo(now - 172_800_000, now)).toBe("2d");
    expect(runDisplayTitle({ title: "", prompt: "<b>Fix bug</b>" })).toBe("Fix bug");
    expect(normalizeWorkspaceSlug("  My App!! ")).toBe("my-app");
    expect(wsDigitForIndex(0, true)).toBe(0);
    expect(wsDigitForIndex(0, false)).toBe(1);
  });

  test("cleanSnippet memoizes repeated calls and enforces bounded LRU eviction", () => {
    clearCleanSnippetCache();
    expect(cleanSnippetCacheSize()).toBe(0);

    // Empty input short-circuits without polluting the cache
    expect(cleanSnippet("")).toBe("");
    expect(cleanSnippetCacheSize()).toBe(0);

    // Complex <file> + <duet_context> + attachment snippet produces identical output across cold & warm calls
    const withFile =
      '<duet_context>meta</duet_context>\n<file path="src/app.ts">\nconst x = 1;\n</file>\n' +
      '[Attached file "notes.md" (text/markdown) saved at: /tmp/notes.md]\n' +
      "<USER_REQUEST>  Fix   diff   scroll  </USER_REQUEST>";
    const first = cleanSnippet(withFile);
    expect(first).toBe("Fix diff scroll");
    expect(cleanSnippetCacheSize()).toBe(1);

    // Repeated call hits cache without growing size
    for (let i = 0; i < 10; i++) {
      expect(cleanSnippet(withFile)).toBe(first);
    }
    expect(cleanSnippetCacheSize()).toBe(1);

    // Unclosed leading wrapper returns empty string and caches cleanly
    expect(cleanSnippet("  <duet_context>truncated mid tag")).toBe("");
    expect(cleanSnippet("  <duet_context>truncated mid tag")).toBe("");
    expect(cleanSnippetCacheSize()).toBe(2);

    // Bounded eviction: inserting > CLEAN_SNIPPET_CACHE_MAX unique inputs caps map size
    clearCleanSnippetCache();
    const total = CLEAN_SNIPPET_CACHE_MAX + 150;
    for (let i = 0; i < CLEAN_SNIPPET_CACHE_MAX; i++) {
      expect(cleanSnippet(`<file path="f${i}.ts">body</file> prompt-${i}`)).toBe(`prompt-${i}`);
    }
    expect(cleanSnippetCacheSize()).toBe(CLEAN_SNIPPET_CACHE_MAX);

    // Promote oldest entry to MRU, then push 150 new entries -> size stays capped at CLEAN_SNIPPET_CACHE_MAX
    expect(cleanSnippet('<file path="f0.ts">body</file> prompt-0')).toBe("prompt-0");
    for (let i = CLEAN_SNIPPET_CACHE_MAX; i < total; i++) {
      expect(cleanSnippet(`<file path="f${i}.ts">body</file> prompt-${i}`)).toBe(`prompt-${i}`);
    }
    expect(cleanSnippetCacheSize()).toBe(CLEAN_SNIPPET_CACHE_MAX);
    // Re-querying evicted and retained entries still yields exact output
    expect(cleanSnippet('<file path="f0.ts">body</file> prompt-0')).toBe("prompt-0");
    expect(cleanSnippet('<file path="f1.ts">body</file> prompt-1')).toBe("prompt-1");
    expect(cleanSnippetCacheSize()).toBe(CLEAN_SNIPPET_CACHE_MAX);
  });
});

describe("@duet/core stream", () => {
  test("mergeStreamBatch coalesces chunks, preserves events[] ref, and synthesizes placeholders", () => {
    const existing: EventRecord[] = [
      { id: 1, run_id: "r1", step_id: "s1", kind: "info", text: "init", ts: 10 },
    ];
    const res = mergeStreamBatch(
      "r1",
      existing,
      [mkStep({ run_id: "r1", step_id: "s1", output: "A" })],
      [
        { id: 2, run_id: "r1", step_id: "s1", kind: "chunk", text: "B", ts: 20 },
        { id: 3, run_id: "r1", step_id: "steer_1", kind: "chunk", text: "Hi", ts: 30 },
      ],
      { defaultProvider: "codex" },
    );
    expect(res).not.toBeNull();
    expect(res!.nextEvents).toBe(existing);
    expect(res!.nextSteps[0].output).toBe("AB");
    expect(res!.synthesizedPlaceholder).toBe(true);
    expect(res!.nextSteps[1].title).toBe("Reply");
    expect(res!.nextSteps[1].output).toBe("Hi");
  });

  test("applyBatchToDetail, pruneDetailsMap, shallowRecordEquals", () => {
    const detail: RunDetailResponse = {
      run: mkRun({ id: "r1", updated_at: 100 }),
      steps: [mkStep({ step_id: "opt-1", prompt: "go" })],
      events: [],
    };
    const patched = applyBatchToDetail(detail, [
      { id: 1, run_id: "r1", step_id: "steer_5", kind: "steer", text: "go", ts: 200 },
      { id: 2, run_id: "r1", step_id: "steer_5", kind: "chunk", text: "ok", ts: 210 },
      { id: 3, run_id: "r1", step_id: "steer_5", kind: "run_completed", text: "", ts: 220 },
    ]);
    expect(patched).not.toBeNull();
    expect(patched!.next.steps[0].step_id).toBe("steer_5");
    expect(patched!.next.steps[0].output).toBe("ok");
    expect(patched!.next.run.status).toBe("completed");

    const pruned = pruneDetailsMap(
      {
        a: { run: mkRun({ id: "a", updated_at: 10 }), steps: [], events: [] },
        b: { run: mkRun({ id: "b", updated_at: 20 }), steps: [], events: [] },
        c: { run: mkRun({ id: "c", updated_at: 30 }), steps: [], events: [] },
      },
      ["a"],
      2,
    );
    expect(Object.keys(pruned).sort()).toEqual(["a", "c"]);
    expect(shallowRecordEquals({ x: 1 }, { x: 1 })).toBe(true);
    expect(shallowRecordEquals({ x: 1 }, { x: 2 })).toBe(false);
  });

  test("applyBatchToDetail clears prior failed output/error on fresh step_started before applying retry chunks", () => {
    const detail: RunDetailResponse = {
      run: mkRun({ id: "r2", status: "failed", error: "boom", finished_at: 150, updated_at: 150 }),
      steps: [
        mkStep({
          run_id: "r2",
          step_id: "steer_1",
          status: "failed",
          output: "partial attempt 1",
          error: "boom",
          started_at: 100,
          finished_at: 150,
        }),
      ],
      events: [{ id: 10, run_id: "r2", step_id: "steer_1", kind: "step_failed", text: "boom", ts: 150 }],
    };
    const patched = applyBatchToDetail(detail, [
      { id: 11, run_id: "r2", step_id: "steer_1", kind: "step_started", text: "Started Reply (attempt 2/2)", ts: 200 },
      { id: 12, run_id: "r2", step_id: "steer_1", kind: "chunk", text: "fresh attempt 2", ts: 205 },
    ]);
    expect(patched).not.toBeNull();
    expect(patched!.next.run.status).toBe("running");
    expect(patched!.next.run.error).toBe("");
    expect(patched!.next.run.finished_at).toBe(0);
    expect(patched!.next.steps[0].status).toBe("running");
    expect(patched!.next.steps[0].output).toBe("fresh attempt 2");
    expect(patched!.next.steps[0].error).toBe("");
    expect(patched!.next.steps[0].started_at).toBe(200);
    expect(patched!.next.steps[0].finished_at).toBe(0);
  });

  test("applyBatchToDetail drops attempt-1 chunks buffered before an in-batch step_started retry", () => {
    const detail: RunDetailResponse = {
      run: mkRun({ id: "r3", status: "running", updated_at: 100 }),
      steps: [
        mkStep({
          run_id: "r3",
          step_id: "s1",
          status: "running",
          output: "old-prefix ",
          started_at: 100,
          finished_at: 0,
        }),
      ],
      events: [{ id: 1, run_id: "r3", step_id: "s1", kind: "step_started", text: "attempt 1", ts: 100 }],
    };

    // Case 1: attempt-1 chunks + step_failed + fresh step_started + attempt-2 chunks in the same batch
    const patched = applyBatchToDetail(detail, [
      { id: 2, run_id: "r3", step_id: "s1", kind: "chunk", text: "attempt1-partA ", ts: 110 },
      { id: 3, run_id: "r3", step_id: "s1", kind: "chunk", text: "attempt1-partB", ts: 120 },
      { id: 4, run_id: "r3", step_id: "s1", kind: "step_failed", text: "transient error", ts: 130 },
      { id: 5, run_id: "r3", step_id: "s1", kind: "step_started", text: "attempt 2", ts: 140 },
      { id: 6, run_id: "r3", step_id: "s1", kind: "chunk", text: "attempt2-fresh", ts: 150 },
    ]);
    expect(patched).not.toBeNull();
    expect(patched!.next.steps[0].output).toBe("attempt2-fresh");
    expect(patched!.next.steps[0].status).toBe("running");
    expect(patched!.next.steps[0].error).toBe("");
    expect(patched!.next.steps[0].started_at).toBe(140);

    // Case 2: attempt-1 chunks + fresh step_started with no attempt-2 chunks yet -> output must be empty
    const patchedEmpty = applyBatchToDetail(detail, [
      { id: 2, run_id: "r3", step_id: "s1", kind: "chunk", text: "attempt1-only", ts: 110 },
      { id: 3, run_id: "r3", step_id: "s1", kind: "step_started", text: "attempt 2", ts: 140 },
    ]);
    expect(patchedEmpty).not.toBeNull();
    expect(patchedEmpty!.next.steps[0].output).toBe("");
    expect(patchedEmpty!.next.steps[0].started_at).toBe(140);
  });
});

describe("@duet/core activity", () => {
  test("normalizes thoughts, groups Read runs, filters visibility & approvals, and flattens", () => {
    const events: EventRecord[] = [
      { id: 1, run_id: "r1", step_id: "s1", kind: "thought", text: "Check ", ts: 10 },
      { id: 2, run_id: "r1", step_id: "s1", kind: "thought", text: "code.", ts: 20 },
      { id: 3, run_id: "r1", step_id: "s1", kind: "tool", text: "read_file a.ts", ts: 30 },
      { id: 4, run_id: "r1", step_id: "s1", kind: "tool", text: "read_file b.ts", ts: 40 },
      { id: 5, run_id: "r1", step_id: "s1", kind: "tool", text: "read_file c.ts", ts: 50 },
      { id: 6, run_id: "r1", step_id: "s1", kind: "command", text: "$ bun test\nexit code 1", ts: 60 },
    ];
    const prompt: RunPromptRecord = {
      id: "p1",
      run_id: "r1",
      step_id: "s1",
      title: "Approve command",
      description: "rm -rf dist",
      spec_json: '{"questions":[{"id":"decision","options":["Allow once","Deny"]}]}',
      status: "answered",
      response_json: '{"answers":{"decision":"Deny"}}',
      is_secret: false,
      created_at: 55,
      answered_at: 56,
    };
    expect(isToolApprovalPrompt(prompt)).toBe(true);
    expect(summarizeApprovalPrompt(prompt)).toEqual({ badge: "Deny", tone: "err" });

    const norm = normalizeTimeline(events, [prompt]);
    expect(norm.length).toBe(6);
    expect(groupConsecutiveToolRuns(norm)[1].groupLabel).toBe("Read ×3");
    expect(filterTimelineByVisibility(norm, "hide_ok").length).toBe(3); // thought + denied approval + failed cmd
    expect(filterTimelineItems(norm, "zen", "approval")).toHaveLength(1);

    const flat = normalizeFlatActivityTimeline(events);
    expect(flat).toHaveLength(3);
    expect(flat[1].groupLabel).toBe("Read ×3");
    expect(flat[2].exitCode).toBe(1);
  });
});

describe("@duet/core snippets & pr", () => {
  test("snippet parsing, normalization, and upsert", () => {
    expect(normalizeSnippetName(" /Fix Bugs!! ")).toBe("fix-bugs");
    const up = upsertPromptSnippet([{ name: "a", body: "old" }], "A", "new");
    expect(up?.next).toEqual([{ name: "a", body: "new" }]);
    expect(parsePromptSnippets(JSON.stringify(up?.next))).toEqual([{ name: "a", body: "new" }]);
    expect(parseMobileSnippets(null)).toEqual(DEFAULT_MOBILE_SNIPPETS);
  });

  test("PR URL & gh CLI extraction, detail extraction, state & checks summary", () => {
    expect(normalizePrUrl("org/repo", "42")).toBe("https://github.com/org/repo/pull/42");
    expect(parsePrUrl("https://github.com/org/repo/pull/42/files")?.number).toBe("42");
    const refs = extractPrReferences(
      "See https://github.com/org/repo/pull/7 and `gh pr checks -R org/repo #8` and `gh pr view 9 -R org/repo`",
    );
    expect(refs.map((r) => prCacheKey(r))).toEqual(["org/repo#7", "org/repo#8", "org/repo#9"]);

    const detail: RunDetailResponse = {
      run: mkRun(),
      steps: [mkStep({ output: "Opened https://github.com/a/b/pull/12" })],
      events: [
        {
          id: 1,
          run_id: "r1",
          step_id: "s1",
          kind: "pr_opened",
          text: JSON.stringify({ url: "https://github.com/a/b/pull/11", title: "Feat", draft: true }),
          ts: 1,
        },
      ],
    };
    const fromDetail = extractPrsFromDetail(detail);
    expect(fromDetail).toHaveLength(2);
    expect(fromDetail[0].titleHint).toBe("Feat");
    expect(fromDetail[0].draftHint).toBe(true);
    expect(prAuthorLogin({ login: "alice" })).toBe("alice");
    expect(prAuthorLogin("bob")).toBe("bob");

    const info = {
      state: "OPEN",
      is_draft: false,
      checks: [{ name: "ci", state: "FAILURE", bucket: "fail", workflow: "ci", link: "" }],
      checks_pass: 0,
      checks_fail: 1,
      checks_pending: 0,
    } as PrInspectResponse;
    expect(prStateLabel(prStateKind(info))).toBe("Open");
    expect(prChecksSummary(info)).toEqual({ tone: "fail", label: "1 failed" });
    expect(prChecksSummary(info, { includePassRatio: true })).toEqual({
      tone: "fail",
      label: "1 failed · 0/1",
    });
  });
});

describe("@duet/core api", () => {
  test("createCoreApi builds transport requests cleanly with platform defaults", async () => {
    const calls: Array<{ path: string; opts?: CoreRequestOptions }> = [];
    const transport = async <T>(path: string, opts?: CoreRequestOptions): Promise<T> => {
      calls.push({ path, opts });
      return { ok: true } as T;
    };

    const api = createCoreApi(transport, {
      defaultWorkspace: "home",
      defaultApproveGitHooks: false,
      defaultHtmlPreviewWidth: 640,
    });

    await api.createRun({ prompt: "hi", provider: "claude" });
    expect(calls[0].path).toBe("/api/runs");
    expect(calls[0].opts?.method).toBe("POST");
    expect((calls[0].opts?.body as Record<string, unknown>).workspace).toBe("home");

    await api.gitSyncAction("push", { dir: "/tmp/repo" });
    expect(calls[1].path).toBe("/api/git/push");
    expect((calls[1].opts?.body as Record<string, unknown>).approve_hooks).toBe(false);

    await api.guestState("tok-1");
    expect(calls[2].opts?.headers).toEqual({ "X-Guest-Token": "tok-1" });

    await api.prInspect({ url: "https://github.com/a/b/pull/1", diff: true, logs: true, force: true });
    expect(calls[3].path).toContain("/api/prs/inspect?");
    expect(calls[3].path).toContain("diff=1");
    expect(calls[3].path).toContain("logs=1");
    expect(calls[3].path).toContain("force=1");

    await api.prsList("/tmp/repo", true, { state: "merged", limit: 30 });
    expect(calls[4].path).toContain("/api/prs?dir=%2Ftmp%2Frepo&force=1&state=merged&limit=30");

    await api.prFull("21", "/tmp/repo", { skipStack: true });
    expect(calls[5].path).toContain("/api/prs/21/full?dir=%2Ftmp%2Frepo&skip_stack=1");
  });

  test("createCoreApi preserves extra_args, env_json, and schedule webhook_secret semantics", async () => {
    const calls: Array<{ path: string; opts?: CoreRequestOptions }> = [];
    const transport = async <T>(path: string, opts?: CoreRequestOptions): Promise<T> => {
      calls.push({ path, opts });
      return { ok: true } as T;
    };
    const api = createCoreApi(transport);

    // providerUpsert omits extra_args & replace_extra_args when not supplied
    await api.providerUpsert({ id: "codex", label: "Codex", kind: "codex-cli", command: "codex" });
    const upsertOmitBody = calls[0].opts?.body as Record<string, unknown>;
    expect("extra_args" in upsertOmitBody).toBe(false);
    expect("replace_extra_args" in upsertOmitBody).toBe(false);

    // providerUpsert includes extra_args & replace_extra_args: true when explicitly supplied
    await api.providerUpsert({
      id: "codex",
      label: "Codex",
      kind: "codex-cli",
      extra_args: ["--full-auto"],
    });
    const upsertSetBody = calls[1].opts?.body as Record<string, unknown>;
    expect(upsertSetBody.extra_args).toEqual(["--full-auto"]);
    expect(upsertSetBody.replace_extra_args).toBe(true);

    // providerInstancesUpsert sends "" (not "{}") when env_json is omitted
    await api.providerInstancesUpsert({ driver: "codex", display_name: "Work Codex" });
    const instOmitBody = calls[2].opts?.body as Record<string, unknown>;
    expect(instOmitBody.env_json).toBe("");

    await api.providerInstancesUpsert({
      driver: "codex",
      display_name: "Work Codex",
      env_json: '{"FOO":"bar"}',
    });
    const instSetBody = calls[3].opts?.body as Record<string, unknown>;
    expect(instSetBody.env_json).toBe('{"FOO":"bar"}');

    // scheduleUpdate omits clear_webhook_secret by default and includes it when true
    await api.scheduleUpdate("sch-1", { name: "Test", prompt: "ping", webhook_secret: "" });
    const schKeepBody = calls[4].opts?.body as Record<string, unknown>;
    expect(schKeepBody.webhook_secret).toBe("");
    expect("clear_webhook_secret" in schKeepBody).toBe(false);

    await api.scheduleUpdate("sch-1", {
      name: "Test",
      prompt: "ping",
      webhook_secret: "",
      clear_webhook_secret: true,
    });
    const schClearBody = calls[5].opts?.body as Record<string, unknown>;
    expect(schClearBody.clear_webhook_secret).toBe(true);
  });

  test("summarizeActivityNatural, formatFriendlyToolSummary, and formatClockTime format T3 work summaries", async () => {
    const { summarizeActivityNatural, formatFriendlyToolSummary, formatClockTime } = await import("./activity");
    expect(
      summarizeActivityNatural([
        { category: "tool", summary: "Read pull request #21", text: "" },
        { category: "command", summary: "deck run build-bin", text: "" },
        { category: "tool", summary: "update_tasks", text: "" },
        { category: "tool", summary: "notify_done", text: "" },
      ]),
    ).toBe("Read 1 pull request, ran 1 command, and performed 2 other actions");
    expect(
      summarizeActivityNatural([
        { category: "tool", summary: "invoke_subagent", text: "" },
        { category: "tool", summary: "invoke_subagent", text: "" },
        { category: "tool", summary: "Read App.tsx", text: "" },
      ]),
    ).toBe("Delegated 2 subagents and read 1 file");
    expect(
      summarizeActivityNatural([
        { category: "tool", summary: "Read App.tsx", text: "" },
        { category: "tool", summary: "Edit App.tsx", text: "" },
      ]),
    ).toBe("Read 1 file and edited 1 file");
    expect(formatFriendlyToolSummary("invoke_subagent")).toBe("Delegated subagent");
    expect(formatFriendlyToolSummary("read_file App.tsx")).toBe("Read file · App.tsx");
    expect(formatFriendlyToolSummary("Custom message")).toBe("Custom message");
    expect(formatClockTime(0)).toBe("");
    expect(formatClockTime(new Date(2026, 0, 1, 0, 26).getTime())).toBe("12:26 AM");
  });

  test("createHostBoundCoreApi dispatches per host with leading host arg", async () => {
    const seen: Array<{ host: string; path: string }> = [];
    const bound = createHostBoundCoreApi<{ id: string }>(
      (host) => async <T>(path: string) => {
        seen.push({ host: host.id, path });
        return { ok: true } as T;
      },
    );

    const h1 = { id: "host-a" };
    const h2 = { id: "host-b" };
    await bound.wakeRun(h1, "run/1");
    await bound.wakeRun(h2, "run/2");
    expect(seen).toEqual([
      { host: "host-a", path: "/api/runs/run%2F1/wake" },
      { host: "host-b", path: "/api/runs/run%2F2/wake" },
    ]);
  });

  test("createCoreApi.prViewedSet sends optional head_sha when provided", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const client = createCoreApi(async <T>(path: string, opts?: CoreRequestOptions) => {
      calls.push({ path, body: opts?.body ?? null });
      return { ok: true, files: [] } as T;
    });
    await client.prViewedSet("42", "/repo", "src/a.ts", true);
    await client.prViewedSet("42", "/repo", "src/b.ts", true, "deadbeef123");
    expect(calls).toEqual([
      {
        path: "/api/prs/42/viewed",
        body: { dir: "/repo", path: "src/a.ts", viewed: true },
      },
      {
        path: "/api/prs/42/viewed",
        body: { dir: "/repo", path: "src/b.ts", viewed: true, head_sha: "deadbeef123" },
      },
    ]);
  });
});

describe("@duet/core prompts", () => {
  test("parsePromptSpec normalizes shapes, aliases, options, and recommended badges", () => {
    const multiSpec = parsePromptSpec(
      JSON.stringify({
        title: "Deploy Options",
        description: "Pick target",
        questions: [
          {
            id: "targets",
            header: "Targets",
            prompt: "Which platforms?",
            is_multi_select: true,
            options: [
              "(Recommended) iOS",
              { value: "android", label: "(Recommended) Android", description: "Play Store build" },
            ],
          },
          {
            id: "confirm_ship",
            type: "yesno",
            question: "Ship immediately?",
            yesLabel: "Ship it",
            noLabel: "Hold",
          },
          {
            id: "notes",
            type: "multiline",
            label: "Release notes",
          },
        ],
      }),
    );
    expect(multiSpec).not.toBeNull();
    expect(multiSpec?.title).toBe("Deploy Options");
    expect(multiSpec?.description).toBe("Pick target");
    expect(multiSpec?.questions).toHaveLength(3);
    expect(multiSpec?.questions[0].type).toBe("multi");
    expect(multiSpec?.questions[0].question).toBe("Which platforms?");
    expect(multiSpec?.questions[0].options).toEqual([
      { value: "iOS", label: "iOS", recommended: true },
      { value: "android", label: "Android", description: "Play Store build", recommended: true },
    ]);
    expect(multiSpec?.questions[1].type).toBe("confirm");
    expect(multiSpec?.questions[2].type).toBe("textarea");

    // Bare array and single-question object shapes
    const bareArr = parsePromptSpec(JSON.stringify([{ question: "Continue?", type: "boolean" }]), "Fallback");
    expect(bareArr?.title).toBe("Fallback");
    expect(bareArr?.questions[0].type).toBe("confirm");

    const singleObj = parsePromptSpec(
      JSON.stringify({ prompt: "Pick DB", type: "select", options: ["SQLite", "Postgres"], allow_other: false }),
    );
    expect(singleObj?.questions[0].type).toBe("single");
    expect(singleObj?.questions[0].allowOther).toBe(false);
  });

  test("resolves and formats answers across booleans, notes, option labels, question-text keys, and Codex objects", () => {
    const spec = parsePromptSpec(
      JSON.stringify({
        questions: [
          {
            id: "q1",
            header: "Ship",
            question: "Ship now?",
            options: [{ label: "Yes, ship", value: "1" }, { label: "Not yet", value: "2" }],
          },
          {
            id: "q2",
            type: "confirm",
            question: "Run migrations?",
            yesLabel: "Migrate",
            noLabel: "Skip",
          },
        ],
      }),
    )!;

    const parsedResp = parsePromptResponseAnswers(
      JSON.stringify({ answers: { q1: "1", q2: true, q2_note: "backup first" } }),
    );
    expect(resolveAnswerDisplay(spec.questions[0], lookupPromptAnswerValue(spec.questions[0], parsedResp, 2))).toBe(
      "Yes, ship",
    );
    expect(
      resolveAnswerDisplay(spec.questions[1], lookupPromptAnswerValue(spec.questions[1], parsedResp, 2), parsedResp.q2_note),
    ).toBe("Migrate — backup first");

    expect(formatAnswersMarkdown(spec.questions, parsedResp, false)).toBe(
      "- **Ship**: Yes, ship\n- **Run migrations?**: Migrate — backup first",
    );
    expect(formatAnswersMarkdown(spec.questions, parsedResp, true)).toBe("[Secret submitted securely]");

    // Question-text keyed answer (Claude AskUserQuestion) & Codex { answers: [...] } shape
    const claudeSpec = parsePromptSpec(
      JSON.stringify({ questions: [{ id: "q1", question: "Preferred theme?", options: ["Light", "Dark"] }] }),
    )!;
    const claudeAns = parsePromptResponseAnswers(
      JSON.stringify({ answers: { "Preferred theme?": { answers: ["Dark"] } } }),
    );
    expect(
      resolveAnswerDisplay(claudeSpec.questions[0], lookupPromptAnswerValue(claudeSpec.questions[0], claudeAns, 1)),
    ).toBe("Dark");

    // Compact summary badges
    expect(buildCompactAnswerSummary(spec, "answered", parsedResp, false)).toEqual({
      label: "Yes, ship · Migrate — backup first",
      tone: "answered",
    });
    expect(buildCompactAnswerSummary(spec, "dismissed", {}, false)).toEqual({
      label: "Skipped",
      tone: "dismissed",
    });
    expect(buildCompactAnswerSummary(spec, "answered", { secret: "x" }, true)).toEqual({
      label: "Delivered",
      tone: "answered",
    });
  });

  test("partitionResolvedPromptsByStep attaches Q&A prompts to owning turns and respects tail windows", () => {
    const steps = [
      mkStep({ step_id: "s2", started_at: 2000, finished_at: 3000 }),
      mkStep({ step_id: "s3", started_at: 4000, finished_at: 5000 }),
    ];
    const mkPrompt = (over: Partial<RunPromptRecord>): RunPromptRecord => ({
      id: "p1",
      run_id: "r1",
      step_id: "",
      title: "Question",
      description: "",
      spec_json: JSON.stringify({ questions: [{ id: "q1", question: "Pick one?", options: ["A", "B"] }] }),
      status: "answered",
      response_json: JSON.stringify({ answers: { q1: "A" } }),
      is_secret: false,
      created_at: 2500,
      answered_at: 2600,
      ...over,
    });

    const prompts: RunPromptRecord[] = [
      // Pending prompt (including empty status) should be excluded from resolved partition
      mkPrompt({ id: "p-pending", status: "pending", step_id: "s3" }),
      mkPrompt({ id: "p-empty", status: "", step_id: "s3" }),
      // Resolved non-tool prompt pinned to s2
      mkPrompt({ id: "p-qa-s2", step_id: "s2" }),
      // Resolved non-tool prompt matched by timestamp to s3
      mkPrompt({ id: "p-qa-s3", step_id: "", created_at: 4200, status: "dismissed" }),
      // Resolved tool approval pinned to s2
      mkPrompt({
        id: "p-apr",
        step_id: "s2",
        title: "Approve bash",
        spec_json: JSON.stringify({ questions: [{ id: "decision", options: ["Allow once", "Deny"] }] }),
      }),
      // Earlier unloaded step prompt when tail-windowed
      mkPrompt({ id: "p-old", step_id: "s1", created_at: 500 }),
    ];

    expect(isPromptPending(prompts[0])).toBe(true);
    expect(isPromptPending(prompts[1])).toBe(true);
    expect(isPromptPending(prompts[2])).toBe(false);

    const part = partitionResolvedPromptsByStep(prompts, steps, { hasEarlierSteps: true });
    expect(part.promptsByStep.s2.map((p) => p.id)).toEqual(["p-qa-s2"]);
    expect(part.promptsByStep.s3.map((p) => p.id)).toEqual(["p-qa-s3"]);
    expect(part.approvalsByStep.s2.map((p) => p.id)).toEqual(["p-apr"]);
    expect(part.orphanPrompts).toEqual([]);
    // Unloaded s1 prompt must NOT leak onto s3
    expect(part.promptsByStep.s3.some((p) => p.id === "p-old")).toBe(false);

    // When no steps exist, resolved prompts go to orphans
    const orphanPart = partitionResolvedPromptsByStep([prompts[2], prompts[4]], []);
    expect(orphanPart.orphanPrompts.map((p) => p.id)).toEqual(["p-qa-s2"]);
    expect(orphanPart.orphanApprovals.map((p) => p.id)).toEqual(["p-apr"]);
  });
});
