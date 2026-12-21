export * from "@duet/core/types";
export {
  isRunActiveOnStage,
  classifyRunState as classifyMobileRunState,
  isRunActive as isMobileRunActive,
  isRunWaiting as isMobileRunWaiting,
  type RunLifecycleState as MobileRunState,
} from "@duet/core/triage";
export type { MobilePromptSnippet as PromptSnippet } from "@duet/core/snippets";

import type { AppSettings } from "@duet/core/types";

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

export interface MobileAppSettings extends Partial<AppSettings> {
  default_provider?: string;
  default_model?: string;
  auto_settle_done?: boolean;
  default_worktree?: boolean;
  default_cwd?: string;
  custom_providers_json?: string;
  [key: string]: unknown;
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
