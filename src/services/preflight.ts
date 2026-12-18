import type { ProjectRecord, SourceAssessment, TargetFramework } from "../domain/types.js";
import type { CompatibilityCatalog } from "./compatibility.js";
import { createMigrationPlan } from "./planner.js";
import { assessSourceTree } from "./scanner.js";
import type { FileTree } from "./sourceTree.js";

const TECHNOLOGIES: Record<string, [string, string, string]> = {
  class_library: ["Class library", "automated", "Supported deterministic project conversion."],
  console: ["Console application", "automated", "Supported deterministic project conversion."],
  aspnet_mvc: [
    "ASP.NET MVC 5",
    "assessment_only",
    "Requires an ASP.NET Core hosting and UI migration plan.",
  ],
  aspnet_web_api: [
    "ASP.NET Web API",
    "assessment_only",
    "Requires endpoint, routing, and compatibility review.",
  ],
  aspnet_web_forms: [
    "ASP.NET Web Forms",
    "specialist",
    "Requires a specialist UI and event-model migration.",
  ],
  aspnet_core: [
    "ASP.NET Core",
    "assessment_only",
    "Already modern; framework/provider upgrade needs runtime review.",
  ],
  razor_pages: ["Razor Pages", "assessment_only", "Requires routing, model binding, and runtime review."],
  blazor: ["Blazor", "assessment_only", "Requires component, hosting, and render-mode review."],
  windows_service: [
    "Windows Service",
    "assessment_only",
    "Requires worker-service hosting and lifecycle review.",
  ],
  xamarin: [
    "Xamarin",
    "assessment_only",
    "Requires a .NET MAUI or native-platform migration decision.",
  ],
  wcf: [
    "Windows Communication Foundation",
    "specialist",
    "Requires CoreWCF, gRPC, or REST feature-parity review.",
  ],
  wpf: [
    "Windows Presentation Foundation",
    "assessment_only",
    "Requires Windows desktop runtime and UI review.",
  ],
  winforms: [
    "Windows Forms",
    "assessment_only",
    "Requires Windows desktop runtime and UI review.",
  ],
  unknown: ["Unknown project", "unsupported", "No safe automated migration path was identified."],
};

export function assessProject(
  project: ProjectRecord,
  tree: FileTree,
  catalog: CompatibilityCatalog,
  target: TargetFramework,
  strategy = "preserve",
  riskAccepted = false,
): Record<string, unknown> {
  const assessment = assessSourceTree(tree);
  const plan = createMigrationPlan(assessment, target, strategy, riskAccepted);

  const packageFindings = [];
  for (const inventory of assessment.projects) {
    for (const pkg of inventory.packages) {
      const rec = catalog.recommend(pkg.name, target.moniker);
      packageFindings.push({
        project: inventory.path,
        package: pkg.name,
        version: pkg.version,
        known: rec.known,
        supported: rec.supported,
        action: rec.action,
        replacement: rec.replacement,
        note: rec.note,
      });
    }
  }

  const technologyFindings = assessment.detected_app_models.map((model) => {
    const info = TECHNOLOGIES[model] ?? TECHNOLOGIES.unknown;
    return {
      technology: info[0],
      automation_level: info[1],
      message: info[2],
    };
  });

  const readiness = computeReadiness(assessment, packageFindings);

  return {
    project: {
      id: project.id,
      tenant_id: project.tenant_id,
      name: project.name,
      source_kind: project.source_kind,
      source_location: project.source_location,
      source_ref: project.source_ref,
      description: project.description,
      created_at: project.created_at,
      updated_at: project.updated_at,
    },
    target: {
      moniker: target.moniker,
      channel: target.channel,
      supported: target.supported,
      support_ends: target.support_ends,
      recommended: target.recommended,
      requires_risk_acceptance: target.requires_risk_acceptance,
      note: target.note,
    },
    assessment,
    plan,
    readiness,
    package_findings: packageFindings,
    technology_findings: technologyFindings,
  };
}

function computeReadiness(
  assessment: SourceAssessment,
  packageFindings: Array<{ known: boolean }>,
): Record<string, unknown> {
  const blockers = assessment.blockers.length;
  const warnings = assessment.warnings.length;
  const unknownPackages = packageFindings.filter((f) => !f.known).length;
  const nonAutomated = assessment.projects.filter(
    (p) => p.app_model !== "class_library" && p.app_model !== "console",
  ).length;
  const score = Math.max(
    0,
    100 - 25 * blockers - 20 * nonAutomated - 5 * unknownPackages - 3 * warnings,
  );
  let status = "ready";
  if (blockers > 0 || nonAutomated > 0 || assessment.automation_level !== "automated") {
    status = "blocked";
  } else if (warnings > 0 || assessment.business_logic_findings.length > 0) {
    status = "review";
  }
  return {
    status,
    score,
    formula:
      "100 - 25×blockers - 20×non-automated projects - 5×unknown packages - 3×warnings; minimum 0",
    blocking_findings: blockers,
    warnings,
    non_automated_projects: nonAutomated,
  };
}
