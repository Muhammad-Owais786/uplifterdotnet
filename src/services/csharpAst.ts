/**
 * Syntax-aware C# lexical scanner & structural rewriter + Razor view transformer.
 * Separates comments, strings (standard, verbatim @"...", interpolated, raw """..."""),
 * preprocessor directives, and code tokens so string literals and comments are never
 * corrupted by naive global regex replacements.
 */

export interface CSharpTokenSegment {
  kind: "code" | "comment" | "string" | "preprocessor";
  text: string;
}

export interface CSharpTransformResult {
  code: string;
  changed: boolean;
  appliedTransforms: string[];
  warnings: string[];
  requiredPackages: string[];
}

export function lexCSharpSegments(source: string): CSharpTokenSegment[] {
  const segments: CSharpTokenSegment[] = [];
  const n = source.length;
  let i = 0;
  let codeStart = 0;

  const flushCode = (end: number) => {
    if (end > codeStart) {
      segments.push({ kind: "code", text: source.slice(codeStart, end) });
    }
  };

  while (i < n) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : "";

    // Line comment // ...
    if (ch === "/" && next === "/") {
      flushCode(i);
      const start = i;
      i += 2;
      while (i < n && source[i] !== "\n") i++;
      segments.push({ kind: "comment", text: source.slice(start, i) });
      codeStart = i;
      continue;
    }

    // Block comment /* ... */
    if (ch === "/" && next === "*") {
      flushCode(i);
      const start = i;
      i += 2;
      while (i + 1 < n && !(source[i] === "*" && source[i + 1] === "/")) i++;
      i = Math.min(n, i + 2);
      segments.push({ kind: "comment", text: source.slice(start, i) });
      codeStart = i;
      continue;
    }

    // Preprocessor directive (#if, #pragma, #region, etc.) at line start
    if (ch === "#" && (i === 0 || source[i - 1] === "\n")) {
      flushCode(i);
      const start = i;
      while (i < n && source[i] !== "\n") i++;
      segments.push({ kind: "preprocessor", text: source.slice(start, i) });
      codeStart = i;
      continue;
    }

    // Verbatim string @"..." or $@"..." / @$"..."
    if (
      (ch === "@" && next === '"') ||
      ((ch === "$" && next === "@" && source[i + 2] === '"') ||
        (ch === "@" && next === "$" && source[i + 2] === '"'))
    ) {
      flushCode(i);
      const start = i;
      i += ch === "@" && next === '"' ? 2 : 3;
      while (i < n) {
        if (source[i] === '"') {
          if (source[i + 1] === '"') {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i++;
      }
      segments.push({ kind: "string", text: source.slice(start, i) });
      codeStart = i;
      continue;
    }

    // Raw string literal """..."""
    if (ch === '"' && source.slice(i, i + 3) === '"""') {
      flushCode(i);
      const start = i;
      let quoteLen = 0;
      while (i + quoteLen < n && source[i + quoteLen] === '"') quoteLen++;
      i += quoteLen;
      const closeDelim = '"'.repeat(quoteLen);
      const closeIdx = source.indexOf(closeDelim, i);
      i = closeIdx === -1 ? n : closeIdx + quoteLen;
      segments.push({ kind: "string", text: source.slice(start, i) });
      codeStart = i;
      continue;
    }

    // Standard string "..." or $"..."
    if (ch === '"' || (ch === "$" && next === '"')) {
      flushCode(i);
      const start = i;
      i += ch === "$" ? 2 : 1;
      while (i < n) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === '"') {
          i += 1;
          break;
        }
        i++;
      }
      segments.push({ kind: "string", text: source.slice(start, i) });
      codeStart = i;
      continue;
    }

    // Char literal '.'
    if (ch === "'") {
      flushCode(i);
      const start = i;
      i += 1;
      while (i < n) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === "'") {
          i += 1;
          break;
        }
        i++;
      }
      segments.push({ kind: "string", text: source.slice(start, i) });
      codeStart = i;
      continue;
    }

    i++;
  }

  flushCode(n);
  return segments;
}

function mapCodeOnly(
  segments: CSharpTokenSegment[],
  fn: (codeText: string) => string,
): CSharpTokenSegment[] {
  return segments.map((seg) => (seg.kind === "code" ? { ...seg, text: fn(seg.text) } : seg));
}

function joinSegments(segments: CSharpTokenSegment[]): string {
  return segments.map((s) => s.text).join("");
}

