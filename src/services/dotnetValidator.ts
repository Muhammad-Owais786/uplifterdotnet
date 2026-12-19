import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { GateStatus } from "../domain/types.js";
import { redactText } from "./security.js";
import type { FileTree } from "./sourceTree.js";

const execFileAsync = promisify(execFile);

export interface DotnetSdkInfo {
  version: string;
  major: number;
  path: string;
}

export interface ToolchainProbeResult {
  dotnet_available: boolean;
  dotnet_cli: string;
  sdks: DotnetSdkInfo[];
  error?: string;
}

export interface CompilerDiagnostic {
  code: string;
  severity: "error" | "warning";
  file: string;
  line: number;
  message: string;
  raw: string;
}

export interface DotnetCommandResult {
  command: string;
  exit_code: number;
  stdout: string;
  stderr: string;
  diagnostics: CompilerDiagnostic[];
  duration_ms: number;
}

export interface DotnetValidationRunResult {
  compiler_available: boolean;
  target_sdk_installed: boolean;
  validation_status: "verified" | "failed" | "unverified_no_sdk" | "skipped";
  gates: Array<{
    name: string;
    status: GateStatus;
    required: boolean;
    detail: string;
    duration_ms?: number;
  }>;
  compiler_gates_passed: boolean;
  diagnostics: CompilerDiagnostic[];
  logs: string[];
  build_log: string;
  test_log: string;
}

function resolveDotnetBinary(): string {
  return (process.env.DOTNET_CLI || "dotnet").trim() || "dotnet";
}

