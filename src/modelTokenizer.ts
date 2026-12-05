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

export function resolveModelTokenizer(
  providerID: unknown,
  modelID: unknown
): ModelTokenizer | undefined {
  if (typeof providerID !== "string" || typeof modelID !== "string") return;
  const native = openAiEncoding(providerID, modelID);
  const modelKey = `${providerID}/${modelID}`;
  const proxy = Object.hasOwn(registry, modelKey) ? registry[modelKey].encoding : undefined;
  const encoding = native ?? proxy;
  if (!encoding) return;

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
  const count = loaded.get(encoding);
  if (count) return { encoding, status: native ? "model" : "proxy", count };
}
