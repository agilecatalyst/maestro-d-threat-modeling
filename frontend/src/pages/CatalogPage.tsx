import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { deleteThreatModel, diagramFileUrl, listThreatModels } from "../api/client";
import { StateBadge } from "../components/Layout";
import type { ThreatModelListItem } from "../types";

function formatWhen(iso?: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function CatalogPage() {
  const [items, setItems] = useState<ThreatModelListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const refresh = () => {
    setLoading(true);
    listThreatModels()
      .then((data) => setItems(data.items))
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    refresh();
  }, []);

  const handleDelete = async (item: ThreatModelListItem) => {
    if (!window.confirm(`Delete "${item.title || "Untitled model"}" permanently?`)) return;
    setDeletingId(item.id);
    setError(null);
    try {
      await deleteThreatModel(item.id);
      setItems((prev) => prev.filter((row) => row.id !== item.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="panel">
      <div className="catalog-head">
        <div>
          <span className="kicker-tag">House Ledger</span>
          <h2 style={{ margin: "0.15rem 0 0.25rem" }}>Threat model catalog</h2>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Prepared fresh on this machine — local PostgreSQL, zero cloud preservatives.
          </p>
        </div>
        <div className="actions-row" style={{ margin: 0 }}>
          {!loading && items.length > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={refresh}>
              Refresh
            </button>
          )}
          <Link to="/new" className="btn btn-primary btn-sm">
            + New threat model
          </Link>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {loading && (
        <div className="empty">
          <div className="spinner" style={{ margin: "0 auto 0.75rem" }} />
          Opening the house ledger…
        </div>
      )}

      {!loading && items.length === 0 && (
        <div className="empty">
          The pass is empty.{" "}
          <Link to="/new">Place your first architecture blueprint on the pass</Link>
        </div>
      )}

      {!loading && items.length > 0 && (
        <div className="catalog-grid">
          {items.map((item) => {
            const total = item.threat_count ?? 0;
            const high = item.high_count ?? 0;
            const med = item.medium_count ?? 0;
            const low = item.low_count ?? 0;
            const reviewed = item.reviewed_count ?? 0;
            return (
              <article key={item.id} className="catalog-card">
                <Link to={`/models/${item.id}`} className="catalog-card-link">
                  <div className="catalog-thumb">
                    {item.diagram_path ? (
                      <img
                        src={diagramFileUrl(item.id)}
                        alt=""
                        loading="lazy"
                      />
                    ) : (
                      <span className="catalog-thumb-placeholder">STRIDE</span>
                    )}
                  </div>
                  <div className="catalog-card-body">
                    <div className="catalog-card-top">
                      <strong>{item.title || "Untitled model"}</strong>
                      <StateBadge state={item.state} />
                    </div>
                    <div className="catalog-card-meta">
                      <span>{item.application_type || "hybrid"}</span>
                      <span>·</span>
                      <span>Updated {formatWhen(item.updated_at)}</span>
                    </div>
                    {total > 0 && (
                      <div className="catalog-risk-pills">
                        <span className="mini-pill">{total} threats</span>
                        {high > 0 && <span className="risk-badge risk-high">{high} High</span>}
                        {med > 0 && <span className="risk-badge risk-medium">{med} Med</span>}
                        {low > 0 && <span className="risk-badge risk-low">{low} Low</span>}
                        {reviewed > 0 && (
                          <span className="mini-pill reviewed-pill">
                            {reviewed}/{total} reviewed
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </Link>
                <div className="catalog-card-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={deletingId === item.id}
                    onClick={() => void handleDelete(item)}
                    aria-label={`Delete ${item.title || "model"}`}
                  >
                    {deletingId === item.id ? "…" : "Delete"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