export async function probeDotnetToolchain(): Promise<ToolchainProbeResult> {
  const cli = resolveDotnetBinary();
  try {
    const { stdout } = await execFileAsync(cli, ["--list-sdks"], {
      timeout: 5000,
      env: {
        ...process.env,
        DOTNET_CLI_TELEMETRY_OPTOUT: "1",
        DOTNET_NOLOGO: "1",
      },
    });
    const sdks: DotnetSdkInfo[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      const m = /^(\d+\.\d+\.\d+[^\s]*)\s+\[(.+)\]/.exec(line.trim());
      if (m) {
        const major = Number(m[1].split(".")[0]) || 0;
        sdks.push({ version: m[1], major, path: m[2] });
      }
    }
    return { dotnet_available: sdks.length > 0, dotnet_cli: cli, sdks };
  } catch (err) {
    return {
      dotnet_available: false,
      dotnet_cli: cli,
      sdks: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function isTargetSdkInstalled(sdks: DotnetSdkInfo[], targetFramework: string): boolean {
  const m = /net(\d+)\.0/i.exec(targetFramework);
  if (!m) return false;
  const reqMajor = Number(m[1]);
  return sdks.some((s) => s.major === reqMajor);
}

export function parseMsbuildDiagnostics(output: string): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = [];
  const seen = new Set<string>();
  const lineRegex =
    /^(?:(.+?)\((\d+)(?:,\d+)?\)\s*:\s*)?(error|warning)\s+([A-Z]{2,8}\d{3,5})\s*:\s*(.+)$/gim;

  for (const rawLine of output.split(/\r?\n/)) {
    lineRegex.lastIndex = 0;
    const match = lineRegex.exec(rawLine.trim());
    if (!match) continue;
    const file = (match[1] || ".").trim();
    const line = Number(match[2] || "0");
    const severity = match[3].toLowerCase() === "error" ? "error" : "warning";
    const code = match[4].toUpperCase();
    const message = redactText(match[5].trim());
    const key = `${severity}:${code}:${file}:${line}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    diagnostics.push({
      code,
      severity,
      file,
      line,
      message,
      raw: redactText(rawLine.trim()),
    });
  }
  return diagnostics;
}

export function materializeTreeToTemp(tree: FileTree, prefix = "uplifter-build-"): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const absRoot = path.resolve(root);
  for (const [relPath, buf] of tree.entries()) {
    const cleanRel = relPath.replace(/\\/g, "/");
    if (cleanRel.includes("..") || cleanRel.startsWith("/")) continue;
    const dest = path.resolve(absRoot, cleanRel);
    if (!dest.startsWith(absRoot + path.sep)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
  }
  return absRoot;
}

async function runDotnetStep(
  cli: string,
  args: string[],
  cwd: string,
  timeoutMs = Number(process.env.COMMAND_TIMEOUT_SECONDS || 120) * 1000,
): Promise<DotnetCommandResult> {
  const started = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync(cli, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME || os.tmpdir(),
        DOTNET_CLI_TELEMETRY_OPTOUT: "1",
        DOTNET_SKIP_FIRST_TIME_EXPERIENCE: "1",
        DOTNET_NOLOGO: "1",
      },
    });
    const combined = `${stdout}\n${stderr}`;
    return {
      command: `${cli} ${args.join(" ")}`,
      exit_code: 0,
      stdout: redactText(stdout),
      stderr: redactText(stderr),
      diagnostics: parseMsbuildDiagnostics(combined),
      duration_ms: Date.now() - started,
    };
  } catch (err: any) {
    const stdout = String(err?.stdout || "");
    const stderr = String(err?.stderr || err?.message || "");
    const combined = `${stdout}\n${stderr}`;
    return {
      command: `${cli} ${args.join(" ")}`,
      exit_code: typeof err?.code === "number" ? err.code : 1,
      stdout: redactText(stdout),
      stderr: redactText(stderr),
      diagnostics: parseMsbuildDiagnostics(combined),
      duration_ms: Date.now() - started,
    };
  }
}

export async function runIsolatedDotnetValidation(
  tree: FileTree,
  entryProjectPath: string,
  phase: "baseline" | "target",
  targetFramework: string,
  hasTests: boolean,
): Promise<DotnetValidationRunResult> {
  const probe = await probeDotnetToolchain();
  const targetInstalled =
    phase === "baseline" ? probe.dotnet_available : isTargetSdkInstalled(probe.sdks, targetFramework);

  if (!probe.dotnet_available || (phase === "target" && !targetInstalled)) {
    const reason = !probe.dotnet_available
      ? `.NET SDK is not installed in this runtime (${probe.error || "dotnet not found"}). Compiler verification is UNVERIFIED.`
      : `.NET SDK for ${targetFramework} is not installed (detected: ${probe.sdks.map((s) => s.version).join(", ") || "none"}).`;

    const buildLog = [
      `[${phase.toUpperCase()} BUILD LOG]`,
      `Target Framework: ${targetFramework}`,
      `Status: UNVERIFIED (No matching .NET SDK installed in this runtime)`,
      `Detail: ${reason}`,
      `Action: Download migrated-solution.zip and run scripts/validate-dotnet.ps1 on Windows/Linux with .NET 10 SDK installed.`,
    ].join("\n");
    const testLog = [
      `[${phase.toUpperCase()} TEST LOG]`,
      `Status: ${hasTests ? "UNVERIFIED (Test project detected, requires .NET SDK)" : "SKIPPED (No test project detected)"}`,
      `Detail: ${reason}`,
    ].join("\n");

    return {
      compiler_available: false,
      target_sdk_installed: false,
      validation_status: "unverified_no_sdk",
      compiler_gates_passed: false,
      diagnostics: [],
      logs: [reason],
      build_log: buildLog,
      test_log: testLog,
      gates: [
        { name: `${phase}_restore`, status: "unverified", required: true, detail: reason },
        { name: `${phase}_build`, status: "unverified", required: true, detail: reason },
        {
          name: `${phase}_tests`,
          status: hasTests ? "unverified" : "skipped",
          required: hasTests,
          detail: hasTests ? reason : "No test project discovered.",
        },
      ],
    };
  }

  const workDir = materializeTreeToTemp(tree, `uplifter-${phase}-`);
  const logs: string[] = [];
  const buildSections: string[] = [];
  const testSections: string[] = [];
  const diagnostics: CompilerDiagnostic[] = [];
  const gates: DotnetValidationRunResult["gates"] = [];

  try {
    const entryArg = entryProjectPath && entryProjectPath !== "." ? [entryProjectPath] : [];
    const restore = await runDotnetStep(probe.dotnet_cli, ["restore", ...entryArg], workDir);
    const restoreHeader = `$ ${restore.command} (exit=${restore.exit_code}, ${restore.duration_ms}ms)`;
    logs.push(restoreHeader);
    buildSections.push(restoreHeader, restore.stdout, restore.stderr);
    if (restore.stdout) logs.push(restore.stdout.slice(-2500));
    if (restore.stderr) logs.push(restore.stderr.slice(-2500));
    diagnostics.push(...restore.diagnostics);

    gates.push({
      name: `${phase}_restore`,
      status: restore.exit_code === 0 ? "passed" : "failed",
      required: true,
      detail:
        restore.exit_code === 0
          ? "dotnet restore succeeded."
          : `dotnet restore failed (exit ${restore.exit_code}).`,
      duration_ms: restore.duration_ms,
    });

    if (restore.exit_code !== 0) {
      gates.push({
        name: `${phase}_build`,
        status: "skipped",
        required: true,
        detail: "Skipped because restore failed.",
      });
      gates.push({
        name: `${phase}_tests`,
        status: "skipped",
        required: hasTests,
        detail: "Skipped because restore failed.",
      });
      return {
        compiler_available: true,
        target_sdk_installed: targetInstalled,
        validation_status: "failed",
        gates,
        compiler_gates_passed: false,
        diagnostics,
        logs,
        build_log: redactText(buildSections.filter(Boolean).join("\n")),
        test_log: "Skipped because dotnet restore failed.",
      };
    }

    const build = await runDotnetStep(
      probe.dotnet_cli,
      ["build", ...entryArg, "--no-restore", "-c", "Release"],
      workDir,
    );
    const buildHeader = `$ ${build.command} (exit=${build.exit_code}, ${build.duration_ms}ms)`;
    logs.push(buildHeader);
    buildSections.push(buildHeader, build.stdout, build.stderr);
    if (build.stdout) logs.push(build.stdout.slice(-2500));
    if (build.stderr) logs.push(build.stderr.slice(-2500));
    diagnostics.push(...build.diagnostics);

    gates.push({
      name: `${phase}_build`,
      status: build.exit_code === 0 ? "passed" : "failed",
      required: true,
      detail:
        build.exit_code === 0
          ? "dotnet build succeeded."
          : `dotnet build failed with ${build.diagnostics.filter((d) => d.severity === "error").length} error(s).`,
      duration_ms: build.duration_ms,
    });

    let testOk = true;
    if (hasTests && build.exit_code === 0) {
      const testRes = await runDotnetStep(
        probe.dotnet_cli,
        ["test", ...entryArg, "--no-build", "-c", "Release"],
        workDir,
      );
      const testHeader = `$ ${testRes.command} (exit=${testRes.exit_code}, ${testRes.duration_ms}ms)`;
      logs.push(testHeader);
      testSections.push(testHeader, testRes.stdout, testRes.stderr);
      if (testRes.stdout) logs.push(testRes.stdout.slice(-2500));
      if (testRes.stderr) logs.push(testRes.stderr.slice(-2500));
      diagnostics.push(...testRes.diagnostics);
      testOk = testRes.exit_code === 0;
      gates.push({
        name: `${phase}_tests`,
        status: testOk ? "passed" : "failed",
        required: true,
        detail: testOk
          ? "dotnet test passed."
          : `dotnet test failed (exit ${testRes.exit_code}).`,
        duration_ms: testRes.duration_ms,
      });
    } else {
      const detail = hasTests ? "Skipped because build failed." : "No test project discovered.";
      testSections.push(detail);
      gates.push({
        name: `${phase}_tests`,
        status: "skipped",
        required: false,
        detail,
      });
    }

    const passed = restore.exit_code === 0 && build.exit_code === 0 && (!hasTests || testOk);
    return {
      compiler_available: true,
      target_sdk_installed: targetInstalled,
      validation_status: passed ? "verified" : "failed",
      gates,
      compiler_gates_passed: passed,
      diagnostics,
      logs,
      build_log: redactText(buildSections.filter(Boolean).join("\n")),
      test_log: redactText(testSections.filter(Boolean).join("\n")),
    };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

export function buildWindowsValidationScripts(
  entryProject: string,
  targetFramework: string,
  webProjectPath?: string,
): {
  ps1: string;
  py: string;
} {
  const safeEntry = entryProject.replace(/[^A-Za-z0-9_.\-/\\]/g, "");
  const safeWeb = (webProjectPath || "").replace(/[^A-Za-z0-9_.\-/\\]/g, "");
  const ps1 = `# Run this script on Windows/Linux with .NET 10 SDK installed to verify the migrated solution
param([switch]$RunSmokeTest)
$ErrorActionPreference = "Stop"

Write-Host "Checking installed .NET SDKs..."
dotnet --list-sdks

Write-Host "Restoring ${safeEntry} for ${targetFramework}..."
dotnet restore "${safeEntry}"

Write-Host "Building ${safeEntry} (Release)..."
dotnet build "${safeEntry}" --no-restore -c Release

Write-Host "Running tests..."
dotnet test "${safeEntry}" --no-build -c Release

${
  safeWeb
    ? `if ($RunSmokeTest) {
  Write-Host "Starting ASP.NET Core runtime smoke check for ${safeWeb}..."
  $proc = Start-Process -FilePath "dotnet" -ArgumentList @("run", "--project", "${safeWeb}", "--no-build", "-c", "Release", "--urls", "http://127.0.0.1:5099") -PassThru
  try {
    Start-Sleep -Seconds 4
    $resp = Invoke-WebRequest -Uri "http://127.0.0.1:5099/" -UseBasicParsing -TimeoutSec 10
    Write-Host "Smoke check HTTP status: $($resp.StatusCode)"
  } finally {
    if ($proc -and -not $proc.HasExited) { Stop-Process -Id $proc.Id -Force }
  }
}`
    : ""
}
Write-Host "Validation completed."
`;

  const py = `"""Cross-platform .NET 10 SDK verification script for migrated solution."""
import subprocess
import sys

ENTRY = "${safeEntry}"

def run(cmd: list[str]):
    print("$", " ".join(cmd))
    res = subprocess.run(cmd)
    if res.returncode != 0:
        sys.exit(res.returncode)

if __name__ == "__main__":
    run(["dotnet", "--list-sdks"])
    run(["dotnet", "restore", ENTRY])
    run(["dotnet", "build", ENTRY, "--no-restore", "-c", "Release"])
    run(["dotnet", "test", ENTRY, "--no-build", "-c", "Release"])
    print("All .NET compiler/test gates passed.")
`;
  return { ps1, py };
}
