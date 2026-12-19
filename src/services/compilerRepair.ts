import { modernizeCodeWithAi } from "./aiMigrator.js";
import {
  type CompilerDiagnostic,
  type DotnetValidationRunResult,
  runIsolatedDotnetValidation,
} from "./dotnetValidator.js";
import { retrieveMigrationContext } from "./ragKnowledge.js";
import { type FileTree, cloneTree } from "./sourceTree.js";

export interface RepairIterationLog {
  iteration: number;
  error_count_before: number;
  error_count_after: number;
  applied_actions: string[];
  rag_citations: string[];
  rolled_back: boolean;
}

export interface BoundedRepairResult {
  validation: DotnetValidationRunResult;
  iterations: RepairIterationLog[];
  repaired: boolean;
}

const MAX_REPAIR_ITERATIONS = 3;

function applyDeterministicDiagnosticPatch(
  tree: FileTree,
  diag: CompilerDiagnostic,
): string | null {
  const code = diag.code.toUpperCase();
  const matchedPath = resolveTreeFilePath(tree, diag.file);
  if (!matchedPath || !tree.has(matchedPath)) return null;
  const src = tree.get(matchedPath)!.toString("utf-8");

  if (code === "CS0246" || code === "CS0234") {
    if (/System\.Web\.Mvc/i.test(diag.message)) {
      const next = src.replace(/using\s+System\.Web\.Mvc\s*;/g, "using Microsoft.AspNetCore.Mvc;");
      if (next !== src) {
        tree.set(matchedPath, Buffer.from(next, "utf-8"));
        return `Replaced System.Web.Mvc with Microsoft.AspNetCore.Mvc in ${matchedPath} (${code})`;
      }
    }
    if (/System\.Web\.Http/i.test(diag.message)) {
      const next = src.replace(/using\s+System\.Web\.Http\s*;/g, "using Microsoft.AspNetCore.Mvc;");
      if (next !== src) {
        tree.set(matchedPath, Buffer.from(next, "utf-8"));
        return `Replaced System.Web.Http with Microsoft.AspNetCore.Mvc in ${matchedPath} (${code})`;
      }
    }
    if (/System\.Data\.Entity/i.test(diag.message) || /'Entity'\s+does not exist/i.test(diag.message)) {
      const next = src.replace(/using\s+System\.Data\.Entity\s*;/g, "using Microsoft.EntityFrameworkCore;");
      if (next !== src) {
        tree.set(matchedPath, Buffer.from(next, "utf-8"));
        return `Replaced System.Data.Entity with Microsoft.EntityFrameworkCore in ${matchedPath} (${code})`;
      }
    }
    if (/SqlConnection|System\.Data\.SqlClient/i.test(diag.message)) {
      const next = src.replace(/using\s+System\.Data\.SqlClient\s*;/g, "using Microsoft.Data.SqlClient;");
      if (next !== src) {
        tree.set(matchedPath, Buffer.from(next, "utf-8"));
        return `Replaced System.Data.SqlClient with Microsoft.Data.SqlClient in ${matchedPath} (${code})`;
      }
    }
    if (/ActionResult/i.test(diag.message)) {
      const next = src.replace(/\bActionResult\b/g, "IActionResult");
      if (next !== src) {
        tree.set(matchedPath, Buffer.from(next, "utf-8"));
        return `Replaced ActionResult with IActionResult in ${matchedPath} (${code})`;
      }
    }
    if (/HttpPostedFileBase/i.test(diag.message)) {
      const next = src.replace(/\bHttpPostedFileBase\b/g, "IFormFile");
      if (next !== src) {
        tree.set(matchedPath, Buffer.from(next, "utf-8"));
        return `Replaced HttpPostedFileBase with IFormFile in ${matchedPath} (${code})`;
      }
    }
  }

  if (code === "CS0103") {
    if (/JsonRequestBehavior/i.test(diag.message)) {
      const next = src.replace(/,\s*JsonRequestBehavior\.AllowGet/g, "");
      if (next !== src) {
        tree.set(matchedPath, Buffer.from(next, "utf-8"));
        return `Removed JsonRequestBehavior.AllowGet in ${matchedPath} (CS0103)`;
      }
    }
    if (/ConfigurationManager/i.test(diag.message) && /using\s+System\.Configuration\s*;/.test(src)) {
      const next = src.replace(/using\s+System\.Configuration\s*;/g, "using Microsoft.Extensions.Configuration;");
      if (next !== src) {
        tree.set(matchedPath, Buffer.from(next, "utf-8"));
        return `Replaced System.Configuration using with Microsoft.Extensions.Configuration in ${matchedPath} (CS0103)`;
      }
    }
  }

  if (code === "SYSLIB0014") {
    if (/\bnew\s+WebClient\s*\(\s*\)/.test(src)) {
      const next = src
        .replace(/using\s+System\.Net\s*;/g, "using System.Net.Http;")
        .replace(/new\s+WebClient\s*\(\s*\)/g, "new HttpClient()");
      if (next !== src) {
        tree.set(matchedPath, Buffer.from(next, "utf-8"));
        return `Replaced WebClient with HttpClient in ${matchedPath} (SYSLIB0014)`;
      }
    }
  }

  if (code === "ASP0014" || code === "CS1061") {
    if (/UseMvc/i.test(src)) {
      const next = src.replace(
        /app\.UseMvc\s*\([^)]*\)\s*;/g,
        "app.UseRouting();\n            app.UseEndpoints(endpoints => endpoints.MapDefaultControllerRoute());",
      );
      if (next !== src) {
        tree.set(matchedPath, Buffer.from(next, "utf-8"));
        return `Migrated UseMvc to endpoint routing in ${matchedPath} (${code})`;
      }
    }
  }

  return null;
}

