import type { Threat, ThreatStatus } from "../types";

const STATUS_LABELS: Record<ThreatStatus, string> = {
  open: "To Review",
  mitigated: "Mitigated",
  accepted: "Accepted Risk",
  out_of_scope: "Out of Scope",
};

function strideClass(category: string) {
  return `stride-${category.toLowerCase().replace(/\s+/g, "-")}`;
}

function riskClass(likelihood: string) {
  const norm = (likelihood || "medium").toLowerCase();
  if (norm === "high") return "risk-high";
  if (norm === "low") return "risk-low";
  return "risk-medium";
}

export function StrideBadge({ category }: { category: string }) {
  return <span className={`stride-badge ${strideClass(category)}`}>{category}</span>;
}

type Props = {
  threat: Threat;
  expanded: boolean;
  onToggle: (open: boolean) => void;
  editable?: boolean;
  triageBusy?: boolean;
  onStatusChange?: (status: ThreatStatus) => void;
  onEdit?: () => void;
  onDelete?: () => void;
};

export function ThreatCard({
  threat,
  expanded,
  onToggle,
  editable,
  triageBusy,
  onStatusChange,
  onEdit,
  onDelete,
}: Props) {
  const currentStatus: ThreatStatus = threat.status || "open";
  const hasTriageControl = Boolean(editable && onStatusChange);

  return (
    <div className={`threat-accordion-wrap ${riskClass(threat.likelihood)} status-${currentStatus}`}>
      <details
        className="threat-accordion"
        open={expanded}
        onToggle={(e) => {
          const next = e.currentTarget.open;
          if (next !== expanded) onToggle(next);
        }}
      >
        <summary className={`threat-summary ${hasTriageControl ? "with-triage-slot" : ""}`}>
          <span className="threat-summary-main">
            {threat.code && <span className="threat-code-badge">{threat.code}</span>}
            <span className={`risk-badge ${riskClass(threat.likelihood)}`}>{threat.likelihood}</span>
            <StrideBadge category={threat.stride_category} />
            <span className="threat-summary-title">{threat.name}</span>
          </span>
          <span className="threat-summary-right">
            <span className="threat-summary-target" title={threat.target}>
              {threat.target}
            </span>
            {!hasTriageControl && currentStatus !== "open" && (
              <span className={`triage-pill status-${currentStatus}`}>
                {STATUS_LABELS[currentStatus]}
              </span>
            )}
          </span>
        </summary>

        <div className="threat-body">
          <p className="threat-narrative">{threat.description}</p>

          <div className="threat-meta-grid">
            <div>
              <span>Target</span>
              <strong>{threat.target}</strong>
            </div>
            <div>
              <span>Threat Actor</span>
              <strong>{threat.source}</strong>
            </div>
            <div>
              <span>Attack Vector</span>
              <strong>{threat.vector}</strong>
            </div>
            <div>
              <span>Impact</span>
              <strong>{threat.impact}</strong>
            </div>
          </div>

          {threat.prerequisites?.length > 0 && (
            <div className="threat-prereqs">
              <span className="threat-section-label">Prerequisites:</span>{" "}
              <span>{threat.prerequisites.join(" · ")}</span>
            </div>
          )}

          {threat.mitigations?.length > 0 && (
            <div style={{ marginTop: "0.6rem" }}>
              <div className="threat-section-label">Recommended Mitigations</div>
              <ul className="mitigation-list">
                {threat.mitigations.map((item, idx) => (
                  <li key={`${threat.code || threat.name}-m-${idx}`}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {editable && (
            <div className="threat-card-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={onEdit}>
                Edit details
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onDelete}>
                Delete
              </button>
            </div>
          )}
        </div>
      </details>

      {hasTriageControl && onStatusChange && (
        <div className="threat-triage-slot">
          <select
            aria-label={`Triage status for ${threat.code || threat.name}`}
            className={`triage-select status-${currentStatus}`}
            value={currentStatus}
            disabled={triageBusy}
            onChange={(e) => onStatusChange(e.target.value as ThreatStatus)}
          >
            {(Object.entries(STATUS_LABELS) as [ThreatStatus, string][]).map(([val, label]) => (
              <option key={val} value={val}>
                {label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
