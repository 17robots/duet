export interface ProviderStatus {
  id: string;
  label: string;
  kind: string;
  model: string;
  command: string;
  endpoint: string;
  api_key_env?: string;
  available: boolean;
  detail: string;
  auth_status?: string;
  login_cmd?: string;
}

export interface ProviderMutationResponse {
  ok: boolean;
  error: string;
  default_provider: string;
  providers: ProviderStatus[];
}

export interface StepDef {
  id: string;
  title: string;
  kind: "agent" | "shell" | "gate" | string;
  provider: string;
  model: string;
  needs: string[];
  prompt: string;
  system: string;
  command: string;
  approval: boolean;
  retry: number;
}

export interface WorkflowDef {
  name: string;
  description: string;
  cwd: string;
  steps: StepDef[];
}

export interface WorkflowFileInfo {
  file: string;
  valid: boolean;
  error: string;
  workflow: WorkflowDef;
}

export interface RunRecord {
  id: string;
  workspace: string;
  workflow_name: string;
  title?: string;
  prompt: string;
  status: string;
  cwd: string;
  session_id: string;
  archived: boolean;
  pinned?: boolean;
  settled_at?: number;
  settle_note?: string;
  parent_run_id?: string;
  thread_kind?: string;
  role?: string;
  worktree_path?: string;
  worktree_branch?: string;
  vcs_kind?: string;
  effort?: string;
  interaction_mode?: string;
  resume_at?: number;
  rate_limit_msg?: string;
  input_tokens?: number;
  output_tokens?: number;
  cost_micros?: number;
  created_at: number;
  updated_at: number;
  finished_at: number;
  error: string;
  external_ref?: string;
  verify_loop_max?: number;
  verify_loop_cmd?: string;
  context_tokens?: number;
}

export function importSourceLabel(externalRef?: string, workflowName?: string): string {
  const ref = (externalRef || "").trim();
  if (ref.startsWith("t3code:")) return "T3 Code";
  if (ref.startsWith("codex:")) return "Codex";
  if (ref.startsWith("claude:")) return "Claude Code";
  if (ref.startsWith("opencode:")) return "OpenCode";
  if (ref.startsWith("cursor:")) return "Cursor";
  if (workflowName === "import") return "Imported";
  return "";
}

export interface StepRecord {
  run_id: string;
  step_id: string;
  title: string;
  kind: string;
  provider: string;
  model: string;
  needs: string[];
  prompt: string;
  system: string;
  command: string;
  status: string;
  approval_required: boolean;
  approved: boolean;
  retry_max: number;
  attempt: number;
  output: string;
  diff_snapshot?: string;
  op_id?: string;
  error: string;
  started_at: number;
  finished_at: number;
  seq: number;
}

export interface EventRecord {
  id: number;
  run_id: string;
  step_id: string;
  kind: string;
  text: string;
  ts: number;
}

export interface SubagentSummary {
  run: RunRecord;
  steps: StepRecord[];
  events: EventRecord[];
}

export interface RunPromptRecord {
  id: string;
  run_id: string;
  step_id: string;
  title: string;
  description: string;
  spec_json: string;
  status: string;
  response_json: string;
  is_secret: boolean;
  created_at: number;
  answered_at: number;
}

export interface HtmlRenderResponse {
  ok: boolean;
  id: string;
  title: string;
  url: string;
  height: number;
  error?: string;
}

export interface HtmlRenderEventPayload {
  id: string;
  title: string;
  url: string;
  height?: number;
}

export interface HtmlPreviewResponse {
  ok: boolean;
  width: number;
  content_height: number;
  screenshot_path: string;
  screenshot_url: string;
  console_json: string;
  error?: string;
}

export interface BrowserCommandResponse {
  ok: boolean;
  running: boolean;
  url: string;
  title: string;
  elements: string;
  text: string;
  value_json: string;
  screenshot_path: string;
  screenshot_url: string;
  error?: string;
}

export interface PrViewedFilesResponse {
  pr_number: string;
  files: string[];
}

export interface PrCheckItem {
  name: string;
  state: string;
  bucket: string;
  workflow: string;
  link: string;
}

export interface PrChecksResponse {
  ok: boolean;
  pr_number: string;
  checks: PrCheckItem[];
  failed_logs: string;
  error?: string;
}

export interface PrRerunResponse {
  ok: boolean;
  message: string;
  error?: string;
}

