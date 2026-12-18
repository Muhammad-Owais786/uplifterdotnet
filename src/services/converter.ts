import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import type { ProjectInventory } from "../domain/types.js";
import type { CompatibilityCatalog } from "./compatibility.js";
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

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
  isArray: (name) => ["PropertyGroup"].includes(name),
});

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export class ProjectConverter {
  constructor(private readonly catalog: CompatibilityCatalog) {}

  convertProject(
    tree: FileTree,
    inventory: ProjectInventory,
    targetFramework: string,
    requiredPackages: string[],
  ): string[] {
    if (inventory.app_model !== "class_library" && inventory.app_model !== "console") {
      throw new Error(
        `Automated project conversion is limited to class libraries and consoles: ${inventory.path}`,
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
        if (!k.startsWith("@_") && (typeof v === "string" || typeof v === "number" || typeof v === "boolean")) {
          props[k] = String(v).trim();
        }
      }
    }

    const warnings: string[] = [];
    const lines: string[] = ['<Project Sdk="Microsoft.NET.Sdk">', "  <PropertyGroup>"];
    lines.push(`    <TargetFramework>${escapeXml(targetFramework)}</TargetFramework>`);

    for (const name of PRESERVED_PROPERTIES) {
      if (props[name] !== undefined) {
        lines.push(`    <${name}>${escapeXml(props[name])}</${name}>`);
      }
    }
    const outputType = props.OutputType || "Library";
    lines.push(`    <OutputType>${escapeXml(outputType)}</OutputType>`);

    const projDir = path.posix.dirname(inventory.path);
    const assemblyInfoPath =
      projDir === "." ? "Properties/AssemblyInfo.cs" : `${projDir}/Properties/AssemblyInfo.cs`;
    if (tree.has(assemblyInfoPath)) {
      lines.push("    <GenerateAssemblyInfo>false</GenerateAssemblyInfo>");
      warnings.push("Existing AssemblyInfo.cs preserved; GenerateAssemblyInfo disabled.");
    }
    lines.push("  </PropertyGroup>");

    const itemLines: string[] = [];
    const pkgSet = new Set<string>(inventory.packages.map((p) => p.name));
    for (const req of requiredPackages) {
      pkgSet.add(req);
    }
    const sortedPackages = Array.from(pkgSet).sort((a, b) =>
      a.toLowerCase().localeCompare(b.toLowerCase()),
    );

    for (const pkgName of sortedPackages) {
      const rec = this.catalog.recommend(pkgName, targetFramework);
      if (rec.action === "replace") {
        warnings.push(`Package ${pkgName} requires reviewed replacement ${rec.replacement}.`);
        continue;
      }
      let version = rec.recommended_version ?? "";
      if (!version) {
        const existing = inventory.packages.find((p) => p.name === pkgName);
        version = existing?.version ?? "";
      }
      if (!version) {
        warnings.push(`Package ${pkgName} has no known version and was not added.`);
        continue;
      }
      const includeName = rec.name || pkgName;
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
      itemLines.push(`    <Reference Include="${escapeXml(ref)}" />`);
      warnings.push(
        `Assembly reference ${ref} has no HintPath in SDK output; a package may be required.`,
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

    const pkgConfigPath = projDir === "." ? "packages.config" : `${projDir}/packages.config`;
    if (tree.has(pkgConfigPath)) {
      tree.delete(pkgConfigPath);
      warnings.push("packages.config converted to PackageReference entries.");
    }

    return warnings;
  }
}
