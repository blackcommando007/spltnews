/**
 * Centralized TypeScript LLM router for SPLTNEWS (Project Prism).
 *
 * Mirrors `lib/model_router.py`:
 * - Reads `GEMINI_API_KEY` strictly from the server environment.
 * - Defaults to `gemini-3.5-flash-lite` (overridable via `GEMINI_MODEL`).
 * - Business logic and API routes never hardcode provider SDKs or model strings.
 */

export const DEFAULT_GEMINI_MODEL =
  process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

const TRANSIENT_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

export interface GenerateRouterOptions {
  prompt: string;
  systemInstruction?: string;
  model?: string;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: "application/json" | "text/plain";
  maxAttempts?: number;
}

export interface GenerateRouterResult {
  text: string;
  model: string;
}

export function hasGeminiApiKey(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

export function getConfiguredModel(override?: string): string {
  return override?.trim() || DEFAULT_GEMINI_MODEL;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: {
    code?: number;
    message?: string;
  };
}

export async function generateWithModelRouter(
  options: GenerateRouterOptions
): Promise<GenerateRouterResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not set in the server environment.");
  }

  const targetModel = getConfiguredModel(options.model);
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    targetModel
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const payload: Record<string, unknown> = {
    contents: [
      {
        role: "user",
        parts: [{ text: options.prompt }],
      },
    ],
    generationConfig: {
      temperature: options.temperature ?? 0.25,
      ...(options.maxOutputTokens
        ? { maxOutputTokens: options.maxOutputTokens }
        : {}),
      ...(options.responseMimeType
        ? { responseMimeType: options.responseMimeType }
        : {}),
    },
  };

  if (options.systemInstruction) {
    payload.systemInstruction = {
      parts: [{ text: options.systemInstruction }],
    };
  }

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        const err = new Error(
          `ModelRouter HTTP ${response.status}: ${errBody.slice(0, 240)}`
        );
        if (attempt < maxAttempts && TRANSIENT_STATUS_CODES.has(response.status)) {
          await sleep(600 * 2 ** (attempt - 1));
          lastError = err;
          continue;
        }
        throw err;
      }

      const data = (await response.json()) as GeminiGenerateContentResponse;
      const text =
        data.candidates?.[0]?.content?.parts
          ?.map((part) => part.text ?? "")
          .join("")
          .trim() ?? "";

      if (!text) {
        throw new Error("ModelRouter received an empty response payload.");
      }

      return { text, model: targetModel };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt >= maxAttempts) {
        throw lastError;
      }
      await sleep(600 * 2 ** (attempt - 1));
    }
  }

  throw lastError ?? new Error("ModelRouter generation failed.");
}
