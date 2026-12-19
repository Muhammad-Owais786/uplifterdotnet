import crypto from "node:crypto";
import { sanitizeUntrustedContext } from "./security.js";

export type RagSourceCategory =
  | "microsoft_learn"
  | "upgrade_assistant"
  | "codewithmukesh"
  | "stackoverflow"
  | "github";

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
    | "ef_core"
    | "compiler_errors";
  source_category: RagSourceCategory;
  source_name: string;
  source_url: string;
  publisher?: string;
  license: string;
  attribution: string;
  authority_weight: number;
  source_versions: string[];
  target_versions: string[];
  applicable_dotnet_versions?: string[];
  technology?: string;
  architecture?: string;
  migration_category?: string;
  code_example?: string;
  tags: string[];
  content: string;
  content_hash: string;
  embedding?: number[];
  ingested_at: string;
}

export interface IngestReport {
  started_at: string;
  finished_at: string;
  added: number;
  updated: number;
  skipped_duplicates: number;
  stripped_injection_lines: number;
  sources: Array<{
    source_category: RagSourceCategory;
    url: string;
    status: "ok" | "error";
    chunks_extracted: number;
    error?: string;
  }>;
}

const VECTOR_DIM = 192;

export function sha256(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

/**
 * Deterministic normalized feature-hashing dense embedding (tokens + char trigrams)
 * persisted in the local JSON vector index so similarity search works offline and deterministically.
 */
export function computeLocalEmbedding(text: string): number[] {
  const vec = new Float64Array(VECTOR_DIM);
  const clean = text.toLowerCase().replace(/[^a-z0-9_.]+/g, " ").trim();
  const tokens = clean.split(/\s+/).filter((t) => t.length >= 2);

  for (const tok of tokens) {
    addFeature(vec, `tok:${tok}`, 1.4);
    if (tok.length >= 3) {
      for (let i = 0; i <= tok.length - 3; i++) {
        addFeature(vec, `tri:${tok.slice(i, i + 3)}`, 0.45);
      }
    }
  }

  let norm = 0;
  for (let i = 0; i < VECTOR_DIM; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  const out = new Array<number>(VECTOR_DIM);
  for (let i = 0; i < VECTOR_DIM; i++) {
    out[i] = Math.round((vec[i] / norm) * 10000) / 10000;
  }
  return out;
}

function addFeature(vec: Float64Array, feature: string, weight: number): void {
  const h = crypto.createHash("md5").update(feature).digest();
  const idx = h.readUInt16LE(0) % VECTOR_DIM;
  const sign = (h[2] & 1) === 0 ? 1 : -1;
  vec[idx] += sign * weight;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

export function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/?(?:p|div|li|h[1-6]|br|tr|pre|code)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function chunkTextSemantically(text: string, maxChars = 850): string[] {
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter((p) => p.length > 40);
  const chunks: string[] = [];
  let current = "";
  for (const para of paragraphs) {
    if ((current + "\n\n" + para).length > maxChars && current.length > 80) {
      chunks.push(current.trim());
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  if (current.trim().length > 40) {
    chunks.push(current.trim());
  }
  return chunks.slice(0, 6);
}

async function fetchWithTimeout(url: string, headers: Record<string, string> = {}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "dotnet-uplifter-rag/1.0",
        Accept: "text/html,application/json,text/plain",
        ...headers,
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function makeIngestedChunk(
  partial: Omit<KnowledgeChunk, "content_hash" | "embedding" | "ingested_at">,
): { chunk: KnowledgeChunk; stripped: number } {
  const { sanitized, strippedLines } = sanitizeUntrustedContext(partial.content);
  const cleanTitle = sanitizeUntrustedContext(partial.title).sanitized;
  const fullText = `${cleanTitle}\n${partial.tags.join(" ")}\n${sanitized}`;
  const chunk: KnowledgeChunk = {
    ...partial,
    publisher: partial.publisher || partial.source_name,
    applicable_dotnet_versions: partial.applicable_dotnet_versions || [
      ...partial.source_versions,
      ...partial.target_versions,
    ],
    migration_category: partial.migration_category || partial.category,
    title: cleanTitle,
    content: sanitized,
    content_hash: sha256(`${partial.source_url}|${sanitized}`),
    embedding: computeLocalEmbedding(fullText),
    ingested_at: new Date().toISOString(),
  };
  return { chunk, stripped: strippedLines };
}

export async function runLiveMultiSourceIngestion(
  requestedSources: RagSourceCategory[] = [
    "microsoft_learn",
    "upgrade_assistant",
    "codewithmukesh",
    "stackoverflow",
    "github",
  ],
): Promise<{ chunks: KnowledgeChunk[]; report: IngestReport }> {
  const startedAt = new Date().toISOString();
  const collected: KnowledgeChunk[] = [];
  const sourceLogs: IngestReport["sources"] = [];
  let totalStripped = 0;

  const ghHost = (process.env.GITHUB_HOST || "https://api.github.com").trim().replace(/\/+$/, "");
  const ghHeaders: Record<string, string> = { Accept: "application/vnd.github.raw+json" };
  if (process.env.GITHUB_TOKEN) {
    ghHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN.trim()}`;
  }
  const seKeyParam = process.env.STACKEXCHANGE_API_KEY
    ? `&key=${encodeURIComponent(process.env.STACKEXCHANGE_API_KEY.trim())}`
    : "";

  const adapters: Array<{
    category: RagSourceCategory;
    url: string;
    run: () => Promise<KnowledgeChunk[]>;
  }> = [
    {
      category: "microsoft_learn",
      url: "https://learn.microsoft.com/en-us/dotnet/core/porting/",
      run: async () => {
        const urls = [
          {
            url: "https://learn.microsoft.com/en-us/dotnet/core/porting/",
            title: "Microsoft Learn: .NET Porting & Modernization",
            cat: "net_framework" as const,
            tech: ".NET Runtime & SDK",
          },
          {
            url: "https://learn.microsoft.com/en-us/aspnet/core/migration/",
            title: "Microsoft Learn: ASP.NET Core Migration",
            cat: "aspnet_core" as const,
            tech: "ASP.NET Core",
          },
          {
            url: "https://learn.microsoft.com/en-us/ef/core/",
            title: "Microsoft Learn: Entity Framework Core",
            cat: "ef_core" as const,
            tech: "Entity Framework Core",
          },
        ];
        const out: KnowledgeChunk[] = [];
        for (const item of urls) {
          try {
            const html = await fetchWithTimeout(item.url);
            const text = stripHtmlToText(html);
            const pieces = chunkTextSemantically(text).slice(0, 3);
            pieces.forEach((piece, i) => {
              const { chunk, stripped } = makeIngestedChunk({
                id: `mslearn-${sha256(item.url + piece).slice(0, 10)}`,
                title: `${item.title} (Part ${i + 1})`,
                category: item.cat,
                source_category: "microsoft_learn",
                source_name: "Microsoft Learn",
                publisher: "Microsoft Corporation",
                source_url: item.url,
                license: "CC BY 4.0 (Microsoft Learn Docs)",
                attribution: "Microsoft Corporation — Microsoft Learn Documentation",
                authority_weight: 1.5,
                source_versions: ["net35", "net45", "net48", "netcoreapp3.1", "net6.0", "net8.0"],
                target_versions: ["net10.0", "net11.0"],
                technology: item.tech,
                architecture: "General / Layered / MVC",
                tags: ["porting", "microsoft-learn", "official", item.cat],
                content: piece,
              });
              totalStripped += stripped;
              out.push(chunk);
            });
          } catch {
            // Continue with remaining Microsoft Learn docs
          }
        }
        if (out.length === 0) throw new Error("All Microsoft Learn fetches failed");
        return out;
      },
    },
    {
      category: "upgrade_assistant",
      url: "https://learn.microsoft.com/en-us/dotnet/core/porting/upgrade-assistant-overview",
      run: async () => {
        const out: KnowledgeChunk[] = [];
        try {
          const html = await fetchWithTimeout(
            "https://learn.microsoft.com/en-us/dotnet/core/porting/upgrade-assistant-overview",
          );
          const pieces = chunkTextSemantically(stripHtmlToText(html)).slice(0, 3);
          for (let i = 0; i < pieces.length; i++) {
            const { chunk, stripped } = makeIngestedChunk({
              id: `upgrade-assistant-mslearn-${sha256(pieces[i]).slice(0, 8)}`,
              title: `Microsoft .NET Upgrade Assistant Overview (Part ${i + 1})`,
              category: "net_framework",
              source_category: "upgrade_assistant",
              source_name: "Microsoft Learn (Upgrade Assistant)",
              publisher: "Microsoft Corporation",
              source_url: "https://learn.microsoft.com/en-us/dotnet/core/porting/upgrade-assistant-overview",
              license: "CC BY 4.0",
              attribution: "Microsoft Corporation — Upgrade Assistant & Copilot App Modernization",
              authority_weight: 1.5,
              source_versions: ["net45", "net48", "netcoreapp3.1", "net6.0", "net8.0"],
              target_versions: ["net10.0", "net11.0"],
              technology: ".NET Upgrade Assistant",
              tags: ["upgrade-assistant", "copilot-modernization", "porting"],
              content: pieces[i],
            });
            totalStripped += stripped;
            out.push(chunk);
          }
        } catch {
          // Fallback to GitHub README
        }
        try {
          const readme = await fetchWithTimeout(`${ghHost}/repos/dotnet/upgrade-assistant/readme`, ghHeaders);
          const pieces = chunkTextSemantically(readme).slice(0, 2);
          for (let i = 0; i < pieces.length; i++) {
            const { chunk, stripped } = makeIngestedChunk({
              id: `upgrade-assistant-gh-${sha256(pieces[i]).slice(0, 8)}`,
              title: `dotnet/upgrade-assistant Repository Guidance (Part ${i + 1})`,
              category: "net_framework",
              source_category: "upgrade_assistant",
              source_name: "dotnet/upgrade-assistant (GitHub)",
              publisher: ".NET Foundation",
              source_url: "https://github.com/dotnet/upgrade-assistant",
              license: "MIT License (.NET Foundation)",
              attribution: ".NET Foundation / Microsoft — dotnet/upgrade-assistant",
              authority_weight: 1.4,
              source_versions: ["net45", "net48", "netcoreapp3.1", "net6.0", "net8.0"],
              target_versions: ["net10.0", "net11.0"],
              technology: ".NET Upgrade Assistant",
              tags: ["upgrade-assistant", "try-convert", "sdk"],
              content: pieces[i],
            });
            totalStripped += stripped;
            out.push(chunk);
          }
        } catch {
          // Non-fatal if GitHub rate-limits
        }
        if (out.length === 0) throw new Error("Upgrade Assistant fetch failed");
        return out;
      },
    },
    {
      category: "codewithmukesh",
      url: "https://codewithmukesh.com/",
      run: async () => {
        const html = await fetchWithTimeout("https://codewithmukesh.com/");
        const text = stripHtmlToText(html);
        const pieces = chunkTextSemantically(text);
        return pieces.slice(0, 3).map((piece, i) => {
          const { chunk, stripped } = makeIngestedChunk({
            id: `cwm-${sha256(piece).slice(0, 8)}`,
            title: `Code With Mukesh: .NET Architecture & EF Core (Excerpt ${i + 1})`,
            category: "aspnet_core",
            source_category: "codewithmukesh",
            source_name: "Code With Mukesh",
            publisher: "Mukesh Murugan",
            source_url: "https://codewithmukesh.com/",
            license: "Attribution Required (codewithmukesh.com)",
            attribution: "Mukesh Murugan — codewithmukesh.com",
            authority_weight: 1.15,
            source_versions: ["net6.0", "net8.0", "net9.0"],
            target_versions: ["net10.0"],
            technology: "ASP.NET Core & EF Core",
            architecture: "Clean Architecture / Onion / CQRS",
            tags: ["aspnet-core", "ef-core", "clean-architecture", "minimal-api"],
            content: piece,
          });
          totalStripped += stripped;
          return chunk;
        });
      },
    },
    {
      category: "stackoverflow",
      url: "https://api.stackexchange.com/2.3/questions?order=desc&sort=votes&tagged=asp.net-core&site=stackoverflow",
      run: async () => {
        const raw = await fetchWithTimeout(
          `https://api.stackexchange.com/2.3/questions?order=desc&sort=votes&tagged=asp.net-core&intitle=migrate&site=stackoverflow&pagesize=5&filter=withbody${seKeyParam}`,
        );
        const parsed = JSON.parse(raw) as { items?: Array<Record<string, any>> };
        const items = parsed.items ?? [];
        return items.map((q) => {
          const bodyText = stripHtmlToText(String(q.body || "")).slice(0, 800);
          const owner = q.owner?.display_name || "Stack Overflow community";
          const link = String(q.link || "https://stackoverflow.com/");
          const { chunk, stripped } = makeIngestedChunk({
            id: `so-${q.question_id || sha256(link).slice(0, 8)}`,
            title: `Stack Overflow: ${String(q.title || "ASP.NET Migration")}`,
            category: "aspnet_core",
            source_category: "stackoverflow",
            source_name: "Stack Overflow (Stack Exchange API v2.3)",
            publisher: "Stack Exchange Network",
            source_url: link,
            license: "CC BY-SA 4.0",
            attribution: `Stack Overflow question by ${owner} (${link})`,
            authority_weight: 1.0,
            source_versions: ["net45", "net48", "netcoreapp3.1"],
            target_versions: ["net8.0", "net10.0"],
            technology: "ASP.NET Core",
            tags: Array.isArray(q.tags) ? q.tags.map(String) : ["stackoverflow", "migration"],
            content: `${String(q.title || "")}\n\n${bodyText}`,
          });
          totalStripped += stripped;
          return chunk;
        });
      },
    },
    {
      category: "github",
      url: `${ghHost}/repos/dotnet/core`,
      run: async () => {
        const targets = [
          {
            api: `${ghHost}/repos/dotnet/core/contents/release-notes/10.0/README.md`,
            url: "https://github.com/dotnet/core/tree/main/release-notes/10.0",
            title: "GitHub dotnet/core .NET 10 Release Notes",
            cat: "net_modern" as const,
          },
          {
            api: `${ghHost}/repos/dotnet/aspnetcore/readme`,
            url: "https://github.com/dotnet/aspnetcore",
            title: "GitHub dotnet/aspnetcore Architecture & README",
            cat: "aspnet_core" as const,
          },
          {
            api: `${ghHost}/repos/dotnet/efcore/readme`,
            url: "https://github.com/dotnet/efcore",
            title: "GitHub dotnet/efcore Entity Framework Core",
            cat: "ef_core" as const,
          },
        ];
        const out: KnowledgeChunk[] = [];
        for (const t of targets) {
          try {
            const md = await fetchWithTimeout(t.api, ghHeaders);
            const pieces = chunkTextSemantically(md).slice(0, 2);
            pieces.forEach((piece, i) => {
              const { chunk, stripped } = makeIngestedChunk({
                id: `gh-${sha256(t.url + piece).slice(0, 10)}`,
                title: `${t.title} (Part ${i + 1})`,
                category: t.cat,
                source_category: "github",
                source_name: "GitHub dotnet repositories",
                publisher: ".NET Foundation",
                source_url: t.url,
                license: "MIT License (.NET Foundation)",
                attribution: ".NET Foundation — github.com/dotnet",
                authority_weight: 1.4,
                source_versions: ["net6.0", "net8.0", "net9.0"],
                target_versions: ["net10.0"],
                technology: t.cat === "ef_core" ? "Entity Framework Core" : "ASP.NET Core / .NET 10",
                tags: ["dotnet-10", "github-dotnet", "official-repo", t.cat],
                content: piece,
              });
              totalStripped += stripped;
              out.push(chunk);
            });
          } catch {
            // Continue remaining GitHub repositories
          }
        }
        if (out.length === 0) throw new Error("All GitHub dotnet/* fetches failed");
        return out;
      },
    },
  ];

  for (const adapter of adapters) {
    if (!requestedSources.includes(adapter.category)) continue;
    try {
      const chunks = await adapter.run();
      collected.push(...chunks);
      sourceLogs.push({
        source_category: adapter.category,
        url: adapter.url,
        status: "ok",
        chunks_extracted: chunks.length,
      });
    } catch (err) {
      sourceLogs.push({
        source_category: adapter.category,
        url: adapter.url,
        status: "error",
        chunks_extracted: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    chunks: collected,
    report: {
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      added: 0,
      updated: 0,
      skipped_duplicates: 0,
      stripped_injection_lines: totalStripped,
      sources: sourceLogs,
    },
  };
}
