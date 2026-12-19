// .NET UPLIFTER — dependency-free single-page UI. Every number shown comes from the REST API.
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "checked" || k === "disabled" || k === "value" || k === "selected") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const ICON = {
  overview: "M3 12l9-8 9 8M5 10v10h14V10",
  projects: "M3 7h6l2 2h10v10H3z",
  migrate: "M5 12h14M13 6l6 6-6 6",
  runs: "M12 8v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  sql: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  reports: "M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6",
  ai: "M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3zM5 17l1 2.5L8.5 20.5 6 21.5 5 24l-1-2.5L1.5 20.5 4 19.5 5 17z",
  training: "M4 6h16v4H4zM4 14h16v4H4zM8 10v4M16 10v4",
  history: "M4 5h16M4 12h16M4 19h10",
  settings: "M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2 1-2 4-2-.7-1.7 1L15 20h-4l-.3-2.7-1.7-1-2 .7-2-4 2-1v-2l-2-1 2-4 2 .7 1.7-1L11 4h4l.3 2.7 1.7 1 2-.7 2 4-2 1z",
};
const icon = (n) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor");
  s.setAttribute("stroke-width", "1.7"); s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", ICON[n]); s.append(p); return s;
};

async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  if (!res.ok) {
    let detail = res.statusText;
    try { const j = await res.json(); detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch {}
    throw new Error(`${detail} (${res.status})`);
  }
  return res.status === 204 ? null : res.json();
}
const post = (p, body) => api(p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
function toast(msg, bad) {
  const t = h("div", { class: "toast" + (bad ? " bad" : "") }, msg); $("#toast-root").append(t); setTimeout(() => t.remove(), 5000);
}
const fmt = (d) => (d ? new Date(d).toLocaleString() : "—");
const STATUS = {
  approved: ["b-ok", "Approved"], awaiting_review: ["b-warn", "Awaiting review"], queued: ["b-info", "Queued"],
  running: ["b-info", "Running"], blocked: ["b-bad", "Blocked"], failed: ["b-bad", "Failed"], rejected: ["b-bad", "Rejected"],
  cancelled: ["b-mute", "Cancelled"], passed: ["b-ok", "Passed"], pending: ["b-mute", "Pending"], skipped: ["b-mute", "Skipped"],
  warning: ["b-warn", "Human review"], unverified: ["b-warn", "Unverified (No SDK)"], completed: ["b-ok", "Completed"], automated: ["b-ok", "Automated"],
  assessment_only: ["b-warn", "Assessment only"], specialist: ["b-bad", "Specialist"], unsupported: ["b-bad", "Unsupported"],
};
const badge = (s) => { const [c, l] = STATUS[s] || ["b-mute", s]; return h("span", { class: "badge " + c }, l); };
const empty = (title, text, action) => h("div", { class: "empty" }, h("h3", {}, title), h("p", {}, text), action || null);
const loading = () => h("div", { class: "empty" }, h("span", { class: "spinner" }));
const kv = (k, v) => h("div", { class: "row small", style: "margin-bottom:4px" }, h("span", { class: "muted", style: "min-width:150px" }, k), h("span", {}, v));

// ---------- state ----------
const S = { sys: null, overview: null, project: null, wiz: null, timer: null };
function newWizard() {
  return { step: 0, projectId: null, target: "net10.0", strategy: "preserve", riskAccepted: false, pre: null, runId: null, run: null };
}
S.wiz = newWizard();

// ---------- shell ----------
const NAV = [
  ["overview", "Overview", "overview"], ["projects", "Projects", "projects"], ["migrate", "New Migration", "migrate"],
  ["runs", "Migration Runs", "runs"], ["ai", "AI Studio & RAG", "ai"], ["training", "Dataset & LoRA", "training"],
  ["sql", "SQL Intelligence", "sql"], ["reports", "Reports & Artifacts", "reports"],
  ["history", "Migration History", "history"], ["settings", "Settings", "settings"],
];
function shell() {
  const app = $("#app"); app.replaceChildren();
  const theme = document.documentElement.dataset.theme;
  app.append(h("div", { class: "shell" },
    h("header", { class: "topbar" },
      h("div", { class: "brand" }, h("div", { class: "brand-mark" }, "U"), ".NET UPLIFTER"),
      h("div", { class: "ctx muted small", id: "ctx" }, "Modernize Legacy .NET. Preserve What Matters."),
      h("div", { class: "spacer" }),
      h("span", { class: "badge b-info", title: "Execution mode reported by the API" }, h("span", { class: "dot", style: "background:currentColor" }), "Local"),
      h("button", { class: "btn", id: "theme", onclick: toggleTheme }, theme === "dark" ? "☀ Light" : "☾ Dark")),
    h("aside", { class: "sidebar" },
      h("nav", { class: "nav" }, NAV.map(([id, label, ic]) => h("a", { href: "#/" + id, "data-nav": id }, icon(ic), label))),
      h("div", { class: "nav-foot", id: "navfoot" }, "Checking API…")),
    h("main", { id: "view" })));
}
function toggleTheme() {
  const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = t; try { localStorage.setItem("uplifter-theme", t); } catch {}
  $("#theme").textContent = t === "dark" ? "☀ Light" : "☾ Dark";
}
async function refreshSys() {
  try {
    S.sys = await api("/system/status");
    const w = S.sys.worker;
    $("#navfoot").replaceChildren(
      h("div", {}, h("span", { class: "dot", style: "background:#4cc38a" }), "API v" + S.sys.api.version),
      h("div", {}, h("span", { class: "dot", style: "background:" + (w.available ? "#4cc38a" : "#f0b04a") }), w.available ? "Worker online" : "No worker running"));
  } catch (e) {
    $("#navfoot").replaceChildren(h("div", {}, h("span", { class: "dot", style: "background:#ff7b72" }), "API unreachable"));
  }
}

// ---------- router ----------
async function route() {
  clearInterval(S.timer);
  const [, page = "overview", arg] = location.hash.split("/");
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === page || (page === "run" && a.dataset.nav === "runs")));
  const view = $("#view"); view.replaceChildren(loading());
  try {
    const fn = { overview, projects, project: () => projectDetail(arg), migrate, runs, run: () => runDetail(arg), ai, training, sql, reports, history, settings }[page] || overview;
    const node = await (page === "project" || page === "run" ? fn() : fn(arg));
    view.replaceChildren(node);
  } catch (e) {
    view.replaceChildren(h("div", { class: "alert bad" }, "Could not load this screen: " + e.message));
  }
  refreshSys();
}
const head = (title, sub, ...actions) => h("div", { class: "page-head" }, h("div", {}, h("h1", {}, title), h("p", {}, sub)), h("div", { class: "row" }, actions));

