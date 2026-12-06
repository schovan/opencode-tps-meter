import { createEffect, createSignal, onCleanup } from "solid-js";

/** Coalesce footer changes from streaming, settlement, and different agents into one cadence. */
export function createPacedFooter(
  line: () => string,
  sessionID: () => string | undefined,
  intervalMs: number
): () => string {
  const [display, setDisplay] = createSignal("");
  let rendered = "";
  let previousSession: string | undefined;
  let lastRenderedAt = 0;

  createEffect(() => {
    const session = sessionID();
    const text = line();
    if (session !== previousSession || text === "") {
      previousSession = session;
      lastRenderedAt = 0;
    }
    if (text === rendered) return;

    const render = () => {
      rendered = text;
      lastRenderedAt = text ? Date.now() : 0;
      setDisplay(text ? `· ${text} ·` : "");
    };
    const remaining = lastRenderedAt + intervalMs - Date.now();
    if (remaining <= 0) {
      render();
    } else {
      const timer = setTimeout(render, remaining);
      onCleanup(() => clearTimeout(timer));
    }
  });

  return display;
}
