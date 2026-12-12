import { useEffect, useRef, useState } from "react";
import {
  getInferenceSettings,
  testInferenceConnection,
  updateInferenceSettings,
} from "../api/client";
import type { InferenceSettings, InferenceTestResult } from "../types";

type Props = {
  open: boolean;
  onClose: () => void;
  onSaved?: (settings: InferenceSettings) => void;
};

export function SettingsModal({ open, onClose, onSaved }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sentryTesting, setSentryTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [presets, setPresets] = useState<InferenceSettings["presets"]>({});
  const [preset, setPreset] = useState("llamacpp");
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:8080/v1");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  const [clearApiKey, setClearApiKey] = useState(false);
  const [visionEnabled, setVisionEnabled] = useState(true);
  const [reasoningEffort, setReasoningEffort] = useState("");

  const [sentryOverride, setSentryOverride] = useState(false);
  const [sentryBaseUrl, setSentryBaseUrl] = useState("");
  const [sentryModel, setSentryModel] = useState("");
  const [sentryApiKey, setSentryApiKey] = useState("");
  const [hasSentryKey, setHasSentryKey] = useState(false);
  const [clearSentryKey, setClearSentryKey] = useState(false);

  const [probe, setProbe] = useState<InferenceTestResult | null>(null);
  const [sentryProbe, setSentryProbe] = useState<InferenceTestResult | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Safari fallback for light-dismiss outside click when closedby is unsupported
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };
    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    setProbe(null);
    setSentryProbe(null);
    getInferenceSettings()
      .then((cfg) => {
        setPresets(cfg.presets ?? {});
        setPreset(cfg.provider_preset || "custom");
        setBaseUrl(cfg.base_url || "");
        setModel(cfg.model || "");
        setApiKey("");
        setHasApiKey(cfg.has_api_key);
        setClearApiKey(false);
        setVisionEnabled(cfg.vision_enabled);
        setReasoningEffort(cfg.reasoning_effort || "");
        setSentryOverride(cfg.sentry_enabled_override);
        setSentryBaseUrl(cfg.sentry_base_url || "");
        setSentryModel(cfg.sentry_model || "");
        setSentryApiKey("");
        setHasSentryKey(cfg.has_sentry_api_key);
        setClearSentryKey(false);
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [open]);

  const applyPreset = (key: string) => {
    setPreset(key);
    const entry = presets[key];
    if (entry?.base_url) {
      setBaseUrl(entry.base_url);
    }
    setProbe(null);
  };

  const runTest = async () => {
    setTesting(true);
    setError(null);
    setProbe(null);
    try {
      const res = await testInferenceConnection({
        base_url: baseUrl,
        api_key: apiKey || undefined,
        use_stored_key: !clearApiKey,
      });
      setProbe(res);
      if (res.ok && res.models.length > 0 && !res.models.includes(model)) {
        setModel(res.models[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection probe failed");
    } finally {
      setTesting(false);
    }
  };

  const runSentryTest = async () => {
    const targetUrl = sentryBaseUrl.trim() || baseUrl.trim();
    setSentryTesting(true);
    setError(null);
    setSentryProbe(null);
    try {
      const res = await testInferenceConnection({
        base_url: targetUrl,
        api_key: sentryApiKey || undefined,
        use_stored_key: !clearSentryKey,
      });
      setSentryProbe(res);
      if (res.ok && res.models.length > 0 && !sentryModel) {
        setSentryModel(res.models[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sentry probe failed");
    } finally {
      setSentryTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await updateInferenceSettings({
        provider_preset: preset,
        base_url: baseUrl.trim(),
        model: model.trim(),
        api_key: apiKey.trim() || undefined,
        clear_api_key: clearApiKey,
        vision_enabled: visionEnabled,
        sentry_enabled_override: sentryOverride,
        sentry_base_url: sentryOverride ? sentryBaseUrl.trim() : "",
        sentry_model: sentryOverride ? sentryModel.trim() : "",
        sentry_api_key: sentryOverride && sentryApiKey.trim() ? sentryApiKey.trim() : undefined,
        clear_sentry_api_key: clearSentryKey,
        reasoning_effort: reasoningEffort,
      });
      setHasApiKey(saved.has_api_key);
      setHasSentryKey(saved.has_sentry_api_key);
      setApiKey("");
      setSentryApiKey("");
      setClearApiKey(false);
      setClearSentryKey(false);
      setNotice("Kitchen engine updated — active immediately without restart.");
      onSaved?.(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="bistro-dialog"
      aria-labelledby="ai-settings-title"
      onClose={onClose}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="bistro-dialog-header">
        <div>
          <span className="kicker-tag">Kitchen Engine</span>
          <h1 id="ai-settings-title" className="dialog-title">
            AI Inference Settings
          </h1>
          <p className="subtitle" style={{ margin: "0.2rem 0 0" }}>
            Choose your local stove — llama.cpp, LM Studio, Ollama, MLX, or any OpenAI-compatible server.
          </p>
        </div>
        <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close settings">
          Close
        </button>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {notice && <div className="success-banner">{notice}</div>}

      {loading ? (
        <div className="empty">Loading settings…</div>
      ) : (
        <>
          <div className="field">
            <label>Provider preset</label>
            <div className="preset-row">
              {Object.entries(presets).map(([key, meta]) => (
                <button
                  key={key}
                  type="button"
                  className={`btn btn-ghost ${preset === key ? "active" : ""}`}
                  onClick={() => applyPreset(key)}
                  title={meta.hint}
                >
                  {meta.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label htmlFor="settings-base-url">OpenAI-compatible Base URL</label>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <input
                id="settings-base-url"
                style={{ flex: 1 }}
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  setPreset("custom");
                }}
                placeholder="http://127.0.0.1:8080/v1"
              />
              <button
                type="button"
                className="btn btn-ghost"
                disabled={testing || !baseUrl.trim()}
                onClick={() => void runTest()}
              >
                {testing ? "Testing…" : "Test & Scan"}
              </button>
            </div>
            {probe && (
              <p
                className="hint"
                style={{
                  marginTop: "0.35rem",
                  color: probe.ok ? "var(--success)" : "#fca5a5",
                }}
              >
                {probe.ok
                  ? `Connected (${probe.latency_ms ?? 0} ms) — found ${probe.models.length} model(s).`
                  : `Unreachable: ${probe.error || "connection failed"}`}
              </p>
            )}
          </div>

          <div className="modal-grid">
            <div className="field">
              <label htmlFor="settings-model">Active Model ID</label>
              {probe?.ok && probe.models.length > 0 ? (
                <select
                  id="settings-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                >
                  {!probe.models.includes(model) && model && (
                    <option value={model}>{model} (current)</option>
                  )}
                  {probe.models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="settings-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="qwen4-35b-a3b-m4-64k"
                />
              )}
            </div>

            <div className="field">
              <label htmlFor="settings-reasoning">Reasoning Effort (thinking models)</label>
              <select
                id="settings-reasoning"
                value={reasoningEffort}
                onChange={(e) => setReasoningEffort(e.target.value)}
              >
                <option value="">Server default</option>
                <option value="low">Low (faster extraction)</option>
                <option value="medium">Medium (balanced)</option>
                <option value="high">High (deep analysis)</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label htmlFor="settings-api-key">
              API Key (optional for local servers)
              {hasApiKey && !clearApiKey && (
                <span className="state-badge complete" style={{ marginLeft: "0.5rem" }}>
                  Configured
                </span>
              )}
            </label>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <input
                id="settings-api-key"
                type="password"
                style={{ flex: 1 }}
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setClearApiKey(false);
                }}
                placeholder={hasApiKey ? "Leave blank to keep existing key" : "Leave empty for local servers"}
              />
              {hasApiKey && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setApiKey("");
                    setClearApiKey(true);
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="field" style={{ display: "flex", gap: "1.25rem", flexWrap: "wrap" }}>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={visionEnabled}
                onChange={(e) => setVisionEnabled(e.target.checked)}
              />
              Enable Vision diagram analysis
            </label>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={sentryOverride}
                onChange={(e) => setSentryOverride(e.target.checked)}
              />
              Separate stove/model for Sentry critic
            </label>
          </div>

          {sentryOverride && (
            <div className="settings-subpanel">
              <p className="subtitle" style={{ marginTop: 0 }}>
                Optional fast sparring model (e.g. Ornith or a lightweight local model on another port).
              </p>
              <div className="field">
                <label htmlFor="sentry-base-url">Sentry Base URL (optional, defaults to primary)</label>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <input
                    id="sentry-base-url"
                    style={{ flex: 1 }}
                    value={sentryBaseUrl}
                    onChange={(e) => setSentryBaseUrl(e.target.value)}
                    placeholder={baseUrl || "http://127.0.0.1:8080/v1"}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={sentryTesting}
                    onClick={() => void runSentryTest()}
                  >
                    {sentryTesting ? "Testing…" : "Scan"}
                  </button>
                </div>
                {sentryProbe && (
                  <p
                    className="hint"
                    style={{
                      marginTop: "0.3rem",
                      color: sentryProbe.ok ? "var(--success)" : "#fca5a5",
                    }}
                  >
                    {sentryProbe.ok
                      ? `Sentry endpoint OK (${sentryProbe.latency_ms ?? 0} ms)`
                      : `Unreachable: ${sentryProbe.error}`}
                  </p>
                )}
              </div>

              <div className="modal-grid">
                <div className="field">
                  <label htmlFor="sentry-model">Sentry Model ID</label>
                  {sentryProbe?.ok && sentryProbe.models.length > 0 ? (
                    <select
                      id="sentry-model"
                      value={sentryModel}
                      onChange={(e) => setSentryModel(e.target.value)}
                    >
                      <option value="">Same as primary</option>
                      {sentryProbe.models.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id="sentry-model"
                      value={sentryModel}
                      onChange={(e) => setSentryModel(e.target.value)}
                      placeholder="ornith-1.0-35b"
                    />
                  )}
                </div>
                <div className="field">
                  <label htmlFor="sentry-key">Sentry API Key (optional)</label>
                  <input
                    id="sentry-key"
                    type="password"
                    value={sentryApiKey}
                    onChange={(e) => {
                      setSentryApiKey(e.target.value);
                      setClearSentryKey(false);
                    }}
                    placeholder={hasSentryKey ? "Configured" : "Same as primary"}
                  />
                </div>
              </div>
            </div>
          )}

          <div className="actions-row" style={{ justifyContent: "flex-end", marginTop: "1rem" }}>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || !baseUrl.trim() || !model.trim()}
              onClick={() => void handleSave()}
            >
              {saving ? "Saving…" : "Save AI settings"}
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
