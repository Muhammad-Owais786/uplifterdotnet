export type AutomationLevel = "automated" | "assessment_only" | "specialist" | "unsupported";

export type ProjectSourceKind = "upload" | "local" | "git";

export type RunStatus =
  | "queued"
  | "running"
  | "awaiting_review"
  | "approved"
  | "rejected"
  | "blocked"
  | "failed"
  | "cancelled";

export type StageStatus = "pending" | "running" | "passed" | "blocked" | "failed" | "skipped";

export type GateStatus = "passed" | "failed" | "blocked" | "warning" | "skipped";

export interface PackageReference {
  name: string;
  version: string;
  source: string;
}

export interface ProjectInventory {
  path: string;
  name: string;
  target_framework: string;
  output_type: string;
  app_model: string;
  sdk_style: boolean;
  packages: PackageReference[];
  project_references: string[];
  assembly_references: string[];
  custom_imports: string[];
  com_references: string[];
  loose_binaries: string[];
  sql_usage: boolean;
  entity_framework_usage: boolean;
}

export interface Finding {
  code: string;
  message: string;
  path: string;
}

export interface BusinessLogicFinding {
  category: string;
  path: string;
  line: string;
  keyword: string;
}

export interface SourceAssessment {
  projects: ProjectInventory[];
  source_files: number;
  solution_files: string[];
  detected_app_models: string[];
  sql_usage: boolean;
  entity_framework_usage: boolean;
  blockers: Finding[];
  warnings: Finding[];
  automation_level: AutomationLevel;
  recommended_action: string;
  business_logic_findings: BusinessLogicFinding[];
}

export interface TargetFramework {
  moniker: string;
  version: string;
  channel: string;
  supported: boolean;
  support_ends: string;
  recommended: boolean;
  requires_risk_acceptance: boolean;
  note: string;
}

export interface ProjectRecord {
  id: string;
  tenant_id: string;
  name: string;
  source_kind: ProjectSourceKind;
  source_location: string;
  source_ref: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface RunStageRecord {
  id: number;
  sequence: number;
  name: string;
  status: StageStatus;
  started_at: string | null;
  finished_at: string | null;
  detail: Record<string, unknown> | null;
}

export interface ArtifactRecord {
  id: string;
  name: string;
  kind: string;
  media_type: string;
  sha256: string;
  size_bytes: number;
  created_at: string;
  content: Buffer;
}

export interface RunEventRecord {
  id: number;
  sequence: number;
  level: string;
  message: string;
  data: Record<string, unknown> | null;
  created_at: string;
}

export interface MigrationRunRecord {
  id: string;
  tenant_id: string;
  project_id: string;
  target_framework: string;
  strategy: string;
  status: RunStatus;
  current_stage: string;
  risk_accepted: boolean;
  requested_by: string;
  assessment: Record<string, unknown> | null;
  plan: Record<string, unknown> | null;
  validation: Record<string, unknown> | null;
  result_summary: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  stages: RunStageRecord[];
  artifacts: ArtifactRecord[];
  events: RunEventRecord[];
}

export interface SqlInspectionRecord {
  id: string;
  tenant_id: string;
  project_id: string;
  server: string;
  database: string;
  connection_env_var: string;
  status: "pending" | "running" | "completed" | "failed";
  read_only: boolean;
  summary: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface AuditEventRecord {
  id: number;
  tenant_id: string;
  actor: string;
  action: string;
  resource_type: string;
  resource_id: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
}
