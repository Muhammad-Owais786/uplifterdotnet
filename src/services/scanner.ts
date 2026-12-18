import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import { SUPPORT_MATRIX } from "../domain/targetPolicy.js";
import type {
  AutomationLevel,
  BusinessLogicFinding,
  Finding,
  PackageReference,
  ProjectInventory,
  SourceAssessment,
} from "../domain/types.js";
import { type FileTree, isIgnoredPath } from "./sourceTree.js";

const STANDARD_IMPORTS = new Set([
  "Microsoft.CSharp.targets",
  "Microsoft.Common.props",
  "Microsoft.Common.targets",
  "Microsoft.NET.Sdk",
  "Microsoft.NET.Sdk.Web",
  "Microsoft.NET.Sdk.WindowsDesktop",
]);

const FRAMEWORK_ASSEMBLIES = new Set([
  "System",
  "System.Core",
  "System.Data",
  "System.Xml",
  "System.Xml.Linq",
  "System.Configuration",
  "System.Runtime.Serialization",
  "Microsoft.CSharp",
  "System.Numerics",
]);

const BUSINESS_LOGIC_PATTERNS: Array<[string, RegExp]> = [
  ["Payroll", /\b(payroll|salary|wages?|overtime)\b/i],
  ["Tax withholding", /\b(tax|withholding|deduction)\b/i],
  ["Attendance", /\b(attendance|timesheet|leave balance)\b/i],
  ["Financial posting", /\b(general ledger|journal entr|financial posting)\b/i],
  ["Invoice calculation", /\b(invoice|billing calculation)\b/i],
  ["Employee entitlements", /\b(entitlement|benefit calculation|grants?)\b/i],
  ["Reporting", /\b(report generator|reporting logic|generate report)\b/i],
];

const SOURCE_EXTENSIONS = new Set([".cs", ".vb", ".config", ".sql", ".razor", ".cshtml"]);

const ARRAY_TAGS = new Set([
  "PropertyGroup",
  "ItemGroup",
  "PackageReference",
  "ProjectReference",
  "Reference",
  "COMReference",
  "Import",
  "package",
  "Sdk",
]);

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
  isArray: (name) => ARRAY_TAGS.has(name),
});

function readTreeText(buf: Buffer): string {
  let text = buf.toString("utf-8");
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  return text;
}