export interface RunDetailResponse {
  run: RunRecord;
  steps: StepRecord[];
  events: EventRecord[];
  children?: SubagentSummary[];
  prompts?: RunPromptRecord[];
  total_steps?: number;
  has_earlier_steps?: boolean;
}

export interface BootstrapResponse {
  default_provider: string;
  port: number;
  providers: ProviderStatus[];
  workflows: WorkflowFileInfo[];
  runs: RunRecord[];
}

export interface ValidateWorkflowResponse {
  valid: boolean;
  error: string;
  workflow: WorkflowDef;
}

export type ColumnWidthPreset = "narrow" | "half" | "wide" | "full";

export interface TerminalInfo {
  id: string;
  shell: string;
  cwd: string;
  exited: boolean;
}

export interface LabLanguageInfo {
  id: string;
  label: string;
  ext: string;
  tool: string;
  available: boolean;
  supports_check: boolean;
  detail: string;
}

export interface LabRunResponse {
  ok: boolean;
  exit_code: number;
  timed_out: boolean;
  duration_ms: number;
  stdout: string;
  stderr: string;
}

export interface FileTreeEntry {
  path: string;
  name: string;
  is_dir: boolean;
  depth: number;
}

export interface FileReadResponse {
  path: string;
  size: number;
  binary: boolean;
  content: string;
}

export interface GitChangedFile {
  status: string;
  path: string;
}

export interface GitCommitInfo {
  hash: string;
  subject: string;
  when: string;
  author: string;
}

export interface GitOverviewResponse {
  is_repo: boolean;
  branch: string;
  diff_label: string;
  diff: string;
  changed: GitChangedFile[];
  commits: GitCommitInfo[];
}

export interface PrSummary {
  number: string;
  title: string;
  state: string;
  author: string;
  head_ref: string;
  base_ref: string;
  url: string;
  updated_at: string;
  is_draft: boolean;
}

export interface PrListResponse {
  available: boolean;
  error: string;
  prs: PrSummary[];
}

export interface PrDetailResponse {
  number: string;
  title: string;
  body: string;
  state: string;
  author: string;
  head_ref: string;
  base_ref: string;
  url: string;
  diff: string;
  error: string;
}

export interface ConfigResponse {
  path: string;
  source: string;
  default_provider: string;
  port: number;
  database: string;
  workflows_dir: string;
}

export interface SaveConfigResponse {
  ok: boolean;
  error: string;
  default_provider: string;
  providers: ProviderStatus[];
}

export interface SkillInfo {
  name: string;
  description: string;
  source: string;
  path: string;
}

export interface SkillReadResponse {
  name: string;
  description: string;
  source: string;
  content: string;
}

export interface CommandInfo {
  name: string;
  description: string;
  source: string;
  path: string;
}

export interface CommandReadResponse {
  name: string;
  description: string;
  source: string;
  content: string;
}

export interface UploadResponse {
  name: string;
  path: string;
  url: string;
  size: number;
}

export interface FileWriteResponse {
  ok: boolean;
  path: string;
  size: number;
  error: string;
}

export interface FileSearchHit {
  path: string;
  line: number;
  text: string;
}

export interface FileSearchResponse {
  query: string;
  hits: FileSearchHit[];
  truncated: boolean;
}

export interface GitDiffStatResponse {
  is_repo: boolean;
  branch: string;
  files: number;
  insertions: number;
  deletions: number;
}

export interface TerminalTailResponse {
  id: string;
  cwd: string;
  output: string;
}

export interface BoardNoteRecord {
  id: number;
  run_id: string;
  author: string;
  topic: string;
  content: string;
  files: string;
  created_at: number;
}

export interface ProjectMemoryRecord {
  workspace: string;
  cwd: string;
  content: string;
  updated_at: number;
}

export interface WorkspaceSummaryItem {
  workspace: string;
  cwd: string;
  active_runs: number;
  running_runs: number;
  settled_runs: number;
}

export interface OpenPanePayload {
  kind: "diff" | "files" | "preview" | "terminal" | "thread" | string;
  workspace?: string;
  dir?: string;
  target?: string;
}

export interface ScheduleRecord {
  id: string;
  name: string;
  workspace: string;
  workflow: string;
  provider: string;
  model: string;
  prompt: string;
  cwd: string;
  interval_mins: number;
  enabled: boolean;
  last_run_at: number;
  next_run_at: number;
  created_at: number;
}

