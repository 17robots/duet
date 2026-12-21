export interface PairedHost {
  id: string;
  hostId?: string;
  name: string;
  deviceId: string;
  token: string;
  activeUrl: string;
  urls: string[];
  addedAt: number;
}

export interface QrPairPayload {
  v?: number;
  app?: string;
  name?: string;
  code: string;
  urls: string[];
}

export interface ProviderStatus {
  id: string;
  label: string;
  kind: string;
  model: string;
  available: boolean;
  detail: string;
  auth_status?: string;
}

export interface RunRecord {
  id: string;
  workspace: string;
  workflow_name: string;
  title: string;
  prompt: string;
  status: string;
  cwd: string;
  session_id?: string;
  archived?: boolean;
  pinned?: boolean;
  settled_at?: number;
  settle_note?: string;
  snoozed_until?: number;
  woke_from_snooze?: boolean;
  thread_group_id?: string;
  vault_archived_at?: number;
  parent_run_id?: string;
  thread_kind?: string;
  role?: string;
  effort?: string;
  interaction_mode?: string;
  external_ref?: string;
  worktree_path?: string;
  worktree_branch?: string;
  vcs_kind?: string;
  resume_at?: number;
  rate_limit_msg?: string;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  reasoning_tokens?: number;
  context_tokens?: number;
  cost_micros?: number;
  verify_loop_max?: number;
  verify_loop_cmd?: string;
  created_at: number;
  updated_at: number;
  finished_at: number;
  error: string;
}

