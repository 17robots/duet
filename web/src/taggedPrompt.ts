import { api } from "./api";

export const PROMPT_CLIP_LIMIT = 12000;

export type ContextTag =
  | { kind: "file"; key: string; path: string; label: string; size?: number }
  | { kind: "thread"; key: string; runId: string; title: string; workspace: string }
  | { kind: "context"; key: string; source: "diff" | "terminal" | "pr"; label: string; description: string }
  | { kind: "skill"; key: string; name: string; description: string; source: string }
  | { kind: "command"; key: string; name: string; description: string; source: string }
  | { kind: "image"; key: string; name: string; path: string; url: string }
  | { kind: "attachment"; key: string; name: string; path: string; url: string; size: number; mime: string }
  | { kind: "paste"; key: string; label: string; lines: number; content: string };

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

/**
 * Expands any tagged skills, custom .md commands, and files into structured
 * context blocks prepended to the user's message before sending to the agent.
 */
export async function buildTaggedPrompt(
  rawPrompt: string,
  tags: ContextTag[],
  dir: string,
): Promise<string> {
  if (tags.length === 0) return rawPrompt;
  const blocks: string[] = [];
  for (const tag of tags) {
    if (tag.kind === "skill") {
      try {
        const res = await api.skillRead(tag.name, dir);
        blocks.push(
          `<skill name="${res.name}" source="${res.source}">\n${res.content.slice(0, 14000)}\n</skill>`,
        );
      } catch {
        blocks.push(`<skill name="${tag.name}" />`);
      }
    } else if (tag.kind === "command") {
      try {
        const res = await api.commandRead(tag.name, dir);
        const rendered = res.content.replace(/\$ARGUMENTS/g, rawPrompt.trim());
        blocks.push(
          `<command name="${res.name}" source="${res.source}">\n${rendered.slice(0, 14000)}\n</command>`,
        );
      } catch {
        blocks.push(`<command name="${tag.name}" />`);
      }
    } else if (tag.kind === "image") {
      blocks.push(`[Attached image "${tag.name}" saved at: ${tag.path}]`);
    } else if (tag.kind === "attachment") {
      blocks.push(
        `[Attached file "${tag.name}" (${formatByteSize(tag.size)}) saved at: ${tag.path}]`,
      );
    } else if (tag.kind === "paste") {
      const pasteBody =
        tag.content.length > PROMPT_CLIP_LIMIT
          ? `${tag.content.slice(0, PROMPT_CLIP_LIMIT)}\n... (truncated)`
          : tag.content;
      blocks.push(`<pasted_snippet lines="${tag.lines}">\n${pasteBody}\n</pasted_snippet>`);
    } else if (tag.kind === "thread") {
      const escAttr = (v: string) =>
        v
          .replace(/&/g, "&amp;")
          .replace(/"/g, "&quot;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
      const idAttr = escAttr(tag.runId);
      const titleAttr = escAttr(tag.title || tag.runId);
      const wsAttr = escAttr(tag.workspace || "main");
      try {
        const res = await api.exportRun(tag.runId);
        const body = (res.markdown || "").trim();
        const clipped =
          body.length > PROMPT_CLIP_LIMIT
            ? `${body.slice(0, PROMPT_CLIP_LIMIT)}\n... (truncated)`
            : body;
        blocks.push(
          `<referenced_thread id="${idAttr}" title="${titleAttr}" workspace="${wsAttr}">\n${clipped || "(empty thread)"}\n</referenced_thread>`,
        );
      } catch {
        blocks.push(`<referenced_thread id="${idAttr}" title="${titleAttr}" workspace="${wsAttr}" />`);
      }
    } else if (tag.kind === "context") {
      if (tag.source === "diff") {
        try {
          const ov = await api.gitOverview(dir);
          const diffBody = (ov.diff || "").slice(0, 14000);
          blocks.push(
            `<git_diff branch="${ov.branch || "HEAD"}">\n${diffBody || "(no local changes)"}\n</git_diff>`,
          );
        } catch {
          blocks.push(`<git_diff branch="HEAD" />`);
        }
      } else if (tag.source === "terminal") {
        try {
          const tail = await api.terminalTail({ dir });
          const outText = (tail.output || "").trim().slice(-6000);
          blocks.push(
            `<terminal_output cwd="${tail.cwd || dir}">\n${outText || "(no active terminal output)"}\n</terminal_output>`,
          );
        } catch {
          blocks.push(`<terminal_output />`);
        }
      } else if (tag.source === "pr") {
        try {
          const prRes = await api.prsList(dir);
          const lines = (prRes.prs ?? [])
            .slice(0, 10)
            .map((p) => `#${p.number} [${p.state}] ${p.title} (${p.head_ref} -> ${p.base_ref}) by @${p.author}`);
          blocks.push(
            `<pull_requests>\n${lines.join("\n") || "(no open pull requests)"}\n</pull_requests>`,
          );
        } catch {
          blocks.push(`<pull_requests />`);
        }
      }
    } else {
      try {
        const res = await api.filesRead(tag.path, dir);
        if (!res.binary) {
          const clipped =
            res.content.length > PROMPT_CLIP_LIMIT
              ? `${res.content.slice(0, PROMPT_CLIP_LIMIT)}\n... (truncated)`
              : res.content;
          blocks.push(`<file path="${res.path}">\n${clipped}\n</file>`);
        }
      } catch {
        blocks.push(`<file path="${tag.path}" />`);
      }
    }
  }
  if (blocks.length === 0) return rawPrompt;
  return `${blocks.join("\n\n")}\n\n${rawPrompt}`;
}
