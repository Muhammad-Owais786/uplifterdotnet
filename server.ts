import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import multer from "multer";
import { TARGET_FRAMEWORKS, getTarget } from "./src/domain/targetPolicy.js";
import type { MigrationRunRecord, ProjectRecord, SqlInspectionRecord } from "./src/domain/types.js";
import {
  type AiProviderMode,
  checkAiProvidersHealth,
  modernizeCodeWithAi,
} from "./src/services/aiMigrator.js";
import { DatasetStore } from "./src/services/datasetStore.js";
import { isTargetSdkInstalled, probeDotnetToolchain } from "./src/services/dotnetValidator.js";
import { MigrationOrchestrator } from "./src/services/orchestrator.js";
import { assessProject } from "./src/services/preflight.js";
import {
  type RagSourceCategory,
  ragStore,
  retrieveMigrationContext,
} from "./src/services/ragKnowledge.js";
import { extractZipToTree, isIgnoredPath, loadDirectoryToTree } from "./src/services/sourceTree.js";
import {
  BASE_MODELS,
  LORA_CONFIG,
  buildTrainingKitZip,
  getTrainingScript,
} from "./src/services/trainingTemplates.js";
import { MemoryStore } from "./src/store/memoryStore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function resolveAssetDir(name: string): string {
  const direct = path.join(__dirname, name);
  if (fs.existsSync(direct)) return direct;
  return path.join(__dirname, "..", name);
}

const PORT = Number(process.env.APP_PORT || process.env.PORT || 3000);
const DEFAULT_TENANT = process.env.DEFAULT_TENANT || "dev";
const EXECUTION_MODE = process.env.EXECUTION_MODE || "development";
const APP_VERSION = "0.1.0";

const examplesDir = resolveAssetDir("examples");
const store = new MemoryStore(examplesDir);
const orchestrator = new MigrationOrchestrator(store);
const datasetStore = new DatasetStore();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25_000_000 },
});

const app = express();
app.use(express.json());
if (process.env.CORS_ORIGINS) {
  app.use(
    cors({
      origin: process.env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
      credentials: true,
    }),
  );
}

function getPrincipal(req: express.Request): { tenant_id: string; actor: string } {
  const actor = String(req.header("X-Actor") || "local-user");
  return { tenant_id: DEFAULT_TENANT, actor };
}

function serializeRun(run: MigrationRunRecord, includeRelations = false): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: run.id,
    tenant_id: run.tenant_id,
    project_id: run.project_id,
    target_framework: run.target_framework,
    strategy: run.strategy,
    status: run.status,
    current_stage: run.current_stage,
    risk_accepted: run.risk_accepted,
    requested_by: run.requested_by,
    assessment: run.assessment,
    plan: run.plan,
    validation: run.validation,
    result_summary: run.result_summary,
    error: run.error,
    created_at: run.created_at,
    started_at: run.started_at,
    finished_at: run.finished_at,
  };
  if (includeRelations) {
    base.stages = run.stages;
    base.artifacts = run.artifacts.map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      media_type: a.media_type,
      sha256: a.sha256,
      size_bytes: a.size_bytes,
      created_at: a.created_at,
    }));
  }
  return base;
}

async function getToolchainStatus() {
  const probe = await probeDotnetToolchain();
  const targets: Record<string, unknown> = {};
  for (const t of TARGET_FRAMEWORKS) {
    targets[t.moniker] = {
      sdk_available: isTargetSdkInstalled(probe.sdks, t.moniker),
      policy_supported: t.supported,
      requires_risk_acceptance: t.requires_risk_acceptance,
    };
  }
  const limitations: string[] = [];
  if (!probe.dotnet_available) {
    limitations.push(
      "The .NET SDK is not installed in this Node.js runtime; migrations package transformed ZIPs and report compiler status honestly as UNVERIFIED until run against a .NET 10 SDK.",
    );
  }
  limitations.push(
    "Local execution is not a container sandbox. Run only authorized projects with restricted credentials and network access.",
  );
  return {
    dotnet_available: probe.dotnet_available,
    dotnet_cli: probe.dotnet_cli,
    sdks: probe.sdks.map((s) => s.version),
    targets,
    limitations,
  };
}

