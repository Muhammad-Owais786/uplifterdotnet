import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type DatasetSplit = "train" | "val" | "test";

export interface DatasetExample {
  id: string;
  split: DatasetSplit;
  project_group: string;
  source_repo: string;
  license: string;
  source_version: string;
  target_version: string;
  task: string;
  category: "migration_pair" | "compiler_error_fix";
  dependencies: string[];
  old_code: string;
  new_code: string;
  explanation: string;
  verified: boolean;
  created_at: string;
}

export interface SplitValidationReport {
  valid: boolean;
  leakage_groups: Array<{ project_group: string; splits: DatasetSplit[] }>;
  duplicate_count: number;
  counts: Record<string, number>;
}

const DATASET_FILE = path.resolve("datasets/raw/dotnet_lift.jsonl");

const INITIAL_EXAMPLES: Omit<DatasetExample, "id" | "created_at">[] = [
  // ======================== TRAIN SPLIT (46 examples) ========================
  {
    split: "train",
    project_group: "dotnet-docs-legacy-config-lib",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/porting/project-file",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Convert legacy .csproj and packages.config to SDK-style .NET 10 project",
    category: "migration_pair",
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
      "Migrated verbose MSBuild project to Microsoft.NET.Sdk targeting net10.0 and replaced System.Configuration GAC reference with PackageReference.",
    verified: true,
  },
  {
    split: "train",
    project_group: "mslearn-sql-data-access",
    source_repo: "https://learn.microsoft.com/en-us/sql/connect/ado-net/overview",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate System.Data.SqlClient to Microsoft.Data.SqlClient",
    category: "migration_pair",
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
    project_group: "codewithmukesh-efcore-patterns",
    source_repo: "https://codewithmukesh.com/blog/entity-framework-core-migrations/",
    license: "Attribution (codewithmukesh.com)",
    source_version: "net5.0",
    target_version: "net10.0",
    task: "Update synchronous EF query to async EF Core operation",
    category: "migration_pair",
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
    project_group: "dotnet-syslib0011-serialization",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/compatibility/serialization/8.0/binaryformatter-disabled",
    license: "CC BY 4.0",
    source_version: "net472",
    target_version: "net10.0",
    task: "Fix SYSLIB0011 / CS0618: Replace BinaryFormatter with System.Text.Json",
    category: "compiler_error_fix",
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
    split: "train",
    project_group: "dotnet-webconfig-appsettings",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/configuration",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix CS0103/CS0246: Replace ConfigurationManager.AppSettings with injected IConfiguration",
    category: "compiler_error_fix",
    dependencies: ["Microsoft.Extensions.Configuration.Abstractions"],
    old_code: `using System.Configuration;

public class MailOptionsReader
{
    public string GetSender() => ConfigurationManager.AppSettings["SmtpSender"];
}`,
    new_code: `using Microsoft.Extensions.Configuration;

public class MailOptionsReader(IConfiguration configuration)
{
    public string GetSender() => configuration["AppSettings:SmtpSender"] ?? string.Empty;
}`,
    explanation:
      "Migrated static Web.config ConfigurationManager.AppSettings lookup to primary-constructor DI with IConfiguration reading appsettings.json.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-webapi2-controllers",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/webapi",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate ASP.NET Web API 2 ApiController to ASP.NET Core [ApiController]",
    category: "migration_pair",
    dependencies: ["Microsoft.AspNetCore.Mvc"],
    old_code: `using System.Web.Http;

namespace LegacyApi.Controllers
{
    [RoutePrefix("api/products")]
    public class ProductsController : ApiController
    {
        [HttpGet, Route("{id:int}")]
        public IHttpActionResult Get(int id)
        {
            if (id <= 0) return BadRequest("Invalid id");
            return Ok(new { Id = id });
        }
    }
}`,
    new_code: `using Microsoft.AspNetCore.Mvc;

namespace LegacyApi.Controllers;

[ApiController]
[Route("api/products")]
public class ProductsController : ControllerBase
{
    [HttpGet("{id:int}")]
    public IActionResult Get(int id)
    {
        if (id <= 0) return BadRequest("Invalid id");
        return Ok(new { Id = id });
    }
}`,
    explanation:
      "Replaced System.Web.Http.ApiController and [RoutePrefix] with ControllerBase, [ApiController], [Route], and IActionResult.",
    verified: true,
  },
  {
    split: "train",
    project_group: "mslearn-ef6-dbcontext-mapping",
    source_repo: "https://learn.microsoft.com/en-us/ef/efcore-and-ef6/porting/port-edmx",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate EF6 DbContext, IDbSet<T>, and DbModelBuilder to EF Core 10",
    category: "migration_pair",
    dependencies: ["Microsoft.EntityFrameworkCore", "Microsoft.EntityFrameworkCore.SqlServer"],
    old_code: `using System.Data.Entity;

public class BillingContext : DbContext
{
    public BillingContext() : base("name=BillingDb") {}
    public IDbSet<Invoice> Invoices { get; set; }

    protected override void OnModelCreating(DbModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Invoice>().ToTable("Invoices");
    }
}`,
    new_code: `using Microsoft.EntityFrameworkCore;

public class BillingContext(DbContextOptions<BillingContext> options) : DbContext(options)
{
    public DbSet<Invoice> Invoices => Set<Invoice>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Invoice>().ToTable("Invoices");
    }
}`,
    explanation:
      "Replaced System.Data.Entity DbModelBuilder/IDbSet with Microsoft.EntityFrameworkCore ModelBuilder/DbSet and injected DbContextOptions.",
    verified: true,
  },
  {
    split: "train",
    project_group: "mslearn-mvc5-httppostedfile",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/mvc/models/file-uploads",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate MVC 5 HttpPostedFileBase upload action to IFormFile",
    category: "migration_pair",
    dependencies: [],
    old_code: `using System.Web;
using System.Web.Mvc;

public class DocumentsController : Controller
{
    [HttpPost]
    public ActionResult Upload(HttpPostedFileBase file)
    {
        if (file == null || file.ContentLength == 0) return RedirectToAction("Index");
        return Content(file.FileName);
    }
}`,
    new_code: `using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

public class DocumentsController : Controller
{
    [HttpPost]
    public IActionResult Upload(IFormFile? file)
    {
        if (file == null || file.Length == 0) return RedirectToAction("Index");
        return Content(file.FileName);
    }
}`,
    explanation:
      "Replaced System.Web.HttpPostedFileBase and ContentLength with Microsoft.AspNetCore.Http.IFormFile and Length.",
    verified: true,
  },
  {
    split: "train",
    project_group: "mslearn-mvc5-json-allowget",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/mvc",
    license: "CC BY 4.0",
    source_version: "net472",
    target_version: "net10.0",
    task: "Remove JsonRequestBehavior.AllowGet from MVC controller JSON responses",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.Web.Mvc;

public class LookupController : Controller
{
    public JsonResult Health()
    {
        return Json(new { ok = true }, JsonRequestBehavior.AllowGet);
    }
}`,
    new_code: `using Microsoft.AspNetCore.Mvc;

public class LookupController : Controller
{
    public JsonResult Health()
    {
        return Json(new { ok = true });
    }
}`,
    explanation:
      "ASP.NET Core allows GET JSON serialization by default and removed JsonRequestBehavior.",
    verified: true,
  },
  {
    split: "train",
    project_group: "mslearn-httpcontext-session-di",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/http-modules",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Replace HttpContext.Current.Session static lookup with IHttpContextAccessor",
    category: "migration_pair",
    dependencies: ["Microsoft.AspNetCore.Http.Abstractions"],
    old_code: `using System.Web;

public class UserSessionService
{
    public string GetActiveRegion()
    {
        return HttpContext.Current?.Session["Region"] as string ?? "US";
    }
}`,
    new_code: `using Microsoft.AspNetCore.Http;

public class UserSessionService(IHttpContextAccessor accessor)
{
    public string GetActiveRegion()
    {
        return accessor.HttpContext?.Session.GetString("Region") ?? "US";
    }
}`,
    explanation:
      "Replaced removed static System.Web.HttpContext.Current.Session with constructor-injected IHttpContextAccessor and ISession extension methods.",
    verified: true,
  },
  {
    split: "train",
    project_group: "mslearn-forms-auth-cookies",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/security/authentication/cookie",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate FormsAuthentication.SetAuthCookie and SignOut to Cookie Authentication",
    category: "migration_pair",
    dependencies: [],
    old_code: `using System.Web.Mvc;
using System.Web.Security;

public class AuthController : Controller
{
    public ActionResult SignIn(string username)
    {
        FormsAuthentication.SetAuthCookie(username, false);
        return RedirectToAction("Index", "Home");
    }
}`,
    new_code: `using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Mvc;

public class AuthController : Controller
{
    public async Task<IActionResult> SignIn(string username)
    {
        var claims = new[] { new Claim(ClaimTypes.Name, username) };
        var identity = new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme);
        await HttpContext.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, new ClaimsPrincipal(identity));
        return RedirectToAction("Index", "Home");
    }
}`,
    explanation:
      "Replaced System.Web.Security.FormsAuthentication with ASP.NET Core ClaimsPrincipal and HttpContext.SignInAsync cookie scheme.",
    verified: true,
  },
  {
    split: "train",
    project_group: "mslearn-razor-bundles",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/client-side/bundling-and-minification",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate Razor _Layout.cshtml @Styles.Render/@Scripts.Render to wwwroot static links",
    category: "migration_pair",
    dependencies: [],
    old_code: `@using System.Web.Optimization
