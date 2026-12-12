# Multi-Agent Desktop Copilot

Cross-platform, voice-first desktop AI copilot with screen understanding, markup,
approval-gated computer control, and a hybrid local/cloud model gateway.

## Stack

| Layer | Tech |
|---|---|
| Shell | Electron 31 + React + TypeScript + Vite (electron-vite) |
| Styling | Tailwind CSS (CDN) |
| State | Zustand |
| Native bridge | Rust (`napi-rs`): `xcap` capture + `enigo` input + UIA/AX/AT-SPI |
| Models | llama.cpp (`node-llama-cpp`, any GGUF) + Vercel AI SDK (OpenAI/Anthropic/Google/OpenRouter) |
| Orchestration | LangGraph.js + MCP tools |
| Storage | SQLite + sqlite-vec (encrypted) |

## Monorepo layout

```
apps/desktop/        # Electron shell (main, preload, renderer)
packages/shared/     # IPC contracts, zod schemas, types
packages/native/     # Rust napi-rs addon (capture/input/accessibility)
packages/model/      # model gateway + router (GGUF + cloud)
packages/agent/      # LangGraph supervisor + specialist agents
```

## Prerequisites

- Node.js ≥ 20
- pnpm 9
- Rust toolchain (for `packages/native`)
- Python (for `node-llama-cpp` / llama.cpp builds)

Platform permissions (first run):
- **macOS:** Screen Recording + Accessibility (System Settings → Privacy & Security)
- **Windows:** None by default; run elevated to control elevated apps
- **Linux:** X11 fully supported; Wayland is best-effort (capture/input restricted)

## Install

```bash
cd multi-agent-copilot
pnpm install
```

## Build the native bridge (required before the desktop app loads it)

```bash
pnpm --filter @copilot/native build
```

This produces `packages/native/index.node` for your platform via `napi-rs`.

## Develop

```bash
# Terminal 1 — native (rebuild on change)
pnpm --filter @copilot/native dev

# Terminal 2 — desktop
pnpm --filter @copilot/desktop dev
```

This starts electron-vite (vite dev server on :5173) and opens Electron.

## Production package

```bash
pnpm --filter @copilot/desktop build
```

Uses `electron-builder` (NSIS Windows, DMG macOS, AppImage/deb Linux).

## Architecture notes

- **Sandboxed renderer:** `contextIsolation`, `nodeIntegration: false`, `sandbox: true`.
  All privileged access goes through a strict preload IPC allowlist validated with zod.
- **Hotkeys (configurable):** `Ctrl/Cmd+Alt+Space` summon, `Ctrl/Cmd+Alt+A` markup,
  `Ctrl/Cmd+Alt+V` voice, `Ctrl/Cmd+Alt+Esc` panic kill.
- **Bot widget:** frameless, always-on-top, draggable corner icon, hideable from tray.
- **Approval gate:** every write/destructive tool triggers `interrupt()` and a visible
  approve/reject dialog before execution; audit log kept in SQLite.
- **Hybrid models:** per-role `cloud`/`local` preference + global privacy toggle;
  cloud API keys stored in OS keychain (keytar); drop `.gguf` (+ `.mmproj` for vision)
  into the local models dir.
- **Cloud providers:** OpenAI, Anthropic, Google, OpenRouter via Vercel AI SDK.

## Status

M1 shell skeleton ✅ — bot widget, tray, hotkeys, capture IPC, markup overlay, chat.
M2 screen capture + ScreenAnalyst ✅ — real screen capture via `xcap` (1920×1080 PNG),
window/region capture, ScreenAnalyst vision Q&A agent (local GGUF+mmproj or cloud VLM),
read-only screen understanding.
M3 model gateway ✅ — cloud API key management via keytar, hybrid local/cloud toggle,
Settings panel, per-role model overrides, OpenAI/Anthropic/Google/OpenRouter providers.

Agent orchestration (M4+), voice (M5), multi-agent specialists (M6), and full-duplex
voice (M7) are next per the plan at `C:\Users\devan\.opencode\plan\multi-agent-copilot-build-plan.md`.
