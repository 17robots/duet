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

export interface RunDetailResponse {
  run: RunRecord;
  steps: StepRecord[];
  events: EventRecord[];
  children?: Array<{ run: RunRecord; steps: StepRecord[]; events: EventRecord[] }>;
}

export interface BootstrapResponse {
  default_provider: string;
  port: number;
  providers: ProviderStatus[];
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

export interface TerminalInfo {
  id: string;
  shell: string;
  cwd: string;
  exited: boolean;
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