<!DOCTYPE html>
<html>
<head>
    @Styles.Render("~/Content/css")
</head>
<body>
    @RenderBody()
    @Scripts.Render("~/bundles/jquery")
</body>
</html>`,
    new_code: `<!DOCTYPE html>
<html>
<head>
    <link rel="stylesheet" href="~/Content/site.css" />
</head>
<body>
    @RenderBody()
    <script src="~/Scripts/jquery.min.js"></script>
</body>
</html>`,
    explanation:
      "Removed System.Web.Optimization @Styles.Render/@Scripts.Render helpers and linked assets directly from wwwroot.",
    verified: true,
  },
  {
    split: "train",
    project_group: "mslearn-html-partial-async",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/mvc/views/partial",
    license: "CC BY 4.0",
    source_version: "netcoreapp3.1",
    target_version: "net10.0",
    task: "Update synchronous @Html.Partial and @Html.Action in Razor to async PartialAsync",
    category: "migration_pair",
    dependencies: [],
    old_code: `<div class="sidebar">
    @Html.Partial("_NavigationMenu")
</div>`,
    new_code: `<div class="sidebar">
    @await Html.PartialAsync("_NavigationMenu")
</div>`,
    explanation:
      "Replaced synchronous @Html.Partial (warning ASP0014 / thread starvation risk) with @await Html.PartialAsync.",
    verified: true,
  },
  {
    split: "train",
    project_group: "codewithmukesh-clean-arch-di",
    source_repo: "https://codewithmukesh.com/blog/clean-architecture-in-aspnet-core/",
    license: "Attribution (codewithmukesh.com)",
    source_version: "net6.0",
    target_version: "net10.0",
    task: "Preserve Clean Architecture Application/Infrastructure DI extension registration on .NET 10",
    category: "migration_pair",
    dependencies: ["Microsoft.Extensions.DependencyInjection.Abstractions", "Microsoft.EntityFrameworkCore"],
    old_code: `namespace CleanApp.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration config)
    {
        services.AddDbContext<AppDbContext>(o => o.UseSqlServer(config.GetConnectionString("Default")));
        services.AddScoped<IUnitOfWork, UnitOfWork>();
        return services;
    }
}`,
    new_code: `using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace CleanApp.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration config)
    {
        services.AddDbContext<AppDbContext>(o => o.UseSqlServer(config.GetConnectionString("Default")));
        services.AddScoped<IUnitOfWork, UnitOfWork>();
        return services;
    }
}`,
    explanation:
      "Preserved Clean Architecture Infrastructure DI module boundary while normalizing explicit namespace imports for .NET 10.",
    verified: true,
  },
  {
    split: "train",
    project_group: "codewithmukesh-repository-uow",
    source_repo: "https://codewithmukesh.com/blog/repository-pattern-in-aspnet-core/",
    license: "Attribution (codewithmukesh.com)",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate generic EF6 Repository pattern to EF Core 10 async generic Repository",
    category: "migration_pair",
    dependencies: ["Microsoft.EntityFrameworkCore"],
    old_code: `using System.Data.Entity;

public class EfRepository<T> : IRepository<T> where T : class
{
    private readonly DbContext _ctx;
    public EfRepository(DbContext ctx) { _ctx = ctx; }
    public T GetById(int id) => _ctx.Set<T>().Find(id);
    public void Save() => _ctx.SaveChanges();
}`,
    new_code: `using Microsoft.EntityFrameworkCore;

public class EfRepository<T>(DbContext ctx) : IRepository<T> where T : class
{
    public async Task<T?> GetByIdAsync(int id, CancellationToken ct = default)
        => await ctx.Set<T>().FindAsync([id], ct);

    public Task<int> SaveAsync(CancellationToken ct = default)
        => ctx.SaveChangesAsync(ct);
}`,
    explanation:
      "Preserved generic Repository contract while migrating System.Data.Entity to Microsoft.EntityFrameworkCore and async FindAsync/SaveChangesAsync.",
    verified: true,
  },
  {
    split: "train",
    project_group: "mslearn-net35-linq-collections",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/porting/",
    license: "CC BY 4.0",
    source_version: "net35",
    target_version: "net10.0",
    task: "Migrate .NET 3.5 Hashtable and ArrayList legacy collection to generic Dictionary/List",
    category: "migration_pair",
    dependencies: [],
    old_code: `using System.Collections;

public class CacheRegistry
{
    private readonly Hashtable _entries = new Hashtable();
    public void Put(string key, string val) { _entries[key] = val; }
    public string Get(string key) => _entries[key] as string;
}`,
    new_code: `using System.Collections.Generic;

public class CacheRegistry
{
    private readonly Dictionary<string, string> _entries = new();
    public void Put(string key, string val) => _entries[key] = val;
    public string? Get(string key) => _entries.GetValueOrDefault(key);
}`,
    explanation:
      "Replaced non-generic .NET 3.5 Hashtable with type-safe Dictionary<string, string> compatible with nullable reference types.",
    verified: true,
  },
  {
    split: "train",
    project_group: "mslearn-net35-csproj-upgrade",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/porting/project-file",
    license: "CC BY 4.0",
    source_version: "net35",
    target_version: "net10.0",
    task: "Upgrade .NET Framework 3.5 Console MSBuild .csproj to SDK-style net10.0",
    category: "migration_pair",
    dependencies: [],
    old_code: `<Project ToolsVersion="3.5" DefaultTargets="Build" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <RootNamespace>BatchRunner</RootNamespace>
    <AssemblyName>BatchRunner</AssemblyName>
    <TargetFrameworkVersion>v3.5</TargetFrameworkVersion>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="System" />
    <Reference Include="System.Core" />
  </ItemGroup>
  <ItemGroup>
    <Compile Include="Program.cs" />
  </ItemGroup>
</Project>`,
    new_code: `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <RootNamespace>BatchRunner</RootNamespace>
    <AssemblyName>BatchRunner</AssemblyName>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
</Project>`,
    explanation:
      "Converted .NET 3.5 Console MSBuild file to minimal SDK-style .NET 10 project without redundant Compile or framework Reference elements.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-global-asax-removal",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/http-modules",
    license: "CC BY 4.0",
    source_version: "net472",
    target_version: "net10.0",
    task: "Migrate Global.asax.cs Application_Start and RouteConfig to Program.cs",
    category: "migration_pair",
    dependencies: [],
    old_code: `using System.Web.Mvc;
using System.Web.Routing;

public class MvcApplication : System.Web.HttpApplication
{
    protected void Application_Start()
    {
        AreaRegistration.RegisterAllAreas();
        RouteConfig.RegisterRoutes(RouteTable.Routes);
    }
}`,
    new_code: `var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllersWithViews();

var app = builder.Build();
app.UseStaticFiles();
app.UseRouting();
app.UseAuthorization();
app.MapControllerRoute(
    name: "default",
    pattern: "{controller=Home}/{action=Index}/{id?}");