export interface JjChangeInfo {
  change_id: string;
  commit_id: string;
  bookmarks: string;
  description: string;
  empty: boolean;
  conflict: boolean;
  working_copy: boolean;
  author: string;
  when: string;
}

export interface JjWorkspaceInfo {
  name: string;
  change_id: string;
  description: string;
}

export interface JjStatusResponse {
  is_jj: boolean;
  is_git: boolean;
  root: string;
  jj_version: string;
  git_version: string;
  current_change_id: string;
  op_id: string;
  diff_rev: string;
  diff: string;
  changes: JjChangeInfo[];
  workspaces: JjWorkspaceInfo[];
  error: string;
}

export interface JjActionResponse {
  ok: boolean;
  output: string;
  error: string;
}

export interface VcsToolsStatus {
  jj_available: boolean;
  jj_version: string;
  git_available: boolean;
  git_version: string;
  gh_available: boolean;
  gh_version: string;
  ssh_available: boolean;
  tailscale_available: boolean;
}

export type ConnectionKind = "provider" | "mcp" | "remote" | "webhook";

export interface ConnectionRecord {
  id: string;
  kind: ConnectionKind | string;
  name: string;
  enabled: boolean;
  endpoint: string;
  command: string;
  args: string;
  model: string;
  api_key_env: string;
  target: string;
  scope: string;
  status: string;
  detail: string;
  created_at: number;
  updated_at: number;
}

export interface ConnectionsListResponse {
  connections: ConnectionRecord[];
  tools: VcsToolsStatus;
}

export interface ConnectionTestResponse {
  ok: boolean;
  status: string;
  detail: string;
  latency_ms: number;
}

export interface AppSettings {
  vcs_preferred: "auto" | "jj" | "git" | string;
  vcs_base_ref: string;
  vcs_auto_cleanup: boolean;
  default_effort: string;
  default_mode: string;
  auto_minimize_sides: boolean;
  notify_enabled: boolean;
  sound_enabled?: boolean;
  workspace_presets_json?: string;
  system_prompt?: string;
  post_edit_hook?: string;
  auto_audit_conductor?: boolean;
  telegram_bot_token?: string;
  telegram_chat_id?: string;
  discord_webhook_url?: string;
  github_token?: string;
  github_repos?: string;
  linear_api_key?: string;
  linear_team_key?: string;
  gitlab_url?: string;
  gitlab_token?: string;
  jira_url?: string;
  jira_email?: string;
  jira_token?: string;
  hidden_providers?: string;
  discord_bot_token?: string;
  discord_channel_id?: string;
  webhook_trigger_secret?: string;
  webhook_trigger_label?: string;
  permission_policy?: PermissionPolicy;
  dangerous_cmd_guard?: boolean;
  provider_permissions_json?: string;
  daily_budget_usd?: string;
  thread_budget_usd?: string;
  auto_compact_enabled?: boolean;
  auto_compact_pct?: number;
  auto_compact_idle?: boolean;
}

export type PermissionPolicy = "read_only" | "ask" | "accept_edits" | "full_auto";

export interface ProviderPermissionOverride {
  policy?: "" | PermissionPolicy;
  sandbox?: "" | "read-only" | "workspace-write" | "danger-full-access";
  allowed_tools?: string;
  disallowed_tools?: string;
  extra_args?: string;
}

export interface ApprovalAuditEntry {
  ts: number;
  run_id: string;
  tool: string;
  detail: string;
  decision: string;
  reason: string;
}

export interface ActiveThreadAllowlist {
  run_id: string;
  tools: string[];
}

export interface PermissionAuditResponse {
  entries: ApprovalAuditEntry[];
  allowlists: ActiveThreadAllowlist[];
}

export interface VoiceTranscribeResponse {
  ok: boolean;
  text: string;
  engine: string;
  error: string;
}

export interface WorkspacePreset {
  dev_cmd: string;
  preview_url: string;
}

export interface SettleInfoResponse {
  run_id: string;
  cwd: string;
  vcs_kind: string;
  branch: string;
  worktree_path: string;
  has_changes: boolean;
  changed_count: number;
  diff_stat: string;
}

export interface SettleRunResponse {
  ok: boolean;
  run_id: string;
  committed: boolean;
  cleaned: boolean;
  error: string;
}

