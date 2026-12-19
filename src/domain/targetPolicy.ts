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
    note: "Primary production LTS target (.NET 10).",
  },
  {
    moniker: "net11.0",
    version: "11",
    channel: "STS",
    supported: true,
    support_ends: "2028-11-10",
    recommended: false,
    requires_risk_acceptance: true,
    note: "Optional STS target; allowed after SDK and package compatibility verification plus risk acceptance.",
  },
];

export const SUPPORTED_SOURCE_CANDIDATES = [
  "net30",
  "net35",
  "net40",
  "net45",
  "net451",
  "net452",
  "net46",
  "net461",
  "net462",
  "net47",
  "net471",
  "net472",
  "net48",
  "net481",
  "netcoreapp1.0",
  "netcoreapp1.1",
  "netcoreapp2.0",
  "netcoreapp2.1",
  "netcoreapp2.2",
  "netcoreapp3.0",
  "netcoreapp3.1",
  "net5.0",
  "net6.0",
  "net7.0",
  "net8.0",
  "net9.0",
];

export function isSupportedSourceFramework(tfm: string): boolean {
  const norm = tfm.trim().toLowerCase();
  if (!norm) return false;
  return SUPPORTED_SOURCE_CANDIDATES.includes(norm) || /^net(3[05]|4[05678]\d?|coreapp[1-3]\.\d|[5-9]\.0)$/.test(norm);
}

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
  aspnet_mvc: "automated",
  aspnet_web_api: "automated",
  aspnet_core: "automated",
  razor_pages: "automated",
  aspnet_web_forms: "unsupported",
  blazor: "assessment_only",
  windows_service: "assessment_only",
  xamarin: "assessment_only",
  wcf: "specialist",
  wpf: "assessment_only",
  winforms: "assessment_only",
  unknown: "unsupported",
};
