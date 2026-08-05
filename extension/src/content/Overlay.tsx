import { useCallback, useEffect, useMemo, useState } from "react";
import { setResolution, verifyClaim } from "../shared/api";
import { splitClaims } from "../shared/types";
import type {
  Analysis,
  Author,
  Claim,
  RecordProfile,
  Resolution,
  Signal,
  Verification,
} from "../shared/types";
import { focusHighlight } from "./highlight";

const RESOLUTION_LABEL: Record<Resolution, string> = {
  unresolved: "unresolved",
  true: "came true",
  mostly_true: "mostly true",
  mixed: "mixed",
  mostly_false: "mostly false",
  false: "did not happen",
  unverifiable: "unverifiable",
};

const TRUST_COLORS: [number, string][] = [
  [80, "#7ddc9a"],
  [62, "#b9e08a"],
  [45, "#ffc43d"],
  [28, "#ffa06b"],
  [0, "#ff7b6b"],
];

function trustColor(index: number): string {
  return TRUST_COLORS.find(([threshold]) => index >= threshold)?.[1] ?? "#ff7b6b";
}

/**
 * What the overlay is showing.
 *
 * An article or video produces an `analysis`; a YouTube channel page has no
 * single document to score, so it shows the channel's record directly.
 */
export type View =
  | { kind: "analysis"; analysis: Analysis }
  | { kind: "author"; label: string; authors: Author[] };

export function ScoreBadge({ view, onClick }: { view: View; onClick: () => void }) {
  if (view.kind === "author") {
    const author = view.authors[0];
    return (
      <button className="badge" onClick={onClick} data-testid="cbl-badge">
        <span
          className="dot"
          style={{ background: author ? trustColor(author.trust.trust_index) : "#d3d7de" }}
          data-testid="cbl-score"
        >
          {author ? Math.round(author.trust.trust_index) : "—"}
        </span>
        <span className="badge-label">
          <strong>{author ? "Track record" : "No record yet"}</strong>
          <span data-testid="cbl-badge-subtitle">
            {author
              ? `${author.display_name} · ${author.trust.resolved_claims} resolved`
              : view.label}
          </span>
        </span>
      </button>
    );
  }

  const { analysis } = view;
  const author = analysis.authors[0];
  const subtitle = author
    ? `${author.display_name} · trust ${Math.round(author.trust.trust_index)}`
    : (analysis.outlet_name ?? "No byline found");
  return (
    <button className="badge" onClick={onClick} data-testid="cbl-badge">
      <span className={`dot ${analysis.verdict}`} data-testid="cbl-score">
        {Math.round(analysis.clickbait_score)}
      </span>
      <span className="badge-label">
        <strong>Clickbait Lens</strong>
        <span data-testid="cbl-badge-subtitle">{subtitle}</span>
      </span>
    </button>
  );
}

function SignalCard({ signal }: { signal: Signal }) {
  const bodyEvidence = signal.evidence.filter((e) => e.where === "body");
  const headlineEvidence = signal.evidence.filter((e) => e.where === "headline");
  return (
    <div className="signal" data-testid="cbl-signal" data-signal-id={signal.id}>
      <div className="signal-head">
        <strong>{signal.label}</strong>
        <span className={`sev ${signal.severity >= 0.6 ? "hot" : ""}`}>
          {Math.round(signal.severity * 100)}%
        </span>
      </div>
      <p>{signal.explanation}</p>
      {headlineEvidence.length > 0 && (
        <div className="chips" style={{ marginTop: 6 }}>
          {headlineEvidence.slice(0, 6).map((evidence, index) => (
            <span className="chip" key={index}>
              {evidence.text}
              {evidence.note ? ` — ${evidence.note}` : ""}
            </span>
          ))}
        </div>
      )}
      {bodyEvidence.map((evidence, index) => (
        <button
          type="button"
          className="quote"
          key={index}
          data-testid="cbl-evidence"
          onClick={() => focusHighlight(evidence.text)}
          title="Jump to this sentence in the article"
        >
          “{evidence.text}”
          <small>{evidence.note || "in the article body"} · click to jump</small>
        </button>
      ))}
    </div>
  );
}

function EvidenceList({ verification }: { verification: Verification }) {
  return (
    <div className="verdict" data-testid="cbl-verification">
      <h4>
        Suggested: {RESOLUTION_LABEL[verification.suggested_resolution]} (
        {Math.round(verification.confidence * 100)}% confidence)
      </h4>
      <p>{verification.rationale}</p>
      <ul className="evidence">
        {verification.evidence.slice(0, 5).map((item, index) => (
          <li key={index}>
            <a href={item.url} target="_blank" rel="noreferrer noopener">
              {item.title || item.url}
            </a>{" "}
            <span className={`stance ${item.stance > 0 ? "pos" : item.stance < 0 ? "neg" : ""}`}>
              {item.stance > 0 ? "supports" : item.stance < 0 ? "refutes" : "neutral"}
            </span>
            <span className="why">
              {item.source} · {item.stance_reason}
            </span>
          </li>
        ))}
        {verification.evidence.length === 0 && <li>No evidence returned for this query.</li>}
      </ul>
      <p style={{ marginTop: 6 }}>
        <a href={verification.search_url} target="_blank" rel="noreferrer noopener">
          Check the search yourself →
        </a>
      </p>
    </div>
  );
}

