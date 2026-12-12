import type { Threat } from "../types";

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
  editable?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
};

export function ThreatCard({ threat, editable, onEdit, onDelete }: Props) {
  return (
    <article className={`threat-card ${riskClass(threat.likelihood)}`}>
      <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap", marginBottom: "0.4rem" }}>
        {threat.code && <span className="threat-code-badge">{threat.code}</span>}
        <h3 style={{ margin: 0 }}>{threat.name}</h3>
        <StrideBadge category={threat.stride_category} />
        <span className={`risk-badge ${riskClass(threat.likelihood)}`}>{threat.likelihood}</span>
        {editable && (
          <span style={{ marginLeft: "auto", display: "flex", gap: "0.35rem" }}>
            <button type="button" className="btn btn-ghost" style={{ padding: "0.25rem 0.55rem" }} onClick={onEdit}>
              Edit
            </button>
            <button type="button" className="btn btn-ghost" style={{ padding: "0.25rem 0.55rem" }} onClick={onDelete}>
              Delete
            </button>
          </span>
        )}
      </div>
      <p>{threat.description}</p>
      <p>
        <strong>Target:</strong> {threat.target} · <strong>Source:</strong> {threat.source}
      </p>
      <p>
        <strong>Vector:</strong> {threat.vector} · <strong>Impact:</strong> {threat.impact}
      </p>
      {threat.mitigations?.length > 0 && (
        <div style={{ marginTop: "0.45rem" }}>
          <strong style={{ fontSize: "0.82rem" }}>Mitigations</strong>
          <ul className="mitigation-list">
            {threat.mitigations.map((item, idx) => (
              <li key={`${threat.code || threat.name}-m-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}
