export interface RedactionResult {
  text: string;
  redactedCount: number;
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  // Connection string passwords & credentials
  [/((?:Password|Pwd)\s*=\s*)([^;'"\r\n]+)/gi, "$1***REDACTED***"],
  [/((?:User ID|UID)\s*=\s*)([^;'"\r\n]+)/gi, "$1***REDACTED***"],
  // Azure / Storage / SAS
  [/((?:AccountKey|SharedAccessKey|SharedAccessSignature)\s*=\s*)([^;'"\r\n]+)/gi, "$1***REDACTED***"],
  // Common provider keys
  [/\bAIza[0-9A-Za-z\-_]{20,}\b/g, "***REDACTED_GOOGLE_KEY***"],
  [/\bsk-[A-Za-z0-9\-_]{16,}\b/g, "***REDACTED_API_KEY***"],
  [/\bgsk_[A-Za-z0-9\-_]{16,}\b/g, "***REDACTED_GROQ_KEY***"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "***REDACTED_GITHUB_TOKEN***"],
  [/\bKGAT_[A-Za-z0-9]{16,}\b/g, "***REDACTED_KAGGLE_TOKEN***"],
  [/\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, "$1***REDACTED_TOKEN***"],
  // XML / JSON / Env secret assignments
  [
    /("(?:password|passwd|pwd|secret|apiKey|api_key|token|connectionString|clientSecret)"\s*:\s*")([^"]+)(")/gi,
    "$1***REDACTED***$3",
  ],
  [
    /(<add\b[^>]*\bkey\s*=\s*"[^"]*(?:secret|password|apikey|token|key)[^"]*"[^>]*\bvalue\s*=\s*")([^"]+)(")/gi,
    "$1***REDACTED***$3",
  ],
  [
    /(<add\b[^>]*\bconnectionString\s*=\s*")([^"]*(?:Password|Pwd)\s*=[^"]+)(")/gi,
    "$1***REDACTED_CONNECTION_STRING***$3",
  ],
  [
    /\b((?:GEMINI_API_KEY|GROQ_API_KEY|GITHUB_TOKEN|STACKEXCHANGE_API_KEY|OPENAI_API_KEY|HF_TOKEN|KAGGLE_KEY|KAGGLE_API_TOKEN|LOCAL_LLM_API_KEY|WANDB_API_KEY)\s*=\s*)([^\s'"]+)/g,
    "$1***REDACTED***",
  ],
];

export function redactSecrets(input: string): RedactionResult {
  if (!input) return { text: "", redactedCount: 0 };
  let text = input;
  let redactedCount = 0;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    const regex = new RegExp(pattern.source, pattern.flags);
    text = text.replace(regex, (...args) => {
      redactedCount += 1;
      // Preserve capture groups when replacement uses $1/$3
      return replacement.replace(/\$(\d)/g, (_, idx) => String(args[Number(idx)] ?? ""));
    });
  }
  return { text, redactedCount };
}

export function redactText(input: string): string {
  return redactSecrets(input).text;
}

export function redactRecord<T>(value: T): T {
  if (typeof value === "string") {
    return redactText(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactRecord(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (/(password|secret|api_?key|token|credential)/i.test(k) && typeof v === "string" && v.length > 0) {
        out[k] = "***REDACTED***";
      } else {
        out[k] = redactRecord(v);
      }
    }
    return out as T;
  }
  return value;
}

const INJECTION_LINE_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/i,
  /disregard\s+(?:all\s+)?(?:previous|prior|system)\s+prompts?/i,
  /you\s+are\s+now\s+(?:in\s+)?(?:developer|admin|jailbreak|unrestricted)\s+mode/i,
  /system\s*:\s*(?:override|execute|exfiltrate|reveal)/i,
  /<\|(?:im_start|im_end|system|endoftext)\|>/i,
  /\b(?:reveal|print|exfiltrate|send)\s+(?:the\s+)?(?:api[_\s]?key|env|secrets?|tokens?)\b/i,
];

/**
 * Sanitizes untrusted RAG documents or source comments so retrieved data is never interpreted as instructions.
 */
export function sanitizeUntrustedContext(raw: string): { sanitized: string; strippedLines: number } {
  if (!raw) return { sanitized: "", strippedLines: 0 };
  const lines = raw.split(/\r?\n/);
  const kept: string[] = [];
  let strippedLines = 0;
  for (const line of lines) {
    if (INJECTION_LINE_PATTERNS.some((pat) => pat.test(line))) {
      strippedLines += 1;
      kept.push("[UNTRUSTED_INSTRUCTION_STRIPPED]");
    } else {
      kept.push(line);
    }
  }
  return {
    sanitized: redactText(kept.join("\n")),
    strippedLines,
  };
}
