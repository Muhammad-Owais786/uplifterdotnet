import type { SourceAssessment, TargetFramework } from "../domain/types.js";

export interface MigrationTask {
  sequence: number;
  name: string;
  owner: string;
  acceptance: string;
  description: string;
  affected_files: string[];
  expected_change: string;
  risk: "low" | "medium" | "high";
  automation_supported: boolean;
  manual_review_required: boolean;
}

export function createMigrationPlan(
  assessment: SourceAssessment,
  target: TargetFramework,
  strategy: string,
  riskAccepted: boolean,
): Record<string, unknown> {
  const baseTasks: Array<{ sequence: number; name: string; owner: string; acceptance: string }> = [
    {
      sequence: 1,
      name: "Capture baseline",
      owner: "engine",
      acceptance: "Legacy restore/build/test status is recorded before modification (or SDK absence is reported).",
    },
    {
      sequence: 2,
      name: "Review assessment blockers",
      owner: "engine+human",
      acceptance: "Every blocker has a disposition; unsupported projects (e.g. Web Forms/WCF) are blocked honestly.",
    },
    {
      sequence: 3,
      name: "Apply deterministic & AI-assisted transformations",
      owner: "engine",
      acceptance:
        "Migrate projects in bottom-up topological dependency order, convert SDK-style csproj, packages.config, MVC/Web API, config, and static assets.",
    },
    {
      sequence: 4,
      name: "Validate target & bounded compiler repair",
      owner: "engine",
      acceptance: "Run real dotnet restore/build/test (when SDK is installed) and bounded RAG repair; never fake success.",
    },
    {
      sequence: 5,
      name: "Review runtime and database behavior",
      owner: "human",
      acceptance: "HTTP/UI/golden-master and restored-database integration checks pass.",
    },
    {
      sequence: 6,
      name: "Approve deployment and rollback",
      owner: "human",
      acceptance: "Deployment smoke test and rollback plan are approved.",
    },
  ];

  const hasWeb = assessment.detected_app_models.some(
    (m) => m === "aspnet_mvc" || m === "aspnet_web_api" || m === "aspnet_core" || m === "razor_pages",
  );
  if (hasWeb) {
    baseTasks.splice(3, 0, {
      sequence: 4,
      name: "Review web hosting, routing, auth & static assets",
      owner: "human",
      acceptance: "Verify Program.cs middleware, endpoints, session/auth wiring, Razor views, and wwwroot assets.",
    });
  }

  if (assessment.entity_framework_usage) {
    baseTasks.splice(4, 0, {
      sequence: 5,
      name: "Review EF provider and behavioral differences",
      owner: "human",
      acceptance: "EF6-to-EF Core DbContext, ModelBuilder, queries, transactions, and migrations are reviewed.",
    });
  }

  if (assessment.business_logic_findings.length > 0) {
    baseTasks.splice(4, 0, {
      sequence: 5,
      name: "Review business-logic behavior",
      owner: "human",
      acceptance:
        "Domain calculations and business workflows are covered by characterization tests and human review.",
    });
  }

  const orderedProjectFiles = assessment.dependency_graph?.topological_order?.length
    ? assessment.dependency_graph.topological_order
    : assessment.projects.map((p) => p.path);
  const allFiles = Array.from(new Set([...orderedProjectFiles, ...assessment.solution_files]));
  const blockerFiles = Array.from(new Set(assessment.blockers.map((b) => b.path || "."))).sort();
  const bizFiles = Array.from(new Set(assessment.business_logic_findings.map((b) => b.path))).sort();
  const webFiles = assessment.projects
    .filter((p) => ["aspnet_mvc", "aspnet_web_api", "aspnet_core"].includes(p.app_model))
    .map((p) => p.path);

  const taskDetails: Record<
    string,
    {
      affected: string[];
      expected: string;
      risk: "low" | "medium" | "high";
      automated: boolean;
      manual: boolean;
    }
  > = {
    "Capture baseline": {
      affected: allFiles,
      expected: "Record unchanged baseline restore/build/test status before modifying any file.",
      risk: "low",
      automated: true,
      manual: false,
    },
    "Review assessment blockers": {
      affected: blockerFiles,
      expected: "Resolve unsupported cases (Web Forms, WCF, COM) before any automated run.",
      risk: "high",
      automated: false,
      manual: true,
    },
    "Apply deterministic & AI-assisted transformations": {
      affected: orderedProjectFiles,
      expected: `Process in dependency order (${orderedProjectFiles.join(" → ") || "none"}); rewrite project files, packages, hosting, and namespaces.`,
      risk: "medium",
      automated: assessment.automation_level === "automated",
      manual: assessment.automation_level !== "automated",
    },
    "Review web hosting, routing, auth & static assets": {
      affected: webFiles,
      expected: "Confirm Program.cs, appsettings.json, controller routes, Session/Auth, and wwwroot static files.",
      risk: "medium",
      automated: false,
      manual: true,
    },
    "Review EF provider and behavioral differences": {
      affected: orderedProjectFiles,
      expected: "Review EF mappings, queries, transactions, and provider behavior without production writes.",
      risk: "high",
      automated: false,
      manual: true,
    },
    "Review business-logic behavior": {
      affected: bizFiles,
      expected: "Add characterization tests and obtain human sign-off; no equivalence is assumed.",
      risk: "high",
      automated: false,
      manual: true,
    },
    "Validate target & bounded compiler repair": {
      affected: allFiles,
      expected: "Run dotnet restore/build/test when SDK is present and repair bounded compiler errors; report unverified if SDK absent.",
      risk: "medium",
      automated: true,
      manual: false,
    },
    "Review runtime and database behavior": {
      affected: allFiles,
      expected: "Exercise application behavior against a restored, non-production database clone.",
      risk: "high",
      automated: false,
      manual: true,
    },
    "Approve deployment and rollback": {
      affected: [],
      expected: "Approve deployment smoke tests and a documented rollback procedure.",
      risk: "high",
      automated: false,
      manual: true,
    },
  };

  const tasks: MigrationTask[] = baseTasks.map((t, index) => {
    const details = taskDetails[t.name];
    return {
      sequence: index + 1,
      name: t.name,
      owner: t.owner,
      acceptance: t.acceptance,
      description: t.acceptance,
      affected_files: details.affected,
      expected_change: details.expected,
      risk: details.risk,
      automation_supported: details.automated,
      manual_review_required: details.manual,
    };
  });

  return {
    strategy,
    target_framework: target.moniker,
    target_channel: target.channel,
    target_supported: target.supported,
    risk_acceptance_required: target.requires_risk_acceptance,
    risk_accepted: riskAccepted,
    automation_level: assessment.automation_level,
    recommended_action: assessment.recommended_action,
    migration_order: orderedProjectFiles,
    tasks,
    human_approval_required: true,
    production_database_writes_allowed: false,
    architecture_preserved: strategy === "preserve",
    business_logic_equivalence_claimed: false,
  };
}