app.Run();`,
    explanation:
      "Replaced System.Web.HttpApplication Global.asax.cs startup hook with ASP.NET Core minimal hosting Program.cs pipeline.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-webapi-fromuri-frombody",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/webapi",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix CS0246: Replace Web API [FromUri] attribute with ASP.NET Core [FromQuery]",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.Web.Http;

public class SearchController : ApiController
{
    [HttpGet]
    public IHttpActionResult Query([FromUri] string term, [FromUri] int page = 1)
    {
        return Ok(new { term, page });
    }
}`,
    new_code: `using Microsoft.AspNetCore.Mvc;

[ApiController]
[Route("api/[controller]")]
public class SearchController : ControllerBase
{
    [HttpGet]
    public IActionResult Query([FromQuery] string term, [FromQuery] int page = 1)
    {
        return Ok(new { term, page });
    }
}`,
    explanation:
      "Replaced Web API [FromUri] with ASP.NET Core [FromQuery] and migrated ApiController/IHttpActionResult.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-aspnetcore-startup-21-usemvc",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/22-to-30",
    license: "CC BY 4.0",
    source_version: "netcoreapp2.1",
    target_version: "net10.0",
    task: "Fix CS1061 / ASP0014: Upgrade ASP.NET Core 2.x AddMvc/UseMvc to endpoint routing",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `public class Startup
{
    public void ConfigureServices(IServiceCollection services)
    {
        services.AddMvc().SetCompatibilityVersion(CompatibilityVersion.Version_2_1);
    }

    public void Configure(IApplicationBuilder app)
    {
        app.UseMvc(routes =>
        {
            routes.MapRoute("default", "{controller=Home}/{action=Index}/{id?}");
        });
    }
}`,
    new_code: `public class Startup
{
    public void ConfigureServices(IServiceCollection services)
    {
        services.AddControllersWithViews();
    }

    public void Configure(IApplicationBuilder app)
    {
        app.UseRouting();
        app.UseAuthorization();
        app.UseEndpoints(endpoints =>
        {
            endpoints.MapControllerRoute("default", "{controller=Home}/{action=Index}/{id?}");
        });
    }
}`,
    explanation:
      "Removed obsolete SetCompatibilityVersion and UseMvc, replacing them with AddControllersWithViews, UseRouting, and MapControllerRoute.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-aspnetcore-1x-hosting",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/1x-to-2x/",
    license: "CC BY 4.0",
    source_version: "netcoreapp1.1",
    target_version: "net10.0",
    task: "Migrate .NET Core 1.x WebHostBuilder Program.cs to .NET 10 WebApplication",
    category: "migration_pair",
    dependencies: [],
    old_code: `using System.IO;
using Microsoft.AspNetCore.Hosting;

public class Program
{
    public static void Main(string[] args)
    {
        var host = new WebHostBuilder()
            .UseKestrel()
            .UseContentRoot(Directory.GetCurrentDirectory())
            .UseIISIntegration()
            .UseStartup<Startup>()
            .Build();
        host.Run();
    }
}`,
    new_code: `var builder = WebApplication.CreateBuilder(args);
var startup = new Startup(builder.Configuration);
startup.ConfigureServices(builder.Services);

var app = builder.Build();
startup.Configure(app, app.Environment);
app.Run();`,
    explanation:
      "Replaced legacy .NET Core 1.x WebHostBuilder/UseIISIntegration chain with WebApplication.CreateBuilder while invoking existing Startup.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-net5-web-upgrade",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/50-to-60",
    license: "CC BY 4.0",
    source_version: "net5.0",
    target_version: "net10.0",
    task: "Upgrade .NET 5 MVC project .csproj packages and target framework to .NET 10",
    category: "migration_pair",
    dependencies: ["Microsoft.EntityFrameworkCore.SqlServer", "Swashbuckle.AspNetCore"],
    old_code: `<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net5.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer" Version="5.0.17" />
    <PackageReference Include="Swashbuckle.AspNetCore" Version="5.6.3" />
  </ItemGroup>
</Project>`,
    new_code: `<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer" Version="10.0.0" />
    <PackageReference Include="Swashbuckle.AspNetCore" Version="7.2.0" />
  </ItemGroup>
</Project>`,
    explanation:
      "Updated .NET 5.0 web project TargetFramework and aligned EF Core / Swashbuckle package versions with .NET 10.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-net6-sqlite-test",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/testing/unit-testing-with-dotnet-test",
    license: "CC BY 4.0",
    source_version: "net6.0",
    target_version: "net10.0",
    task: "Upgrade .NET 6 xUnit test project .csproj packages to .NET 10",
    category: "migration_pair",
    dependencies: ["Microsoft.NET.Test.Sdk", "xunit", "xunit.runner.visualstudio"],
    old_code: `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net6.0</TargetFramework>
    <IsPackable>false</IsPackable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.1.0" />
    <PackageReference Include="xunit" Version="2.4.1" />
    <PackageReference Include="xunit.runner.visualstudio" Version="2.4.3" />
  </ItemGroup>
</Project>`,
    new_code: `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <IsPackable>false</IsPackable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.13.0" />
    <PackageReference Include="xunit" Version="2.9.3" />
    <PackageReference Include="xunit.runner.visualstudio" Version="3.0.2" />
  </ItemGroup>
</Project>`,
    explanation:
      "Updated TargetFramework to net10.0 and lifted Microsoft.NET.Test.Sdk and xUnit packages to .NET 10 compatible versions.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-newtonsoft-to-stj",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/standard/serialization/system-text-json/migrate-from-newtonsoft",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate basic Newtonsoft.Json JsonConvert calls to System.Text.Json",
    category: "migration_pair",
    dependencies: ["System.Text.Json"],
    old_code: `using Newtonsoft.Json;

public static class JsonHelper
{
    public static string Encode<T>(T model) => JsonConvert.SerializeObject(model);
    public static T Decode<T>(string raw) => JsonConvert.DeserializeObject<T>(raw);
}`,
    new_code: `using System.Text.Json;

public static class JsonHelper
{
    public static string Encode<T>(T model) => JsonSerializer.Serialize(model);
    public static T? Decode<T>(string raw) => JsonSerializer.Deserialize<T>(raw);
}`,
    explanation:
      "Replaced Newtonsoft.Json JsonConvert calls with built-in System.Text.Json.JsonSerializer.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-log4net-to-ilogger",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/extensions/logging",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate log4net LogManager static logger to Microsoft.Extensions.Logging ILogger<T>",
    category: "migration_pair",
    dependencies: ["Microsoft.Extensions.Logging.Abstractions"],
    old_code: `using log4net;

public class PaymentProcessor
{
    private static readonly ILog Log = LogManager.GetLogger(typeof(PaymentProcessor));

    public void Charge(decimal amount)
    {
        Log.Info($"Charging {amount}");
    }
}`,
    new_code: `using Microsoft.Extensions.Logging;

public class PaymentProcessor(ILogger<PaymentProcessor> logger)
{
    public void Charge(decimal amount)
    {
        logger.LogInformation("Charging {Amount}", amount);
    }
}`,
    explanation:
      "Replaced static log4net LogManager with structured dependency-injected ILogger<T>.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-unity-to-builtin-di",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/fundamentals/dependency-injection",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate legacy UnityContainer registration to Microsoft.Extensions.DependencyInjection",
    category: "migration_pair",
    dependencies: ["Microsoft.Extensions.DependencyInjection"],
    old_code: `using Unity;
using Unity.Lifetime;

public static class UnityConfig
{
    public static IUnityContainer Register()
    {
        var container = new UnityContainer();
        container.RegisterType<IClock, SystemClock>(new ContainerControlledLifetimeManager());
        container.RegisterType<IOrderService, OrderService>(new HierarchicalLifetimeManager());
        return container;
    }
}`,
    new_code: `using Microsoft.Extensions.DependencyInjection;

public static class ServiceCollectionExtensions
{
    public static IServiceCollection AddApplicationServices(this IServiceCollection services)
    {
        services.AddSingleton<IClock, SystemClock>();
        services.AddScoped<IOrderService, OrderService>();
        return services;
    }
}`,
    explanation:
      "Mapped Unity ContainerControlledLifetimeManager to AddSingleton and HierarchicalLifetimeManager to AddScoped in built-in DI.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-autofac-to-builtin-di",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/extensions/dependency-injection",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate Autofac ContainerBuilder module to IServiceCollection extension",
    category: "migration_pair",
    dependencies: ["Microsoft.Extensions.DependencyInjection"],
    old_code: `using Autofac;

public class BillingModule : Module
{
    protected override void Load(ContainerBuilder builder)
    {
        builder.RegisterType<TaxCalculator>().As<ITaxCalculator>().InstancePerLifetimeScope();
        builder.RegisterType<RateTable>().As<IRateTable>().SingleInstance();
    }
}`,
    new_code: `using Microsoft.Extensions.DependencyInjection;

public static class BillingServiceCollectionExtensions
{
    public static IServiceCollection AddBillingModule(this IServiceCollection services)
    {
        services.AddScoped<ITaxCalculator, TaxCalculator>();
        services.AddSingleton<IRateTable, RateTable>();
        return services;
    }
}`,
    explanation:
      "Converted Autofac lifetime registrations into native IServiceCollection AddScoped/AddSingleton registrations.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-timer-to-backgroundservice",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/extensions/workers",
    license: "CC BY 4.0",
    source_version: "net472",
    target_version: "net10.0",
    task: "Migrate legacy System.Timers.Timer polling worker to .NET BackgroundService with PeriodicTimer",
    category: "migration_pair",
    dependencies: ["Microsoft.Extensions.Hosting"],
    old_code: `using System.Timers;

public class CleanupScheduler
{
    private readonly System.Timers.Timer _timer = new(60_000);
    public void Start()
    {
        _timer.Elapsed += (_, _) => RunCleanup();
        _timer.Start();
    }
    private void RunCleanup() {}
}`,
    new_code: `using Microsoft.Extensions.Hosting;

public class CleanupWorker : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(60));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            await RunCleanupAsync(stoppingToken);
        }
    }
    private Task RunCleanupAsync(CancellationToken ct) => Task.CompletedTask;
}`,
    explanation:
      "Replaced unmanaged System.Timers.Timer with graceful shutdown-aware BackgroundService and PeriodicTimer.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-cqrs-mediatr-handler",
    source_repo: "https://github.com/dotnet-architecture/eShopOnContainers",
    license: "MIT",
    source_version: "net6.0",
    target_version: "net10.0",
    task: "Upgrade CQRS MediatR command handler to .NET 10 primary constructor & record command",
    category: "migration_pair",
    dependencies: ["MediatR"],
    old_code: `using MediatR;

public class CreateShipmentCommand : IRequest<int>
{
    public int OrderId { get; set; }
}

public class CreateShipmentHandler : IRequestHandler<CreateShipmentCommand, int>
{
    private readonly IShipmentRepository _repo;
    public CreateShipmentHandler(IShipmentRepository repo) => _repo = repo;

    public async Task<int> Handle(CreateShipmentCommand request, CancellationToken ct)
    {
        return await _repo.CreateAsync(request.OrderId, ct);
    }
}`,
    new_code: `using MediatR;

public sealed record CreateShipmentCommand(int OrderId) : IRequest<int>;

public sealed class CreateShipmentHandler(IShipmentRepository repo)
    : IRequestHandler<CreateShipmentCommand, int>
{
    public Task<int> Handle(CreateShipmentCommand request, CancellationToken ct)
        => repo.CreateAsync(request.OrderId, ct);
}`,
    explanation:
      "Preserved CQRS MediatR command/handler architecture while modernizing to immutable record command and primary constructor.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-onion-domain-service",
    source_repo: "https://codewithmukesh.com/blog/onion-architecture-in-aspnet-core/",
    license: "Attribution (codewithmukesh.com)",
    source_version: "net48",
    target_version: "net10.0",
    task: "Preserve Onion Architecture Service Layer contract while removing System.Web coupling",
    category: "migration_pair",
    dependencies: [],
    old_code: `using System.Web;

namespace OnionApp.Services
{
    public class AuditTrailService : IAuditTrailService
    {
        public string ResolveCaller() => HttpContext.Current?.User?.Identity?.Name ?? "anonymous";
    }
}`,
    new_code: `namespace OnionApp.Services;

public interface ICallerContext
{
    string UserName { get; }
}

public class AuditTrailService(ICallerContext caller) : IAuditTrailService
{
    public string ResolveCaller() => caller.UserName;
}`,
    explanation:
      "Decoupled Onion service layer from System.Web.HttpContext.Current by introducing an infrastructure-agnostic ICallerContext port.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-factory-pattern-http",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/architecture/microservices/implement-resilient-applications/use-httpclientfactory-to-implement-resilient-http-requests",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Replace legacy Gateway Factory instantiating HttpClient per call with IHttpClientFactory",
    category: "migration_pair",
    dependencies: ["Microsoft.Extensions.Http"],
    old_code: `using System.Net.Http;

public class GatewayClientFactory
{
    public HttpClient Create(string baseUrl)
    {
        var client = new HttpClient { BaseAddress = new Uri(baseUrl) };
        return client;
    }
}`,
    new_code: `using System.Net.Http;

public class GatewayClientFactory(IHttpClientFactory httpClientFactory)
{
    public HttpClient Create(string name) => httpClientFactory.CreateClient(name);
}`,
    explanation:
      "Preserved Factory pattern while using IHttpClientFactory to avoid socket exhaustion on .NET 10.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-cs0246-system-web-mvc",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/cs0246",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix CS0246: The type or namespace name 'System.Web.Mvc' could not be found",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `// error CS0246: The type or namespace name 'System.Web.Mvc' could not be found
using System.Web.Mvc;

public class StatusController : Controller
{
    public ActionResult Ping() => Content("pong");
}`,
    new_code: `using Microsoft.AspNetCore.Mvc;

public class StatusController : Controller
{
    public IActionResult Ping() => Content("pong");
}`,
    explanation:
      "Replaced System.Web.Mvc and ActionResult with Microsoft.AspNetCore.Mvc and IActionResult.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-cs0234-system-data-entity",
    source_repo: "https://learn.microsoft.com/en-us/ef/efcore-and-ef6/porting/port-code",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix CS0234: The type or namespace name 'Entity' does not exist in namespace 'System.Data'",
    category: "compiler_error_fix",
    dependencies: ["Microsoft.EntityFrameworkCore"],
    old_code: `// error CS0234: The type or namespace name 'Entity' does not exist in 'System.Data'
using System.Data.Entity;

public class CatalogRepo(DbContext db)
{
    public Task<List<Item>> AllAsync() => db.Set<Item>().AsNoTracking().ToListAsync();
}`,
    new_code: `using Microsoft.EntityFrameworkCore;

public class CatalogRepo(DbContext db)
{
    public Task<List<Item>> AllAsync() => db.Set<Item>().AsNoTracking().ToListAsync();
}`,
    explanation:
      "Switched using directive from System.Data.Entity to Microsoft.EntityFrameworkCore to resolve CS0234.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-cs0246-actionfilter",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/http-modules",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix CS0246: Migrate MVC 5 ActionFilterAttribute OnActionExecuting to ASP.NET Core",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.Web.Mvc;