function resolveTreeFilePath(tree: FileTree, diagFile: string): string | null {
  if (!diagFile || diagFile === ".") return null;
  const norm = diagFile.replace(/\\/g, "/");
  if (tree.has(norm)) return norm;
  const keys = Array.from(tree.keys());
  return keys.find((k) => norm.endsWith(`/${k}`) || k.endsWith(`/${norm}`) || k === norm) ?? null;
}

export async function runBoundedCompilerRepair(
  tree: FileTree,
  entryProject: string,
  targetFramework: string,
  hasTests: boolean,
  initialValidation: DotnetValidationRunResult,
): Promise<BoundedRepairResult> {
  const iterations: RepairIterationLog[] = [];
  let currentValidation = initialValidation;

  if (!currentValidation.compiler_available || currentValidation.compiler_gates_passed) {
    return {
      validation: currentValidation,
      iterations,
      repaired: currentValidation.compiler_gates_passed,
    };
  }

  const allowCloudFallback = String(process.env.ENABLE_CLOUD_FALLBACK || "false").toLowerCase() === "true";

  for (let iter = 1; iter <= MAX_REPAIR_ITERATIONS; iter++) {
    const errorDiags = currentValidation.diagnostics.filter((d) => d.severity === "error");
    if (errorDiags.length === 0) break;

    const snapshot = cloneTree(tree);
    const appliedActions: string[] = [];
    const ragCitations = new Set<string>();

    const queryText = errorDiags
      .slice(0, 5)
      .map((d) => `${d.code} ${d.message}`)
      .join(" ");
    const ragHits = retrieveMigrationContext(queryText, "", targetFramework, 3);
    for (const hit of ragHits) {
      ragCitations.add(`${hit.id} (${hit.source_url})`);
    }

    for (const diag of errorDiags.slice(0, 5)) {
      const action = applyDeterministicDiagnosticPatch(tree, diag);
      if (action) appliedActions.push(action);
    }

    if (appliedActions.length === 0) {
      const firstFileDiag = errorDiags.find((d) => resolveTreeFilePath(tree, d.file) !== null);
      const targetFile = firstFileDiag ? resolveTreeFilePath(tree, firstFileDiag.file) : null;
      if (targetFile && tree.has(targetFile)) {
        try {
          const aiRes = await modernizeCodeWithAi({
            source_code: tree.get(targetFile)!.toString("utf-8"),
            source_version: "legacy",
            target_version: targetFramework,
            file_path: targetFile,
            task: `Fix compiler errors: ${errorDiags
              .filter((d) => resolveTreeFilePath(tree, d.file) === targetFile)
              .map((d) => `${d.code}: ${d.message}`)
              .join("; ")}`,
            provider: "auto",
            allow_cloud_fallback: allowCloudFallback,
          });
          if (aiRes.new_code && aiRes.new_code.trim().length > 0) {
            tree.set(targetFile, Buffer.from(aiRes.new_code, "utf-8"));
            appliedActions.push(
              `Applied AI repair (${aiRes.provider_used}:${aiRes.model}) to ${targetFile}`,
            );
          }
        } catch {
          // Local adapter unreachable and cloud fallback disabled; stop gracefully
        }
      }
    }

    if (appliedActions.length === 0) {
      iterations.push({
        iteration: iter,
        error_count_before: errorDiags.length,
        error_count_after: errorDiags.length,
        applied_actions: ["No applicable deterministic or authorized AI repair patch matched."],
        rag_citations: Array.from(ragCitations),
        rolled_back: false,
      });
      break;
    }

    const nextValidation = await runIsolatedDotnetValidation(
      tree,
      entryProject,
      "target",
      targetFramework,
      hasTests,
    );
    const nextErrorCount = nextValidation.diagnostics.filter((d) => d.severity === "error").length;

    const worsened = !nextValidation.compiler_gates_passed && nextErrorCount > errorDiags.length;
    if (worsened) {
      tree.clear();
      for (const [k, v] of snapshot.entries()) tree.set(k, v);
      iterations.push({
        iteration: iter,
        error_count_before: errorDiags.length,
        error_count_after: nextErrorCount,
        applied_actions: appliedActions,
        rag_citations: Array.from(ragCitations),
        rolled_back: true,
      });
      break;
    }

    currentValidation = nextValidation;
    iterations.push({
      iteration: iter,
      error_count_before: errorDiags.length,
      error_count_after: nextErrorCount,
      applied_actions: appliedActions,
      rag_citations: Array.from(ragCitations),
      rolled_back: false,
    });

    if (currentValidation.compiler_gates_passed) {
      break;
    }
  }

  return {
    validation: currentValidation,
    iterations,
    repaired: currentValidation.compiler_gates_passed,
  };
}