export interface SettleAllResponse {
  ok: boolean;
  settled_count: number;
}

export interface CompactRunResponse {
  ok: boolean;
  run_id: string;
  step_id?: string;
  summary: string;
  compacted_turns?: number;
  estimated_tokens?: number;
  ai_summarized?: boolean;
}

export interface RunSearchHit {
  run: RunRecord;
  snippet: string;
  match_source: string;
}

export interface RunExportResponse {
  filename: string;
  markdown: string;
}

export interface UsageBucket {
  key: string;
  runs: number;
  input_tokens: number;
  output_tokens: number;
  cost_micros: number;
}

export interface UsageSummaryResponse {
  total_runs: number;
  active_runs: number;
  settled_runs: number;
  input_tokens: number;
  output_tokens: number;
  cost_micros: number;
  by_workspace: UsageBucket[];
  by_provider: UsageBucket[];
}

export interface VcsShipCheck {
  name: string;
  status: string;
  conclusion: string;
}

export interface VcsShipStatusResponse {
  is_repo: boolean;
  vcs_kind: string;
  branch: string;
  has_changes: boolean;
  changed_count: number;
  diff_stat: string;
  pr_number: string;
  pr_title: string;
  pr_url: string;
  pr_state: string;
  checks: VcsShipCheck[];
}

export interface VcsCommitResponse {
  ok: boolean;
  vcs_kind: string;
  output: string;
  error: string;
}

export interface VcsPrCreateResponse {
  ok: boolean;
  url: string;
  output: string;
  error: string;
}

export interface PrInspectResponse {
  ok: boolean;
  number: string;
  repo: string;
  title: string;
  body: string;
  state: string;
  is_draft: boolean;
  author: string;
  head_ref: string;
  base_ref: string;
  url: string;
  additions: number;
  deletions: number;
  changed_files: number;
  review_decision: string;
  mergeable: string;
  updated_at: string;
  checks: PrCheckItem[];
  checks_pass: number;
  checks_fail: number;
  checks_pending: number;
  failed_logs: string;
  diff: string;
  error: string;
}

export interface PrActionResponse {
  ok: boolean;
  message: string;
  url: string;
  error: string;
}

export interface OpenUrlResponse {
  ok: boolean;
  opener: string;
  url: string;
  error: string;
}

export interface HandoffRunResponse {
  ok: boolean;
  mode: string;
  remote_run_id: string;
  remote_url: string;
  ssh_target: string;
  ssh_cwd: string;
  ssh_cmd: string;
  detail: string;
  error: string;
}

export interface DiscoveredTool {
  id: string;
  name: string;
  category: "agent" | "vcs" | "tool" | string;
  binary: string;
  path: string;
  found: boolean;
  version: string;
  latest_version: string;
  update_available: boolean;
  auth_status: "logged_in" | "api_key" | "not_logged_in" | "local" | "not_installed" | string;
  auth_detail: string;
  update_cmd: string;
}

export interface DiscoveryResponse {
  tools: DiscoveredTool[];
  checked_updates_at: number;
}

export interface DiscoveredProject {
  name: string;
  path: string;
  vcs: "jj" | "git" | "";
}

export interface ProjectDiscoverResponse {
  default_parent: string;
  projects: DiscoveredProject[];
}

export interface CreateProjectResponse {
  ok: boolean;
  name: string;
  path: string;
  vcs: string;
  error: string;
}

export interface NiriColumn {
  id: string;
  /** One or more stacked pane IDs: run IDs (`run-*`), drafts (`draft-*`), terminals (`term-*`), files (`files-*`), diffs (`diff-*`), or previews (`preview-*`). */
  runIds: string[];
  /** Focused pane index inside this column. */
  activePane: number;
  width: ColumnWidthPreset;
  /** Niri toggle-column-tabbed-display: overlap windows in this column with a tab rail. */
  tabbed?: boolean;
  /** Collapsed in-place on the Niri strip as a slim vertical spine. */
  collapsed?: boolean;
  /** Optional custom pixel width set by dragging the right column edge (cleared on preset switch or double-click). */
  customWidthPx?: number;
}

export interface ImportProjectItem {
  source: string;
  name: string;
  path: string;
  vcs: string;
  exists: boolean;
}