public class TimingFilter : ActionFilterAttribute
{
    public override void OnActionExecuting(ActionExecutingContext filterContext)
    {
        filterContext.HttpContext.Items["started"] = DateTime.UtcNow;
        base.OnActionExecuting(filterContext);
    }
}`,
    new_code: `using Microsoft.AspNetCore.Mvc.Filters;

public class TimingFilter : ActionFilterAttribute
{
    public override void OnActionExecuting(ActionExecutingContext context)
    {
        context.HttpContext.Items["started"] = DateTime.UtcNow;
        base.OnActionExecuting(context);
    }
}`,
    explanation:
      "Moved filter namespace from System.Web.Mvc to Microsoft.AspNetCore.Mvc.Filters.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-cs0246-authorize-attribute",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/security/authorization/simple",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix CS0246: Migrate System.Web.Mvc [Authorize] and [AllowAnonymous] to Microsoft.AspNetCore.Authorization",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.Web.Mvc;

[Authorize(Roles = "Admin")]
public class AdminController : Controller
{
    [AllowAnonymous]
    public ActionResult PublicStatus() => Content("OK");
}`,
    new_code: `using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

[Authorize(Roles = "Admin")]
public class AdminController : Controller
{
    [AllowAnonymous]
    public IActionResult PublicStatus() => Content("OK");
}`,
    explanation:
      "Added Microsoft.AspNetCore.Authorization using directive for [Authorize] and [AllowAnonymous] in ASP.NET Core.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-cs0103-server-mappath",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/fundamentals/host/web-host",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix CS0103: Replace Server.MapPath with IWebHostEnvironment.WebRootPath",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.IO;
using System.Web.Mvc;

public class ExportController : Controller
{
    public string ResolveTemplate(string file) => Server.MapPath("~/Templates/" + file);
}`,
    new_code: `using System.IO;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;

public class ExportController(IWebHostEnvironment env) : Controller
{
    public string ResolveTemplate(string file)
        => Path.Combine(env.ContentRootPath, "Templates", Path.GetFileName(file));
}`,
    explanation:
      "Replaced removed Controller.Server.MapPath with injected IWebHostEnvironment.ContentRootPath and safe Path.GetFileName.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-cs0246-validateantiforgery",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/security/anti-request-forgery",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix CS0246: Migrate MVC 5 [ValidateAntiForgeryToken] and [Bind(Include=...)] to ASP.NET Core",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.Web.Mvc;

public class ProfileController : Controller
{
    [HttpPost]
    [ValidateAntiForgeryToken]
    public ActionResult Save([Bind(Include = "Id,DisplayName")] ProfileDto dto)
    {
        return RedirectToAction("Index");
    }
}`,
    new_code: `using Microsoft.AspNetCore.Mvc;

public class ProfileController : Controller
{
    [HttpPost]
    [ValidateAntiForgeryToken]
    public IActionResult Save([Bind("Id,DisplayName")] ProfileDto dto)
    {
        return RedirectToAction("Index");
    }
}`,
    explanation:
      "Updated [Bind(Include = ...)] syntax to ASP.NET Core [Bind(\"Id,DisplayName\")] and System.Web.Mvc to Microsoft.AspNetCore.Mvc.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-nu1701-package-compat",
    source_repo: "https://learn.microsoft.com/en-us/nuget/reference/errors-and-warnings/nu1701",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix NU1701: Replace .NET Framework-only Microsoft.AspNet.WebApi.Cors with Microsoft.AspNetCore CORS",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `<ItemGroup>
  <PackageReference Include="Microsoft.AspNet.WebApi.Cors" Version="5.2.9" />
</ItemGroup>`,
    new_code: `<!-- ASP.NET Core includes CORS middleware in Microsoft.NET.Sdk.Web; configure builder.Services.AddCors() in Program.cs -->
<ItemGroup>
</ItemGroup>`,
    explanation:
      "Removed legacy System.Web WebApi.Cors package causing NU1701 on net10.0; ASP.NET Core provides built-in CORS middleware.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-syslib0021-sha256",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/syslib0021",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix SYSLIB0021: Replace obsolete SHA256Managed/RNGCryptoServiceProvider with SHA256.HashData and RandomNumberGenerator",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.Security.Cryptography;

public static byte[] HashAndSalt(byte[] data)
{
    using var rng = new RNGCryptoServiceProvider();
    var salt = new byte[16];
    rng.GetBytes(salt);
    using var sha = new SHA256Managed();
    return sha.ComputeHash(data);
}`,
    new_code: `using System.Security.Cryptography;

public static byte[] HashAndSalt(byte[] data)
{
    var salt = RandomNumberGenerator.GetBytes(16);
    _ = salt;
    return SHA256.HashData(data);
}`,
    explanation:
      "Replaced obsolete SYSLIB0021/SYSLIB0023 crypto primitives with static RandomNumberGenerator.GetBytes and SHA256.HashData.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-syslib0012-codebase",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/syslib0012",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix SYSLIB0012: Replace obsolete Assembly.CodeBase with Assembly.Location / AppContext.BaseDirectory",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.IO;
using System.Reflection;

public static string GetBinDir() => Path.GetDirectoryName(Assembly.GetExecutingAssembly().CodeBase)!;`,
    new_code: `using System;

public static string GetBinDir() => AppContext.BaseDirectory;`,
    explanation:
      "Replaced obsolete Assembly.CodeBase (SYSLIB0012) with AppContext.BaseDirectory for .NET 10.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-net7-minimal-api",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/fundamentals/minimal-apis",
    license: "CC BY 4.0",
    source_version: "net7.0",
    target_version: "net10.0",
    task: "Upgrade .NET 7 Minimal API typed results and project file to .NET 10",
    category: "migration_pair",
    dependencies: [],
    old_code: `// TargetFramework: net7.0
app.MapGet("/items/{id:int}", (int id) => id > 0 ? Results.Ok(new { id }) : Results.NotFound());`,
    new_code: `// TargetFramework: net10.0
app.MapGet("/items/{id:int}", (int id) => id > 0 ? TypedResults.Ok(new { id }) : TypedResults.NotFound());`,
    explanation:
      "Upgraded Minimal API endpoint to TypedResults and .NET 10 target.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-net8-keyed-di",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/80-to-90",
    license: "CC BY 4.0",
    source_version: "net8.0",
    target_version: "net10.0",
    task: "Upgrade .NET 8 worker project with OpenAPI/Swagger notes for .NET 10",
    category: "migration_pair",
    dependencies: ["Microsoft.AspNetCore.OpenApi"],
    old_code: `<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.AspNetCore.OpenApi" Version="8.0.10" />
  </ItemGroup>
