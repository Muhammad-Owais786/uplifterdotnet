import fs from "node:fs";
import path from "node:path";
import {
  type IngestReport,
  type KnowledgeChunk,
  type RagSourceCategory,
  computeLocalEmbedding,
  cosineSimilarity,
  runLiveMultiSourceIngestion,
  sha256,
} from "./ragIngestor.js";
import { sanitizeUntrustedContext } from "./security.js";

export type { IngestReport, KnowledgeChunk, RagSourceCategory };

export interface RetrievedChunk extends KnowledgeChunk {
  score: number;
  bm25_score: number;
  vector_score: number;
}

export interface RagEvalCase {
  query: string;
  source_version?: string;
  target_version?: string;
  expected_ids: string[];
}

export interface RagEvaluationReport {
  k: number;
  total_queries: number;
  precision_at_k: number;
  recall_at_k: number;
  mrr: number;
  index_size: number;
  cases: Array<{
    query: string;
    expected_ids: string[];
    retrieved_ids: string[];
    reciprocal_rank: number;
    hit: boolean;
  }>;
}

const INDEX_FILE = path.resolve("data/rag-index.json");

function seedChunk(
  input: Omit<KnowledgeChunk, "content_hash" | "embedding" | "ingested_at">,
): KnowledgeChunk {
  const { sanitized } = sanitizeUntrustedContext(input.content);
  const full = `${input.title}\n${input.tags.join(" ")}\n${input.technology || ""}\n${sanitized}`;
  return {
    ...input,
    publisher: input.publisher || input.source_name,
    applicable_dotnet_versions: input.applicable_dotnet_versions || [
      ...input.source_versions,
      ...input.target_versions,
    ],
    migration_category: input.migration_category || input.category,
    content: sanitized,
    content_hash: sha256(`${input.source_url}|${sanitized}`),
    embedding: computeLocalEmbedding(full),
    ingested_at: "2026-12-18T00:00:00.000Z",
  };
}

