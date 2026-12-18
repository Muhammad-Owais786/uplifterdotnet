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
      acceptance: "Legacy restore/build/test results are recorded before modification.",
    },
    {
      sequence: 2,
      name: "Review assessment blockers",
      owner: "engine+human",
      acceptance: "Every blocker has a disposition; unsupported projects are not converted.",
    },
    {
      sequence: 3,
      name: "Apply deterministic transformations",
      owner: "engine",
      acceptance: "Only supported project models are changed; all changes are diffable.",
    },
    {
      sequence: 4,
      name: "Validate target",
      owner: "engine",
      acceptance: "Target restore/build succeeds and no new tests fail relative to baseline.",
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

  if (assessment.entity_framework_usage) {
    baseTasks.splice(4, 0, {
      sequence: 4,
      name: "Review EF provider and behavioral differences",
      owner: "human",
      acceptance: "EF6-to-EF-Core mapping, queries, transactions and migrations are reviewed.",
    });
  }

  if (assessment.business_logic_findings.length > 0) {
    baseTasks.splice(4, 0, {
      sequence: 4,
      name: "Review business-logic behavior",
      owner: "human",
      acceptance:
        "Payroll, tax, attendance, financial, invoice, entitlement, or reporting behavior is covered by characterization tests and human review.",
    });
  }

  const projectFiles = assessment.projects.map((p) => p.path);
  const allFiles = Array.from(new Set([...projectFiles, ...assessment.solution_files])).sort();
  const blockerFiles = Array.from(new Set(assessment.blockers.map((b) => b.path || "."))).sort();
  const bizFiles = Array.from(new Set(assessment.business_logic_findings.map((b) => b.path))).sort();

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
      expected: "Record unchanged restore/build/test evidence without modifying source.",
      risk: "low",
      automated: true,
      manual: false,
    },
    "Review assessment blockers": {
      affected: blockerFiles,
      expected: "Resolve or explicitly accept each blocker before any conversion.",
      risk: "high",
      automated: false,
      manual: true,
    },
    "Apply deterministic transformations": {
      affected: projectFiles,
      expected: "Rewrite only supported project files and deterministic API references.",
      risk: "medium",
      automated: assessment.automation_level === "automated",
      manual: assessment.automation_level !== "automated",
    },
    "Review EF provider and behavioral differences": {
      affected: projectFiles,
      expected: "Review EF mappings, queries, transactions, and provider behavior.",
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
    "Validate target": {
      affected: allFiles,
      expected: "Restore/build/test the transformed target and compare failures with baseline.",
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
    tasks,
    human_approval_required: true,
    production_database_writes_allowed: false,
    architecture_preserved: strategy === "preserve",
    business_logic_equivalence_claimed: false,
  };
}