// Health
app.get("/health", (_req, res) => {
  res.json({ status: "ok", version: APP_VERSION });
});

app.get("/ready", (_req, res) => {
  res.json({ status: "ready" });
});

// System & Providers
app.get("/system/status", async (_req, res) => {
  const toolchain = await getToolchainStatus();
  const aiHealth = await checkAiProvidersHealth();
  res.json({
    api: {
      status: "ok",
      version: APP_VERSION,
      execution_mode: EXECUTION_MODE,
    },
    worker: {
      available: true,
      active_workers: 1,
      mode: "in-process",
    },
    toolchain,
    ai_providers: aiHealth,
    limitations: toolchain.limitations,
  });
});

app.get("/providers", async (_req, res) => {
  const [toolchain, aiHealth] = await Promise.all([getToolchainStatus(), checkAiProvidersHealth()]);
  res.json({
    native: [
      {
        id: "deterministic-engine",
        name: "Uplifter deterministic engine",
        status: "available",
        available: true,
        note: "Local scanning, dependency graph, planning, SDK/MVC/WebAPI conversion, diffing, and migrated ZIP packaging.",
        configured: true,
      },
      {
        id: "dotnet-sdk",
        name: ".NET SDK / MSBuild",
        status: toolchain.dotnet_available ? "available" : "unavailable",
        available: toolchain.dotnet_available,
        note: toolchain.dotnet_available
          ? `Installed SDKs: ${toolchain.sdks.join(", ")}`
          : "Not installed in Node.js preview container; validation gates honestly report unverified_no_sdk.",
        configured: toolchain.dotnet_available,
      },
      {
        id: "local-qlora-adapter",
        name: "Own Fine-Tuned QLoRA Adapter (OpenAI-compatible)",
        status: aiHealth.local_adapter.status,
        available: aiHealth.local_adapter.available,
        note: aiHealth.local_adapter.available
          ? `Healthy endpoint at ${aiHealth.local_adapter.base_url} (${aiHealth.local_adapter.model})`
          : "Primary OpenAI-compatible adapter endpoint not running/configured (set LOCAL_LLM_BASE_URL).",
        configured: aiHealth.local_adapter.configured,
      },
    ],
    external: [
      {
        id: "gemini",
        name: "Google Gemini API (Optional Fallback)",
        status: aiHealth.gemini_fallback.available ? "available" : "not_configured",
        available: aiHealth.gemini_fallback.available,
        note: aiHealth.gemini_fallback.note,
        configured: aiHealth.gemini_fallback.configured,
      },
      {
        id: "groq",
        name: "Groq OpenAI-compatible API (Optional Fallback)",
        status: aiHealth.groq_fallback.available ? "available" : "not_configured",
        available: aiHealth.groq_fallback.available,
        note: aiHealth.groq_fallback.note,
        configured: aiHealth.groq_fallback.configured,
      },
      {
        id: "copilot",
        name: "GitHub Copilot modernization",
        status: "external_workflow",
        available: false,
        note: "Microsoft's documented successor to Upgrade Assistant inside an authorized IDE.",
        configured: false,
      },
    ],
    cloud_fallback_enabled: aiHealth.cloud_fallback_enabled,
    consent_required: true,
    source_code_sent: false,
  });
});