// ---------- Overview ----------
async function overview() {
  const [o, sys] = await Promise.all([api("/overview"), api("/system/status")]);
  S.overview = o; const c = o.counts;
  const stat = (n, l) => h("div", { class: "stat" }, h("div", { class: "n" }, n), h("div", { class: "l" }, l));
  const sdk = sys.toolchain.sdks.length ? sys.toolchain.sdks.join(", ") : "none";
  return h("div", { class: "page" },
    head("Overview", "Live status of your modernization environment.", h("a", { class: "btn primary", href: "#/migrate" }, "Start a migration")),
    !sys.worker.available && h("div", { class: "alert warn" }, "No migration worker is running. Runs will stay queued until you start one: ",
      h("code", {}, "dotnet-migrator worker")),
    h("div", { class: "grid g6", style: "margin-bottom:16px" },
      stat(c.projects, "Projects"), stat(c.runs, "Migration runs"), stat(c.approved, "Approved"),
      stat(c.awaiting_review, "Awaiting review"), stat(c.failed_or_blocked, "Failed / blocked"), stat(c.active, "Active now")),
    h("div", { class: "grid g2" },
      h("div", { class: "card" }, h("h2", {}, "Environment"),
        kv("API", badge("passed")), kv("Database", o.health.database === "ok" ? badge("passed") : badge("failed")),
        kv("Worker", sys.worker.available ? badge("passed") : badge("pending")), kv("Execution mode", sys.api.execution_mode),
        kv(".NET SDKs", sdk), h("p", { class: "small muted" }, sys.limitations.join(" "))),
      h("div", { class: "card" }, h("h2", {}, "Target frameworks"),
        h("table", {}, h("thead", {}, h("tr", {}, ["Target", "Channel", "Policy", "SDK here"].map((x) => h("th", {}, x)))),
          h("tbody", {}, o.targets.map((t) => {
            const tc = sys.toolchain.targets[t.moniker] || {};
            return h("tr", {}, h("td", {}, h("b", {}, t.moniker), t.recommended ? h("span", { class: "badge b-info", style: "margin-left:6px" }, "recommended") : ""),
              h("td", {}, t.channel + " · to " + t.support_ends),
              h("td", {}, t.supported ? (t.requires_risk_acceptance ? h("span", { class: "badge b-warn" }, "risk acceptance") : badge("passed")) : h("span", { class: "badge b-bad" }, "end of support")),
              h("td", {}, tc.sdk_available ? h("span", { class: "badge b-ok" }, "installed") : h("span", { class: "badge b-mute" }, "not installed")));
          }))))),
    h("div", { class: "grid g2" },
      h("div", { class: "card" }, h("h2", {}, "Recent runs"),
        o.recent_runs.length ? h("table", {}, h("tbody", {}, o.recent_runs.map((r) =>
          h("tr", { class: "click", onclick: () => (location.hash = "#/run/" + r.id) }, h("td", {}, r.project_name), h("td", {}, r.target_framework), h("td", {}, badge(r.status)), h("td", { class: "small muted" }, fmt(r.created_at))))))
          : empty("No migration runs yet", "Import a project and start your first migration.", h("a", { class: "btn primary", href: "#/migrate" }, "New migration"))),
      h("div", { class: "card" }, h("h2", {}, "Important blockers"),
        o.important_blockers.length ? o.important_blockers.map((b) => h("div", { style: "margin-bottom:8px" }, h("b", {}, b.project_name), " ", h("span", { class: "badge b-bad" }, b.code), h("div", { class: "small muted" }, b.message)))
          : h("p", { class: "muted" }, "No blocked runs.")),
    ),
    h("div", { class: "card" }, h("h2", {}, "Recent projects"),
      o.recent_projects.length ? projectTable(o.recent_projects) : empty("No projects yet", "Upload a ZIP of a .NET solution to begin.", h("a", { class: "btn primary", href: "#/projects" }, "Import project"))));
}
const projectTable = (list) => h("table", {}, h("thead", {}, h("tr", {}, ["Name", "Source", "Created"].map((x) => h("th", {}, x)))),
  h("tbody", {}, list.map((p) => h("tr", { class: "click", onclick: () => (location.hash = "#/project/" + p.id) }, h("td", {}, h("b", {}, p.name)), h("td", {}, p.source_kind), h("td", {}, fmt(p.created_at))))));

