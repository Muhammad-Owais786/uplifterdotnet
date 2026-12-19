import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import type { ChangeManifestEntry, ProjectInventory } from "../domain/types.js";
import type { CompatibilityCatalog } from "./compatibility.js";
import { transformCSharpSyntaxAware, transformRazorView } from "./csharpAst.js";
import type { FileTree } from "./sourceTree.js";

const PRESERVED_PROPERTIES = [
  "AllowUnsafeBlocks",
  "ApplicationIcon",
  "AssemblyName",
  "DefineConstants",
  "Deterministic",
  "DocumentationFile",
  "GenerateAssemblyInfo",
  "GenerateDocumentationFile",
  "ImplicitUsings",
  "LangVersion",
  "NoWarn",
  "Nullable",
  "PlatformTarget",
  "RootNamespace",
  "StartupObject",
  "TreatWarningsAsErrors",
  "WarningsAsErrors",
];

const FRAMEWORK_REFERENCES = new Set([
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
  "System.Web.Mvc",
  "System.Web.Http",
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

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
  isArray: (name) => ["PropertyGroup", "add"].includes(name),
});

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isWebAppModel(appModel: string): boolean {
  return (
    appModel === "aspnet_mvc" ||
    appModel === "aspnet_web_api" ||
    appModel === "aspnet_core" ||
    appModel === "razor_pages"
  );
}

export interface ProjectConversionResult {
  warnings: string[];
  changes: ChangeManifestEntry[];
}

export class ProjectConverter {
  constructor(private readonly catalog: CompatibilityCatalog) {}

  convertProject(
    tree: FileTree,
    inventory: ProjectInventory,
    targetFramework: string,
    requiredPackages: string[],
  ): string[] {
    return this.convertProjectWithManifest(tree, inventory, targetFramework, requiredPackages).warnings;
  }