app.get("/overview", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const allProjects = Array.from(store.projects.values())
    .filter((p) => p.tenant_id === tenant_id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const allRuns = Array.from(store.runs.values())
    .filter((r) => r.tenant_id === tenant_id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  const projectNames = new Map(allProjects.map((p) => [p.id, p.name]));
  const countStatus = (...statuses: string[]) =>
    allRuns.filter((r) => statuses.includes(r.status)).length;

  const importantBlockers: Array<Record<string, unknown>> = [];
  for (const run of allRuns.filter((r) => r.status === "blocked").slice(0, 10)) {
    const assessment = (run.assessment || {}) as Record<string, any>;
    let findings: Array<Record<string, any>> = Array.isArray(assessment.blockers)
      ? assessment.blockers
      : [];
    if (findings.length === 0 && assessment.automation_level !== "automated") {
      findings = [
        {
          code: "APP001",
          message: assessment.recommended_action || "Specialist review required.",
          path: ".",
        },
      ];
    }
    for (const finding of findings.slice(0, 2)) {
      importantBlockers.push({
        run_id: run.id,
        project_name: projectNames.get(run.project_id) || "Unknown project",
        ...finding,
      });
    }
  }

  res.json({
    health: { api: "ok", database: "ok" },
    worker: { available: true, active_workers: 1, mode: "in-process" },
    counts: {
      projects: allProjects.length,
      runs: allRuns.length,
      approved: countStatus("approved"),
      awaiting_review: countStatus("awaiting_review"),
      failed_or_blocked: countStatus("failed", "blocked"),
      active: countStatus("queued", "running"),
    },
    recent_projects: allProjects.slice(0, 5),
    recent_runs: allRuns.slice(0, 8).map((r) => ({
      id: r.id,
      project_id: r.project_id,
      project_name: projectNames.get(r.project_id) || "Unknown project",
      target_framework: r.target_framework,
      status: r.status,
      current_stage: r.current_stage,
      created_at: r.created_at,
      finished_at: r.finished_at,
    })),
    targets: TARGET_FRAMEWORKS,
    important_blockers: importantBlockers.slice(0, 8),
  });
});

// Targets
app.get("/targets", (_req, res) => {
  res.json({
    as_of: "2026-11-26",
    default: "net10.0",
    targets: TARGET_FRAMEWORKS,
  });
});

app.get("/targets/:moniker", (req, res) => {
  try {
    const t = getTarget(req.params.moniker);
    res.json(t);
  } catch (err) {
    res.status(404).json({ detail: (err as Error).message });
  }
});

// Catalog
app.get("/catalog/packages", (_req, res) => {
  res.json({
    catalog_version: orchestrator.catalog.version,
    packages: orchestrator.catalog.packages,
  });
});

app.get("/catalog/packages/:packageName", (req, res) => {
  const target = String(req.query.target || "net10.0");
  const result = orchestrator.catalog.recommend(req.params.packageName, target);
  if (!result.known) {
    res.status(404).json({ detail: "Package is not in the local catalog" });
    return;
  }
  res.json(result);
});

// Projects
app.get("/projects", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const list = Array.from(store.projects.values())
    .filter((p) => p.tenant_id === tenant_id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  res.json(list);
});

app.post("/projects", (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const { name, source_kind, source_location, source_ref = "", description = "" } = req.body || {};
  if (!name || !source_location) {
    res.status(422).json({ detail: "name and source_location are required" });
    return;
  }
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const tree = source_kind === "local" ? loadDirectoryToTree(source_location) : new Map<string, Buffer>();
  const project: ProjectRecord = {
    id,
    tenant_id,
    name: String(name).slice(0, 200),
    source_kind: source_kind || "local",
    source_location: String(source_location).trim(),
    source_ref: String(source_ref),
    description: String(description),
    created_at: now,
    updated_at: now,
  };
  store.projects.set(id, project);
  store.projectTrees.set(id, tree);
  store.recordAudit(tenant_id, actor, "project.created", "project", id);
  res.status(201).json(project);
});

app.post("/projects/import", upload.single("file"), (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const file = req.file;
  if (!file) {
    res.status(422).json({ detail: "Project source file is required" });
    return;
  }
  const filename = file.originalname || "uploaded-project.zip";
  if (!filename.toLowerCase().endsWith(".zip")) {
    res.status(422).json({ detail: "Project source must be a ZIP archive" });
    return;
  }
  let tree;
  try {
    tree = extractZipToTree(file.buffer);
  } catch (err) {
    res.status(422).json({ detail: (err as Error).message });
    return;
  }

  const rawName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const stem = path.posix.basename(filename, path.posix.extname(filename));
  const projectName = (rawName || stem).slice(0, 200);
  const description =
    typeof req.body?.description === "string" ? req.body.description.slice(0, 4000) : "";

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const project: ProjectRecord = {
    id,
    tenant_id,
    name: projectName,
    source_kind: "upload",
    source_location: `memory://imports/${tenant_id}/${id}/source`,
    source_ref: "",
    description,
    created_at: now,
    updated_at: now,
  };
  store.projects.set(id, project);
  store.projectTrees.set(id, tree);
  store.recordAudit(tenant_id, actor, "project.imported", "project", id, {
    filename,
    source_kind: "upload",
  });
  res.status(201).json(project);
});

app.get("/projects/:projectId", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const project = store.projects.get(req.params.projectId);
  if (!project || project.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Project not found" });
    return;
  }
  res.json(project);
});