</Project>`,
    new_code: `<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.AspNetCore.OpenApi" Version="10.0.0" />
  </ItemGroup>
</Project>`,
    explanation:
      "Lifted .NET 8 web project and Microsoft.AspNetCore.OpenApi package to .NET 10.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-net9-library-upgrade",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/whats-new/dotnet-10/overview",
    license: "CC BY 4.0",
    source_version: "net9.0",
    target_version: "net10.0",
    task: "Upgrade .NET 9 class library with EF Core 9 and MemoryCache to .NET 10",
    category: "migration_pair",
    dependencies: ["Microsoft.EntityFrameworkCore", "Microsoft.Extensions.Caching.Memory"],
    old_code: `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net9.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.EntityFrameworkCore" Version="9.0.0" />
    <PackageReference Include="Microsoft.Extensions.Caching.Memory" Version="9.0.0" />
  </ItemGroup>
</Project>`,
    new_code: `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.EntityFrameworkCore" Version="10.0.0" />
    <PackageReference Include="Microsoft.Extensions.Caching.Memory" Version="10.0.0" />
  </ItemGroup>
</Project>`,
    explanation:
      "Upgraded .NET 9 library TargetFramework and first-party Microsoft.EntityFrameworkCore / Extensions packages to 10.0.0.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-ef6-sqlquery-raw",
    source_repo: "https://learn.microsoft.com/en-us/ef/core/querying/sql-queries",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate EF6 db.Database.SqlQuery<T> to EF Core SqlQueryRaw<T>",
    category: "migration_pair",
    dependencies: ["Microsoft.EntityFrameworkCore.Relational"],
    old_code: `using System.Data.Entity;

public List<OrderSummary> GetSummaries(DbContext db, int year)
{
    return db.Database.SqlQuery<OrderSummary>("SELECT Id, Total FROM Orders WHERE Year = @p0", year).ToList();
}`,
    new_code: `using Microsoft.EntityFrameworkCore;

public Task<List<OrderSummary>> GetSummariesAsync(DbContext db, int year, CancellationToken ct = default)
{
    return db.Database.SqlQueryRaw<OrderSummary>("SELECT Id, Total FROM Orders WHERE Year = @p0", year).ToListAsync(ct);
}`,
    explanation:
      "Migrated EF6 Database.SqlQuery to EF Core Database.SqlQueryRaw with parameterized SQL and async ToListAsync.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-ef6-migrate-seed",
    source_repo: "https://learn.microsoft.com/en-us/ef/core/managing-schemas/migrations/",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Replace EF6 DropCreateDatabaseIfModelChanges initializer with EF Core MigrateAsync on startup",
    category: "migration_pair",
    dependencies: ["Microsoft.EntityFrameworkCore"],
    old_code: `using System.Data.Entity;

public class AppInitializer : DropCreateDatabaseIfModelChanges<AppDbContext>
{
    protected override void Seed(AppDbContext context)
    {
        context.SaveChanges();
    }
}`,
    new_code: `using Microsoft.EntityFrameworkCore;

public static class DbMigrationInitializer
{
    public static async Task EnsureMigratedAsync(IServiceProvider services)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await db.Database.MigrateAsync();
    }
}`,
    explanation:
      "Replaced removed EF6 DropCreateDatabaseIfModelChanges initializer with explicit EF Core Database.MigrateAsync startup helper.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-memorycache-runtime",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/extensions/caching",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate System.Runtime.Caching MemoryCache.Default to Microsoft.Extensions.Caching.Memory IMemoryCache",
    category: "migration_pair",
    dependencies: ["Microsoft.Extensions.Caching.Memory"],
    old_code: `using System.Runtime.Caching;

public class RateCache
{
    public void Set(string key, decimal val)
        => MemoryCache.Default.Set(key, val, DateTimeOffset.UtcNow.AddMinutes(10));
    public decimal? Get(string key) => MemoryCache.Default.Get(key) as decimal?;
}`,
    new_code: `using Microsoft.Extensions.Caching.Memory;

public class RateCache(IMemoryCache cache)
{
    public void Set(string key, decimal val)
        => cache.Set(key, val, TimeSpan.FromMinutes(10));
    public decimal? Get(string key) => cache.TryGetValue(key, out decimal val) ? val : null;
}`,
    explanation:
      "Replaced static System.Runtime.Caching.MemoryCache.Default with injected IMemoryCache.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-nunit-upgrade",
    source_repo: "https://docs.nunit.org/articles/nunit/towards-nunit4/index.html",
    license: "MIT",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate .NET Framework NUnit 3 .csproj and packages.config to SDK-style .NET 10 test project",
    category: "migration_pair",
    dependencies: ["Microsoft.NET.Test.Sdk", "NUnit", "NUnit3TestAdapter"],
    old_code: `<Project ToolsVersion="15.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <TargetFrameworkVersion>v4.8</TargetFrameworkVersion>
    <OutputType>Library</OutputType>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="nunit.framework" />
  </ItemGroup>
</Project>`,
    new_code: `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <IsPackable>false</IsPackable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.13.0" />
    <PackageReference Include="NUnit" Version="4.3.2" />
    <PackageReference Include="NUnit3TestAdapter" Version="5.0.0" />
  </ItemGroup>
</Project>`,
    explanation:
      "Converted legacy NUnit Library project to SDK-style net10.0 test project with Microsoft.NET.Test.Sdk and NUnit3TestAdapter.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-mstest-upgrade",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/testing/unit-testing-with-mstest",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate legacy MSTest v1 VisualStudio.QualityTools.UnitTestFramework to MSTest v3 on .NET 10",
    category: "migration_pair",
    dependencies: ["Microsoft.NET.Test.Sdk", "MSTest.TestAdapter", "MSTest.TestFramework"],
    old_code: `// Reference: Microsoft.VisualStudio.QualityTools.UnitTestFramework
using Microsoft.VisualStudio.TestTools.UnitTesting;

[TestClass]
public class MathTests
{
    [TestMethod]
    public void AddsCorrectly() => Assert.AreEqual(4, 2 + 2);
}`,
    new_code: `// Project requires PackageReferences: Microsoft.NET.Test.Sdk, MSTest.TestFramework, MSTest.TestAdapter
using Microsoft.VisualStudio.TestTools.UnitTesting;

[TestClass]
public class MathTests
{
    [TestMethod]
    public void AddsCorrectly() => Assert.AreEqual(4, 2 + 2);
}`,
    explanation:
      "Kept MSTest [TestClass]/[TestMethod] syntax while migrating assembly reference to MSTest v3 NuGet packages for net10.0.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-webapplicationfactory-integration",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/test/integration-tests",
    license: "CC BY 4.0",
    source_version: "net6.0",
    target_version: "net10.0",
    task: "Upgrade ASP.NET Core integration test using Microsoft.AspNetCore.Mvc.Testing to .NET 10",
    category: "migration_pair",
    dependencies: ["Microsoft.AspNetCore.Mvc.Testing", "xunit"],
    old_code: `using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

public class SmokeTests : IClassFixture<WebApplicationFactory<Startup>>
{
    private readonly WebApplicationFactory<Startup> _factory;
    public SmokeTests(WebApplicationFactory<Startup> factory) => _factory = factory;

    [Fact]
    public async Task HealthReturnsOk()
    {
        var client = _factory.CreateClient();
        var res = await client.GetAsync("/health");
        res.EnsureSuccessStatusCode();
    }
}`,
    new_code: `using Microsoft.AspNetCore.Mvc.Testing;
using Xunit;

public class SmokeTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    [Fact]
    public async Task HealthReturnsOk()
    {
        var client = factory.CreateClient();
        var res = await client.GetAsync("/health");
        res.EnsureSuccessStatusCode();
    }
}`,
    explanation:
      "Updated WebApplicationFactory generic type from legacy Startup to top-level Program on .NET 10.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-odata-or-linq-groupby",
    source_repo: "https://learn.microsoft.com/en-us/ef/core/what-is-new/ef-core-3.x/breaking-changes",
    license: "CC BY 4.0",
    source_version: "netcoreapp2.2",
    target_version: "net10.0",
    task: "Fix EF Core 3+ client evaluation InvalidOperationException by moving formatting after ToListAsync",
    category: "compiler_error_fix",
    dependencies: ["Microsoft.EntityFrameworkCore"],
    old_code: `public List<string> GetLabels(AppDbContext db)
{
    return db.Customers
        .Where(c => c.Active)
        .Select(c => FormatCustomerLabel(c.Code, c.Name))
        .ToList();
}`,
    new_code: `public async Task<List<string>> GetLabelsAsync(AppDbContext db, CancellationToken ct = default)
{
    var rows = await db.Customers
        .Where(c => c.Active)
        .Select(c => new { c.Code, c.Name })
        .ToListAsync(ct);
    return rows.Select(c => FormatCustomerLabel(c.Code, c.Name)).ToList();
}`,
    explanation:
      "Projected primitive columns in SQL and evaluated local helper FormatCustomerLabel after ToListAsync to comply with EF Core 3+ no-client-eval rule.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-automapper-profile",
    source_repo: "https://github.com/AutoMapper/AutoMapper",
    license: "MIT",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate static AutoMapper Mapper.Initialize to Profile + Dependency Injection",
    category: "migration_pair",
    dependencies: ["AutoMapper"],
    old_code: `using AutoMapper;

