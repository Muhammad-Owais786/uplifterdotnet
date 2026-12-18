# .NET UPLIFTER
**Modernize Legacy .NET. Preserve What Matters.**

A developer-first workbench that scans legacy .NET projects, assesses migration risk, builds a migration plan,
performs *supported* deterministic conversions, validates them, and produces reviewable
artifacts (diff, reports, logs) behind a human approval gate.

## Architecture
Browser UI (`public/app.js`, no build step) → Express REST API (TypeScript/Node.js) → In-memory store
← In-process worker → Deterministic scanner/converter/diffing + validation gates → artifact store.

## Run
```bash
npm install
npm run dev
```
Then open `http://localhost:3000/`.

## Demo
Scenario A: Select `Net8ClassLibrary` (or upload a ZIP of `examples/Net8ClassLibrary`) → New Migration → pick `net10.0` → run → review diff → approve → download artifacts.
Scenario B: Select `LegacyAspNetMvc` (or upload a ZIP of `examples/LegacyAspNetMvc`) → see assessment + blockers; the run stops at the specialist boundary.

## Supported / unsupported
* **Automated:** class libraries and console apps → modern .NET (rules + restore/build/test gates).
* **Assessment and plan only (never claimed as migrated):** ASP.NET MVC / Web API, Web Forms, WCF, Windows Services, WinForms, WPF, Xamarin, Blazor, Razor Pages.
* Legacy `packages.config` projects need the NuGet CLI + .NET Framework reference assemblies to pass the baseline gate; otherwise the run is blocked by design.

## Security
Local mode is **not** a sandbox: only run authorized projects. SQL inspection is read-only and credentials come from an
environment variable. External AI providers are off by default; code is never sent automatically. Original sources are
never modified (conversion happens on a copy). Human approval is required for every run.
