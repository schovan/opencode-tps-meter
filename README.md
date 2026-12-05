

<div align="center">

# OpenCode TPS Meter

**Real-time AI token throughput visualization for OpenCode**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.0+-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Bun](https://img.shields.io/badge/Bun-Runtime-000?logo=bun&logoColor=white)](https://bun.sh)
[![OpenCode](https://img.shields.io/badge/OpenCode-Plugin-7C3AED?logo=code&logoColor=white)](https://opencode.ai)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

</div>

```
╔═══════════════════════════════════════════════════╗
║  92.4 TPS · avg 78.1 · 1,842 tok · cache 91%      ║
╚═══════════════════════════════════════════════════╝
```

A live tokens-per-second meter plugin for OpenCode. Track AI token throughput in real-time with a configurable rolling window display. Only tracks **assistant role** messages — user and system messages are automatically excluded from metrics. File parts are also excluded from token counting.

> **Note:** Time display is disabled by default. Enable with `showElapsed: true` in configuration.

---

## Features

- **Runs on both OpenCode generations** — one package, v1 and v2
- **Live tokenized throughput** — Uses the active model's encoding for text and streamed reasoning, with rolling and average TPS.
- **Provider-reported usage** — Shows the step's reported output total when available.
- **Subagent throughput** — while subagents run, the footer shows `TPS Σ … | main … | explore …` on both hosts
- **Prompt cache hit rate** — `cache 91% · session cache 64%` once a step settles
- **Time to first token on v2** — in the detailed footer and the dashboard, and in the compact footer with `showTtft`
- **Smart Filtering** — Counts only model output (text, reasoning and, on v2, tool-call arguments); excludes user prompts, tool results, patches, snapshots, and files
- **Multi-Session Support** — Isolated tracking per session with automatic cleanup
- **Throttled UI Updates** — Configurable update intervals to prevent UI flooding
- **Optional Time Display** — Elapsed time display (disabled by default, enable with `showElapsed: true`)
- **TPS-Based Color Coding** — Visual feedback in your theme's colors based on throughput speed; on v2 a theme switch recolors the meter live
- **Persistent TUI Meter** — OpenCode TUI slot display beside the session prompt on supported versions
- **Opt-in Toast Fallback** — Legacy toast UI is disabled by default; enable it only for older OpenCode surfaces
- **Zero Console Logging** — Safe for TUI environments (no console.* calls)
- **Dual Format** — ESM and CommonJS builds for maximum compatibility

---

## OpenCode version support

One build supports OpenCode v1 and v2. This fork was checked with OpenCode 2.4.5 on Windows.

| | OpenCode v1 | OpenCode v2 |
|---|---|---|
| Config key | `"plugin"` | `"plugins"` |
| Meter renders in | TUI session prompt | TUI prompt footer status |
| Registered as | `opencode-tps-meter` | `opencode-tps-meter` |
| Default export shape | function *or* `{ id, server }` | `{ id, setup }` (object required) |
| Toast fallback | Available (opt-in) | Not available — v2 server plugins have no UI surface |

## Installation

This branch is available as source on the [GitHub fork](https://github.com/schovan/opencode-tps-meter/tree/model-tokenization).

```sh
git clone --branch model-tokenization https://github.com/schovan/opencode-tps-meter.git
cd opencode-tps-meter
bun install --frozen-lockfile
bun run build
```

### OpenCode 2

Replace the existing `opencode-tps-meter` entry in your global or project `opencode.json(c)` with the absolute file URL to the built `dist` directory. Keep other plugins in the list.

```json
{
  "plugins": ["file:///C:/Users/you/Projects/opencode-tps-meter/dist"]
}
```

On macOS or Linux, use a path such as `file:///home/you/projects/opencode-tps-meter/dist`. Restart OpenCode after building. OpenCode 2.4.5 discovers the TUI entry from the server configuration. Remove the old package entry from `cli.json` if present. For earlier v2 builds that read TUI plugins from `cli.json`, replace that entry with the local path under `plugins`. [OpenCode CLI plugin documentation](https://opencode.ai/docs/cli/plugins)

Inline options continue to work:

```json
{
  "plugins": [
    {
      "package": "file:///C:/Users/you/Projects/opencode-tps-meter/dist",
      "options": { "showElapsed": true, "enableColorCoding": true }
    }
  ]
}
```

### OpenCode 1

Replace the existing entry in `tui.json(c)` under `plugin` with the same `file:///…/dist` URL. For the opt-in v1 toast fallback, also use that path under `plugin` in `opencode.json(c)` and set `toastFallback: true`.

### Verify installation

Open a session and generate a response with a supported model. The meter appears in the terminal prompt footer once it has enough timing data for a rate. On v2, the plugin manager or `GET /api/plugin` can verify that the server and TUI parts are registered.

### Package Exports

When using the plugin with OpenCode, you only need the default package export for your host generation.

```typescript
import TpsMeterPlugin from 'opencode-tps-meter';          // v1 server (also carries the v2 shape)
import TpsMeterTuiPlugin from 'opencode-tps-meter/tui';   // v1 TUI (also carries the v2 shape)
import TpsMeterV2 from 'opencode-tps-meter/v2';           // v2 server only
import TpsMeterV2Tui from 'opencode-tps-meter/v2/tui';    // v2 TUI only
```

Internal tracker/tokenizer/UI helper modules are not public package exports. For experiments or forks, clone the repository and import helpers from local source paths instead of from the published package.

### v2-only capabilities

These need APIs that do not exist on v1, so they are inert on `opencode`.

| Feature | What you get | v2 API |
|---|---|---|
| Model-aware live rate | Uses the step's model to choose a local encoding | `session.step.started` (model/agent) + `session.step.ended` (tokens) |
| Tool-call output counted | Arguments the model writes for a tool call (a file write, an edit) count as output, so a step that only calls a tool still has a real reading | `session.tool.input.delta` / `.ended` |
| Tool time | Time the turn spent running tools, shown separately in the detailed footer; it is never inside a step's rate window | `session.tool.called` / `.success` / `.failed` |
| Time to first token | Measured from turn start on the host clock; shown in the detailed footer and the dashboard, and in the compact footer with `showTtft` | `session.execution.started` + event `created` |
| Hidden overhead | Tokens spent on auto-title and compaction that no step reports | `session.usage.updated` residual |
| Per-subagent breakdown | Live footer aggregate — `TPS Σ 318 \| main 63 \| explore 91 \| …` — while subagents generate, on **both** hosts (v1 via `session.created`/`.updated` parentID + `api.state.session`; v2 via `ctx.data.session.root` / `.family`). Σ sums every session streaming tokens right now — a root waiting on its subagents drops out on its own, and counts again once it resumes. Children keep their spawn position (no column swapping), stay visible through long tool calls while the host reports them running, and drop off ~4s after they finish. The v2-only sidebar adds the full family breakdown panel | `api.state.session` (v1) / `ctx.data.session` (v2) |
| Durable ledger + dashboard | Per-model mean/best throughput and TTFT, persisted and shared across windows; the dashboard closes with `escape` or `q` | `ctx.storage.store`, `ctx.ui.router` |
| Wire-level TTFB | Provider dispatch to response headers, below the streaming pipeline | `ctx.session.hook("http.request"/"http.response")` |

Every one of these is feature-detected. A host that exposes none of the optional APIs still gets
the footer meter and nothing else.

**Commands** (palette, `/tps`, or a key you bind):

```text
/tps              open the throughput dashboard
/tps detail       toast with current stats
/tps detailed     footer shows tools / ttft / overhead
/tps compact      default footer
/tps hidden       hide the meter
/tps reset        clear the durable ledger
```

The dashboard closes with `escape` or `q` and returns to wherever you opened it from.

**Latency.** Token counting is incremental — each chunk is scanned once and never re-read, so
absorbing a long response is linear rather than quadratic. The live rate is exact from the
second chunk of a stream (about 100ms in on v2) with no seed value or smoothing lag, and the
publish is synchronous, so a chunk is on screen about a millisecond after it arrives. The v2
display throttle defaults to 8ms; v1 keeps its 50ms default for the costlier toast path. Tune
with `updateIntervalMs` (display throttle) and `rollingWindowMs` (averaging window); an
explicit value overrides the default on either host.

**Clock note.** The TUI delivers events in ~10ms batches, so wall-clock time inside a handler is
flush time shared by the whole batch. All timing uses each event's host-stamped `created`.

### Peer dependencies

`@opentui/solid` and `solid-js` are optional peer dependencies rather than bundled dependencies. The TUI host supplies the renderer and reactive runtime; installing a second copy inside the plugin would give it a separate reactive graph and the meter would render once and never update.

---

## Configuration

Configuration starts with built-in defaults, then merges these sources in order (later sources override earlier ones):

1. **Built-in Defaults**
2. **Project Config** (`.opencode/tps-meter.json`)
3. **Global Config** (`~/.config/opencode/tps-meter.json`)
4. **Environment Variables** (`TPS_METER_*`)
5. **v2 inline plugin options** (`options` on the plugin entry, see [Installation](#opencode-v2-opencode2))

> **Note:** Environment variables override both config files, and v2 inline options override everything. Global config overrides project config in the current implementation.

### Environment Variables

```bash
# Core settings
TPS_METER_ENABLED=true                   # Enable/disable plugin
TPS_METER_TOAST_FALLBACK=false           # Opt into old toast UI when needed
TPS_METER_UPDATE_INTERVAL_MS=50          # UI update throttle (ms)
TPS_METER_INITIAL_DISPLAY_DELAY_MS=10    # Extra delay before the first live reading (ms)
TPS_METER_ROLLING_WINDOW_MS=1000          # TPS calculation window (ms)
TPS_METER_FORMAT=compact                  # compact | verbose | minimal (reserved, no effect yet)
TPS_METER_MIN_VISIBLE_TPS=0               # Minimum TPS to display

# Display toggles
TPS_METER_SHOW_AVERAGE=true
TPS_METER_SHOW_INSTANT=true
TPS_METER_SHOW_TOTAL_TOKENS=true
TPS_METER_SHOW_ELAPSED=false
TPS_METER_SHOW_CACHE_HIT=true
TPS_METER_SHOW_TTFT=false

# Color coding (visual feedback based on TPS speed)
TPS_METER_ENABLE_COLOR_CODING=false       # Enable color-coded TUI text
TPS_METER_SLOW_TPS_THRESHOLD=10           # Below this = red (slow)
TPS_METER_FAST_TPS_THRESHOLD=50           # Above this = green (fast)
```

### JSON Configuration

Create `.opencode/tps-meter.json` in your project root:

```json
{
  "enabled": true,
  "toastFallback": false,
  "updateIntervalMs": 50,
  "initialDisplayDelayMs": 10,
  "rollingWindowMs": 1000,
  "showAverage": true,
  "showInstant": true,
  "showTotalTokens": true,
  "showElapsed": false,
  "showCacheHit": true,
  "showTtft": false,
  "format": "compact",
  "minVisibleTPS": 0,
  "enableColorCoding": false,
  "slowTpsThreshold": 10,
  "fastTpsThreshold": 50
}
```

#### Enable Time Display

To show elapsed time in the meter:

```json
{
  "showElapsed": true,
  "format": "compact"
}
```

Footer: `92.4 TPS · avg 78.1 · 1,842 tok · 00:23`

### Default Configuration

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `enabled` | `boolean` | `true` | Enable/disable the plugin |
| `toastFallback` | `boolean` | `false` | Emit legacy toast notifications from the server plugin |
| `updateIntervalMs` | `number` | `50` | UI update interval in milliseconds |
| `initialDisplayDelayMs` | `number` | `10` | Extra delay before the first live reading. A reading also waits until a rate is measurable (about 50ms of output) |
| `rollingWindowMs` | `number` | `1000` | Rolling window for TPS calculation |
| `showAverage` | `boolean` | `true` | Show average TPS in display |
| `showInstant` | `boolean` | `true` | Show instantaneous TPS in display |
| `showTotalTokens` | `boolean` | `true` | Show total token count |
| `showElapsed` | `boolean` | `false` | Show elapsed time |
| `showCacheHit` | `boolean` | `true` | Show the prompt cache hit rate (provider-reported) |
| `showTtft` | `boolean` | `false` | Show time to first token in the footer |
| `format` | `string` | `"compact"` | Reserved: `compact`, `verbose` or `minimal` is accepted but does not change the display yet |
| `minVisibleTPS` | `number` | `0` | Minimum TPS value to trigger display |
| `fallbackTokenHeuristic` | `string` | `"chars_div_4"` | Legacy field accepted for config compatibility. Tokenizer selection uses the active model. |
| `enableColorCoding` | `boolean` | `false` | Enable TPS-based color coding |
| `slowTpsThreshold` | `number` | `10` | TPS below this shows red (slow) |
| `fastTpsThreshold` | `number` | `50` | TPS above this shows green (fast) |

---

## Color Coding

Enable visual feedback with color-coded TUI text based on token throughput speed:

```json
{
  "enableColorCoding": true,
  "slowTpsThreshold": 10,
  "fastTpsThreshold": 50
}
```

| Color | TPS Range | Meaning |
|-------|-----------|---------|
| 🔴 **Red** | Below `slowTpsThreshold` | Slow generation |
| 🟡 **Yellow** | Between thresholds | Medium speed |
| 🟢 **Green** | Above `fastTpsThreshold` | Fast generation |
| 🟢 **Green** | Final stats | Message complete |

**Note:** Persistent TUI display supports color coding directly. Legacy toast color coding is available only when `toastFallback` is enabled and OpenCode exposes TUI toast methods (`client.tui.showToast` or `client.tui.publish`); the fallback `client.toast` methods only support info/success variants.

---

## Cache Hit Rate

OpenCode reports provider token usage as `{ input, output, reasoning, cache: { read, write } }`,
where `input` EXCLUDES cache reads and writes. The meter therefore computes the prompt-side
total as `input + cache.read + cache.write` and shows the cached share:

```
cache hit rate = cache.read / (input + cache.read + cache.write)
```

The meter appends `cache 91%` to the footer once a provider-reported step has settled. During
streaming no cache accounting is available yet, so the segment is omitted rather than shown as
`0%` — nothing appears until the first step of a session has finished, which is expected and not
a fault. Toggle with `showCacheHit` / `TPS_METER_SHOW_CACHE_HIT`. The figure is whole-percent,
and rounding never crosses the 100 boundary: `12000` cached of `12040` prompt tokens reads `99%`,
not `100%` — only a prompt with nothing left uncached reads `100%`.

## Time to First Token

TTFT is measured on v2 from the host's turn start to the first streamed token. The dashboard
already reports a per-model mean, and `/tps detailed` puts the current turn's figure in the
footer next to tool time and overhead. Set `showTtft: true` (or `TPS_METER_SHOW_TTFT=true`) to
keep it in the compact footer as well:

```
92.4 TPS · avg 78.1 · 1,842 tok · ttft 1.2s
```

It stays on the last measured turn until the next one starts, and is omitted while the value is
unknown, such as before the first token or on v1, which does not report a turn start. When the
footer shows the subagent aggregate, the segment is left out because a family has no single
first token.

## What the Meter Shows

### Footer (TUI, both hosts)

While output streams, the leading figure is the live rate:

```
92.4 TPS · avg 78.1 · 1,842 tok
```

Once the step settles it becomes the step's average, and the cache figures appear:

```
78.1 TPS · avg 78.1 · 1,842 tok · cache 91% · session cache 64%
```

`showElapsed: true` adds ` · 00:23`, and `showTtft: true` (v2) adds ` · ttft 1.2s`. On v2,
`/tps detailed` appends tool time, time to first token and hidden overhead, e.g.
` · tools 4.2s · ttft 1.2s · +120 ovh`.

While subagents generate, the footer switches to the family line. Same-named subagents carry a
short session-id suffix:

```
TPS Σ 318 | main 63 | explore(9B5c) 91 | explore(A1dF) 86 | general 78 | +2
```

### Toast (v1, opt-in with `toastFallback`)

```
TPS: 92.4 (avg 78.1) | tokens: 1,842 | 00:23 | cache: 91%
```

Each active subagent gets its own line below it.

The `format` option (`compact`, `verbose`, `minimal`) is accepted but changes neither surface yet.

---

## Package API

The published package exposes only the OpenCode plugin entrypoints:

```typescript
import TpsMeterPlugin from 'opencode-tps-meter';
import TpsMeterTuiPlugin from 'opencode-tps-meter/tui';
import TpsMeterV2 from 'opencode-tps-meter/v2';
import TpsMeterV2Tui from 'opencode-tps-meter/v2/tui';
```

- `opencode-tps-meter` is the v1 server/toast fallback entrypoint. It does not emit toasts unless `toastFallback` is enabled. The default export is `{ id, server, setup }`, so v1 reads `server` and a v2 host reads `setup` from the same module.
- `opencode-tps-meter/tui` is the persistent v1 TUI entrypoint. The exported object carries both `tui` (v1) and `setup` (v2).
- `opencode-tps-meter/v2` and `opencode-tps-meter/v2/tui` are plain `{ id, setup }` v2 definitions with no callable v1 shape, for hosts that reject the dual-shaped modules.

Tracker, tokenizer, and UI helper modules are internal implementation details and are not exported as public package subpaths. If you need those helpers for experimentation, clone or fork the repository and import them from local source files.

---

## Model coverage and reading labels

The meter uses the provider and model ID from each assistant step to select an encoding from [oc-tokenizer 1.0.7](https://github.com/sekedus/oc-tokenizer/tree/697b0e9). It runs locally on the output OpenCode delivers.

| Reading | When it appears |
|---|---|
| `TPS` | The model has a known encoding. Selected OpenAI families use `o200k_base` or `cl100k_base`, including recognized IDs on routes such as OpenCode, GitHub Copilot, OpenRouter, and the OpenAI API. [OpenAI's encoding map](https://github.com/openai/tiktoken/blob/main/tiktoken/model.py) |
| `approx. tokenizer` or `~` | Uses the model's proxy mapping from oc-tokenizer's registry, or the `o200k_base` fallback for an unmapped model. |
| `TPS paused (tokenizer load error)` | The installed tokenizer failed to load every available vocabulary. |
| `provider usage / step time` | A settled step has provider usage and step timing but no local count. This is a whole-step average. |
| `tok reported` | The total uses provider-reported output plus reasoning usage. This total can include hidden reasoning. |

Local aliases such as `llama-cpp/Qwen4-35B-A3B-UD-IQ4_XS` automatically receive `o200k_base`. Of the four encodings shipped by oc-tokenizer, it had the lowest overall token-count error in a 26-sample comparison against the Qwen4 reference, covering reasoning, English answers, code, Chinese, and multilingual text. [Qwen4 reference tokenizer](https://huggingface.co/Qwen/Qwen4-35B-A3B/blob/849378c/README-tokenizer.md)

The old `fallbackTokenHeuristic` and `TPS_METER_FALLBACK_HEURISTIC` settings are accepted and ignored. Saved heuristic calibration factors and oc-tokenizer's chat-overhead multipliers have no effect on the meter. Historical throughput ledger entries remain available in the dashboard.

## How It Works

### Event Handling (OpenCode v1)

The plugin subscribes to four OpenCode event types:

1. **`message.part.delta`** — Processes live text deltas when OpenCode emits incremental streaming updates
   - Updates live TPS while preserving text cache state for later full-part updates
   - A matching full-part update adds no tokens after the same content has streamed

2. **`message.part.updated`** — Processes full text/reasoning part updates
   - **Role Filtering**: Only tracks parts belonging to messages with `role: "assistant"`
   - **User prompts excluded**: Prevents TPS spikes from user input (which would appear as thousands of TPS since prompts arrive instantly)
   - **Counted parts**: Only `text` and `reasoning` are counted toward TPS
   - **Ignored parts**: `tool`, `patch`, `snapshot`, `file`, `subtask`, `agent`, `retry`, `compaction`
   - **First reading**: the live display begins once a rate is measurable (see [How the Rate Is Measured](#how-the-rate-is-measured))
   - Calculates delta tokens between consecutive updates
   - Updates tracker and throttled UI display

3. **`message.updated`** — Handles message status changes
   - Records role information (`user`, `assistant`, `system`) for each message ID
   - Used to filter parts in `message.part.updated` events
   - Processes official token counts from API responses when available
   - Displays final stats when message completes

4. **`session.idle`** — Persistence and cleanup trigger
   - Keeps the latest streamed TPS stats visible as an inactive status once they had a measurable rate
   - Removes tracker for the specific session
   - Clears all session-specific caches (role cache, token cache, part text cache)
   - Preserves completed session stats

### Event Handling (OpenCode v2)

v2 removed the entire `message.*` event family and replaced it with granular session events. The core mapping:

| v1 event | v2 replacement |
|---|---|
| `message.part.delta` (field `text`) | `session.text.delta` |
| `message.part.updated` (reasoning) | `session.reasoning.delta` |
| `message.updated` (completed) | `session.step.ended` |
| `message.updated` (`info.tokens`) | `session.usage.updated` |
| `session.idle` | `session.idle` (unchanged) |

On top of these, the v2 entries listen to `session.step.started` / `.failed`, `session.tool.*`
(calls and their arguments) and `session.execution.*`, for model attribution, tool time, time to
first token, and provider usage accounting.

Consequences worth knowing:

- **No role filtering is needed.** `session.text.delta` and `session.reasoning.delta` are assistant output by construction, so v1's message-role cache, part-type filtering, and part-text extraction have no v2 equivalent — user prompts can no longer leak into the count.
- **Live counts use accumulated content.** Each text, reasoning, and tool argument stream has its own counter. The counter preserves an unresolved suffix so potential merges across chunks are counted correctly. It discards prefixes at stable tokenizer boundaries and loads each encoding once on demand. A long stretch without a stable boundary stays in the suffix until a safe split is found.
- **Final totals can include hidden output.** Provider-reported output and reasoning update the final total. The average keeps the locally counted tokens and their observed timing when a stream rate is available.

`session.step.ended` reports the same finish reasons as v1 (`stop`, `length`, `tool-calls`, `content-filter`, `error`, `unknown`), so tool-call and error handling behave identically across both hosts: a `tool-calls` finish freezes the reading on screen instead of clearing it, and `unknown` discards it.

### Output Counted

Only model output contributes to TPS:
- `text` — Assistant output text
- `reasoning` — Assistant reasoning stream
- Tool-call arguments the model writes (v2 only, from `session.tool.input.*`)

Tool results, snapshots, patches and file contents are ignored: they are not tokens the model generated.

### How the Rate Is Measured

The rolling and average rates describe **output observed by OpenCode**. Provider buffering, host batching, network delays, reasoning summaries, and hidden reasoning all affect what the plugin sees. OpenCode v2 typically buffers deltas for about 100 ms. The meter distributes a token-count change across the interval between arrivals. Actual server-side inference throughput requires timing from the inference server.

- **The opening chunk counts toward the total but never toward a rate.** It was generated over an
  interval the meter never saw (time to first token included). Dividing it by the few milliseconds
  before the first update is what produced five-digit readings.
- **No reading is shown until a rate is measurable** (at least 50ms of generation, normally the
  second chunk). A response that arrives in a single chunk shows only its settled figures.
- **The live rate is the rolling window** (`rollingWindowMs`), timed entirely by the timestamps
  tokens were recorded with: host event times on v2, local time on v1. Clocks are never mixed.
- **Tool-call arguments are rated like any other chunk**, over the gap since the previous one.
  Many providers deliver a tool call whole, and the host then emits its start and end ~100ms
  apart, so that gap says nothing about how long the model took to write it.
- **A step too short to time** (a single chunk, such as a tool call delivered whole) settles at
  its tokens over the step's whole duration, from when the step began. That includes time to
  first token, so it reads low rather than high.
Run `bun test` for fixture counts, split and interleaved streams, and a 60,000-chunk reasoning test that checks tokenization work and retained suffix size. Run `bun run bench` for throughput and heap measurements.

---

## Build System

This project uses **Bun** for building dual-format outputs:

```bash
# Install dependencies
bun install

# Run tests
bun test

# Build ESM + CJS outputs
bun run build
```

### Build Outputs

- `dist/index.mjs` — ESM build
- `dist/index.js` — CommonJS build (with OpenCode compatibility fix)
- `dist/index.d.ts` — TypeScript declarations
- `dist/tui.mjs` — OpenCode TUI plugin ESM build
- `dist/tui.js` — internal CommonJS TUI artifact generated by the build; public TUI loading uses the ESM `opencode-tps-meter/tui` export
- `dist/tui.d.ts` — OpenCode TUI plugin declarations
- `dist/v2/server.mjs` — OpenCode v2 server plugin (`opencode-tps-meter/v2`)
- `dist/v2/tui.mjs` — OpenCode v2 TUI plugin (`opencode-tps-meter/v2/tui`)

**Note:** The CJS build requires a manual export fix for OpenCode compatibility:
```typescript
// Replaces: module.exports = __toCommonJS(exports_src);
// With:
// module.exports = exports_src.default;
// module.exports.default = exports_src.default;
// Object.defineProperty(module.exports, "__esModule", { value: true });
```

---

## Troubleshooting

### Plugin Not Displaying

- ✅ Verify `TPS_METER_ENABLED` is not set to `false`
- **v1:** Check the local build path under `plugin` in `tui.json(c)`.
- **v2:** Check the local build path under `plugins` in `opencode.json(c)`.
- ✅ **v2:** open the plugin manager (`ctrl+p` → **Open plugin manager dialog**) and check the meter is enabled; a failed load is logged to `~/.local/share/opencode/log/opencode.log` as `failed to load plugin`
- ✅ **v2:** confirm the host supplies `@opentui/solid` and `solid-js`; a nested copy inside the plugin gives the meter its own reactive graph, so it renders once and then freezes
- ✅ Verify your installed package exposes `opencode-tps-meter/tui` for TUI plugin loading
- ✅ If you still see a `TPS Meter` popup, you are seeing the old server plugin toast path; remove the package from normal OpenCode plugin config or set `toastFallback: false` / `TPS_METER_TOAST_FALLBACK=false`
- ✅ For intentional toast fallback, set `toastFallback: true` and check that OpenCode client has `tui.showToast`, `tui.publish`, or `toast.info` methods
- ✅ Ensure you're viewing **assistant role** messages (user/system are filtered)
- ✅ Check that `minVisibleTPS` threshold is not set too high

### Very High TPS Readings (Fixed)

Readings like `TPS: 13590.0`, or a five-digit average on a subagent, came from dividing a host's
first batch of output by the few milliseconds before the first update. Since v0.4.1 every chunk
is rated over the interval it was generated in, the opening chunk never counts toward a rate,
and nothing is shown until a rate is measurable. Only assistant output is counted; user prompts
and file parts are excluded. The measured rate can still vary when providers buffer their output.

### Different local and provider counts

Compare the meter's source labels before comparing counts. A proxy vocabulary, tool framing, or hidden reasoning can change the total. The live rate uses the text received by OpenCode.

### High CPU Usage

- Increase `updateIntervalMs` (try 100ms or 200ms)
- Increase `initialDisplayDelayMs` if the first live reading is too jumpy
- Increase `rollingWindowMs` if using short windows
- Disable `showElapsed` if not needed

### Import Errors

**Main Plugin (ESM & CommonJS):**
```typescript
import TpsMeterPlugin from 'opencode-tps-meter';
// or
const TpsMeterPlugin = require('opencode-tps-meter');
```

**OpenCode TUI Plugin:**
```typescript
import TpsMeterTuiPlugin from 'opencode-tps-meter/tui';
```

Helper modules are internal and are not exported as package subpaths. If you need tracker/tokenizer internals, use a local repository checkout or fork.

---

## Exported Types

```typescript
export type {
  BufferEntry,         // Rate tracker chunk entry
  TPSTrackerOptions,   // Tracker configuration
  TPSTracker,          // Tracker interface
  UIManager,           // UI manager interface
  TokenCounter,        // Token counter interface
  Config,              // Plugin configuration
  OpenCodeClient,      // OpenCode client interface
  DisplayState,        // Display state structure
  AgentDisplayState,   // Per-agent display structure
  AgentIdentity,       // Agent identity metadata
  PluginContext,       // Plugin context
  Logger,              // Logger interface
  MessageEvent,        // Event structure
  PluginHandlers,      // Handler return type
} from 'opencode-tps-meter';
```

---

## License

MIT

---

<div align="center">

Made for the OpenCode community

</div>
