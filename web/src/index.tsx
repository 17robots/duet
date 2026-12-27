import { Errored, lazy, Loading } from "solid-js";
import { render } from "@solidjs/web";
import { setApiTarget } from "./api";
import { DRAFTS_STORAGE_KEY, LAYOUT_STORAGE_KEY } from "./stripState";
import "./styles.css";

const GuestThreadPage = lazy(() => import("./GuestView"), { export: "GuestThreadPage" });
const App = lazy(() => import("./App"), { export: "App" });

const GUEST_TOKEN_SESSION_KEY = "duet.guest.token";

const initialGuestToken = (() => {
  try {
    const hashRaw = (window.location.hash || "").replace(/^#/, "");
    const hashTok = (new URLSearchParams(hashRaw).get("guest") || "").trim();
    const searchTok = (new URLSearchParams(window.location.search).get("guest") || "").trim();
    const tok = hashTok || searchTok;
    if (tok) {
      try {
        sessionStorage.setItem(GUEST_TOKEN_SESSION_KEY, tok);
      } catch {
        /* ignore sessionStorage errors */
      }
      if (typeof window.history?.replaceState === "function") {
        window.history.replaceState(null, "", window.location.pathname || "/");
      }
      return tok;
    }
    try {
      return (sessionStorage.getItem(GUEST_TOKEN_SESSION_KEY) || "").trim();
    } catch {
      return "";
    }
  } catch {
    return "";
  }
})();

if (initialGuestToken) {
  try {
    const relayMatch = /^\/m\/([^/]+)(?:\/|$)/.exec(window.location.pathname || "");
    if (relayMatch?.[1]) {
      const machineId = relayMatch[1];
      setApiTarget({
        id: machineId,
        name: machineId,
        url: `${window.location.origin}/m/${machineId}`,
        token: "",
      });
    }
  } catch {
    /* ignore location parse errors */
  }
}

const CHUNK_RELOAD_KEY = "duet.chunkReloadAt";
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

function formatError(err: unknown): { name: string; message: string; stack: string } {
  if (err instanceof Error) {
    return {
      name: err.name || "Error",
      message: err.message || String(err),
      stack: err.stack || "",
    };
  }
  return {
    name: "Error",
    message: typeof err === "string" ? err : String(err ?? "Unknown UI error"),
    stack: "",
  };
}

function isModuleLoadError(err: unknown): boolean {
  const info = formatError(err);
  const haystack = `${info.name} ${info.message}`.toLowerCase();
  return (
    haystack.includes("importing a module script failed") ||
    haystack.includes("failed to fetch dynamically imported module") ||
    haystack.includes("error loading dynamically imported module") ||
    haystack.includes("unable to preload css") ||
    haystack.includes("chunkloaderror")
  );
}

function tryAutoReloadForStaleChunk(): boolean {
  try {
    const now = Date.now();
    const prev = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || "0");
    if (Number.isFinite(prev) && prev > 0 && now - prev < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
  } catch {
    /* ignore sessionStorage errors */
  }
  window.location.reload();
  return true;
}

if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    tryAutoReloadForStaleChunk();
  });
}

function resetSavedLayoutAndReload() {
  try {
    localStorage.removeItem(LAYOUT_STORAGE_KEY);
    localStorage.removeItem(DRAFTS_STORAGE_KEY);
  } catch {
    /* ignore storage errors */
  }
  window.location.reload();
}

function CrashFallback(props: { err: unknown; reset?: () => void }) {
  const info = () => formatError(props.err);
  const staleChunk = () => isModuleLoadError(props.err);
  const copyDetails = () => {
    const d = info();
    const text = `${d.name}: ${d.message}\n\n${d.stack}`.trim();
    navigator.clipboard?.writeText(text).catch(() => {});
  };

  return (
    <div class="duet-crash-fallback" data-crash-fallback="1" role="alert">
      <div class="duet-crash-card">
        <div class="duet-crash-badge">{staleChunk() ? "UI Update Required" : "UI Recovery"}</div>
        <h1 class="duet-crash-title">
          {staleChunk() ? "Duet UI was updated" : "Duet hit an unexpected UI error"}
        </h1>
        <p class="duet-crash-desc">
          {staleChunk()
            ? "A lazily loaded panel couldn't be fetched because the frontend bundle was rebuilt or the server restarted. Reload to load the latest UI — your threads and files are safe."
            : "Your server, threads, and workspace files are safe. You can retry rendering, reload the window, or reset only the saved strip layout if cached layout state triggered this error."}
        </p>
        <div class="duet-crash-error">
          <strong>{info().name}:</strong> {info().message}
        </div>
        {info().stack ? (
          <details class="duet-crash-stack">
            <summary>Stack trace</summary>
            <pre>{info().stack}</pre>
          </details>
        ) : null}
        <div class="duet-crash-actions">
          {props.reset && !staleChunk() ? (
            <button type="button" class="duet-crash-btn primary" onClick={() => props.reset?.()}>
              Retry
            </button>
          ) : null}
          <button
            type="button"
            class={staleChunk() ? "duet-crash-btn primary" : "duet-crash-btn"}
            onClick={() => window.location.reload()}
          >
            Reload App
          </button>
          <button
            type="button"
            class="duet-crash-btn danger"
            onClick={resetSavedLayoutAndReload}
          >
            Reset Saved Layout &amp; Reload
          </button>
          <button type="button" class="duet-crash-btn ghost" onClick={copyDetails}>
            Copy Error
          </button>
        </div>
      </div>
    </div>
  );
}