export const SEED_KNOWLEDGE_BASE: KnowledgeChunk[] = [
  seedChunk({
    id: "rag-sdk-csproj",
    title: "Convert legacy MSBuild .csproj & packages.config to SDK-style project",
    category: "net_framework",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (.NET Porting)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/dotnet/core/porting/project-file",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net35", "net40", "net45", "net46", "net47", "net472", "net48", "netcoreapp2.0", "netcoreapp3.1"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    technology: "MSBuild / .NET SDK",
    architecture: "All",
    code_example: "<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>",
    tags: ["csproj", "packages.config", "sdk", "TargetFramework", "AssemblyInfo", "PackageReference"],
    content:
      "Replace verbose MSBuild ToolsVersion .csproj with <Project Sdk=\"Microsoft.NET.Sdk\"> (or Microsoft.NET.Sdk.Web for web apps). Move <TargetFrameworkVersion>v4.8</TargetFrameworkVersion> to <TargetFramework>net10.0</TargetFramework>. Migrate packages.config entries to <PackageReference Include=\"...\" Version=\"...\" />. Preserve Properties/AssemblyInfo.cs by setting <GenerateAssemblyInfo>false</GenerateAssemblyInfo>.",
  }),
  seedChunk({
    id: "rag-upgrade-assistant-successor",
    title: "Microsoft Upgrade Assistant & GitHub Copilot app modernization methodology",
    category: "net_framework",
    source_category: "upgrade_assistant",
    source_name: "Microsoft Learn & dotnet/upgrade-assistant",
    publisher: "Microsoft Corporation / .NET Foundation",
    source_url: "https://learn.microsoft.com/en-us/dotnet/core/porting/upgrade-assistant-overview",
    license: "CC BY 4.0 / MIT",
    attribution: "Microsoft Corporation & .NET Foundation",
    authority_weight: 1.5,
    source_versions: ["net45", "net472", "net48", "netcoreapp3.1", "net6.0", "net8.0"],
    target_versions: ["net10.0", "net11.0"],
    technology: ".NET Upgrade Assistant / Copilot Modernization",
    architecture: "Multi-Project / Bottom-Up",
    tags: ["upgrade-assistant", "copilot", "modernize-dotnet", "assessment", "plan", "validation"],
    content:
      "Microsoft recommends a structured iterative workflow (evolving from .NET Upgrade Assistant to Copilot app modernization): (1) Assess solution & build bottom-up dependency graph, (2) Generate staged upgrade plan preserving architecture, (3) Upgrade SDK-style project files & NuGet dependencies, (4) Transform APIs incrementally, (5) Run dotnet restore/build/test and repair diagnostics iteratively.",
  }),
  seedChunk({
    id: "rag-config-manager",
    title: "System.Configuration.ConfigurationManager & Web.config to appsettings.json",
    category: "net_framework",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (ASP.NET Core Configuration)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/aspnet/core/migration/configuration",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net35", "net40", "net45", "net472", "net48"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    technology: "Configuration",
    architecture: "Class Library / Web",
    code_example: "builder.Configuration.GetConnectionString(\"DefaultConnection\")",
    tags: ["ConfigurationManager", "AppSettings", "ConnectionStrings", "Web.config", "appsettings.json", "IConfiguration"],
    content:
      "System.Configuration.ConfigurationManager is not in the core .NET 10 runtime BCL. For minimal-change class library migrations, reference NuGet System.Configuration.ConfigurationManager (10.0.0). For ASP.NET Core apps, extract <appSettings> and <connectionStrings> from Web.config into appsettings.json and inject IConfiguration.",
  }),
  seedChunk({
    id: "rag-sqlclient",
    title: "Migrate System.Data.SqlClient to Microsoft.Data.SqlClient",
    category: "breaking_changes",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (SqlClient Porting)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/sql/connect/ado-net/overview",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net35", "net45", "net48", "netcoreapp3.1", "net5.0", "net6.0"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    technology: "ADO.NET / SQL Server",
    architecture: "Repository / Data Access",
    code_example: "using Microsoft.Data.SqlClient; await using var conn = new SqlConnection(connStr);",
    tags: ["SqlConnection", "SqlCommand", "SqlDataAdapter", "System.Data.SqlClient", "Microsoft.Data.SqlClient", "Encrypt"],
    content:
      "System.Data.SqlClient is deprecated in modern .NET. Replace 'using System.Data.SqlClient;' with 'using Microsoft.Data.SqlClient;' and add NuGet package Microsoft.Data.SqlClient. Breaking change: Microsoft.Data.SqlClient defaults Encrypt=True; dev SQL Servers without trusted certs require TrustServerCertificate=True in connection strings.",
  }),
  seedChunk({
    id: "rag-ef6-to-efcore",
    title: "Entity Framework 6 (EF6) to Entity Framework Core migration & safe DB migrations",
    category: "ef_core",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (EF6 to EF Core Porting)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/ef/efcore-and-ef6/porting/",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Entity Framework Core Docs",
    authority_weight: 1.5,
    source_versions: ["net45", "net48", "netcoreapp3.1", "net6.0", "net8.0"],
    target_versions: ["net10.0", "net11.0"],
    technology: "Entity Framework Core 10",
    architecture: "Data Access / Repository / Unit of Work",
    code_example: "protected override void OnModelCreating(ModelBuilder modelBuilder) { base.OnModelCreating(modelBuilder); }",
    tags: ["DbContext", "EntityFramework", "DbModelBuilder", "ModelBuilder", "ToListAsync", "EDMX", "migrations", "EnsureCreated"],
    content:
      "EF6 (EntityFramework NuGet) must be upgraded to Microsoft.EntityFrameworkCore + Microsoft.EntityFrameworkCore.SqlServer. Replace DbModelBuilder with ModelBuilder in OnModelCreating, accept DbContextOptions<T> in constructor, register via builder.Services.AddDbContext, and adopt async queries (ToListAsync). Never run EnsureCreated or destructive schema drops against production; generate idempotent SQL scripts.",
  }),
  seedChunk({
    id: "rag-ef6-raw-sql-async",
    title: "EF6 Database.SqlQuery and EDMX patterns in EF Core 10",
    category: "ef_core",
    source_category: "codewithmukesh",
    source_name: "Code With Mukesh & Microsoft Learn",
    publisher: "Mukesh Murugan / Microsoft Learn",
    source_url: "https://codewithmukesh.com/blog/entity-framework-core-migrations/",
    license: "Attribution / CC BY 4.0",
    attribution: "Mukesh Murugan (codewithmukesh.com) & Microsoft Learn",
    authority_weight: 1.25,
    source_versions: ["net45", "net48", "net5.0", "net6.0"],
    target_versions: ["net10.0"],
    technology: "Entity Framework Core",
    architecture: "Data Access / CQRS",
    code_example: "await db.Orders.FromSqlInterpolated($\"SELECT * FROM Orders WHERE Id = {id}\").ToListAsync(ct);",
    tags: ["SqlQuery", "FromSqlInterpolated", "ExecuteSqlInterpolatedAsync", "EDMX", "DbSet", "AsNoTracking"],
    content:
      "Replace EF6 Database.SqlQuery<T> with EF Core 8/10 Database.SqlQuery<T> (FormattableString) or DbSet<T>.FromSqlInterpolated($\"...\") which auto-parameterizes SQL parameters to prevent SQL injection. Replace Database.ExecuteSqlCommand with ExecuteSqlInterpolatedAsync. Convert EDMX database-first models with 'dotnet ef dbcontext scaffold' preserving existing table/column mappings.",
  }),
  seedChunk({
    id: "rag-aspnet-mvc-to-core",
    title: "ASP.NET MVC 3/4/5 & Global.asax / RouteConfig to ASP.NET Core 10",
    category: "aspnet_core",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (ASP.NET Core Migration)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/aspnet/core/migration/mvc",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net40", "net45", "net472", "net48"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    technology: "ASP.NET Core MVC",
    architecture: "MVC Pattern",
    code_example: "builder.Services.AddControllersWithViews(); app.MapControllerRoute(\"default\", \"{controller=Home}/{action=Index}/{id?}\");",
    tags: ["System.Web", "System.Web.Mvc", "Controller", "ActionResult", "IActionResult", "HttpContext.Current", "Global.asax", "RouteConfig", "wwwroot"],
    content:
      "System.Web is unavailable on .NET 10. Switch .csproj to Sdk=\"Microsoft.NET.Sdk.Web\", move Content/ and Scripts/ into wwwroot/, remove Global.asax & RouteConfig.cs, and wire builder.Services.AddControllersWithViews() + app.MapControllerRoute(...) in Program.cs. Replace 'using System.Web.Mvc;' with 'using Microsoft.AspNetCore.Mvc;', ActionResult with IActionResult, HttpPostedFileBase with IFormFile, and JsonRequestBehavior.AllowGet removal.",
  }),
  seedChunk({
    id: "rag-razor-views-bundles",
    title: "Migrate ASP.NET MVC Razor Views, _Layout.cshtml, Bundles, and TagHelpers",
    category: "aspnet_core",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (Razor Views & Bundling)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/aspnet/core/mvc/views/overview",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net45", "net48"],
    target_versions: ["net8.0", "net9.0", "net10.0"],
    technology: "Razor Views / Static Assets",
    architecture: "MVC Pattern",
    code_example: "@addTagHelper *, Microsoft.AspNetCore.Mvc.TagHelpers",
    tags: ["Razor", "cshtml", "Scripts.Render", "Styles.Render", "BundleConfig", "_ViewImports", "TagHelpers", "PartialAsync"],
    content:
      "Remove System.Web.Optimization (@Styles.Render / @Scripts.Render) and BundleConfig.cs. Replace with direct <link rel=\"stylesheet\" href=\"~/...\" /> and <script src=\"~/...\"></script> pointing to wwwroot/ alongside app.UseStaticFiles(). Add Views/_ViewImports.cshtml with @addTagHelper *, Microsoft.AspNetCore.Mvc.TagHelpers. Replace synchronous @Html.Partial with @await Html.PartialAsync.",
  }),
  seedChunk({
    id: "rag-webapi2-to-core",
    title: "ASP.NET Web API 2 (ApiController / IHttpActionResult) to ASP.NET Core Web API",
    category: "aspnet_core",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (Web API 2 to ASP.NET Core)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/aspnet/core/migration/webapi",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net45", "net472", "net48"],
    target_versions: ["net8.0", "net9.0", "net10.0"],
    technology: "ASP.NET Core Web API",
    architecture: "REST API / ControllerBase",
    code_example: "[ApiController] [Route(\"api/[controller]\")] public class OrdersController : ControllerBase",
    tags: ["System.Web.Http", "ApiController", "IHttpActionResult", "ControllerBase", "RoutePrefix", "FromUri", "FromQuery", "WebApiConfig"],
    content:
      "Replace System.Web.Http with Microsoft.AspNetCore.Mvc. Change ApiController to ControllerBase decorated with [ApiController] and [Route(\"api/[controller]\")]. Replace [RoutePrefix] with [Route], [FromUri] with [FromQuery], IHttpActionResult with IActionResult or ActionResult<T>, and Request.CreateResponse with Ok()/BadRequest()/NotFound().",
  }),
  seedChunk({
    id: "rag-auth-session-adapters",
    title: "FormsAuthentication, HttpSessionState & System.Web Adapters in ASP.NET Core",
    category: "aspnet_core",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (Auth & Session Migration)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/aspnet/core/migration/inc/overview",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net45", "net472", "net48"],
    target_versions: ["net8.0", "net9.0", "net10.0"],
    technology: "Authentication & Session",
    architecture: "Web / Auth Middleware",
    code_example: "builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie();",
    tags: ["FormsAuthentication", "Session", "AddSession", "UseSession", "CookieAuthentication", "SignInAsync", "Authorize"],
    content:
      "ASP.NET Framework FormsAuthentication and HttpSessionState are replaced by ASP.NET Core Cookie Authentication (AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie()) using HttpContext.SignInAsync / SignOutAsync, plus Session middleware (AddDistributedMemoryCache(); AddSession(); app.UseSession();). Preserve [Authorize] attributes and role checks.",
  }),
  seedChunk({
    id: "rag-httpcontext-accessor",
    title: "Replace HttpContext.Current static access with IHttpContextAccessor",
    category: "aspnet_core",
    source_category: "stackoverflow",
    source_name: "Stack Overflow & Microsoft Learn",
    publisher: "Stack Exchange / Microsoft Learn",
    source_url: "https://learn.microsoft.com/en-us/aspnet/core/fundamentals/http-context",
    license: "CC BY 4.0 / CC BY-SA 4.0",
    attribution: "Microsoft Learn & Stack Overflow",
    authority_weight: 1.4,
    source_versions: ["net45", "net48"],
    target_versions: ["net8.0", "net9.0", "net10.0"],
    technology: "ASP.NET Core HttpContext",
    architecture: "Service Layer / DI",
    code_example: "builder.Services.AddHttpContextAccessor(); // inject IHttpContextAccessor into services",
    tags: ["HttpContext.Current", "IHttpContextAccessor", "DI", "Session", "User.Identity"],
    content:
      "HttpContext.Current does not exist in ASP.NET Core because requests are scoped through dependency injection rather than thread-static globals. Inside Controllers use ControllerBase.HttpContext; inside Service/Repository helpers register builder.Services.AddHttpContextAccessor() and inject IHttpContextAccessor via constructor.",
  }),
  seedChunk({
    id: "rag-netcore31-hosting",
    title: ".NET Core 1-3.1 & .NET 5 Startup.cs / UseMvc to .NET 10 WebApplication",
    category: "net_core",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (.NET Core Migration)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/aspnet/core/migration/50-to-60",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["netcoreapp1.0", "netcoreapp2.0", "netcoreapp2.1", "netcoreapp3.1", "net5.0"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    technology: "ASP.NET Core Hosting",
    architecture: "Modular / Layered",
    code_example: "app.UseRouting(); app.UseAuthentication(); app.UseAuthorization(); app.MapDefaultControllerRoute();",
    tags: ["IWebHostBuilder", "Startup", "ConfigureServices", "WebApplication", "Program.cs", "EndpointRouting", "UseMvc"],
    content:
      "When upgrading .NET Core 2.x/3.1 and .NET 5 apps to .NET 10, update <TargetFramework>net10.0</TargetFramework> and upgrade Microsoft.AspNetCore.*/Microsoft.Extensions.* packages to 10.0.0. Replace app.UseMvc() with app.UseRouting() + app.UseEndpoints()/MapDefaultControllerRoute() or consolidate Startup.cs into WebApplication.CreateBuilder(args) while keeping existing DI registrations intact.",
  }),
  seedChunk({
    id: "rag-clean-onion-architecture",
    title: "Preserving Clean Architecture, Onion Architecture, Repository & Unit of Work during .NET 10 uplift",
    category: "net_modern",
    source_category: "codewithmukesh",
    source_name: "Code With Mukesh (Clean Architecture)",
    publisher: "Mukesh Murugan",
    source_url: "https://codewithmukesh.com/blog/onion-architecture-in-aspnet-core/",
    license: "Attribution (codewithmukesh.com)",
    attribution: "Mukesh Murugan — codewithmukesh.com",
    authority_weight: 1.35,
    source_versions: ["net48", "netcoreapp3.1", "net5.0", "net6.0", "net8.0"],
    target_versions: ["net10.0"],
    technology: ".NET 10 Multi-Project Solutions",
    architecture: "Clean Architecture / Onion / Repository / UoW",
    tags: ["clean-architecture", "onion", "repository", "unit-of-work", "layered", "ProjectReference", "bottom-up"],
    content:
      "Do not collapse multi-project layers during framework modernization. Upgrade bottom-up along ProjectReference dependencies: Domain/Core class library first (pure POCO entities/interfaces), Application layer (CQRS handlers/service interfaces) second, Infrastructure/Data (EF Core DbContext, Repositories, UnitOfWork) third, and Presentation Web/API project last.",
  }),
  seedChunk({
    id: "rag-cqrs-di-preservation",
    title: "Migrating Dependency Injection (Unity/Autofac/Ninject) & CQRS (MediatR) to .NET 10",
    category: "aspnet_core",
    source_category: "codewithmukesh",
    source_name: "Code With Mukesh (CQRS & DI)",
    publisher: "Mukesh Murugan",
    source_url: "https://codewithmukesh.com/blog/cqrs-pattern-with-mediatr-in-aspnet-core/",
    license: "Attribution (codewithmukesh.com)",
    attribution: "Mukesh Murugan — codewithmukesh.com",
    authority_weight: 1.25,
    source_versions: ["net472", "net48", "netcoreapp3.1", "net5.0"],
    target_versions: ["net10.0"],
    technology: "Dependency Injection / MediatR",
    architecture: "CQRS / Service Layer",
    code_example: "builder.Services.AddMediatR(cfg => cfg.RegisterServicesFromAssemblyContaining<Program>());",
    tags: ["CQRS", "MediatR", "IServiceCollection", "AddScoped", "Unity", "Autofac", "Factory"],
    content:
      "Replace legacy Global.asax Unity/Ninject DependencyResolver with Microsoft.Extensions.DependencyInjection (AddScoped / AddTransient / AddSingleton) in Program.cs. Preserve CQRS IRequest/IRequestHandler and Factory abstractions intact; for MediatR 12+ use RegisterServicesFromAssemblyContaining<T>().",
  }),
  seedChunk({
    id: "rag-binary-formatter",
    title: "BinaryFormatter removal (SYSLIB0011) & System.Text.Json replacement",
    category: "deprecated_apis",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (Obsolete APIs SYSLIB0011)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/dotnet/core/compatibility/serialization/8.0/binaryformatter-disabled",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net35", "net45", "net48", "netcoreapp3.1", "net5.0", "net6.0", "net7.0"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    technology: "Serialization",
    architecture: "All",
    code_example: "byte[] bytes = JsonSerializer.SerializeToUtf8Bytes(value);",
    tags: ["BinaryFormatter", "SYSLIB0011", "Serialization", "JsonSerializer", "System.Text.Json"],
    content:
      "BinaryFormatter is removed in .NET 8/9/10 due to critical deserialization security vulnerabilities (SYSLIB0011). Replace BinaryFormatter with System.Text.Json.JsonSerializer (JsonSerializer.SerializeToUtf8Bytes / Deserialize) or MessagePack for binary payloads.",
  }),
  seedChunk({
    id: "rag-webclient-httpclient",
    title: "SYSLIB0014 WebClient / HttpWebRequest replacement with HttpClient & IHttpClientFactory",
    category: "deprecated_apis",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (SYSLIB0014)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/syslib0014",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net35", "net45", "net48", "net5.0", "net6.0"],
    target_versions: ["net8.0", "net9.0", "net10.0"],
    technology: "Networking / HTTP",
    architecture: "Service Layer / Integration",
    code_example: "builder.Services.AddHttpClient(); // await _http.GetStringAsync(url, ct);",
    tags: ["SYSLIB0014", "WebClient", "HttpWebRequest", "WebRequest", "HttpClient", "IHttpClientFactory"],
    content:
      "WebRequest.Create, HttpWebRequest, and WebClient are obsolete (SYSLIB0014). Register builder.Services.AddHttpClient() and use injected HttpClient (GetStringAsync, PostAsJsonAsync) to prevent socket exhaustion and support async cancellation tokens.",
  }),
  seedChunk({
    id: "rag-logging-background-services",
    title: "Migrate log4net/Trace & QueueBackgroundWorkItem to ILogger<T> and BackgroundService",
    category: "aspnet_core",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (Logging & Worker Services)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/aspnet/core/fundamentals/host/hosted-services",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.45,
    source_versions: ["net45", "net48", "netcoreapp3.1"],
    target_versions: ["net8.0", "net9.0", "net10.0"],
    technology: "Logging & Background Services",
    architecture: "Service Layer / Worker",
    code_example: "public class SyncWorker(ILogger<SyncWorker> logger) : BackgroundService",
    tags: ["ILogger", "log4net", "Serilog", "BackgroundService", "IHostedService", "QueueBackgroundWorkItem", "Logging"],
    content:
      "Replace System.Diagnostics.Trace or legacy HostingEnvironment.QueueBackgroundWorkItem with ILogger<T> (structured logging configured via appsettings.json or Serilog.AspNetCore) and BackgroundService / IHostedService registered via builder.Services.AddHostedService<T>().",
  }),
  seedChunk({
    id: "rag-exception-handling-middleware",
    title: "Migrate Global.asax Application_Error / HandleErrorAttribute to ASP.NET Core Exception Middleware",
    category: "aspnet_core",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (Error Handling)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/aspnet/core/fundamentals/error-handling",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.45,
    source_versions: ["net45", "net48", "netcoreapp3.1"],
    target_versions: ["net8.0", "net9.0", "net10.0"],
    technology: "Middleware / Error Handling",
    architecture: "Web / API",
    code_example: "app.UseExceptionHandler(\"/Home/Error\"); // or app.Services.AddExceptionHandler<GlobalExceptionHandler>()",
    tags: ["Application_Error", "HandleErrorAttribute", "UseExceptionHandler", "IExceptionHandler", "ProblemDetails"],
    content:
      "Replace Global.asax Application_Error and MVC [HandleError] filters with ASP.NET Core app.UseExceptionHandler() for MVC views or IExceptionHandler + AddProblemDetails() for APIs. Keep domain validation exceptions preserved cleanly.",
  }),
  seedChunk({
    id: "rag-jquery-ajax-antiforgery",
    title: "Preserve jQuery, Bootstrap, AJAX $.ajax & AntiForgery tokens in ASP.NET Core 10",
    category: "aspnet_core",
    source_category: "stackoverflow",
    source_name: "Stack Overflow & Microsoft Learn",
    publisher: "Stack Exchange / Microsoft Learn",
    source_url: "https://learn.microsoft.com/en-us/aspnet/core/security/anti-request-forgery",
    license: "CC BY 4.0 / CC BY-SA 4.0",
    attribution: "Microsoft Learn & Stack Overflow",
    authority_weight: 1.3,
    source_versions: ["net45", "net48", "net5.0"],
    target_versions: ["net10.0"],
    technology: "jQuery / Bootstrap / AJAX",
    architecture: "MVC Frontend",
    tags: ["jQuery", "AJAX", "Bootstrap", "ValidateAntiForgeryToken", "JsonResult", "PropertyNamingPolicy"],
    content:
      "ASP.NET Core defaults JSON serialization to camelCase (unlike ASP.NET MVC 5 PascalCase). To avoid breaking existing jQuery/AJAX UI scripts expecting PascalCase JSON keys, either configure AddJsonOptions(o => o.JsonSerializerOptions.PropertyNamingPolicy = null) or verify JS property casing. Keep [ValidateAntiForgeryToken] on POST actions.",
  }),
  seedChunk({
    id: "rag-testing-webapplicationfactory",
    title: "Migrate MSTest/NUnit/xUnit tests & add WebApplicationFactory integration tests in .NET 10",
    category: "net_modern",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (Integration Testing)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/aspnet/core/test/integration-tests",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.45,
    source_versions: ["net45", "net48", "net5.0", "net6.0"],
    target_versions: ["net10.0"],
    technology: "Testing (xUnit / NUnit / MSTest)",
    architecture: "Test Suite",
    code_example: "public class SmokeTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>",
    tags: ["WebApplicationFactory", "Microsoft.NET.Test.Sdk", "xunit", "NUnit", "MSTest", "dotnet test"],
    content:
      "Convert test .csproj files to Microsoft.NET.Sdk referencing Microsoft.NET.Test.Sdk (17.13.0) and current xunit / NUnit / MSTest adapters. For ASP.NET Core MVC/API smoke testing, expose 'public partial class Program { }' and test endpoints via Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program>.",
  }),
  seedChunk({
    id: "rag-compiler-errors",
    title: "Resolving common migration compiler errors (CS0246, CS0234, NU1701, SYSLIB0014)",
    category: "compiler_errors",
    source_category: "github",
    source_name: "GitHub dotnet/runtime & docs",
    publisher: ".NET Foundation / Microsoft Docs",
    source_url: "https://github.com/dotnet/docs/tree/main/docs/csharp/language-reference/compiler-messages",
    license: "MIT / CC BY 4.0",
    attribution: ".NET Foundation / Microsoft Docs",
    authority_weight: 1.45,
    source_versions: ["net45", "net48", "netcoreapp3.1", "net6.0", "net8.0"],
    target_versions: ["net10.0", "net11.0"],
    technology: "Roslyn / MSBuild Compiler Diagnostics",
    architecture: "All",
    tags: ["CS0246", "CS0234", "CS0103", "CS1061", "NU1701", "SYSLIB0014", "compiler", "repair"],
    content:
      "Common .NET 10 upgrade compiler errors: CS0246/CS0234 for System.Web or System.Data.SqlClient -> replace namespace with Microsoft.AspNetCore.Mvc or Microsoft.Data.SqlClient and add PackageReference; CS0246 for ConfigurationManager -> add System.Configuration.ConfigurationManager; SYSLIB0014 WebClient -> replace with HttpClient.GetStringAsync; NU1701 legacy package fallback -> replace with .NET 10 compatible NuGet version.",
  }),
  seedChunk({
    id: "rag-system-drawing-crossplat",
    title: "System.Drawing.Common platform behavior on Linux vs Windows (CA1416)",
    category: "breaking_changes",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (.NET 7+ Breaking Changes)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/dotnet/core/compatibility/core-libraries/6.0/system-drawing-common-windows-only",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net48", "net5.0", "net6.0"],
    target_versions: ["net8.0", "net9.0", "net10.0"],
    technology: "Graphics / System.Drawing",
    architecture: "Class Library / Web",
    tags: ["System.Drawing.Common", "CA1416", "SkiaSharp", "ImageSharp", "Linux"],
    content:
      "System.Drawing.Common only supports Windows starting in .NET 7+ and throws PlatformNotSupportedException on Linux/macOS. Keep it only for Windows-targeted workloads or replace with cross-platform SkiaSharp or SixLabors.ImageSharp.",
  }),
  seedChunk({
    id: "rag-wcf-migration",
    title: "WCF (System.ServiceModel) to CoreWCF / gRPC / REST",
    category: "deprecated_apis",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (WCF to CoreWCF)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/dotnet/core/porting/wcf-migration",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net40", "net45", "net48"],
    target_versions: ["net8.0", "net9.0", "net10.0", "net11.0"],
    technology: "WCF / CoreWCF",
    architecture: "Service Contract",
    tags: ["WCF", "System.ServiceModel", "ServiceContract", "OperationContract", "CoreWCF", "gRPC"],
    content:
      "WCF server hosting (System.ServiceModel.ServiceHost) is unsupported in .NET 8/10. Recommended options: (1) CoreWCF for wire-compatible SOAP/WS-* contracts on ASP.NET Core, (2) gRPC for high-performance RPC, or (3) ASP.NET Core REST APIs.",
  }),
  seedChunk({
    id: "rag-webforms-unsupported",
    title: "ASP.NET Web Forms (.aspx / ViewState) explicit unsupported migration boundary",
    category: "breaking_changes",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (Web Forms to Blazor)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/dotnet/architecture/blazor-for-web-forms-developers/",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.5,
    source_versions: ["net35", "net40", "net45", "net48"],
    target_versions: ["net10.0"],
    technology: "ASP.NET Web Forms",
    architecture: "Web Forms -> Blazor / Razor Pages",
    tags: ["WebForms", "aspx", "ViewState", "System.Web.UI", "Blazor", "unsupported"],
    content:
      "ASP.NET Web Forms (.aspx, ViewState, server controls, Page_Load postback lifecycle) has no direct runtime equivalent in .NET 10. Automated conversion is not safe or supported; migrate via manual Blazor or Razor Pages architectural rewrite.",
  }),
  seedChunk({
    id: "rag-vbnet-unsupported",
    title: "VB.NET (.vbproj) migration boundary and specialist guidance",
    category: "net_framework",
    source_category: "microsoft_learn",
    source_name: "Microsoft Learn (Visual Basic in .NET)",
    publisher: "Microsoft Corporation",
    source_url: "https://learn.microsoft.com/en-us/dotnet/visual-basic/",
    license: "CC BY 4.0",
    attribution: "Microsoft Corporation — Microsoft Learn",
    authority_weight: 1.45,
    source_versions: ["net45", "net48"],
    target_versions: ["net10.0"],
    technology: "VB.NET",
    architecture: "Unsupported for Automated Web/MVC",
    tags: ["vbproj", "VB.NET", "Visual Basic", "specialist"],
    content:
      "While .NET supports VB.NET class libraries and console apps, ASP.NET Core MVC/Razor Pages templates are C#-only. VB.NET web workloads require specialist C# conversion or keeping business class libraries separate.",
  }),
  seedChunk({
    id: "rag-dotnet-10-lts-features",
    title: "What's new in .NET 10 LTS & ASP.NET Core 10",
    category: "net_modern",
    source_category: "github",
    source_name: "GitHub dotnet/core & dotnet/aspnetcore",
    publisher: ".NET Foundation",
    source_url: "https://github.com/dotnet/core/tree/main/release-notes/10.0",
    license: "MIT License",
    attribution: ".NET Foundation — dotnet/core & dotnet/aspnetcore",
    authority_weight: 1.45,
    source_versions: ["net8.0", "net9.0"],
    target_versions: ["net10.0"],
    technology: ".NET 10 LTS / ASP.NET Core 10",
    architecture: "All",
    tags: ["dotnet-10", "lts", "net10.0", "ef10", "aspnetcore10", "openapi"],
    content:
      ".NET 10 is the Long Term Support (LTS) release supported through November 2028. Targets <TargetFramework>net10.0</TargetFramework>, pairs with Microsoft.EntityFrameworkCore 10.0.0 and Microsoft.NET.Sdk.Web built-in OpenAPI/Minimal API/MVC enhancements.",
  }),
];