public static class AutoMapperConfig
{
    public static void Init()
    {
        Mapper.Initialize(cfg => cfg.CreateMap<Customer, CustomerDto>());
    }
}`,
    new_code: `using AutoMapper;

public class CustomerMappingProfile : Profile
{
    public CustomerMappingProfile()
    {
        CreateMap<Customer, CustomerDto>();
    }
}`,
    explanation:
      "Replaced removed static Mapper.Initialize API with an instance Profile registered via services.AddAutoMapper(...).",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-nullable-reference-cs8618",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/nullable-warnings",
    license: "CC BY 4.0",
    source_version: "net6.0",
    target_version: "net10.0",
    task: "Fix CS8618: Non-nullable property must contain a non-null value on DTO with Nullable enabled",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `// warning CS8618: Non-nullable property 'Email' must contain a non-null value when exiting constructor.
public class RegisterRequest
{
    public string Email { get; set; }
    public string DisplayName { get; set; }
}`,
    new_code: `public class RegisterRequest
{
    public required string Email { get; set; }
    public string DisplayName { get; set; } = string.Empty;
}`,
    explanation:
      "Used C# required modifier and default initializer to satisfy Nullable=enable checks cleanly.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-cs0246-modelstate",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/mvc/models/validation",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate System.Web.Http ModelStateDictionary error action to ASP.NET Core ValidationProblem",
    category: "migration_pair",
    dependencies: [],
    old_code: `using System.Web.Http;

public class AccountsController : ApiController
{
    [HttpPost]
    public IHttpActionResult Create(AccountInput input)
    {
        if (!ModelState.IsValid) return BadRequest(ModelState);
        return Created("", input);
    }
}`,
    new_code: `using Microsoft.AspNetCore.Mvc;

[ApiController]
[Route("api/[controller]")]
public class AccountsController : ControllerBase
{
    [HttpPost]
    public IActionResult Create(AccountInput input)
    {
        if (!ModelState.IsValid) return ValidationProblem(ModelState);
        return Created(string.Empty, input);
    }
}`,
    explanation:
      "Migrated Web API 2 ApiController ModelState validation to ASP.NET Core ValidationProblem.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-aspnetcore-cors-policy",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/security/cors",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate Web.config customHeaders CORS setup to ASP.NET Core AddCors policy",
    category: "migration_pair",
    dependencies: [],
    old_code: `// WebApiConfig.cs
// config.EnableCors(new EnableCorsAttribute("https://app.example.com", "*", "*"));`,
    new_code: `// Program.cs
builder.Services.AddCors(options =>
{
    options.AddPolicy("Frontend", policy =>
        policy.WithOrigins("https://app.example.com").AllowAnyHeader().AllowAnyMethod());
});
// app.UseCors("Frontend");`,
    explanation:
      "Converted legacy Web API EnableCorsAttribute to ASP.NET Core named CORS policy.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-multipart-project-ref",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/core/porting/project-file",
    license: "CC BY 4.0",
    source_version: "net472",
    target_version: "net10.0",
    task: "Migrate multi-project layered .csproj ProjectReference paths and GUID cleanup",
    category: "migration_pair",
    dependencies: [],
    old_code: `<Project ToolsVersion="15.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <OutputType>Library</OutputType>
    <TargetFrameworkVersion>v4.7.2</TargetFrameworkVersion>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="..\\Core.Domain\\Core.Domain.csproj">
      <Project>{11111111-2222-3333-4444-555555555555}</Project>
      <Name>Core.Domain</Name>
    </ProjectReference>
  </ItemGroup>
</Project>`,
    new_code: `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <OutputType>Library</OutputType>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="..\\Core.Domain\\Core.Domain.csproj" />
  </ItemGroup>
</Project>`,
    explanation:
      "Simplified verbose MSBuild ProjectReference metadata (<Project>, <Name>) to clean SDK-style ProjectReference.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-system-web-httputility",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/api/system.net.webutility",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Replace System.Web.HttpUtility.HtmlEncode/UrlEncode with System.Net.WebUtility",
    category: "migration_pair",
    dependencies: [],
    old_code: `using System.Web;

public static class EncodingUtil
{
    public static string SafeHtml(string raw) => HttpUtility.HtmlEncode(raw);
    public static string SafeQuery(string q) => HttpUtility.UrlEncode(q);
}`,
    new_code: `using System.Net;

public static class EncodingUtil
{
    public static string SafeHtml(string raw) => WebUtility.HtmlEncode(raw);
    public static string SafeQuery(string q) => WebUtility.UrlEncode(q);
}`,
    explanation:
      "Removed System.Web dependency by switching to System.Net.WebUtility.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-appsettings-connectionstrings",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/configuration",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Replace ConfigurationManager.ConnectionStrings lookup with IConfiguration.GetConnectionString",
    category: "compiler_error_fix",
    dependencies: ["Microsoft.Extensions.Configuration.Abstractions"],
    old_code: `using System.Configuration;

public class DbConnFactory
{
    public string GetConnString() => ConfigurationManager.ConnectionStrings["MainDb"].ConnectionString;
}`,
    new_code: `using Microsoft.Extensions.Configuration;

public class DbConnFactory(IConfiguration configuration)
{
    public string GetConnString()
        => configuration.GetConnectionString("MainDb")
           ?? throw new InvalidOperationException("Connection string 'MainDb' is missing.");
}`,
    explanation:
      "Replaced System.Configuration.ConfigurationManager.ConnectionStrings with IConfiguration.GetConnectionString.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-healthchecks-conversion",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/host-and-deploy/health-checks",
    license: "CC BY 4.0",
    source_version: "net5.0",
    target_version: "net10.0",
    task: "Upgrade ASP.NET Core 5 health checks endpoint from UseEndpoints to MapHealthChecks",
    category: "migration_pair",
    dependencies: [],
    old_code: `app.UseRouting();
app.UseEndpoints(endpoints =>
{
    endpoints.MapHealthChecks("/health");
    endpoints.MapControllers();
});`,
    new_code: `app.MapHealthChecks("/health");
app.MapControllers();`,
    explanation:
      "Simplified .NET 5 UseEndpoints health check mapping to .NET 10 top-level WebApplication route registration.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-syslib0006-thread-abort",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/syslib0006",
    license: "CC BY 4.0",
    source_version: "net472",
    target_version: "net10.0",
    task: "Fix SYSLIB0006: Replace Thread.Abort with cooperative CancellationTokenSource",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.Threading;

public void CancelWorker(Thread worker)
{
    worker.Abort();
}`,
    new_code: `using System.Threading;