export function assessSourceTree(tree: FileTree): SourceAssessment {
  const allPaths = Array.from(tree.keys()).sort();
  const projectPaths = allPaths.filter(
    (p) => p.toLowerCase().endsWith(".csproj") && !isIgnoredPath(p),
  );
  const solutionPaths = allPaths.filter(
    (p) => p.toLowerCase().endsWith(".sln") && !isIgnoredPath(p),
  );
  const sourcePaths = allPaths.filter((p) => {
    const ext = path.posix.extname(p).toLowerCase();
    return SOURCE_EXTENSIONS.has(ext) && !isIgnoredPath(p);
  });

  const sourceText = sourcePaths.map((p) => readTreeText(tree.get(p)!)).join("\n");
  const businessLogicFindings = scanBusinessLogic(sourcePaths, tree);
  const sqlUsage = /\b(SqlConnection|SqlCommand|Dapper|FromSql|ExecuteSqlRaw|SqlDataAdapter)\b/.test(
    sourceText,
  );
  const efUsage = /\b(DbContext|EntityFramework|Microsoft\.EntityFrameworkCore)\b/.test(
    sourceText,
  );

  const projects = projectPaths.map((p) => inspectProject(p, tree, sqlUsage, efUsage));
  const detectedModels = Array.from(new Set(projects.map((p) => p.app_model))).sort();

  const blockers: Finding[] = [];
  const warnings: Finding[] = [];

  if (projects.length === 0) {
    blockers.push({
      code: "SRC001",
      message: "No C# or VB.NET project files were found.",
      path: ".",
    });
  }

  for (const project of projects) {
    for (const comRef of project.com_references) {
      blockers.push({
        code: "REF001",
        message: `COM reference requires specialist migration: ${comRef}`,
        path: project.path,
      });
    }
    for (const binary of project.loose_binaries) {
      blockers.push({
        code: "REF002",
        message: `Loose binary requires a compatible package or vendor build: ${binary}`,
        path: project.path,
      });
    }
    for (const imp of project.custom_imports) {
      warnings.push({
        code: "MSB001",
        message: `Custom MSBuild import must be reviewed: ${imp}`,
        path: project.path,
      });
    }
    if (project.app_model === "aspnet_web_forms" || project.app_model === "wcf") {
      blockers.push({
        code: "APP001",
        message: `${project.app_model} is not an automated MVP migration path.`,
        path: project.path,
      });
    }
  }

  if (efUsage) {
    warnings.push({
      code: "EF001",
      message: "Entity Framework usage detected. EF6-to-EF-Core requires behavioral review.",
      path: ".",
    });
  }
  if (sqlUsage) {
    warnings.push({
      code: "SQL001",
      message: "SQL Server usage detected. Attach a read-only catalog inspection when available.",
      path: ".",
    });
  }
  if (businessLogicFindings.length > 0) {
    warnings.push({
      code: "BIZ001",
      message:
        "Potential business-logic areas were identified. Behavioral equivalence requires dedicated tests and human review.",
      path: ".",
    });
  }

  const automation = aggregateAutomation(detectedModels);
  let action = "Source is outside the supported automation boundary.";
  if (automation === "automated") {
    action = "Run deterministic conversion and compiler-backed validation.";
  } else if (automation === "assessment_only") {
    action = "Produce a specialist-reviewed migration plan; do not claim automated completion.";
  } else if (automation === "specialist") {
    action = "Route to a specialist migration track.";
  }

  return {
    projects,
    source_files: sourcePaths.length,
    solution_files: solutionPaths,
    detected_app_models: detectedModels,
    sql_usage: sqlUsage,
    entity_framework_usage: efUsage,
    blockers,
    warnings,
    automation_level: automation,
    recommended_action: action,
    business_logic_findings: businessLogicFindings,
  };
}

