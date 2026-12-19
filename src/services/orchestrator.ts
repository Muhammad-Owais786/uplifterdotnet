import { getTarget } from "../domain/targetPolicy.js";
import type {
  ChangeManifestEntry,
  DependencyReportEntry,
  MigrationRunRecord,
  SourceAssessment,
} from "../domain/types.js";
import type { MemoryStore } from "../store/memoryStore.js";
import { CompatibilityCatalog } from "./compatibility.js";
import { type BoundedRepairResult, runBoundedCompilerRepair } from "./compilerRepair.js";
import { ProjectConverter } from "./converter.js";
import { createDiff } from "./diffing.js";
import {
  type DotnetValidationRunResult,
  buildWindowsValidationScripts,
  runIsolatedDotnetValidation,
} from "./dotnetValidator.js";
import { createMigrationPlan } from "./planner.js";
import { retrieveMigrationContext } from "./ragKnowledge.js";
import { RuleEngine } from "./rules.js";
import { assessSourceTree } from "./scanner.js";
import { redactText } from "./security.js";
import { cloneTree, packTreeToZip } from "./sourceTree.js";

export class MigrationOrchestrator {
  readonly catalog = new CompatibilityCatalog();
  readonly ruleEngine = new RuleEngine();
  readonly converter = new ProjectConverter(this.catalog);

  constructor(private readonly store: MemoryStore) {}

  executeRunAsync(runId: string): void {
    setImmediate(() => {
      this.executeRun(runId).catch((err) => {
        const run = this.store.runs.get(runId);
        if (run) {
          this.fail(run, err instanceof Error ? err.message : String(err));
        }
      });
    });
  }

