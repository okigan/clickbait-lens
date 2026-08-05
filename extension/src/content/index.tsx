import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { analyze, findAuthors, getSettings } from "../shared/api";
import { extractPage } from "./extract";
import { applyHighlights, clearHighlights } from "./highlight";
import { Overlay, type View } from "./Overlay";
import { OVERLAY_CSS } from "./styles";
import { extractChannelName, extractVideo, youTubeView } from "./youtube";

const ROOT_ID = "clickbait-lens-root";

/**
 * Watch for single-page-app navigation.
 *
 * YouTube swaps videos without a page load, so a content script that only runs
 * once shows the first video's verdict forever. `yt-navigate-finish` covers
 * YouTube specifically; the interval covers every other SPA.
 */
function onNavigate(callback: () => void): () => void {
  let last = location.href;
  const check = () => {
    if (location.href === last) return;
    last = location.href;
    callback();
  };
  const timer = window.setInterval(check, 1000);
  window.addEventListener("yt-navigate-finish", check);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("yt-navigate-finish", check);
  };
}

function App() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async () => {
    const settings = await getSettings();
    if (!settings.enabled) return;

    const youtube = youTubeView();

    // A channel page has no document to score, but it does have a record.
    if (youtube.kind === "channel") {
      const label = extractChannelName(youtube);
      try {
        const authors = await findAuthors(label, "youtube.com");
        setView({ kind: "author", label, authors });
        setError(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
      return;
    }

    const extract =
      youtube.kind === "watch" ? extractVideo(youtube.canonicalUrl) : extractPage();

    if (!extract.isArticle) {
      setView(null);
      clearHighlights();
      chrome.runtime?.sendMessage?.({ type: "analysis:none" }).catch(() => {});
      return;
    }

    try {
      const analysis = await analyze(extract);
      setView({ kind: "analysis", analysis });
      setError(null);
      chrome.runtime?.sendMessage?.({ type: "analysis:ready", analysis }).catch(() => {});
      if (settings.autoHighlight) applyHighlights(analysis.signals);
      else clearHighlights();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  useEffect(() => {
    void run();
    const stopWatching = onNavigate(() => {
      clearHighlights();
      void run();
    });
    const listener = (message: { type?: string }) => {
      if (message?.type === "analysis:rerun") void run();
    };
    chrome.runtime?.onMessage?.addListener(listener);
    return () => {
      stopWatching();
      chrome.runtime?.onMessage?.removeListener(listener);
    };
  }, [run]);

  // An error before the first successful analysis still deserves a panel, so
  // the user sees that the backend is unreachable rather than nothing at all.
  if (!view) {
    if (!error) return null;
    return (
      <div className="root">
        <div className="panel" data-testid="cbl-panel">
          <div className="panel-head">
            <div>
              <h1>Clickbait Lens</h1>
              <p>Could not analyze this page</p>
            </div>
          </div>
          <p className="error" data-testid="cbl-error">
            {error}
          </p>
        </div>
      </div>
    );
  }

  return <Overlay view={view} error={error} onRefresh={run} />;
}

function mount(): void {
  if (document.getElementById(ROOT_ID)) return;
  const host = document.createElement("div");
  host.id = ROOT_ID;
  // Shadow DOM keeps the host page's CSS out of the overlay and vice versa.
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = OVERLAY_CSS;
  const container = document.createElement("div");
  shadow.append(style, container);
  document.documentElement.appendChild(host);

  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

mount();
