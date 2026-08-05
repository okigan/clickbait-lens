import { useCallback, useEffect, useState } from "react";
import { getSettings, saveSettings } from "../shared/api";
import { AuthorCard } from "../content/Overlay";
import { DEFAULT_SETTINGS, splitClaims, type Analysis, type Settings } from "../shared/types";

async function activeTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

/**
 * Why the backend could not be reached.
 *
 * "offline" on its own sends people looking for the wrong problem — a typo in
 * the URL, a server on a different port and a server that is genuinely not
 * running all look identical otherwise.
 */
function diagnose(apiBase: string, cause: unknown): string {
  let host = "";
  try {
    host = new URL(apiBase).hostname;
  } catch {
    return `"${apiBase}" is not a valid URL.`;
  }
  if (host !== "127.0.0.1" && host !== "localhost") {
    return (
      `Cannot reach ${apiBase}. The extension is only permitted to call ` +
      "127.0.0.1 and localhost — a different host needs a manifest change."
    );
  }
  const detail = cause instanceof Error ? cause.message : String(cause);
  return `Cannot reach ${apiBase} (${detail}). Is the backend running? Start it with \`make serve\`.`;
}

export function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [health, setHealth] = useState<"checking" | "up" | "down">("checking");
  const [healthDetail, setHealthDetail] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const tabId = await activeTabId();
    const response = await chrome.runtime.sendMessage({ type: "analysis:get", tabId });
    setAnalysis((response?.analysis as Analysis | null) ?? null);
  }, []);

  const checkHealth = useCallback(async (apiBase: string) => {
    setHealth("checking");
    setHealthDetail(null);
    try {
      const response = await fetch(`${apiBase}/health`);
      if (!response.ok) {
        setHealth("down");
        setHealthDetail(
          `${apiBase}/health returned ${response.status}. Something is listening on that ` +
            "port, but it is not the Clickbait Lens backend.",
        );
        return;
      }
      // A 200 is not enough: another service on the same port will answer too.
      // The backend names itself so we can tell the difference.
      const body = (await response.json().catch(() => null)) as { service?: string } | null;
      if (body?.service !== "clickbait-lens") {
        setHealth("down");
        setHealthDetail(
          `${apiBase} answered, but it is a different application — not the Clickbait Lens ` +
            "backend. Start ours on another port with `make serve PORT=9000` and set that " +
            "URL here.",
        );
        return;
      }
      setHealth("up");
    } catch (cause) {
      setHealth("down");
      setHealthDetail(diagnose(apiBase, cause));
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const loaded = await getSettings();
      setSettings(loaded);
      await refresh();
      await checkHealth(loaded.apiBase);
    })();
  }, [refresh, checkHealth]);

  const update = async (patch: Partial<Settings>) => {
    const next = await saveSettings(patch);
    setSettings(next);
    // A changed URL is worth re-checking immediately; that is the whole reason
    // someone edits this field.
    if (patch.apiBase !== undefined) await checkHealth(next.apiBase);
  };

  const send = async (type: string) => {
    const tabId = await activeTabId();
    if (typeof tabId === "number") {
      await chrome.tabs.sendMessage(tabId, { type }).catch(() => {});
    }
  };

  return (
    <main>
      <header>
        <h1>Clickbait Lens</h1>
        <span className={`status ${health}`} data-testid="popup-health">
          {health === "up" ? "backend online" : health === "down" ? "backend offline" : "checking…"}
        </span>
      </header>

      {health === "down" && healthDetail && (
        <p className="error" data-testid="popup-health-detail">
          {healthDetail}{" "}
          <button className="link" onClick={() => void checkHealth(settings.apiBase)}>
            Retry
          </button>
        </p>
      )}

      {analysis ? (
        <section data-testid="popup-analysis">
          <div className="score">
            <span className={`dot ${analysis.verdict}`}>
              {Math.round(analysis.clickbait_score)}
            </span>
            <div>
              <strong>{analysis.title}</strong>
              <small data-testid="popup-claim-counts">
                {analysis.signals.length} signal(s) ·{" "}
                {splitClaims(analysis.claims).scoreable.length} scoreable prediction(s) ·{" "}
                {analysis.outlet_domain ?? "unknown outlet"}
              </small>
            </div>
          </div>
          {analysis.authors.map((author) => (
            <AuthorCard key={author.id} author={author} />
          ))}
          {analysis.authors.length === 0 && (
            <p className="empty">No byline detected on this page.</p>
          )}
        </section>
      ) : (
        <p className="empty" data-testid="popup-empty">
          No article analyzed on this tab yet. Open a news article and the overlay appears at the
          bottom right.
        </p>
      )}

      <section className="controls">
        <button onClick={() => send("overlay:toggle")}>Toggle overlay</button>
        <button
          onClick={async () => {
            await send("analysis:rerun");
            window.setTimeout(() => void refresh(), 900);
          }}
        >
          Re-analyze
        </button>
      </section>

      <section className="settings">
        <label>
          <span>API base URL</span>
          <input
            value={settings.apiBase}
            data-testid="popup-api-base"
            onChange={(event) => void update({ apiBase: event.target.value })}
          />
        </label>
        <label className="row">
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(event) => void update({ enabled: event.target.checked })}
          />
          <span>Analyze pages automatically</span>
        </label>
        <label className="row">
          <input
            type="checkbox"
            checked={settings.autoHighlight}
            onChange={(event) => void update({ autoHighlight: event.target.checked })}
          />
          <span>Highlight contradicting sentences in the article</span>
        </label>
      </section>
    </main>
  );
}
