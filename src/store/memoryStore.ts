import crypto from "node:crypto";
import path from "node:path";
import type {
  ArtifactRecord,
  AuditEventRecord,
  MigrationRunRecord,
  ProjectRecord,
  RunStageRecord,
  SqlInspectionRecord,
} from "../domain/types.js";
import { type FileTree, loadDirectoryToTree } from "../services/sourceTree.js";

const STAGES = [
  "source",
  "assessment",
  "planning",
  "transformation",
  "validation",
  "reporting",
];

export class MemoryStore {
  readonly projects = new Map<string, ProjectRecord>();
  readonly projectTrees = new Map<string, FileTree>();
  readonly runs = new Map<string, MigrationRunRecord>();
  readonly inspections = new Map<string, SqlInspectionRecord>();
  readonly auditEvents: AuditEventRecord[] = [];
  private nextAuditId = 1;
  private nextStageId = 1;

  constructor(examplesDir?: string) {
    if (examplesDir) {
      this.seedExamples(examplesDir);
    }
  }

  private seedExamples(examplesDir: string): void {
    const seeds: Array<{ name: string; relPath: string; description: string }> = [
      {
        name: "Net8ClassLibrary",
        relPath: "Net8ClassLibrary",
        description: "Sample modern .NET 8 class library ready for automated target upgrade.",
      },
      {
        name: "LegacyClassLibrary",
        relPath: "LegacyClassLibrary",
        description: "Sample .NET Framework 4.8 class library using packages.config.",
      },
      {
        name: "LegacyAspNetMvc",
        relPath: "LegacyAspNetMvc",
        description: "Sample ASP.NET MVC 5 app demonstrating the specialist assessment boundary.",
      },
    ];

    for (const seed of seeds) {
      const fullPath = path.join(examplesDir, seed.relPath);
      const tree = loadDirectoryToTree(fullPath);
      if (tree.size === 0) continue;
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      const project: ProjectRecord = {
        id,
        tenant_id: "dev",
        name: seed.name,
        source_kind: "local",
        source_location: `examples/${seed.relPath}`,
        source_ref: "",
        description: seed.description,
        created_at: now,
        updated_at: now,
      };
      this.projects.set(id, project);
      this.projectTrees.set(id, tree);
      this.recordAudit("dev", "system", "project.seeded", "project", id, {
        name: seed.name,
      });
    }
  }

  createInitialStages(): RunStageRecord[] {
    return STAGES.map((name, idx) => ({
      id: this.nextStageId++,
      sequence: idx + 1,
      name,
      status: "pending",
      started_at: null,
      finished_at: null,
      detail: null,
    }));
  }

  addRunEvent(
    run: MigrationRunRecord,
    level: string,
    message: string,
    data: Record<string, unknown> | null = null,
  ): void {
    const seq = (run.events[run.events.length - 1]?.sequence ?? 0) + 1;
    run.events.push({
      id: seq,
      sequence: seq,
      level,
      message,
      data,
      created_at: new Date().toISOString(),
    });
  }

  writeArtifact(
    run: MigrationRunRecord,
    name: string,
    kind: string,
    mediaType: string,
    content: Buffer,
  ): ArtifactRecord {
    const sha256 = crypto.createHash("sha256").update(content).digest("hex");
    const artifact: ArtifactRecord = {
      id: crypto.randomUUID(),
      name,
      kind,
      media_type: mediaType,
      sha256,
      size_bytes: content.length,
      created_at: new Date().toISOString(),
      content,
    };
    run.artifacts.push(artifact);
    return artifact;
  }

  writeJsonArtifact(
    run: MigrationRunRecord,
    name: string,
    kind: string,
    value: unknown,
  ): ArtifactRecord {
    const text = JSON.stringify(value, null, 2);
    return this.writeArtifact(run, name, kind, "application/json", Buffer.from(text, "utf-8"));
  }

  recordAudit(
    tenantId: string,
    actor: string,
    action: string,
    resourceType: string,
    resourceId: string,
    metadata: Record<string, unknown> | null = null,
  ): void {
    this.auditEvents.unshift({
      id: this.nextAuditId++,
      tenant_id: tenantId,
      actor,
      action,
      resource_type: resourceType,
      resource_id: resourceId,
      metadata,
      created_at: new Date().toISOString(),
    });
    if (this.auditEvents.length > 1000) {
      this.auditEvents.length = 1000;
    }
  }
}
