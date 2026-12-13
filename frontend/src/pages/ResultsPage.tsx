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
import { DiagramLightbox } from "../components/DiagramLightbox";
import { PipelineProgress } from "../components/PipelineProgress";
import { StateBadge } from "../components/Layout";
import { SentryDrawer } from "../components/SentryDrawer";
import { ThreatCard } from "../components/ThreatCard";
import { ThreatEditorModal } from "../components/ThreatEditorModal";
import { isSentryEnabled } from "../config";
import type { DataFlow, Threat, ThreatModelResult, ThreatStatus } from "../types";

type Tab = "summary" | "assets" | "flows" | "threats";

const STRIDE_COLORS: Record<string, string> = {
  Spoofing: "#a78bfa",
  Tampering: "#f87171",
  Repudiation: "#60a5fa",
  "Information Disclosure": "#fb923c",
  "Denial of Service": "#facc15",
  "Elevation of Privilege": "#4ade80",
};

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
  const [highOnly, setHighOnly] = useState(false);
  const [retryBusy, setRetryBusy] = useState(false);
  const [pinDiagram, setPinDiagram] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [expandedCodes, setExpandedCodes] = useState<Record<string, boolean>>({});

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
              2000,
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
  const diagramUrl = id && model?.diagram_path ? diagramFileUrl(id) : null;

  const strideCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const t of model?.threats ?? []) {
      counts[t.stride_category] = (counts[t.stride_category] || 0) + 1;
    }
    return counts;
  }, [model?.threats]);

  const strideCategories = useMemo(
    () => Object.keys(strideCounts).sort(),
    [strideCounts],
  );

  const sortedThreats = useMemo(() => {
    const rank: Record<string, number> = { high: 0, medium: 1, low: 2 };
    return [...(model?.threats ?? [])].sort((a, b) => {
      const ra = rank[(a.likelihood || "medium").toLowerCase()] ?? 1;
      const rb = rank[(b.likelihood || "medium").toLowerCase()] ?? 1;
      if (ra !== rb) return ra - rb;
      return (a.code || a.name).localeCompare(b.code || b.name);
    });
  }, [model?.threats]);

  const filteredThreats = useMemo(() => {
    return sortedThreats.filter((t) => {
      if (strideFilter && t.stride_category !== strideFilter) return false;
      if (highOnly && (t.likelihood || "").toLowerCase() !== "high") return false;
      return true;
    });
  }, [sortedThreats, strideFilter, highOnly]);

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

  const reviewedCount = useMemo(
    () => (model?.threats ?? []).filter((t) => t.status && t.status !== "open").length,
    [model?.threats],
  );

  const totalThreats = model?.threats?.length ?? 0;
  const allExpanded =
    filteredThreats.length > 0 &&
    filteredThreats.every((t) => Boolean(expandedCodes[t.code || t.name]));

  const toggleAllThreats = () => {
    const nextOpen = !allExpanded;
    const nextMap: Record<string, boolean> = { ...expandedCodes };
    for (const t of filteredThreats) {
      nextMap[t.code || t.name] = nextOpen;
    }
    setExpandedCodes(nextMap);
  };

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

  const handleStatusChange = async (threat: Threat, nextStatus: ThreatStatus) => {
    if (!id) return;
    setMutationBusy(true);
    setError(null);
    try {
      const result = await mutateThreats(id, "update", [{ ...threat, status: nextStatus }]);
      applyMutationResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update triage status");
    } finally {
      setMutationBusy(false);
    }
  };

  const handleDeleteThreat = async (threat: Threat) => {
    if (!id || !window.confirm(`Delete "${threat.code ? `${threat.code} · ` : ""}${threat.name}"?`)) return;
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
        setError("No new threats found for this flow — ask Sentry to dig deeper or add manually.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Flow scan failed");
    } finally {
      setFlowScanBusy(null);
    }
  };

  const showPinnedRail = pinDiagram && diagramUrl && tab !== "summary" && !sentryOpen;

  return (
    <div className={`results-layout ${sentryOpen ? "with-sentry" : ""}`}>
      <section className="panel results-main">
        {/* Executive Workbench Header */}
        <div className="workbench-header">
          <div>
            <div className="workbench-breadcrumb">
              <Link to="/">← House Ledger</Link>
              <span>·</span>
              <span>{model?.application_type || "hybrid"}</span>
              {model?.updated_at && (
                <>
                  <span>·</span>
                  <span>
                    Updated{" "}
                    {new Date(model.updated_at).toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </span>
                </>
              )}
            </div>
            <h2 style={{ margin: "0.2rem 0 0" }}>{model?.title || "Threat model"}</h2>
          </div>

          <div className="workbench-toolbar">
            {canExport && (
              <>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={exportBusy !== null}
                  onClick={() => void handleExport("pdf")}
                >
                  {exportBusy === "pdf" ? "Plating PDF…" : "Download PDF"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={exportBusy !== null}
                  onClick={() => void handleExport("json")}
                >
                  {exportBusy === "json" ? "Exporting…" : "JSON"}
                </button>
              </>
            )}
            {canExport && isSentryEnabled() && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setSentryOpen((prev) => !prev)}
              >
                {sentryOpen ? "Hide Sentry" : "Spar with Sentry"}
              </button>
            )}
            <StateBadge state={state} />
          </div>
        </div>

        {error && <div className="error-banner">{error}</div>}

        {/* The Kitchen Pass — shown ONLY while running or failed */}
        <PipelineProgress state={state} error={model?.error} model={model} />

        {isFailed && model && (
          <div className="actions-row" style={{ marginTop: "0.75rem" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={retryBusy || !model.input_description}
              onClick={() => void handleRetry()}
            >
              {retryBusy ? "Re-firing…" : "Retry pipeline"}
            </button>
            {!model.input_description && (
              <span style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>
                No saved description — start a new model from the wizard.
              </span>
            )}
          </div>
        )}

        {loading && !model && !shouldPoll && (
          <div className="empty">
            <div className="spinner" style={{ margin: "0 auto 0.75rem" }} />
            Loading threat model…
          </div>
        )}

        {showBody && model && (
          <>
            {/* Tabs + Pin Diagram toggle */}
            <div className="tabs-bar">
              <div className="tabs" role="tablist" aria-label="Threat model views">
                {(
                  [
                    ["summary", "Overview"],
                    ["assets", `Assets (${model.assets?.length ?? 0})`],
                    ["flows", `Flows & Boundaries (${model.flows?.data_flows?.length ?? 0})`],
                    ["threats", `Threats (${totalThreats})`],
                  ] as [Tab, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    className={`tab ${tab === key ? "active" : ""}`}
                    onClick={() => setTab(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="tabs-tools">
                {totalThreats > 0 && (
                  <span className="triage-progress" title="Architect review progress">
                    {reviewedCount}/{totalThreats} reviewed
                  </span>
                )}
                {diagramUrl && tab !== "summary" && !sentryOpen && (
                  <button
                    type="button"
                    className={`btn btn-ghost btn-sm ${pinDiagram ? "active-pill" : ""}`}
                    onClick={() => setPinDiagram((v) => !v)}
                  >
                    {pinDiagram ? "Unpin diagram" : "Pin diagram"}
                  </button>
                )}
              </div>
            </div>

            <div className={`workbench-body ${showPinnedRail ? "with-pinned-diagram" : ""}`}>
              <div className="workbench-content">
                {/* OVERVIEW TAB — 2-column Architect Layout */}
                {tab === "summary" && (
                  <div className="overview-grid">
                    {diagramUrl && (
                      <div className="diagram-card">
                        <div className="diagram-card-head">
                          <span className="kicker-tag">Architecture Blueprint</span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setLightboxOpen(true)}
                          >
                            Zoom ⤢
                          </button>
                        </div>
                        <button
                          type="button"
                          className="diagram-zoom-trigger"
                          onClick={() => setLightboxOpen(true)}
                          aria-label="Open full-screen architecture diagram"
                        >
                          <img src={diagramUrl} alt="Architecture diagram" />
                        </button>
                      </div>
                    )}

                    <div className="overview-side">
                      <div className="meta-grid compact">
                        <div className="meta-item">
                          <span>Total Threats</span>
                          <strong>{totalThreats}</strong>
                        </div>
                        <div className="meta-item">
                          <span>High</span>
                          <strong style={{ color: "#fca5a5" }}>{likelihoodSummary.High}</strong>
                        </div>
                        <div className="meta-item">
                          <span>Medium</span>
                          <strong style={{ color: "#fcd34d" }}>{likelihoodSummary.Medium}</strong>
                        </div>
                        <div className="meta-item">
                          <span>Low</span>
                          <strong style={{ color: "#86efac" }}>{likelihoodSummary.Low}</strong>
                        </div>
                      </div>

                      {totalThreats > 0 && (
                        <div className="stride-meter" aria-label="STRIDE distribution">
                          <div className="stride-meter-bar">
                            {Object.entries(strideCounts).map(([cat, count]) => (
                              <span
                                key={cat}
                                title={`${cat}: ${count}`}
                                style={{
                                  width: `${(count / totalThreats) * 100}%`,
                                  background: STRIDE_COLORS[cat] || "var(--accent)",
                                }}
                              />
                            ))}
                          </div>
                          <div className="stride-meter-legend">
                            {Object.entries(strideCounts).map(([cat, count]) => (
                              <button
                                key={cat}
                                type="button"
                                className="legend-chip"
                                onClick={() => {
                                  setStrideFilter(cat);
                                  setTab("threats");
                                }}
                              >
                                <i style={{ background: STRIDE_COLORS[cat] || "var(--accent)" }} />
                                {cat} ({count})
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="summary-card">
                        <span className="kicker-tag">Executive Summary</span>
                        {model.summary ? (
                          <p className="summary-prose">{model.summary}</p>
                        ) : (
                          <p className="empty" style={{ padding: "1rem 0" }}>
                            Waiting for Vision summary…
                          </p>
                        )}
                      </div>

                      {model.visual_inventory && (
                        <details className="chefs-note-box">
                          <summary>Chef&apos;s Note — Visual Inventory &amp; Observed Blind Spots</summary>
                          <pre className="inventory-pre">{model.visual_inventory}</pre>
                        </details>
                      )}
                    </div>
                  </div>
                )}

                {/* ASSETS TAB */}
                {tab === "assets" && (
                  <div className="table-wrap">
                    {(model.assets?.length ?? 0) > 0 ? (
                      <table>
                        <thead>
                          <tr>
                            <th>Type</th>
                            <th>Component</th>
                            <th>Criticality</th>
                            <th>Role &amp; Data Handled</th>
                          </tr>
                        </thead>
                        <tbody>
                          {model.assets!.map((asset) => (
                            <tr key={asset.name}>
                              <td>{asset.type}</td>
                              <td>
                                <strong>{asset.name}</strong>
                              </td>
                              <td>
                                <span
                                  className={`risk-badge risk-${(asset.criticality || "medium").toLowerCase()}`}
                                >
                                  {asset.criticality}
                                </span>
                              </td>
                              <td>{asset.description}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <p className="empty">No assets identified yet.</p>
                    )}
                  </div>
                )}

                {/* FLOWS & BOUNDARIES TAB */}
                {tab === "flows" && (
                  <div className="grid-cards">
                    {(model.flows?.trust_boundaries?.length ?? 0) > 0 && (
                      <div className="subsection-block">
                        <h3 className="subsection-title">
                          Trust Boundaries ({model.flows!.trust_boundaries!.length})
                        </h3>
                        <div className="table-wrap">
                          <table>
                            <thead>
                              <tr>
                                <th>Source Zone</th>
                                <th>Target Zone</th>
                                <th>Security Boundary Purpose</th>
                              </tr>
                            </thead>
                            <tbody>
                              {model.flows!.trust_boundaries!.map((boundary, idx) => (
                                <tr key={`${boundary.source_entity}-${boundary.target_entity}-${idx}`}>
                                  <td>
                                    <strong>{boundary.source_entity}</strong>
                                  </td>
                                  <td>
                                    <strong>{boundary.target_entity}</strong>
                                  </td>
                                  <td>{boundary.purpose}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    <div className="subsection-block">
                      <h3 className="subsection-title">
                        Data Flows ({model.flows?.data_flows?.length ?? 0})
                      </h3>
                      {(model.flows?.data_flows?.length ?? 0) > 0 ? (
                        <div className="grid-cards">
                          {model.flows!.data_flows!.map((flow, index) => {
                            const scanKey = `${flow.source_entity}-${flow.target_entity}`;
                            return (
                              <div className="flow-row-card" key={`${flow.source_entity}-${index}`}>
                                <div>
                                  <div className="flow-route">
                                    {flow.source_entity} <span>→</span> {flow.target_entity}
                                  </div>
                                  <p className="flow-desc">{flow.flow_description}</p>
                                </div>
                                {canEdit && (
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    disabled={flowScanBusy !== null || mutationBusy}
                                    onClick={() => void handleScanFlow(flow)}
                                  >
                                    {flowScanBusy === scanKey ? "Scanning…" : "Scan flow"}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="empty">No data flows yet.</p>
                      )}
                    </div>

                    {(model.flows?.threat_sources?.length ?? 0) > 0 && (
                      <div className="subsection-block">
                        <h3 className="subsection-title">Threat Actors</h3>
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
                                  <td>
                                    <strong>{source.category}</strong>
                                  </td>
                                  <td>{source.description}</td>
                                  <td>{source.example}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* THREATS TAB — Compact Scannable Accordion + Triage */}
                {tab === "threats" && (
                  <>
                    <div className="threats-toolbar">
                      <div className="filter-pills" role="group" aria-label="Filter threats">
                        <button
                          type="button"
                          className={`filter-pill ${strideFilter === null && !highOnly ? "active" : ""}`}
                          onClick={() => {
                            setStrideFilter(null);
                            setHighOnly(false);
                          }}
                        >
                          All ({totalThreats})
                        </button>
                        <button
                          type="button"
                          className={`filter-pill high-pill ${highOnly ? "active" : ""}`}
                          onClick={() => setHighOnly((v) => !v)}
                        >
                          High only ({likelihoodSummary.High})
                        </button>
                        {strideCategories.map((cat) => (
                          <button
                            key={cat}
                            type="button"
                            className={`filter-pill ${strideFilter === cat ? "active" : ""}`}
                            onClick={() => setStrideFilter((prev) => (prev === cat ? null : cat))}
                          >
                            {cat} ({strideCounts[cat]})
                          </button>
                        ))}
                      </div>

                      <div className="threats-toolbar-actions">
                        {filteredThreats.length > 0 && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            aria-expanded={allExpanded}
                            onClick={toggleAllThreats}
                          >
                            {allExpanded ? "Collapse all" : "Expand all"}
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={mutationBusy}
                            onClick={openAddThreat}
                          >
                            + Add threat
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="threats-sort-hint">
                      Sorted by Likelihood (High → Low), then Threat ID · Click any row to expand mitigations
                    </div>

                    <div className="grid-cards">
                      {filteredThreats.length > 0 ? (
                        filteredThreats.map((threat) => {
                          const key = threat.code || threat.name;
                          return (
                            <ThreatCard
                              key={key}
                              threat={threat}
                              expanded={Boolean(expandedCodes[key])}
                              onToggle={(open) =>
                                setExpandedCodes((prev) => ({ ...prev, [key]: open }))
                              }
                              editable={canEdit}
                              triageBusy={mutationBusy}
                              onStatusChange={(next) => void handleStatusChange(threat, next)}
                              onEdit={() => openEditThreat(threat)}
                              onDelete={() => void handleDeleteThreat(threat)}
                            />
                          );
                        })
                      ) : (
                        <p className="empty">No threats match the current filter.</p>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Optional Pinned Diagram Rail */}
              {showPinnedRail && diagramUrl && (
                <aside className="pinned-diagram-rail" aria-label="Pinned architecture diagram">
                  <div className="diagram-card-head">
                    <span className="kicker-tag">Pinned Blueprint</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setLightboxOpen(true)}
                    >
                      Zoom ⤢
                    </button>
                  </div>
                  <button
                    type="button"
                    className="diagram-zoom-trigger"
                    onClick={() => setLightboxOpen(true)}
                    aria-label="Zoom pinned architecture diagram"
                  >
                    <img src={diagramUrl} alt="Pinned architecture diagram" />
                  </button>
                </aside>
              )}
            </div>

            {canEdit && (
              <p className="review-disclaimer" style={{ marginTop: "1.25rem", marginBottom: 0 }}>
                AI-generated starting point — human architect review remains mandatory before audit or sign-off.
                {" "}
                <a
                  href="https://github.com/agilecatalyst/maestro-d-threat-modeling/blob/main/SECURITY.md"
                  target="_blank"
                  rel="noreferrer"
                >
                  SECURITY.md
                </a>
                {" · "}
                <a
                  href="https://github.com/agilecatalyst/maestro-d-threat-modeling/blob/main/NOTICE"
                  target="_blank"
                  rel="noreferrer"
                >
                  NOTICE
                </a>
              </p>
            )}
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

        {diagramUrl && (
          <DiagramLightbox
            open={lightboxOpen}
            src={diagramUrl}
            title={model?.title || "Architecture Blueprint"}
            onClose={() => setLightboxOpen(false)}
          />
        )}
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