export function transformCSharpSyntaxAware(
  source: string,
  appModel: string,
  filePath = "",
): CSharpTransformResult {
  let segments = lexCSharpSegments(source);
  const applied: string[] = [];
  const warnings: string[] = [];
  const requiredPackages = new Set<string>();

  const applyCodeRule = (
    name: string,
    pattern: RegExp,
    replacer: string | ((substring: string, ...args: any[]) => string),
    pkg?: string,
    warn?: string,
  ) => {
    let hit = false;
    segments = mapCodeOnly(segments, (chunk) => {
      const next = chunk.replace(pattern, replacer as any);
      if (next !== chunk) hit = true;
      return next;
    });
    if (hit) {
      applied.push(name);
      if (pkg) requiredPackages.add(pkg);
      if (warn) warnings.push(warn);
    }
  };

  // 1. Namespaces: System.Web.* -> ASP.NET Core equivalents
  applyCodeRule(
    "using System.Web.Mvc -> Microsoft.AspNetCore.Mvc",
    /\busing\s+System\.Web\.Mvc\s*;/g,
    "using Microsoft.AspNetCore.Mvc;",
  );
  applyCodeRule(
    "using System.Web.Http -> Microsoft.AspNetCore.Mvc",
    /\busing\s+System\.Web\.Http\s*;/g,
    "using Microsoft.AspNetCore.Mvc;",
  );
  applyCodeRule(
    "using System.Web.Routing removed",
    /\busing\s+System\.Web\.Routing\s*;/g,
    "// Migrated: System.Web.Routing -> ASP.NET Core Endpoint Routing",
  );
  applyCodeRule(
    "using System.Web.Optimization removed",
    /\busing\s+System\.Web\.Optimization\s*;/g,
    "// Migrated: System.Web.Optimization -> wwwroot static assets",
  );
  applyCodeRule(
    "using System.Web.Security -> Microsoft.AspNetCore.Authentication",
    /\busing\s+System\.Web\.Security\s*;/g,
    "using Microsoft.AspNetCore.Authentication;\nusing Microsoft.AspNetCore.Authentication.Cookies;",
    undefined,
    `${filePath}: FormsAuthentication replaced with CookieAuthentication; review login/sign-out claims logic.`,
  );
  applyCodeRule(
    "using System.Web -> Microsoft.AspNetCore.Http",
    /\busing\s+System\.Web\s*;/g,
    "using Microsoft.AspNetCore.Http;",
  );

  // 2. ADO.NET SqlClient
  applyCodeRule(
    "System.Data.SqlClient -> Microsoft.Data.SqlClient",
    /\busing\s+System\.Data\.SqlClient\s*;/g,
    "using Microsoft.Data.SqlClient;",
    "Microsoft.Data.SqlClient",
    `${filePath}: Verify Encrypt=True / TrustServerCertificate=True in SQL connection strings for Microsoft.Data.SqlClient.`,
  );

  // 3. Entity Framework 6 -> EF Core structural cues (preserving business DbSet queries)
  applyCodeRule(
    "System.Data.Entity -> Microsoft.EntityFrameworkCore",
    /\busing\s+System\.Data\.Entity\s*;/g,
    "using Microsoft.EntityFrameworkCore;",
    "Microsoft.EntityFrameworkCore.SqlServer",
    `${filePath}: EF6 namespace updated to EF Core; verify OnModelCreating & lazy-loading semantics.`,
  );
  applyCodeRule(
    "System.Data.Entity.Infrastructure removed/reviewed",
    /\busing\s+System\.Data\.Entity\.Infrastructure\s*;/g,
    "// Review EF Core equivalent: using Microsoft.EntityFrameworkCore.ChangeTracking;",
  );
  applyCodeRule(
    "DbModelBuilder -> ModelBuilder",
    /\bDbModelBuilder\b/g,
    "ModelBuilder",
  );
  applyCodeRule(
    "IDbSet<T> -> DbSet<T>",
    /\bIDbSet\s*</g,
    "DbSet<",
  );

  // 4. MVC & Web API Controller Actions, Attributes, File Uploads
  applyCodeRule(
    "ActionResult -> IActionResult",
    /\b(public|protected|private|internal)(\s+async\s+Task<|\s+)ActionResult\b/g,
    (_m, vis, mod) => `${vis}${mod}IActionResult`,
  );
  applyCodeRule(
    "PartialViewResult -> PartialViewResult/IActionResult",
    /\b(public|protected)\s+PartialViewResult\b/g,
    "$1 IActionResult",
  );
  applyCodeRule(
    "IHttpActionResult -> IActionResult",
    /\bIHttpActionResult\b/g,
    "IActionResult",
  );
  applyCodeRule(
    "ApiController -> ControllerBase",
    /(:\s*(?:System\.Web\.Http\.)?)ApiController\b/g,
    ": ControllerBase",
  );
  applyCodeRule(
    "[RoutePrefix(...)] -> [Route(...)]",
    /\[RoutePrefix\s*\(/g,
    "[Route(",
  );
  applyCodeRule(
    "[FromUri] -> [FromQuery]",
    /\[FromUri\]/g,
    "[FromQuery]",
  );
  applyCodeRule(
    "HttpPostedFileBase -> IFormFile",
    /\bHttpPostedFileBase\b/g,
    "IFormFile",
  );
  applyCodeRule(
    "JsonRequestBehavior.AllowGet removed",
    /,\s*JsonRequestBehavior\.AllowGet/g,
    "",
  );
  applyCodeRule(
    "[HttpPost, Route(...)] -> [HttpPost(...)]",
    /\[Http(Get|Post|Put|Delete|Patch)\s*,\s*Route\s*\(([^)]+)\)\]/g,
    "[Http$1($2)]",
  );

  if (appModel === "aspnet_web_api") {
    const joined = joinSegments(segments);
    if (/:\s*ControllerBase\b/.test(joined) && !/\[ApiController\]/.test(joined)) {
      applyCodeRule(
        "Add [ApiController] attribute on ControllerBase",
        /(\bpublic\s+class\s+\w+\s*:\s*ControllerBase\b)/g,
        "[ApiController]\n    [Route(\"api/[controller]\")]\n    $1",
      );
    }
  }

  // 5. Deduplicate using Microsoft.AspNetCore.Mvc; if both System.Web.Mvc & System.Web.Http were present
  let out = joinSegments(segments);
  const usingLines = out.split(/\r?\n/);
  const seenUsings = new Set<string>();
  const dedupedLines: string[] = [];
  for (const line of usingLines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("using ") && trimmed.endsWith(";") && !trimmed.includes("=")) {
      if (seenUsings.has(trimmed)) continue;
      seenUsings.add(trimmed);
    }
    dedupedLines.push(line);
  }
  out = dedupedLines.join("\n");

  // Detect non-trivial runtime APIs that require review (never strip business logic silently)
  const codeOnlyText = segments
    .filter((s) => s.kind === "code")
    .map((s) => s.text)
    .join("\n");

  if (/\bHttpContext\.Current\b/.test(codeOnlyText)) {
    warnings.push(
      `${filePath}: Uses HttpContext.Current (removed in ASP.NET Core). Inject IHttpContextAccessor via DI.`,
    );
  }
  if (/\bFormsAuthentication\b/.test(codeOnlyText)) {
    warnings.push(
      `${filePath}: Uses FormsAuthentication; replace SetAuthCookie/SignOut calls with HttpContext.SignInAsync / SignOutAsync.`,
    );
  }
  if (/\bDatabase\.SqlQuery\b/.test(codeOnlyText)) {
    warnings.push(
      `${filePath}: EF6 Database.SqlQuery detected; review mapping to EF Core Database.SqlQuery<T> or FromSqlInterpolated.`,
    );
  }
  if (/\bConfigurationManager\.(AppSettings|ConnectionStrings)\b/.test(codeOnlyText)) {
    requiredPackages.add("System.Configuration.ConfigurationManager");
  }

  return {
    code: out,
    changed: out !== source,
    appliedTransforms: applied,
    warnings,
    requiredPackages: Array.from(requiredPackages),
  };
}

