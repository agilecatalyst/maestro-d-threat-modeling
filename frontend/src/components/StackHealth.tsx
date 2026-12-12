import { useEffect, useState } from "react";
import { getApiHealth, getInferenceSettings } from "../api/client";

type Props = {
  overrideModel?: string | null;
};

export function StackHealth({ overrideModel }: Props) {
  const [status, setStatus] = useState<"ok" | "down" | "checking">("checking");
  const [modelName, setModelName] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const health = await getApiHealth();
        if (!cancelled) setStatus(health.status === "healthy" ? "ok" : "down");
        if (health.status === "healthy") {
          try {
            const cfg = await getInferenceSettings();
            if (!cancelled && cfg.model) setModelName(cfg.model);
          } catch {
            // Optional model indicator; keep health badge working
          }
        }
      } catch {
        if (!cancelled) setStatus("down");
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const activeModel = overrideModel || modelName;
  const label =
    status === "checking" ? "API…" : status === "ok" ? "API online" : "API offline";
  const color =
    status === "ok" ? "var(--accent)" : status === "down" ? "#e57373" : "var(--text-muted)";

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
      <span
        aria-hidden
        style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          background: color,
          display: "inline-block",
        }}
      />
      {label}
      {status === "ok" && activeModel ? ` · Model: ${activeModel}` : ""}
    </span>
  );
}
