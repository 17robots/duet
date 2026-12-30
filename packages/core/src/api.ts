import type {
  AboutInfoResponse,
  AnalyticsResponse,
  AppSettings,
  BoardNoteRecord,
  BootstrapResponse,
  BridgeTestResponse,
  BrowserCommandResponse,
  BudgetStatusResponse,
  CommandInfo,
  CommandReadResponse,
  CompactRunResponse,
  ComputerActionResponse,
  ComputerScreenshotResponse,
  ComputerStatusResponse,
  ConfigResponse,
  ConflictRadarResponse,
  ConnectionRecord,
  ConnectionsListResponse,
  ConnectionTestResponse,
  CreateProjectResponse,
  DeviceInfo,
  DiagnosticsResourcesResponse,
  DiffAuditResponse,
  DiscoveredMcpServer,
  DiscoveredPortItem,
  DiscoveryResponse,
  ExternalEditorItem,
  FileReadResponse,
  FileSearchResponse,
  FileTreeEntry,
  FileWriteResponse,
  GitBranchesResponse,
  GitCommitItem,
  GitCommitMsgResponse,
  GitDiffStatResponse,
  GitOverviewResponse,
  GitSyncStatusResponse,
  GuestMessageItem,
  GuestShareItem,
  HandoffRunResponse,
  HtmlPreviewResponse,
  HtmlRenderResponse,
  ImportApplyResponse,
  ImportFileResponse,
  ImportScanResponse,
  IssueDetailResponse,
  IssuesListResponse,
  JjActionResponse,
  JjStatusResponse,
  KnowledgeListResponse,
  LabLanguageInfo,
  LabRunResponse,
  LazyFileEntry,
  MergeWorktreeResponse,
  OpenUrlResponse,
  PermissionAuditResponse,
  PrActionResponse,
  PrChecksResponse,
  PrDetailResponse,
  PrFullResponse,
  PrInspectResponse,
  PrListResponse,
  ProjectContextResponse,
  ProjectDiscoverResponse,
  ProjectMemoryRecord,
  ProjectMetaRecord,
  ProjectVerifyResponse,
  ProviderInstanceRecord,
  ProviderMutationResponse,
  ProviderStatus,
  PrRerunResponse,
  PrViewedFilesResponse,
  QueuedMessagesResponse,
  RaceAdoptResponse,
  RaceScorecardResponse,
  RepoDuetConfig,
  RunDetailResponse,
  RunExportResponse,
  RunPromptRecord,
  RunQueueClaimResponse,
  RunQueueResponse,
  RunRecord,
  RunSearchHit,
  SaveConfigResponse,
  SavedViewRecord,
  SaveWorkflowResponse,
  ScheduleRecord,
  SecretListResponse,
  SecretTestResponse,
  SettleAllResponse,
  SettleInfoResponse,
  SettleRunResponse,
  SkillInfo,
  SkillReadResponse,
  SshHostItem,
  StorageMaintenanceResponse,
  SyncStatePayload,
  TerminalInfo,
  TerminalReadResponse,
  TerminalTailResponse,
  ThreadGroupRecord,
  UploadResponse,
  UsageDashboardResponse,
  UsageSummaryResponse,
  ValidateWorkflowResponse,
  VcsCommitResponse,
  VcsPrCreateResponse,
  VcsShipStatusResponse,
  VoiceTranscribeResponse,
  WorkflowFileInfo,
  WorkflowQuestionRecord,
  WorkspaceSummaryItem,
} from "./types";

export interface CoreRequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type CoreTransport = <T>(path: string, opts?: CoreRequestOptions) => Promise<T>;

export interface CoreApiOptions {
  defaultWorkspace?: string;
  defaultApproveGitHooks?: boolean;
  defaultHtmlPreviewWidth?: number;
}

function enc(value: string): string {
  return encodeURIComponent(value);
}

