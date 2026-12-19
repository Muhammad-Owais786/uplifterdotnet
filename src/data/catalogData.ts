import type { DependencyVulnerability } from "../domain/types.js";

export interface PackageCatalogEntry {
  recommended: string | null;
  supported_targets: string[];
  replacement: string | null;
  action_hint?: "keep" | "replace" | "remove" | "review";
  note?: string;
  vulnerabilities?: DependencyVulnerability[];
}

export const PACKAGE_CATALOG_DATA: {
  catalog_version: string;
  packages: Record<string, PackageCatalogEntry>;
} = {
  catalog_version: "2026-12-18",
  packages: {
    "Newtonsoft.Json": {
      recommended: "13.0.3",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
      note: "Compatible LTS-safe release on .NET 10; versions < 13.0.1 carry DoS advisory GHSA-5crp-9r3c-p9vr.",
      vulnerabilities: [
        {
          id: "GHSA-5crp-9r3c-p9vr",
          severity: "high",
          summary: "Newtonsoft.Json < 13.0.1 improper handling of deeply nested expressions (DoS).",
          fixed_in: "13.0.1",
        },
      ],
    },
    "System.Configuration.ConfigurationManager": {
      recommended: "10.0.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
      note: "Bridges legacy ConfigurationManager.AppSettings/ConnectionStrings on .NET 10.",
    },
    "Microsoft.Data.SqlClient": {
      recommended: "6.0.1",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
      note: "Recommended ADO.NET SQL Server provider (Encrypt defaults to true).",
    },
    "System.Data.SqlClient": {
      recommended: "4.9.0",
      supported_targets: ["net8.0", "net9.0"],
      replacement: "Microsoft.Data.SqlClient",
      note: "Deprecated legacy provider with security advisories (CVE-2024-0056 in < 4.8.6); migrate to Microsoft.Data.SqlClient.",
      vulnerabilities: [
        {
          id: "CVE-2024-0056",
          severity: "high",
          summary: "System.Data.SqlClient < 4.8.6 TDS TLS security feature bypass.",
          fixed_in: "Microsoft.Data.SqlClient 6.0.1",
        },
      ],
    },
    "Microsoft.EntityFrameworkCore": {
      recommended: "10.0.0",
      supported_targets: ["net10.0", "net11.0"],
      replacement: null,
      note: ".NET 10 EF Core runtime.",
    },
    "Microsoft.EntityFrameworkCore.SqlServer": {
      recommended: "10.0.0",
      supported_targets: ["net10.0", "net11.0"],
      replacement: null,
      note: ".NET 10 EF Core SQL Server provider.",
    },
    "Microsoft.EntityFrameworkCore.Design": {
      recommended: "10.0.0",
      supported_targets: ["net10.0", "net11.0"],
      replacement: null,
    },
    "Microsoft.EntityFrameworkCore.Tools": {
      recommended: "10.0.0",
      supported_targets: ["net10.0", "net11.0"],
      replacement: null,
    },
    EntityFramework: {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.EntityFrameworkCore.SqlServer",
      note: "EF6 cannot execute on .NET 10 Core; migrate to EF Core DbContext & ModelBuilder (preserve schema compatibility).",
    },
    "Microsoft.AspNetCore.Mvc": {
      recommended: null,
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
      action_hint: "remove",
      note: "Included automatically in Microsoft.NET.Sdk.Web FrameworkReference on .NET 10.",
    },
    "Microsoft.AspNetCore.App": {
      recommended: null,
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
      action_hint: "remove",
      note: "Implicit FrameworkReference in Microsoft.NET.Sdk.Web.",
    },
    "Microsoft.AspNet.Mvc": {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.NET.Sdk.Web",
      action_hint: "remove",
      note: "Replaced by Microsoft.NET.Sdk.Web (ASP.NET Core MVC built-in framework).",
    },
    "Microsoft.AspNet.WebApi": {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.NET.Sdk.Web",
      action_hint: "remove",
      note: "Replaced by ASP.NET Core [ApiController] in Microsoft.NET.Sdk.Web.",
    },
    "Microsoft.AspNet.WebApi.Core": {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.NET.Sdk.Web",
      action_hint: "remove",
      note: "Replaced by ASP.NET Core Controllers in Microsoft.NET.Sdk.Web.",
    },
    "Microsoft.AspNet.Razor": {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.NET.Sdk.Web",
      action_hint: "remove",
      note: "Replaced by built-in ASP.NET Core Razor engine.",
    },
    "Microsoft.AspNet.WebPages": {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.NET.Sdk.Web",
      action_hint: "remove",
      note: "Replaced by built-in ASP.NET Core MVC/Razor Pages.",
    },
    "Microsoft.Web.Infrastructure": {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.NET.Sdk.Web",
      action_hint: "remove",
      note: "Legacy System.Web HTTP module helper; not used in ASP.NET Core.",
    },
    "Microsoft.AspNet.Web.Optimization": {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.NET.Sdk.Web",
      action_hint: "remove",
      note: "Bundling/minification moved to wwwroot static assets or WebOptimizer.",
    },
    WebGrease: {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.NET.Sdk.Web",
      action_hint: "remove",
      note: "Legacy ASP.NET asset bundler; remove when migrating to wwwroot.",
    },
    Antlr: {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.NET.Sdk.Web",
      action_hint: "remove",
      note: "WebGrease dependency; remove in ASP.NET Core.",
    },
    "Microsoft.CodeDom.Providers.DotNetCompilerPlatform": {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.NET.Sdk.Web",
      action_hint: "remove",
      note: "Legacy Roslyn CodeDom package for IIS Web.config; not needed in SDK-style .NET 10.",
    },
    "Microsoft.Net.Compilers": {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.NET.Sdk.Web",
      action_hint: "remove",
      note: "Superseded by the .NET 10 SDK compiler.",
    },
    "System.Web": {
      recommended: null,
      supported_targets: [],
      replacement: "Microsoft.AspNetCore",
      note: "ASP.NET Framework System.Web replaced by ASP.NET Core pipeline & System.Web Adapters.",
    },
    "System.Drawing.Common": {
      recommended: "10.0.0",
      supported_targets: ["net8.0", "net9.0", "net10.0"],
      replacement: null,
      note: "Windows-only in .NET 7+; cross-platform Linux workloads should migrate to SkiaSharp or ImageSharp.",
    },
    "Microsoft.Extensions.Configuration": {
      recommended: "10.0.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "Microsoft.Extensions.DependencyInjection": {
      recommended: "10.0.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "Microsoft.Extensions.Hosting": {
      recommended: "10.0.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "Microsoft.Extensions.Logging": {
      recommended: "10.0.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    MediatR: {
      recommended: "12.4.1",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
      note: "Preserves CQRS command/query handlers cleanly on .NET 10.",
    },
    Dapper: {
      recommended: "2.1.66",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    AutoMapper: {
      recommended: "13.0.1",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    FluentValidation: {
      recommended: "11.11.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "Serilog.AspNetCore": {
      recommended: "9.0.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "Swashbuckle.AspNetCore": {
      recommended: "7.2.0",
      supported_targets: ["net8.0", "net9.0", "net10.0"],
      replacement: null,
    },
    jQuery: {
      recommended: null,
      supported_targets: [],
      replacement: "wwwroot static libman/npm",
      action_hint: "remove",
      note: "Move client JS libraries into wwwroot/lib (jQuery < 3.5 has XSS advisories CVE-2020-11022/11023).",
      vulnerabilities: [
        {
          id: "CVE-2020-11022",
          severity: "medium",
          summary: "jQuery < 3.5.0 HTML manipulation XSS advisory.",
          fixed_in: "3.7.1",
        },
      ],
    },
    bootstrap: {
      recommended: null,
      supported_targets: [],
      replacement: "wwwroot static assets",
      action_hint: "remove",
      note: "Client CSS/JS moved to wwwroot static assets.",
    },
    xunit: {
      recommended: "2.9.3",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "xunit.runner.visualstudio": {
      recommended: "3.0.2",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "Microsoft.NET.Test.Sdk": {
      recommended: "17.13.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "Microsoft.AspNetCore.Mvc.Testing": {
      recommended: "10.0.0",
      supported_targets: ["net10.0", "net11.0"],
      replacement: null,
    },
    NUnit: {
      recommended: "4.3.2",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    NUnit3TestAdapter: {
      recommended: "4.6.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "MSTest.TestFramework": {
      recommended: "3.8.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
    "MSTest.TestAdapter": {
      recommended: "3.8.0",
      supported_targets: ["net8.0", "net9.0", "net10.0", "net11.0"],
      replacement: null,
    },
  },
};

export interface RuleDefinition {
  id: string;
  description: string;
  applies_to: string[];
  file_glob: string;
  pattern: string;
  replacement: string | null;
  required_packages: string[];
  blocking: boolean;
}

export const DEFAULT_RULESET_DATA: {
  ruleset_version: string;
  rules: RuleDefinition[];
} = {
  ruleset_version: "2026-12-18",
  rules: [
    {
      id: "CFG001",
      description: "Ensure System.Configuration.ConfigurationManager package is declared when ConfigurationManager is referenced.",
      applies_to: ["class_library", "console", "aspnet_mvc", "aspnet_web_api"],
      file_glob: "*.cs",
      pattern: "System\\.Configuration\\.ConfigurationManager",
      replacement: "System.Configuration.ConfigurationManager",
      required_packages: ["System.Configuration.ConfigurationManager"],
      blocking: false,
    },
    {
      id: "SQL001",
      description: "Move System.Data.SqlClient usage to Microsoft.Data.SqlClient.",
      applies_to: ["class_library", "console", "aspnet_mvc", "aspnet_web_api", "aspnet_core"],
      file_glob: "*.cs",
      pattern: "using System\\.Data\\.SqlClient;",
      replacement: "using Microsoft.Data.SqlClient;",
      required_packages: ["Microsoft.Data.SqlClient"],
      blocking: false,
    },
    {
      id: "MVC001",
      description: "Convert System.Web.Mvc namespace to Microsoft.AspNetCore.Mvc.",
      applies_to: ["aspnet_mvc"],
      file_glob: "*.cs",
      pattern: "using System\\.Web\\.Mvc;",
      replacement: "using Microsoft.AspNetCore.Mvc;",
      required_packages: [],
      blocking: false,
    },
    {
      id: "API001",
      description: "Convert System.Web.Http namespace to Microsoft.AspNetCore.Mvc.",
      applies_to: ["aspnet_web_api", "aspnet_mvc"],
      file_glob: "*.cs",
      pattern: "using System\\.Web\\.Http;",
      replacement: "using Microsoft.AspNetCore.Mvc;",
      required_packages: [],
      blocking: false,
    },
    {
      id: "WEB001",
      description: "System.Web dependencies inside class libraries require ASP.NET Core abstractions or System.Web Adapters.",
      applies_to: ["class_library", "console"],
      file_glob: "*.cs",
      pattern: "System\\.Web",
      replacement: null,
      required_packages: [],
      blocking: true,
    },
    {
      id: "WCF001",
      description: "WCF Server (System.ServiceModel.ServiceHost) requires feature-parity review before selecting CoreWCF, gRPC, or REST.",
      applies_to: ["class_library", "console", "aspnet_mvc", "aspnet_web_api"],
      file_glob: "*.cs",
      pattern: "System\\.ServiceModel\\.ServiceHost",
      replacement: null,
      required_packages: [],
      blocking: true,
    },
    {
      id: "SEC001",
      description: "BinaryFormatter is removed in .NET 8/9/10 (SYSLIB0011) and requires replacement with System.Text.Json.",
      applies_to: ["class_library", "console", "aspnet_mvc", "aspnet_web_api", "aspnet_core"],
      file_glob: "*.cs",
      pattern: "\\bBinaryFormatter\\b",
      replacement: null,
      required_packages: [],
      blocking: true,
    },
  ],
};
