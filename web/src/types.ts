export interface ProviderStatus {
  id: string;
  label: string;
  kind: string;
  model: string;
  command: string;
  endpoint: string;
  available: boolean;
  detail: string;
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
  prompt: string;
  status: string;
  cwd: string;
  session_id: string;
  archived: boolean;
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

export interface NiriColumn {
  id: string;
  /** One or more stacked pane IDs: run IDs (`run-*`), draft chats (`draft-*`), or terminals (`term-*`). */
  runIds: string[];
  /** Focused pane index inside this column. */
  activePane: number;
  width: ColumnWidthPreset;
}
