import { For, Show, createMemo, createSignal } from "solid-js";
import { resolveAssetUrl } from "./api";
import { AuthorizedImage } from "./AuthorizedImage";
import { IconBookmark, IconBranch, IconCheck, IconCopy, IconEdit, IconLink, IconPaperclip } from "./icons";
import { RichText } from "./markdown";
import { type ParsedAttachment, parseUserMessage } from "./MentionMenu";
import { isSpellCheckEnabled } from "./spellcheck";

function hasRichMarkdown(text: string): boolean {
  if (!text) return false;
  if (/(?:^|\n)\s*```/.test(text)) return true;
  if (/(?:^|\n)\s*(?:[-*+]|\d+\.)\s+\S/.test(text)) return true;
  if (/(?:^|\n)\s*(?:#{1,4}|>)\s+\S/.test(text)) return true;
  if (/`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~/.test(text)) return true;
  if (/(?:^|[\s(])\*[^\s*\n][^*\n]*\*(?=[\s).,!?:;]|$)/.test(text)) return true;
  if (/!?\[[^\]\n]*\]\([^)\n]+\)/.test(text)) return true;
  return false;
}

export function toThumbUploadUrl(url: string, width = 640): string {
  if (!url || !url.startsWith("/api/uploads/") || url.includes("?")) return url;
  if (!/\.(png|jpe?g|webp)$/i.test(url)) return url;
  return `${url}?w=${width}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for non-secure contexts or WebKitGTK clipboard quirks
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function buildTurnLink(runId: string, stepId?: string): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const qs = stepId
    ? `run=${encodeURIComponent(runId)}&turn=${encodeURIComponent(stepId)}`
    : `run=${encodeURIComponent(runId)}`;
  return `${origin}/?${qs}`;
}

export function UserMessageBubble(props: {
  raw?: string;
  text?: string;
  attachments?: ParsedAttachment[];
  copyLink?: string;
  onOpenFile?: (path: string, line: number) => void;
  onOpenThread?: (runId: string) => void;
  onOpenImage?: (src: string, alt?: string) => void;
  onSaveSnippet?: (name: string, body: string) => void;
  hasCodeCheckpoint?: boolean;
  onEditRewind?: (newPrompt: string, rewindCode: boolean) => void;
}) {
  const [expandedPasteIdx, setExpandedPasteIdx] = createSignal<number | null>(null);
  const [savingSnippet, setSavingSnippet] = createSignal(false);
  const [snippetName, setSnippetName] = createSignal("");
  const [editingTurn, setEditingTurn] = createSignal(false);
  const [editDraft, setEditDraft] = createSignal("");
  const [rewindCodeChk, setRewindCodeChk] = createSignal(Boolean(props.hasCodeCheckpoint));
  const [copiedUserMsg, setCopiedUserMsg] = createSignal(false);
  const [copiedUserLink, setCopiedUserLink] = createSignal(false);
  const parsed = createMemo(
    () => {
      if (props.raw !== undefined) {
        return parseUserMessage(props.raw);
      }
      return {
        text: (props.text ?? "").trim(),
        attachments: props.attachments ?? [],
      };
    },
    {
      equals: (a, b) => {
        if (a.text !== b.text || a.attachments.length !== b.attachments.length) return false;
        for (let i = 0; i < a.attachments.length; i++) {
          const x = a.attachments[i];
          const y = b.attachments[i];
          if (x.kind !== y.kind) return false;
          if (
            x.kind === "image" &&
            y.kind === "image" &&
            (x.url !== y.url || x.name !== y.name || x.path !== y.path)
          ) {
            return false;
          }
          if (x.kind === "file" && y.kind === "file" && (x.path !== y.path || x.label !== y.label)) {
            return false;
          }
          if (
            x.kind === "thread" &&
            y.kind === "thread" &&
            (x.runId !== y.runId || x.title !== y.title || x.workspace !== y.workspace)
          ) {
            return false;
          }
          if (x.kind === "skill" && y.kind === "skill" && (x.name !== y.name || x.label !== y.label)) {
            return false;
          }
          if (
            x.kind === "command" &&
            y.kind === "command" &&
            (x.name !== y.name || x.label !== y.label)
          ) {
            return false;
          }
          if (
            x.kind === "attachment" &&
            y.kind === "attachment" &&
            (x.name !== y.name || x.size !== y.size || x.path !== y.path || x.url !== y.url)
          ) {
            return false;
          }
          if (
            x.kind === "paste" &&
            y.kind === "paste" &&
            (x.lines !== y.lines || x.label !== y.label || x.content !== y.content)
          ) {
            return false;
          }
        }
        return true;
      },
    },
  );

  return (
    <Show when={parsed().text.length > 0 || parsed().attachments.length > 0}>
      <div class="msg-user">
        <Show when={parsed().attachments.length > 0}>
          <div class="msg-user-attachments">
            <For each={parsed().attachments}>
              {(att, idx) => (
                <>
                  <Show when={att.kind === "image"}>
                    {(() => {
                      const img = att as Extract<ParsedAttachment, { kind: "image" }>;
                      return (
                        <button
                          type="button"
                          class={`msg-att-chip msg-att-image ${img.url ? "has-preview" : ""}`}
                          title={`${img.name} — Click to zoom`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (img.url) props.onOpenImage?.(resolveAssetUrl(img.url), img.name);
                          }}
                        >
                          <Show
                            when={img.url}
                            fallback={<span class="msg-att-name">{img.name}</span>}
                          >
                            <AuthorizedImage
                              class="msg-att-thumb"
                              src={toThumbUploadUrl(img.url, 640)}
                              alt={img.name}
                              loading="eager"
                              decoding="async"
                              fallback={<span class="msg-att-name">{img.name}</span>}
                            />
                          </Show>
                        </button>
                      );
                    })()}
                  </Show>
                  <Show when={att.kind === "file"}>
                    {(() => {
                      const f = att as Extract<ParsedAttachment, { kind: "file" }>;
                      return (
                        <button
                          type="button"
                          class="msg-att-chip msg-att-file"
                          title={`Open ${f.path}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            props.onOpenFile?.(f.path, 0);
                          }}
                        >
                          <span class="msg-att-sym">@</span>
                          <span class="msg-att-name">{f.label}</span>
                        </button>
                      );
                    })()}
                  </Show>
                  <Show when={att.kind === "thread"}>
                    {(() => {
                      const th = att as Extract<ParsedAttachment, { kind: "thread" }>;
                      const wsHint = th.workspace ? ` (${th.workspace === "home" ? "Home" : `/${th.workspace}`})` : "";
                      return (
                        <button
                          type="button"
                          class="msg-att-chip msg-att-thread"
                          title={`Open referenced thread: ${th.title}${wsHint}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (th.runId) props.onOpenThread?.(th.runId);
                          }}
                        >
                          <IconBranch size={11} />
                          <span class="msg-att-name">{th.label}</span>
                          <span class="msg-att-meta" aria-hidden="true">↗</span>
                        </button>
                      );
                    })()}
                  </Show>
                  <Show when={att.kind === "skill" || att.kind === "command"}>
                    {(() => {
                      const item = att as Extract<ParsedAttachment, { kind: "skill" | "command" }>;
                      return (
                        <span class="msg-att-chip msg-att-cmd" title={item.label}>
                          <span class="msg-att-name">{item.label}</span>
                        </span>
                      );
                    })()}
                  </Show>
                  <Show when={att.kind === "attachment"}>
                    {(() => {
                      const a = att as Extract<ParsedAttachment, { kind: "attachment" }>;
                      return (
                        <span class="msg-att-chip msg-att-file" title={`${a.name} (${a.size})`}>
                          <IconPaperclip size={11} />
                          <span class="msg-att-name">{a.name}</span>
                          <span class="msg-att-meta">{a.size}</span>
                        </span>
                      );
                    })()}
                  </Show>
                  <Show when={att.kind === "paste"}>
                    {(() => {
                      const p = att as Extract<ParsedAttachment, { kind: "paste" }>;
                      const open = () => expandedPasteIdx() === idx();
                      return (
                        <button
                          type="button"
                          class={`msg-att-chip msg-att-paste ${open() ? "open" : ""}`}
                          title="Click to inspect pasted snippet"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedPasteIdx(open() ? null : idx());
                          }}
                        >
                          <span class="msg-att-name">{p.label}</span>
                        </button>
                      );
                    })()}
                  </Show>
                </>
              )}
            </For>
          </div>
        </Show>

        <Show when={expandedPasteIdx() !== null}>
          {(() => {
            const p = () => {
              const i = expandedPasteIdx();
              const item = i !== null ? parsed().attachments[i] : undefined;
              return item && item.kind === "paste" ? item : null;
            };
            return (
              <Show when={p()}>
                {(paste) => (
                  <pre class="msg-paste-preview">
                    <code>{paste().content}</code>
                  </pre>
                )}
              </Show>
            );
          })()}
        </Show>

        <Show when={parsed().text.length > 0}>
          <div class="msg-user-row">
            <Show when={!editingTurn()}>
              <div class="msg-user-actions">
                <Show when={props.onEditRewind}>
                  <button
                    type="button"
                    class="msg-icon-btn msg-icon-hover"
                    title="Edit this prompt & optionally rewind code back to this turn"
                    aria-label="Edit prompt"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditDraft(parsed().text);
                      setRewindCodeChk(Boolean(props.hasCodeCheckpoint));
                      setSavingSnippet(false);
                      setEditingTurn(true);
                    }}
                  >
                    <IconEdit size={12} />
                  </button>
                </Show>
                <Show when={props.onSaveSnippet && !savingSnippet()}>
                  <button
                    type="button"
                    class="msg-icon-btn msg-icon-hover"
                    title="Save this prompt as a reusable /snippet"
                    aria-label="Save as snippet"
                    onClick={(e) => {
                      e.stopPropagation();
                      const sug = parsed()
                        .text.toLowerCase()
                        .replace(/[^a-z0-9\s]+/g, "")
                        .trim()
                        .split(/\s+/)
                        .slice(0, 2)
                        .join("-");
                      setSnippetName(sug || "prompt");
                      setSavingSnippet(true);
                    }}
                  >
                    <IconBookmark size={12} />
                  </button>
                </Show>
                <Show when={props.copyLink}>
                  <button
                    type="button"
                    class={`msg-icon-btn msg-icon-hover msg-link-btn ${copiedUserLink() ? "copied" : ""}`}
                    title={copiedUserLink() ? "Link copied" : "Copy link to this message"}
                    aria-label="Copy link to message"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!props.copyLink) return;
                      void copyTextToClipboard(props.copyLink).then((ok) => {
                        if (!ok) return;
                        setCopiedUserLink(true);
                        window.setTimeout(() => setCopiedUserLink(false), 1300);
                      });
                    }}
                  >
                    <Show when={copiedUserLink()} fallback={<IconLink size={12} />}>
                      <IconCheck size={12} />
                    </Show>
                  </button>
                </Show>
                <button
                  type="button"
                  class={`msg-icon-btn msg-copy-btn ${copiedUserMsg() ? "copied" : ""}`}
                  title={copiedUserMsg() ? "Copied" : "Copy message text"}
                  aria-label="Copy message text"
                  onClick={(e) => {
                    e.stopPropagation();
                    void copyTextToClipboard(parsed().text).then((ok) => {
                      if (!ok) return;
                      setCopiedUserMsg(true);
                      window.setTimeout(() => setCopiedUserMsg(false), 1300);
                    });
                  }}
                >
                  <Show when={copiedUserMsg()} fallback={<IconCopy size={12} />}>
                    <IconCheck size={12} />
                  </Show>
                </button>
              </div>
            </Show>
            <Show
              when={hasRichMarkdown(parsed().text)}
              fallback={<div class="msg-user-bubble">{parsed().text}</div>}
            >
              <div
                class={`msg-user-bubble msg-user-md ${/(?:^|\n)\s*```/.test(parsed().text) ? "has-code" : ""}`}
              >
                <RichText
                  text={parsed().text}
                  onOpenFile={props.onOpenFile ? (p, l) => props.onOpenFile?.(p, l ?? 1) : undefined}
                  onPreviewImage={props.onOpenImage ? (url, alt) => props.onOpenImage?.(url, alt) : undefined}
                />
              </div>
            </Show>
          </div>
          <Show when={editingTurn() && props.onEditRewind}>
            <form
              class="msg-rewind-form"
              onSubmit={(e) => {
                e.preventDefault();
                const next = editDraft().trim();
                if (!next) return;
                props.onEditRewind?.(next, rewindCodeChk());
                setEditingTurn(false);
              }}
            >
              <textarea
                class="msg-rewind-textarea"
                rows={3}
                autofocus
                spellcheck={isSpellCheckEnabled()}
                value={editDraft()}
                onInput={(e) => setEditDraft(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setEditingTurn(false);
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    const next = editDraft().trim();
                    if (next) {
                      props.onEditRewind?.(next, rewindCodeChk());
                      setEditingTurn(false);
                    }
                  }
                }}
              />
              <div class="msg-rewind-foot">
                <label class="msg-rewind-chk">
                  <input
                    type="checkbox"
                    checked={rewindCodeChk()}
                    onChange={(e) => setRewindCodeChk(e.currentTarget.checked)}
                  />
                  <span>
                    ↺ Rewind code{props.hasCodeCheckpoint ? " to checkpoint" : " (working tree)"}
                  </span>
                </label>
                <span class="spacer" />
                <button
                  type="button"
                  class="mini-btn"
                  onClick={() => setEditingTurn(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  class="primary-btn"
                  style="height:26px;padding:0 10px;font-size:11.5px;"
                  disabled={!editDraft().trim()}
                >
                  Re-run from here
                </button>
              </div>
            </form>
          </Show>
          <Show when={savingSnippet()}>
            <form
              class="msg-snippet-form"
              onSubmit={(e) => {
                e.preventDefault();
                const n = snippetName().trim();
                if (n) {
                  props.onSaveSnippet?.(n, parsed().text);
                  setSavingSnippet(false);
                }
              }}
            >
              <span class="msg-snippet-slash">/</span>
              <input
                class="msg-snippet-input"
                type="text"
                placeholder="snippet-name"
                value={snippetName()}
                autofocus
                onInput={(e) => setSnippetName(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setSavingSnippet(false);
                }}
              />
              <button type="submit" class="mini-btn">
                Save
              </button>
              <button type="button" class="mini-btn" onClick={() => setSavingSnippet(false)}>
                Cancel
              </button>
            </form>
          </Show>
        </Show>
      </div>
    </Show>
  );
}
