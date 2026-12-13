export type JobState =
  | "PENDING"
  | "PROCESSING"
  | "SUMMARIZED"
  | "ASSETS_DONE"
  | "FLOWS_DONE"
  | "THREATS_RUNNING"
  | "THREATS_DONE"
  | "COMPLETE"
  | "FAILED";

export type ThreatStatus = "open" | "mitigated" | "accepted" | "out_of_scope";

export interface ThreatModelListItem {
  id: string;
  title?: string | null;
  state: JobState;
  diagram_path?: string | null;
  application_type?: string | null;
  updated_at?: string | null;
  threat_count?: number | null;
  high_count?: number;
  medium_count?: number;
  low_count?: number;
  reviewed_count?: number;
}

export interface Asset {
  type: string;
  name: string;
  description: string;
  criticality: string;
}

export interface DataFlow {
  flow_description: string;
  source_entity: string;
  target_entity: string;
}

export interface TrustBoundary {
  purpose: string;
  source_entity: string;
  target_entity: string;
}

export interface ThreatSource {
  category: string;
  description: string;
  example: string;
}

export interface Threat {
  code?: string;
  status?: ThreatStatus;
  name: string;
  stride_category: string;
  description: string;
  target: string;
  source: string;
  likelihood: string;
  impact: string;
  mitigations: string[];
  prerequisites: string[];
  vector: string;
}

export interface ThreatModelResult {
  id: string;
  owner: string;
  title?: string | null;
  diagram_path?: string | null;
  application_type?: string | null;
  state: JobState;
  updated_at?: string | null;
  input_description?: string | null;
  summary?: string;
  visual_inventory?: string;
  assets?: Asset[];
  flows?: {
    data_flows?: DataFlow[];
    trust_boundaries?: TrustBoundary[];
    threat_sources?: ThreatSource[];
  };
  threats?: Threat[];
  meta?: {
    threat_count?: number;
    stride_counts?: Record<string, number>;
    likelihood_counts?: Record<string, number>;
    triage_counts?: Record<string, number>;
  };
  threat_iteration?: number;
  error?: string;
}

export interface JobStatusResponse {
  id: string;
  state: JobState;
  detail?: Record<string, unknown> | null;
  updated_at?: string | null;
  retry?: number;
}

export interface ProviderPreset {
  label: string;
  base_url: string;
  hint: string;
}

export interface InferenceSettings {
  provider_preset: string;
  base_url: string;
  model: string;
  has_api_key: boolean;
  vision_enabled: boolean;
  sentry_enabled_override: boolean;
  sentry_base_url: string;
  sentry_model: string;
  has_sentry_api_key: boolean;
  reasoning_effort: string;
  source: string;
  presets: Record<string, ProviderPreset>;
}

export interface InferenceSettingsUpdate {
  provider_preset: string;
  base_url: string;
  model: string;
  api_key?: string;
  clear_api_key?: boolean;
  vision_enabled: boolean;
  sentry_enabled_override: boolean;
  sentry_base_url?: string;
  sentry_model?: string;
  sentry_api_key?: string;
  clear_sentry_api_key?: boolean;
  reasoning_effort: string;
}

export interface InferenceTestResult {
  ok: boolean;
  reachable: boolean;
  base_url: string;
  latency_ms: number | null;
  models: string[];
  error: string | null;
}
