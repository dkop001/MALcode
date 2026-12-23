import { contextBridge, ipcRenderer } from 'electron';
import {
  IpcInvokeMap,
  IpcEventMap,
  IpcChannel,
  IPC_CHANNELS,
  type CaptureResult,
  type Settings,
  type LocalModelInfo,
  type ApprovalRequest,
  type ChatChunk,
  type VoiceState,
  type WindowInfo,
  type AxNode,
  type Rect,
  type CloudKeyEntry,
} from '@copilot/shared';

// ---------------------------------------------------------------------------
// Typed IPC bridge — renderer may ONLY invoke these channels.
// ---------------------------------------------------------------------------

function invokeTyped<C extends keyof IpcInvokeMap>(
  channel: C,
  args: IpcInvokeMap[C]['args']
): Promise<IpcInvokeMap[C]['result']> {
  return ipcRenderer.invoke(channel, args);
}

function onTyped<E extends keyof IpcEventMap>(
  channel: E,
  cb: (payload: IpcEventMap[E]) => void
): () => void {
  const handler = (_event: unknown, payload: IpcEventMap[E]) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
}

const copilotApi = {
  // Bot widget
  showBot: () => invokeTyped(IPC_CHANNELS.BOT_SHOW, undefined),
  hideBot: () => invokeTyped(IPC_CHANNELS.BOT_HIDE, undefined),
  setBotPosition: (pos: { x: number; y: number }) =>
    invokeTyped(IPC_CHANNELS.BOT_POSITION, pos),
  toggleBot: () => invokeTyped(IPC_CHANNELS.BOT_TOGGLE, undefined),

  // Overlay / markup
  openOverlay: (mode: 'markup' | 'annotate' = 'markup') =>
    invokeTyped(IPC_CHANNELS.OVERLAY_OPEN, { mode }),
  closeOverlay: () => invokeTyped(IPC_CHANNELS.OVERLAY_CLOSE, undefined),
  overlaySubmit: (annotations: Array<{ type: 'box' | 'lasso' | 'arrow'; points: number[][] }>) =>
    invokeTyped(IPC_CHANNELS.OVERLAY_SUBMIT, { annotations }),

  // Screen
  captureCurrentDisplay: (displayId?: number) =>
    invokeTyped(IPC_CHANNELS.CAPTURE_CURRENT, { displayId }),
  captureWindow: (windowId: string) =>
    invokeTyped(IPC_CHANNELS.CAPTURE_WINDOW, { windowId }),
  captureRegion: (rect: Rect, displayId?: number) =>
    invokeTyped(IPC_CHANNELS.CAPTURE_REGION, { rect, displayId }),
  listWindows: () => invokeTyped(IPC_CHANNELS.LIST_WINDOWS, undefined),
  getAccessibilityTree: (windowId?: string, maxDepth?: number) =>
    invokeTyped(IPC_CHANNELS.A11Y_TREE, { windowId, maxDepth }),

  // Input (ComputerOperator — approval-gated)
  inputMoveMouse: (x: number, y: number) =>
    invokeTyped(IPC_CHANNELS.INPUT_MOVE_MOUSE, { x, y }),
  inputClick: (x: number, y: number, button?: 'left' | 'right' | 'middle', count?: number) =>
    invokeTyped(IPC_CHANNELS.INPUT_CLICK, { x, y, button, count }),
  inputTypeText: (text: string) => invokeTyped(IPC_CHANNELS.INPUT_TYPE_TEXT, { text }),
  inputPressKey: (key: string, modifiers?: string[]) =>
    invokeTyped(IPC_CHANNELS.INPUT_PRESS_KEY, { key, modifiers }),
  inputScroll: (dx: number, dy: number) =>
    invokeTyped(IPC_CHANNELS.INPUT_SCROLL, { dx, dy }),

  // Chat
  sendMessage: (text: string, opts?: { screenAttached?: boolean }) =>
    invokeTyped(IPC_CHANNELS.CHAT_SEND, { text, ...opts }),
  clearChat: () => invokeTyped(IPC_CHANNELS.CHAT_CLEAR, undefined),
  onChatChunk: (cb: (c: ChatChunk) => void) => onTyped(IPC_CHANNELS.CHAT_STREAM, cb),

  // Voice
  startListening: () => invokeTyped(IPC_CHANNELS.VOICE_START, undefined),
  stopListening: () => invokeTyped(IPC_CHANNELS.VOICE_STOP, undefined),
  onVoiceState: (cb: (s: VoiceState) => void) => onTyped(IPC_CHANNELS.VOICE_STATE, cb),
  voiceStt: (audioBase64: string, mimeType?: string) =>
    invokeTyped(IPC_CHANNELS.VOICE_STT, { audioBase64, mimeType }),
  voiceStatus: () => invokeTyped(IPC_CHANNELS.VOICE_STATUS, undefined),

  // Approvals
  resolveApproval: (id: string, approved: boolean) =>
    invokeTyped(IPC_CHANNELS.APPROVAL_RESOLVE, { id, approved }),
  onApprovalRequest: (cb: (r: ApprovalRequest) => void) =>
    onTyped(IPC_CHANNELS.APPROVAL_REQUEST, cb),

  // Settings / models
  getSettings: () => invokeTyped(IPC_CHANNELS.SETTINGS_GET, undefined),
  updateSettings: (patch: Partial<Settings>) =>
    invokeTyped(IPC_CHANNELS.SETTINGS_UPDATE, patch),
  listLocalModels: () => invokeTyped(IPC_CHANNELS.MODELS_LIST, undefined),
  setActiveModel: (role: string, providerId: string) =>
    invokeTyped(IPC_CHANNELS.MODELS_ACTIVE, { role, providerId }),

  // Cloud API keys
  setCloudKey: (provider: string, key: string) =>
    invokeTyped(IPC_CHANNELS.CLOUD_KEY_SET, { provider, key }),
  getCloudKey: (provider: string) =>
    invokeTyped(IPC_CHANNELS.CLOUD_KEY_GET, { provider }),
  removeCloudKey: (provider: string) =>
    invokeTyped(IPC_CHANNELS.CLOUD_KEY_REMOVE, { provider }),
  listCloudKeys: () => invokeTyped(IPC_CHANNELS.CLOUD_KEYS_LIST, undefined),

  // Realtime voice config (M7)
  getRealtimeConfig: (provider: 'openai' | 'gemini') =>
    invokeTyped(IPC_CHANNELS.REALTIME_CONFIG_GET, { provider }),
  setRealtimeConfig: (provider: 'openai' | 'gemini', apiKey: string) =>
    invokeTyped(IPC_CHANNELS.REALTIME_CONFIG_SET, { provider, apiKey }),

  // Auto-update (M7)
  checkForUpdates: () => invokeTyped(IPC_CHANNELS.UPDATE_CHECK, undefined),
  onUpdate: (cb: (payload: { available: boolean; version?: string }) => void) =>
    onTyped(IPC_CHANNELS.UPDATE_CHECK, cb),

  // Panic
  panicKill: () => invokeTyped(IPC_CHANNELS.PANIC_KILL, undefined),

  // Renderer error reporting
  reportError: (err: { message: string; filename?: string; lineno?: number; colno?: number }) => {
    ipcRenderer.send('renderer:error', {
      message: err.message,
      filename: err.filename ?? 'renderer',
      lineno: err.lineno ?? 0,
      colno: err.colno ?? 0,
    });
  },
};

contextBridge.exposeInMainWorld('copilotApi', copilotApi);

// ---------------------------------------------------------------------------
// Renderer crash reporting — forward uncaught errors to main process
// ---------------------------------------------------------------------------

window.addEventListener('error', (event) => {
  try {
    ipcRenderer.send('renderer:error', {
      message: event.message ?? 'Unknown error',
      filename: event.filename ?? 'unknown',
      lineno: event.lineno ?? 0,
      colno: event.colno ?? 0,
    });
  } catch {
    // best effort
  }
});

window.addEventListener('unhandledrejection', (event) => {
  try {
    const reason = event.reason;
    const msg = reason?.message ?? reason?.toString?.() ?? String(reason ?? 'Unknown rejection');
    ipcRenderer.send('renderer:error', {
      message: msg,
      filename: 'unknown',
      lineno: 0,
      colno: 0,
    });
  } catch {
    // best effort
  }
});

declare global {
  interface Window {
    copilotApi: typeof copilotApi;
  }
}

export type { CaptureResult, Settings, LocalModelInfo, ApprovalRequest, ChatChunk, VoiceState, WindowInfo, AxNode, Rect };
export { IPC_CHANNELS };
