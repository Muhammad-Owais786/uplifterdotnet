import { GoogleGenAI, Type } from "@google/genai";
import { createTwoFilesPatch } from "diff";
import { type RetrievedChunk, retrieveMigrationContext } from "./ragKnowledge.js";

export interface AiModernizeRequest {
  source_code: string;
  source_version: string;
  target_version: string;
  task?: string;
  file_path?: string;
}

export interface AiModernizeResponse {
  new_code: string;
  explanation: string;
  breaking_changes: string[];
  required_packages: string[];
  confidence_notes: string;
  diff: string;
  rag_context: RetrievedChunk[];
  model: string;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    const err = new Error(
      "GEMINI_API_KEY is not configured in the server environment. Configure it in Settings > Secrets to run AI modernization.",
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

export async function modernizeCodeWithAi(
  req: AiModernizeRequest,
): Promise<AiModernizeResponse> {
  const ai = getGeminiClient();
  const taskDesc = req.task?.trim() || `Modernize ${req.source_version} code to ${req.target_version}`;
  const ragContext = retrieveMigrationContext(
    `${taskDesc} ${req.file_path || ""} ${req.source_code.slice(0, 1200)}`,
    req.source_version,
    req.target_version,
    4,
  );

  const knowledgeBlock = ragContext.length
    ? ragContext
        .map((c, i) => `[Doc ${i + 1}: ${c.title}]\n${c.content}`)
        .join("\n\n")
    : "No specific knowledge base entries matched; follow official Microsoft .NET migration guidelines.";

  const fileLabel = req.file_path || "Code.cs";
  const prompt = [
    `Source framework: ${req.source_version}`,
    `Target framework: ${req.target_version}`,
    `File path: ${fileLabel}`,
    `Task: ${taskDesc}`,
    "",
    "Retrieved .NET Migration Knowledge Base (RAG):",
    knowledgeBlock,
    "",
    "Original source code:",
    "```",
    req.source_code,
    "```",
  ].join("\n");

  const model = "gemini-4-hydrogen";
  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      systemInstruction:
        "You are .NET Lift, a verification-first .NET modernization assistant. " +
        "Convert legacy .NET (.NET Framework, .NET Core 2/3.1, .NET 5/6/7/8) code to the requested target framework while preserving behavior and architecture. " +
        "Do NOT invent APIs that do not exist in the target framework. Explicitly list any breaking changes or manual verification steps required (such as .NET SDK build/test gates and functional tests).",
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          new_code: {
            type: Type.STRING,
            description: "The modernized C# or .csproj code.",
          },
          explanation: {
            type: Type.STRING,
            description: "Clear explanation of why each change was made.",
          },
          breaking_changes: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "Potential breaking changes or specialist items requiring human review.",
          },
          required_packages: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "NuGet package IDs required by the modernized code.",
          },
          confidence_notes: {
            type: Type.STRING,
            description: "Verification caveats (e.g., requires dotnet build/test confirmation).",
          },
        },
        required: [
          "new_code",
          "explanation",
          "breaking_changes",
          "required_packages",
          "confidence_notes",
        ],
      },
    },
  });

  const rawText = (response.text ?? "").trim();
  if (!rawText) {
    throw new Error("Model returned an empty response.");
  }

  let parsed: {
    new_code: string;
    explanation: string;
    breaking_changes: string[];
    required_packages: string[];
    confidence_notes: string;
  };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Model returned invalid JSON output.");
  }

  const diff = createTwoFilesPatch(
    `a/${fileLabel}`,
    `b/${fileLabel}`,
    req.source_code,
    parsed.new_code || "",
    undefined,
    undefined,
    { context: 3 },
  );

  return {
    new_code: parsed.new_code || "",
    explanation: parsed.explanation || "",
    breaking_changes: Array.isArray(parsed.breaking_changes) ? parsed.breaking_changes : [],
    required_packages: Array.isArray(parsed.required_packages) ? parsed.required_packages : [],
    confidence_notes: parsed.confidence_notes || "",
    diff,
    rag_context: ragContext,
    model,
  };
}