function inspectProject(
  projPath: string,
  tree: FileTree,
  sqlUsage: boolean,
  efUsage: boolean,
): ProjectInventory {
  const rawXml = readTreeText(tree.get(projPath)!);
  let parsed: Record<string, any>;
  try {
    parsed = xmlParser.parse(rawXml);
  } catch (err) {
    throw new Error(`Invalid project file ${projPath}: ${(err as Error).message}`);
  }
  const projectEl = parsed?.Project ?? {};
  const properties = extractProperties(projectEl);
  const sdkStyle = Boolean(projectEl["@_Sdk"]) || Array.isArray(projectEl.Sdk);
  const targetFramework =
    properties.TargetFramework || legacyTfm(properties.TargetFrameworkVersion || "");
  const outputType = properties.OutputType || "Library";

  const packages = new Map<string, PackageReference>();
  const projectReferences: string[] = [];
  const assemblyReferences: string[] = [];
  const customImports: string[] = [];
  const comReferences: string[] = [];
  const looseBinaries: string[] = [];

  const itemGroups: any[] = Array.isArray(projectEl.ItemGroup) ? projectEl.ItemGroup : [];
  for (const group of itemGroups) {
    if (!group || typeof group !== "object") continue;

    for (const pr of group.PackageReference ?? []) {
      const pkgName = String(pr["@_Include"] || pr["@_Update"] || "");
      const version = String(pr["@_Version"] || pr.Version || "");
      if (pkgName) {
        packages.set(pkgName, { name: pkgName, version, source: "PackageReference" });
      }
    }

    for (const ref of group.ProjectReference ?? []) {
      const inc = String(ref["@_Include"] || "");
      if (inc) {
        projectReferences.push(inc.replace(/\\/g, "/"));
      }
    }

    for (const ref of group.Reference ?? []) {
      const inc = String(ref["@_Include"] || "");
      const assemblyName = inc.split(",")[0].trim();
      const hintPath = typeof ref.HintPath === "string" ? ref.HintPath.trim() : "";
      if (assemblyName) {
        assemblyReferences.push(assemblyName);
      }
      if (hintPath && !FRAMEWORK_ASSEMBLIES.has(assemblyName)) {
        looseBinaries.push(hintPath.replace(/\\/g, "/"));
      }
    }

    for (const com of group.COMReference ?? []) {
      const inc = String(com["@_Include"] || "COM");
      comReferences.push(inc);
    }
  }

  const imports: any[] = Array.isArray(projectEl.Import) ? projectEl.Import : [];
  for (const imp of imports) {
    const projAttr = String(imp["@_Project"] || "");
    if (projAttr) {
      const normalized = projAttr.replace(/\\/g, "/");
      const importName = path.posix.basename(normalized);
      if (!STANDARD_IMPORTS.has(importName) && !projAttr.includes("$")) {
        customImports.push(normalized);
      }
    }
  }

  const projDir = path.posix.dirname(projPath);
  const pkgConfigPath = projDir === "." ? "packages.config" : `${projDir}/packages.config`;
  const pkgConfigBuf = tree.get(pkgConfigPath);
  if (pkgConfigBuf) {
    for (const pkg of parsePackagesConfig(readTreeText(pkgConfigBuf))) {
      if (!packages.has(pkg.name)) {
        packages.set(pkg.name, pkg);
      }
    }
  }

  const appModel = detectAppModel(projPath, tree, rawXml, properties, assemblyReferences, outputType);

  return {
    path: projPath,
    name: path.posix.basename(projPath, path.posix.extname(projPath)),
    target_framework: targetFramework,
    output_type: outputType,
    app_model: appModel,
    sdk_style: sdkStyle,
    packages: Array.from(packages.values()).sort((a, b) =>
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
    ),
    project_references: projectReferences,
    assembly_references: assemblyReferences,
    custom_imports: customImports,
    com_references: comReferences,
    loose_binaries: looseBinaries,
    sql_usage: sqlUsage,
    entity_framework_usage: efUsage,
  };
}

function detectAppModel(
  projPath: string,
  tree: FileTree,
  projectXml: string,
  properties: Record<string, string>,
  assemblyReferences: string[],
  outputType: string,
): string {
  const projDir = path.posix.dirname(projPath);
  const inDir = (rel: string) =>
    projDir === "." ? !rel.includes("/") || rel.length > 0 : rel.startsWith(`${projDir}/`);
  const dirFiles = Array.from(tree.keys()).filter((k) =>
    projDir === "." ? true : k.startsWith(`${projDir}/`),
  );
  const hasFile = (name: string) =>
    tree.has(projDir === "." ? name : `${projDir}/${name}`);

  if (projectXml.includes("PresentationFramework") || properties.UseWPF === "true") {
    return "wpf";
  }
  if (projectXml.includes("System.Windows.Forms") || properties.UseWindowsForms === "true") {
    return "winforms";
  }
  if (
    projectXml.includes("System.ServiceModel") ||
    hasFile("Service.svc") ||
    hasFile("Service.svc.cs")
  ) {
    return "wcf";
  }
  if (dirFiles.some((f) => f.toLowerCase().endsWith(".aspx"))) {
    return "aspnet_web_forms";
  }
  if (hasFile("Global.asax") || hasFile("Web.config")) {
    if (projectXml.includes("System.Web.Mvc") || projectXml.includes("Microsoft.AspNet.Mvc")) {
      return "aspnet_mvc";
    }
    if (projectXml.includes("System.Web.Http") || projectXml.includes("Microsoft.AspNet.WebApi")) {
      return "aspnet_web_api";
    }
    if (
      projectXml.includes("System.Web") ||
      dirFiles.some((f) => f.toLowerCase().endsWith(".aspx"))
    ) {
      return "aspnet_web_forms";
    }
  }
  if (projectXml.includes("Xamarin")) {
    return "xamarin";
  }
  if (
    projectXml.includes("Microsoft.AspNetCore.Components") ||
    dirFiles.some((f) => f.toLowerCase().endsWith(".razor"))
  ) {
    return "blazor";
  }
  if (projectXml.includes("System.ServiceProcess") || projectXml.includes("ServiceBase")) {
    return "windows_service";
  }
  if (
    dirFiles.some(
      (f) => f.toLowerCase().endsWith(".cshtml") && /^\s*@page\b/m.test(readTreeText(tree.get(f)!)),
    )
  ) {
    return "razor_pages";
  }
  if (
    projectXml.includes("Microsoft.NET.Sdk.Web") ||
    projectXml.includes("Microsoft.AspNetCore") ||
    projectXml.includes("Microsoft.NET.Sdk.Razor")
  ) {
    return "aspnet_core";
  }
  if (assemblyReferences.some((r) => r.includes("System.Web.Mvc"))) {
    return "aspnet_mvc";
  }
  if (assemblyReferences.some((r) => r.includes("System.Web.Http"))) {
    return "aspnet_web_api";
  }
  if (assemblyReferences.some((r) => r.includes("System.Web"))) {
    return "aspnet_web_forms";
  }
  if (outputType.toLowerCase() === "exe" && inDir(projPath)) {
    return "console";
  }
  return "class_library";
}