  async executeRun(runId: string): Promise<void> {
    const run = this.store.runs.get(runId);
    if (!run || run.status !== "queued") return;

    const project = this.store.projects.get(run.project_id);
    const sourceTree = this.store.projectTrees.get(run.project_id);
    if (!project || !sourceTree) {
      this.fail(run, "Project source is no longer available.");
      return;
    }

    run.status = "running";
    run.started_at = new Date().toISOString();
    run.current_stage = "source";

    // Stage 1: source snapshot (preserves original tree untouched for rollback)
    this.startStage(run, "source");
    const original = cloneTree(sourceTree);
    const working = cloneTree(sourceTree);
    this.store.addRunEvent(run, "info", "Isolated source snapshot prepared (original files unmodified).", {
      files: original.size,
    });
    this.finishStage(run, "source", "passed");

    // Stage 2: assessment & architecture analysis
    this.startStage(run, "assessment");
    const assessment = assessSourceTree(original);
    const latestInspection = Array.from(this.store.inspections.values())
      .filter((i) => i.project_id === project.id && i.status === "completed")
      .sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""))[0];

    const assessmentDict: Record<string, unknown> = { ...assessment };
    if (latestInspection?.summary) {
      assessmentDict.sql_inspection = latestInspection.summary;
    }
    run.assessment = assessmentDict;
    this.store.writeJsonArtifact(run, "assessment.json", "assessment", assessmentDict);
    this.store.writeJsonArtifact(run, "architecture-report.json", "assessment", assessment.architecture);
    this.store.addRunEvent(run, "info", "Source assessment, architecture & dependency graph completed.", {
      automation_level: assessment.automation_level,
      projects: assessment.projects.length,
      source_frameworks: assessment.source_frameworks,
      architecture: assessment.architecture.primary_style,
    });
    this.finishStage(run, "assessment", "passed");

    // Stage 3: planning
    this.startStage(run, "planning");
    const target = getTarget(run.target_framework);
    const plan = createMigrationPlan(assessment, target, run.strategy, run.risk_accepted);
    run.plan = plan;
    this.store.writeJsonArtifact(run, "plan.json", "plan", plan);

    if (target.requires_risk_acceptance && !run.risk_accepted) {
      this.block(
        run,
        "planning",
        `Target ${target.moniker} requires explicit lifecycle risk acceptance.`,
      );
      return;
    }
    this.finishStage(run, "planning", "passed");

    if (assessment.automation_level !== "automated" || assessment.blockers.length > 0) {
      const reason =
        assessment.automation_level !== "automated"
          ? `Source includes unsupported/specialist project model (${assessment.detected_app_models.join(", ")}). Manual migration plan generated.`
          : "Source contains blockers that prevent safe automated conversion. Manual migration plan generated.";
      this.store.writeJsonArtifact(run, "blockers.json", "assessment", assessment.blockers);
      this.block(run, "planning", reason);
      return;
    }

    const entryProject = assessment.solution_files[0] ?? assessment.projects[0]?.path ?? ".";
    const webProjectPath = assessment.projects.find((p) =>
      ["aspnet_mvc", "aspnet_web_api", "aspnet_core", "razor_pages"].includes(p.app_model),
    )?.path;
    const hasTests = assessment.projects.some((p) =>
      p.packages.some((pkg) =>
        /^(xunit|nunit|mstest\.testframework|microsoft\.net\.test\.sdk)$/i.test(pkg.name),
      ),
    );

    const baselineValidation = await runIsolatedDotnetValidation(
      original,
      entryProject,
      "baseline",
      assessment.source_frameworks[0] || "net48",
      hasTests,
    );
    this.store.writeJsonArtifact(run, "baseline-validation.json", "validation", baselineValidation);

    // Stage 4: transformation (bottom-up topological dependency order)
    this.startStage(run, "transformation");
    const ruleResult = this.ruleEngine.apply(working, assessment.detected_app_models);
    if (ruleResult.blockers.length > 0) {
      this.store.writeJsonArtifact(run, "rule-blockers.json", "assessment", ruleResult.blockers);
      this.block(run, "transformation", "Deterministic rules found unsupported/blocking APIs.");
      return;
    }

    const conversionWarnings: Array<{ path: string; message: string }> = [];
    const changeManifest: ChangeManifestEntry[] = [];
    for (const changedFile of ruleResult.changed_files) {
      changeManifest.push({
        path: changedFile,
        change_type: "modified",
        category: "rule_engine",
        summary: "Applied deterministic compatibility rule transform",
        applied_transforms: ruleResult.applied_rules,
      });
    }

    const byPath = new Map(assessment.projects.map((p) => [p.path, p]));
    const order = assessment.dependency_graph.topological_order.length
      ? assessment.dependency_graph.topological_order
      : assessment.projects.map((p) => p.path);

    for (const projPath of order) {
      const inventory = byPath.get(projPath);
      if (!inventory) continue;
      const convRes = this.converter.convertProjectWithManifest(
        working,
        inventory,
        run.target_framework,
        ruleResult.required_packages,
      );
      for (const message of convRes.warnings) {
        conversionWarnings.push({ path: inventory.path, message });
      }
      changeManifest.push(...convRes.changes);
    }

    const dependencyReport = buildDependencyReport(assessment, this.catalog, run.target_framework);
    this.store.writeJsonArtifact(run, "dependency-report.json", "assessment", dependencyReport);

    const ragCitations = retrieveMigrationContext(
      `${assessment.detected_app_models.join(" ")} ${assessment.source_frameworks.join(" ")} ${assessment.architecture.primary_style}`,
      assessment.source_frameworks[0] || "",
      run.target_framework,
      5,
    ).map((c) => ({
      id: c.id,
      title: c.title,
      source_category: c.source_category,
      source_url: c.source_url,
      license: c.license,
      attribution: c.attribution,
    }));

    this.store.writeJsonArtifact(run, "change-manifest.json", "transformation", {
      total_changes: changeManifest.length,
      files_modified: new Set(changeManifest.map((c) => c.path)).size,
      entries: changeManifest,
    });
    this.store.writeJsonArtifact(run, "transformation.json", "transformation", {
      migration_order: order,
      changed_files: Array.from(new Set(changeManifest.map((c) => c.path))),
      applied_rules: ruleResult.applied_rules,
      required_packages: ruleResult.required_packages,
      warnings: conversionWarnings,
      rag_citations: ragCitations,
    });
    this.store.addRunEvent(run, "info", "Deterministic & syntax-aware transformation completed in dependency order.", {
      order,
      changes: changeManifest.length,
      warnings: conversionWarnings.length,
    });
    this.finishStage(run, "transformation", "passed");

    // Stage 5: validation & bounded compiler repair
    this.startStage(run, "validation");
    const initialTargetVal = await runIsolatedDotnetValidation(
      working,
      entryProject,
      "target",
      run.target_framework,
      hasTests,
    );

    let repairResult: BoundedRepairResult = {
      validation: initialTargetVal,
      iterations: [],
      repaired: initialTargetVal.compiler_gates_passed,
    };

    if (initialTargetVal.compiler_available && !initialTargetVal.compiler_gates_passed) {
      this.store.addRunEvent(run, "warning", "Target build reported compiler errors; running bounded repair loop.");
      repairResult = await runBoundedCompilerRepair(
        working,
        entryProject,
        run.target_framework,
        hasTests,
        initialTargetVal,
      );
    }

    const targetVal = repairResult.validation;
    const validationReport = this.buildCombinedValidationReport(
      assessment,
      run.target_framework,
      baselineValidation,
      targetVal,
      repairResult,
    );

    const rawDiff = createDiff(original, working);
    const safeDiff = redactText(rawDiff);
    this.store.writeArtifact(
      run,
      "migration.diff",
      "diff",
      "text/x-diff",
      Buffer.from(safeDiff, "utf-8"),
    );

    const buildLogText = redactText(targetVal.build_log || targetVal.logs.join("\n"));
    const testLogText = redactText(targetVal.test_log || "No test execution output captured.");
    this.store.writeArtifact(run, "build.log", "validation", "text/plain", Buffer.from(buildLogText + "\n", "utf-8"));
    this.store.writeArtifact(run, "test.log", "validation", "text/plain", Buffer.from(testLogText + "\n", "utf-8"));

    run.validation = validationReport;
    const compilerGatesPassed = Boolean(targetVal.compiler_gates_passed);
    const unverifiedNoSdk = targetVal.validation_status === "unverified_no_sdk";
    const filesModifiedCount = new Set(changeManifest.map((c) => c.path)).size;
    const errorCount = targetVal.diagnostics.filter((d) => d.severity === "error").length;

    run.result_summary = {
      files_analyzed: original.size,
      files_modified: filesModifiedCount,
      dependencies_migrated: dependencyReport.migrated_count,
      dependency_vulnerabilities: dependencyReport.vulnerabilities_flagged,
      source_frameworks: assessment.source_frameworks,
      primary_architecture: assessment.architecture.primary_style,
      architecture_patterns: assessment.architecture.detected_patterns.map((p) => p.pattern),
      compiler_available: targetVal.compiler_available,
      compiler_gates_passed: compilerGatesPassed,
      validation_status: targetVal.validation_status,
      unverified: unverifiedNoSdk || !compilerGatesPassed,
      repair_iterations: repairResult.iterations.length,
      compiler_error_count: errorCount,
      required_failures: validationReport.required_failures,
      human_approval_required: true,
      production_database_writes: false,
      architecture_preserved: run.strategy === "preserve",
      business_logic_review_required: assessment.business_logic_findings.length > 0,
      business_logic_equivalence_claimed: false,
    };

    this.store.writeJsonArtifact(run, "validation.json", "validation", validationReport);
    this.store.writeJsonArtifact(run, "validation-report.json", "validation", validationReport);
    this.finishStage(
      run,
      "validation",
      targetVal.validation_status === "failed" ? "failed" : "passed",
    );

    // Stage 6: reporting & complete migrated ZIP packaging
    this.startStage(run, "reporting");
    const statusLabel = compilerGatesPassed
      ? "awaiting_review"
      : unverifiedNoSdk
        ? "awaiting_review"
        : "failed";

    const summary = {
      run_id: run.id,
      project: project.name,
      target_framework: run.target_framework,
      status: statusLabel,
      validation_status: targetVal.validation_status,
      compiler_available: targetVal.compiler_available,
      compiler_gates_passed: compilerGatesPassed,
      assessment: {
        automation_level: assessment.automation_level,
        source_frameworks: assessment.source_frameworks,
        architecture: assessment.architecture,
        dependency_order: order,
        blockers: assessment.blockers,
        warnings: assessment.warnings,
        conversion_warnings: conversionWarnings,
        business_logic_findings: assessment.business_logic_findings,
        architecture_preserved: run.strategy === "preserve",
      },
      dependencies: dependencyReport,
      changes_summary: {
        total_changes: changeManifest.length,
        files_modified: filesModifiedCount,
      },
      validation: run.result_summary,
      rag_citations: ragCitations,
      repair_iterations: repairResult.iterations,
      completion_claim: validationReport.completion_claim,
      next_action: compilerGatesPassed
        ? "Human review of runtime behavior, database integration, deployment, and rollback."
        : unverifiedNoSdk
          ? "UNVERIFIED: Download migrated-solution.zip and run scripts/validate-dotnet.ps1 on Windows/Linux with .NET 10 SDK installed before deployment."
          : "Compiler verification failed; inspect build.log and validation-report.json diagnostics before deploying.",
    };
    this.store.writeJsonArtifact(run, "migration-report.json", "report", summary);

    const markdownReport = redactText(buildMarkdownReport(project.name, run.target_framework, summary));
    const runInstructions = buildRunInstructions(entryProject, run.target_framework, unverifiedNoSdk);
    this.store.writeArtifact(run, "MIGRATION_REPORT.md", "report", "text/markdown", Buffer.from(markdownReport, "utf-8"));
    this.store.writeArtifact(run, "RUN_INSTRUCTIONS.md", "report", "text/markdown", Buffer.from(runInstructions, "utf-8"));

    // Package complete migrated ZIP with all reports, logs, manifests, and verification scripts
    const zipTree = cloneTree(working);
    const scripts = buildWindowsValidationScripts(entryProject, run.target_framework, webProjectPath);
    zipTree.set("MIGRATION_REPORT.md", Buffer.from(markdownReport, "utf-8"));
    zipTree.set("RUN_INSTRUCTIONS.md", Buffer.from(runInstructions, "utf-8"));
    zipTree.set(
      "validation-report.json",
      Buffer.from(redactText(JSON.stringify(validationReport, null, 2)), "utf-8"),
    );
    zipTree.set(
      "dependency-report.json",
      Buffer.from(redactText(JSON.stringify(dependencyReport, null, 2)), "utf-8"),
    );
    zipTree.set(
      "architecture-report.json",
      Buffer.from(redactText(JSON.stringify(assessment.architecture, null, 2)), "utf-8"),
    );
    zipTree.set(
      "change-manifest.json",
      Buffer.from(
        redactText(
          JSON.stringify(
            {
              total_changes: changeManifest.length,
              files_modified: filesModifiedCount,
              entries: changeManifest,
            },
            null,
            2,
          ),
        ),
        "utf-8",
      ),
    );
    zipTree.set("build.log", Buffer.from(buildLogText + "\n", "utf-8"));
    zipTree.set("test.log", Buffer.from(testLogText + "\n", "utf-8"));
    zipTree.set("scripts/validate-dotnet.ps1", Buffer.from(scripts.ps1, "utf-8"));
    zipTree.set("scripts/validate-dotnet.py", Buffer.from(scripts.py, "utf-8"));

    const migratedZipBuf = packTreeToZip(zipTree);
    this.store.writeArtifact(
      run,
      "migrated-solution.zip",
      "migrated_zip",
      "application/zip",
      migratedZipBuf,
    );

    run.status = statusLabel;
    run.current_stage = compilerGatesPassed || unverifiedNoSdk ? "human_review" : "validation";
    run.finished_at = new Date().toISOString();
    this.finishStage(run, "reporting", "passed");

    if (compilerGatesPassed) {
      this.store.addRunEvent(
        run,
        "info",
        "Compiler gates passed on isolated .NET SDK. Human review is required before approval.",
      );
    } else if (unverifiedNoSdk) {
      this.store.addRunEvent(
        run,
        "warning",
        "Migration artifacts and ZIP generated, but .NET SDK is unavailable here. Build status is UNVERIFIED.",
      );
    } else {
      this.store.addRunEvent(
        run,
        "error",
        "Target .NET build/test failed after bounded repair iterations. See build.log and validation-report.json.",
      );
    }
  }

  private buildCombinedValidationReport(
    assessment: SourceAssessment,
    targetFramework: string,
    baseline: DotnetValidationRunResult,
    targetVal: DotnetValidationRunResult,
    repairResult: BoundedRepairResult,
  ): Record<string, unknown> {
    const entry = assessment.solution_files[0] ?? assessment.projects[0]?.path ?? ".";
    const gates = [
      ...baseline.gates,
      ...targetVal.gates,
      {
        name: "runtime_behavior",
        status: "warning",
        required: true,
        detail: "HTTP/UI/golden-master checks require application-specific review.",
      },
      {
        name: "database_integration",
        status: assessment.sql_usage ? "warning" : "skipped",
        required: assessment.sql_usage,
        detail: assessment.sql_usage
          ? "Run integration tests against a restored non-production database clone."
          : "No SQL usage detected.",
      },
      {
        name: "deployment_smoke",
        status: "warning",
        required: true,
        detail: "Deployment smoke testing is an explicit human approval gate.",
      },
      {
        name: "production_database_writes",
        status: "passed",
        required: true,
        detail: "The migration engine has no production database write path.",
      },
    ];

    const requiredFailures = gates
      .filter((g) => g.required && (g.status === "failed" || g.status === "unverified"))
      .map((g) => g.name);

    let completionClaim =
      "Target build failed compiler verification; review diagnostics in build.log and validation-report.json.";
    if (targetVal.compiler_gates_passed) {
      completionClaim =
        "Compiler and test gates passed on the .NET SDK; human runtime/database/deployment approval is still required.";
    } else if (targetVal.validation_status === "unverified_no_sdk") {
      completionClaim =
        "PARTIAL / UNVERIFIED: Files were transformed and packaged, but compiler/test gates did NOT run because no matching .NET SDK is installed in this container.";
    }

    return {
      target_framework: targetFramework,
      entry_project: entry,
      compiler_available: targetVal.compiler_available,
      target_sdk_installed: targetVal.target_sdk_installed,
      validation_status: targetVal.validation_status,
      baseline,
      repair_iterations: repairResult.iterations,
      diagnostics: targetVal.diagnostics,
      logs: [...baseline.logs, ...targetVal.logs].map(redactText),
      test_comparison: {
        baseline_failed: [],
        target_failed: [],
        new_failures: [],
        resolved_failures: [],
      },
      gates,
      compiler_gates_passed: targetVal.compiler_gates_passed,
      required_failures: requiredFailures,
      completion_claim: completionClaim,
    };
  }

  private startStage(run: MigrationRunRecord, name: string): void {
    run.current_stage = name;
    const stage = run.stages.find((s) => s.name === name);
    if (stage) {
      stage.status = "running";
      stage.started_at = new Date().toISOString();
    }
    this.store.addRunEvent(run, "info", `Stage started: ${name}`);
  }

  private finishStage(
    run: MigrationRunRecord,
    name: string,
    status: "passed" | "blocked" | "failed",
  ): void {
    const stage = run.stages.find((s) => s.name === name);
    if (stage) {
      stage.status = status;
      stage.finished_at = new Date().toISOString();
    }
    this.store.addRunEvent(run, "info", `Stage finished: ${name} (${status})`);
  }

  private block(run: MigrationRunRecord, stage: string, reason: string): void {
    run.status = "blocked";
    run.current_stage = stage;
    run.finished_at = new Date().toISOString();
    this.finishStage(run, stage, "blocked");
    this.store.addRunEvent(run, "warning", reason);
  }

  private fail(run: MigrationRunRecord, reason: string): void {
    run.status = "failed";
    run.current_stage = run.current_stage || "failed";
    run.error = redactText(reason);
    run.finished_at = new Date().toISOString();
    this.store.addRunEvent(run, "error", redactText(reason));
  }
}