function mountBootCrashFallback(root: HTMLElement, err: unknown) {
  const info = formatError(err);
  console.error("[duet] Fatal boot error:", err);
  root.replaceChildren();
  const wrap = document.createElement("div");
  wrap.className = "duet-crash-fallback";
  wrap.dataset.crashFallback = "1";
  wrap.setAttribute("role", "alert");

  const card = document.createElement("div");
  card.className = "duet-crash-card";

  const badge = document.createElement("div");
  badge.className = "duet-crash-badge";
  badge.textContent = "Boot Recovery";

  const title = document.createElement("h1");
  title.className = "duet-crash-title";
  title.textContent = "Duet failed to start";

  const desc = document.createElement("p");
  desc.className = "duet-crash-desc";
  desc.textContent =
    "Your server, threads, and workspace files are untouched. Try reloading, or reset only the saved strip layout.";

  const errBox = document.createElement("div");
  errBox.className = "duet-crash-error";
  errBox.textContent = `${info.name}: ${info.message}`;

  const actions = document.createElement("div");
  actions.className = "duet-crash-actions";

  const reloadBtn = document.createElement("button");
  reloadBtn.type = "button";
  reloadBtn.className = "duet-crash-btn primary";
  reloadBtn.textContent = "Reload App";
  reloadBtn.addEventListener("click", () => window.location.reload());

  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "duet-crash-btn danger";
  resetBtn.textContent = "Reset Saved Layout & Reload";
  resetBtn.addEventListener("click", resetSavedLayoutAndReload);

  actions.append(reloadBtn, resetBtn);
  card.append(badge, title, desc, errBox);

  if (info.stack) {
    const details = document.createElement("details");
    details.className = "duet-crash-stack";
    const summary = document.createElement("summary");
    summary.textContent = "Stack trace";
    const pre = document.createElement("pre");
    pre.textContent = info.stack;
    details.append(summary, pre);
    card.append(details);
  }

  card.append(actions);
  wrap.append(card);
  root.append(wrap);
}

const appRoot = document.getElementById("app")!;

try {
  render(
    () => (
      <Errored
        fallback={(err, reset) => {
          const caught = err();
          console.error("[duet] UI ErrorBoundary caught:", caught);
          if (isModuleLoadError(caught) && tryAutoReloadForStaleChunk()) {
            return (
              <div class="duet-crash-fallback" role="status">
                <div class="duet-crash-card">
                  <div class="duet-crash-badge">Updating UI</div>
                  <h1 class="duet-crash-title">Reloading latest Duet UI…</h1>
                  <p class="duet-crash-desc">
                    The frontend bundle was updated in the background. Reloading cleanly now.
                  </p>
                </div>
              </div>
            );
          }
          return <CrashFallback err={caught} reset={reset} />;
        }}
      >
        {initialGuestToken ? (
          <Loading
            fallback={
              <div style="display:flex;align-items:center;justify-content:center;height:100vh;background:var(--bg);color:var(--text-muted);font:13px var(--font-sans);">
                Loading shared thread…
              </div>
            }
          >
            <GuestThreadPage token={initialGuestToken} />
          </Loading>
        ) : (
          <Loading
            fallback={
              <div style="display:flex;align-items:center;justify-content:center;height:100vh;background:var(--bg);color:var(--text-muted);font:13px var(--font-sans);">
                Loading Duet…
              </div>
            }
          >
            <App />
          </Loading>
        )}
      </Errored>
    ),
    appRoot,
  );
} catch (err) {
  mountBootCrashFallback(appRoot, err);
}