function ClaimCard({ claim, onChanged }: { claim: Claim; onChanged: () => void }) {
  const [verification, setVerification] = useState<Verification | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolution, setLocalResolution] = useState<Resolution>(claim.resolution);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  if (claim.id === null) return null;
  const claimId = claim.id;

  return (
    <div className="claim" data-testid="cbl-claim" data-claim-id={claimId}>
      <p className="claim-text">{claim.text}</p>
      <div className="chips">
        <span className={`chip ${claim.kind}`}>{claim.kind.replace("_", " ")}</span>
        {claim.horizon_text && <span className="chip">by {claim.horizon_text}</span>}
        <span className={`chip ${resolution}`} data-testid="cbl-claim-resolution">
          {RESOLUTION_LABEL[resolution]}
        </span>
      </div>
      <div className="actions">
        <button
          className="action primary"
          data-testid="cbl-verify"
          disabled={busy}
          onClick={() =>
            run(async () => {
              setVerification(await verifyClaim(claimId, false));
            })
          }
        >
          {busy ? "Searching…" : "Check the record"}
        </button>
        {verification && verification.suggested_resolution !== "unresolved" && (
          <button
            className="action"
            data-testid="cbl-accept"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await setResolution(
                  claimId,
                  verification.suggested_resolution,
                  verification.rationale,
                );
                setLocalResolution(verification.suggested_resolution);
                onChanged();
              })
            }
          >
            Accept verdict
          </button>
        )}
        <button
          className="action"
          data-testid="cbl-mark-true"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await setResolution(claimId, "true");
              setLocalResolution("true");
              onChanged();
            })
          }
        >
          Mark true
        </button>
        <button
          className="action"
          data-testid="cbl-mark-false"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await setResolution(claimId, "false");
              setLocalResolution("false");
              onChanged();
            })
          }
        >
          Mark false
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {verification && <EvidenceList verification={verification} />}
    </div>
  );
}

/**
 * The shape of the record, not just its average.
 *
 * This block answers "is this a broken clock?" — someone who calls a crash
 * every quarter, is wrong nearly every time, and gets remembered for the one
 * call that landed. A single accuracy number hides that. A hit rate sitting
 * next to a directional bias does not.
 */
