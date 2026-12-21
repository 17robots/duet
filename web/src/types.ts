export * from "@duet/core/types";

export type ColumnWidthPreset = "narrow" | "half" | "wide" | "full";

export interface StripColumn {
  id: string;
  /** One or more stacked pane IDs: run IDs (`run-*`), drafts (`draft-*`), terminals (`term-*`), files (`files-*`), diffs (`diff-*`), or previews (`preview-*`). */
  runIds: string[];
  /** Focused pane index inside this column. */
  activePane: number;
  width: ColumnWidthPreset;
  /** Column tabbed display: overlap windows in this column with a tab rail. */
  tabbed?: boolean;
  /** Collapsed in-place on the workspace strip as a slim vertical spine. */
  collapsed?: boolean;
  /** Optional custom pixel width set by dragging the right column edge (cleared on preset switch or double-click). */
  customWidthPx?: number;
}
