import { createRequire } from "node:module";
import { Tokenizer, models, type Encoding } from "oc-tokenizer";

type EncodingName = (typeof models)[keyof typeof models]["encoding"];
export type TokenizerStatus = "model" | "proxy" | "unavailable";

export interface ModelTokenizer {
  readonly encoding: EncodingName;
  readonly status: "model" | "proxy";
  count(text: string): number;
}

const requireEncoding = createRequire(
  typeof __filename === "string" ? __filename : import.meta.url
);
const encodings: Record<EncodingName, () => Encoding> = {
  o200k_base: () => requireEncoding("oc-tokenizer/encoding/o200k_base"),
  cl100k_base: () => requireEncoding("oc-tokenizer/encoding/cl100k_base"),
  p50k_base: () => requireEncoding("oc-tokenizer/encoding/p50k_base"),
  claude: () => requireEncoding("oc-tokenizer/encoding/claude"),
};

const loaded = new Map<EncodingName, ((text: string) => number) | undefined>();
const registry: Readonly<Record<string, { encoding: EncodingName }>> = models;

function openAiEncoding(providerID: string, modelID: string): EncodingName | undefined {
  // Routed models can carry a vendor prefix. An OpenAI-compatible API alone is
  // insufficient evidence that a model uses an OpenAI vocabulary.
  const routed = providerID === "openrouter" || providerID === "vercel" || providerID === "models";
  const direct = /^(openai|openai-chatgpt|openai-codex|azure|azure-openai|github-copilot|opencode|opencode-go)$/.test(providerID);
  const vendorPrefix = modelID.startsWith("openai/");
  if ((!routed && !direct) || (routed && !vendorPrefix)) return;
  const id = vendorPrefix ? modelID.slice("openai/".length) : modelID;

  // Model families from OpenAI's tiktoken/model.py. GPT-OSS requires
  // o200k_harmony, which oc-tokenizer does not ship.
  if (/^(gpt-5(\.\d+)?|gpt-4\.[15]|gpt-4o|chatgpt-4o|o1|o3|o4-mini)(?:-|$)/.test(id)) {
    return "o200k_base";
  }
  if (/^(gpt-4|gpt-3\.5-turbo|gpt-35-turbo)(?:-|$)/.test(id)) {
    return "cl100k_base";
  }
}

function countFor(encoding: EncodingName): ((text: string) => number) | undefined {
  if (!loaded.has(encoding)) {
    try {
      // Share the vocabulary and a small merge cache across streams. Empty special
      // token lists treat strings such as "<|endoftext|>" as ordinary output text.
      const tokenizer = new Tokenizer(encodings[encoding](), undefined, 1024);
      loaded.set(encoding, (text) => text ? tokenizer.encode(text, [], []).length : 0);
    } catch {
      loaded.set(encoding, undefined);
    }
  }
  return loaded.get(encoding);
}

export function resolveModelTokenizer(
  providerID: unknown,
  modelID: unknown
): ModelTokenizer | undefined {
  const provider = typeof providerID === "string" ? providerID : "";
  const id = typeof modelID === "string" ? modelID : "";
  const native = openAiEncoding(provider, id);
  const modelKey = `${provider}/${id}`;
  const proxy = Object.hasOwn(registry, modelKey) ? registry[modelKey].encoding : undefined;
  // o200k_base had the lowest total count error against the Qwen4 reference
  // across reasoning, replies, code, Chinese, and multilingual samples.
  const preferred = native ?? proxy ?? "o200k_base";
  const count = countFor(preferred);
  if (count) return { encoding: preferred, status: native ? "model" : "proxy", count };

  // A vocabulary failed to load. Reuse an available BPE encoding if possible.
  for (const encoding of ["o200k_base", "cl100k_base", "p50k_base", "claude"] as const) {
    if (encoding === preferred) continue;
    const fallback = countFor(encoding);
    if (fallback) return { encoding, status: "proxy", count: fallback };
  }
}