function RecordPanel({ record }: { record: RecordProfile }) {
  if (record.tracked_claims === 0) return null;

  const rate = record.batting_average;
  return (
    <div className="record" data-testid="cbl-record">
      {record.broken_clock && (
        <div className="flag" data-testid="cbl-broken-clock">
          Broken clock
        </div>
      )}
      <p className="verdict-line">{record.verdict}</p>
      <div className="chips">
        {rate !== null && (
          <span
            className={`chip ${rate <= 0.35 ? "false" : rate >= 0.7 ? "true" : "mixed"}`}
            data-testid="cbl-batting-average"
          >
            {Math.round(rate * 100)}% hit rate
          </span>
        )}
        {record.dominant_direction !== "mixed" && (
          <span className="chip" data-testid="cbl-direction">
            calls {record.dominant_direction} {Math.round(record.directional_bias * 100)}%
          </span>
        )}
        {record.repeat_calls > 0 && (
          <span className="chip">
            {record.distinct_calls} distinct of {record.tracked_claims}
          </span>
        )}
        {record.period_months !== null && record.period_months > 0 && (
          <span className="chip" data-testid="cbl-period">
            over {Math.round(record.period_months)} months
          </span>
        )}
        {record.vague_statements > 0 && (
          <span className="chip">{record.vague_statements} too vague to score</span>
        )}
      </div>
      {record.notes.length > 0 && (
        <ul className="notes">
          {record.notes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AuthorCard({ author }: { author: Author }) {
  const { trust } = author;
  return (
    <div className="author" data-testid="cbl-author" data-author-id={author.id}>
      <div className="author-head">
        <span
          className="trust-ring"
          style={{ background: trustColor(trust.trust_index) }}
          data-testid="cbl-trust-index"
        >
          {Math.round(trust.trust_index)}
        </span>
        <div>
          <h3>{author.display_name}</h3>
          <span>
            {author.primary_outlet_domain ?? "unknown outlet"} · {trust.grade} ·{" "}
            {trust.resolved_claims}/{trust.total_claims} claims resolved
          </span>
        </div>
      </div>
      <RecordPanel record={author.record} />
      <div className="bars">
        {Object.entries(trust.breakdown).map(([label, value]) => (
          <div className="bar" key={label}>
            <span>{label.replace("_", " ")}</span>
            <span className="track">
              <span className="fill" style={{ width: `${Math.min(100, value * 2.5)}%` }} />
            </span>
            <span>{value.toFixed(0)}</span>
          </div>
        ))}
      </div>
      {trust.notes.length > 0 && (
        <ul className="notes">
          {trust.notes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Tab = "signals" | "predictions" | "authors";

export function Panel({
  analysis,
  error,
  onClose,
  onRefresh,
}: {
  analysis: Analysis;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const [tab, setTab] = useState<Tab>("signals");
  const { scoreable: predictions, other } = useMemo(
    () => splitClaims(analysis.claims),
    [analysis.claims],
  );

  return (
    <div className="panel" data-testid="cbl-panel">
      <div className="panel-head">
        <div>
          <h1>{analysis.title}</h1>
          <p>
            {analysis.outlet_name ?? analysis.outlet_domain ?? "unknown outlet"} · analyzer:{" "}
            {analysis.analyzer}
          </p>
        </div>
        <button className="close" onClick={onClose} aria-label="Close" data-testid="cbl-close">
          ×
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "signals"} onClick={() => setTab("signals")}>
          Headline ({analysis.signals.length})
        </button>
        <button
          role="tab"
          aria-selected={tab === "predictions"}
          onClick={() => setTab("predictions")}
          data-testid="cbl-tab-predictions"
        >
          Predictions ({predictions.length})
        </button>
        <button
          role="tab"
          aria-selected={tab === "authors"}
          onClick={() => setTab("authors")}
          data-testid="cbl-tab-authors"
        >
          Authors ({analysis.authors.length})
        </button>
      </div>
      <div className="body">
        {tab === "signals" && (
          <>
            <div className="score-row">
              <span className="score-num">{Math.round(analysis.clickbait_score)}</span>
              <span className="score-meta">
                /100 clickbait score · {analysis.verdict}
                <br />
                Higher means the headline promises more than the article delivers.
              </span>
            </div>
            {analysis.signals.length === 0 ? (
              <p className="empty">
                Nothing flagged — the headline matches what the article supports.
              </p>
            ) : (
              analysis.signals.map((signal) => <SignalCard key={signal.id} signal={signal} />)
            )}
          </>
        )}
        {tab === "predictions" && (
          <>
            {predictions.length === 0 ? (
              <p className="empty">No falsifiable predictions found in this article.</p>
            ) : (
              predictions.map((claim) => (
                <ClaimCard key={claim.id ?? claim.text} claim={claim} onChanged={onRefresh} />
              ))
            )}
          </>
        )}
        {tab === "authors" && (
          <>
            {analysis.authors.length === 0 ? (
              <p className="empty">
                No byline was found on this page, so there is no track record to show.
              </p>
            ) : (
              analysis.authors.map((author) => <AuthorCard key={author.id} author={author} />)
            )}
          </>
        )}
      </div>
      <div className="foot">
        {/* Both numbers, both named. Never one total that could be read as either. */}
        <span data-testid="cbl-claim-counts">
          {predictions.length} scoreable · {other.length} not scoreable
        </span>
        <button className="action" onClick={onRefresh} data-testid="cbl-refresh">
          Re-analyze
        </button>
      </div>
    </div>
  );
}

function AuthorPanel({
  view,
  onClose,
}: {
  view: Extract<View, { kind: "author" }>;
  onClose: () => void;
}) {
  return (
    <div className="panel" data-testid="cbl-panel">
      <div className="panel-head">
        <div>
          <h1>{view.label}</h1>
          <p>Track record across everything Clickbait Lens has seen</p>
        </div>
        <button className="close" onClick={onClose} aria-label="Close" data-testid="cbl-close">
          ×
        </button>
      </div>
      <div className="body">
        {view.authors.length === 0 ? (
          <p className="empty">
            No record for this channel yet. Open one of their videos and it starts building.
          </p>
        ) : (
          view.authors.map((author) => <AuthorCard key={author.id} author={author} />)
        )}
      </div>
    </div>
  );
}

export function Overlay({
  view,
  error,
  onRefresh,
}: {
  view: View;
  error: string | null;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);

  const toggle = useCallback(() => setOpen((value) => !value), []);

  useEffect(() => {
    const listener = (message: { type?: string }) => {
      if (message?.type === "overlay:toggle") toggle();
    };
    chrome.runtime?.onMessage?.addListener(listener);
    return () => chrome.runtime?.onMessage?.removeListener(listener);
  }, [toggle]);

  if (!open) {
    return (
      <div className="root">
        <ScoreBadge view={view} onClick={toggle} />
      </div>
    );
  }

  return (
    <div className="root">
      {view.kind === "author" ? (
        <AuthorPanel view={view} onClose={() => setOpen(false)} />
      ) : (
        <Panel
          analysis={view.analysis}
          error={error}
          onClose={() => setOpen(false)}
          onRefresh={onRefresh}
        />
      )}
    </div>
  );
}