app.get("/projects/:projectId/assessment", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const project = store.projects.get(req.params.projectId);
  const tree = store.projectTrees.get(req.params.projectId);
  if (!project || project.tenant_id !== tenant_id || !tree) {
    res.status(404).json({ detail: "Project not found" });
    return;
  }

  const targetFramework = String(req.query.target_framework || "net10.0");
  const strategy = String(req.query.strategy || "preserve");
  const riskAccepted = String(req.query.risk_accepted || "false") === "true";

  let target;
  try {
    target = getTarget(targetFramework);
  } catch (err) {
    res.status(422).json({ detail: (err as Error).message });
    return;
  }
  if (!["preserve", "side_by_side", "bottom_up", "top_down"].includes(strategy)) {
    res.status(422).json({ detail: "Unsupported migration strategy" });
    return;
  }

  try {
    const result = assessProject(
      project,
      tree,
      orchestrator.catalog,
      target,
      strategy,
      riskAccepted,
    );
    res.json(result);
  } catch (err) {
    res.status(422).json({ detail: (err as Error).message });
  }
});

app.delete("/projects/:projectId", (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const project = store.projects.get(req.params.projectId);
  if (!project || project.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Project not found" });
    return;
  }
  const hasActive = Array.from(store.runs.values()).some(
    (r) => r.project_id === project.id && (r.status === "queued" || r.status === "running"),
  );
  if (hasActive) {
    res.status(409).json({ detail: "Project has active migration runs" });
    return;
  }
  store.projects.delete(project.id);
  store.projectTrees.delete(project.id);
  for (const [runId, run] of store.runs.entries()) {
    if (run.project_id === project.id) store.runs.delete(runId);
  }
  for (const [inspId, insp] of store.inspections.entries()) {
    if (insp.project_id === project.id) store.inspections.delete(inspId);
  }
  store.recordAudit(tenant_id, actor, "project.deleted", "project", project.id);
  res.status(204).end();
});

// Runs
app.post("/projects/:projectId/runs", (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const project = store.projects.get(req.params.projectId);
  if (!project || project.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Project not found" });
    return;
  }

  const targetFramework = String(req.body?.target_framework || "net10.0");
  const strategy = String(req.body?.strategy || "preserve");
  const riskAccepted = Boolean(req.body?.risk_accepted);

  try {
    getTarget(targetFramework);
  } catch (err) {
    res.status(422).json({ detail: (err as Error).message });
    return;
  }
  if (!["preserve", "side_by_side", "bottom_up", "top_down"].includes(strategy)) {
    res.status(422).json({ detail: "Unsupported migration strategy" });
    return;
  }

  const run: MigrationRunRecord = {
    id: crypto.randomUUID(),
    tenant_id,
    project_id: project.id,
    target_framework: targetFramework,
    strategy,
    status: "queued",
    current_stage: "queued",
    risk_accepted: riskAccepted,
    requested_by: actor,
    assessment: null,
    plan: null,
    validation: null,
    result_summary: null,
    error: null,
    created_at: new Date().toISOString(),
    started_at: null,
    finished_at: null,
    stages: store.createInitialStages(),
    artifacts: [],
    events: [],
  };
  store.runs.set(run.id, run);
  store.recordAudit(tenant_id, actor, "run.created", "migration_run", run.id, {
    target_framework: run.target_framework,
    strategy: run.strategy,
  });

  orchestrator.executeRunAsync(run.id);
  res.status(202).json(serializeRun(run));
});