// ---------- Projects ----------
function uploadWithProgress(url, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url, true);
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100), ev.loaded, ev.total);
      }
    };
    xhr.onload = () => {
      let body = null;
      try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else reject(new Error(`${(body && body.detail) || xhr.statusText} (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Network error during ZIP upload"));
    xhr.send(formData);
  });
}

function uploadForm(onDone) {
  const file = h("input", { type: "file", accept: ".zip" });
  const name = h("input", { type: "text", placeholder: "Project name (optional)" });
  const progFill = h("i", { style: "width:0%" });
  const progLabel = h("div", { class: "small muted", style: "margin-top:4px" }, "");
  const progWrap = h("div", { class: "upload-progress", style: "display:none" },
    h("div", { class: "bar" }, progFill), progLabel);

  const btn = h("button", { class: "btn primary", onclick: async () => {
    if (!file.files[0]) return toast("Choose a .zip file first", true);
    const fd = new FormData(); fd.append("file", file.files[0]); fd.append("name", name.value);
    btn.disabled = true; btn.textContent = "Uploading…";
    progWrap.style.display = "block"; progFill.style.width = "0%";
    progLabel.textContent = "Starting upload…";
    try {
      const p = await uploadWithProgress("/projects/import", fd, (pct, loaded, total) => {
        progFill.style.width = `${pct}%`;
        progLabel.textContent = `Uploading & extracting safely: ${pct}% (${Math.round(loaded / 1024)} / ${Math.round(total / 1024)} KB)`;
      });
      progFill.style.width = "100%";
      progLabel.textContent = "Extracted safely in isolated workspace.";
      toast("Imported " + p.name);
      onDone(p);
    } catch (e) {
      progWrap.style.display = "none";
      toast(e.message, true);
    } finally {
      btn.disabled = false; btn.textContent = "Import ZIP";
    }
  } }, "Import ZIP");
  return h("div", {}, h("div", { class: "row" }, file, name, btn), progWrap,
    h("p", { class: "small muted" }, "Upload a legacy .NET project or solution as a .zip archive (GitHub is not required; original ZIP files are never modified)."));
}
async function projects() {
  const list = await api("/projects");
  return h("div", { class: "page" }, head("Projects", "Imported source projects."),
    h("div", { class: "card" }, h("h2", {}, "Import a project"), uploadForm(() => route())),
    h("div", { class: "card" }, list.length ? projectTable(list) : empty("No projects imported", "Upload a ZIP above to get started.")));
}
function architectureSummaryCard(a) {
  const arch = a.architecture;
  if (!arch) return null;
  const patterns = arch.detected_patterns || [];
  return h("div", { class: "card" }, h("h2", {}, "Detected architecture & preserved patterns"),
    kv("Architecture style", h("span", { class: "badge b-info" }, arch.primary_style)),
    arch.layers && arch.layers.length > 0 && kv("Layers", arch.layers.join(", ")),
    arch.preservation_rules && arch.preservation_rules.length > 0 && kv("Preservation rules", arch.preservation_rules.join(" · ")),
    patterns.length > 0
      ? h("table", { style: "margin-top:8px" }, h("thead", {}, h("tr", {}, ["Pattern", "Confidence", "Evidence"].map((x) => h("th", {}, x)))),
          h("tbody", {}, patterns.map((pt) => h("tr", {}, h("td", {}, h("b", {}, pt.pattern)), h("td", {}, h("span", { class: "badge b-ok" }, pt.confidence)), h("td", { class: "small muted mono" }, (pt.evidence || []).join(", "))))))
      : h("p", { class: "small muted" }, "No specialized multi-layer patterns detected; standard project structure preserved."));
}
async function projectDetail(id) {
  const [p, runs, pre] = await Promise.all([api("/projects/" + id), api("/runs?project_id=" + id), api(`/projects/${id}/assessment`)]);
  const a = pre.assessment;
  return h("div", { class: "page" },
    head(p.name, `Imported ${fmt(p.created_at)} · ${p.source_kind}`,
      h("button", { class: "btn primary", onclick: () => { S.wiz = newWizard(); S.wiz.projectId = id; S.wiz.step = 1; location.hash = "#/migrate"; } }, "Migrate this project"),
      h("button", { class: "btn danger", onclick: async () => { if (!confirm("Delete this project and its uploaded source?")) return; try { await api("/projects/" + id, { method: "DELETE" }); location.hash = "#/projects"; } catch (e) { toast(e.message, true); } } }, "Delete")),
    h("div", { class: "card" }, h("h2", {}, "Detected projects"), analysisTable(a)),
    architectureSummaryCard(a),
    h("div", { class: "card" }, h("h2", {}, "Dependencies (NuGet / packages.config)"), packageTable(pre.package_findings)),
    h("div", { class: "card" }, h("h2", {}, "Migration history"),
      runs.length ? h("table", {}, h("tbody", {}, runs.map((r) => h("tr", { class: "click", onclick: () => (location.hash = "#/run/" + r.id) }, h("td", {}, r.target_framework), h("td", {}, badge(r.status)), h("td", { class: "muted small" }, fmt(r.created_at))))))
        : h("p", { class: "muted" }, "No runs for this project yet.")));
}
function analysisTable(a) {
  return h("table", {}, h("thead", {}, h("tr", {}, ["Project file", "Type", "Framework", "SDK-style", "Packages", "Refs", "Flags"].map((x) => h("th", {}, x)))),
    h("tbody", {}, a.projects.map((p) => h("tr", {}, h("td", { class: "mono" }, p.path), h("td", {}, h("span", { class: "badge b-info" }, p.app_model)), h("td", {}, p.target_framework || "(legacy)"),
      h("td", {}, p.sdk_style ? "yes" : "no"), h("td", {}, p.packages.length), h("td", {}, p.project_references.length + p.assembly_references.length),
      h("td", {}, [p.sql_usage && h("span", { class: "badge b-warn" }, "SQL "), p.entity_framework_usage && h("span", { class: "badge b-warn" }, "EF "), p.loose_binaries.length > 0 && h("span", { class: "badge b-bad" }, "loose DLLs")])))));
}
const packageTable = (f) => f.length ? h("table", {}, h("thead", {}, h("tr", {}, ["Package", "Version", "Action", "Target / Note"].map((x) => h("th", {}, x)))),
  h("tbody", {}, f.map((x) => h("tr", {}, h("td", {}, h("b", {}, x.package), x.vulnerabilities && x.vulnerabilities.length > 0 ? h("div", {}, x.vulnerabilities.map((v) => h("span", { class: "badge b-bad", style: "margin-top:4px;margin-right:4px" }, `${v.id} (${v.severity})`))) : null), h("td", {}, x.version), h("td", {}, h("span", { class: "badge " + (x.action === "keep" ? "b-ok" : "b-warn") }, x.action)), h("td", { class: "small muted" }, (x.recommended_version ? `→ ${x.recommended_version} · ` : "") + x.note))))) : h("p", { class: "muted" }, "No NuGet packages declared.");

// ---------- New Migration wizard ----------
const STEPS = ["Source", "Analysis", "Target", "Assessment", "Plan", "Execute", "Validation", "Review", "Results"];
async function migrate() {
  const w = S.wiz; const v = h("div", { class: "page" });
  if (w.runId && !w.run) w.run = await api("/runs/" + w.runId);
  const reach = (i) => i <= 5 ? (i === 0 || w.projectId) : !!w.runId;
  v.append(head("New Migration", "Guided, evidence-based migration workflow.", h("button", { class: "btn", onclick: () => { S.wiz = newWizard(); route(); } }, "Reset")),
    h("div", { class: "stepper" }, STEPS.map((s, i) => h("div", { class: "step" + (i === w.step ? " active" : "") + (i < w.step ? " done" : "") + (reach(i) ? "" : " locked"),
      onclick: () => { if (reach(i)) { w.step = i; route(); } } }, h("span", { class: "small" }, i + 1), h("b", {}, s)))));
  const body = h("div", {}); v.append(body);
  if (w.projectId && !w.pre && w.step > 0) {
    w.pre = await api(`/projects/${w.projectId}/assessment?target_framework=${w.target}&strategy=${w.strategy}&risk_accepted=${w.riskAccepted}`);
  }
  const render = [stepSource, stepAnalysis, stepTarget, stepAssessment, stepPlan, stepExecute, stepValidation, stepReview, stepResults][w.step];
  body.append(await render(w));
  const nav = h("div", { class: "row end" },
    w.step > 0 && h("button", { class: "btn", onclick: () => { w.step--; route(); } }, "Back"),
    w.step < 8 && h("button", { class: "btn primary", disabled: !(w.step === 0 ? w.projectId : w.step < 5 || w.runId), onclick: () => { w.step++; route(); } }, "Next"));
  v.append(nav); return v;
}
async function stepSource(w) {
  const list = await api("/projects");
  const pick = (p) => { w.projectId = p.id; w.pre = null; w.runId = null; w.run = null; w.step = 1; route(); };
  return h("div", {}, h("div", { class: "card" }, h("h2", {}, "1 · Source project"), h("p", { class: "muted" }, "Select an imported project or upload a ZIP."), uploadForm(pick)),
    h("div", { class: "card" }, h("h3", {}, "Existing projects"),
      list.length ? h("table", {}, h("tbody", {}, list.map((p) => h("tr", { class: "click", onclick: () => pick(p) }, h("td", {}, h("b", {}, p.name), w.projectId === p.id && " (selected)"), h("td", { class: "muted small" }, fmt(p.created_at)), h("td", {}, h("span", { class: "btn" }, "Select")))))) : empty("Nothing imported yet", "Use the upload form above.")));
}
function dependencyGraphView(a) {
  const g = a.dependency_graph;
  if (!g || !g.nodes || !g.nodes.length) return h("p", { class: "muted" }, "No dependency graph nodes.");
  const projEdges = (g.edges || []).filter((e) => e.kind === "project_reference");
  return h("div", {},
    kv("Migration order (bottom-up)", h("span", { class: "mono small" }, (g.topological_order || []).join(" → ") || "—")),
    g.cycles && g.cycles.length > 0 && h("div", { class: "alert bad" }, "Circular project references detected: " + g.cycles.map((c) => c.join(" -> ")).join("; ")),
    projEdges.length > 0
      ? h("table", {}, h("thead", {}, h("tr", {}, ["Dependent project", "References", "Kind"].map((x) => h("th", {}, x)))),
          h("tbody", {}, projEdges.map((e) => h("tr", {}, h("td", { class: "mono small" }, e.from), h("td", { class: "mono small" }, e.to), h("td", {}, h("span", { class: "badge b-info" }, e.kind))))))
      : h("p", { class: "small muted" }, "No inter-project ProjectReference edges (standalone or package-only dependencies)."));
}
const stepAnalysis = async (w) => h("div", {},
  h("div", { class: "card" }, h("h2", {}, "2 · Source analysis"), h("p", { class: "muted" }, "Detected by scanning the project files — nothing is executed."),
    analysisTable(w.pre.assessment),
    kv("Solution files", w.pre.assessment.solution_files.join(", ") || "none"), kv("Source frameworks", (w.pre.assessment.source_frameworks || []).join(", ") || "legacy"),
    kv("Source files", w.pre.assessment.source_files),
    kv("SQL usage detected", w.pre.assessment.sql_usage ? "yes" : "no"), kv("Entity Framework detected", w.pre.assessment.entity_framework_usage ? "yes" : "no"),
    h("h3", { style: "margin-top:14px" }, "Dependency graph & build order"), dependencyGraphView(w.pre.assessment),
    h("h3", { style: "margin-top:14px" }, "Technology findings"),
    w.pre.technology_findings.length ? w.pre.technology_findings.map((t) => h("div", { class: "row", style: "margin-bottom:6px" }, h("b", {}, t.technology), badge(t.automation_level), h("span", { class: "muted small" }, t.message))) : h("p", { class: "muted" }, "None."),
    h("h3", { style: "margin-top:14px" }, "Packages & advisories"), packageTable(w.pre.package_findings)),
  architectureSummaryCard(w.pre.assessment));
async function stepTarget(w) {
  const [tg, sys] = await Promise.all([api("/targets"), api("/system/status")]);
  const refresh = async () => { w.pre = null; w.run = null; route(); };
  const cur = tg.targets.find((t) => t.moniker === w.target);
  return h("div", { class: "card" }, h("h2", {}, "3 · Target configuration"),
    kv("Source framework", w.pre.assessment.projects.map((p) => p.target_framework || "legacy .NET Framework").join(", ")),
    h("div", { class: "grid g2", style: "margin:12px 0" }, tg.targets.map((t) => {
      const sdk = (sys.toolchain.targets[t.moniker] || {}).sdk_available;
      return h("div", { class: "opt" + (w.target === t.moniker ? " sel" : "") + (t.supported ? "" : " dis"), onclick: () => { w.target = t.moniker; w.riskAccepted = false; refresh(); } },
        h("div", { class: "row" }, h("b", {}, t.moniker), h("span", { class: "badge b-mute" }, t.channel), t.recommended && h("span", { class: "badge b-info" }, "recommended"), h("span", { class: "badge " + (sdk ? "b-ok" : "b-warn") }, sdk ? "SDK installed" : "SDK not installed")),
        h("div", { class: "small muted" }, `Support until ${t.support_ends}. ${t.note}`));
    })),
    cur.requires_risk_acceptance && h("label", { class: "row" }, h("input", { type: "checkbox", checked: w.riskAccepted, onchange: (e) => { w.riskAccepted = e.target.checked; refresh(); } }), "I accept the support-lifecycle risk of this target."),
    h("label", { class: "row", style: "margin-top:8px" }, h("input", { type: "checkbox", checked: w.strategy === "preserve", onchange: (e) => { w.strategy = e.target.checked ? "preserve" : "side_by_side"; refresh(); } }),
      h("b", {}, "Preserve existing architecture"), h("span", { class: "muted" }, "(default on — monoliths stay monoliths, public contracts untouched)")),
    !(sys.toolchain.targets[w.target] || {}).sdk_available && h("div", { class: "alert warn", style: "margin-top:12px" }, `The .NET SDK for ${w.target} is not installed on this machine, so the build/test gates cannot run for it. Install that SDK or choose a target whose SDK is installed.`));
}
async function stepAssessment(w) {
  const r = w.pre.readiness, a = w.pre.assessment;
  return h("div", {}, h("div", { class: "card" }, h("h2", {}, "4 · Migration assessment"),
    h("div", { class: "grid g3" },
      h("div", {}, h("div", { class: "score" }, r.score + "%"), h("div", { class: "bar" }, h("i", { style: `width:${r.score}%` })), h("div", { class: "small muted", style: "margin-top:6px" }, "Readiness: ", badge(r.status === "ready" ? "passed" : r.status === "blocked" ? "blocked" : "warning"))),
      h("div", {}, kv("Automation level", badge(a.automation_level)), kv("Blockers", r.blocking_findings), kv("Warnings", r.warnings)),
      h("div", {}, h("div", { class: "small muted" }, "Score formula (computed from findings):"), h("code", {}, r.formula))),
    h("div", { class: "alert " + (a.automation_level === "automated" && !a.blockers.length ? "ok" : "warn"), style: "margin-top:14px" }, h("b", {}, "Recommended path: "), a.recommended_action)),
    h("div", { class: "card" }, h("h3", {}, "Blockers"), a.blockers.length ? a.blockers.map((b) => h("div", { style: "margin-bottom:6px" }, h("span", { class: "badge b-bad" }, b.code), " ", b.message, h("span", { class: "muted small mono" }, " " + b.path))) : h("p", { class: "muted" }, "None."),
      h("h3", { style: "margin-top:12px" }, "Warnings"), a.warnings.length ? a.warnings.map((b) => h("div", {}, h("span", { class: "badge b-warn" }, b.code || "WARN"), " ", b.message)) : h("p", { class: "muted" }, "None."),
      h("h3", { style: "margin-top:12px" }, "Business-logic review areas"),
      a.business_logic_findings.length ? a.business_logic_findings.map((b) => h("div", {}, h("span", { class: "badge b-warn" }, b.category || "review"), " ", b.message || JSON.stringify(b))) : h("p", { class: "muted" }, "No sensitive business areas (payroll, tax, invoicing…) detected by keyword scan. Equivalence of business behaviour is never claimed without tests.")));
}
async function stepPlan(w) {
  const p = w.pre.plan;
  return h("div", { class: "card" }, h("h2", {}, "5 · Migration plan"),
    h("div", { class: "row small muted" }, "Strategy: " + p.strategy, "· Architecture preserved: " + (p.architecture_preserved ? "yes" : "no"), "· Production DB writes allowed: " + (p.production_database_writes_allowed ? "yes" : "never")),
    h("table", {}, h("thead", {}, h("tr", {}, ["#", "Step", "Expected change", "Files", "Risk", "Automated", "Manual review"].map((x) => h("th", {}, x)))),
      h("tbody", {}, p.tasks.map((t) => h("tr", {}, h("td", {}, t.sequence), h("td", {}, h("b", {}, t.name), h("div", { class: "small muted" }, t.description)), h("td", { class: "small" }, t.expected_change),
        h("td", { class: "mono small" }, t.affected_files.join(", ") || "—"), h("td", {}, h("span", { class: "badge " + (t.risk === "high" ? "b-bad" : t.risk === "medium" ? "b-warn" : "b-ok") }, t.risk)),
        h("td", {}, t.automation_supported ? "yes" : "no"), h("td", {}, t.manual_review_required ? h("span", { class: "badge b-warn" }, "required") : "no"))))));
}
async function stepExecute(w) {
  const a = w.pre.assessment; const sys = await api("/system/status");
  const can = a.automation_level === "automated" && !a.blockers.length;
  const start = async () => {
    try { const r = await post(`/projects/${w.projectId}/runs`, { target_framework: w.target, strategy: w.strategy, risk_accepted: w.riskAccepted }); w.runId = r.id; w.run = null; toast("Run queued"); route(); }
    catch (e) { toast(e.message, true); }
  };
  const box = h("div", { class: "card" }, h("h2", {}, "6 · Execute migration"));
  if (!w.runId) {
    box.append(!can && h("div", { class: "alert warn" }, "This project is not eligible for automated conversion (" + a.automation_level + "). You may still queue a run: the engine will stop at the assessment boundary, record the blockers and will NOT fake a migration."),
      !sys.worker.available && h("div", { class: "alert warn" }, "No worker is online. Start one in another terminal: ", h("code", {}, "dotnet-migrator worker")),
      h("p", { class: "muted" }, `Target ${w.target} · strategy ${w.strategy}. The worker restores, builds and tests the legacy source first, then converts a copy — your original files are never modified.`),
      h("button", { class: "btn primary", onclick: start }, "Start migration run"));
    return box;
  }
  const run = w.run = await api("/runs/" + w.runId);
  box.append(runProgress(run, sys));
  if (["queued", "running"].includes(run.status)) S.timer = setInterval(async () => { const r = await api("/runs/" + w.runId); if (!["queued", "running"].includes(r.status)) route(); else { w.run = r; box.replaceChildren(h("h2", {}, "6 · Execute migration"), runProgress(r, sys)); } }, 2000);
  if (run.status === "queued") box.append(h("button", { class: "btn danger", onclick: async () => { try { await post(`/runs/${run.id}/cancel`); route(); } catch (e) { toast(e.message, true); } } }, "Cancel queued run"));
  return box;
}
function runProgress(run, sys) {
  return h("div", {}, h("div", { class: "row" }, "Status:", badge(run.status), h("span", { class: "muted small" }, "Run " + run.id)),
    run.status === "queued" && !(sys && sys.worker.available) && h("div", { class: "alert warn", style: "margin-top:10px" }, "Waiting for a worker. Start it with ", h("code", {}, "dotnet-migrator worker")),
    run.stages.map((s) => h("div", { class: "stage" }, badge(s.status), h("b", {}, s.name), h("span", { class: "muted small" }, s.finished_at ? fmt(s.finished_at) : ""))),
    run.error && h("div", { class: "alert bad", style: "margin-top:10px" }, run.error));
}
function zipDownloadBtn(run) {
  const zipA = (run.artifacts || []).find((a) => a.name === "migrated-solution.zip");
  if (!zipA) return null;
  return h("a", { class: "btn primary", href: `/runs/${run.id}/artifacts/${zipA.id}/content`, download: `${run.id.slice(0, 8)}-migrated-solution.zip` }, "Download Migrated ZIP");
}
async function stepValidation(w) {
  const run = w.run = await api("/runs/" + w.runId); const v = run.validation;
  const card = h("div", { class: "card" }, h("div", { class: "row", style: "justify-content:space-between" }, h("h2", { style: "margin:0" }, "7 · Validation"), zipDownloadBtn(run)));
  if (!v) { card.append(h("div", { class: "alert warn", style: "margin-top:10px" }, "No validation evidence yet. Status: " + run.status + (run.error ? " — " + run.error : ""))); return card; }
  card.append(
    v.validation_status === "unverified_no_sdk" && h("div", { class: "alert warn", style: "margin-top:10px" }, h("b", {}, "Partial / Unverified: "), "Files were transformed and packaged into migrated-solution.zip, but .NET compiler/test gates could NOT execute because the target .NET SDK is not installed here."),
    v.validation_status === "failed" && h("div", { class: "alert bad", style: "margin-top:10px" }, h("b", {}, "Compiler verification failed: "), "Review diagnostics below or download migrated-solution.zip to inspect locally."),
    gateList(v),
    v.diagnostics && v.diagnostics.length > 0 && h("div", { style: "margin-top:12px" }, h("h3", {}, "Compiler diagnostics"), h("div", { class: "log" }, v.diagnostics.map((d) => h("div", {}, `[${d.severity}] ${d.code} ${d.file}:${d.line} — ${d.message}`)))),
    testComparison(v));
  return card;
}
const GATE_LABEL = { baseline_restore: "Baseline restore", baseline_build: "Baseline build", baseline_tests: "Baseline tests", target_restore: "Target restore", target_build: "Target build", target_tests: "Target tests", test_failure_comparison: "Test failure comparison", runtime_behavior: "Runtime verification", database_integration: "Database verification", deployment_smoke: "Deployment verification", production_database_writes: "Production DB writes" };
const gateList = (v) => h("div", { style: "margin-top:10px" }, v.gates.map((g) => h("div", { class: "gate" }, h("b", {}, GATE_LABEL[g.name] || g.name), badge(g.status), h("span", { class: "muted small" }, g.detail + (g.required ? "" : " (not required)")))),
  h("div", { class: "alert info", style: "margin-top:12px" }, h("b", {}, "Status summary: "), (v.completion_claim || "Human runtime/database/deployment checks remain.")));
const testComparison = (v) => v.test_comparison ? h("p", { class: "small muted" }, `Baseline failing tests: ${v.test_comparison.baseline_failed.length} · New failures after migration: ${(v.test_comparison.new_failures || []).length}`) : null;
async function stepReview(w) {
  const run = w.run = await api("/runs/" + w.runId); const diffA = run.artifacts.find((a) => a.name === "migration.diff");
  const card = h("div", { class: "card" }, h("div", { class: "row", style: "justify-content:space-between" }, h("h2", { style: "margin:0" }, "8 · Review & approval"), zipDownloadBtn(run)));
  if (!diffA) { card.append(h("div", { class: "alert warn", style: "margin-top:10px" }, "No diff exists — the run is " + run.status + ". Nothing was converted.")); return card; }
  const text = await (await fetch(`/runs/${run.id}/artifacts/${diffA.id}/content`)).text();
  card.append(h("h3", { style: "margin-top:12px" }, "File-level diff"), diffView(text), h("div", { class: "row end", style: "margin-top:14px" }, approvalControls(run)));
  return card;
}
function diffView(text) {
  return h("div", { class: "diff" }, text.split("\n").map((l) => h("div", { class: l.startsWith("+++") || l.startsWith("---") ? "file" : l.startsWith("@@") ? "hunk" : l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : "" }, l || " ")));
}
function approvalControls(run) {
  const rollbackBtn = h("button", { class: "btn", onclick: async () => { try { await post(`/runs/${run.id}/rollback`); toast("Run rolled back (original source unchanged)"); route(); } catch (e) { toast(e.message, true); } } }, "Rollback");
  if (run.status !== "awaiting_review") return [h("span", { class: "muted" }, "Decision recorded: "), badge(run.status), rollbackBtn];
  const gatesPassed = Boolean(run.result_summary && run.result_summary.compiler_gates_passed);
  return [
    rollbackBtn,
    h("button", { class: "btn danger", onclick: () => rejectModal(run.id) }, "Reject…"),
    h("button", { class: "btn primary", disabled: !gatesPassed, title: gatesPassed ? "Approve verified run" : "Cannot approve while compiler gates are unverified or failed", onclick: async () => { try { await post(`/runs/${run.id}/approve`); toast("Run approved"); route(); } catch (e) { toast(e.message, true); } } }, "Approve"),
  ];
}
function rejectModal(id) {
  const reason = h("textarea", { rows: 3, style: "width:100%", placeholder: "Reason for rejection" });
  const m = h("div", { class: "modal-back" }, h("div", { class: "modal" }, h("h2", {}, "Reject migration"), reason, h("div", { class: "row end", style: "margin-top:12px" },
    h("button", { class: "btn", onclick: () => m.remove() }, "Cancel"), h("button", { class: "btn danger", onclick: async () => { try { await post(`/runs/${id}/reject`, { reason: reason.value }); m.remove(); route(); } catch (e) { toast(e.message, true); } } }, "Reject"))));
  $("#modal-root").append(m);
}
function runKpiGrid(run) {
  const rs = run.result_summary || {};
  const kpi = (k, v) => h("div", { class: "kpi-card" }, h("div", { class: "k" }, k), h("div", { class: "v" }, v));
  const buildLabel =
    rs.validation_status === "unverified_no_sdk"
      ? "UNVERIFIED (No SDK)"
      : rs.compiler_gates_passed
        ? "PASSED"
        : rs.validation_status === "failed"
          ? "FAILED"
          : run.status;
  return h("div", { class: "grid g4", style: "margin:12px 0" },
    kpi("Source framework", (rs.source_frameworks || []).join(", ") || "—"),
    kpi("Architecture", rs.primary_architecture || "Standard"),
    kpi("Target framework", run.target_framework),
    kpi("Current stage", run.current_stage || "—"),
    kpi("Files analyzed / modified", `${rs.files_analyzed ?? "—"} / ${rs.files_modified ?? "—"}`),
    kpi("Dependencies migrated", `${rs.dependencies_migrated ?? 0} (${rs.dependency_vulnerabilities ?? 0} advisories)`),
    kpi("Build status", buildLabel),
    kpi("Errors / Repair attempts", `${rs.compiler_error_count ?? 0} / ${rs.repair_iterations ?? 0}`));
}

async function stepResults(w) {
  const run = w.run = await api("/runs/" + w.runId);
  const rs = run.result_summary || {};
  return h("div", { class: "card" },
    h("div", { class: "row", style: "justify-content:space-between" }, h("h2", { style: "margin:0" }, "9 · Final results"), zipDownloadBtn(run)),
    h("div", { class: "row", style: "margin-top:10px" }, "Final status:", badge(run.status), rs.unverified && badge("unverified")),
    rs.unverified && h("div", { class: "alert warn", style: "margin-top:10px" }, "UNVERIFIED MIGRATION: Download migrated-solution.zip and run scripts/validate-dotnet.ps1 with .NET 10 SDK installed to verify compilation and tests."),
    run.status !== "approved" && !rs.unverified && h("p", { class: "muted" }, run.status === "awaiting_review" ? "Compiler gates passed, but the run is NOT approved until a human approves it on the Review step." : "This run did not reach the approved state."),
    runKpiGrid(run),
    resultFacts(run), artifactTable(run));
}
function resultFacts(run) {
  const rs = run.result_summary || {};
  return h("div", { style: "margin:10px 0" }, kv("Target framework", run.target_framework),
    kv("Detected architecture", `${rs.primary_architecture || "—"} (${(rs.architecture_patterns || []).join(", ") || "standard"})`),
    kv("Strategy", run.strategy + (rs.architecture_preserved ? " (architecture preserved)" : "")),
    kv("Compiler/test gates", rs.validation_status === "unverified_no_sdk" ? "UNVERIFIED (no matching .NET SDK)" : rs.compiler_gates_passed === undefined ? "not run" : rs.compiler_gates_passed ? "passed" : "failed"),
    kv("Repair iterations", rs.repair_iterations ?? 0),
    kv("Human review", rs.human_approval_required ? "required — " + run.status : "—"),
    kv("Business-logic equivalence claimed", "no"), kv("Finished", fmt(run.finished_at)));
}
const artifactTable = (run) => run.artifacts.length ? h("table", {}, h("thead", {}, h("tr", {}, ["Artifact", "Kind", "Size", "SHA-256", ""].map((x) => h("th", {}, x)))),
  h("tbody", {}, run.artifacts.map((a) => h("tr", {}, h("td", { class: "mono small" }, a.name), h("td", {}, a.kind), h("td", {}, a.size_bytes + " B"), h("td", { class: "mono small" }, a.sha256.slice(0, 12) + "…"), h("td", {}, h("a", { class: "btn" + (a.kind === "migrated_zip" ? " primary" : ""), href: `/runs/${run.id}/artifacts/${a.id}/content`, download: a.name.split("/").pop() }, "Download")))))) : h("p", { class: "muted" }, "No artifacts.");

// ---------- Runs ----------
async function runs() {
  const [list, projs] = await Promise.all([api("/runs"), api("/projects")]); const names = Object.fromEntries(projs.map((p) => [p.id, p.name]));
  return h("div", { class: "page" }, head("Migration Runs", "All runs for this workspace.", h("a", { class: "btn primary", href: "#/migrate" }, "New migration")),
    h("div", { class: "card" }, list.length ? h("table", {}, h("thead", {}, h("tr", {}, ["Project", "Target", "Status", "Stage", "Created"].map((x) => h("th", {}, x)))),
      h("tbody", {}, list.map((r) => h("tr", { class: "click", onclick: () => (location.hash = "#/run/" + r.id) }, h("td", {}, names[r.project_id] || r.project_id), h("td", {}, r.target_framework), h("td", {}, badge(r.status), r.result_summary && r.result_summary.unverified ? h("span", { style: "margin-left:6px" }, badge("unverified")) : null), h("td", {}, r.current_stage), h("td", { class: "small muted" }, fmt(r.created_at))))))
      : empty("No runs yet", "Start a migration to see it here.")));
}
async function runDetail(id) {
  const [run, events, sys] = await Promise.all([api("/runs/" + id), api(`/runs/${id}/events`), api("/system/status")]);
  const diffA = run.artifacts.find((a) => a.name === "migration.diff");
  if (["queued", "running"].includes(run.status)) S.timer = setInterval(route, 3000);
  return h("div", { class: "page" }, head("Run " + id.slice(0, 8), `${run.target_framework} · requested by ${run.requested_by}`, zipDownloadBtn(run), h("a", { class: "btn", href: "#/runs" }, "All runs")),
    h("div", { class: "card" }, runProgress(run, sys), runKpiGrid(run), run.status === "blocked" && run.assessment && h("div", { class: "alert warn", style: "margin-top:10px" }, h("b", {}, "Why blocked: "), run.assessment.recommended_action)),
    run.validation && h("div", { class: "card" }, h("h2", {}, "Validation"), gateList(run.validation)),
    diffA && h("div", { class: "card" }, h("h2", {}, "Diff"), diffView(await (await fetch(`/runs/${id}/artifacts/${diffA.id}/content`)).text()), h("div", { class: "row end", style: "margin-top:12px" }, approvalControls(run))),
    h("div", { class: "card" }, h("h2", {}, "Result & Artifacts"), resultFacts(run), artifactTable(run)),
    h("div", { class: "card" }, h("h2", {}, "Event log"), h("div", { class: "log" }, events.length ? events.map((e) => h("div", {}, `${fmt(e.created_at)} [${e.level}] ${e.message}`)) : "No events.")));
}

// ---------- SQL Intelligence ----------
const SQL_SAMPLE = { server: "SAMPLE-SERVER", database: "SampleHR", summary: { tables: 3, views: 1, procedures: 1, functions: 0, triggers: 1 },
  tables: [["dbo.Employee", "Id (PK), Name, DepartmentId (FK), Salary"], ["dbo.Department", "Id (PK), Name"], ["dbo.Attendance", "Id (PK), EmployeeId (FK), Day, Hours"]],
  findings: ["Stored procedure usp_CalcPayroll contains payroll logic → business-logic review required", "Trigger trg_Attendance_Audit writes to a table → verify behaviour on target runtime", "Legacy EF6 EDMX mapping detected → plan EF Core migration"] };
async function sql() {
  const projs = await api("/projects"); const sel = h("select", {}, projs.map((p) => h("option", { value: p.id }, p.name)));
  const server = h("input", { type: "text", placeholder: "server\\instance" }), db = h("input", { type: "text", placeholder: "database" }), env = h("input", { type: "text", value: "UPLIFTER_SQL_CONNECTION" });
  const list = h("div", {});
  const load = async () => { if (!sel.value) return; const items = await api(`/projects/${sel.value}/sql-inspections`);
    list.replaceChildren(items.length ? h("table", {}, h("thead", {}, h("tr", {}, ["Server", "Database", "Status", "Read-only", "Result"].map((x) => h("th", {}, x)))), h("tbody", {}, items.map((i) => h("tr", {}, h("td", {}, i.server), h("td", {}, i.database), h("td", {}, badge(i.status)), h("td", {}, i.read_only ? "yes" : "NO"), h("td", { class: "small" }, i.error ? i.error : i.summary ? JSON.stringify(i.summary.summary || i.summary) : "—")))))
      : h("p", { class: "muted" }, "No live inspections yet.")); };
  sel.onchange = load; load();
  const sample = h("div", { style: "display:none" }, h("div", { class: "sample-banner" }, "SAMPLE DATA — NOT A LIVE DATABASE. For presentation only."),
    h("div", { class: "row small" }, Object.entries(SQL_SAMPLE.summary).map(([k, v]) => h("span", { class: "badge b-mute" }, `${k}: ${v}`))),
    h("table", {}, h("tbody", {}, SQL_SAMPLE.tables.map(([t, c]) => h("tr", {}, h("td", { class: "mono" }, t), h("td", { class: "small" }, c))))), h("h3", { style: "margin-top:12px" }, "Example findings"), SQL_SAMPLE.findings.map((f) => h("div", { class: "small" }, "• " + f)));
  return h("div", { class: "page" }, head("SQL Intelligence", "Read-only SQL Server catalog inspection."),
    h("div", { class: "alert info" }, "Read-only by design: only catalog metadata is read; no INSERT/UPDATE/DELETE/ALTER/DROP/EXECUTE is ever issued. The connection string is read from an environment variable on the worker — it is never stored or returned by the API."),
    h("div", { class: "card" }, h("h2", {}, "New inspection"), !projs.length ? empty("Import a project first", "Inspections are attached to a project.") : h("div", {},
      h("div", { class: "row" }, h("label", { class: "field" }, "Project", sel), h("label", { class: "field" }, "Server", server), h("label", { class: "field" }, "Database", db), h("label", { class: "field" }, "Env var holding connection string", env),
        h("button", { class: "btn primary", onclick: async () => { try { await post(`/projects/${sel.value}/sql-inspections`, { server: server.value, database: db.value, connection_env_var: env.value }); toast("Inspection queued"); load(); } catch (e) { toast(e.message, true); } } }, "Queue inspection")), h("div", { style: "margin-top:14px" }, list))),
    h("div", { class: "card" }, h("div", { class: "row" }, h("h2", { style: "margin:0" }, "Sample inspection"), h("button", { class: "btn", onclick: (e) => { sample.style.display = sample.style.display === "none" ? "block" : "none"; } }, "Show / hide")), sample));
}

// ---------- Reports ----------
async function reports() {
  const list = await api("/runs"); const withArt = await Promise.all(list.slice(0, 20).map((r) => api("/runs/" + r.id)));
  const rows = withArt.flatMap((r) => r.artifacts.map((a) => ({ r, a })));
  return h("div", { class: "page" }, head("Reports & Artifacts", "Evidence produced by migration runs."),
    h("div", { class: "card" }, rows.length ? h("table", {}, h("thead", {}, h("tr", {}, ["Run", "Artifact", "Kind", "Size", ""].map((x) => h("th", {}, x)))),
      h("tbody", {}, rows.map(({ r, a }) => h("tr", {}, h("td", { class: "mono small" }, h("a", { href: "#/run/" + r.id }, r.id.slice(0, 8))), h("td", {}, a.name), h("td", {}, a.kind), h("td", {}, a.size_bytes + " B"), h("td", {}, h("a", { class: "btn", href: `/runs/${r.id}/artifacts/${a.id}/content`, download: a.name.split("/").pop() }, "Download")))))) : empty("No artifacts yet", "Artifacts appear after a migration run executes.")));
}
async function history() {
  const ev = await api("/audit");
  return h("div", { class: "page" }, head("Migration History", "Immutable audit trail of actions."),
    h("div", { class: "card" }, ev.length ? h("table", {}, h("thead", {}, h("tr", {}, ["When", "Actor", "Action", "Resource"].map((x) => h("th", {}, x)))),
      h("tbody", {}, ev.map((e) => h("tr", {}, h("td", { class: "small" }, fmt(e.created_at)), h("td", {}, e.actor), h("td", {}, h("span", { class: "badge b-info" }, e.action)), h("td", { class: "mono small" }, e.resource_type + " " + e.resource_id.slice(0, 8)))))) : empty("No audit events", "Actions will be recorded here.")));
}
async function settings() {
  const [sys, prov] = await Promise.all([api("/system/status"), api("/providers")]);
  const prow = (p) => h("tr", {}, h("td", {}, h("b", {}, p.name)), h("td", {}, h("span", { class: "badge " + (p.available ? "b-ok" : "b-mute") }, p.status.replace("_", " "))), h("td", { class: "small muted" }, p.note));
  return h("div", { class: "page" }, head("Settings", "Toolchain, providers and security posture."),
    h("div", { class: "card" }, h("h2", {}, "Toolchain"), kv(".NET SDKs", sys.toolchain.sdks.join(", ") || "none detected"), kv("Execution mode", sys.api.execution_mode), sys.limitations.map((l) => h("div", { class: "alert warn" }, l))),
    h("div", { class: "card" }, h("h2", {}, "Native tools"), h("table", {}, h("tbody", {}, prov.native.map(prow)))),
    h("div", { class: "card" }, h("h2", {}, "External AI providers"), h("p", { class: "small muted" }, "Optional and off by default. Deterministic conversion never depends on them, and source code is never sent without explicit consent."), h("table", {}, h("tbody", {}, prov.external.map(prow)))));
}

// ---------- AI Studio & RAG ----------
async function ai() {
  const [projs, ragAll, sys] = await Promise.all([api("/projects"), api("/rag/documents"), api("/system/status")]);
  const projSel = h("select", {}, h("option", { value: "" }, "— Paste custom code —"), projs.map((p) => h("option", { value: p.id }, p.name)));
  const fileSel = h("select", { disabled: true }, h("option", { value: "" }, "Select a file"));
  const srcVer = h("select", {}, ["net35", "net45", "net472", "net48", "netcoreapp2.1", "netcoreapp3.1", "net5.0", "net6.0", "net7.0", "net8.0", "net9.0"].map((v) => h("option", { value: v, selected: v === "net48" }, v)));
  const tgtVer = h("select", {}, ["net10.0", "net11.0", "net8.0", "net9.0"].map((v) => h("option", { value: v }, v)));
  const provSel = h("select", {}, [
    ["local", "Fine-Tuned Local QLoRA Adapter Only (Primary)"],
    ["auto", "Local QLoRA Primary → Authorized Cloud Fallback"],
    ["gemini", "Google Gemini API (Explicit Consent)"],
    ["groq", "Groq OpenAI-Compatible API (Explicit Consent)"],
  ].map(([v, l]) => h("option", { value: v }, l)));
  const taskInput = h("input", { type: "text", style: "flex:1;min-width:260px", placeholder: "Migration task (e.g., Convert EF6 query or ASP.NET MVC controller to .NET 10)" });
  const codeBox = h("textarea", { rows: 12, class: "mono", style: "width:100%", placeholder: "Paste legacy C# or .csproj code here, or pick a project file above..." },
`using System.Web.Mvc;

namespace LegacyApp.Controllers
{
    public class HomeController : Controller
    {
        public ActionResult Index()
        {
            return View();
        }
    }
}`);
  const ragOut = h("div", {});
  const evalOut = h("div", {});
  const aiOut = h("div", {});
  let loadedFiles = [];

  const renderRag = (docs) => {
    ragOut.replaceChildren(docs.length ? docs.map((d) => h("div", { style: "padding:8px 0;border-bottom:1px solid var(--border)" },
      h("div", { class: "row" }, h("b", {}, d.title), h("span", { class: "badge b-info" }, d.source_category || d.category), d.license && h("span", { class: "badge b-mute" }, d.license), d.score !== undefined && h("span", { class: "badge b-ok" }, `score ${d.score} (bm25 ${d.bm25_score} · vec ${d.vector_score})`)),
      d.source_url && h("div", { class: "small muted" }, `${d.attribution || ""} — `, h("a", { href: d.source_url, target: "_blank", rel: "noopener noreferrer" }, d.source_url)),
      h("div", { class: "small", style: "margin-top:4px" }, d.content))) : h("p", { class: "muted" }, "No matching knowledge chunks."));
  };
  renderRag(ragAll.documents.slice(0, 4));

  projSel.onchange = async () => {
    if (!projSel.value) {
      fileSel.disabled = true; fileSel.replaceChildren(h("option", { value: "" }, "Select a file")); return;
    }
    const res = await api(`/projects/${projSel.value}/files`);
    loadedFiles = res.files || [];
    fileSel.disabled = false;
    fileSel.replaceChildren(h("option", { value: "" }, `Choose file (${loadedFiles.length})`), loadedFiles.map((f) => h("option", { value: f.path }, f.path)));
  };
  fileSel.onchange = () => {
    const f = loadedFiles.find((x) => x.path === fileSel.value);
    if (f) codeBox.value = f.content;
  };

  const searchRag = async () => {
    const res = await post("/rag/search", { query: `${taskInput.value} ${codeBox.value.slice(0, 400)}`, source_version: srcVer.value, target_version: tgtVer.value, top_k: 4 });
    renderRag(res.matches);
  };

  const ingestBtn = h("button", { class: "btn", onclick: async () => {
    ingestBtn.disabled = true; ingestBtn.textContent = "Ingesting live sources…";
    try {
      const r = await post("/rag/ingest", {});
      toast(`RAG updated: ${r.total_documents} total chunks (+${r.report.added} added, ${r.report.skipped_duplicates} deduped)`);
      const fresh = await api("/rag/documents");
      renderRag(fresh.documents.slice(0, 5));
    } catch (e) { toast(e.message, true); }
    finally { ingestBtn.disabled = false; ingestBtn.textContent = "Ingest Live Sources"; }
  } }, "Ingest Live Sources");

  const evalBtn = h("button", { class: "btn", onclick: async () => {
    const ev = await api("/rag/evaluate?k=3");
    evalOut.replaceChildren(h("div", { class: "alert info", style: "margin-bottom:10px" },
      h("b", {}, `RAG Eval (K=${ev.k}, Index=${ev.index_size} chunks): `),
      `Precision@${ev.k}=${ev.precision_at_k} · Recall@${ev.k}=${ev.recall_at_k} · MRR=${ev.mrr}`));
  } }, "Evaluate RAG (MRR / P@K)");

  const runBtn = h("button", { class: "btn primary", onclick: async () => {
    if (!codeBox.value.trim()) return toast("Enter or select source code first", true);
    runBtn.disabled = true; runBtn.textContent = "Modernizing…";
    aiOut.replaceChildren(loading());
    try {
      const res = await post("/ai/modernize", {
        source_code: codeBox.value,
        source_version: srcVer.value,
        target_version: tgtVer.value,
        task: taskInput.value || undefined,
        file_path: fileSel.value || "Code.cs",
        provider: provSel.value,
        allow_cloud_fallback: provSel.value === "gemini" || provSel.value === "groq",
      });
      renderRag(res.rag_context || []);
      const saveBtn = h("button", { class: "btn", onclick: async () => {
        try {
          await post("/dataset/examples", {
            split: "train",
            project_group: projSel.value ? (projs.find((p) => p.id === projSel.value)?.name || "ai-studio") : "ai-studio",
            source_version: srcVer.value,
            target_version: tgtVer.value,
            task: taskInput.value || `Modernize ${fileSel.value || "code"} to ${tgtVer.value}`,
            dependencies: res.required_packages || [],
            old_code: codeBox.value,
            new_code: res.new_code,
            explanation: res.explanation,
            verified: false,
          });
          saveBtn.disabled = true; saveBtn.textContent = "Saved to Dataset ✓";
          toast("Saved example to Fine-Tuning Dataset");
        } catch (e) { toast(e.message, true); }
      } }, "Save to Fine-Tuning Dataset");

      aiOut.replaceChildren(
        h("div", { class: "card" },
          h("div", { class: "row", style: "justify-content:space-between;margin-bottom:10px" },
            h("div", { class: "row" }, h("h2", { style: "margin:0" }, "AI Modernization Output"), h("span", { class: "badge b-info" }, `${res.provider_used} · ${res.model}`), res.fallback_used && h("span", { class: "badge b-warn" }, "Gemini Fallback Used")),
            saveBtn),
          res.primary_error && h("div", { class: "alert warn" }, "Primary local adapter note: " + res.primary_error),
          h("p", {}, h("b", {}, "Explanation: "), res.explanation),
          res.required_packages.length > 0 && kv("Required NuGet packages", res.required_packages.map((p) => h("span", { class: "badge b-ok", style: "margin-right:4px" }, p))),
          res.breaking_changes.length > 0 && h("div", { class: "alert warn", style: "margin-top:10px" }, h("b", {}, "Breaking changes / review notes:"),
            h("ul", { style: "margin:6px 0 0;padding-left:18px" }, res.breaking_changes.map((b) => h("li", {}, b)))),
          h("h3", { style: "margin-top:12px" }, "Generated Diff"), diffView(res.diff),
          h("h3", { style: "margin-top:12px" }, "Modernized Code"),
          h("pre", { class: "log", style: "max-height:320px" }, res.new_code),
          res.confidence_notes && h("p", { class: "small muted", style: "margin-top:8px" }, res.confidence_notes),
        )
      );
    } catch (e) {
      aiOut.replaceChildren(h("div", { class: "alert bad" }, e.message));
      toast(e.message, true);
    } finally {
      runBtn.disabled = false; runBtn.textContent = "Modernize with AI (RAG)";
    }
  } }, "Modernize with AI (RAG)");

  const ap = sys.ai_providers || {};
  return h("div", { class: "page" },
    head("AI Studio & RAG", "Hybrid RAG retrieval + primary fine-tuned QLoRA adapter (no silent external fallback)."),
    h("div", { class: "alert info" },
      h("b", {}, "Inference routing: "),
      `Local QLoRA (${ap.local_adapter ? ap.local_adapter.status : "not_configured"}) · Cloud fallback (${ap.cloud_fallback_enabled ? "enabled" : "disabled by default"}) · Gemini (${ap.gemini_fallback && ap.gemini_fallback.configured ? "configured" : "not_configured"}) · Groq (${ap.groq_fallback && ap.groq_fallback.configured ? "configured" : "not_configured"})`),
    h("div", { class: "card" },
      h("div", { class: "row", style: "margin-bottom:10px" },
        h("label", { class: "field" }, "Load from project", projSel),
        h("label", { class: "field" }, "Project file", fileSel),
        h("label", { class: "field" }, "Source version", srcVer),
        h("label", { class: "field" }, "Target version", tgtVer),
        h("label", { class: "field" }, "Provider", provSel)),
      h("div", { class: "row", style: "margin-bottom:10px" },
        taskInput,
        h("button", { class: "btn", onclick: searchRag }, "Retrieve RAG Context"),
        runBtn),
      codeBox),
    aiOut,
    h("div", { class: "card" },
      h("div", { class: "row", style: "justify-content:space-between;margin-bottom:10px" },
        h("h2", { style: "margin:0" }, `Knowledge Base (${ragAll.count} indexed chunks)`),
        h("div", { class: "row" }, evalBtn, ingestBtn)),
      evalOut,
      ragOut));
}

// ---------- Dataset & LoRA Fine-Tuning ----------
async function training() {
  const [cfg, ds] = await Promise.all([api("/training/config"), api("/dataset/examples")]);
  let currentSplit = "all";
  let selectedModel = cfg.base_models[0].hf_repo;

  const modelSel = h("select", { onchange: (e) => { selectedModel = e.target.value; updateLinks(); } },
    cfg.base_models.map((m) => h("option", { value: m.hf_repo }, `${m.name} (${m.params})`)));
  const kitLink = h("a", { class: "btn primary", href: `/training/kit.zip?model=${encodeURIComponent(selectedModel)}` }, "Download Kaggle + Python QLoRA Kit (.zip)");
  const scriptLinks = h("div", { class: "row" });
  const updateLinks = () => {
    kitLink.href = `/training/kit.zip?model=${encodeURIComponent(selectedModel)}`;
    scriptLinks.replaceChildren(cfg.scripts.map((s) => h("a", { class: "btn", href: `/training/script/${s}?model=${encodeURIComponent(selectedModel)}`, download: s }, s)));
  };
  updateLinks();

  const listWrap = h("div", {});
  const renderList = (examples) => {
    const filtered = currentSplit === "all" ? examples : examples.filter((e) => e.split === currentSplit);
    listWrap.replaceChildren(filtered.length ? h("table", {},
      h("thead", {}, h("tr", {}, ["Split", "Group", "Versions", "Task", "Verified", ""].map((x) => h("th", {}, x)))),
      h("tbody", {}, filtered.map((ex) => h("tr", {},
        h("td", {}, h("span", { class: "badge " + (ex.split === "train" ? "b-ok" : ex.split === "val" ? "b-info" : "b-warn") }, ex.split)),
        h("td", { class: "mono small" }, ex.project_group),
        h("td", { class: "small" }, `${ex.source_version} → ${ex.target_version}`),
        h("td", {}, h("b", {}, ex.task), h("div", { class: "small muted" }, ex.explanation)),
        h("td", {}, ex.verified ? badge("passed") : badge("pending")),
        h("td", {}, h("button", { class: "btn danger", onclick: async () => { await api(`/dataset/examples/${ex.id}`, { method: "DELETE" }); route(); } }, "Delete"))))))
      : empty("No examples in this split", "Add migration pairs from AI Studio or below."));
  };
  renderList(ds.examples);

  const splitTabs = h("div", { class: "tabs" }, ["all", "train", "val", "test"].map((sp) => {
    const btn = h("button", { class: "btn" + (sp === "all" ? " primary" : ""), onclick: () => {
      currentSplit = sp;
      Array.from(splitTabs.children).forEach((c) => c.classList.remove("primary"));
      btn.classList.add("primary");
      renderList(ds.examples);
    } }, sp.toUpperCase());
    return btn;
  }));

  const fSplit = h("select", {}, ["train", "val", "test"].map((v) => h("option", { value: v }, v)));
  const fGroup = h("input", { type: "text", placeholder: "project-group (prevents leakage)" });
  const fSrc = h("input", { type: "text", value: "net48" });
  const fTgt = h("input", { type: "text", value: "net10.0" });
  const fTask = h("input", { type: "text", placeholder: "Task description" });
  const fOld = h("textarea", { rows: 4, class: "mono", style: "width:100%", placeholder: "Old .NET code" });
  const fNew = h("textarea", { rows: 4, class: "mono", style: "width:100%", placeholder: "Modernized .NET code" });
  const fExp = h("input", { type: "text", style: "width:100%", placeholder: "Explanation: why was this changed?" });

  const stat = (n, l) => h("div", { class: "stat" }, h("div", { class: "n" }, n), h("div", { class: "l" }, l));
  const dv = cfg.dataset_validation || { valid: true, leakage_groups: [] };

  return h("div", { class: "page" },
    head("Dataset & LoRA Fine-Tuning", "Prepare leakage-validated repository-split JSONL datasets and export Kaggle GPU QLoRA scripts.", kitLink),
    h("div", { class: "alert " + (dv.valid ? "warn" : "bad") },
      h("b", {}, "Training & Split Status: "),
      dv.valid ? "Zero cross-split repository leakage verified. " : `LEAKAGE DETECTED in ${dv.leakage_groups.length} group(s)! `,
      "Kaggle GPU QLoRA training has NOT executed in this container (no GPU/Kaggle credentials present); download the Kaggle kit to run on a T4/P100 GPU and serve via training/inference_server.py."),
    h("div", { class: "grid g6", style: "margin-bottom:16px" },
      stat(ds.stats.total, "Total examples"), stat(ds.stats.train, "Train split"), stat(ds.stats.val, "Validation split"),
      stat(ds.stats.test, "Test split"), stat(ds.stats.verified, "Verified"), stat(cfg.rag_chunks, "RAG docs")),
    h("div", { class: "grid g2" },
      h("div", { class: "card" }, h("h2", {}, "Base Coding LLM & LoRA Config"),
        h("label", { class: "field", style: "margin-bottom:10px" }, "Select base model for generated train_qlora.py", modelSel),
        kv("Fine-tuning method", cfg.lora.method),
        kv("LoRA rank / alpha", `r=${cfg.lora.r}, lora_alpha=${cfg.lora.lora_alpha}, dropout=${cfg.lora.lora_dropout}`),
        kv("Learning rate / epochs", `${cfg.lora.learning_rate} · ${cfg.lora.epochs} epochs`),
        kv("Target modules", cfg.lora.target_modules.join(", ")),
        h("h3", { style: "margin-top:12px" }, "Download Python scripts"), scriptLinks),
      h("div", { class: "card" }, h("h2", {}, "Candidate Coding Models"),
        h("table", {}, h("thead", {}, h("tr", {}, ["Model", "Params", "VRAM", "Purpose"].map((x) => h("th", {}, x)))),
          h("tbody", {}, cfg.base_models.map((m) => h("tr", {}, h("td", {}, h("b", {}, m.name), h("div", { class: "mono small muted" }, m.hf_repo)), h("td", {}, m.params), h("td", { class: "small" }, m.recommended_vram), h("td", { class: "small muted" }, m.purpose))))))),
    h("div", { class: "card" },
      h("div", { class: "row", style: "justify-content:space-between;margin-bottom:10px" },
        h("h2", { style: "margin:0" }, "JSONL Dataset Pairs"),
        h("div", { class: "row" },
          h("a", { class: "btn", href: "/dataset/export?split=all&format=jsonl", download: "dotnet-lift-all.jsonl" }, "Export Raw JSONL"),
          h("a", { class: "btn", href: "/dataset/export?split=train&format=chatml", download: "dotnet-lift-train-chatml.jsonl" }, "Export Train ChatML JSONL"))),
      splitTabs,
      listWrap),
    h("div", { class: "card" }, h("h2", {}, "Add Dataset Example"),
      h("div", { class: "row", style: "margin-bottom:8px" },
        h("label", { class: "field" }, "Split", fSplit),
        h("label", { class: "field" }, "Project group", fGroup),
        h("label", { class: "field" }, "Source version", fSrc),
        h("label", { class: "field" }, "Target version", fTgt)),
      h("div", { class: "row", style: "margin-bottom:8px" }, h("label", { class: "field", style: "flex:1" }, "Task", fTask)),
      h("div", { class: "grid g2", style: "margin-bottom:8px" }, fOld, fNew),
      h("div", { class: "row", style: "margin-bottom:10px" }, fExp),
      h("button", { class: "btn primary", onclick: async () => {
        try {
          await post("/dataset/examples", {
            split: fSplit.value, project_group: fGroup.value || "custom-project",
            source_version: fSrc.value, target_version: fTgt.value,
            task: fTask.value, old_code: fOld.value, new_code: fNew.value, explanation: fExp.value,
          });
          toast("Added dataset example"); route();
        } catch (e) { toast(e.message, true); }
      } }, "Add to Dataset")),
    h("div", { class: "card" }, h("h2", {}, "Evaluation Metrics (Phase 10)"),
      h("table", {}, h("thead", {}, h("tr", {}, ["Metric", "Purpose"].map((x) => h("th", {}, x)))),
        h("tbody", {}, cfg.evaluation_metrics.map((m) => h("tr", {}, h("td", {}, h("b", {}, m.name)), h("td", { class: "small muted" }, m.purpose)))))));
}

// ---------- boot ----------
shell(); window.addEventListener("hashchange", () => { shell_active(); route(); });
function shell_active() {}
route();