public void CancelWorker(CancellationTokenSource cts)
{
    cts.Cancel();
}`,
    explanation:
      "Thread.Abort throws PlatformNotSupportedException in .NET Core/.NET 10 (SYSLIB0006); replaced with cooperative CancellationTokenSource.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-syslib0001-utf7",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/syslib0001",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix SYSLIB0001: Replace obsolete Encoding.UTF7 with Encoding.UTF8",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.Text;

public byte[] EncodePayload(string input) => Encoding.UTF7.GetBytes(input);`,
    new_code: `using System.Text;

public byte[] EncodePayload(string input) => Encoding.UTF8.GetBytes(input);`,
    explanation:
      "Replaced insecure and obsolete Encoding.UTF7 (SYSLIB0001) with Encoding.UTF8.",
    verified: true,
  },
  {
    split: "train",
    project_group: "dotnet-razor-viewbag-viewdata",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/mvc/views/overview",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate MVC 5 @Scripts section and ViewBag title in Razor view to ASP.NET Core TagHelpers",
    category: "migration_pair",
    dependencies: [],
    old_code: `@model LegacyApp.Models.OrderViewModel
@{
    ViewBag.Title = "Orders";
}
@using (Html.BeginForm("Save", "Orders", FormMethod.Post))
{
    @Html.AntiForgeryToken()
    <button type="submit">Submit</button>
}`,
    new_code: `@model LegacyApp.Models.OrderViewModel
@{
    ViewData["Title"] = "Orders";
}
<form asp-controller="Orders" asp-action="Save" method="post">
    @Html.AntiForgeryToken()
    <button type="submit">Submit</button>
</form>`,
    explanation:
      "Replaced Html.BeginForm with ASP.NET Core MVC TagHelper <form> and ViewData[\"Title\"].",
    verified: true,
  },

  // ======================== VALIDATION SPLIT (8 examples, isolated groups) ========================
  {
    split: "val",
    project_group: "netcore31-web-hosting",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/50-to-60",
    license: "CC BY 4.0",
    source_version: "netcoreapp3.1",
    target_version: "net10.0",
    task: "Upgrade .NET Core 3.1 Startup class to .NET 10 WebApplication",
    category: "migration_pair",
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
    split: "val",
    project_group: "net35-linq-obsolete-webrequest",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/syslib0014",
    license: "CC BY 4.0",
    source_version: "net35",
    target_version: "net10.0",
    task: "Fix SYSLIB0014: Replace WebRequest.Create in .NET 3.5/4.x code with HttpClient",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.IO;
using System.Net;

public string DownloadBody(string url)
{
    var req = (HttpWebRequest)WebRequest.Create(url);
    using var resp = (HttpWebResponse)req.GetResponse();
    using var reader = new StreamReader(resp.GetResponseStream());
    return reader.ReadToEnd();
}`,
    new_code: `using System.Net.Http;

public async Task<string> DownloadBodyAsync(HttpClient httpClient, string url, CancellationToken ct = default)
{
    return await httpClient.GetStringAsync(url, ct);
}`,
    explanation:
      "Replaced obsolete HttpWebRequest (SYSLIB0014) with injected HttpClient.GetStringAsync.",
    verified: true,
  },
  {
    split: "val",
    project_group: "val-mvc5-child-action-viewcomponent",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/mvc/views/view-components",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate MVC 5 [ChildActionOnly] menu action to ASP.NET Core ViewComponent",
    category: "migration_pair",
    dependencies: [],
    old_code: `using System.Web.Mvc;

public class MenuController : Controller
{
    [ChildActionOnly]
    public PartialViewResult TopNav() => PartialView("_TopNav");
}`,
    new_code: `using Microsoft.AspNetCore.Mvc;

public class TopNavViewComponent : ViewComponent
{
    public IViewComponentResult Invoke() => View();
}`,
    explanation:
      "Replaced MVC 5 [ChildActionOnly] controller action (unsupported in ASP.NET Core) with a ViewComponent.",
    verified: true,
  },
  {
    split: "val",
    project_group: "val-ef6-include-string",
    source_repo: "https://learn.microsoft.com/en-us/ef/core/querying/related-data/eager",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Upgrade EF6 string-path Include and FirstOrDefault to EF Core async strongly-typed Include",
    category: "migration_pair",
    dependencies: ["Microsoft.EntityFrameworkCore"],
    old_code: `using System.Data.Entity;

public Order GetOrderWithLines(AppDbContext db, int id)
{
    return db.Orders.Include("Lines").FirstOrDefault(o => o.Id == id);
}`,
    new_code: `using Microsoft.EntityFrameworkCore;

public Task<Order?> GetOrderWithLinesAsync(AppDbContext db, int id, CancellationToken ct = default)
{
    return db.Orders.Include(o => o.Lines).FirstOrDefaultAsync(o => o.Id == id, ct);
}`,
    explanation:
      "Migrated System.Data.Entity to Microsoft.EntityFrameworkCore with strongly-typed Include lambda and FirstOrDefaultAsync.",
    verified: true,
  },
  {
    split: "val",
    project_group: "val-cs0246-webapi-httprequestmessage",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/webapi",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix CS0246: Migrate Web API 2 Request.CreateResponse to ASP.NET Core StatusCode/Ok",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.Net;
using System.Net.Http;
using System.Web.Http;

public class WebhookController : ApiController
{
    [HttpPost]
    public HttpResponseMessage Receive(object payload)
        => Request.CreateResponse(HttpStatusCode.Accepted, new { accepted = true });
}`,
    new_code: `using Microsoft.AspNetCore.Mvc;

[ApiController]
[Route("api/[controller]")]
public class WebhookController : ControllerBase
{
    [HttpPost]
    public IActionResult Receive(object payload)
        => Accepted(new { accepted = true });
}`,
    explanation:
      "Replaced Web API 2 Request.CreateResponse<T> with ASP.NET Core ControllerBase.Accepted.",
    verified: true,
  },
  {
    split: "val",
    project_group: "val-net6-layered-csproj",
    source_repo: "https://codewithmukesh.com/blog/onion-architecture-in-aspnet-core/",
    license: "Attribution (codewithmukesh.com)",
    source_version: "net6.0",
    target_version: "net10.0",
    task: "Upgrade .NET 6 Domain & Application class libraries with MediatR to .NET 10",
    category: "migration_pair",
    dependencies: ["MediatR"],
    old_code: `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net6.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="MediatR" Version="11.1.0" />
  </ItemGroup>
</Project>`,
    new_code: `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="MediatR" Version="12.4.1" />
  </ItemGroup>
</Project>`,
    explanation:
      "Upgraded layered .NET 6 Application project to net10.0 and MediatR 12.x.",
    verified: true,
  },
  {
    split: "val",
    project_group: "val-cs1998-async-fix",
    source_repo: "https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/compiler-messages/cs1998",
    license: "CC BY 4.0",
    source_version: "net7.0",
    target_version: "net10.0",
    task: "Fix CS1998 warning: Return Task.FromResult instead of async without await",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `public async Task<bool> IsHealthyAsync()
{
    return true;
}`,
    new_code: `public Task<bool> IsHealthyAsync()
{
    return Task.FromResult(true);
}`,
    explanation:
      "Eliminated unnecessary async state machine allocation by returning Task.FromResult.",
    verified: true,
  },
  {
    split: "val",
    project_group: "val-dotnet8-serilog-upgrade",
    source_repo: "https://github.com/serilog/serilog-aspnetcore",
    license: "Apache-2.0",
    source_version: "net8.0",
    target_version: "net10.0",
    task: "Upgrade Serilog.AspNetCore package reference from .NET 8 to .NET 10",
    category: "migration_pair",
    dependencies: ["Serilog.AspNetCore"],
    old_code: `<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup>
  <ItemGroup><PackageReference Include="Serilog.AspNetCore" Version="8.0.0" /></ItemGroup>
</Project>`,
    new_code: `<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup>
  <ItemGroup><PackageReference Include="Serilog.AspNetCore" Version="9.0.0" /></ItemGroup>
</Project>`,
    explanation:
      "Upgraded Serilog.AspNetCore and target framework to .NET 10.",
    verified: true,
  },

  // ======================== TEST SPLIT (8 examples, strictly held-out project groups) ========================
  {
    split: "test",
    project_group: "unseen-mvc5-portal",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/mvc",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate ASP.NET MVC 5 Controller to ASP.NET Core Controller",
    category: "migration_pair",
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
    source_repo: "https://learn.microsoft.com/en-us/dotnet/fundamentals/syslib-diagnostics/syslib0014",
    license: "CC BY 4.0",
    source_version: "net6.0",
    target_version: "net10.0",
    task: "Replace obsolete WebClient (SYSLIB0014) with HttpClient",
    category: "compiler_error_fix",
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
  {
    split: "test",
    project_group: "unseen-layered-sql-repo",
    source_repo: "https://learn.microsoft.com/en-us/sql/connect/ado-net/overview",
    license: "CC BY 4.0",
    source_version: "net472",
    target_version: "net10.0",
    task: "Migrate ADO.NET System.Data.SqlClient reader with ConfigurationManager to Microsoft.Data.SqlClient and IConfiguration",
    category: "migration_pair",
    dependencies: ["Microsoft.Data.SqlClient", "Microsoft.Extensions.Configuration.Abstractions"],
    old_code: `using System.Configuration;
using System.Data.SqlClient;

public class LedgerReader
{
    public decimal GetBalance(int accountId)
    {
        var cs = ConfigurationManager.ConnectionStrings["LedgerDb"].ConnectionString;
        using var conn = new SqlConnection(cs);
        conn.Open();
        using var cmd = new SqlCommand("SELECT Balance FROM Accounts WHERE Id=@id", conn);
        cmd.Parameters.AddWithValue("@id", accountId);
        return (decimal)cmd.ExecuteScalar();
    }
}`,
    new_code: `using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;

public class LedgerReader(IConfiguration config)
{
    public async Task<decimal> GetBalanceAsync(int accountId, CancellationToken ct = default)
    {
        var cs = config.GetConnectionString("LedgerDb")
            ?? throw new InvalidOperationException("Missing LedgerDb connection string.");
        await using var conn = new SqlConnection(cs);
        await conn.OpenAsync(ct);
        await using var cmd = new SqlCommand("SELECT Balance FROM Accounts WHERE Id=@id", conn);
        cmd.Parameters.AddWithValue("@id", accountId);
        var result = await cmd.ExecuteScalarAsync(ct);
        return result is decimal d ? d : 0m;
    }
}`,
    explanation:
      "Replaced System.Data.SqlClient + ConfigurationManager with Microsoft.Data.SqlClient, IConfiguration, and async execution.",
    verified: true,
  },
  {
    split: "test",
    project_group: "unseen-mvc5-csproj-web",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/mvc",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Convert legacy ASP.NET MVC 5 .csproj with System.Web references to Microsoft.NET.Sdk.Web net10.0",
    category: "migration_pair",
    dependencies: ["Microsoft.EntityFrameworkCore.SqlServer"],
    old_code: `<Project ToolsVersion="15.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">
  <PropertyGroup>
    <OutputType>Library</OutputType>
    <TargetFrameworkVersion>v4.8</TargetFrameworkVersion>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="System.Web.Mvc" />
    <Reference Include="System.Web" />
  </ItemGroup>
</Project>`,
    new_code: `<Project Sdk="Microsoft.NET.Sdk.Web">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer" Version="10.0.0" />
  </ItemGroup>
</Project>`,
    explanation:
      "Converted legacy System.Web.Mvc library project to Microsoft.NET.Sdk.Web targeting net10.0.",
    verified: true,
  },
  {
    split: "test",
    project_group: "unseen-net5-crud-controller",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/migration/50-to-60",
    license: "CC BY 4.0",
    source_version: "net5.0",
    target_version: "net10.0",
    task: "Upgrade .NET 5 EF Core CRUD Controller and inject logger via primary constructor for .NET 10",
    category: "migration_pair",
    dependencies: ["Microsoft.EntityFrameworkCore"],
    old_code: `using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CrudApp.Controllers
{
    public class TicketsController : Controller
    {
        private readonly TicketDbContext _db;
        public TicketsController(TicketDbContext db) { _db = db; }

        public async Task<IActionResult> Index() => View(await _db.Tickets.ToListAsync());
    }
}`,
    new_code: `using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CrudApp.Controllers;

public class TicketsController(TicketDbContext db) : Controller
{
    public async Task<IActionResult> Index(CancellationToken ct)
        => View(await db.Tickets.AsNoTracking().ToListAsync(ct));
}`,
    explanation:
      "Modernized .NET 5 controller to file-scoped namespace, primary constructor, AsNoTracking, and CancellationToken.",
    verified: true,
  },
  {
    split: "test",
    project_group: "unseen-cs0234-httppostedfile-fix",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/mvc/models/file-uploads",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix CS0246: Replace HttpPostedFileBase and System.Web in avatar upload handler",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `// error CS0246: The type or namespace name 'HttpPostedFileBase' could not be found
using System.Web;

public class AvatarService
{
    public bool IsValid(HttpPostedFileBase avatar) => avatar != null && avatar.ContentLength <= 1048576;
}`,
    new_code: `using Microsoft.AspNetCore.Http;

public class AvatarService
{
    public bool IsValid(IFormFile? avatar) => avatar is { Length: > 0 and <= 1048576 };
}`,
    explanation:
      "Replaced System.Web.HttpPostedFileBase and ContentLength with IFormFile and Length.",
    verified: true,
  },
  {
    split: "test",
    project_group: "unseen-onion-uow-interface",
    source_repo: "https://codewithmukesh.com/blog/repository-pattern-in-aspnet-core/",
    license: "Attribution (codewithmukesh.com)",
    source_version: "net48",
    target_version: "net10.0",
    task: "Migrate EF6 UnitOfWork implementation to EF Core 10 async IDisposable/IAsyncDisposable",
    category: "migration_pair",
    dependencies: ["Microsoft.EntityFrameworkCore"],
    old_code: `using System.Data.Entity;

public class AppUnitOfWork : IDisposable
{
    private readonly DbContext _db;
    public AppUnitOfWork(DbContext db) { _db = db; }
    public int Commit() => _db.SaveChanges();
    public void Dispose() => _db.Dispose();
}`,
    new_code: `using Microsoft.EntityFrameworkCore;

public sealed class AppUnitOfWork(DbContext db) : IAsyncDisposable, IDisposable
{
    public Task<int> CommitAsync(CancellationToken ct = default) => db.SaveChangesAsync(ct);
    public void Dispose() => db.Dispose();
    public ValueTask DisposeAsync() => db.DisposeAsync();
}`,
    explanation:
      "Preserved Unit of Work boundary while migrating System.Data.Entity to EF Core 10 with CommitAsync and IAsyncDisposable.",
    verified: true,
  },
  {
    split: "test",
    project_group: "unseen-cs0103-formsauth-fix",
    source_repo: "https://learn.microsoft.com/en-us/aspnet/core/security/authentication/cookie",
    license: "CC BY 4.0",
    source_version: "net48",
    target_version: "net10.0",
    task: "Fix CS0103: Replace FormsAuthentication.SignOut() in MVC logout controller",
    category: "compiler_error_fix",
    dependencies: [],
    old_code: `using System.Web.Mvc;
using System.Web.Security;

public class LogoutController : Controller
{
    [HttpPost]
    public ActionResult Exit()
    {
        FormsAuthentication.SignOut();
        return RedirectToAction("Login", "Account");
    }
}`,
    new_code: `using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Mvc;

public class LogoutController : Controller
{
    [HttpPost]
    public async Task<IActionResult> Exit()
    {
        await HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        return RedirectToAction("Login", "Account");
    }
}`,
    explanation:
      "Replaced FormsAuthentication.SignOut with async CookieAuthenticationDefaults HttpContext.SignOutAsync.",
    verified: true,
  },
];

