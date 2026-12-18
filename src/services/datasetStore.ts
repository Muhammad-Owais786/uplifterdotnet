import crypto from "node:crypto";

export type DatasetSplit = "train" | "val" | "test";

export interface DatasetExample {
  id: string;
  split: DatasetSplit;
  project_group: string;
  source_version: string;
  target_version: string;
  task: string;
  dependencies: string[];
  old_code: string;
  new_code: string;
  explanation: string;
  verified: boolean;
  created_at: string;
}

const INITIAL_EXAMPLES: Omit<DatasetExample, "id" | "created_at">[] = [
  {
    split: "train",
    project_group: "legacy-config-lib",
    source_version: "net48",
    target_version: "net10.0",
    task: "Convert legacy .csproj and packages.config to SDK-style .NET 10 project",
    dependencies: ["Newtonsoft.Json", "System.Configuration.ConfigurationManager"],
    old_code: `<Project ToolsVersion="15.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <OutputType>Library</OutputType>
    <TargetFrameworkVersion>v4.8</TargetFrameworkVersion>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="System.Configuration" />
  </ItemGroup>
</Project>`,
    new_code: `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <OutputType>Library</OutputType>
    <GenerateAssemblyInfo>false</GenerateAssemblyInfo>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
    <PackageReference Include="System.Configuration.ConfigurationManager" Version="10.0.0" />
  </ItemGroup>
</Project>`,
    explanation:
      "Migrated verbose MSBuild project to Microsoft.NET.Sdk targeting net10.0 and replaced System.Configuration GAC assembly reference with PackageReference.",
    verified: true,
  },
  {
    split: "train",
    project_group: "sql-data-access",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate System.Data.SqlClient to Microsoft.Data.SqlClient",
    dependencies: ["Microsoft.Data.SqlClient"],
    old_code: `using System.Data.SqlClient;

public class OrderRepository
{
    public int CountOrders(string connStr)
    {
        using var conn = new SqlConnection(connStr);
        conn.Open();
        using var cmd = new SqlCommand("SELECT COUNT(*) FROM Orders", conn);
        return (int)cmd.ExecuteScalar();
    }
}`,
    new_code: `using Microsoft.Data.SqlClient;

public class OrderRepository
{
    public async Task<int> CountOrdersAsync(string connStr, CancellationToken ct = default)
    {
        await using var conn = new SqlConnection(connStr);
        await conn.OpenAsync(ct);
        await using var cmd = new SqlCommand("SELECT COUNT(*) FROM Orders", conn);
        return (int)(await cmd.ExecuteScalarAsync(ct) ?? 0);
    }
}`,
    explanation:
      "Replaced deprecated System.Data.SqlClient namespace with Microsoft.Data.SqlClient and adopted async ADO.NET operations with CancellationToken.",
    verified: true,
  },
  {
    split: "train",
    project_group: "ef6-hr-service",
    source_version: "net5.0",
    target_version: "net10.0",
    task: "Update synchronous EF query to async EF Core operation",
    dependencies: ["Microsoft.EntityFrameworkCore"],
    old_code: `public List<User> GetUsers()
{
    return db.Users.Where(u => u.IsActive).ToList();
}`,
    new_code: `public async Task<List<User>> GetUsersAsync(CancellationToken ct = default)
{
    return await db.Users.Where(u => u.IsActive).ToListAsync(ct);
}`,
    explanation:
      "Updated synchronous database query to async EF Core ToListAsync with CancellationToken to prevent thread-pool starvation.",
    verified: true,
  },
  {
    split: "train",
    project_group: "legacy-serialization",
    source_version: "net472",
    target_version: "net10.0",
    task: "Replace BinaryFormatter (SYSLIB0011) with System.Text.Json",
    dependencies: ["System.Text.Json"],
    old_code: `using System.IO;
using System.Runtime.Serialization.Formatters.Binary;

public byte[] SerializeState(SessionState state)
{
    using var ms = new MemoryStream();
    var formatter = new BinaryFormatter();
    formatter.Serialize(ms, state);
    return ms.ToArray();
}`,
    new_code: `using System.Text.Json;

public byte[] SerializeState(SessionState state)
{
    return JsonSerializer.SerializeToUtf8Bytes(state);
}`,
    explanation:
      "BinaryFormatter is removed in .NET 8/9/10 for security reasons (SYSLIB0011). Replaced with safe System.Text.Json serialization.",
    verified: true,
  },
  {
    split: "val",
    project_group: "netcore31-web-api",
    source_version: "netcoreapp3.1",
    target_version: "net10.0",
    task: "Upgrade .NET Core 3.1 Program/Startup hosting to .NET 10 WebApplication",
    dependencies: ["Microsoft.AspNetCore.App"],
    old_code: `public class Startup
{
    public void ConfigureServices(IServiceCollection services)
    {
        services.AddControllers();
    }

    public void Configure(IApplicationBuilder app)
    {
        app.UseRouting();
        app.UseEndpoints(endpoints => endpoints.MapControllers());
    }
}`,
    new_code: `var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();

var app = builder.Build();
app.MapControllers();
app.Run();`,
    explanation:
      "Consolidated .NET Core 3.1 Startup boilerplate into .NET 10 minimal hosting model via WebApplication.CreateBuilder.",
    verified: true,
  },
  {
    split: "test",
    project_group: "unseen-mvc5-portal",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate ASP.NET MVC 5 Controller to ASP.NET Core Controller",
    dependencies: ["Microsoft.AspNetCore.Mvc"],
    old_code: `using System.Web.Mvc;

namespace LegacyPortal.Controllers
{
    public class HomeController : Controller
    {
        public ActionResult Index()
        {
            ViewBag.Title = "Home";
            return View();
        }
    }
}`,
    new_code: `using Microsoft.AspNetCore.Mvc;

namespace LegacyPortal.Controllers;

public class HomeController : Controller
{
    public IActionResult Index()
    {
        ViewData["Title"] = "Home";
        return View();
    }
}`,
    explanation:
      "Replaced System.Web.Mvc with Microsoft.AspNetCore.Mvc, updated ActionResult to IActionResult, and used file-scoped namespace.",
    verified: true,
  },
  {
    split: "test",
    project_group: "unseen-webclient-http",
    source_version: "net6.0",
    target_version: "net10.0",
    task: "Replace obsolete WebClient (SYSLIB0014) with HttpClient",
    dependencies: [],
    old_code: `using System.Net;

public string FetchStatus(string url)
{
    using var client = new WebClient();
    return client.DownloadString(url);
}`,
    new_code: `using System.Net.Http;

public async Task<string> FetchStatusAsync(HttpClient httpClient, string url, CancellationToken ct = default)
{
    return await httpClient.GetStringAsync(url, ct);
}`,
    explanation:
      "Replaced obsolete System.Net.WebClient with injected HttpClient.GetStringAsync supporting async/await and cancellation.",
    verified: true,
  },
];