export interface ImportThreadItem {
  source: string;
  external_id: string;
  external_ref: string;
  title: string;
  cwd: string;
  project_name: string;
  provider: string;
  model: string;
  session_id: string;
  resumable: boolean;
  message_count: number;
  updated_at: number;
  already_imported: boolean;
  settled?: boolean;
  source_path: string;
}

export interface ImportMcpItem {
  source: string;
  name: string;
  command: string;
  args: string;
  endpoint: string;
  scope: string;
  already_imported: boolean;
}

export interface ImportSourceSummary {
  id: string;
  label: string;
  detected: boolean;
  location: string;
  project_count: number;
  thread_count: number;
  mcp_count: number;
  detail: string;
}

export interface ImportScanResponse {
  sources: ImportSourceSummary[];
  projects: ImportProjectItem[];
  threads: ImportThreadItem[];
  mcps: ImportMcpItem[];
  shared_skills_count: number;
}

export interface ImportedRunInfo {
  run_id: string;
  workspace: string;
  title: string;
  source: string;
  resumable: boolean;
  settled?: boolean;
}

export interface ImportApplyResponse {
  ok: boolean;
  imported_runs: ImportedRunInfo[];
  skipped_threads: number;
  imported_mcps: number;
  skipped_mcps: number;
  errors: string[];
}

export interface ImportFileResponse {
  ok: boolean;
  kind: "chat" | "mcp" | string;
  run_id: string;
  workspace: string;
  title: string;
  turn_count: number;
  imported_mcps: number;
  skipped_mcps: number;
  error: string;
}

export interface PairedDeviceRecord {
  id: string;
  name: string;
  platform: string;
  last_ip: string;
  created_at: number;
  last_seen_at: number;
}

export interface ActivePairingCode {
  code: string;
  expires_at: number;
  qr_payload: string;
  deep_link: string;
}

export interface ConnectStatusResponse {
  host_name: string;
  port: number;
  bind_mode: string;
  tailscale_online: boolean;
  tailscale_ip: string;
  tailscale_dns: string;
  lan_ip: string;
  public_url: string;
  primary_url: string;
  urls: string[];
  pairing: ActivePairingCode;
  devices: PairedDeviceRecord[];
}

export interface SyncStatePayload {
  version: number;
  workspaces_json: string;
  workspace_dirs_json: string;
  active_workspace: string;
  read_cursors_json: string;
  updated_at: number;
}

export interface TailscaleServeResponse {
  ok: boolean;
  mode: string;
  url: string;
  output: string;
  error: string;
  status: ConnectStatusResponse;
}

export interface LinkedRemoteHost {
  id: string;
  name: string;
  url: string;
  created_at: number;
}

export interface PairRemoteHostResponse {
  ok: boolean;
  host: LinkedRemoteHost;
  error: string;
}

export interface RemoteLaunchResponse {
  ok: boolean;
  remote_run_id: string;
  remote_url: string;
  error: string;
}

export interface ProjectContextResponse {
  cwd: string;
  rules_files: string[];
  verify_cmd: string;
  verify_label: string;
}

export interface ProjectVerifyResponse {
  ok: boolean;
  command: string;
  exit_code: number;
  duration_ms: number;
  output: string;
}


export interface ComputerOutputInfo {
  name: string;
  width: number;
  height: number;
}

export interface ComputerWindowInfo {
  id: number;
  title: string;
  app_id: string;
  workspace_id: number;
  is_focused: boolean;
}

export interface ComputerActionLog {
  id: number;
  ts: number;
  action: string;
  target: string;
  ok: boolean;
  detail: string;
  screenshot_url: string;
}

export interface ComputerStatusResponse {
  ok: boolean;
  session_type: string;
  desktop: string;
  screenshot_backend: string;
  input_backend: string;
  clipboard_backend: string;
  input_install_hint: string;
  safety_mode: "observe" | "confirm" | "auto" | string;
  halted: boolean;
  outputs: ComputerOutputInfo[];
  windows: ComputerWindowInfo[];
  recent_actions: ComputerActionLog[];
}

export interface ComputerScreenshotResponse {
  ok: boolean;
  url: string;
  path: string;
  target: string;
  ts: number;
  error: string;
}

export interface ComputerActionResponse {
  ok: boolean;
  action: string;
  detail: string;
  output: string;
  screenshot_url: string;
  screenshot_path: string;
  error: string;
}

