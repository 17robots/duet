export interface SseFrame {
  event: string;
  id: string;
  data: string;
}

/**
 * Pure incremental SSE frame parser for React Native XHR `responseText` progress chunks.
 * Normalizes CRLF/CR, preserves incomplete trailing frames across chunks, skips empty/comment lines,
 * and emits parsed `{ event, id, data }` frames.
 */
export function createSseFrameParser(): {
  push: (chunk: string) => SseFrame[];
  reset: () => void;
} {
  let buffer = "";

  return {
    push(chunk: string): SseFrame[] {
      if (!chunk) return [];
      buffer = (buffer + chunk).replace(/\r\n/g, "\n").replace(/\r(?!$)/g, "\n");
      const frames: SseFrame[] = [];
      let sep = buffer.indexOf("\n\n");
      while (sep >= 0) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        sep = buffer.indexOf("\n\n");

        let event = "message";
        let id = "";
        const dataLines: string[] = [];
        for (const rawLine of block.split("\n")) {
          const line = rawLine.replace(/\r$/, "");
          if (!line || line.startsWith(":")) continue;
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("id:")) id = line.slice(3).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
        }
        if (event !== "message" || id || dataLines.length > 0) {
          frames.push({ event, id, data: dataLines.join("\n") });
        }
      }
      return frames;
    },
    reset() {
      buffer = "";
    },
  };
}