export class DatasetStore {
  readonly examples: DatasetExample[] = [];

  constructor() {
    const now = new Date().toISOString();
    for (const item of INITIAL_EXAMPLES) {
      this.examples.push({
        id: crypto.randomUUID(),
        created_at: now,
        ...item,
      });
    }
  }

  list(split?: string): DatasetExample[] {
    if (!split || split === "all") {
      return [...this.examples];
    }
    return this.examples.filter((e) => e.split === split);
  }

  add(input: Omit<DatasetExample, "id" | "created_at">): DatasetExample {
    const entry: DatasetExample = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      ...input,
    };
    this.examples.unshift(entry);
    return entry;
  }

  remove(id: string): boolean {
    const idx = this.examples.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    this.examples.splice(idx, 1);
    return true;
  }

  stats(): Record<string, number> {
    return {
      total: this.examples.length,
      train: this.examples.filter((e) => e.split === "train").length,
      val: this.examples.filter((e) => e.split === "val").length,
      test: this.examples.filter((e) => e.split === "test").length,
      verified: this.examples.filter((e) => e.verified).length,
    };
  }

  exportJsonl(split = "all", format: "jsonl" | "chatml" = "jsonl"): string {
    const rows = this.list(split);
    return rows
      .map((ex) => {
        if (format === "chatml") {
          return JSON.stringify({
            messages: [
              {
                role: "system",
                content:
                  "You are .NET Lift, an expert .NET modernization assistant. Convert legacy .NET code to modern .NET cleanly while preserving behavior.",
              },
              {
                role: "user",
                content: `Source: ${ex.source_version}\nTarget: ${ex.target_version}\nTask: ${ex.task}\nDependencies: ${ex.dependencies.join(", ") || "none"}\n\n\`\`\`csharp\n${ex.old_code}\n\`\`\``,
              },
              {
                role: "assistant",
                content: `\`\`\`csharp\n${ex.new_code}\n\`\`\`\n\nExplanation: ${ex.explanation}`,
              },
            ],
            metadata: {
              project_group: ex.project_group,
              split: ex.split,
              source_version: ex.source_version,
              target_version: ex.target_version,
            },
          });
        }
        return JSON.stringify({
          split: ex.split,
          project_group: ex.project_group,
          source_version: ex.source_version,
          target_version: ex.target_version,
          task: ex.task,
          dependencies: ex.dependencies,
          old_code: ex.old_code,
          new_code: ex.new_code,
          explanation: ex.explanation,
          verified: ex.verified,
        });
      })
      .join("\n");
  }
}