  convertProjectWithManifest(
    tree: FileTree,
    inventory: ProjectInventory,
    targetFramework: string,
    requiredPackages: string[],
  ): ProjectConversionResult {
    const supportedModels = new Set([
      "class_library",
      "console",
      "aspnet_mvc",
      "aspnet_web_api",
      "aspnet_core",
      "razor_pages",
    ]);
    if (!supportedModels.has(inventory.app_model)) {
      throw new Error(
        `Automated conversion is not supported for app model '${inventory.app_model}': ${inventory.path}`,
      );
    }

    const raw = tree.get(inventory.path)?.toString("utf-8") ?? "";
    const parsed = xmlParser.parse(raw);
    const props: Record<string, string> = {};
    const groups: any[] = Array.isArray(parsed?.Project?.PropertyGroup)
      ? parsed.Project.PropertyGroup
      : [];
    for (const group of groups) {
      if (!group || typeof group !== "object") continue;
      for (const [k, v] of Object.entries(group)) {
        if (
          !k.startsWith("@_") &&
          (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
        ) {
          props[k] = String(v).trim();
        }
      }
    }

    const warnings: string[] = [];
    const changes: ChangeManifestEntry[] = [];
    const projDir = path.posix.dirname(inventory.path);
    const prefix = projDir === "." ? "" : `${projDir}/`;
    const relPath = (name: string) => (projDir === "." ? name : `${projDir}/${name}`);

    // Run syntax-aware C# transformation across project source files first so we collect extra discovered packages
    const discoveredPackages = new Set<string>(requiredPackages);
    const astTransforms: string[] = [];
    for (const filePath of Array.from(tree.keys()).sort()) {
      if (prefix && !filePath.startsWith(prefix)) continue;
      if (!filePath.toLowerCase().endsWith(".cs")) continue;
      const original = tree.get(filePath)!.toString("utf-8");
      const res = transformCSharpSyntaxAware(original, inventory.app_model, filePath);
      for (const p of res.requiredPackages) discoveredPackages.add(p);
      for (const w of res.warnings) warnings.push(w);
      if (res.changed) {
        tree.set(filePath, Buffer.from(res.code, "utf-8"));
        astTransforms.push(...res.appliedTransforms);
        changes.push({
          path: filePath,
          change_type: "modified",
          category: "csharp_ast",
          summary: `Syntax-aware C# migration (${res.appliedTransforms.length} transform(s))`,
          applied_transforms: res.appliedTransforms,
        });
      }
    }

    const webApp = isWebAppModel(inventory.app_model);
    const sdkAttr = webApp ? "Microsoft.NET.Sdk.Web" : "Microsoft.NET.Sdk";

    const lines: string[] = [`<Project Sdk="${sdkAttr}">`, "  <PropertyGroup>"];
    lines.push(`    <TargetFramework>${escapeXml(targetFramework)}</TargetFramework>`);

    for (const name of PRESERVED_PROPERTIES) {
      if (props[name] !== undefined) {
        lines.push(`    <${name}>${escapeXml(props[name])}</${name}>`);
      }
    }
    if (!webApp) {
      const outputType = props.OutputType || "Library";
      lines.push(`    <OutputType>${escapeXml(outputType)}</OutputType>`);
    } else {
      if (props.ImplicitUsings === undefined) lines.push("    <ImplicitUsings>enable</ImplicitUsings>");
      if (props.Nullable === undefined) lines.push("    <Nullable>enable</Nullable>");
    }

    const assemblyInfoPath = relPath("Properties/AssemblyInfo.cs");
    if (tree.has(assemblyInfoPath) && props.GenerateAssemblyInfo === undefined) {
      lines.push("    <GenerateAssemblyInfo>false</GenerateAssemblyInfo>");
      warnings.push("Existing AssemblyInfo.cs preserved; GenerateAssemblyInfo disabled.");
    }
    lines.push("  </PropertyGroup>");

    const itemLines: string[] = [];
    const pkgSet = new Set<string>(inventory.packages.map((p) => p.name));
    for (const req of discoveredPackages) {
      pkgSet.add(req);
    }
    if (inventory.entity_framework_usage && pkgSet.has("EntityFramework")) {
      pkgSet.add("Microsoft.EntityFrameworkCore");
      pkgSet.add("Microsoft.EntityFrameworkCore.SqlServer");
    }

    const sortedPackages = Array.from(pkgSet).sort((a, b) =>
      a.toLowerCase().localeCompare(b.toLowerCase()),
    );

    const addedPkgs = new Set<string>();
    const csprojTransforms: string[] = [`Set TargetFramework=${targetFramework}`, `Sdk=${sdkAttr}`];
    for (const pkgName of sortedPackages) {
      const rec = this.catalog.recommend(pkgName, targetFramework);
      if (rec.action === "remove") {
        warnings.push(`Legacy package ${pkgName} removed (superseded by ${sdkAttr}).`);
        csprojTransforms.push(`Removed legacy package ${pkgName}`);
        continue;
      }
      if (rec.action === "replace" && rec.replacement) {
        const repRec = this.catalog.recommend(rec.replacement, targetFramework);
        const repVer = repRec.recommended_version ?? "10.0.0";
        if (!addedPkgs.has(rec.replacement)) {
          itemLines.push(
            `    <PackageReference Include="${escapeXml(rec.replacement)}" Version="${escapeXml(repVer)}" />`,
          );
          addedPkgs.add(rec.replacement);
        }
        warnings.push(`Package ${pkgName} replaced with ${rec.replacement} (${repVer}).`);
        csprojTransforms.push(`Replaced ${pkgName} -> ${rec.replacement} ${repVer}`);
        continue;
      }
      let version = rec.recommended_version ?? "";
      if (!version) {
        const existing = inventory.packages.find((p) => p.name === pkgName);
        version = existing?.version ?? "";
      }
      if (!version) {
        warnings.push(`Package ${pkgName} has no catalog version and was skipped.`);
        continue;
      }
      const includeName = rec.name || pkgName;
      if (addedPkgs.has(includeName)) continue;
      addedPkgs.add(includeName);
      if (rec.supported === false) {
        warnings.push(`Package ${pkgName} is not catalog-confirmed for ${targetFramework}.`);
      }
      itemLines.push(
        `    <PackageReference Include="${escapeXml(includeName)}" Version="${escapeXml(version)}" />`,
      );
    }

    for (const ref of inventory.project_references) {
      itemLines.push(`    <ProjectReference Include="${escapeXml(ref)}" />`);
    }

    for (const ref of inventory.assembly_references) {
      if (FRAMEWORK_REFERENCES.has(ref)) continue;
      if (ref.startsWith("System.Web.") || ref.startsWith("Microsoft.Web.")) continue;
      itemLines.push(`    <Reference Include="${escapeXml(ref)}" />`);
      warnings.push(
        `Assembly reference ${ref} preserved; verify NuGet PackageReference availability on ${targetFramework}.`,
      );
    }

    if (itemLines.length > 0) {
      lines.push("  <ItemGroup>");
      lines.push(...itemLines);
      lines.push("  </ItemGroup>");
    }

    for (const imp of inventory.custom_imports) {
      lines.push(`  <Import Project="${escapeXml(imp)}" />`);
      warnings.push(`Custom MSBuild import preserved for review: ${imp}`);
    }

    lines.push("</Project>");
    tree.set(inventory.path, Buffer.from(lines.join("\n") + "\n", "utf-8"));
    changes.push({
      path: inventory.path,
      change_type: "modified",
      category: "csproj",
      summary: `Converted to SDK-style ${sdkAttr} (${targetFramework})`,
      applied_transforms: csprojTransforms,
    });

    const pkgConfigPath = relPath("packages.config");
    if (tree.has(pkgConfigPath)) {
      tree.delete(pkgConfigPath);
      warnings.push("packages.config converted to PackageReference entries.");
      changes.push({
        path: pkgConfigPath,
        change_type: "removed",
        category: "config",
        summary: "Migrated legacy packages.config into SDK-style PackageReference items",
        applied_transforms: ["packages.config -> PackageReference"],
      });
    }

    if (inventory.app_model === "aspnet_mvc" || inventory.app_model === "aspnet_web_api") {
      const webRes = this.convertLegacyAspNetApp(tree, inventory, projDir, relPath);
      warnings.push(...webRes.warnings);
      changes.push(...webRes.changes);
    } else if (
      (inventory.app_model === "aspnet_core" || inventory.app_model === "razor_pages") &&
      tree.has(relPath("Startup.cs"))
    ) {
      const startupRes = upgradeLegacyNetCoreStartup(tree, relPath, inventory);
      warnings.push(...startupRes.warnings);
      changes.push(...startupRes.changes);
    }

    return { warnings, changes };
  }

  private convertLegacyAspNetApp(
    tree: FileTree,
    inventory: ProjectInventory,
    projDir: string,
    relPath: (name: string) => string,
  ): ProjectConversionResult {
    const warnings: string[] = [];
    const changes: ChangeManifestEntry[] = [];

    // 1. Convert Web.config -> appsettings.json
    const webConfigKey = tree.has(relPath("Web.config"))
      ? relPath("Web.config")
      : tree.has(relPath("web.config"))
        ? relPath("web.config")
        : null;
    if (webConfigKey && !tree.has(relPath("appsettings.json"))) {
      const appSettingsObj = convertWebConfigToAppSettings(
        tree.get(webConfigKey)!.toString("utf-8"),
      );
      tree.set(
        relPath("appsettings.json"),
        Buffer.from(JSON.stringify(appSettingsObj, null, 2) + "\n", "utf-8"),
      );
      warnings.push("Converted Web.config appSettings & connectionStrings to appsettings.json.");
      changes.push({
        path: relPath("appsettings.json"),
        change_type: "created",
        category: "config",
        summary: "Extracted Web.config appSettings and connectionStrings into appsettings.json",
        applied_transforms: ["Web.config -> appsettings.json"],
      });
    }

    // 2. Move Content/ and Scripts/ into wwwroot/
    const prefix = projDir === "." ? "" : `${projDir}/`;
    const moves: Array<[string, string]> = [];
    for (const filePath of Array.from(tree.keys())) {
      if (prefix && !filePath.startsWith(prefix)) continue;
      const localPath = prefix ? filePath.slice(prefix.length) : filePath;
      if (/^(Content|Scripts|fonts|images)\//i.test(localPath)) {
        moves.push([filePath, relPath(`wwwroot/${localPath}`)]);
      }
    }
    for (const [fromPath, toPath] of moves) {
      const buf = tree.get(fromPath);
      if (buf && !tree.has(toPath)) {
        tree.set(toPath, buf);
        tree.delete(fromPath);
        changes.push({
          path: toPath,
          change_type: "relocated",
          category: "static_asset",
          summary: `Relocated static asset from ${fromPath} to ${toPath}`,
          applied_transforms: [`${fromPath} -> ${toPath}`],
        });
      }
    }
    if (moves.length > 0) {
      warnings.push(`Relocated ${moves.length} static asset(s) from Content/Scripts to wwwroot/.`);
    }

    // 3. Remove legacy IIS/System.Web startup & routing boilerplate
    const legacyBoilerplate = [
      "Global.asax",
      "Global.asax.cs",
      "App_Start/RouteConfig.cs",
      "App_Start/WebApiConfig.cs",
      "App_Start/FilterConfig.cs",
      "App_Start/BundleConfig.cs",
      "Views/Web.config",
      "Views/web.config",
    ];
    for (const item of legacyBoilerplate) {
      const full = relPath(item);
      if (tree.has(full)) {
        tree.delete(full);
        warnings.push(`Removed legacy System.Web artifact: ${item}`);
        changes.push({
          path: full,
          change_type: "removed",
          category: "startup",
          summary: `Removed legacy System.Web boilerplate ${item} (superseded by Program.cs)`,
          applied_transforms: [`Removed ${item}`],
        });
      }
    }

    // 4. Scaffold Program.cs if missing
    if (!tree.has(relPath("Program.cs"))) {
      const programCode = buildAspNetCoreProgramCs(inventory);
      tree.set(relPath("Program.cs"), Buffer.from(programCode, "utf-8"));
      warnings.push("Generated ASP.NET Core minimal hosting Program.cs.");
      changes.push({
        path: relPath("Program.cs"),
        change_type: "created",
        category: "startup",
        summary: "Generated .NET 10 WebApplication minimal hosting Program.cs preserving routing, auth, session, and DI hooks",
        applied_transforms: ["Scaffold Program.cs"],
      });
    }

    // 5. Transform Razor .cshtml views (Bundles, System.Web.Mvc usings, partial warnings)
    for (const filePath of Array.from(tree.keys()).sort()) {
      if (prefix && !filePath.startsWith(prefix)) continue;
      if (!filePath.toLowerCase().endsWith(".cshtml")) continue;
      const original = tree.get(filePath)!.toString("utf-8");
      const rRes = transformRazorView(original, filePath);
      warnings.push(...rRes.warnings);
      if (rRes.changed) {
        tree.set(filePath, Buffer.from(rRes.content, "utf-8"));
        changes.push({
          path: filePath,
          change_type: "modified",
          category: "razor",
          summary: `Updated Razor view (${rRes.appliedTransforms.length} transform(s))`,
          applied_transforms: rRes.appliedTransforms,
        });
      }
    }

    // 6. Add _ViewImports.cshtml if Razor views exist and _ViewImports.cshtml is absent
    if (
      inventory.app_model === "aspnet_mvc" &&
      (inventory.razor_views?.length ?? 0) > 0 &&
      !tree.has(relPath("Views/_ViewImports.cshtml"))
    ) {
      const rootNs = inventory.name.replace(/[^A-Za-z0-9_]/g, "_");
      tree.set(
        relPath("Views/_ViewImports.cshtml"),
        Buffer.from(`@using ${rootNs}\n@addTagHelper *, Microsoft.AspNetCore.Mvc.TagHelpers\n`, "utf-8"),
      );
      changes.push({
        path: relPath("Views/_ViewImports.cshtml"),
        change_type: "created",
        category: "razor",
        summary: "Added ASP.NET Core MVC TagHelper imports",
        applied_transforms: ["Created Views/_ViewImports.cshtml"],
      });
    }

    return { warnings, changes };
  }
}

function upgradeLegacyNetCoreStartup(
  tree: FileTree,
  relPath: (name: string) => string,
  inventory: ProjectInventory,
): ProjectConversionResult {
  const warnings: string[] = [];
  const changes: ChangeManifestEntry[] = [];
  const programPath = relPath("Program.cs");
  const startupPath = relPath("Startup.cs");
  const progRaw = tree.get(programPath)?.toString("utf-8") || "";
  const startupRaw = tree.get(startupPath)?.toString("utf-8") || "";

  if (progRaw.includes("CreateHostBuilder") || progRaw.includes("WebHost.CreateDefaultBuilder") || startupRaw.includes("UseMvc")) {
    const updatedStartup = startupRaw
      .replace(/app\.UseMvc\s*\([^)]*\)\s*;/g, "app.UseRouting();\n            app.UseEndpoints(endpoints => endpoints.MapDefaultControllerRoute());")
      .replace(/services\.AddMvc\s*\(\s*\)/g, "services.AddControllersWithViews()");
    if (updatedStartup !== startupRaw) {
      tree.set(startupPath, Buffer.from(updatedStartup, "utf-8"));
      warnings.push(`${startupPath}: Updated legacy AddMvc/UseMvc to ASP.NET Core endpoint routing while preserving Startup structure.`);
      changes.push({
        path: startupPath,
        change_type: "modified",
        category: "startup",
        summary: "Upgraded Startup.cs AddMvc/UseMvc calls for .NET 10 compatibility",
        applied_transforms: ["AddMvc -> AddControllersWithViews", "UseMvc -> UseRouting + MapDefaultControllerRoute"],
      });
    }
  }
  if (inventory.app_model === "aspnet_core" && progRaw.includes("UseStartup<Startup>()")) {
    warnings.push(`${programPath}: Uses Generic Host + Startup.cs; supported in .NET 10 (optional refactor to WebApplication.CreateBuilder).`);
  }
  return { warnings, changes };
}