app.get("/runs", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const projectId = req.query.project_id ? String(req.query.project_id) : null;
  if (projectId) {
    const project = store.projects.get(projectId);
    if (!project || project.tenant_id !== tenant_id) {
      res.status(404).json({ detail: "Project not found" });
      return;
    }
  }
  const list = Array.from(store.runs.values())
    .filter((r) => r.tenant_id === tenant_id && (!projectId || r.project_id === projectId))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((r) => serializeRun(r));
  res.json(list);
});

app.get("/runs/:runId", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const run = store.runs.get(req.params.runId);
  if (!run || run.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Migration run not found" });
    return;
  }
  res.json(serializeRun(run, true));
});

app.get("/runs/:runId/events", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const run = store.runs.get(req.params.runId);
  if (!run || run.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Migration run not found" });
    return;
  }
  res.json(run.events);
});

app.get("/runs/:runId/artifacts", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const run = store.runs.get(req.params.runId);
  if (!run || run.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Migration run not found" });
    return;
  }
  res.json(
    run.artifacts.map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      media_type: a.media_type,
      sha256: a.sha256,
      size_bytes: a.size_bytes,
      created_at: a.created_at,
    })),
  );
});

app.get("/runs/:runId/artifacts/:artifactId/content", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const run = store.runs.get(req.params.runId);
  if (!run || run.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Migration run not found" });
    return;
  }
  const artifact = run.artifacts.find((a) => a.id === req.params.artifactId);
  if (!artifact) {
    res.status(404).json({ detail: "Artifact not found" });
    return;
  }
  const filename = artifact.name.split("/").pop() || "artifact";
  res.setHeader("Content-Type", artifact.media_type);
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(artifact.content);
});

app.post("/runs/:runId/cancel", (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const run = store.runs.get(req.params.runId);
  if (!run || run.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Migration run not found" });
    return;
  }
  if (run.status !== "queued") {
    res.status(409).json({ detail: "Only queued runs can be cancelled" });
    return;
  }
  run.status = "cancelled";
  run.finished_at = new Date().toISOString();
  store.recordAudit(tenant_id, actor, "run.cancelled", "migration_run", run.id);
  res.json(serializeRun(run));
});

app.post("/runs/:runId/approve", (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const run = store.runs.get(req.params.runId);
  if (!run || run.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Migration run not found" });
    return;
  }
  if (run.status !== "awaiting_review") {
    res.status(409).json({ detail: "Run is not awaiting human review" });
    return;
  }
  if (!run.validation || !run.validation.compiler_gates_passed) {
    res.status(409).json({ detail: "Compiler/test gates have not passed" });
    return;
  }
  run.status = "approved";
  store.recordAudit(tenant_id, actor, "run.approved", "migration_run", run.id, {
    approval_scope: "runtime_database_deployment_review",
  });
  store.addRunEvent(run, "info", `Migration approved by ${actor}.`);
  res.json(serializeRun(run));
});

app.post("/runs/:runId/reject", (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const run = store.runs.get(req.params.runId);
  if (!run || run.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Migration run not found" });
    return;
  }
  if (run.status !== "awaiting_review") {
    res.status(409).json({ detail: "Run is not awaiting human review" });
    return;
  }
  const reason = String(req.body?.reason || "").trim();
  if (!reason) {
    res.status(422).json({ detail: "Rejection reason cannot be empty" });
    return;
  }
  run.status = "rejected";
  run.current_stage = "human_review";
  run.finished_at = new Date().toISOString();
  run.result_summary = {
    ...(run.result_summary || {}),
    human_approval_required: true,
    review_status: "rejected",
    rejection_reason: reason,
  };
  store.recordAudit(tenant_id, actor, "run.rejected", "migration_run", run.id, { reason });
  store.addRunEvent(run, "warning", `Migration rejected during human review: ${reason}`);
  res.json(serializeRun(run));
});

