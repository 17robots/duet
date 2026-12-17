export interface PairedHost {
  id: string;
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
  parent_run_id?: string;
  thread_kind?: string;
  role?: string;
  effort?: string;
  interaction_mode?: string;
  external_ref?: string;
  worktree_path?: string;
  worktree_branch?: string;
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
  prompt: string;
  status: string;
  approval_required: boolean;
  approved: boolean;
  output: string;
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

export interface WorkflowFileInfo {
  name: string;
  description: string;
  path: string;
  step_count?: number;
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
    number: number;
    title: string;
    state: string;
    author: string;
    branch: string;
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
  ok: boolean;
  name: string;
  path: string;
  url: string;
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
  default_provider: string;
  default_model: string;
  auto_settle_done: boolean;
  sound_enabled: boolean;
  notify_enabled: boolean;
  default_worktree: boolean;
  default_cwd: string;
  custom_providers_json: string;
  permission_policy?: PermissionPolicy;
  dangerous_cmd_guard?: boolean;
  provider_permissions_json?: string;
}

export interface ScheduleRecord {
  id: string;
  name: string;
  workspace: string;
  cwd: string;
  prompt: string;
  provider: string;
  model: string;
  interval_mins: number;
  enabled: boolean;
  last_run_at: number;
  next_run_at: number;
  last_run_id: string;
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