export interface RelayStatusResponse {
  enabled: boolean;
  connected: boolean;
  url: string;
  machine_id: string;
  machine_name: string;
  public_machine_url: string;
  has_secret: boolean;
  last_error: string;
  last_ping_at: number;
}

export interface RelayMachineInfo {
  id: string;
  name: string;
  online: boolean;
  last_seen: number;
  url: string;
}

export interface RemoteSessionResponse {
  ok: boolean;
  id: string;
  name: string;
  url: string;
  token: string;
  error: string;
}

export interface DiffAuditFinding {
  file: string;
  line: number;
  severity: "bug" | "edge" | "nit" | string;
  title: string;
  comment: string;
}

export interface DiffAuditResponse {
  ok: boolean;
  reviewer_provider: string;
  reviewer_model: string;
  summary: string;
  findings: DiffAuditFinding[];
  error: string;
}

export interface IssueSummary {
  source?: "github" | "linear" | "gitlab" | "jira" | string;
  key?: string;
  number: number;
  title: string;
  state: string;
  author: string;
  labels: string[];
  url: string;
  updated_at: string;
  workspace: string;
  dir: string;
}

export interface IssuesListResponse {
  available: boolean;
  items: IssueSummary[];
  error: string;
}

export interface BridgeTestResponse {
  ok: boolean;
  detail: string;
  error: string;
}

export interface RaceEntryResult {
  run_id: string;
  provider: string;
  model: string;
  status: string;
  worktree_branch: string;
  worktree_path: string;
  additions: number;
  deletions: number;
  files_changed: number;
  verify_ran: boolean;
  verify_ok: boolean;
  verify_ms: number;
  verify_output: string;
  duration_ms: number;
  cost_micros: number;
}

export interface RaceScorecardResponse {
  entries: RaceEntryResult[];
}

export interface RaceAdoptResponse {
  ok: boolean;
  applied: boolean;
  cleaned_losers: number;
  detail: string;
  error: string;
}

export interface ConflictFileEntry {
  file: string;
  run_ids: string[];
  branches: string[];
  titles: string[];
}

export interface WorktreeThreadItem {
  run_id: string;
  title: string;
  status: string;
  branch: string;
  worktree_path: string;
  files: string[];
  additions: number;
  deletions: number;
  overlapping: boolean;
}

export interface ConflictRadarResponse {
  dir: string;
  worktrees: WorktreeThreadItem[];
  overlaps: ConflictFileEntry[];
}

export interface MergeWorktreeResponse {
  ok: boolean;
  merged: boolean;
  verified: boolean;
  cleaned: boolean;
  conflict_files: string[];
  detail: string;
  error: string;
}

export interface KnowledgeDocItem {
  id: string;
  label: string;
  path: string;
  exists: boolean;
  content: string;
}

export interface KnowledgeListResponse {
  dir: string;
  workspace: string;
  memory: ProjectMemoryRecord;
  docs: KnowledgeDocItem[];
  skills: SkillInfo[];
}

export interface ProviderMetricItem {
  provider: string;
  total_runs: number;
  completed_runs: number;
  failed_runs: number;
  avg_duration_ms: number;
  input_tokens: number;
  output_tokens: number;
  cost_micros: number;
}

export interface AnalyticsResponse {
  total_runs: number;
  total_cost_micros: number;
  total_input_tokens: number;
  total_output_tokens: number;
  by_provider: ProviderMetricItem[];
  by_workspace: UsageBucket[];
}

export interface SaveWorkflowResponse {
  ok: boolean;
  file: string;
  workflow: WorkflowFileInfo;
  error: string;
}

export interface GitBranchInfo {
  name: string;
  current: boolean;
  upstream: string;
  subject: string;
}

export interface GitStashItem {
  ref_name: string;
  message: string;
}

export interface GitBranchesResponse {
  current: string;
  branches: GitBranchInfo[];
  stashes: GitStashItem[];
  error: string;
}

export interface GitCommitMsgResponse {
  ok: boolean;
  message: string;
  provider: string;
  error: string;
}

export interface RepoDuetConfig {
  found: boolean;
  path: string;
  provider: string;
  model: string;
  effort: string;
  permission_policy: string;
  verify_cmd: string;
  system_prompt: string;
  allow_patterns: string;
  deny_patterns: string;
}

export interface BudgetStatusResponse {
  today_micros: number;
  today_usd: string;
  daily_limit_usd: string;
  thread_limit_usd: string;
  over_daily: boolean;
}