function convertWebConfigToAppSettings(webConfigXml: string): Record<string, unknown> {
  const result: Record<string, unknown> = {
    Logging: {
      LogLevel: {
        Default: "Information",
        "Microsoft.AspNetCore": "Warning",
      },
    },
    AllowedHosts: "*",
  };
  try {
    const parsed = xmlParser.parse(webConfigXml);
    const config = parsed?.configuration ?? {};
    const appSettingsAdd: any[] = config?.appSettings?.add ?? [];
    if (appSettingsAdd.length > 0) {
      const map: Record<string, string> = {};
      for (const item of appSettingsAdd) {
        const k = String(item["@_key"] || "");
        const v = String(item["@_value"] || "");
        if (k && !k.startsWith("webpages:") && !k.startsWith("ClientValidation") && !k.startsWith("Unobtrusive")) {
          map[k] = v;
        }
      }
      if (Object.keys(map).length > 0) {
        result.AppSettings = map;
      }
    }

    const connAdd: any[] = config?.connectionStrings?.add ?? [];
    if (connAdd.length > 0) {
      const conns: Record<string, string> = {};
      for (const item of connAdd) {
        const name = String(item["@_name"] || "");
        const connStr = String(item["@_connectionString"] || "");
        if (name && connStr) {
          conns[name] = connStr;
        }
      }
      if (Object.keys(conns).length > 0) {
        result.ConnectionStrings = conns;
      }
    }
  } catch {
    // Return minimal valid appsettings.json if Web.config is malformed
  }
  return result;
}

