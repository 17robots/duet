import { workspaceColorFor, workspaceMonogramText } from "./workspaceVisualsLogic";
export {
  type SidebarShiftGuard,
  type WorkspaceColorDef,
  createSidebarShiftGuard,
  hashWorkspaceName,
  workspaceColorFor,
  workspaceMonogramText,
} from "./workspaceVisualsLogic";

export function WorkspaceMonogram(props: { name: string; class?: string }) {
  const text = () => workspaceMonogramText(props.name);
  const color = () => workspaceColorFor(props.name);
  return (
    <span
      class={`ws-monogram ${props.class ?? ""}`}
      aria-hidden="true"
      style={{
        "--ws-mono-fg": color().fg,
        "--ws-mono-bg": color().bg,
        "--ws-mono-bdr": color().border,
      }}
    >
      <svg viewBox="0 0 16 16" class="ws-monogram-svg">
        <text
          x="8"
          y="10.8"
          text-anchor="middle"
          fill="currentColor"
          font-size={text().length === 1 ? "8.8" : "7.5"}
          font-weight="700"
          text-rendering="geometricPrecision"
        >
          {text()}
        </text>
      </svg>
    </span>
  );
}