function computePairHash(oldCode: string, newCode: string): string {
  const norm = `${oldCode.replace(/\s+/g, " ").trim()}==>${newCode.replace(/\s+/g, " ").trim()}`;
  return crypto.createHash("sha256").update(norm).digest("hex");
}

export class DatasetStore {
  readonly examples: DatasetExample[] = [];

  constructor(private readonly persistPath = DATASET_FILE) {
    this.loadOrSeed();
  }

  private loadOrSeed(): void {
    const now = new Date().toISOString();
    const seenHashes = new Set<string>();
    try {
      if (fs.existsSync(this.persistPath)) {
        const lines = fs
          .readFileSync(this.persistPath, "utf-8")
          .split(/\r?\n/)
          .filter((l) => l.trim().length > 0);
        for (const line of lines) {
          const parsed = JSON.parse(line) as DatasetExample;
          if (parsed && parsed.task && parsed.old_code && parsed.new_code) {
            const h = computePairHash(parsed.old_code, parsed.new_code);
            if (seenHashes.has(h)) continue;
            seenHashes.add(h);
            this.examples.push({
              ...parsed,
              id: parsed.id || crypto.randomUUID(),
              created_at: parsed.created_at || now,
              source_repo: parsed.source_repo || "curated",
              license: parsed.license || "CC BY 4.0 / MIT",
              category: parsed.category || "migration_pair",
            });
          }
        }
      }
    } catch {
      // Fall back to initial examples
    }

    const existingTasks = new Set(this.examples.map((e) => e.task));
    let addedSeed = false;
    for (const item of INITIAL_EXAMPLES) {
      const h = computePairHash(item.old_code, item.new_code);
      if (!existingTasks.has(item.task) && !seenHashes.has(h)) {
        seenHashes.add(h);
        existingTasks.add(item.task);
        this.examples.push({
          id: crypto.randomUUID(),
          created_at: now,
          ...item,
        });
        addedSeed = true;
      }
    }
    if (addedSeed || !fs.existsSync(this.persistPath)) {
      this.persist();
    }
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      const content = this.exportJsonl("all", "jsonl");
      fs.writeFileSync(this.persistPath, content + (content ? "\n" : ""), "utf-8");
    } catch {
      // Non-fatal in read-only environments
    }
  }

  list(split?: string): DatasetExample[] {
    if (!split || split === "all") {
      return [...this.examples];
    }
    return this.examples.filter((e) => e.split === split);
  }

  add(input: Omit<DatasetExample, "id" | "created_at">): DatasetExample {
    const conflict = this.examples.find(
      (e) => e.project_group === input.project_group && e.split !== input.split,
    );
    if (conflict) {
      throw new Error(
        `Repository/project_group '${input.project_group}' already exists in split '${conflict.split}'. Cross-split leakage is disallowed.`,
      );
    }
    const h = computePairHash(input.old_code, input.new_code);
    if (this.examples.some((e) => computePairHash(e.old_code, e.new_code) === h)) {
      throw new Error("Duplicate migration pair already exists in the dataset.");
    }
    const entry: DatasetExample = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      ...input,
    };
    this.examples.unshift(entry);
    this.persist();
    return entry;
  }

  remove(id: string): boolean {
    const idx = this.examples.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    this.examples.splice(idx, 1);
    this.persist();
    return true;
  }

  validateSplits(): SplitValidationReport {
    const groupSplits = new Map<string, Set<DatasetSplit>>();
    const seenHashes = new Set<string>();
    let duplicateCount = 0;

    for (const ex of this.examples) {
      if (!groupSplits.has(ex.project_group)) {
        groupSplits.set(ex.project_group, new Set());
      }
      groupSplits.get(ex.project_group)!.add(ex.split);

      const h = computePairHash(ex.old_code, ex.new_code);
      if (seenHashes.has(h)) duplicateCount += 1;
      seenHashes.add(h);
    }

    const leakageGroups: Array<{ project_group: string; splits: DatasetSplit[] }> = [];
    for (const [group, splits] of groupSplits.entries()) {
      if (splits.size > 1) {
        leakageGroups.push({
          project_group: group,
          splits: Array.from(splits).sort(),
        });
      }
    }
    return {
      valid: leakageGroups.length === 0 && duplicateCount === 0,
      leakage_groups: leakageGroups,
      duplicate_count: duplicateCount,
      counts: this.stats(),
    };
  }

  stats(): Record<string, number> {
    return {
      total: this.examples.length,
      train: this.examples.filter((e) => e.split === "train").length,
      val: this.examples.filter((e) => e.split === "val").length,
      test: this.examples.filter((e) => e.split === "test").length,
      verified: this.examples.filter((e) => e.verified).length,
      compiler_error_fixes: this.examples.filter((e) => e.category === "compiler_error_fix").length,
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
                  "You are .NET UPLIFTER, an expert .NET modernization assistant. Convert legacy .NET code to modern .NET cleanly while preserving architecture and behavior.",
              },
              {
                role: "user",
                content: `Source: ${ex.source_version}\nTarget: ${ex.target_version}\nTask: ${ex.task}\nDependencies: ${ex.dependencies.join(", ") || "none"}\n\n\`\`\`csharp\n${ex.old_code}\n\`\`\``,
              },
              {
                role: "assistant",
                content: JSON.stringify({
                  new_code: ex.new_code,
                  explanation: ex.explanation,
                  breaking_changes: [],
                  required_packages: ex.dependencies,
                  confidence_notes: "Verify with dotnet restore/build/test.",
                }),
              },
            ],
            metadata: {
              project_group: ex.project_group,
              split: ex.split,
              source_version: ex.source_version,
              target_version: ex.target_version,
              license: ex.license,
              source_repo: ex.source_repo,
              category: ex.category,
            },
          });
        }
        return JSON.stringify({
          id: ex.id,
          split: ex.split,
          project_group: ex.project_group,
          source_repo: ex.source_repo,
          license: ex.license,
          category: ex.category,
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
