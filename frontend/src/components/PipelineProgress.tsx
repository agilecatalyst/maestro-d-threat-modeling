import { useEffect, useMemo, useState } from "react";
import type { ThreatModelResult } from "../types";

const STEPS = [
  {
    key: "summary",
    label: "1. Vision",
    sub: "Ingredients",
    doneStates: ["SUMMARIZED", "ASSETS_DONE", "FLOWS_DONE", "THREATS_RUNNING", "THREATS_DONE", "COMPLETE"],
    activeStates: ["PENDING", "PROCESSING"],
  },
  {
    key: "assets",
    label: "2. Assets",
    sub: "Mise en place",
    doneStates: ["ASSETS_DONE", "FLOWS_DONE", "THREATS_RUNNING", "THREATS_DONE", "COMPLETE"],
    activeStates: ["SUMMARIZED"],
  },
  {
    key: "flows",
    label: "3. Flows",
    sub: "Service routes",
    doneStates: ["FLOWS_DONE", "THREATS_RUNNING", "THREATS_DONE", "COMPLETE"],
    activeStates: ["ASSETS_DONE"],
  },
  {
    key: "threats",
    label: "4. STRIDE",
    sub: "Stress-testing",
    doneStates: ["THREATS_DONE", "COMPLETE"],
    activeStates: ["FLOWS_DONE", "THREATS_RUNNING"],
  },
  {
    key: "done",
    label: "5. Ready",
    sub: "Order up",
    doneStates: ["COMPLETE"],
    activeStates: ["THREATS_DONE"],
  },
];

function extractBlindSpotLine(visualInventory?: string): string | null {
  if (!visualInventory) return null;
  const match = /Visual Ambiguities[^:\n]*:\s*([^\n]+)/i.exec(visualInventory);
  if (match?.[1]) return match[1].trim();
  const fallback = /Unstated Controls[^:\n]*:\s*([^\n]+)/i.exec(visualInventory);
  return fallback?.[1]?.trim() || null;
}

function stageHeadline(state: string, model?: ThreatModelResult | null): string {
  switch (state) {
    case "PENDING":
    case "PROCESSING":
      return "Inspecting the ingredients — Vision scanning your architecture blueprint…";
    case "SUMMARIZED":
      return "Ingredients verified — preparing mise en place (identifying core components)…";
    case "ASSETS_DONE":
      return `Mise en place complete (${model?.assets?.length ?? 0} components) — mapping service routes & trust boundaries…`;
    case "FLOWS_DONE":
      return `Routes plated (${model?.flows?.data_flows?.length ?? 0} flows, ${model?.flows?.trust_boundaries?.length ?? 0} boundaries) — stress-testing the recipe (Round 1/2)…`;
    case "THREATS_RUNNING":
      return `First course on the pass (${model?.threats?.length ?? 0} early threats) — closing remaining STRIDE gaps (Round 2/2)…`;
    case "THREATS_DONE":
      return "Final garnish — assigning threat codes & compiling risk summary…";
    default:
      return "Preparing your threat model locally…";
  }
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

type Props = {
  state: string;
  error?: string | null;
  model?: ThreatModelResult | null;
};

export function PipelineProgress({ state, error, model }: Props) {
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (state === "COMPLETE" || state === "FAILED") return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [state === "COMPLETE" || state === "FAILED"]);

  const blindSpot = useMemo(
    () => extractBlindSpotLine(model?.visual_inventory),
    [model?.visual_inventory],
  );

  if (state === "COMPLETE") {
    return null;
  }

  if (state === "FAILED") {
    return (
      <div className="error-banner">
        <strong>Kitchen stopped</strong> — {error || "check agent logs or retry the order."}
      </div>
    );
  }

  const assets = model?.assets ?? [];
  const boundaries = model?.flows?.trust_boundaries ?? [];
  const earlyThreats = model?.threats ?? [];

  return (
    <section className="kitchen-pass" aria-label="Live threat model preparation">
      <div className="kitchen-pass-header">
        <div>
          <span className="kicker-tag">The Kitchen Pass · Live Preparation</span>
          <p className="kitchen-headline">
            <span className="spinner" aria-hidden /> {stageHeadline(state, model)}
          </p>
        </div>
        <span className="kitchen-clock" aria-label="Elapsed time">
          {formatClock(elapsedSec)}
        </span>
      </div>

      <div className="pipeline" role="list" aria-label="Pipeline stages">
        {STEPS.map((step) => {
          const isDone = step.doneStates.includes(state);
          const isActive = step.activeStates.includes(state);
          const cls = isDone ? "done" : isActive ? "active" : "";
          return (
            <div key={step.key} className={`pipeline-step ${cls}`} role="listitem">
              <strong>{step.label}</strong>
              <span>{step.sub}</span>
            </div>
          );
        })}
      </div>

      {(blindSpot || assets.length > 0 || boundaries.length > 0 || earlyThreats.length > 0) && (
        <div className="kitchen-feed" aria-live="polite">
          {blindSpot && (
            <div className="feed-line">
              <span className="feed-tag note">Chef&apos;s Note</span>
              <span>{blindSpot}</span>
            </div>
          )}

          {assets.length > 0 && (
            <div className="feed-line">
              <span className="feed-tag">Mise en place</span>
              <div className="feed-pills">
                {assets.slice(0, 10).map((a) => (
                  <span key={a.name} className="mini-pill">
                    {a.name}
                  </span>
                ))}
                {assets.length > 10 && <span className="mini-pill">+{assets.length - 10} more</span>}
              </div>
            </div>
          )}

          {boundaries.length > 0 && (
            <div className="feed-line">
              <span className="feed-tag boundary">Boundaries</span>
              <span>
                {boundaries
                  .slice(0, 3)
                  .map((b) => `${b.source_entity} → ${b.target_entity}`)
                  .join(" · ")}
                {boundaries.length > 3 ? ` · +${boundaries.length - 3} more` : ""}
              </span>
            </div>
          )}

          {earlyThreats.length > 0 && (
            <div className="feed-early-threats">
              <div className="feed-early-title">
                First course on the pass ({earlyThreats.length} threats found so far — still refining)
              </div>
              {earlyThreats.slice(0, 6).map((t, idx) => (
                <div key={t.code || `${t.name}-${idx}`} className="feed-threat-row">
                  <span className="threat-code-badge">{t.code || `TM-${String(idx + 1).padStart(2, "0")}`}</span>
                  <span className={`risk-badge risk-${(t.likelihood || "medium").toLowerCase()}`}>
                    {t.likelihood}
                  </span>
                  <span className="feed-threat-name">{t.name}</span>
                  <span className="feed-threat-cat">{t.stride_category}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
