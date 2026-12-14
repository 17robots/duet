import { createSignal } from "solid-js";
import { api } from "./api";

export interface ImageLightboxModalProps {
  url: string;
  name: string;
  onClose: () => void;
  onOpenInPane: (url: string, name: string) => void;
  onError: (msg: string) => void;
}

export function ImageLightboxModal(props: ImageLightboxModalProps) {
  const [zoomed, setZoomed] = createSignal(false);

  const handleClose = () => {
    setZoomed(false);
    props.onClose();
  };

  return (
    <div class="modal-backdrop lightbox-backdrop" onMouseDown={handleClose}>
      <div class="lightbox-frame" onMouseDown={(e) => e.stopPropagation()}>
        <div class="lightbox-head">
          <span class="lightbox-title">{props.name}</span>
          <button
            type="button"
            class={`mini-btn ${zoomed() ? "active" : ""}`}
            title="Toggle fit vs 100% actual pixels"
            onClick={() => setZoomed((v) => !v)}
          >
            {zoomed() ? "Fit" : "100%"}
          </button>
          <button
            type="button"
            class="mini-btn"
            title="Open this picture in a side-by-side Niri window pane"
            onClick={() => {
              const { url, name } = props;
              handleClose();
              props.onOpenInPane(url, name);
            }}
          >
            Open in Pane
          </button>
          <button
            type="button"
            class="mini-btn"
            title="Open in system image viewer"
            onClick={() => {
              const url = props.url;
              if (url.startsWith("/api/uploads/")) {
                void api
                  .uploadOpen(url)
                  .then((res) => {
                    if (!res.ok) props.onError(res.error || "Could not open image externally");
                  })
                  .catch((err) =>
                    props.onError(err instanceof Error ? err.message : "Could not open image externally"),
                  );
              } else {
                window.open(url, "_blank", "noopener,noreferrer");
              }
            }}
          >
            Open ↗
          </button>
          <button type="button" class="settings-close-btn" onClick={handleClose}>
            ×
          </button>
        </div>
        <div
          class={`lightbox-stage ${zoomed() ? "is-zoomed" : "is-fit"}`}
          onDblClick={() => setZoomed((v) => !v)}
        >
          <img
            class={`lightbox-img ${zoomed() ? "is-zoomed" : ""}`}
            src={props.url}
            alt={props.name}
          />
        </div>
      </div>
    </div>
  );
}
