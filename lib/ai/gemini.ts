import "server-only";
import { GoogleGenAI, type Part } from "@google/genai";
import { buildResponseJsonSchema, extractionSchema, type Extraction } from "./schema";
import { todayIso } from "@/lib/dates";
import { buildSystemPrompt, EXTRACTION_THINKING_LEVEL, PROMPT_VERSION, USER_INSTRUCTION } from "./prompt";

export type ExtractionInput =
  | { kind: "file"; mimeType: string; base64: string } // PDF, JPG, PNG: model reads the file
  | { kind: "text"; text: string }; // DOCX converted to text

export type ExtractionResult = {
  model: string;
  promptVersion: string;
  latencyMs: number;
  raw: unknown;
  fields: Extraction;
};

/** The AI service is rate limiting us; the client should back off and retry. */
export class RateLimitError extends Error {}

let client: GoogleGenAI | null = null;

function getClient() {
  const apiKey = process.env.GOOGLE_CLOUD_API_KEY;
  if (!apiKey) throw new Error("GOOGLE_CLOUD_API_KEY is not set");
  // Vertex AI express mode: API key only, customer data not used for training.
  client ??= new GoogleGenAI({ vertexai: true, apiKey });
  return client;
}

export function getModelName() {
  return process.env.GEMINI_MODEL || "gemini-3.5-flash";
}

export async function extractDocument(
  input: ExtractionInput,
  categoryNames: string[],
): Promise<ExtractionResult> {
  const model = getModelName();
  const today = todayIso();

  const documentPart: Part =
    input.kind === "file"
      ? { inlineData: { mimeType: input.mimeType, data: input.base64 } }
      : { text: `<document>\n${input.text}\n</document>` };

  const started = Date.now();
  let text: string | undefined;
  try {
    const response = await getClient().models.generateContent({
      model,
      contents: [{ role: "user", parts: [documentPart, { text: USER_INSTRUCTION }] }],
      config: {
        systemInstruction: buildSystemPrompt(categoryNames, today),
        responseMimeType: "application/json",
        responseJsonSchema: buildResponseJsonSchema(categoryNames),
        thinkingConfig: { thinkingLevel: EXTRACTION_THINKING_LEVEL },
      },
    });
    text = response.text;
  } catch (error) {
    if (isRateLimit(error)) throw new RateLimitError("The AI service is busy. Retrying shortly.");
    throw error;
  }
  const latencyMs = Date.now() - started;

  if (!text) throw new Error("The AI returned an empty response.");

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("The AI returned invalid JSON.");
  }

  const parsed = extractionSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`The AI response didn't match the expected shape: ${parsed.error.issues[0]?.message ?? "unknown"}`);
  }

  return { model, promptVersion: PROMPT_VERSION, latencyMs, raw, fields: parsed.data };
}

function isRateLimit(error: unknown): boolean {
  const e = error as { status?: number; message?: string } | null;
  return e?.status === 429 || /RESOURCE_EXHAUSTED|429/.test(String(e?.message ?? ""));
}
