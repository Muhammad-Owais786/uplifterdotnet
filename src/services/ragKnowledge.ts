export interface KnowledgeChunk {
  id: string;
  title: string;
  category:
    | "net_framework"
    | "net_core"
    | "net_modern"
    | "deprecated_apis"
    | "breaking_changes"
    | "nuget"
    | "aspnet_core"
    | "ef_core";
  source_versions: string[];
  target_versions: string[];
  tags: string[];
  content: string;
}

export interface RetrievedChunk extends KnowledgeChunk {
  score: number;
}

export const KNOWLEDGE_BASE: KnowledgeChunk[] = [
  {
    id: "rag-sdk-csproj",
    title: "Convert legacy MSBuild .csproj & packages.config to SDK-style project",
    category: "net_framework",
    source_versions: ["net40", "net45", "net46", "net47", "net48", "netcoreapp2.0", "netcoreapp3.1"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    tags: ["csproj", "packages.config", "sdk", "TargetFramework", "AssemblyInfo", "PackageReference"],
    content:
      "Replace verbose MSBuild ToolsVersion .csproj with <Project Sdk=\"Microsoft.NET.Sdk\">. Move <TargetFrameworkVersion>v4.8</TargetFrameworkVersion> to <TargetFramework>net10.0</TargetFramework>. Migrate packages.config entries to <PackageReference Include=\"...\" Version=\"...\" />. Preserve Properties/AssemblyInfo.cs by setting <GenerateAssemblyInfo>false</GenerateAssemblyInfo> or migrate assembly attributes into the project file.",
  },
  {
    id: "rag-config-manager",
    title: "System.Configuration.ConfigurationManager & Web.config/App.config migration",
    category: "net_framework",
    source_versions: ["net40", "net45", "net47", "net48"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    tags: ["ConfigurationManager", "AppSettings", "ConnectionStrings", "Web.config", "appsettings.json"],
    content:
      "System.Configuration.ConfigurationManager is not part of the core .NET 8/10 runtime BCL. For minimal-change migrations, add the NuGet package System.Configuration.ConfigurationManager (v10.0.0) so ConfigurationManager.AppSettings continues compiling. For idiomatic ASP.NET Core / modern .NET, migrate Web.config appSettings to appsettings.json and inject IConfiguration.",
  },
  {
    id: "rag-sqlclient",
    title: "Migrate System.Data.SqlClient to Microsoft.Data.SqlClient",
    category: "breaking_changes",
    source_versions: ["net45", "net48", "netcoreapp3.1", "net5.0", "net6.0"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    tags: ["SqlConnection", "SqlCommand", "SqlDataAdapter", "System.Data.SqlClient", "Microsoft.Data.SqlClient"],
    content:
      "System.Data.SqlClient is deprecated in modern .NET. Replace 'using System.Data.SqlClient;' with 'using Microsoft.Data.SqlClient;' and add NuGet package Microsoft.Data.SqlClient. Note breaking change: Microsoft.Data.SqlClient defaults Encrypt=True; local/dev SQL Servers without trusted certs may need TrustServerCertificate=True in connection strings.",
  },
  {
    id: "rag-ef6-to-efcore",
    title: "Entity Framework 6 (EF6) to Entity Framework Core migration",
    category: "ef_core",
    source_versions: ["net45", "net48"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    tags: ["DbContext", "EntityFramework", "DbModelBuilder", "ModelBuilder", "ToListAsync", "EDMX", "ObjectContext"],
    content:
      "EF6 (EntityFramework NuGet) does not support .NET 8/10. Migrate to Microsoft.EntityFrameworkCore + Microsoft.EntityFrameworkCore.SqlServer. Replace DbModelBuilder with ModelBuilder in OnModelCreating, replace EDMX database-first artifacts with Scaffold-DbContext, configure connection via DbContextOptions<T>, and prefer async queries (await ToListAsync(), FirstOrDefaultAsync()) with CancellationToken.",
  },
  {
    id: "rag-aspnet-mvc-to-core",
    title: "ASP.NET MVC 5 / Web API 2 to ASP.NET Core 10",
    category: "aspnet_core",
    source_versions: ["net45", "net47", "net48"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    tags: ["System.Web", "System.Web.Mvc", "Controller", "ActionResult", "IActionResult", "HttpContext.Current", "Global.asax", "RouteConfig"],
    content:
      "System.Web is unavailable on .NET 8/10. Replace <Project Sdk=\"Microsoft.NET.Sdk.Web\">, remove Global.asax/RouteConfig.cs, and configure services + endpoint routing in Program.cs using WebApplication.CreateBuilder(args). Change 'using System.Web.Mvc;' to 'using Microsoft.AspNetCore.Mvc;', ActionResult to IActionResult, and replace static HttpContext.Current with injected IHttpContextAccessor or controller HttpContext.",
  },
  {
    id: "rag-netcore31-hosting",
    title: ".NET Core 2.0 / 3.1 Startup & HostBuilder to .NET 10 minimal hosting",
    category: "net_core",
    source_versions: ["netcoreapp2.0", "netcoreapp2.1", "netcoreapp3.1", "net5.0"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    tags: ["IWebHostBuilder", "Startup", "ConfigureServices", "WebApplication", "Program.cs", "EndpointRouting"],
    content:
      "In .NET Core 3.1 / .NET 5 apps moving to .NET 10, update <TargetFramework>net10.0</TargetFramework> and upgrade Microsoft.AspNetCore.* / Microsoft.Extensions.* packages to 10.0.0. Optionally consolidate Startup.cs and IHostBuilder into WebApplication.CreateBuilder(args) in Program.cs, replacing UseMvc() with app.MapControllers() / MapDefaultControllerRoute().",
  },
  {
    id: "rag-binary-formatter",
    title: "BinaryFormatter removal (SYSLIB0011) & System.Text.Json replacement",
    category: "deprecated_apis",
    source_versions: ["net45", "net48", "netcoreapp3.1", "net5.0", "net6.0", "net7.0"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    tags: ["BinaryFormatter", "SYSLIB0011", "Serialization", "JsonSerializer", "System.Text.Json", "Newtonsoft.Json"],
    content:
      "BinaryFormatter is disabled and removed in .NET 8/9/10 due to critical deserialization security vulnerabilities (SYSLIB0011). Replace BinaryFormatter with System.Text.Json.JsonSerializer (or MessagePack / Protobuf for binary payloads) and remove [Serializable] dependencies where DTOs use public properties.",
  },
  {
    id: "rag-net5-to-net10-modern",
    title: ".NET 5 / 6 / 7 / 8 to .NET 10 LTS upgrade checklist",
    category: "net_modern",
    source_versions: ["net5.0", "net6.0", "net7.0", "net8.0", "net9.0"],
    target_versions: ["net10.0", "net11.0"],
    tags: ["net5.0", "net6.0", "net8.0", "net10.0", "LTS", "ImplicitUsings", "Nullable", "WebRequest"],
    content:
      "Update <TargetFramework>net10.0</TargetFramework>. Replace obsolete WebRequest / WebClient (SYSLIB0014) with HttpClient (injected via IHttpClientFactory). Replace legacy Thread.Abort() (SYSLIB0006) with CancellationToken. Adopt file-scoped namespaces, nullable reference types, and System.Text.Json source generation where appropriate.",
  },
  {
    id: "rag-wcf-migration",
    title: "WCF (System.ServiceModel) to CoreWCF / gRPC / REST",
    category: "deprecated_apis",
    source_versions: ["net45", "net48"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    tags: ["WCF", "System.ServiceModel", "ServiceContract", "OperationContract", "CoreWCF", "gRPC"],
    content:
      "WCF server hosting (System.ServiceModel.ServiceHost) is not supported in .NET 8/10. Options: (1) CoreWCF for wire-compatible SOAP/WS-* contracts on ASP.NET Core, (2) gRPC for high-performance internal RPC, or (3) ASP.NET Core Minimal APIs / Controllers for RESTful JSON. Client proxies can use System.ServiceModel.Http 8.x/10.x.",
  },
  {
    id: "rag-target-lifecycle",
    title: ".NET Support Policy & Target Selection (as of Dec 2026)",
    category: "nuget",
    source_versions: ["net48", "netcoreapp3.1", "net5.0", "net6.0", "net8.0", "net9.0"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    tags: ["support", "LTS", "STS", "net8.0", "net9.0", "net10.0", "net11.0", "EOS"],
    content:
      "As of December 2026, .NET 8 and .NET 9 reached End of Support on November 10, 2026. .NET 10 (LTS, supported until November 2028) is the recommended production target. .NET 11 (STS) is supported with shorter lifecycle acceptance.",
  },
];

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_.]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

export function retrieveMigrationContext(
  query: string,
  sourceVersion = "",
  targetVersion = "net10.0",
  topK = 4,
): RetrievedChunk[] {
  const tokens = new Set(tokenize(`${query} ${sourceVersion} ${targetVersion}`));
  const normSource = sourceVersion.toLowerCase();
  const normTarget = targetVersion.toLowerCase();

  const scored: RetrievedChunk[] = KNOWLEDGE_BASE.map((chunk) => {
    let score = 0;
    const haystack = `${chunk.title} ${chunk.tags.join(" ")} ${chunk.content}`.toLowerCase();

    for (const tok of tokens) {
      if (chunk.tags.some((tag) => tag.toLowerCase().includes(tok))) {
        score += 4;
      } else if (chunk.title.toLowerCase().includes(tok)) {
        score += 3;
      } else if (haystack.includes(tok)) {
        score += 1.5;
      }
    }

    if (normSource && chunk.source_versions.some((v) => normSource.includes(v) || v.includes(normSource))) {
      score += 3;
    }
    if (normTarget && chunk.target_versions.includes(normTarget)) {
      score += 1;
    }

    return { ...chunk, score: Math.round(score * 10) / 10 };
  });

  return scored
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}
