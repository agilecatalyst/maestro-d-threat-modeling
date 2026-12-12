import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  getThreatModel,
  pollUntilComplete,
  downloadExport,
  mutateThreats,
  scanFlowThreats,
  PollTimeoutError,
  POLL_TIMEOUT_MS,
  mergeStatusIntoModel,
  retryThreatModel,
  diagramFileUrl,
} from "../api/client";
import { PipelineProgress } from "../components/PipelineProgress";
import { StateBadge } from "../components/Layout";
import { SentryDrawer } from "../components/SentryDrawer";
import { ThreatCard } from "../components/ThreatCard";
import { ThreatEditorModal } from "../components/ThreatEditorModal";
import { isSentryEnabled } from "../config";
import type { DataFlow, Threat, ThreatModelResult } from "../types";

type Tab = "summary" | "assets" | "flows" | "threats";

export function ResultsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const shouldPoll = searchParams.get("running") === "1";

  const [model, setModel] = useState<ThreatModelResult | null>(null);
  const [liveState, setLiveState] = useState<string>("PROCESSING");
  const [tab, setTab] = useState<Tab>("summary");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState<"pdf" | "json" | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingThreat, setEditingThreat] = useState<Threat | null>(null);
  const [sentryOpen, setSentryOpen] = useState(false);
  const [flowScanBusy, setFlowScanBusy] = useState<string | null>(null);
  const [mutationBusy, setMutationBusy] = useState(false);
  const [strideFilter, setStrideFilter] = useState<string | null>(null);
  const [retryBusy, setRetryBusy] = useState(false);

  const load = async (modelId: string) => {
    const data = await getThreatModel(modelId);
    setModel(data);
    setLiveState(data.state);
    return data;
  };

  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        if (shouldPoll) {
          try {
            await pollUntilComplete(
              id,
              (state) => {
                if (!cancelled) setLiveState(state);
              },
              2500,
              POLL_TIMEOUT_MS,
              (status) => {
                if (!cancelled) {
                  setModel((prev) => mergeStatusIntoModel(id, status, prev));
                  setLoading(false);
                }
              },
            );
          } catch (err) {
            if (err instanceof PollTimeoutError && !cancelled) {
              await load(id);
              setError(
                "Local LLM is still working — refresh in a minute or wait for threats to finish.",
              );
              return;
            }
            throw err;
          }
        }
        if (!cancelled) await load(id);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load results");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [id, shouldPoll]);

  const state = model?.state ?? liveState;
  const isRunning = state !== "COMPLETE" && state !== "FAILED";
  const canExport = state === "COMPLETE";
  const canEdit = state === "COMPLETE" || state === "THREATS_DONE";
  const isFailed = state === "FAILED";
  const showBody = model && (!loading || (shouldPoll && isRunning));

  const strideCategories = useMemo(() => {
    const cats = new Set((model?.threats ?? []).map((t) => t.stride_category));
    return Array.from(cats).sort();
  }, [model?.threats]);

  const filteredThreats = useMemo(() => {
    const rank: Record<string, number> = { high: 0, medium: 1, low: 2 };
    const threats = [...(model?.threats ?? [])].sort((a, b) => {
      const ra = rank[(a.likelihood || "medium").toLowerCase()] ?? 1;
      const rb = rank[(b.likelihood || "medium").toLowerCase()] ?? 1;
      if (ra !== rb) return ra - rb;
      return (a.code || a.name).localeCompare(b.code || b.name);
    });
    if (!strideFilter) return threats;
    return threats.filter((t) => t.stride_category === strideFilter);
  }, [model?.threats, strideFilter]);

  const likelihoodSummary = useMemo(() => {
    const counts = { High: 0, Medium: 0, Low: 0 };
    for (const t of model?.threats ?? []) {
      const lvl = (t.likelihood || "Medium").toLowerCase();
      if (lvl === "high") counts.High += 1;
      else if (lvl === "low") counts.Low += 1;
      else counts.Medium += 1;
    }
    return counts;
  }, [model?.threats]);

  const handleRetry = async () => {
    if (!model) return;
    setRetryBusy(true);
    setError(null);
    try {
      await retryThreatModel(model);
      navigate(`/models/${model.id}?running=1`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setRetryBusy(false);
    }
  };

  const applyMutationResult = (result: { threats: Threat[]; meta?: ThreatModelResult["meta"] }) => {
    setModel((prev) =>
      prev
        ? {
            ...prev,
            threats: result.threats,
            meta: result.meta ?? prev.meta,
          }
        : prev,
    );
  };

  const handleExport = async (format: "pdf" | "json") => {
    if (!id) return;
    setExportBusy(format);
    setError(null);
    try {
      await downloadExport(id, format, model?.title);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExportBusy(null);
    }
  };

  const openAddThreat = () => {
    setEditingThreat(null);
    setEditorOpen(true);
  };

  const openEditThreat = (threat: Threat) => {
    setEditingThreat(threat);
    setEditorOpen(true);
  };

  const handleSaveThreat = async (threat: Threat) => {
    if (!id) return;
    setMutationBusy(true);
    setError(null);
    try {
      const result = await mutateThreats(id, editingThreat ? "update" : "add", [threat]);
      applyMutationResult(result);
      setEditorOpen(false);
      setEditingThreat(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save threat");
    } finally {
      setMutationBusy(false);
    }
  };

  const handleDeleteThreat = async (threat: Threat) => {
    if (!id || !window.confirm(`Delete "${threat.name}"?`)) return;
    setMutationBusy(true);
    setError(null);
    try {
      const result = await mutateThreats(id, "delete", [threat]);
      applyMutationResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete threat");
    } finally {
      setMutationBusy(false);
    }
  };

  const handleScanFlow = async (flow: DataFlow) => {
    if (!id) return;
    const key = `${flow.source_entity}-${flow.target_entity}`;
    setFlowScanBusy(key);
    setError(null);
    try {
      const result = await scanFlowThreats(id, {
        source_entity: flow.source_entity,
        target_entity: flow.target_entity,
        flow_description: flow.flow_description,
      });
      applyMutationResult(result);
      if (result.added > 0) {
        setTab("threats");
      } else {
        setError("No new threats found for this flow — try Sentry or add manually.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Flow scan failed");
    } finally {
      setFlowScanBusy(null);
    }
  };

  return (
    <div className={`results-layout ${sentryOpen ? "with-sentry" : ""}`}>
      <section className="panel results-main">
        <div style={{ display: "flex", justifyContent: "space-between", gap: "1rem", flexWrap: "wrap" }}>
          <div>
            <h2>{model?.title || "Threat model"}</h2>
            <p className="subtitle" style={{ marginBottom: 0 }}>
              {model?.application_type ? `${model.application_type} · ` : ""}
              {model?.updated_at
                ? `Updated ${new Date(model.updated_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`
                : "Local threat model"}
            </p>
          </div>
          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            {canExport && isSentryEnabled() && (
              <button type="button" className="btn btn-primary" onClick={() => setSentryOpen(true)}>
                Spar with Sentry
              </button>
            )}
            <StateBadge state={state} />
          </div>
        </div>

      {error && <div className="error-banner">{error}</div>}

      {canEdit && (
        <p className="review-disclaimer">
          AI-generated starting point — review all threats and mitigations before backlog or audit use.
          See <a href="https://github.com/agilecatalyst/maestro-d-threat-modeling/blob/main/SECURITY.md" target="_blank" rel="noreferrer">SECURITY.md</a>
          {" · "}
          <a href="https://github.com/agilecatalyst/maestro-d-threat-modeling/blob/main/NOTICE" target="_blank" rel="noreferrer">NOTICE</a>
          {" · "}
          <a href="https://github.com/agilecatalyst/maestro-d-threat-modeling/blob/main/LICENSE" target="_blank" rel="noreferrer">Apache-2.0</a>
        </p>
      )}

      {(loading && !model) || (shouldPoll && isRunning && !model?.summary && !model?.assets?.length) ? (
          <>
            <PipelineProgress state={liveState} error={model?.error} />
            <div className="empty">
              <div className="spinner" style={{ margin: "0 auto 0.75rem" }} />
              {isRunning
                ? `Agent is analyzing (${liveState.replace(/_/g, " ").toLowerCase()})…`
                : "Loading results…"}
            </div>
          </>
        ) : null}

        {showBody && model && (
          <>
            <PipelineProgress state={state} error={model.error} />

            {isFailed && (
              <div className="actions-row" style={{ marginTop: "0.75rem" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={retryBusy || !model.input_description}
                  onClick={() => void handleRetry()}
                >
                  {retryBusy ? "Retrying…" : "Retry pipeline"}
                </button>
                {!model.input_description && (
                  <span style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>
                    No saved description — start a new model from the wizard.
                  </span>
                )}
              </div>
            )}

            {isRunning && (
              <p className="subtitle" style={{ marginTop: "0.75rem" }}>
                Partial results below — pipeline still running ({liveState.replace(/_/g, " ").toLowerCase()}).
              </p>
            )}

            {(model.meta || (model.threats?.length ?? 0) > 0) && (
              <div className="meta-grid">
                <div className="meta-item">
                  <span>Total Threats</span>
                  <strong>{model.meta?.threat_count ?? model.threats?.length ?? 0}</strong>
                </div>
                <div className="meta-item">
                  <span>High Likelihood</span>
                  <strong style={{ color: "#fca5a5" }}>{likelihoodSummary.High}</strong>
                </div>
                <div className="meta-item">
                  <span>Medium Likelihood</span>
                  <strong style={{ color: "#fcd34d" }}>{likelihoodSummary.Medium}</strong>
                </div>
                <div className="meta-item">
                  <span>Low Likelihood</span>
                  <strong style={{ color: "#86efac" }}>{likelihoodSummary.Low}</strong>
                </div>
              </div>
            )}

            <div className="tabs">
              {(["summary", "assets", "flows", "threats"] as Tab[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`tab ${tab === key ? "active" : ""}`}
                  onClick={() => setTab(key)}
                >
                  {key.charAt(0).toUpperCase() + key.slice(1)}
                  {key === "threats" && model.threats ? ` (${model.threats.length})` : ""}
                </button>
              ))}
            </div>

            {tab === "summary" && (
              <div>
                {id && model.diagram_path && (
                  <img
                    src={diagramFileUrl(id)}
                    alt="Architecture diagram"
                    style={{
                      maxWidth: "100%",
                      maxHeight: 280,
                      borderRadius: 8,
                      marginBottom: "1rem",
                      border: "1px solid var(--border)",
                    }}
                  />
                )}
                {model.summary ? (
                  <p style={{ whiteSpace: "pre-wrap", lineHeight: 1.65 }}>{model.summary}</p>
                ) : (
                  <p className="empty">No summary yet.</p>
                )}
              </div>
            )}

            {tab === "assets" && (
              <div className="table-wrap">
                {(model.assets?.length ?? 0) > 0 ? (
                  <table>
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th>Name</th>
                        <th>Criticality</th>
                        <th>Description</th>
                      </tr>
                    </thead>
                    <tbody>
                      {model.assets!.map((asset) => (
                        <tr key={asset.name}>
                          <td>{asset.type}</td>
                          <td>{asset.name}</td>
                          <td>{asset.criticality}</td>
                          <td>{asset.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="empty">No assets identified.</p>
                )}
              </div>
            )}

            {tab === "flows" && (
              <div className="grid-cards">
                {(model.flows?.data_flows?.length ?? 0) > 0 ? (
                  model.flows!.data_flows!.map((flow, index) => {
                    const scanKey = `${flow.source_entity}-${flow.target_entity}`;
                    return (
                      <div className="threat-card" key={`${flow.source_entity}-${index}`}>
                        <h3>{flow.source_entity} → {flow.target_entity}</h3>
                        <p>{flow.flow_description}</p>
                        {canEdit && (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={flowScanBusy !== null || mutationBusy}
                            onClick={() => void handleScanFlow(flow)}
                          >
                            {flowScanBusy === scanKey ? "Scanning…" : "Find threats for this flow"}
                          </button>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <p className="empty">No data flows yet.</p>
                )}
                {(model.flows?.trust_boundaries?.length ?? 0) > 0 && (
                  <>
                    <h3 style={{ marginTop: "1rem" }}>Trust boundaries</h3>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Source</th>
                            <th>Target</th>
                            <th>Boundary purpose</th>
                          </tr>
                        </thead>
                        <tbody>
                          {model.flows!.trust_boundaries!.map((boundary, idx) => (
                            <tr key={`${boundary.source_entity}-${boundary.target_entity}-${idx}`}>
                              <td>{boundary.source_entity}</td>
                              <td>{boundary.target_entity}</td>
                              <td>{boundary.purpose}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
                {(model.flows?.threat_sources?.length ?? 0) > 0 && (
                  <>
                    <h3 style={{ marginTop: "1rem" }}>Threat actors</h3>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Category</th>
                            <th>Description</th>
                            <th>Examples</th>
                          </tr>
                        </thead>
                        <tbody>
                          {model.flows!.threat_sources!.map((source) => (
                            <tr key={source.category}>
                              <td>{source.category}</td>
                              <td>{source.description}</td>
                              <td>{source.example}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {tab === "threats" && (
              <>
                {canEdit && (
                  <div className="actions-row" style={{ marginTop: 0, marginBottom: "0.75rem" }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={mutationBusy}
                      onClick={openAddThreat}
                    >
                      + Add threat
                    </button>
                  </div>
                )}
                {strideCategories.length > 1 && (
                  <div className="actions-row" style={{ marginTop: 0, marginBottom: "0.75rem", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className={`btn btn-ghost ${strideFilter === null ? "active" : ""}`}
                      onClick={() => setStrideFilter(null)}
                    >
                      All
                    </button>
                    {strideCategories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className={`btn btn-ghost ${strideFilter === cat ? "active" : ""}`}
                        onClick={() => setStrideFilter(cat)}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                )}
                <div className="grid-cards">
                  {filteredThreats.length > 0 ? (
                    filteredThreats.map((threat) => (
                      <ThreatCard
                        key={threat.name}
                        threat={threat}
                        editable={canEdit}
                        onEdit={() => openEditThreat(threat)}
                        onDelete={() => void handleDeleteThreat(threat)}
                      />
                    ))
                  ) : (
                    <p className="empty">No threats in catalog yet.</p>
                  )}
                </div>
              </>
            )}

            <div className="actions-row">
              <Link to="/" className="btn btn-ghost">
                ← Back to catalog
              </Link>
              {!isRunning && (
                <button type="button" className="btn btn-ghost" onClick={() => id && void load(id)}>
                  Refresh
                </button>
              )}
              {canExport && (
                <>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={exportBusy !== null}
                    onClick={() => void handleExport("pdf")}
                  >
                    {exportBusy === "pdf" ? "Generating PDF…" : "Download PDF"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={exportBusy !== null}
                    onClick={() => void handleExport("json")}
                  >
                    {exportBusy === "json" ? "Exporting…" : "Download JSON"}
                  </button>
                </>
              )}
            </div>
          </>
        )}

        <ThreatEditorModal
          open={editorOpen}
          threat={editingThreat}
          onClose={() => {
            setEditorOpen(false);
            setEditingThreat(null);
          }}
          onSave={(threat) => void handleSaveThreat(threat)}
        />
      </section>

      {model && id && sentryOpen && (
        <SentryDrawer
          open={sentryOpen}
          threatModelId={id}
          model={model}
          onClose={() => setSentryOpen(false)}
          onCatalogChanged={() => void load(id)}
        />
      )}
    </div>
  );
}
