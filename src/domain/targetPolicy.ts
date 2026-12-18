import type { AutomationLevel, TargetFramework } from "./types.js";

export const TARGET_FRAMEWORKS: TargetFramework[] = [
  {
    moniker: "net8.0",
    version: "8",
    channel: "LTS",
    supported: false,
    support_ends: "2026-11-10",
    recommended: false,
    requires_risk_acceptance: true,
    note: "End of support. Use only with explicit customer acceptance or extended support.",
  },
  {
    moniker: "net9.0",
    version: "9",
    channel: "STS",
    supported: false,
    support_ends: "2026-11-10",
    recommended: false,
    requires_risk_acceptance: true,
    note: "End of support. Use only with explicit customer acceptance or extended support.",
  },
  {
    moniker: "net10.0",
    version: "10",
    channel: "LTS",
    supported: true,
    support_ends: "2028-11-10",
    recommended: true,
    requires_risk_acceptance: false,
    note: "Default production target.",
  },
  {
    moniker: "net11.0",
    version: "11",
    channel: "STS",
    supported: true,
    support_ends: "2028-11-10",
    recommended: false,
    requires_risk_acceptance: true,
    note: "Supported STS target. Customer must accept the shorter support lifecycle.",
  },
];

export function getTarget(moniker: string): TargetFramework {
  const normalized = moniker.toLowerCase().replace(/^net/, "").replace(/\.0$/, "");
  const found = TARGET_FRAMEWORKS.find((t) => t.moniker === `net${normalized}.0`);
  if (!found) {
    throw new Error(`Unsupported target framework: ${moniker}`);
  }
  return found;
}

export function defaultTarget(): TargetFramework {
  return TARGET_FRAMEWORKS.find((t) => t.recommended) ?? TARGET_FRAMEWORKS[2];
}

export const SUPPORT_MATRIX: Record<string, AutomationLevel> = {
  class_library: "automated",
  console: "automated",
  aspnet_mvc: "assessment_only",
  aspnet_web_api: "assessment_only",
  aspnet_web_forms: "specialist",
  aspnet_core: "assessment_only",
  razor_pages: "assessment_only",
  blazor: "assessment_only",
  windows_service: "assessment_only",
  xamarin: "assessment_only",
  wcf: "specialist",
  wpf: "assessment_only",
  winforms: "assessment_only",
  unknown: "unsupported",
};