function buildDependencyReport(
  assessment: SourceAssessment,
  catalog: CompatibilityCatalog,
  targetFramework: string,
) {
  const entries: DependencyReportEntry[] = [];
  let vulnCount = 0;
  let migratedCount = 0;

  for (const proj of assessment.projects) {
    for (const pkg of proj.packages) {
      const rec = catalog.recommend(pkg.name, targetFramework);
      const vulns = catalog.getVulnerabilities(pkg.name, pkg.version);
      vulnCount += vulns.length;
      if (
        rec.action === "replace" ||
        rec.action === "remove" ||
        (rec.recommended_version && rec.recommended_version !== pkg.version)
      ) {
        migratedCount += 1;
      }
      entries.push({
        project: proj.path,
        package: pkg.name,
        current_version: pkg.version,
        recommended_version: rec.recommended_version ?? null,
        replacement: rec.replacement ?? null,
        action: rec.action,
        supported_on_target: Boolean(rec.supported),
        note: rec.note,
        vulnerabilities: vulns,
      });
    }
  }

  return {
    target_framework: targetFramework,
    total_packages: entries.length,
    migrated_count: migratedCount,
    vulnerabilities_flagged: vulnCount,
    entries,
  };
}

function buildMarkdownReport(
  projectName: string,
  targetFramework: string,
  summary: Record<string, any>,
): string {
  const verifiedBadge = summary.compiler_gates_passed
    ? "VERIFIED (Compiler/Test Gates Passed)"
    : summary.validation_status === "unverified_no_sdk"
      ? "PARTIAL / UNVERIFIED (No Matching .NET SDK in Runtime)"
      : "FAILED (Compiler Errors Present)";

  const arch = summary.assessment.architecture || {};
  const deps = summary.dependencies || {};
  const patterns = Array.isArray(arch.detected_patterns) ? arch.detected_patterns : [];

  return [
    `# .NET UPLIFTER Migration Report — ${projectName}`,
    "",
    `- **Run ID:** \`${summary.run_id}\``,
    `- **Source Frameworks:** \`${(summary.assessment.source_frameworks || []).join(", ")}\``,
    `- **Detected Architecture:** **${arch.primary_style || "Standard"}** (${(arch.layers || []).join(", ") || "Single project"})`,
    `- **Target Framework:** \`${targetFramework}\``,
    `- **Verification Status:** **${verifiedBadge}**`,
    `- **Files Analyzed / Modified:** ${summary.validation.files_analyzed} / ${summary.validation.files_modified}`,
    `- **Dependencies Migrated / Security Advisories Flagged:** ${deps.migrated_count || 0} / ${deps.vulnerabilities_flagged || 0}`,
    `- **Completion Claim:** ${summary.completion_claim}`,
    `- **Next Action:** ${summary.next_action}`,
    "",
    "## Preserved Architecture Patterns",
    ...(patterns.length
      ? patterns.map((p: any) => `- **${p.pattern}** (${p.confidence}): ${(p.evidence || []).join(", ")}`)
      : ["- No explicit structural patterns flagged."]),
    "",
    "## Dependency Migration Order",
    ...(summary.assessment.dependency_order || []).map((p: string, i: number) => `${i + 1}. \`${p}\``),
    "",
    "## Warnings & Conversion Notes",
    ...(summary.assessment.warnings || []).map((w: any) => `- [${w.code}] ${w.message} (\`${w.path}\`)`),
    ...(summary.assessment.conversion_warnings || []).map((w: any) => `- [CONV] ${w.message} (\`${w.path}\`)`),
    "",
    "## RAG Citations Used",
    ...(summary.rag_citations || []).map(
      (c: any) => `- **${c.title}** — ${c.attribution} (${c.license}) — ${c.source_url}`,
    ),
    "",
  ].join("\n");
}

function buildRunInstructions(
  entryProject: string,
  targetFramework: string,
  unverifiedNoSdk: boolean,
): string {
  return [
    `# Running & Verifying Your Migrated ${targetFramework} Project`,
    "",
    unverifiedNoSdk
      ? "> **IMPORTANT:** Compiler verification could not run in the migration server container because the .NET SDK was not installed there. Run the commands below on your Windows/Linux machine with .NET 10 SDK installed."
      : "> Compiler gates executed on the migration server. Perform runtime, database, and smoke tests before production rollout.",
    "",
    "## PowerShell (Windows)",
    "```powershell",
    "./scripts/validate-dotnet.ps1",
    "# Optional HTTP smoke test for web apps:",
    "./scripts/validate-dotnet.ps1 -RunSmokeTest",
    "```",
    "",
    "## Python (Cross-platform)",
    "```bash",
    "python scripts/validate-dotnet.py",
    "```",
    "",
    "## Manual CLI",
    "```bash",
    `dotnet restore "${entryProject}"`,
    `dotnet build "${entryProject}" --no-restore -c Release`,
    `dotnet test "${entryProject}" --no-build -c Release`,
    "```",
    "",
  ].join("\n");
}