function buildQuery(entries: Array<[string, string | undefined | null | false]>): string {
  const parts: string[] = [];
  for (const [key, val] of entries) {
    if (val !== undefined && val !== null && val !== false && val !== "") {
      parts.push(`${enc(key)}=${enc(val)}`);
    }
  }
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

/**
 * Transport-agnostic Duet REST API client factory shared by Web and Mobile.
 * Both platforms supply a thin JSON transport (`fetch` on Web, `hostFetch` on Mobile).
 */
export function createCoreApi(request: CoreTransport, opts?: CoreApiOptions) {
  const defaultWorkspace = opts?.defaultWorkspace ?? "main";
  const defaultApproveGitHooks = opts?.defaultApproveGitHooks ?? true;
  const defaultHtmlPreviewWidth = opts?.defaultHtmlPreviewWidth ?? 728;

  const get = <T>(path: string, timeoutMs?: number, headers?: Record<string, string>) =>
    request<T>(path, timeoutMs || headers ? { timeoutMs, headers } : undefined);

  const post = <T>(
    path: string,
    body: unknown = {},
    timeoutMs?: number,
    headers?: Record<string, string>,
  ) => request<T>(path, { method: "POST", body, timeoutMs, headers });

  const put = <T>(path: string, body: unknown, timeoutMs?: number) =>
    request<T>(path, { method: "PUT", body, timeoutMs });

  const del = <T>(path: string, timeoutMs?: number) =>
    request<T>(path, { method: "DELETE", timeoutMs });

  return {
    // Health, Bootstrap, Providers, Workflows
    health: () =>
      get<{
        ok: boolean;
        service: string;
        boot_id?: number;
        host_id?: string;
        keep_awake_active?: boolean;
        spellcheck_dict_available?: boolean;
        spellcheck_hint?: string;
      }>("/api/health"),
    bootstrap: () => get<BootstrapResponse>("/api/bootstrap"),
    providers: () => get<ProviderStatus[]>("/api/providers"),
    providerUpsert: (payload: {
      id: string;
      label: string;
      kind: string;
      command?: string;
      endpoint?: string;
      model?: string;
      api_key_env?: string;
      extra_args?: string[];
      replace_extra_args?: boolean;
    }) =>
      post<ProviderMutationResponse>("/api/providers/upsert", {
        id: payload.id,
        label: payload.label,
        kind: payload.kind,
        command: payload.command ?? "",
        endpoint: payload.endpoint ?? "",
        model: payload.model ?? "",
        api_key_env: payload.api_key_env ?? "",
        ...(payload.extra_args !== undefined
          ? {
              extra_args: payload.extra_args,
              replace_extra_args: payload.replace_extra_args ?? true,
            }
          : {}),
      }),
    providerDelete: (id: string) => del<ProviderMutationResponse>(`/api/providers/${enc(id)}`),
    providerSetDefault: (id: string) =>
      post<ProviderMutationResponse>(`/api/providers/${enc(id)}/default`),

    workflows: () => get<WorkflowFileInfo[]>("/api/workflows"),
    workflowSave: (payload: { name: string; source: string; original_file?: string }) =>
      post<SaveWorkflowResponse>("/api/workflows", {
        name: payload.name,
        source: payload.source,
        original_file: payload.original_file ?? "",
      }),
    workflowDelete: (name: string) => del<{ ok: boolean }>(`/api/workflows/${enc(name)}`),
    validateWorkflow: (source: string) =>
      post<ValidateWorkflowResponse>("/api/workflows/validate", { source }),
    workflowQuestionsList: () =>
      get<{ questions: WorkflowQuestionRecord[] }>("/api/workflows/questions"),
    workflowQuestionAnswer: (id: string, choice: string, reason = "") =>
      post<{ ok: boolean }>(`/api/workflows/questions/${enc(id)}/answer`, { choice, reason }),

    // Runs & Thread Lifecycle
    runDetail: (
      id: string,
      detailOpts?: { full?: boolean; tailSteps?: number; tailEvents?: number },
    ) => {
      const qs = detailOpts?.full
        ? ""
        : `?tail_steps=${detailOpts?.tailSteps ?? 20}&tail_events=${detailOpts?.tailEvents ?? 300}`;
      return get<RunDetailResponse>(`/api/runs/${enc(id)}${qs}`, 20_000);
    },
    createRun: (payload: {
      workspace?: string;
      workflow?: string;
      prompt: string;
      provider: string;
      model?: string;
      cwd?: string;
      parent_run_id?: string;
      thread_kind?: string;
      role?: string;
      use_worktree?: boolean;
      effort?: string;
      mode?: string;
      verify_loop_max?: number;
      verify_loop_cmd?: string;
    }) =>
      post<RunDetailResponse>("/api/runs", {
        workspace: payload.workspace || defaultWorkspace,
        workflow: payload.workflow || "quick",
        prompt: payload.prompt,
        provider: payload.provider,
        model: payload.model ?? "",
        cwd: payload.cwd ?? ".",
        parent_run_id: payload.parent_run_id ?? "",
        thread_kind: payload.thread_kind ?? "main",
        role: payload.role ?? "",
        use_worktree: payload.use_worktree ?? false,
        effort: payload.effort ?? "",
        mode: payload.mode ?? "default",
        verify_loop_max: payload.verify_loop_max ?? 0,
        verify_loop_cmd: payload.verify_loop_cmd ?? "",
      }),
    delegateRun: (
      parentId: string,
      payload: {
        role: string;
        prompt: string;
        provider?: string;
        model?: string;
        use_worktree?: boolean;
        effort?: string;
      },
    ) =>
      post<RunDetailResponse>(`/api/runs/${enc(parentId)}/delegate`, {
        role: payload.role,
        prompt: payload.prompt,
        provider: payload.provider ?? "",
        model: payload.model ?? "",
        use_worktree: payload.use_worktree ?? false,
        effort: payload.effort ?? "",
      }),
    rewindRun: (id: string, op_id = "") =>
      post<{ ok: boolean }>(`/api/runs/${enc(id)}/rewind`, { op_id }),
    resumeRun: (id: string, provider = "", model = "") =>
      post<{ ok: boolean }>(`/api/runs/${enc(id)}/resume`, { provider, model }),
    deleteRun: (id: string) => del<{ ok: boolean }>(`/api/runs/${enc(id)}`),
    archiveRun: (id: string) => post<{ ok: boolean }>(`/api/runs/${enc(id)}/archive`),
    unarchiveRun: (id: string) => post<{ ok: boolean }>(`/api/runs/${enc(id)}/unarchive`),
    settleInfo: (id: string) => get<SettleInfoResponse>(`/api/runs/${enc(id)}/settle-info`),
    settleRun: (
      id: string,
      payload?: { note?: string; cleanup_worktree?: boolean; commit_message?: string },
    ) =>
      post<SettleRunResponse>(`/api/runs/${enc(id)}/settle`, {
        note: payload?.note ?? "",
        cleanup_worktree: payload?.cleanup_worktree ?? false,
        commit_message: payload?.commit_message ?? "",
      }),
    settleAll: (workspace = "", note = "") =>
      post<SettleAllResponse>("/api/runs/settle-all", { workspace, note }),
    updateRunMeta: (id: string, patch: { title?: string; pinned?: boolean }) =>
      post<{ ok: boolean }>(`/api/runs/${enc(id)}/meta`, {
        title: patch.title ?? "",
        set_title: patch.title !== undefined,
        pinned: patch.pinned ?? false,
        set_pinned: patch.pinned !== undefined,
      }),
    forkRun: (id: string, stepId = "", workspace = "") =>
      post<RunDetailResponse>(`/api/runs/${enc(id)}/fork`, { step_id: stepId, workspace }),
    compactRun: (id: string, focus = "") =>
      post<CompactRunResponse>(`/api/runs/${enc(id)}/compact`, { focus, auto: false }),
    exportRun: (id: string) => get<RunExportResponse>(`/api/runs/${enc(id)}/export`),
    promoteRun: (id: string, workspace = "", cwd = "") =>
      post<RunDetailResponse>(`/api/runs/${enc(id)}/promote`, { workspace, cwd }),
    handoffRun: (id: string, connectionId: string) =>
      post<HandoffRunResponse>(`/api/runs/${enc(id)}/handoff`, { connection_id: connectionId }),
    moveWorkspace: (id: string, workspace: string, cwd = "") =>
      post<{ ok: boolean }>(`/api/runs/${enc(id)}/workspace`, { workspace, cwd }),
    cancelRun: (id: string) => post<{ ok: boolean }>(`/api/runs/${enc(id)}/cancel`),
    steerRun: (id: string, note: string, provider: string, model = "", effort = "", mode = "") =>
      post<{ ok: boolean }>(`/api/runs/${enc(id)}/steer`, {
        note,
        provider,
        model,
        effort,
        mode,
      }),
    approveStep: (runId: string, stepId: string, note = "") =>
      post<{ ok: boolean }>(`/api/runs/${enc(runId)}/steps/${enc(stepId)}/approve`, { note }),
    rejectStep: (runId: string, stepId: string, note = "") =>
      post<{ ok: boolean }>(`/api/runs/${enc(runId)}/steps/${enc(stepId)}/reject`, { note }),
    retryStep: (runId: string, stepId: string, note = "") =>
      post<{ ok: boolean }>(`/api/runs/${enc(runId)}/steps/${enc(stepId)}/retry`, { note }),
    setRunLoop: (id: string, maxIters: number, command = "") =>
      post<{ ok: boolean; run_id: string }>(`/api/runs/${enc(id)}/loop`, {
        max_iters: maxIters,
        command,
      }),
    rewindBranchRun: (
      id: string,
      payload: {
        step_id?: string;
        prev_step_id?: string;
        prompt: string;
        rewind_code: boolean;
        op_id?: string;
        provider?: string;
        model?: string;
        workspace?: string;
      },
    ) =>
      post<RunDetailResponse>(`/api/runs/${enc(id)}/rewind-branch`, {
        step_id: payload.step_id ?? "",
        prev_step_id: payload.prev_step_id ?? "",
        prompt: payload.prompt,
        rewind_code: payload.rewind_code,
        op_id: payload.op_id ?? "",
        provider: payload.provider ?? "",
        model: payload.model ?? "",
        workspace: payload.workspace ?? "",
      }),
    searchRuns: (q: string) => get<RunSearchHit[]>(`/api/runs/search?q=${enc(q)}`),

    // Run HTML Renders, Interactive Prompts, Board
    runHtmlRender: (
      id: string,
      payload: { title?: string; html?: string; path?: string; height?: number; step_id?: string },
    ) =>
      post<HtmlRenderResponse>(`/api/runs/${enc(id)}/html-render`, {
        step_id: payload.step_id ?? "",
        title: payload.title ?? "Interactive HTML",
        html: payload.html ?? "",
        path: payload.path ?? "",
        height: payload.height ?? 480,
      }),
    runPromptsList: (id: string) => get<RunPromptRecord[]>(`/api/runs/${enc(id)}/prompts`),
    runPromptCreate: (
      id: string,
      payload: {
        title?: string;
        description?: string;
        spec_json: string;
        is_secret?: boolean;
        step_id?: string;
      },
    ) =>
      post<RunPromptRecord>(`/api/runs/${enc(id)}/prompts`, {
        step_id: payload.step_id ?? "",
        title: payload.title ?? "",
        description: payload.description ?? "",
        spec_json: payload.spec_json,
        is_secret: Boolean(payload.is_secret),
      }),
    runPromptAnswer: (runId: string, promptId: string, responseJson: string) =>
      post<RunPromptRecord>(`/api/runs/${enc(runId)}/prompts/${enc(promptId)}/answer`, {
        response_json: responseJson,
      }),
    runPromptDismiss: (runId: string, promptId: string) =>
      post<RunPromptRecord>(`/api/runs/${enc(runId)}/prompts/${enc(promptId)}/dismiss`),
    runBoardList: (runId: string) => get<BoardNoteRecord[]>(`/api/runs/${enc(runId)}/board`),
    runBoardPost: (
      runId: string,
      payload: { author?: string; topic?: string; content: string; files?: string },
    ) =>
      post<BoardNoteRecord>(`/api/runs/${enc(runId)}/board`, {
        author: payload.author ?? "user",
        topic: payload.topic ?? "note",
        content: payload.content,
        files: payload.files ?? "",
      }),

    // Triage: Snooze, Wake, Vault, Bulk, Title Regen, Prompt Suggest, Plans, Groups, Views, Project Meta
    snoozeRun: (
      runId: string,
      snoozeOpts: { until_ms?: number; duration_mins?: number; limit_auto_resume?: boolean },
    ) =>
      post<{ ok: boolean }>(`/api/runs/${enc(runId)}/snooze`, {
        until_ms: snoozeOpts.until_ms || 0,
        duration_mins: snoozeOpts.duration_mins || 60,
        limit_auto_resume: snoozeOpts.limit_auto_resume ?? false,
      }),
    wakeRun: (runId: string) => post<{ ok: boolean }>(`/api/runs/${enc(runId)}/wake`),
    vaultArchiveRun: (runId: string) =>
      post<{ ok: boolean }>(`/api/runs/${enc(runId)}/vault-archive`),
    vaultUnarchiveRun: (runId: string) =>
      post<{ ok: boolean }>(`/api/runs/${enc(runId)}/vault-unarchive`),
    vaultArchivedList: (q = "") =>
      get<{ runs: RunRecord[] }>(`/api/vault/archived${q ? `?q=${enc(q)}` : ""}`),
    bulkTriageRuns: (payload: {
      run_ids: string[];
      action: string;
      group_id?: string;
      snooze_until_ms?: number;
      duration_mins?: number;
    }) =>
      post<{ ok: boolean; count: number }>("/api/runs/bulk", {
        run_ids: payload.run_ids,
        action: payload.action,
        group_id: payload.group_id || "",
        snooze_until_ms: payload.snooze_until_ms || 0,
        duration_mins: payload.duration_mins || 60,
      }),
    regenerateTitle: (runId: string) =>
      post<{ ok: boolean; title?: string }>(`/api/runs/${enc(runId)}/regenerate-title`),
    suggestPrompt: (runId: string) =>
      post<{ suggestion: string }>(`/api/runs/${enc(runId)}/suggest-prompt`),
    savePlanToFile: (runId: string, path: string, content: string) =>
      post<{ ok: boolean; run_id?: string }>(`/api/runs/${enc(runId)}/plans/save-file`, {
        path,
        content,
      }),
    threadGroupsList: () => get<{ groups: ThreadGroupRecord[] }>("/api/thread-groups"),
    threadGroupsUpsert: (payload: {
      id?: string;
      name: string;
      icon?: string;
      color?: string;
      tint?: boolean;
    }) =>
      post<{ ok: boolean; run_id: string }>("/api/thread-groups", {
        id: payload.id || "",
        name: payload.name,
        icon: payload.icon || "",
        color: payload.color || "#6366f1",
        tint: payload.tint ?? false,
      }),
    threadGroupsDelete: (id: string) => del<{ ok: boolean }>(`/api/thread-groups/${enc(id)}`),
    savedViewsList: (kind = "") =>
      get<{ views: SavedViewRecord[] }>(`/api/saved-views${kind ? `?kind=${enc(kind)}` : ""}`),
    savedViewsUpsert: (payload: {
      id?: string;
      kind: string;
      name: string;
      filters_json: string;
    }) =>
      post<{ ok: boolean; run_id: string }>("/api/saved-views", {
        id: payload.id || "",
        kind: payload.kind,
        name: payload.name,
        filters_json: payload.filters_json,
      }),
    savedViewsDelete: (id: string) => del<{ ok: boolean }>(`/api/saved-views/${enc(id)}`),
    projectMetaList: () => get<{ projects: ProjectMetaRecord[] }>("/api/projects/meta"),
    projectMetaUpsert: (payload: Partial<ProjectMetaRecord> & { workspace: string }) =>
      put<{ ok: boolean }>("/api/projects/meta", {
        workspace: payload.workspace,
        icon: payload.icon || "",
        color: payload.color || "",
        favicon: payload.favicon || "",
        pinned: payload.pinned ?? false,
        archived: payload.archived ?? false,
        custom_title: payload.custom_title || "",
        scripts_json: payload.scripts_json || "[]",
        defaults_json: payload.defaults_json || "{}",
        worktree_root: payload.worktree_root || "",
      }),

    // Discovery, Projects, Knowledge, Memory, Workspaces, Skills, Commands
    discovery: (refresh = false) =>
      get<DiscoveryResponse>(refresh ? "/api/discovery?refresh=1" : "/api/discovery"),
    discoveryCheckUpdates: () => post<DiscoveryResponse>("/api/discovery/check-updates"),
    discoveryUpdate: (id: string) =>
      post<{ ok: boolean; output: string; error: string }>(
        "/api/discovery/update",
        { id },
        120_000,
      ),
    projectsDiscover: (q = "") =>
      get<ProjectDiscoverResponse>(
        `/api/projects/discover${q.trim() ? `?q=${enc(q.trim())}` : ""}`,
      ),
    projectsCreate: (payload: { name: string; parent_dir: string; vcs: "none" | "git" | "jj" }) =>
      post<CreateProjectResponse>("/api/projects/create", payload),
    projectsContext: (dir = ".") =>
      get<ProjectContextResponse>(`/api/projects/context?dir=${enc(dir || ".")}`),
    projectsVerify: (cwd: string, command = "") =>
      post<ProjectVerifyResponse>("/api/projects/verify", { cwd: cwd || ".", command }, 120_000),
    projectConfig: (dir = ".") => get<RepoDuetConfig>(`/api/projects/config?dir=${enc(dir)}`),
    memoryGet: (workspace: string) =>
      get<ProjectMemoryRecord>(`/api/memory?workspace=${enc(workspace || "home")}`),
    memorySave: (payload: { workspace: string; cwd?: string; content: string }) =>
      put<ProjectMemoryRecord>("/api/memory", {
        workspace: payload.workspace || "home",
        cwd: payload.cwd ?? "",
        content: payload.content,
      }),
    knowledgeGet: (dir = ".", workspace = "home") =>
      get<KnowledgeListResponse>(
        `/api/knowledge?dir=${enc(dir || ".")}&workspace=${enc(workspace || "home")}`,
      ),
    knowledgeSave: (payload: { workspace: string; dir: string; path: string; content: string }) =>
      put<{ ok: boolean; path?: string; error?: string }>("/api/knowledge", payload),
    workspacesList: () => get<WorkspaceSummaryItem[]>("/api/workspaces"),
    skillsList: (dir = ".") => get<SkillInfo[]>(`/api/skills?dir=${enc(dir || ".")}`),
    skillRead: (name: string, dir = ".") =>
      get<SkillReadResponse>(`/api/skills/read?dir=${enc(dir)}&name=${enc(name)}`),
    commandsList: (dir = ".") => get<CommandInfo[]>(`/api/commands?dir=${enc(dir || ".")}`),
    commandRead: (name: string, dir = ".") =>
      get<CommandReadResponse>(`/api/commands/read?dir=${enc(dir)}&name=${enc(name)}`),

    // Files
    filesTree: (dir = ".") => get<FileTreeEntry[]>(`/api/files/tree?dir=${enc(dir)}`),
    filesTreeDir: (dir = ".", sub = "") =>
      get<{ entries: LazyFileEntry[]; dir: string; total: number }>(
        `/api/files/tree-dir?dir=${enc(dir || ".")}&sub=${enc(sub)}`,
      ),
    filesRead: (path: string, dir = ".") =>
      get<FileReadResponse>(`/api/files/read?dir=${enc(dir)}&path=${enc(path)}`),
    filesWrite: (dir: string, path: string, content: string) =>
      post<FileWriteResponse>("/api/files/write", { dir: dir || ".", path, content }),
    filesSearch: (dir: string, q: string) =>
      get<FileSearchResponse>(`/api/files/search?dir=${enc(dir || ".")}&q=${enc(q)}`),
    filesOps: (
      dir: string,
      action: "create_file" | "create_dir" | "rename" | "delete",
      path: string,
      new_path = "",
    ) =>
      post<{ ok: boolean; error?: string }>("/api/files/ops", {
        dir: dir || ".",
        action,
        path,
        new_path,
      }),
    filesInspect: (inspectOpts: {
      dir?: string;
      path: string;
      kind?: string;
      entry?: string;
      table?: string;
      offset?: number;
    }) => {
      const qs = buildQuery([
        ["dir", inspectOpts.dir || "."],
        ["path", inspectOpts.path],
        ["kind", inspectOpts.kind],
        ["entry", inspectOpts.entry],
        ["table", inspectOpts.table],
        ["offset", inspectOpts.offset ? String(inspectOpts.offset) : ""],
      ]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return get<any>(`/api/files/inspect${qs}`);
    },

    // Git, VCS, Jujutsu, Race, Diff Audit
    gitOverview: (dir = ".") => get<GitOverviewResponse>(`/api/git/overview?dir=${enc(dir)}`),
    gitFileDiff: (path: string, dir = ".") =>
      get<{ path: string; diff: string }>(`/api/git/diff?dir=${enc(dir)}&path=${enc(path)}`),
    gitDiffStat: (dir = ".") => get<GitDiffStatResponse>(`/api/git/diffstat?dir=${enc(dir)}`),
    gitFileAction: (dir: string, path: string, action: "stage" | "unstage" | "discard") =>
      post<{ ok: boolean; error: string }>("/api/git/file-action", {
        dir: dir || ".",
        path,
        action,
      }),
    gitBranches: (dir = ".") =>
      get<GitBranchesResponse>(`/api/git/branches?dir=${enc(dir || ".")}`),
    gitBranchAction: (dir: string, action: "switch" | "create", branch: string) =>
      post<{ ok: boolean; error: string }>("/api/git/branch", {
        dir: dir || ".",
        action,
        branch,
      }),
    gitStashAction: (dir: string, action: "push" | "pop", message = "", ref_name = "") =>
      post<{ ok: boolean; error: string }>("/api/git/stash", {
        dir: dir || ".",
        action,
        message,
        ref_name,
      }),
    gitHunkAction: (dir: string, patch: string, action: "stage" | "discard") =>
      post<{ ok: boolean; error: string }>("/api/git/hunk-action", {
        dir: dir || ".",
        patch,
        action,
      }),
    gitCommitMessage: (dir: string, provider = "") =>
      post<GitCommitMsgResponse>("/api/git/commit-message", { dir: dir || ".", provider }),
    gitSyncStatus: (dir = ".") =>
      get<GitSyncStatusResponse>(`/api/git/sync-status?dir=${enc(dir || ".")}`),
    gitSyncAction: (
      action: "push" | "pull" | "fetch" | "rebase",
      payload: {
        dir?: string;
        new_branch?: string;
        remote?: string;
        onto?: string;
        approve_hooks?: boolean;
      },
    ) =>
      post<{ ok: boolean; output?: string; error?: string }>(`/api/git/${action}`, {
        dir: payload.dir || ".",
        branch: "",
        new_branch: payload.new_branch || "",
        remote: payload.remote || "origin",
        approve_hooks: payload.approve_hooks ?? defaultApproveGitHooks,
        strip_agent_credits: false,
        onto: payload.onto || "origin/main",
      }),
    gitClone: (url: string, dest_dir = "", workspace_name = "") =>
      post<{ ok: boolean; path?: string; workspace?: string; output?: string; error?: string }>(
        "/api/git/clone",
        { url, dest_dir, workspace_name },
      ),
    gitCommits: (dir = ".") =>
      get<{ commits: GitCommitItem[] }>(`/api/git/commits?dir=${enc(dir || ".")}`),
    gitCommitDiff: (diffOpts: {
      dir?: string;
      sha?: string;
      base?: string;
      ignoreWs?: boolean;
    }) => {
      const qs = buildQuery([
        ["dir", diffOpts.dir || "."],
        ["sha", diffOpts.sha],
        ["base", diffOpts.base],
        ["ignore_ws", diffOpts.ignoreWs ? "1" : ""],
      ]);
      return get<{ ok: boolean; diff: string; error?: string }>(`/api/git/commit-diff${qs}`);
    },
    gitCheckoutPr: (dir: string, pr_number: string, use_worktree = true) =>
      post<{ ok: boolean; path?: string; branch?: string; error?: string }>(
        "/api/git/checkout-pr",
        { dir: dir || ".", pr_number, use_worktree },
      ),
    vcsShipStatus: (dir = ".") =>
      get<VcsShipStatusResponse>(`/api/vcs/ship-status?dir=${enc(dir || ".")}`),
    vcsCommit: (cwd: string, message: string) =>
      post<VcsCommitResponse>("/api/vcs/commit", { cwd, message }),
    vcsPrCreate: (payload: {
      cwd: string;
      title: string;
      body?: string;
      draft?: boolean;
      base?: string;
      run_id?: string;
      step_id?: string;
    }) =>
      post<VcsPrCreateResponse>("/api/vcs/pr-create", {
        cwd: payload.cwd || ".",
        title: payload.title,
        body: payload.body ?? "",
        draft: payload.draft ?? false,
        base: payload.base ?? "",
        run_id: payload.run_id ?? "",
        step_id: payload.step_id ?? "",
      }),
    vcsConflicts: (dir = ".", workspace = "") =>
      get<ConflictRadarResponse>(
        `/api/vcs/conflicts?dir=${enc(dir || ".")}&workspace=${enc(workspace)}`,
      ),
    vcsMergeWorktree: (payload: {
      run_id: string;
      base_dir: string;
      run_verify?: boolean;
      cleanup?: boolean;
    }) =>
      post<MergeWorktreeResponse>("/api/vcs/merge-worktree", {
        run_id: payload.run_id,
        base_dir: payload.base_dir || ".",
        run_verify: payload.run_verify ?? true,
        cleanup: payload.cleanup ?? true,
      }),
    jjStatus: (dir = ".", rev = "@") =>
      get<JjStatusResponse>(`/api/jj/status?dir=${enc(dir || ".")}&rev=${enc(rev || "@")}`),
    jjAction: (payload: { cwd: string; action: string; rev?: string; message?: string }) =>
      post<JjActionResponse>("/api/jj/action", {
        cwd: payload.cwd || ".",
        action: payload.action,
        rev: payload.rev ?? "@",
        message: payload.message ?? "",
      }),
    diffAudit: (payload: {
      dir: string;
      diff?: string;
      author_provider?: string;
      provider?: string;
    }) =>
      post<DiffAuditResponse>("/api/diff/audit", {
        dir: payload.dir || ".",
        diff: payload.diff ?? "",
        author_provider: payload.author_provider ?? "",
        provider: payload.provider ?? "",
      }),
    raceScorecard: (runIds: string[], runVerify = false, command = "") =>
      post<RaceScorecardResponse>("/api/race/scorecard", {
        run_ids: runIds,
        run_verify: runVerify,
        command,
      }),
    raceAdopt: (payload: {
      winner_run_id: string;
      loser_run_ids: string[];
      base_dir: string;
      apply_changes: boolean;
    }) => post<RaceAdoptResponse>("/api/race/adopt", payload),

    // Pull Requests & Issues
    prsList: (
      dir = ".",
      force = false,
      opts?: { state?: "open" | "closed" | "merged" | "all"; limit?: number },
    ) => {
      const qs = buildQuery([
        ["dir", dir],
        ["force", force ? "1" : ""],
        ["state", opts?.state && opts.state !== "open" ? opts.state : ""],
        ["limit", opts?.limit ? String(opts.limit) : ""],
      ]);
      return get<PrListResponse>(`/api/prs${qs}`);
    },
    prDetail: (number: string, dir = ".") =>
      get<PrDetailResponse>(`/api/prs/${enc(number)}?dir=${enc(dir)}`),
    prViewedGet: (number: string, dir = ".") =>
      get<PrViewedFilesResponse>(`/api/prs/${enc(number)}/viewed?dir=${enc(dir || ".")}`),
    prViewedSet: (number: string, dir: string, path: string, viewed: boolean, head_sha?: string) =>
      post<PrViewedFilesResponse>(`/api/prs/${enc(number)}/viewed`, {
        dir: dir || ".",
        path,
        viewed,
        ...(head_sha ? { head_sha } : {}),
      }),
    prChecks: (number: string, dir = ".", includeLogs = false) =>
      get<PrChecksResponse>(
        `/api/prs/${enc(number)}/checks?dir=${enc(dir)}${includeLogs ? "&logs=1" : ""}`,
      ),
    prRerunFailed: (number: string, dir = ".") =>
      post<PrRerunResponse>(`/api/prs/${enc(number)}/rerun?dir=${enc(dir)}`),
    prInspect: (inspectOpts: {
      url?: string;
      number?: string;
      dir?: string;
      diff?: boolean;
      logs?: boolean;
      force?: boolean;
    }) => {
      const qs = buildQuery([
        ["url", inspectOpts.url],
        ["number", inspectOpts.number],
        ["dir", inspectOpts.dir],
        ["diff", inspectOpts.diff ? "1" : ""],
        ["logs", inspectOpts.logs ? "1" : ""],
        ["force", inspectOpts.force ? "1" : ""],
      ]);
      return get<PrInspectResponse>(`/api/prs/inspect${qs}`);
    },
    prMerge: (payload: {
      url?: string;
      number?: string;
      dir?: string;
      method?: "squash" | "merge" | "rebase";
      delete_branch?: boolean;
    }) =>
      post<PrActionResponse>("/api/prs/merge", {
        url: payload.url ?? "",
        number: payload.number ?? "",
        dir: payload.dir ?? ".",
        method: payload.method ?? "squash",
        delete_branch: payload.delete_branch ?? false,
      }),
    prReady: (payload: { url?: string; number?: string; dir?: string }) =>
      post<PrActionResponse>("/api/prs/ready", {
        url: payload.url ?? "",
        number: payload.number ?? "",
        dir: payload.dir ?? ".",
        method: "",
        delete_branch: false,
      }),
    prRerunByTarget: (payload: { url?: string; number?: string; dir?: string }) =>
      post<PrActionResponse>("/api/prs/rerun", {
        url: payload.url ?? "",
        number: payload.number ?? "",
        dir: payload.dir ?? ".",
        method: "",
        delete_branch: false,
      }),
    prFull: (number: string, dir = ".", opts?: { skipStack?: boolean }) =>
      get<PrFullResponse>(
        `/api/prs/${enc(number)}/full?dir=${enc(dir || ".")}${opts?.skipStack ? "&skip_stack=1" : ""}`,
      ),
    prReviewAction: (
      number: string,
      mode: "comment" | "review" | "reply" | "resolve" | "react",
      payload: {
        dir?: string;
        body?: string;
        event?: string;
        thread_id?: string;
        comment_id?: string;
        reaction?: string;
        resolved?: boolean;
        remove?: boolean;
        path?: string;
        line?: number;
        side?: "RIGHT" | "LEFT";
        start_line?: number;
        start_side?: "RIGHT" | "LEFT";
      },
    ) =>
      post<{ ok: boolean; output?: string; error?: string }>(`/api/prs/${enc(number)}/${mode}`, {
        dir: payload.dir || ".",
        body: payload.body || "",
        event: payload.event || "COMMENT",
        thread_id: payload.thread_id || "",
        comment_id: payload.comment_id || "",
        reaction: payload.reaction || "THUMBS_UP",
        resolved: payload.resolved ?? true,
        remove: payload.remove ?? false,
        path: payload.path || "",
        line: payload.line || 0,
        side: payload.side || "",
        start_line: payload.start_line || 0,
        start_side: payload.start_side || "",
      }),
    prMutate: (
      number: string,
      payload: {
        dir?: string;
        action: string;
        value?: string;
        title?: string;
        body?: string;
        base?: string;
        comment?: string;
        method?: string;
        strip_agent_credits?: boolean;
        delete_branch?: boolean;
      },
    ) =>
      post<{ ok: boolean; output?: string; error?: string }>(`/api/prs/${enc(number)}/mutate`, {
        dir: payload.dir || ".",
        action: payload.action,
        value: payload.value || "",
        title: payload.title || "",
        body: payload.body || "",
        base: payload.base || "",
        comment: payload.comment || "",
        method: payload.method || "squash",
        strip_agent_credits: payload.strip_agent_credits ?? false,
        delete_branch: payload.delete_branch ?? false,
      }),
    prLinkThread: (run_id: string, pr_number: string, pr_url = "", repo_dir = ".", title = "") =>
      post<{ ok: boolean }>("/api/prs/link", { run_id, pr_number, pr_url, repo_dir, title }),
    prGuideSave: (number: string, repo_dir: string, guide_json: string) =>
      post<{ ok: boolean }>(`/api/prs/${enc(number)}/guide`, { repo_dir, guide_json }),
    issuesList: (dir = "", workspace = "") => {
      const qs = buildQuery([
        ["dir", dir],
        ["workspace", workspace],
      ]);
      return get<IssuesListResponse>(`/api/issues${qs}`);
    },
    issueDetail: (number: string, dir = ".") =>
      get<IssueDetailResponse>(`/api/issues/detail?dir=${enc(dir || ".")}&number=${enc(number)}`),
    issueMutate: (payload: {
      dir?: string;
      number: string;
      action: string;
      body?: string;
      value?: string;
      run_id?: string;
      title?: string;
      url?: string;
    }) =>
      post<{ ok: boolean; output?: string; error?: string }>("/api/issues/mutate", {
        dir: payload.dir || ".",
        number: payload.number,
        action: payload.action,
        body: payload.body || "",
        value: payload.value || "",
        run_id: payload.run_id || "",
        title: payload.title || "",
        url: payload.url || "",
      }),

    // Terminals & Lab
    listTerminals: () => get<TerminalInfo[]>("/api/terminals"),
    createTerminal: (payload?: {
      cwd?: string;
      cols?: number;
      rows?: number;
      ssh_target?: string;
    }) =>
      post<TerminalInfo>("/api/terminals", {
        cwd: payload?.cwd ?? ".",
        cols: payload?.cols ?? 90,
        rows: payload?.rows ?? 30,
        ssh_target: payload?.ssh_target ?? "",
      }),
    prewarmTerminal: (payload?: { cwd?: string; cols?: number; rows?: number }) =>
      post<{ ok: boolean }>("/api/terminals/prewarm", {
        cwd: payload?.cwd ?? ".",
        cols: payload?.cols ?? 100,
        rows: payload?.rows ?? 30,
        ssh_target: "",
      }),
    terminalRead: (id: string, after = 0, waitMs = 0) =>
      get<TerminalReadResponse>(
        `/api/terminals/${enc(id)}/read?after=${Math.max(0, Math.floor(after))}&wait=${Math.max(0, Math.floor(waitMs))}`,
      ),
    terminalInput: (id: string, data: string) =>
      post<{ ok: boolean }>(`/api/terminals/${enc(id)}/input`, { data }),
    terminalResize: (id: string, cols: number, rows: number) =>
      post<{ ok: boolean }>(`/api/terminals/${enc(id)}/resize`, { cols, rows }),
    closeTerminal: (id: string) => del<{ ok: boolean }>(`/api/terminals/${enc(id)}`),
    terminalTail: (tailOpts?: { id?: string; dir?: string }) =>
      get<TerminalTailResponse>(
        `/api/terminals/tail?id=${enc(tailOpts?.id ?? "")}&dir=${enc(tailOpts?.dir ?? "")}`,
      ),
    labLanguages: () => get<LabLanguageInfo[]>("/api/lab/languages"),
    labRun: (language: string, source: string, mode: "run" | "check" = "run") =>
      post<LabRunResponse>("/api/lab/run", { language, source, mode }, 45_000),

    // Browser, HTML Preview, Computer Use, Devices, Uploads, Voice
    openExternalUrl: (url: string) => post<OpenUrlResponse>("/api/open-url", { url }),
    htmlPreview: (payload: {
      path?: string;
      html?: string;
      width?: number;
      appearance?: "dark" | "light";
    }) =>
      post<HtmlPreviewResponse>(
        "/api/html/preview",
        {
          path: payload.path ?? "",
          html: payload.html ?? "",
          width: payload.width ?? defaultHtmlPreviewWidth,
          appearance: payload.appearance ?? "dark",
        },
        30_000,
      ),
    browserStatus: () => get<BrowserCommandResponse>("/api/browser/status"),
    browserCommand: (payload: {
      action:
        | "status"
        | "open"
        | "snapshot"
        | "click"
        | "fill"
        | "press"
        | "evaluate"
        | "screenshot"
        | "inspect_at"
        | "errors"
        | "close";
      url?: string;
      target?: string;
      value?: string;
      expression?: string;
    }) =>
      post<BrowserCommandResponse>(
        "/api/browser/command",
        {
          action: payload.action,
          url: payload.url ?? "",
          target: payload.target ?? "",
          value: payload.value ?? "",
          expression: payload.expression ?? "",
        },
        30_000,
      ),
    computerStatus: () => get<ComputerStatusResponse>("/api/computer/status"),
    computerScreenshot: (windowId = 0, showPointer = true) =>
      post<ComputerScreenshotResponse>("/api/computer/screenshot", {
        window_id: windowId,
        show_pointer: showPointer,
      }),
    computerAction: (payload: {
      action: string;
      window_id?: number;
      x?: number;
      y?: number;
      delta_y?: number;
      text?: string;
      key?: string;
      capture_after?: boolean;
      confirmed?: boolean;
    }) =>
      post<ComputerActionResponse>("/api/computer/action", {
        action: payload.action,
        window_id: payload.window_id ?? 0,
        x: payload.x ?? 0,
        y: payload.y ?? 0,
        delta_y: payload.delta_y ?? 0,
        text: payload.text ?? "",
        key: payload.key ?? "",
        capture_after: payload.capture_after ?? false,
        confirmed: payload.confirmed ?? false,
      }),
    computerSafety: (safetyMode: string, halted: boolean) =>
      post<ComputerStatusResponse>("/api/computer/safety", {
        safety_mode: safetyMode,
        halted,
      }),
    devicesList: () =>
      get<{
        devices: DeviceInfo[];
        avds: string[];
        adb_available: boolean;
        emulator_available: boolean;
      }>("/api/devices"),
    deviceAction: (payload: {
      serial?: string;
      action: string;
      x?: number;
      y?: number;
      x2?: number;
      y2?: number;
      value?: string;
      package_id?: string;
    }) =>
      post<{ ok: boolean; image_b64?: string; output?: string; error?: string }>(
        "/api/devices/action",
        {
          serial: payload.serial || "",
          action: payload.action,
          x: payload.x || 0,
          y: payload.y || 0,
          x2: payload.x2 || 0,
          y2: payload.y2 || 0,
          value: payload.value || "",
          package_id: payload.package_id || "",
        },
        30_000,
      ),
    uploadImage: (name: string, data_base64: string) =>
      post<UploadResponse>("/api/uploads", { name, data_base64 }, 60_000),
    uploadFile: (name: string, data_base64: string) =>
      post<UploadResponse>("/api/uploads", { name, data_base64 }, 60_000),
    uploadOpen: (url: string) => {
      const name = url.replace(/^\/api\/uploads\//, "").split("?")[0];
      return post<{ ok: boolean; editor: string; path: string; error: string }>(
        `/api/uploads/${enc(name)}/open`,
      );
    },
    transcribeVoice: (mime_type: string, data_base64: string) =>
      post<VoiceTranscribeResponse>("/api/voice/transcribe", { mime_type, data_base64 }, 60_000),

    // Config, Settings, Sync, Schedules, Permissions, Connections, Import, Bridge
    configGet: () => get<ConfigResponse>("/api/config"),
    configSave: (source: string) => post<SaveConfigResponse>("/api/config", { source }),
    configOpen: () =>
      post<{ ok: boolean; editor: string; path: string; error: string }>("/api/config/open"),
    settingsGet: () => get<AppSettings>("/api/settings"),
    settingsSave: (payload: AppSettings) => put<AppSettings>("/api/settings", payload),
    syncStateGet: () => get<SyncStatePayload>("/api/sync/state"),
    syncStateSave: (payload: Omit<SyncStatePayload, "updated_at">) =>
      put<SyncStatePayload>("/api/sync/state", { ...payload, updated_at: 0 }),
    queuedList: () => get<QueuedMessagesResponse>("/api/queued"),
    runQueueSave: (runId: string, items: ReadonlyArray<{ id: string }>) =>
      put<RunQueueResponse>(`/api/runs/${enc(runId)}/queue`, {
        items: items.map((it) => ({ id: it.id, item_json: JSON.stringify(it) })),
      }),
    runQueueClaim: (runId: string, id: string) =>
      post<RunQueueClaimResponse>(`/api/runs/${enc(runId)}/queue/claim`, { id }),
    schedulesList: () => get<ScheduleRecord[]>("/api/schedules"),
    scheduleCreate: (payload: {
      name: string;
      workspace: string;
      workflow?: string;
      provider?: string;
      model?: string;
      prompt: string;
      cwd?: string;
      interval_mins: number;
    }) =>
      post<ScheduleRecord>("/api/schedules", {
        name: payload.name,
        workspace: payload.workspace || defaultWorkspace,
        workflow: payload.workflow ?? "quick",
        provider: payload.provider ?? "",
        model: payload.model ?? "",
        prompt: payload.prompt,
        cwd: payload.cwd ?? ".",
        interval_mins: payload.interval_mins || 60,
      }),
    scheduleToggle: (id: string, enabled?: boolean) =>
      post<{ ok: boolean }>(
        `/api/schedules/${enc(id)}/toggle`,
        enabled !== undefined ? { enabled } : {},
      ),
    scheduleDelete: (id: string) => del<{ ok: boolean }>(`/api/schedules/${enc(id)}`),
    scheduleUpdate: (
      id: string,
      payload: Partial<ScheduleRecord> & {
        webhook_secret?: string;
        clear_webhook_secret?: boolean;
        [key: string]: unknown;
      },
    ) =>
      put<{ ok: boolean }>(`/api/schedules/${enc(id)}`, {
        name: payload.name || "Recurring Check",
        workspace: payload.workspace || defaultWorkspace,
        workflow: payload.workflow || "quick",
        provider: payload.provider || "",
        model: payload.model || "",
        prompt: payload.prompt || "",
        cwd: payload.cwd || ".",
        interval_mins: payload.interval_mins || 60,
        schedule_type: payload.schedule_type || "interval",
        weekdays: payload.weekdays || "",
        run_at: payload.run_at || "",
        gate_script: payload.gate_script || "",
        thread_mode: payload.thread_mode || "new",
        target_run_id: payload.target_run_id || "",
        workspace_mode: payload.workspace_mode || "checkout",
        webhook_secret: payload.webhook_secret || "",
        ...(payload.clear_webhook_secret ? { clear_webhook_secret: true } : {}),
        webhook_filter: payload.webhook_filter || "",
        coalesce_secs: payload.coalesce_secs || 0,
      }),
    scheduleDeliveries: (id: string) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      get<{ deliveries: any[] }>(`/api/schedules/${enc(id)}/deliveries`),
    permissionsAudit: () => get<PermissionAuditResponse>("/api/permissions/audit"),
    permissionsRevoke: (run_id: string) =>
      post<{ ok: boolean }>("/api/permissions/revoke", { run_id }),
    connectionsList: () => get<ConnectionsListResponse>("/api/connections"),
    connectionSave: (payload: {
      id?: string;
      kind: string;
      name: string;
      enabled?: boolean;
      endpoint?: string;
      command?: string;
      args?: string;
      model?: string;
      api_key_env?: string;
      target?: string;
      scope?: string;
    }) =>
      post<ConnectionRecord>("/api/connections", {
        id: payload.id ?? "",
        kind: payload.kind,
        name: payload.name,
        enabled: payload.enabled ?? true,
        endpoint: payload.endpoint ?? "",
        command: payload.command ?? "",
        args: payload.args ?? "",
        model: payload.model ?? "",
        api_key_env: payload.api_key_env ?? "",
        target: payload.target ?? "",
        scope: payload.scope ?? "global",
      }),
    connectionToggle: (id: string) => post<{ ok: boolean }>(`/api/connections/${enc(id)}/toggle`),
    connectionTest: (id: string) =>
      post<ConnectionTestResponse>(`/api/connections/${enc(id)}/test`),
    connectionDelete: (id: string) => del<{ ok: boolean }>(`/api/connections/${enc(id)}`),
    mcpDiscovered: () => get<{ servers: DiscoveredMcpServer[] }>("/api/mcp/discovered"),
    bridgeTest: (message = "") => post<BridgeTestResponse>("/api/bridge/test", { message }),
    importScan: () => get<ImportScanResponse>("/api/import/scan", 30_000),
    importApply: (payload: {
      threads: Array<{
        source: string;
        external_id: string;
        workspace: string;
        source_path: string;
      }>;
      mcps: Array<{
        name: string;
        command: string;
        args: string;
        endpoint: string;
        scope: string;
      }>;
    }) => post<ImportApplyResponse>("/api/import/apply", payload, 45_000),
    importFile: (payload: {
      filename?: string;
      content: string;
      kind?: "auto" | "chat" | "mcp";
      title?: string;
      workspace?: string;
      cwd?: string;
      provider?: string;
    }) =>
      post<ImportFileResponse>("/api/import/file", {
        filename: payload.filename ?? "",
        content: payload.content,
        kind: payload.kind ?? "auto",
        title: payload.title ?? "",
        workspace: payload.workspace ?? "home",
        cwd: payload.cwd ?? ".",
        provider: payload.provider ?? "",
      }),
    syncRun: (runId: string) =>
      post<{
        ok: boolean;
        changed: boolean;
        run_id: string;
        source: string;
        step_count: number;
        detail: string;
      }>(`/api/runs/${enc(runId)}/sync`),
    syncAllImported: () =>
      post<{ ok: boolean; synced_count: number; checked_count: number }>(
        "/api/import/sync",
        {},
        45_000,
      ),

    // Usage, Analytics, Budget, Pricing, Provider Instances
    usageSummary: () => get<UsageSummaryResponse>("/api/usage"),
    usageDashboard: (period: "24h" | "7d" | "30d" = "7d") =>
      get<UsageDashboardResponse>(`/api/usage/dashboard?period=${period}`),
    usagePricingSave: (payload: {
      model_id: string;
      map_to?: string;
      input_per_m: number;
      output_per_m: number;
      cache_read_per_m?: number;
      cache_write_per_m?: number;
    }) =>
      put<{ ok: boolean }>("/api/usage/pricing", {
        model_id: payload.model_id,
        map_to: payload.map_to || "",
        input_per_m: payload.input_per_m,
        output_per_m: payload.output_per_m,
        cache_read_per_m: payload.cache_read_per_m ?? -1,
        cache_write_per_m: payload.cache_write_per_m ?? -1,
      }),
    analyticsGet: () => get<AnalyticsResponse>("/api/analytics"),
    budgetStatus: () => get<BudgetStatusResponse>("/api/budget/status"),
    providerInstancesList: () =>
      get<{ instances: ProviderInstanceRecord[] }>("/api/provider-instances"),
    providerInstancesUpsert: (
      payload: Partial<ProviderInstanceRecord> & { driver: string; display_name: string },
    ) =>
      post<{ ok: boolean; run_id: string }>("/api/provider-instances", {
        id: payload.id || "",
        driver: payload.driver,
        display_name: payload.display_name,
        instance_label: payload.instance_label || "",
        accent_color: payload.accent_color || "",
        shadow_home: payload.shadow_home || "",
        cli_args: payload.cli_args || "",
        env_json: payload.env_json ?? "",
        model: payload.model || "",
      }),
    providerInstancesDelete: (id: string) =>
      del<{ ok: boolean }>(`/api/provider-instances/${enc(id)}`),

    // Secrets Vault, Diagnostics, Storage Maintenance, Editors, Ports, SSH, About, Guest Shares
    secretsList: () => get<SecretListResponse>("/api/secrets"),
    secretsUpsert: (key: string, value: string, source = "") =>
      put<{ ok: boolean }>("/api/secrets", { key, value, source }),
    secretsDelete: (key: string) => del<{ ok: boolean }>(`/api/secrets/${enc(key)}`),
    secretsTest: (key: string, value = "") =>
      post<SecretTestResponse>("/api/secrets/test", { key, value }),
    diagnosticsResources: () => get<DiagnosticsResourcesResponse>("/api/diagnostics/resources"),
    diagnosticsKill: (pid: number, signal: "SIGINT" | "SIGTERM" | "SIGKILL" = "SIGTERM") =>
      post<{ ok: boolean }>("/api/diagnostics/kill", { pid, signal }),
    maintenanceStorage: () => get<StorageMaintenanceResponse>("/api/maintenance/storage"),
    maintenanceVacuum: () => post<{ ok: boolean }>("/api/maintenance/vacuum"),
    maintenanceCleanup: (target: "worktrees" | "logs" | "browser" | "all", inactive_days = 7) =>
      post<{ ok: boolean; removed: string[]; freed_bytes: number }>("/api/maintenance/cleanup", {
        target,
        inactive_days,
      }),
    editorsList: () => get<{ editors: ExternalEditorItem[] }>("/api/editors"),
    editorsOpen: (path: string, editor_id = "auto", line = 0, col = 0) =>
      post<{ ok: boolean; editor?: string; error?: string }>("/api/editors/open", {
        editor_id,
        path,
        line,
        col,
      }),
    portsScan: () => get<{ ports: DiscoveredPortItem[] }>("/api/ports"),
    sshHostsList: () => get<{ hosts: SshHostItem[] }>("/api/ssh-hosts"),
    aboutGet: () => get<AboutInfoResponse>("/api/about"),
    cliInstallPath: () => post<{ ok: boolean; run_id?: string }>("/api/cli/install-path"),
    registerPushToken: (push_token: string) =>
      post<{ ok: boolean }>("/api/connect/push-token", { push_token }),
    guestSharesList: (runId = "") =>
      get<{ shares: GuestShareItem[]; pending_messages: GuestMessageItem[] }>(
        `/api/guest/shares${runId ? `?run_id=${enc(runId)}` : ""}`,
      ),
    guestShareCreate: (run_id: string, label = "", allow_messages = true) =>
      post<{ ok: boolean; token: string; url_path: string }>("/api/guest/shares", {
        run_id,
        label,
        allow_messages,
      }),
    guestShareRevoke: (token: string) => del<{ ok: boolean }>(`/api/guest/shares/${enc(token)}`),
    guestState: (token: string) =>
      get<{
        ok: boolean;
        revoked?: boolean;
        error?: string;
        allow_messages?: boolean;
        detail?: RunDetailResponse;
      }>("/api/guest/state", undefined, { "X-Guest-Token": token }),
    guestMessagePost: (token: string, guest_name: string, text: string) =>
      post<{ ok: boolean }>("/api/guest/message", { guest_name, text }, undefined, {
        "X-Guest-Token": token,
      }),
    guestMessageDecide: (mid: number, approve: boolean) =>
      post<{ ok: boolean }>(`/api/guest/messages/${mid}/${approve ? "approve" : "deny"}`),
  };
}

export type CoreApi = ReturnType<typeof createCoreApi>;

export type HostBoundCoreApi<H> = {
  [K in keyof CoreApi]: (host: H, ...args: Parameters<CoreApi[K]>) => ReturnType<CoreApi[K]>;
};

/**
 * Binds every method of `CoreApi` to accept a leading `host` argument (e.g. Mobile's `PairedHost`).
 * Caches the bound client per host object reference via WeakMap for zero per-call overhead.
 */
export function createHostBoundCoreApi<H extends object>(
  makeTransport: (host: H) => CoreTransport,
  opts?: CoreApiOptions,
): HostBoundCoreApi<H> {
  const cache = new WeakMap<H, CoreApi>();
  const forHost = (host: H): CoreApi => {
    let client = cache.get(host);
    if (!client) {
      client = createCoreApi(makeTransport(host), opts);
      cache.set(host, client);
    }
    return client;
  };

  const template = createCoreApi(
    (() => {
      throw new Error("CoreApi template invoked directly");
    }) as CoreTransport,
    opts,
  );

  const bound = {} as Record<string, (host: H, ...args: unknown[]) => unknown>;
  for (const key of Object.keys(template) as Array<keyof CoreApi>) {
    bound[key] = (host: H, ...args: unknown[]) => {
      const client = forHost(host);
      return (client[key] as (...a: unknown[]) => unknown)(...args);
    };
  }
  return bound as HostBoundCoreApi<H>;
}