export const RAG_EVAL_CASES: RagEvalCase[] = [
  {
    query: "Convert packages.config and legacy ToolsVersion csproj to SDK style net10.0",
    source_version: "net48",
    target_version: "net10.0",
    expected_ids: ["rag-sdk-csproj"],
  },
  {
    query: "System.Data.SqlClient SqlConnection Encrypt TrustServerCertificate",
    source_version: "net48",
    target_version: "net10.0",
    expected_ids: ["rag-sqlclient"],
  },
  {
    query: "System.Web.Mvc Controller ActionResult Global.asax RouteConfig",
    source_version: "net48",
    target_version: "net10.0",
    expected_ids: ["rag-aspnet-mvc-to-core"],
  },
  {
    query: "ApiController IHttpActionResult System.Web.Http WebApiConfig",
    source_version: "net48",
    target_version: "net10.0",
    expected_ids: ["rag-webapi2-to-core"],
  },
  {
    query: "BinaryFormatter SYSLIB0011 deserialization vulnerability replacement",
    source_version: "net472",
    target_version: "net10.0",
    expected_ids: ["rag-binary-formatter"],
  },
  {
    query: "Entity Framework 6 DbModelBuilder EF Core ToListAsync production migrations",
    source_version: "net48",
    target_version: "net10.0",
    expected_ids: ["rag-ef6-to-efcore"],
  },
  {
    query: "Upgrade Assistant successor GitHub Copilot app modernization",
    source_version: "net48",
    target_version: "net10.0",
    expected_ids: ["rag-upgrade-assistant-successor"],
  },
  {
    query: "FormsAuthentication Session HttpSessionState UseSession CookieAuthentication",
    source_version: "net48",
    target_version: "net10.0",
    expected_ids: ["rag-auth-session-adapters"],
  },
  {
    query: "HttpContext.Current static accessor IHttpContextAccessor dependency injection",
    source_version: "net48",
    target_version: "net10.0",
    expected_ids: ["rag-httpcontext-accessor"],
  },
  {
    query: "Styles.Render Scripts.Render BundleConfig _ViewImports TagHelpers cshtml",
    source_version: "net48",
    target_version: "net10.0",
    expected_ids: ["rag-razor-views-bundles"],
  },
  {
    query: "Clean Architecture Onion Repository UnitOfWork ProjectReference bottom-up order",
    source_version: "net48",
    target_version: "net10.0",
    expected_ids: ["rag-clean-onion-architecture"],
  },
  {
    query: "jQuery AJAX PropertyNamingPolicy PascalCase camelCase ValidateAntiForgeryToken",
    source_version: "net48",
    target_version: "net10.0",
    expected_ids: ["rag-jquery-ajax-antiforgery"],
  },
  {
    query: "WebApplicationFactory Program integration tests xunit NUnit MSTest",
    source_version: "net5.0",
    target_version: "net10.0",
    expected_ids: ["rag-testing-webapplicationfactory"],
  },
  {
    query: "SYSLIB0014 WebClient HttpWebRequest IHttpClientFactory",
    source_version: "net35",
    target_version: "net10.0",
    expected_ids: ["rag-webclient-httpclient"],
  },
];

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_.]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