function aggregateAutomation(models: string[]): AutomationLevel {
  if (models.length === 0) return "unsupported";
  const priority: AutomationLevel[] = [
    "unsupported",
    "specialist",
    "assessment_only",
    "automated",
  ];
  let best: AutomationLevel = "unsupported";
  for (const model of models) {
    const level: AutomationLevel = SUPPORT_MATRIX[model] ?? "unsupported";
    if (priority.indexOf(level) > priority.indexOf(best)) {
      best = level;
    }
  }
  return best;
}

function legacyTfm(version: string): string {
  const m = /^v(\d+)\.(\d+)$/.exec(version.trim());
  if (!m) return "";
  return `net${m[1]}${m[2]}`;
}

function extractProperties(projectEl: Record<string, any>): Record<string, string> {
  const values: Record<string, string> = {};
  const groups: any[] = Array.isArray(projectEl.PropertyGroup) ? projectEl.PropertyGroup : [];
  for (const group of groups) {
    if (!group || typeof group !== "object") continue;
    for (const [k, v] of Object.entries(group)) {
      if (k.startsWith("@_")) continue;
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
        values[k] = String(v).trim();
      }
    }
  }
  return values;
}

function parsePackagesConfig(xmlText: string): PackageReference[] {
  try {
    const parsed = xmlParser.parse(xmlText);
    const list: any[] = parsed?.packages?.package ?? [];
    const results: PackageReference[] = [];
    for (const item of list) {
      const name = String(item["@_id"] || "");
      const version = String(item["@_version"] || "");
      if (name) {
        results.push({ name, version, source: "packages.config" });
      }
    }
    return results;
  } catch {
    return [];
  }
}

function scanBusinessLogic(sourcePaths: string[], tree: FileTree): BusinessLogicFinding[] {
  const findings: BusinessLogicFinding[] = [];
  for (const p of sourcePaths) {
    const ext = path.posix.extname(p).toLowerCase();
    if (ext !== ".cs" && ext !== ".vb") continue;
    const lines = readTreeText(tree.get(p)!).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      for (const [category, pattern] of BUSINESS_LOGIC_PATTERNS) {
        const match = pattern.exec(lines[i]);
        if (match) {
          findings.push({
            category,
            path: p,
            line: String(i + 1),
            keyword: match[0],
          });
          break;
        }
      }
      if (findings.length >= 100) return findings;
    }
  }
  return findings;
}
