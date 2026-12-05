import type { ModelTokenizer } from "./modelTokenizer.js";

export interface StreamCounter {
  add(delta: string): number;
  total(): number;
}

export function createStreamCounter(tokenizer: ModelTokenizer): StreamCounter {
  // All four oc-tokenizer patterns break before a single ASCII space between
  // non-whitespace characters, after a lone LF between words, and before
  // these sentence breaks. Modern patterns also close a newline run before a letter.
  // At these boundaries, extending the tail cannot change the completed pieces.
  const boundary = tokenizer.encoding === "o200k_base" || tokenizer.encoding === "cl100k_base"
    ? /(?:\S(?= \S)|\n(?=\p{L})|\p{L}(?=[。！？；，、]\p{L}))/gu
    : /(?:\S(?= \S)|(?<=\S)\n(?=\S)|\p{L}(?=[。！？；，、]\p{L}))/gu;

  let completed = 0;
  let tail = "";
  let total = 0;

  return {
    add(delta) {
      if (!delta) return 0;
      const previous = total;
      const text = tail + delta;
      // Only a boundary near the previous end or in the new text can be new.
      // Step back up to four code units for the space and a split surrogate pair.
      boundary.lastIndex = Math.max(0, tail.length - 4);
      let cut = 0;
      for (let match = boundary.exec(text); match; match = boundary.exec(text)) {
        cut = boundary.lastIndex;
      }
      if (cut > 0) {
        completed += tokenizer.count(text.slice(0, cut));
      }
      tail = text.slice(cut);
      total = completed + tokenizer.count(tail);
      // A suffix merge can reduce the count. Keep the signed correction so
      // successive deltas always sum to the accumulated token count.
      return total - previous;
    },
    total: () => total,
  };
}

/** V1 also delivers authoritative full part snapshots, including tool argument rewrites. */
export function createPartCounter(tokenizer: ModelTokenizer) {
  let counter = createStreamCounter(tokenizer);
  let text = "";
  function add(delta: string): number {
    text += delta;
    return counter.add(delta);
  }
  return {
    add,
    update(next: string) {
      if (next === text) return undefined;
      if (next.startsWith(text)) {
        return add(next.slice(text.length));
      }
      const previous = counter.total();
      counter = createStreamCounter(tokenizer);
      text = next;
      counter.add(next);
      return counter.total() - previous;
    },
  };
}

export type PartCounter = ReturnType<typeof createPartCounter>;

export function countPartTokens(
  parts: Map<string, PartCounter>,
  key: string,
  tokenizer: ModelTokenizer,
  text: string,
  snapshot: boolean
): number | undefined {
  let counter = parts.get(key);
  if (!counter) {
    counter = createPartCounter(tokenizer);
    parts.set(key, counter);
  }
  return snapshot ? counter.update(text) : counter.add(text);
}