app.post("/runs/:runId/rollback", (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const run = store.runs.get(req.params.runId);
  if (!run || run.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Migration run not found" });
    return;
  }
  run.status = "cancelled";
  run.result_summary = {
    ...(run.result_summary || {}),
    rolled_back: true,
    rolled_back_at: new Date().toISOString(),
  };
  store.recordAudit(tenant_id, actor, "run.rolled_back", "migration_run", run.id);
  store.addRunEvent(run, "warning", `Run rolled back by ${actor}; original project source remains untouched.`);
  res.json(serializeRun(run, true));
});

// SQL Inspections
app.post("/projects/:projectId/sql-inspections", (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const project = store.projects.get(req.params.projectId);
  if (!project || project.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Project not found" });
    return;
  }
  const server = String(req.body?.server || "").trim();
  const database = String(req.body?.database || "").trim();
  const connectionEnvVar = String(req.body?.connection_env_var || "").trim();
  if (!server || !database || !/^[A-Z_][A-Z0-9_]*$/.test(connectionEnvVar)) {
    res.status(422).json({
      detail: "server, database, and valid UPPER_SNAKE_CASE connection_env_var are required",
    });
    return;
  }
  const inspection: SqlInspectionRecord = {
    id: crypto.randomUUID(),
    tenant_id,
    project_id: project.id,
    server,
    database,
    connection_env_var: connectionEnvVar,
    status: "pending",
    read_only: true,
    summary: null,
    error: null,
    created_at: new Date().toISOString(),
    completed_at: null,
  };
  store.inspections.set(inspection.id, inspection);
  store.recordAudit(tenant_id, actor, "sql_inspection.created", "sql_inspection", inspection.id, {
    server,
    database,
  });

  setImmediate(() => {
    const conn = process.env[inspection.connection_env_var];
    inspection.status = "failed";
    inspection.completed_at = new Date().toISOString();
    inspection.error = conn
      ? "Direct ODBC/TCP SQL Server connections are unavailable in the Node.js preview runtime."
      : `Environment variable ${inspection.connection_env_var} is not configured.`;
  });

  res.status(202).json(inspection);
});

app.get("/projects/:projectId/sql-inspections", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const project = store.projects.get(req.params.projectId);
  if (!project || project.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "Project not found" });
    return;
  }
  const list = Array.from(store.inspections.values())
    .filter((i) => i.project_id === project.id && i.tenant_id === tenant_id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  res.json(list);
});

app.get("/sql-inspections/:inspectionId", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const inspection = store.inspections.get(req.params.inspectionId);
  if (!inspection || inspection.tenant_id !== tenant_id) {
    res.status(404).json({ detail: "SQL inspection not found" });
    return;
  }
  res.json(inspection);
});

// Audit
app.get("/audit", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const limit = Math.max(1, Math.min(Number(req.query.limit || 100), 500));
  const events = store.auditEvents.filter((e) => e.tenant_id === tenant_id).slice(0, limit);
  res.json(events);
});

// Project source files listing (for AI Studio inspector)
app.get("/projects/:projectId/files", (req, res) => {
  const { tenant_id } = getPrincipal(req);
  const project = store.projects.get(req.params.projectId);
  const tree = store.projectTrees.get(req.params.projectId);
  if (!project || project.tenant_id !== tenant_id || !tree) {
    res.status(404).json({ detail: "Project not found" });
    return;
  }
  const exts = new Set([".cs", ".csproj", ".vb", ".config", ".sln", ".cshtml", ".razor"]);
  const files = Array.from(tree.entries())
    .filter(([p]) => {
      if (isIgnoredPath(p)) return false;
      const ext = path.posix.extname(p).toLowerCase();
      return exts.has(ext) || path.posix.basename(p).toLowerCase() === "packages.config";
    })
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([filePath, buf]) => ({
      path: filePath,
      size_bytes: buf.length,
      content: buf.toString("utf-8"),
    }));
  res.json({ project_id: project.id, files });
});

