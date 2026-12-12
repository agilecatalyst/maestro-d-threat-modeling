import { useState, type ReactNode } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { SettingsModal } from "./SettingsModal";
import { StackHealth } from "./StackHealth";

export function Layout() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [modelHint, setModelHint] = useState<string | null>(null);

  return (
    <div className="shell">
      <header className="header">
        <div className="brand">
          <div className="brand-mark" aria-hidden>
            MD
          </div>
          <div>
            <h1>Maestro&apos;D ThreatModeling</h1>
            <p>Fine local-first STRIDE · Prepared fresh on-premise, zero cloud preservatives</p>
          </div>
        </div>
        <nav className="nav" aria-label="Primary navigation">
          <NavLink to="/" end className={({ isActive }) => (isActive ? "active" : "")}>
            Catalog
          </NavLink>
          <NavLink to="/new" className={({ isActive }) => (isActive ? "active" : "")}>
            New model
          </NavLink>
          <button
            type="button"
            className="nav-btn"
            onClick={() => setSettingsOpen(true)}
          >
            AI Settings
          </button>
        </nav>
      </header>
      <Outlet />
      <footer className="app-footer">
        <span>Maestro&apos;D · OWASP-oriented · Inference stays in your own kitchen</span>
        <StackHealth overrideModel={modelHint} />
      </footer>
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={(cfg) => setModelHint(cfg.model)}
      />
    </div>
  );
}

export function StateBadge({ state }: { state: string }) {
  const cls =
    state === "COMPLETE"
      ? "complete"
      : state === "FAILED"
        ? "failed"
        : state === "PENDING"
          ? "pending"
          : "processing";
  return <span className={`state-badge ${cls}`}>{state.replace(/_/g, " ")}</span>;
}

export function LinkButton({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="btn btn-ghost">
      {children}
    </Link>
  );
}
