import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import {
  createEmptyComposerState,
  DEFAULT_FOLLOW_UP_MODE,
  parsePersistedComposerState,
  serializePersistedComposerState,
  type FollowUpMode,
  type PersistedComposerState,
  type QueuedFollowUpItem,
} from "./composerState";
import type { ParsedAttachment } from "./threadUtils";

const FOLLOW_UP_MODE_KEY = "duet.composer.followUpMode.v1";

function composerStateFile(hostId: string): File {
  const safeHost = (hostId || "default").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
  return new File(Paths.document, `duet-composer-state-${safeHost}.json`);
}

export async function loadComposerState(hostId: string): Promise<PersistedComposerState> {
  let state = createEmptyComposerState();
  try {
    const file = composerStateFile(hostId);
    if (file.exists) {
      const raw = await file.text();
      state = parsePersistedComposerState(raw);
    }
  } catch {
    // Ignore file read errors and fall back to defaults
  }
  try {
    const storedMode = await SecureStore.getItemAsync(FOLLOW_UP_MODE_KEY);
    if (storedMode === "queue" || storedMode === "steer") {
      state = { ...state, followUpMode: storedMode };
    }
  } catch {
    // Ignore SecureStore errors
  }
  return state;
}

export async function saveComposerState(
  hostId: string,
  state: {
    draftsByRun: Record<string, string>;
    attachmentsByRun: Record<string, ParsedAttachment[]>;
    queuedMsgsByRun: Record<string, QueuedFollowUpItem[]>;
    followUpMode: FollowUpMode;
  },
): Promise<void> {
  try {
    const file = composerStateFile(hostId);
    const json = serializePersistedComposerState(state);
    await file.write(json);
  } catch {
    // Ignore disk write errors
  }
}

export async function saveFollowUpMode(mode: FollowUpMode): Promise<void> {
  try {
    await SecureStore.setItemAsync(FOLLOW_UP_MODE_KEY, mode || DEFAULT_FOLLOW_UP_MODE);
  } catch {
    // Ignore SecureStore errors
  }
}
