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
      const hadTrailingCr = buffer.endsWith("\r");
      const combined = buffer + chunk;
      buffer =
        hadTrailingCr || chunk.includes("\r")
          ? combined.replace(/\r\n/g, "\n").replace(/\r(?!$)/g, "\n")
          : combined;
      const frames: SseFrame[] = [];
      let offset = 0;
      let sep = buffer.indexOf("\n\n", offset);
      while (sep >= 0) {
        const block = buffer.slice(offset, sep);
        offset = sep + 2;
        sep = buffer.indexOf("\n\n", offset);

        let event = "message";
        let id = "";
        const dataLines: string[] = [];
        for (const rawLine of block.split("\n")) {
          const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
          if (!line || line.startsWith(":")) continue;
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("id:")) id = line.slice(3).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
        }
        if (event !== "message" || id || dataLines.length > 0) {
          frames.push({ event, id, data: dataLines.join("\n") });
        }
      }
      if (offset > 0) {
        buffer = buffer.slice(offset);
      }
      return frames;
    },
    reset() {
      buffer = "";
    },
  };
}