export function transformRazorView(razor: string, filePath = ""): {
  content: string;
  changed: boolean;
  appliedTransforms: string[];
  warnings: string[];
} {
  let out = razor;
  const applied: string[] = [];
  const warnings: string[] = [];

  if (/@Styles\.Render\([^)]*\)/i.test(out)) {
    out = out.replace(
      /@Styles\.Render\s*\(\s*"~\/Content\/css"\s*\)/gi,
      '<link rel="stylesheet" href="~/Content/site.css" />',
    );
    out = out.replace(
      /@Styles\.Render\s*\(([^)]+)\)/gi,
      (_m, arg) => `<!-- Migrated legacy Styles.Render(${arg.trim()}) to static <link> -->\n    <link rel="stylesheet" href="~/Content/Site.css" />`,
    );
    applied.push("Replaced @Styles.Render bundle with static wwwroot stylesheet link");
  }

  if (/@Scripts\.Render\([^)]*\)/i.test(out)) {
    out = out.replace(
      /@Scripts\.Render\s*\(\s*"~\/bundles\/jquery"\s*\)/gi,
      '<script src="~/Scripts/jquery.min.js"></script>',
    );
    out = out.replace(
      /@Scripts\.Render\s*\(\s*"~\/bundles\/bootstrap"\s*\)/gi,
      '<script src="~/Scripts/bootstrap.bundle.min.js"></script>',
    );
    out = out.replace(
      /@Scripts\.Render\s*\(\s*"~\/bundles\/modernizr"\s*\)/gi,
      "<!-- Removed legacy modernizr bundle -->",
    );
    out = out.replace(
      /@Scripts\.Render\s*\(([^)]+)\)/gi,
      (_m, arg) => `<!-- Migrated legacy Scripts.Render(${arg.trim()}) to static <script> -->`,
    );
    applied.push("Replaced @Scripts.Render bundles with wwwroot static script tags");
  }

  if (/\bSystem\.Web\.Mvc\b/.test(out)) {
    out = out.replace(/using\s+System\.Web\.Mvc(?:\.Html)?/g, "using Microsoft.AspNetCore.Mvc");
    applied.push("Updated System.Web.Mvc using inside Razor view");
  }

  if (/\bHtml\.RenderPartial\s*\(/.test(out) || /\bHtml\.Partial\s*\(/.test(out)) {
    warnings.push(`${filePath}: Sync @Html.Partial/@Html.RenderPartial detected; consider async <partial name="..." /> or @await Html.PartialAsync(...).`);
  }

  return {
    content: out,
    changed: out !== razor,
    appliedTransforms: applied,
    warnings,
  };
}
