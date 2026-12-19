import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import AdmZip from "adm-zip";
import { CompatibilityCatalog } from "../src/services/compatibility.js";
import { transformCSharpSyntaxAware } from "../src/services/csharpAst.js";
import { DatasetStore } from "../src/services/datasetStore.js";
import { MigrationOrchestrator } from "../src/services/orchestrator.js";
import { RagIndexStore } from "../src/services/ragKnowledge.js";
import { assessSourceTree } from "../src/services/scanner.js";
import { extractZipToTree } from "../src/services/sourceTree.js";
import { MemoryStore } from "../src/store/memoryStore.js";

const REQUIRED_DELIVERABLES = [
  "MIGRATION_REPORT.md",
  "RUN_INSTRUCTIONS.md",
  "validation-report.json",
  "dependency-report.json",
  "architecture-report.json",
  "change-manifest.json",
  "build.log",
  "test.log",
];

function createQueuedRun(
  store: MemoryStore,
  projectId: string,
  name: string,
  zipBuffer: Buffer,
  targetFramework = "net10.0",
) {
  const tree = extractZipToTree(zipBuffer);
  store.projects.set(projectId, {
    id: projectId,
    tenant_id: "dev",
    name,
    source_kind: "upload",
    source_location: `memory://imports/dev/${projectId}/source`,
    source_ref: "",
    description: "",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  store.projectTrees.set(projectId, tree);

  const runId = `run-${projectId}`;
  store.runs.set(runId, {
    id: runId,
    tenant_id: "dev",
    project_id: projectId,
    target_framework: targetFramework,
    strategy: "preserve",
    status: "queued",
    current_stage: "queued",
    risk_accepted: false,
    requested_by: "e2e-test",
    assessment: null,
    plan: null,
    validation: null,
    result_summary: null,
    error: null,
    created_at: new Date().toISOString(),
    started_at: null,
    finished_at: null,
    stages: store.createInitialStages(),
    artifacts: [],
    events: [],
  });
  return runId;
}

test("e2e scenario 1: held-out legacy ASP.NET MVC 5 EF6 store ZIP-to-ZIP migration produces all 9 deliverables", async () => {
  const zip = new AdmZip();
  zip.addFile("StoreApp.sln", Buffer.from("Microsoft Visual Studio Solution File"));
  zip.addFile(
    "StoreApp/StoreApp.csproj",
    Buffer.from(`<Project ToolsVersion="15.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <OutputType>Library</OutputType>
    <TargetFrameworkVersion>v4.8</TargetFrameworkVersion>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="System.Web" />
    <Reference Include="System.Web.Mvc" />
    <Reference Include="System.Configuration" />
  </ItemGroup>
</Project>`),
  );
  zip.addFile(
    "StoreApp/packages.config",
    Buffer.from(`<packages>
  <package id="Microsoft.AspNet.Mvc" version="5.2.9" />
  <package id="EntityFramework" version="6.4.4" />
  <package id="Newtonsoft.Json" version="12.0.3" />
</packages>`),
  );
  zip.addFile("StoreApp/Global.asax", Buffer.from("<%@ Application %>"));
  zip.addFile("StoreApp/Global.asax.cs", Buffer.from("using System.Web.Mvc;\npublic class MvcApplication {}"));
  zip.addFile("StoreApp/App_Start/RouteConfig.cs", Buffer.from("public class RouteConfig {}"));
  zip.addFile(
    "StoreApp/Web.config",
    Buffer.from(`<configuration>
  <appSettings>
    <add key="Currency" value="USD" />
  </appSettings>
  <connectionStrings>
    <add name="StoreDb" connectionString="Server=.;Database=Store;Password=SecretPass123;" />
  </connectionStrings>
</configuration>`),
  );
  zip.addFile(
    "StoreApp/Data/StoreDbContext.cs",
    Buffer.from(`using System.Data.Entity;

namespace StoreApp.Data
{
    public class StoreDbContext : DbContext
    {
        public IDbSet<SaleLine> SaleLines { get; set; }
        protected override void OnModelCreating(DbModelBuilder modelBuilder) {}
    }
}`),
  );
  zip.addFile(
    "StoreApp/Controllers/CheckoutController.cs",
    Buffer.from(`using System.Web;
using System.Web.Mvc;

namespace StoreApp.Controllers
{
    public class CheckoutController : Controller
    {
        // Note: string literal "System.Web.Mvc" and ActionResult mention in comment should stay intact
        public ActionResult Summary()
        {
            var note = "System.Web.Mvc sample string";
            return Json(new { ok = true, note }, JsonRequestBehavior.AllowGet);
        }

        [HttpPost]
        public ActionResult UploadReceipt(HttpPostedFileBase receipt)
        {
            return Content(receipt.FileName);
        }
    }
}`),
  );
  zip.addFile(
    "StoreApp/Views/Shared/_Layout.cshtml",
    Buffer.from(`@using System.Web.Optimization
<html><head>@Styles.Render("~/Content/css")</head><body>@RenderBody()@Scripts.Render("~/bundles/app")</body></html>`),
  );
  zip.addFile("StoreApp/Content/site.css", Buffer.from("body { font-family: sans-serif; }"));

  const store = new MemoryStore();
  const runId = createQueuedRun(store, "store-mvc5", "StoreApp", zip.toBuffer());
  const orch = new MigrationOrchestrator(store);
  await orch.executeRun(runId);

  const run = store.runs.get(runId)!;
  assert.equal(run.status, "awaiting_review");
  const rs = run.result_summary as Record<string, any>;
  assert.ok(rs.files_analyzed >= 11);
  assert.ok(rs.files_modified >= 4);
  assert.ok(rs.dependencies_migrated >= 3);
  assert.ok(rs.dependency_vulnerabilities >= 1, "Should flag vulnerable Newtonsoft.Json 12.0.3");

  const zipArt = run.artifacts.find((a) => a.name === "migrated-solution.zip");
  assert.ok(zipArt);
  const outTree = extractZipToTree(zipArt.content);

  for (const name of REQUIRED_DELIVERABLES) {
    assert.ok(outTree.has(name), `Missing deliverable inside migrated-solution.zip: ${name}`);
    assert.ok(run.artifacts.some((a) => a.name === name), `Missing run artifact: ${name}`);
  }

  const controller = outTree.get("StoreApp/Controllers/CheckoutController.cs")!.toString("utf-8");
  assert.match(controller, /using Microsoft\.AspNetCore\.Mvc;/);
  assert.match(controller, /public IActionResult Summary\(\)/);
  assert.match(controller, /IFormFile receipt/);
  assert.equal(controller.includes("JsonRequestBehavior.AllowGet"), false);
  // Syntax-aware check: string literal was NOT rewritten
  assert.match(controller, /"System\.Web\.Mvc sample string"/);

  const dbCtx = outTree.get("StoreApp/Data/StoreDbContext.cs")!.toString("utf-8");
  assert.match(dbCtx, /using Microsoft\.EntityFrameworkCore;/);
  assert.match(dbCtx, /DbSet<SaleLine>/);
  assert.match(dbCtx, /ModelBuilder modelBuilder/);

  const prog = outTree.get("StoreApp/Program.cs")!.toString("utf-8");
  assert.match(prog, /WebApplication\.CreateBuilder/);

  const layout = outTree.get("StoreApp/Views/Shared/_Layout.cshtml")!.toString("utf-8");
  assert.equal(layout.includes("@Styles.Render"), false);
  assert.equal(layout.includes("@Scripts.Render"), false);

  const depReport = JSON.parse(outTree.get("dependency-report.json")!.toString("utf-8"));
  assert.ok(depReport.vulnerabilities_flagged >= 1);
});

test("e2e scenario 2: .NET 5 MVC CRUD app with Startup.cs & xUnit tests upgrades to .NET 10", async () => {
  const zip = new AdmZip();
  zip.addFile("Catalog.sln", Buffer.from("Microsoft Visual Studio Solution File"));
  zip.addFile(
    "Catalog.Web/Catalog.Web.csproj",
    Buffer.from(`<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup><TargetFramework>net5.0</TargetFramework></PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer" Version="5.0.17" />
    <PackageReference Include="Swashbuckle.AspNetCore" Version="5.6.3" />
  </ItemGroup>
</Project>`),
  );
  zip.addFile(
    "Catalog.Web/Startup.cs",
    Buffer.from(`using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;

public class Startup
{
    public void ConfigureServices(IServiceCollection services) { services.AddMvc(); }
    public void Configure(IApplicationBuilder app) { app.UseMvc(); }
}`),
  );
  zip.addFile(
    "Catalog.Tests/Catalog.Tests.csproj",
    Buffer.from(`<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net5.0</TargetFramework><IsPackable>false</IsPackable></PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="16.11.0" />
    <PackageReference Include="xunit" Version="2.4.1" />
  </ItemGroup>
</Project>`),
  );

  const store = new MemoryStore();
  const runId = createQueuedRun(store, "net5-crud", "CatalogNet5", zip.toBuffer());
  const orch = new MigrationOrchestrator(store);
  await orch.executeRun(runId);

  const run = store.runs.get(runId)!;
  assert.equal(run.status, "awaiting_review");
  const outTree = extractZipToTree(run.artifacts.find((a) => a.name === "migrated-solution.zip")!.content);
  const webCsproj = outTree.get("Catalog.Web/Catalog.Web.csproj")!.toString("utf-8");
  assert.match(webCsproj, /<TargetFramework>net10\.0<\/TargetFramework>/);
  assert.match(webCsproj, /Version="10\.0\.0"/);
  const testCsproj = outTree.get("Catalog.Tests/Catalog.Tests.csproj")!.toString("utf-8");
  assert.match(testCsproj, /<TargetFramework>net10\.0<\/TargetFramework>/);
  const startup = outTree.get("Catalog.Web/Startup.cs")!.toString("utf-8");
  assert.match(startup, /AddControllersWithViews/);
  assert.match(startup, /MapDefaultControllerRoute/);
});

test("e2e scenario 3: multi-project Clean/Layered solution preserves architecture and topological order with mocked .NET 10 SDK", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mock-e2e-dotnet-"));
  const mockCli = path.join(tmpDir, "mock-dotnet.sh");
  fs.writeFileSync(
    mockCli,
    `#!/usr/bin/env bash
if [ "$1" = "--list-sdks" ]; then echo "10.0.100 [/usr/share/dotnet/sdk]"; exit 0; fi
if [ "$1" = "restore" ]; then echo "Restored all projects"; exit 0; fi
if [ "$1" = "build" ]; then echo "Build succeeded."; exit 0; fi
if [ "$1" = "test" ]; then echo "Passed! - Failed: 0, Passed: 3"; exit 0; fi
exit 0
`,
    { mode: 0o755 },
  );

  const zip = new AdmZip();
  zip.addFile("CleanErp.sln", Buffer.from("Microsoft Visual Studio Solution File"));
  zip.addFile(
    "src/CleanErp.Domain/CleanErp.Domain.csproj",
    Buffer.from(`<Project ToolsVersion="15.0"><PropertyGroup><TargetFrameworkVersion>v4.7.2</TargetFrameworkVersion><OutputType>Library</OutputType></PropertyGroup></Project>`),
  );
  zip.addFile("src/CleanErp.Domain/Entities/Customer.cs", Buffer.from("namespace CleanErp.Domain.Entities { public class Customer {} }"));
  zip.addFile(
    "src/CleanErp.Infrastructure/CleanErp.Infrastructure.csproj",
    Buffer.from(`<Project ToolsVersion="15.0"><PropertyGroup><TargetFrameworkVersion>v4.7.2</TargetFrameworkVersion><OutputType>Library</OutputType></PropertyGroup><ItemGroup><ProjectReference Include="..\\CleanErp.Domain\\CleanErp.Domain.csproj" /></ItemGroup></Project>`),
  );
  zip.addFile(
    "src/CleanErp.Infrastructure/Repositories/CustomerRepository.cs",
    Buffer.from(`using System.Data.SqlClient;\nnamespace CleanErp.Infrastructure.Repositories { public class CustomerRepository {} }`),
  );
  zip.addFile(
    "src/CleanErp.WebApi/CleanErp.WebApi.csproj",
    Buffer.from(`<Project ToolsVersion="15.0"><PropertyGroup><TargetFrameworkVersion>v4.7.2</TargetFrameworkVersion></PropertyGroup><ItemGroup><Reference Include="System.Web.Http" /><ProjectReference Include="..\\CleanErp.Infrastructure\\CleanErp.Infrastructure.csproj" /></ItemGroup></Project>`),
  );
  zip.addFile(
    "src/CleanErp.WebApi/Controllers/CustomersController.cs",
    Buffer.from(`using System.Web.Http;\nnamespace CleanErp.WebApi.Controllers { [RoutePrefix("api/customers")] public class CustomersController : ApiController {} }`),
  );

  const prevCli = process.env.DOTNET_CLI;
  process.env.DOTNET_CLI = mockCli;
  try {
    const store = new MemoryStore();
    const runId = createQueuedRun(store, "clean-erp", "CleanErp", zip.toBuffer());
    const orch = new MigrationOrchestrator(store);
    await orch.executeRun(runId);

    const run = store.runs.get(runId)!;
    assert.equal(run.status, "awaiting_review");
    const rs = run.result_summary as Record<string, any>;
    assert.equal(rs.compiler_gates_passed, true);
    assert.equal(rs.unverified, false);
    assert.equal(rs.primary_architecture, "Onion Architecture");
    assert.ok(rs.architecture_patterns.includes("Repository Pattern"));

    const outTree = extractZipToTree(run.artifacts.find((a) => a.name === "migrated-solution.zip")!.content);
    const archReport = JSON.parse(outTree.get("architecture-report.json")!.toString("utf-8"));
    assert.equal(archReport.primary_style, "Onion Architecture");
    const buildLog = outTree.get("build.log")!.toString("utf-8");
    assert.match(buildLog, /Build succeeded/);
    const repo = outTree.get("src/CleanErp.Infrastructure/Repositories/CustomerRepository.cs")!.toString("utf-8");
    assert.match(repo, /using Microsoft\.Data\.SqlClient;/);
    const api = outTree.get("src/CleanErp.WebApi/Controllers/CustomersController.cs")!.toString("utf-8");
    assert.match(api, /ControllerBase/);
    assert.match(api, /\[Route\("api\/customers"\)\]/);
  } finally {
    if (prevCli === undefined) delete process.env.DOTNET_CLI;
    else process.env.DOTNET_CLI = prevCli;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("csharpAst + knowledge + dataset invariants: syntax-aware lexical protection, 25+ RAG chunks, 60+ dataset pairs", () => {
  const sample = `// Comment mentioning System.Web.Mvc and ActionResult
using System.Web.Mvc;
public class SampleController : Controller {
    public ActionResult Get() { var literal = "System.Web.Mvc"; return Content(literal); }
}`;
  const res = transformCSharpSyntaxAware(sample, "aspnet_mvc", "SampleController.cs");
  assert.match(res.code, /\/\/ Comment mentioning System\.Web\.Mvc and ActionResult/);
  assert.match(res.code, /"System\.Web\.Mvc"/);
  assert.match(res.code, /using Microsoft\.AspNetCore\.Mvc;/);
  assert.match(res.code, /public IActionResult Get\(\)/);

  const rag = new RagIndexStore(path.join(os.tmpdir(), `rag-inv-${Date.now()}.json`));
  assert.ok(rag.list().length >= 25, `Expected >= 25 RAG chunks, got ${rag.list().length}`);
  const ev = rag.evaluate(3);
  assert.ok(ev.recall_at_k >= 0.85);

  const ds = new DatasetStore();
  const stats = ds.stats();
  assert.ok(stats.total >= 60, `Expected >= 60 dataset pairs, got ${stats.total}`);
  const val = ds.validateSplits();
  assert.equal(val.valid, true);
  assert.equal(val.leakage_groups.length, 0);
  assert.equal(val.duplicate_count, 0);

  const assessment = assessSourceTree(new Map([["A/A.csproj", Buffer.from("<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>")]]));
  assert.ok(assessment.architecture.primary_style.length > 0);
  const catalog = new CompatibilityCatalog();
  assert.ok(catalog.getVulnerabilities("Newtonsoft.Json", "12.0.3").length >= 1);
});