function buildAspNetCoreProgramCs(inventory: ProjectInventory): string {
  const isMvc = inventory.app_model === "aspnet_mvc";
  const usesSession = inventory.auth_patterns?.includes("HttpSessionState");
  const usesFormsAuth = inventory.auth_patterns?.includes("FormsAuthentication");

  const usings: string[] = [];
  if (usesFormsAuth) {
    usings.push("using Microsoft.AspNetCore.Authentication.Cookies;");
  }

  const lines: string[] = [
    ...usings,
    ...(usings.length ? [""] : []),
    "var builder = WebApplication.CreateBuilder(args);",
    "",
    isMvc
      ? "builder.Services.AddControllersWithViews();"
      : "builder.Services.AddControllers();",
    "builder.Services.AddHttpContextAccessor();",
  ];

  if (usesSession) {
    lines.push("builder.Services.AddDistributedMemoryCache();");
    lines.push("builder.Services.AddSession(options => { options.IdleTimeout = TimeSpan.FromMinutes(30); options.Cookie.HttpOnly = true; });");
  }

  if (usesFormsAuth) {
    lines.push(
      "builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)",
      "    .AddCookie(options => { options.LoginPath = \"/Account/Login\"; });",
    );
  }

  if (inventory.entity_framework_usage) {
    lines.push(
      "// TODO(Review): Register your migrated EF Core DbContext here:",
      "// builder.Services.AddDbContext<AppDbContext>(options => options.UseSqlServer(builder.Configuration.GetConnectionString(\"DefaultConnection\")));",
    );
  }

  lines.push("", "var app = builder.Build();", "");
  lines.push("if (!app.Environment.IsDevelopment())", "{", "    app.UseExceptionHandler(\"/Home/Error\");", "    app.UseHsts();", "}");
  lines.push("app.UseHttpsRedirection();");
  if (isMvc) lines.push("app.UseStaticFiles();");
  lines.push("app.UseRouting();");
  if (usesSession) lines.push("app.UseSession();");
  if (usesFormsAuth) lines.push("app.UseAuthentication();");
  lines.push("app.UseAuthorization();", "");

  if (isMvc) {
    lines.push(
      "app.MapControllerRoute(",
      "    name: \"default\",",
      "    pattern: \"{controller=Home}/{action=Index}/{id?}\");",
    );
  } else {
    lines.push("app.MapControllers();");
  }

  lines.push("", "app.Run();", "");
  return lines.join("\n");
}