export class RagIndexStore {
  private chunks: KnowledgeChunk[] = [];
  lastIngestReport: IngestReport | null = null;

  constructor(private readonly indexPath = INDEX_FILE) {
    this.loadOrInitialize();
  }

  private loadOrInitialize(): void {
    const byId = new Map<string, KnowledgeChunk>();
    for (const chunk of SEED_KNOWLEDGE_BASE) {
      byId.set(chunk.id, chunk);
    }

    try {
      if (fs.existsSync(this.indexPath)) {
        const raw = fs.readFileSync(this.indexPath, "utf-8");
        const parsed = JSON.parse(raw) as { chunks?: KnowledgeChunk[]; lastIngestReport?: IngestReport };
        if (Array.isArray(parsed.chunks)) {
          for (const c of parsed.chunks) {
            if (!c || !c.id || !c.content) continue;
            const hydrated: KnowledgeChunk = {
              ...c,
              embedding: c.embedding?.length
                ? c.embedding
                : computeLocalEmbedding(`${c.title}\n${(c.tags || []).join(" ")}\n${c.content}`),
            };
            byId.set(hydrated.id, hydrated);
          }
        }
        if (parsed.lastIngestReport) {
          this.lastIngestReport = parsed.lastIngestReport;
        }
      }
    } catch {
      // Fall back safely to seed chunks if index file is malformed
    }

    this.chunks = Array.from(byId.values());
  }