export interface StepRecord {
  run_id: string;
  step_id: string;
  title: string;
  kind: string;
  provider: string;
  model: string;
  needs?: string[];
  prompt: string;
  system?: string;
  command?: string;
  status: string;
  approval_required: boolean;
  approved: boolean;
  retry_max?: number;
  attempt?: number;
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

export interface RunDetailResponse {
  run: RunRecord;
  steps: StepRecord[];
  events: EventRecord[];
  children?: Array<{ run: RunRecord; steps: StepRecord[]; events: EventRecord[] }>;
  prompts?: RunPromptRecord[];
  total_steps?: number;
  has_earlier_steps?: boolean;
}

export interface WorkflowStepDef {
  id: string;
  title: string;
  kind: string;
  provider: string;
  model: string;
  needs?: string[];
  prompt?: string;
  command?: string;
  approval?: boolean;
  retry?: number;
}

export interface WorkflowFileInfo {
  name?: string;
  description?: string;
  path?: string;
  step_count?: number;
  file?: string;
  valid?: boolean;
  error?: string;
  workflow?: {
    name: string;
    description: string;
    cwd: string;
    steps: WorkflowStepDef[];
  };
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

export interface BootstrapResponse {
  default_provider: string;
  port: number;
  providers: ProviderStatus[];
  workflows?: WorkflowFileInfo[];
  runs: RunRecord[];
  sync_state?: SyncStatePayload;
  runs_etag?: string;
  last_event_id?: number;
  boot_id?: number;
}

/** True when a run belongs in the active workspace strip / overview (not settled, subagent, snoozed, or vaulted). */
export function isRunActiveOnStage(r: RunRecord, now = Date.now()): boolean {
  if (r.archived || (r.settled_at && r.settled_at > 0)) return false;
  if (r.thread_kind === "subagent") return false;
  if (r.vault_archived_at && r.vault_archived_at > 0) return false;
  if (r.snoozed_until && r.snoozed_until > now) return false;
  return true;
}

export type MobileRunState = "input" | "working" | "done" | "failed" | "limited" | "woke" | "";

/** Shared desktop-aligned state classifier for mobile Drawer, Overview, and Badges. */
export function classifyMobileRunState(r: RunRecord): MobileRunState {
  const st = (r.status || "").toLowerCase();
  if (st === "waiting_approval" || st === "waiting_input" || st === "needs_input" || st === "paused") {
    return "input";
  }
  if (st === "rate_limited") return "limited";
  if (st === "failed" || st === "error") return "failed";
  if (st === "running" || st === "starting" || st === "queued" || st === "pending") return "working";
  if (r.woke_from_snooze) return "woke";
  if (st === "completed" || st === "done") return "done";
  return "";
}

export function isMobileRunActive(r: RunRecord, unread = false): boolean {
  const st = classifyMobileRunState(r);
  return st === "working" || st === "input" || st === "woke" || st === "failed" || st === "limited" || unread;
}

export function isMobileRunWaiting(r: RunRecord, unread = false): boolean {
  const st = classifyMobileRunState(r);
  return st === "input" || st === "woke" || st === "failed" || st === "limited" || (unread && st === "done");
}

export interface SyncStatePayload {
  version: number;
  workspaces_json: string;
  workspace_dirs_json: string;
  active_workspace: string;
  read_cursors_json: string;
  updated_at: number;
}

export interface ClaimPairingResponse {
  ok: boolean;
  device_id: string;
  host_id?: string;
  token: string;
  host_name: string;
  primary_url: string;
  urls: string[];
  error: string;
}

export interface GitOverviewResponse {
  is_repo: boolean;
  branch: string;
  diff_label: string;
  diff: string;
  changed: Array<{ status: string; path: string }>;
  commits: Array<{ hash: string; subject: string; when: string; author: string }>;
}

export interface PrCheckItem {
  name: string;
  state: string;
  bucket: string;
  workflow: string;
  link: string;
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

export interface PrListResponse {
  available: boolean;
  error: string;
  prs: Array<{
    number: number | string;
    title: string;
    state: string;
    author: string;
    head_ref?: string;
    base_ref?: string;
    branch?: string;
    is_draft?: boolean;
    url: string;
    updated_at: string;
  }>;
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

export interface TerminalInfo {
  id: string;
  shell: string;
  cwd: string;
  exited: boolean;
}

export interface TerminalReadResponse {
  id: string;
  cursor: number;
  data: string;
  exited: boolean;
  exit_code: number;
}

export interface UploadResponse {
  ok?: boolean;
  name: string;
  path: string;
  url: string;
  size?: number;
}

export interface VoiceTranscribeResponse {
  ok: boolean;
  text: string;
  engine: string;
  error: string;
}

export interface ComputerWindowInfo {
  id: number;
  title: string;
  app_id: string;
  workspace_id: number;
  is_focused: boolean;
}

export interface ComputerOutputInfo {
  name: string;
  width: number;
  height: number;
}

export interface ComputerStatusResponse {
  ok?: boolean;
  available?: boolean;
  session_type?: string;
  desktop?: string;
  compositor?: string;
  screenshot_backend: string;
  input_backend: string;
  clipboard_backend?: string;
  input_install_hint?: string;
  safety_mode?: string;
  halted?: boolean;
  outputs?: ComputerOutputInfo[];
  screen_width?: number;
  screen_height?: number;
  windows: ComputerWindowInfo[];
  hint?: string;
}

export interface ComputerScreenshotResponse {
  ok: boolean;
  url: string;
  path: string;
  target?: string;
  ts?: number;
  width?: number;
  height?: number;
  captured_at?: number;
  error: string;
}

export function importSourceLabel(externalRef?: string, workflowName?: string): string {
  const ref = (externalRef || "").toLowerCase();
  if (ref.startsWith("t3:")) return "T3 Code";
  if (ref.startsWith("codex:")) return "Codex";
  if (ref.startsWith("claude:")) return "Claude Code";
  if (ref.startsWith("opencode:")) return "OpenCode";
  if (workflowName === "imported") return "Imported";
  return "";
}

export function isT3SyncedRun(externalRef?: string): boolean {
  return (externalRef || "").toLowerCase().startsWith("t3:");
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

export type PermissionPolicy = "read_only" | "ask" | "accept_edits" | "full_auto";

export interface MobileAppSettings {
  default_provider?: string;
  default_model?: string;
  auto_settle_done?: boolean;
  sound_enabled?: boolean;
  notify_enabled?: boolean;
  default_worktree?: boolean;
  default_cwd?: string;
  custom_providers_json?: string;
  permission_policy?: PermissionPolicy;
  dangerous_cmd_guard?: boolean;
  provider_permissions_json?: string;
  vcs_preferred?: "auto" | "jj" | "git" | string;
  vcs_base_ref?: string;
  vcs_auto_cleanup?: boolean;
  default_effort?: string;
  default_mode?: string;
  auto_minimize_sides?: boolean;
  system_prompt?: string;
  post_edit_hook?: string;
  auto_audit_conductor?: boolean;
  daily_budget_usd?: string;
  thread_budget_usd?: string;
  auto_compact_enabled?: boolean;
  auto_compact_pct?: number;
  auto_compact_idle?: boolean;
  hidden_providers?: string;
  [key: string]: unknown;
}

export interface ScheduleRecord {
  id: string;
  name: string;
  workspace: string;
  workflow?: string;
  cwd: string;
  prompt: string;
  provider: string;
  model: string;
  interval_mins: number;
  schedule_type?: string;
  weekdays?: string;
  run_at?: string;
  gate_script?: string;
  thread_mode?: string;
  target_run_id?: string;
  workspace_mode?: string;
  enabled: boolean;
  last_run_at: number;
  next_run_at: number;
  last_run_id?: string;
  created_at: number;
}

export interface ApprovalAuditEntry {
  ts: number;
  run_id: string;
  tool: string;
  detail: string;
  decision: "allow" | "deny" | string;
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

export interface RunSearchHit {
  run: RunRecord;
  snippet: string;
  match_source: string;
}

export interface UsageQuotaWindow {
  name: string;
  used_pct: number;
  pace_pct: number;
  ahead_of_pace: boolean;
  resets_at: number;
  tokens: number;
}

export interface UsageProviderQuota {
  provider: string;
  label: string;
  rate_limited: boolean;
  rate_limit_msg: string;
  windows: UsageQuotaWindow[];
}

export interface UsageDashboardResponse {
  ok: boolean;
  period: string;
  totals: {
    cost_usd: number;
    cache_savings_usd: number;
    cache_hit_pct: number;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cache_write_tokens: number;
    reasoning_tokens: number;
    runs: number;
  };
  series: { ts: number; cost: number; tokens: number; by_provider: Record<string, number> }[];
  by_provider: {
    provider: string;
    cost: number;
    tokens: number;
    runs: number;
    input: number;
    output: number;
    cache_read: number;
  }[];
  by_model: {
    model: string;
    provider: string;
    cost: number;
    input: number;
    output: number;
    cache_read: number;
    reasoning: number;
    runs: number;
    priced: boolean;
  }[];
  unpriced_models: string[];
  quotas: UsageProviderQuota[];
  custom_prices?: { model_id: string; map_to: string; in: number; out: number; cr: number; cw: number }[];
}

export interface GitSyncStatusResponse {
  ok: boolean;
  branch: string;
  detached_head: boolean;
  upstream: string;
  ahead: number;
  behind: number;
  diverged: boolean;
  default_branch: string;
  is_default_branch: boolean;
  has_pre_push_hook: boolean;
  local_branches: string[];
  remote_branches: string[];
  has_pr_template: boolean;
  pr_template: string;
}

export interface GitCommitMsgResponse {
  ok: boolean;
  message: string;
  provider: string;
  error: string;
}

export interface PrReviewThreadComment {
  id: string;
  database_id: number;
  author: string;
  body: string;
  created_at: string;
  url: string;
  reactions: Record<string, number>;
}

export interface PrReviewThread {
  id: string;
  is_resolved: boolean;
  is_outdated: boolean;
  path: string;
  line: number;
  comments: PrReviewThreadComment[];
}

export interface PrStackLayer {
  number: number;
  title: string;
  head: string;
  base: string;
  layer: number;
  total: number;
  current: boolean;
}

export interface PrFullResponse {
  ok: boolean;
  error?: string;
  pr?: {
    number?: number;
    title?: string;
    body?: string;
    state?: string;
    isDraft?: boolean;
    author?: { login?: string } | string;
    headRefName?: string;
    baseRefName?: string;
    url?: string;
    reviewDecision?: string;
    mergeable?: string;
    autoMergeRequest?: unknown;
    labels?: Array<{ name?: string; color?: string } | string>;
    reviewRequests?: Array<{ login?: string; name?: string } | string>;
    files?: Array<{ path?: string; additions?: number; deletions?: number } | string>;
    comments?: Array<{
      id?: string;
      author?: { login?: string } | string;
      body?: string;
      createdAt?: string;
    }>;
  };
  owner_repo?: string;
  review_threads?: PrReviewThread[];
  stack?: PrStackLayer[];
  linked_threads?: { run_id: string; title: string }[];
  viewed_files?: string[];
  stale_viewed_files?: string[];
  guide_json?: string;
  loc_breakdown?: { code_add: number; code_del: number; gen_add: number; gen_del: number };
}

export interface IssueDetailResponse {
  ok: boolean;
  issue?: {
    number?: number;
    title?: string;
    body?: string;
    state?: string;
    author?: { login?: string } | string;
    url?: string;
    labels?: Array<{ name?: string; color?: string } | string>;
    comments?: Array<{
      id?: string;
      author?: { login?: string } | string;
      body?: string;
      createdAt?: string;
    }>;
  };
  linked_threads?: { run_id: string; title: string }[];
  error?: string;
}

export interface SecretSummaryItem {
  key: string;
  source: "stored" | "one_password" | string;
  op_ref: string;
  has_value: boolean;
  updated_at: number;
}

export interface SecretListResponse {
  secrets: SecretSummaryItem[];
  op_available: boolean;
  vault_dir: string;
}

export interface SecretTestResponse {
  ok: boolean;
  resolved: boolean;
  source: string;
  detail: string;
}

export interface DiagnosticProcess {
  pid: number;
  ppid: number;
  name: string;
  category: string;
  command: string;
  rss_mb: number;
  cpu_pct: number;
  cpu_secs: number;
  io_read_bytes: number;
  io_write_bytes: number;
  killable: boolean;
}

export interface DiagnosticsResourcesResponse {
  ok: boolean;
  sampled_at: number;
  total_rss_mb: number;
  total_cpu_pct: number;
  process_count: number;
  processes: DiagnosticProcess[];
  host: {
    load_1m?: number;
    load_5m?: number;
    load_15m?: number;
    mem_total_mb?: number;
    mem_avail_mb?: number;
    disk_total_gb?: number;
    disk_free_gb?: number;
    disk_used_pct?: number;
    low_disk?: boolean;
  };
}

export interface StorageMaintenanceResponse {
  ok: boolean;
  db_path: string;
  db_bytes: number;
  wal_bytes: number;
  reclaimable_bytes: number;
  worktrees_bytes: number;
  worktrees_count: number;
  uploads_bytes: number;
  uploads_count: number;
  browser_bytes: number;
  logs_bytes: number;
  disk_free_bytes: number;
  disk_total_bytes: number;
}

export interface GuestShareItem {
  token: string;
  run_id: string;
  label: string;
  allow_messages: boolean;
  created_at: number;
}

export interface GuestMessageItem {
  id: number;
  token: string;
  run_id: string;
  guest_name: string;
  text: string;
  status: string;
  created_at: number;
}

// ============================================================
// FULL DESKTOP PARITY TYPES
// ============================================================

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
  run_id?: string;
  committed?: boolean;
  cleaned?: boolean;
  error?: string;
}

export interface SettleAllResponse {
  ok: boolean;
  settled_count: number;
}

export interface RunExportResponse {
  filename: string;
  markdown: string;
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

export interface SkillInfo {
  name: string;
  description: string;
  source: string;
  path: string;
}

export interface CommandInfo {
  name: string;
  description: string;
  source: string;
  path: string;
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

export interface ThreadGroupRecord {
  id: string;
  name: string;
  icon: string;
  color: string;
  tint: boolean;
  created_at: number;
}

export interface SavedViewRecord {
  id: string;
  kind: string;
  name: string;
  filters_json: string;
  updated_at: number;
}

export interface ProjectMetaRecord {
  workspace: string;
  icon: string;
  color: string;
  favicon: string;
  pinned: boolean;
  archived: boolean;
  custom_title: string;
  scripts_json: string;
  defaults_json: string;
  worktree_root: string;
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

export interface FileWriteResponse {
  ok: boolean;
  path: string;
  size: number;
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

export interface GitCommitItem {
  sha: string;
  short: string;
  subject: string;
  author: string;
  ago: string;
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

export interface VcsPrCreateResponse {
  ok: boolean;
  url: string;
  output: string;
  error: string;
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

export interface PrViewedFilesResponse {
  pr_number: string;
  files: string[];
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

export interface DiscoveredPortItem {
  port: number;
  url: string;
  pid: number;
  command: string;
  cwd: string;
  run_id: string;
  label: string;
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

export interface DeviceInfo {
  id: string;
  name: string;
  platform: string;
  kind: string;
  state: string;
  source: string;
}

export interface SshHostItem {
  alias: string;
  hostname: string;
  user: string;
  port: number;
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

export interface DiscoveredTool {
  id: string;
  name: string;
  category: string;
  binary: string;
  path: string;
  found: boolean;
  version: string;
  latest_version: string;
  update_available: boolean;
  auth_status: string;
  auth_detail: string;
  update_cmd: string;
}

export interface DiscoveryResponse {
  tools: DiscoveredTool[];
  checked_updates_at: number;
}

export interface ConnectionRecord {
  id: string;
  kind: string;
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

export interface ConnectionsListResponse {
  connections: ConnectionRecord[];
  tools: VcsToolsStatus;
}

export interface DiscoveredMcpServer {
  source: string;
  name: string;
  command: string;
  args: string;
  endpoint: string;
  transport: string;
}

export interface ProviderInstanceRecord {
  id: string;
  driver: string;
  display_name: string;
  instance_label: string;
  accent_color: string;
  shadow_home: string;
  cli_args: string;
  env_json: string;
  model: string;
  created_at: number;
}

export interface WorkflowQuestionRecord {
  id: string;
  run_id: string;
  workflow_name: string;
  kind: string;
  title: string;
  body: string;
  choices_json: string;
  status: string;
  answer_choice: string;
  answer_reason: string;
  created_at: number;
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

export interface ImportScanResponse {
  sources: ImportSourceSummary[];
  projects: Array<{ source: string; name: string; path: string; vcs: string; exists: boolean }>;
  threads: ImportThreadItem[];
  mcps: ImportMcpItem[];
  shared_skills_count: number;
}

export interface ImportApplyResponse {
  ok: boolean;
  imported_runs: Array<{ run_id: string; workspace: string; title: string; source: string; resumable: boolean }>;
  skipped_threads: number;
  imported_mcps: number;
  skipped_mcps: number;
  errors: string[];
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
  by_workspace: Array<{ key: string; runs: number; input_tokens: number; output_tokens: number; cost_micros: number }>;
}

export interface BudgetStatusResponse {
  today_micros: number;
  today_usd: string;
  daily_limit_usd: string;
  thread_limit_usd: string;
  over_daily: boolean;
}

export interface AboutInfoResponse {
  version: string;
  channel: string;
  db_path: string;
  cli_in_path: string;
  local_bin: string;
  cli_shadowed: boolean;
  port: number;
  os: string;
}

export interface PromptSnippet {
  id: string;
  name: string;
  prompt: string;
}

export function workflowDisplayName(wf: WorkflowFileInfo): string {
  return wf.workflow?.name || wf.name || wf.file || "workflow";
}

export function workflowDisplayDescription(wf: WorkflowFileInfo): string {
  return wf.workflow?.description || wf.description || "";
}

export function workflowStepCount(wf: WorkflowFileInfo): number {
  return wf.workflow?.steps?.length ?? wf.step_count ?? 0;
}

export type WorkspacePaneKind = "term" | "files" | "diff" | "preview" | "lab" | "screen" | "devices";

export interface WorkspacePaneItem {
  id: string;
  kind: WorkspacePaneKind;
  workspace: string;
  title: string;
  terminalId?: string;
  fileJump?: { dir: string; path: string; line: number };
  labInitial?: { lang: string; code: string };
}