// RAG Knowledge Base (Multi-source ingestion, hybrid search & evaluation)
app.get("/rag/documents", (_req, res) => {
  const docs = ragStore.list();
  res.json({
    count: docs.length,
    documents: docs,
    last_ingest_report: ragStore.lastIngestReport,
  });
});

app.post("/rag/search", (req, res) => {
  const query = String(req.body?.query || "");
  const sourceVersion = String(req.body?.source_version || "");
  const targetVersion = String(req.body?.target_version || "net10.0");
  const topK = Math.max(1, Math.min(Number(req.body?.top_k || 4), 10));
  const matches = retrieveMigrationContext(query, sourceVersion, targetVersion, topK);
  res.json({ query, source_version: sourceVersion, target_version: targetVersion, matches });
});

app.post("/rag/ingest", async (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const sources = Array.isArray(req.body?.sources)
    ? (req.body.sources as RagSourceCategory[])
    : undefined;
  try {
    const report = await ragStore.ingestFromSources(sources);
    store.recordAudit(tenant_id, actor, "rag.ingested", "rag_index", "default", {
      added: report.added,
      updated: report.updated,
      skipped_duplicates: report.skipped_duplicates,
      stripped_injection_lines: report.stripped_injection_lines,
    });
    res.json({ total_documents: ragStore.list().length, report });
  } catch (err) {
    res.status(500).json({ detail: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/rag/evaluate", (req, res) => {
  const k = Math.max(1, Math.min(Number(req.query.k || 3), 10));
  res.json(ragStore.evaluate(k));
});

// Server-side AI Code Modernization (Primary Local QLoRA Adapter + Explicit Optional Gemini Fallback)
app.post("/ai/modernize", async (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const sourceCode = String(req.body?.source_code || "");
  const sourceVersion = String(req.body?.source_version || "net48");
  const targetVersion = String(req.body?.target_version || "net10.0");
  const task = req.body?.task ? String(req.body.task) : undefined;
  const filePath = req.body?.file_path ? String(req.body.file_path) : undefined;
  const provider = (["auto", "local", "gemini", "groq"].includes(String(req.body?.provider))
    ? String(req.body.provider)
    : "local") as AiProviderMode;
  const allowGeminiFallback =
    typeof req.body?.allow_gemini_fallback === "boolean"
      ? req.body.allow_gemini_fallback
      : undefined;
  const allowCloudFallback =
    typeof req.body?.allow_cloud_fallback === "boolean"
      ? req.body.allow_cloud_fallback
      : allowGeminiFallback;

  if (!sourceCode.trim()) {
    res.status(422).json({ detail: "source_code is required" });
    return;
  }

  try {
    const result = await modernizeCodeWithAi({
      source_code: sourceCode,
      source_version: sourceVersion,
      target_version: targetVersion,
      task,
      file_path: filePath,
      provider,
      allow_gemini_fallback: allowGeminiFallback,
      allow_cloud_fallback: allowCloudFallback,
    });
    store.recordAudit(tenant_id, actor, "ai.modernized", "code_snippet", filePath || "snippet", {
      source_version: sourceVersion,
      target_version: targetVersion,
      provider_used: result.provider_used,
      fallback_used: result.fallback_used,
      model: result.model,
      rag_docs: result.rag_context.map((d) => d.id),
    });
    res.json(result);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 500;
    const message = err instanceof Error ? err.message : "AI modernization failed";
    res.status(statusCode).json({ detail: message });
  }
});

// Fine-Tuning Dataset Manager & JSONL Export
app.get("/dataset/examples", (req, res) => {
  const split = req.query.split ? String(req.query.split) : "all";
  res.json({
    stats: datasetStore.stats(),
    validation: datasetStore.validateSplits(),
    examples: datasetStore.list(split),
  });
});

app.get("/dataset/validate", (_req, res) => {
  res.json(datasetStore.validateSplits());
});

app.post("/dataset/examples", (req, res) => {
  const { tenant_id, actor } = getPrincipal(req);
  const {
    split = "train",
    project_group = "custom-project",
    source_repo = "custom",
    license = "Apache-2.0 / Custom",
    category = "migration_pair",
    source_version = "net48",
    target_version = "net10.0",
    task,
    dependencies = [],
    old_code,
    new_code,
    explanation,
    verified = false,
  } = req.body || {};

  if (!task || !old_code || !new_code || !explanation) {
    res.status(422).json({ detail: "task, old_code, new_code, and explanation are required" });
    return;
  }
  if (!["train", "val", "test"].includes(split)) {
    res.status(422).json({ detail: "split must be train, val, or test" });
    return;
  }

  try {
    const created = datasetStore.add({
      split,
      project_group: String(project_group),
      source_repo: String(source_repo),
      license: String(license),
      category: category === "compiler_error_fix" ? "compiler_error_fix" : "migration_pair",
      source_version: String(source_version),
      target_version: String(target_version),
      task: String(task),
      dependencies: Array.isArray(dependencies) ? dependencies.map(String) : [],
      old_code: String(old_code),
      new_code: String(new_code),
      explanation: String(explanation),
      verified: Boolean(verified),
    });
    store.recordAudit(tenant_id, actor, "dataset.example_added", "dataset_example", created.id, {
      split,
      source_version,
      target_version,
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(422).json({ detail: (err as Error).message });
  }
});

app.delete("/dataset/examples/:id", (req, res) => {
  const ok = datasetStore.remove(req.params.id);
  if (!ok) {
    res.status(404).json({ detail: "Dataset example not found" });
    return;
  }
  res.status(204).end();
});

app.get("/dataset/export", (req, res) => {
  const split = String(req.query.split || "all");
  const format = String(req.query.format || "jsonl") === "chatml" ? "chatml" : "jsonl";
  const content = datasetStore.exportJsonl(split, format);
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="dotnet-lift-${split}-${format}.jsonl"`,
  );
  res.send(content + (content ? "\n" : ""));
});

// LoRA Fine-Tuning & Evaluation Toolkit
app.get("/training/config", async (_req, res) => {
  const aiHealth = await checkAiProvidersHealth();
  res.json({
    base_models: BASE_MODELS,
    lora: LORA_CONFIG,
    dataset_stats: datasetStore.stats(),
    dataset_validation: datasetStore.validateSplits(),
    rag_chunks: ragStore.list().length,
    kaggle_training_status: "ready_not_executed_no_gpu",
    ai_providers: aiHealth,
    evaluation_metrics: [
      { name: "Build Success Rate", purpose: "Percentage of modernized projects passing dotnet build" },
      { name: "Test Pass Rate", purpose: "Percentage of tests passing without regressions" },
      { name: "Code Accuracy", purpose: "Correctness of API and pattern modernization" },
      { name: "API Compatibility", purpose: "Absence of removed/obsolete BCL or NuGet APIs" },
      { name: "Migration Success Rate", purpose: "End-to-end automated migrations approved" },
      { name: "Execution Time", purpose: "Latency per project/file modernization" },
    ],
    scripts: [
      "requirements.txt",
      "prepare_dataset.py",
      "validate_dataset.py",
      "train_qlora.py",
      "evaluate_model.py",
      "export_model.py",
      "inference_server.py",
    ],
  });
});

app.get("/training/script/:name", (req, res) => {
  const modelRepo = String(req.query.model || "Qwen/Qwen2.5-Coder-7B-Instruct");
  const content = getTrainingScript(req.params.name, modelRepo);
  if (!content) {
    res.status(404).json({ detail: "Training script not found" });
    return;
  }
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${req.params.name}"`);
  res.send(content);
});

app.get("/training/kit.zip", (req, res) => {
  const modelRepo = String(req.query.model || "Qwen/Qwen2.5-Coder-7B-Instruct");
  const jsonl = datasetStore.exportJsonl("all", "jsonl");
  const zipBuf = buildTrainingKitZip(jsonl, modelRepo);
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", 'attachment; filename="dotnet-lift-training-kit.zip"');
  res.send(zipBuf);
});

// Static UI
const publicDir = resolveAssetDir("public");
app.use(express.static(publicDir));
app.get("/", (_req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`.NET UPLIFTER listening on http://0.0.0.0:${PORT}`);
});