  private persist(): void {
    try {
      const dir = path.dirname(this.indexPath);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        this.indexPath,
        JSON.stringify({ chunks: this.chunks, lastIngestReport: this.lastIngestReport }, null, 2),
        "utf-8",
      );
    } catch {
      // Non-fatal in read-only test scenarios
    }
  }

  list(): KnowledgeChunk[] {
    return [...this.chunks];
  }

  upsertChunks(incoming: KnowledgeChunk[]): {
    added: number;
    updated: number;
    skippedDuplicates: number;
  } {
    const byHash = new Set(this.chunks.map((c) => c.content_hash));
    const byId = new Map(this.chunks.map((c) => [c.id, c]));
    let added = 0;
    let updated = 0;
    let skippedDuplicates = 0;

    for (const chunk of incoming) {
      if (byHash.has(chunk.content_hash)) {
        skippedDuplicates += 1;
        continue;
      }
      if (byId.has(chunk.id)) {
        updated += 1;
      } else {
        added += 1;
      }
      byId.set(chunk.id, chunk);
      byHash.add(chunk.content_hash);
    }

    this.chunks = Array.from(byId.values());
    this.persist();
    return { added, updated, skippedDuplicates };
  }

  async ingestFromSources(sources?: RagSourceCategory[]): Promise<IngestReport> {
    const { chunks, report } = await runLiveMultiSourceIngestion(sources);
    const stats = this.upsertChunks(chunks);
    report.added = stats.added;
    report.updated = stats.updated;
    report.skipped_duplicates = stats.skippedDuplicates;
    this.lastIngestReport = report;
    this.persist();
    return report;
  }

  search(
    query: string,
    sourceVersion = "",
    targetVersion = "net10.0",
    topK = 4,
  ): RetrievedChunk[] {
    const tokens = tokenize(`${query} ${sourceVersion} ${targetVersion}`);
    if (tokens.length === 0) return [];
    const queryVec = computeLocalEmbedding(`${query} ${sourceVersion} ${targetVersion}`);
    const normSource = sourceVersion.toLowerCase();
    const normTarget = targetVersion.toLowerCase();

    const N = this.chunks.length || 1;
    const df = new Map<string, number>();
    const docTokens = this.chunks.map((chunk) => {
      const toks = tokenize(`${chunk.title} ${chunk.tags.join(" ")} ${chunk.technology || ""} ${chunk.content}`);
      const unique = new Set(toks);
      for (const u of unique) {
        df.set(u, (df.get(u) ?? 0) + 1);
      }
      return toks;
    });
    const avgLen =
      docTokens.reduce((sum, t) => sum + t.length, 0) / Math.max(1, docTokens.length);

    const k1 = 1.2;
    const b = 0.75;

    const scored = this.chunks.map((chunk, idx) => {
      const toks = docTokens[idx];
      const freq = new Map<string, number>();
      for (const t of toks) freq.set(t, (freq.get(t) ?? 0) + 1);

      let bm25 = 0;
      const seenQ = new Set(tokens);
      for (const q of seenQ) {
        const tf = freq.get(q) ?? 0;
        const tagBoost = chunk.tags.some((tg) => tg.toLowerCase().includes(q)) ? 1.5 : 0;
        const titleBoost = chunk.title.toLowerCase().includes(q) ? 1.0 : 0;
        const effTf = tf + tagBoost + titleBoost;
        if (effTf <= 0) continue;
        const nq = df.get(q) ?? 0;
        const idf = Math.log(1 + (N - nq + 0.5) / (nq + 0.5));
        const denom = effTf + k1 * (1 - b + b * (toks.length / Math.max(1, avgLen)));
        bm25 += idf * ((effTf * (k1 + 1)) / denom);
      }

      const vecSim = cosineSimilarity(
        queryVec,
        chunk.embedding?.length
          ? chunk.embedding
          : computeLocalEmbedding(`${chunk.title}\n${chunk.tags.join(" ")}\n${chunk.content}`),
      );

      let versionBoost = 0;
      if (
        normSource &&
        chunk.source_versions.some((v) => normSource.includes(v) || v.includes(normSource))
      ) {
        versionBoost += 0.25;
      }
      if (normTarget && chunk.target_versions.includes(normTarget)) {
        versionBoost += 0.1;
      }

      return { chunk, bm25, vecSim, versionBoost };
    });

    // RRF fusion + Microsoft authoritative priority weighting
    const byBm25 = [...scored].sort((a, b) => b.bm25 - a.bm25);
    const byVec = [...scored].sort((a, b) => b.vecSim - a.vecSim);
    const bm25Rank = new Map(byBm25.map((x, i) => [x.chunk.id, i + 1]));
    const vecRank = new Map(byVec.map((x, i) => [x.chunk.id, i + 1]));

    const rrfK = 20;
    const fused: RetrievedChunk[] = scored.map(({ chunk, bm25, vecSim, versionBoost }) => {
      const rB = bm25Rank.get(chunk.id) ?? N;
      const rV = vecRank.get(chunk.id) ?? N;
      const rrf = 1 / (rrfK + rB) + 1 / (rrfK + rV);
      const total =
        bm25 > 0 || vecSim > 0.08
          ? rrf * 100 * (chunk.authority_weight || 1.0) + bm25 * 0.6 + vecSim * 5 + versionBoost * 4
          : 0;
      return {
        ...chunk,
        score: Math.round(total * 100) / 100,
        bm25_score: Math.round(bm25 * 100) / 100,
        vector_score: Math.round(vecSim * 1000) / 1000,
      };
    });

    return fused
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }

  evaluate(k = 3): RagEvaluationReport {
    let sumPrecision = 0;
    let sumRecall = 0;
    let sumRr = 0;
    const cases: RagEvaluationReport["cases"] = [];

    for (const tc of RAG_EVAL_CASES) {
      const results = this.search(tc.query, tc.source_version ?? "", tc.target_version ?? "net10.0", k);
      const ids = results.map((r) => r.id);
      const expectedSet = new Set(tc.expected_ids);
      const hits = ids.filter((id) => expectedSet.has(id)).length;
      const precision = hits / Math.max(1, k);
      const recall = hits / Math.max(1, tc.expected_ids.length);
      let rr = 0;
      for (let i = 0; i < ids.length; i++) {
        if (expectedSet.has(ids[i])) {
          rr = 1 / (i + 1);
          break;
        }
      }
      sumPrecision += precision;
      sumRecall += recall;
      sumRr += rr;
      cases.push({
        query: tc.query,
        expected_ids: tc.expected_ids,
        retrieved_ids: ids,
        reciprocal_rank: Math.round(rr * 1000) / 1000,
        hit: hits > 0,
      });
    }

    const n = RAG_EVAL_CASES.length || 1;
    return {
      k,
      total_queries: RAG_EVAL_CASES.length,
      precision_at_k: Math.round((sumPrecision / n) * 1000) / 1000,
      recall_at_k: Math.round((sumRecall / n) * 1000) / 1000,
      mrr: Math.round((sumRr / n) * 1000) / 1000,
      index_size: this.chunks.length,
      cases,
    };
  }
}

export const ragStore = new RagIndexStore();
export const KNOWLEDGE_BASE = ragStore.list();

export function retrieveMigrationContext(
  query: string,
  sourceVersion = "",
  targetVersion = "net10.0",
  topK = 4,
): RetrievedChunk[] {
  return ragStore.search(query, sourceVersion, targetVersion, topK);
}
