import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import { SUPPORT_MATRIX, isSupportedSourceFramework } from "../domain/targetPolicy.js";
import type {
  ArchitecturePatternMatch,
  ArchitectureReport,
  AutomationLevel,
  BusinessLogicFinding,
  DependencyEdge,
  DependencyGraph,
  DependencyNode,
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
  "Microsoft.NET.Sdk.Razor",
  "Microsoft.NET.Sdk.WindowsDesktop",
  "Microsoft.WebApplication.targets",
]);

const FRAMEWORK_ASSEMBLIES = new Set([
  "mscorlib",
  "System",
  "System.Core",
  "System.Data",
  "System.Data.DataSetExtensions",
  "System.Drawing",
  "System.EnterpriseServices",
  "System.Net.Http",
  "System.Web",
  "System.Web.Abstractions",
  "System.Web.ApplicationServices",
  "System.Web.DynamicData",
  "System.Web.Entity",
  "System.Web.Extensions",
  "System.Web.Routing",
  "System.Web.Services",
  "System.Xml",
  "System.Xml.Linq",
  "System.ComponentModel.DataAnnotations",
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

const SOURCE_EXTENSIONS = new Set([".cs", ".vb", ".config", ".sql", ".razor", ".cshtml", ".aspx", ".ascx"]);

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

function classifyFrameworkFamily(
  tfm: string,
): "net_framework" | "net_core" | "net_modern" | "unknown" {
  const norm = tfm.trim().toLowerCase();
  if (!norm) return "unknown";
  if (norm.startsWith("netcoreapp")) return "net_core";
  if (/^net(5|6|7|8|9|10|11)\.0/.test(norm)) return "net_modern";
  if (/^net[1-4]\d*/.test(norm)) return "net_framework";
  return "unknown";
}

function resolveRelativeProjPath(fromProjPath: string, refPath: string): string {
  const normalizedRef = refPath.replace(/\\/g, "/");
  const baseDir = path.posix.dirname(fromProjPath);
  return path.posix.normalize(baseDir === "." ? normalizedRef : `${baseDir}/${normalizedRef}`);
}

export function buildDependencyGraph(projects: ProjectInventory[]): DependencyGraph {
  const nodes: DependencyNode[] = projects.map((p) => ({
    id: p.path,
    name: p.name,
    app_model: p.app_model,
    target_framework: p.target_framework || "(unknown)",
    sdk_style: p.sdk_style,
    package_count: p.packages.length,
  }));

  const projPathByLower = new Map(projects.map((p) => [p.path.toLowerCase(), p.path]));
  const edges: DependencyEdge[] = [];
  const adj = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();

  for (const p of projects) {
    adj.set(p.path, new Set());
    inDegree.set(p.path, 0);
  }

  for (const p of projects) {
    const resolved: string[] = [];
    for (const rawRef of p.project_references) {
      const targetNorm = resolveRelativeProjPath(p.path, rawRef);
      const canonicalTarget = projPathByLower.get(targetNorm.toLowerCase()) ?? targetNorm;
      resolved.push(canonicalTarget);
      edges.push({
        from: p.path,
        to: canonicalTarget,
        kind: "project_reference",
        detail: rawRef,
      });
      // For bottom-up migration order, dependencies (canonicalTarget) must precede dependents (p.path)
      if (adj.has(canonicalTarget) && !adj.get(canonicalTarget)!.has(p.path)) {
        adj.get(canonicalTarget)!.add(p.path);
        inDegree.set(p.path, (inDegree.get(p.path) ?? 0) + 1);
      }
    }
    p.resolved_project_references = resolved;

    for (const pkg of p.packages) {
      edges.push({
        from: p.path,
        to: `nuget:${pkg.name}`,
        kind: "package",
        detail: pkg.version,
      });
    }
  }

  // Kahn's algorithm for bottom-up topological migration order
  const queue = Array.from(inDegree.entries())
    .filter(([, deg]) => deg === 0)
    .map(([id]) => id)
    .sort();
  const topologicalOrder: string[] = [];

  while (queue.length > 0) {
    const curr = queue.shift()!;
    topologicalOrder.push(curr);
    for (const dep of Array.from(adj.get(curr) ?? []).sort()) {
      const next = (inDegree.get(dep) ?? 0) - 1;
      inDegree.set(dep, next);
      if (next === 0) queue.push(dep);
    }
  }

  const cycles: string[][] = [];
  const remaining = projects
    .map((p) => p.path)
    .filter((p) => !topologicalOrder.includes(p));
  if (remaining.length > 0) {
    cycles.push(remaining);
    topologicalOrder.push(...remaining);
  }

  return {
    nodes,
    edges,
    topological_order: topologicalOrder,
    cycles,
  };
}

export function assessSourceTree(tree: FileTree): SourceAssessment {
  const allPaths = Array.from(tree.keys()).sort();
  const projectPaths = allPaths.filter(
    (p) => p.toLowerCase().endsWith(".csproj") && !isIgnoredPath(p),
  );
  const vbProjPaths = allPaths.filter(
    (p) => p.toLowerCase().endsWith(".vbproj") && !isIgnoredPath(p),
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
  const efUsage = /\b(DbContext|EntityFramework|Microsoft\.EntityFrameworkCore|DbModelBuilder|ObjectContext)\b/.test(
    sourceText,
  );

  const projects = projectPaths.map((p) => inspectProject(p, tree));
  const dependencyGraph = buildDependencyGraph(projects);
  const architecture = detectArchitecture(allPaths, sourceText, projects, dependencyGraph);
  const detectedModels = Array.from(new Set(projects.map((p) => p.app_model))).sort();
  const sourceFrameworks = Array.from(
    new Set(
      projects
        .flatMap((p) => (p.target_frameworks?.length ? p.target_frameworks : [p.target_framework]))
        .filter(Boolean),
    ),
  ).sort();

  const blockers: Finding[] = [];
  const warnings: Finding[] = [];

  if (vbProjPaths.length > 0) {
    for (const vb of vbProjPaths) {
      blockers.push({
        code: "LANG001",
        message: "VB.NET project (.vbproj) requires specialist migration; automated engine targets C# projects.",
        path: vb,
      });
    }
  }

  if (projects.length === 0) {
    blockers.push({
      code: "SRC001",
      message: "No supported C# (.csproj) project files were found in the uploaded source.",
      path: ".",
    });
  }

  if (dependencyGraph.cycles.length > 0) {
    warnings.push({
      code: "DEP001",
      message: `Circular project reference detected: ${dependencyGraph.cycles[0].join(" -> ")}`,
      path: ".",
    });
  }

  for (const project of projects) {
    if (project.target_framework && !isSupportedSourceFramework(project.target_framework)) {
      warnings.push({
        code: "TFM001",
        message: `Source TargetFramework '${project.target_framework}' is outside standard .NET Framework 3.x/4.x, .NET Core 1-3.x, or .NET 5-9 candidates.`,
        path: project.path,
      });
    }
    if (project.target_framework === "net35" || project.target_framework === "net30") {
      warnings.push({
        code: "TFM002",
        message: `.NET Framework ${project.target_framework} uses legacy BCL/LINQ patterns; verify target runtime behavior closely.`,
        path: project.path,
      });
    }
    for (const comRef of project.com_references) {
      blockers.push({
        code: "REF001",
        message: `COM reference requires specialist migration: ${comRef}`,
        path: project.path,
      });
    }
    for (const binary of project.loose_binaries) {
      if (isKnownWebBinaryReplacedBySdk(binary)) continue;
      blockers.push({
        code: "REF002",
        message: `Loose binary requires a compatible NuGet package or vendor build: ${binary}`,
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
    if (project.app_model === "aspnet_web_forms") {
      blockers.push({
        code: "APP001",
        message:
          "ASP.NET Web Forms (.aspx / ViewState / Server Controls) is unsupported for automated conversion and requires a Blazor or Razor Pages rewrite.",
        path: project.path,
      });
    }
    if (project.app_model === "wcf") {
      blockers.push({
        code: "APP002",
        message:
          "WCF Server (System.ServiceModel) requires specialist migration to CoreWCF, gRPC, or REST endpoints.",
        path: project.path,
      });
    }
    if (project.app_model === "aspnet_mvc" || project.app_model === "aspnet_web_api") {
      warnings.push({
        code: "WEB002",
        message: `${project.app_model} conversion scaffolds ASP.NET Core Program.cs, routing, controllers, configuration, and wwwroot static assets. Runtime/session/auth parity must be human-reviewed.`,
        path: project.path,
      });
    }
  }

  if (efUsage) {
    warnings.push({
      code: "EF001",
      message: "Entity Framework usage detected. EF6-to-EF Core behavioral and LINQ translation review is required.",
      path: ".",
    });
  }
  if (sqlUsage) {
    warnings.push({
      code: "SQL001",
      message: "SQL Server usage detected. No automatic production DB writes are ever issued; validate on a cloned DB.",
      path: ".",
    });
  }
  if (businessLogicFindings.length > 0) {
    warnings.push({
      code: "BIZ001",
      message:
        "Domain/business-logic keywords identified. Behavioral equivalence requires dedicated integration tests and human sign-off.",
      path: ".",
    });
  }

  const automation = aggregateAutomation(detectedModels);
  let action = "Source is outside the supported automation boundary.";
  if (automation === "automated") {
    action =
      detectedModels.some((m) => m === "aspnet_mvc" || m === "aspnet_web_api")
        ? "Run automated ASP.NET Core conversion + compiler verification, then complete human runtime/auth/DB review."
        : "Run deterministic conversion and compiler-backed validation.";
  } else if (automation === "assessment_only") {
    action = "Produce a specialist-reviewed migration plan; do not claim automated completion.";
  } else if (automation === "specialist") {
    action = "Route to a specialist migration track (CoreWCF / UI rewrite).";
  }

  return {
    projects,
    source_files: sourcePaths.length,
    solution_files: solutionPaths,
    detected_app_models: detectedModels,
    source_frameworks: sourceFrameworks,
    dependency_graph: dependencyGraph,
    architecture,
    sql_usage: sqlUsage,
    entity_framework_usage: efUsage,
    blockers,
    warnings,
    automation_level: automation,
    recommended_action: action,
    business_logic_findings: businessLogicFindings,
  };
}

export function detectArchitecture(
  allPaths: string[],
  sourceText: string,
  projects: ProjectInventory[],
  dependencyGraph: DependencyGraph,
): ArchitectureReport {
  const lowerPaths = allPaths.map((p) => p.toLowerCase());
  const projectNames = projects.map((p) => p.name.toLowerCase());
  const patterns: ArchitecturePatternMatch[] = [];

  const hasLayer = (re: RegExp) =>
    projectNames.some((n) => re.test(n)) || lowerPaths.some((p) => re.test(p));

  const hasDomain = hasLayer(/(?:^|\b|\.)(domain|core|entities)(?:\b|\.|$)/);
  const hasApp = hasLayer(/(?:^|\b|\.)(application|usecases)(?:\b|\.|$)/);
  const hasInfra = hasLayer(/(?:^|\b|\.)(infrastructure|persistence|data)(?:\b|\.|$)/);
  const hasApiOrWeb = projects.some((p) =>
    ["aspnet_mvc", "aspnet_web_api", "aspnet_core", "razor_pages"].includes(p.app_model),
  );

  if (/\bController\b|Controllers\//i.test(sourceText + "\n" + allPaths.join("\n"))) {
    patterns.push({
      pattern: "MVC Pattern",
      confidence: "high",
      evidence: ["Controllers/Views or ControllerBase classes detected"],
    });
  }
  if (/\bI[A-Z]\w*Repository\b|Repositories\//i.test(sourceText + "\n" + allPaths.join("\n"))) {
    patterns.push({
      pattern: "Repository Pattern",
      confidence: "high",
      evidence: ["Repository interfaces/classes or Repositories/ folder detected"],
    });
  }
  if (/\bIUnitOfWork\b|\bUnitOfWork\b/i.test(sourceText)) {
    patterns.push({
      pattern: "Unit of Work",
      confidence: "high",
      evidence: ["UnitOfWork / IUnitOfWork symbol detected"],
    });
  }
  if (/\bMediatR\b|\bIRequestHandler\b|\bCommandHandler\b|\bQueryHandler\b/i.test(sourceText)) {
    patterns.push({
      pattern: "CQRS",
      confidence: "high",
      evidence: ["CQRS Command/Query handlers or MediatR interfaces detected"],
    });
  }
  if (/\bIServiceCollection\b|\bAddScoped\b|\bAddTransient\b|\bAddSingleton\b|\bUnityContainer\b|\bAutofac\b|\bNinject\b/i.test(sourceText)) {
    patterns.push({
      pattern: "Dependency Injection",
      confidence: "high",
      evidence: ["DI container registration or IServiceCollection detected"],
    });
  }
  if (/\b[A-Z]\w*Factory\b|\bCreateInstance\b/i.test(sourceText)) {
    patterns.push({
      pattern: "Factory Pattern",
      confidence: "medium",
      evidence: ["Factory classes/methods detected"],
    });
  }
  if (/\bI[A-Z]\w*Service\b|Services\//i.test(sourceText + "\n" + allPaths.join("\n"))) {
    patterns.push({
      pattern: "Service Layer Pattern",
      confidence: "high",
      evidence: ["Service interfaces/implementations or Services/ folder detected"],
    });
  }

  let primaryStyle: ArchitectureReport["primary_style"] = "Class Library / Package";
  const hasProjectEdges = dependencyGraph.edges.some((e) => e.kind === "project_reference");
  if (hasDomain && hasApp && hasInfra) {
    primaryStyle = "Clean Architecture";
  } else if (hasDomain && hasInfra && projects.length >= 2) {
    primaryStyle = "Onion Architecture";
  } else if (projects.length >= 2 && hasProjectEdges) {
    primaryStyle = "Layered (N-Tier)";
  } else if (hasApiOrWeb && patterns.some((p) => p.pattern === "Service Layer Pattern" || p.pattern === "Repository Pattern")) {
    primaryStyle = "Modular Monolith";
  } else if (hasApiOrWeb) {
    primaryStyle = "Monolithic MVC / Web";
  }

  const layers = Array.from(
    new Set(
      [
        hasDomain && "Domain / Core",
        hasApp && "Application",
        hasInfra && "Infrastructure / Data",
        hasApiOrWeb && "Presentation / Web",
        projects.some((p) => p.app_model === "class_library") && "Shared Libraries",
      ].filter(Boolean) as string[],
    ),
  );

  const boundaries = Array.from(
    new Set(
      projects.map((p) => `${p.name} (${p.app_model}, ${p.target_framework || "legacy"})`),
    ),
  );

  const preservationRules = [
    `Preserve ${primaryStyle} project and namespace boundaries.`,
    "Do not merge existing multi-project layers or alter public service/repository contracts.",
    "Preserve database schema and avoid destructive migrations.",
  ];

  return {
    primary_style: primaryStyle,
    detected_patterns: patterns,
    layers,
    domain_boundaries: boundaries,
    preservation_rules: preservationRules,
  };
}

function isKnownWebBinaryReplacedBySdk(hintPath: string): boolean {
  const lower = hintPath.toLowerCase();
  return (
    lower.includes("packages/") &&
    (lower.includes("microsoft.aspnet.") ||
      lower.includes("microsoft.web.infrastructure") ||
      lower.includes("microsoft.owin") ||
      lower.includes("microsoft.codedom.providers") ||
      lower.includes("webgrease") ||
      lower.includes("antlr") ||
      lower.includes("newtonsoft.json") ||
      lower.includes("entityframework"))
  );
}

function inspectProject(projPath: string, tree: FileTree): ProjectInventory {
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
  const multiTfms = (properties.TargetFrameworks || "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  const targetFramework =
    properties.TargetFramework ||
    multiTfms[0] ||
    legacyTfm(properties.TargetFrameworkVersion || "");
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
  const inDir = (rel: string) =>
    projDir === "." ? true : rel.startsWith(`${projDir}/`);
  const dirFiles = Array.from(tree.keys()).filter((k) => inDir(k) && !isIgnoredPath(k));
  const hasRelFile = (name: string) =>
    tree.has(projDir === "." ? name : `${projDir}/${name}`);

  const pkgConfigPath = projDir === "." ? "packages.config" : `${projDir}/packages.config`;
  const pkgConfigBuf = tree.get(pkgConfigPath);
  if (pkgConfigBuf) {
    for (const pkg of parsePackagesConfig(readTreeText(pkgConfigBuf))) {
      if (!packages.has(pkg.name)) {
        packages.set(pkg.name, pkg);
      }
    }
  }

  // Per-project SQL/EF/Auth/Razor/Static asset inspection
  const projCsText = dirFiles
    .filter((f) => f.toLowerCase().endsWith(".cs"))
    .map((f) => readTreeText(tree.get(f)!))
    .join("\n");
  const projSql = /\b(SqlConnection|SqlCommand|Dapper|FromSql|ExecuteSqlRaw|SqlDataAdapter)\b/.test(
    projCsText,
  );
  const projEf =
    /\b(DbContext|EntityFramework|Microsoft\.EntityFrameworkCore|DbModelBuilder|ObjectContext)\b/.test(
      projCsText,
    ) ||
    packages.has("EntityFramework") ||
    Array.from(packages.keys()).some((k) => k.startsWith("Microsoft.EntityFrameworkCore"));

  const authPatterns: string[] = [];
  if (/\bFormsAuthentication\b/.test(projCsText) || /authentication\s+mode\s*=\s*"Forms"/i.test(rawXml)) {
    authPatterns.push("FormsAuthentication");
  }
  if (/\bSession\[|HttpContext\.Current\.Session\b/.test(projCsText)) {
    authPatterns.push("HttpSessionState");
  }
  if (/\[Authorize\b|\[AllowAnonymous\b/.test(projCsText)) {
    authPatterns.push("AuthorizeAttribute");
  }
  if (/\bOwin|UseCookieAuthentication|IAppBuilder\b/.test(projCsText)) {
    authPatterns.push("OWIN");
  }

  const razorViews = dirFiles.filter((f) => f.toLowerCase().endsWith(".cshtml"));
  const staticAssets = dirFiles.filter((f) => {
    const rel = projDir === "." ? f : f.slice(projDir.length + 1);
    return /^(Content|Scripts|wwwroot|fonts|images|assets)\//i.test(rel);
  });

  const appModel = detectAppModel(projPath, tree, rawXml, properties, assemblyReferences, outputType);

  return {
    path: projPath,
    name: path.posix.basename(projPath, path.posix.extname(projPath)),
    target_framework: targetFramework,
    target_frameworks: multiTfms.length > 0 ? multiTfms : targetFramework ? [targetFramework] : [],
    framework_family: classifyFrameworkFamily(targetFramework),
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
    sql_usage: projSql,
    entity_framework_usage: projEf,
    has_global_asax: hasRelFile("Global.asax") || hasRelFile("Global.asax.cs"),
    has_web_config: hasRelFile("Web.config") || hasRelFile("web.config"),
    has_app_config: hasRelFile("App.config") || hasRelFile("app.config"),
    has_startup: hasRelFile("Startup.cs"),
    has_program_cs: hasRelFile("Program.cs"),
    auth_patterns: authPatterns,
    razor_views: razorViews,
    static_assets: staticAssets,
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
  const dirFiles = Array.from(tree.keys()).filter((k) =>
    (projDir === "." ? true : k.startsWith(`${projDir}/`)) && !isIgnoredPath(k),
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
  if (dirFiles.some((f) => /\.(aspx|ascx|master)$/i.test(f))) {
    return "aspnet_web_forms";
  }
  if (hasFile("Global.asax") || hasFile("Web.config") || hasFile("Global.asax.cs")) {
    if (
      projectXml.includes("System.Web.Mvc") ||
      projectXml.includes("Microsoft.AspNet.Mvc") ||
      dirFiles.some((f) => /Controllers\/.*Controller\.cs$/i.test(f))
    ) {
      return "aspnet_mvc";
    }
    if (
      projectXml.includes("System.Web.Http") ||
      projectXml.includes("Microsoft.AspNet.WebApi") ||
      hasFile("App_Start/WebApiConfig.cs")
    ) {
      return "aspnet_web_api";
    }
    if (projectXml.includes("System.Web")) {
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
  if (outputType.toLowerCase() === "exe") {
    return "console";
  }
  return "class_library";
}

function aggregateAutomation(models: string[]): AutomationLevel {
  if (models.length === 0) return "unsupported";
  // Restrictive aggregation: a solution is only automated if all detected project models support automation.
  const order: AutomationLevel[] = ["unsupported", "specialist", "assessment_only", "automated"];
  let lowest: AutomationLevel = "automated";
  for (const model of models) {
    const level: AutomationLevel = SUPPORT_MATRIX[model] ?? "unsupported";
    if (order.indexOf(level) < order.indexOf(lowest)) {
      lowest = level;
    }
  }
  return lowest;
}

function legacyTfm(version: string): string {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(version.trim());
  if (!m) return "";
  return `net${m[1]}${m[2]}${m[3] ?? ""}`;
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
