/**
 * IPC channel names and typed request/response maps.
 * Types (CaptureResult, Rect, Settings, etc.) live in schema.ts and are imported here.
 */

import {
  type CaptureResult,
  type Rect,
  type WindowInfo,
  type AxNode,
  type ChatMessage,
  type ChatChunk,
  type VoiceState,
  type ApprovalRequest,
  type Settings,
  type LocalModelInfo,
} from './schema';

export const IPC_CHANNELS = {
  // Bot widget
  BOT_SHOW: 'bot:show',
  BOT_HIDE: 'bot:hide',
  BOT_POSITION: 'bot:position',
  BOT_TOGGLE: 'bot:toggle',

  // Markup overlay
  OVERLAY_OPEN: 'overlay:open',
  OVERLAY_CLOSE: 'overlay:close',
  OVERLAY_SUBMIT: 'overlay:submit',

  // Screen / accessibility
  CAPTURE_CURRENT: 'capture:current',
  CAPTURE_WINDOW: 'capture:window',
  CAPTURE_REGION: 'capture:region',
  LIST_WINDOWS: 'list:windows',
  A11Y_TREE: 'a11y:tree',

  // Input (ComputerOperator — approval-gated)
  INPUT_MOVE_MOUSE: 'input:move_mouse',
  INPUT_CLICK: 'input:click',
  INPUT_TYPE_TEXT: 'input:type_text',
  INPUT_PRESS_KEY: 'input:press_key',
  INPUT_SCROLL: 'input:scroll',

  // Chat
  CHAT_SEND: 'chat:send',
  CHAT_STREAM: 'chat:stream',
  CHAT_CLEAR: 'chat:clear',

  // Voice
  VOICE_START: 'voice:start',
  VOICE_STOP: 'voice:stop',
  VOICE_STATE: 'voice:state',
  VOICE_STT: 'voice:stt',
  VOICE_STATUS: 'voice:status',

  // Realtime voice (M7)
  REALTIME_CONFIG_GET: 'realtime:config:get',
  REALTIME_CONFIG_SET: 'realtime:config:set',

  // Approvals (human-in-the-loop)
  APPROVAL_REQUEST: 'approval:request',
  APPROVAL_RESOLVE: 'approval:resolve',

  // Settings / models
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  MODELS_LIST: 'models:list',
  MODELS_ACTIVE: 'models:active',
  MODELS_PICK_DIR: 'models:pick-dir',
  MODELS_STATUS: 'models:status',

  // Cloud API keys (stored in OS keychain via keytar)
  CLOUD_KEY_SET: 'cloud:key:set',
  CLOUD_KEY_GET: 'cloud:key:get',
  CLOUD_KEY_REMOVE: 'cloud:key:remove',
  CLOUD_KEYS_LIST: 'cloud:keys:list',

  // Panic / kill
  PANIC_KILL: 'panic:kill',

  // Auto-update (M7)
  UPDATE_CHECK: 'update:check',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

export interface IpcInvokeMap {
  [IPC_CHANNELS.BOT_SHOW]: { args: void; result: void };
  [IPC_CHANNELS.BOT_HIDE]: { args: void; result: void };
  [IPC_CHANNELS.BOT_POSITION]: {
    args: { x: number; y: number };
    result: void;
  };
  [IPC_CHANNELS.BOT_TOGGLE]: { args: void; result: { visible: boolean } };

  [IPC_CHANNELS.OVERLAY_OPEN]: {
    args: { mode: 'markup' | 'annotate' };
    result: void;
  };
  [IPC_CHANNELS.OVERLAY_CLOSE]: { args: void; result: void };
  [IPC_CHANNELS.OVERLAY_SUBMIT]: {
    args: {
      annotations: Array<{ type: 'box' | 'lasso' | 'arrow'; points: number[][] }>;
    };
    result: { markupId: string };
  };

  [IPC_CHANNELS.CAPTURE_CURRENT]: {
    args: { displayId?: number };
    result: CaptureResult;
  };
  [IPC_CHANNELS.CAPTURE_WINDOW]: {
    args: { windowId: string };
    result: CaptureResult;
  };
  [IPC_CHANNELS.CAPTURE_REGION]: {
    args: { rect: Rect; displayId?: number };
    result: CaptureResult;
  };
  [IPC_CHANNELS.LIST_WINDOWS]: { args: void; result: WindowInfo[] };
  [IPC_CHANNELS.A11Y_TREE]: {
    args: { windowId?: string; maxDepth?: number };
    result: AxNode | null;
  };

  [IPC_CHANNELS.INPUT_MOVE_MOUSE]: {
    args: { x: number; y: number };
    result: void;
  };
  [IPC_CHANNELS.INPUT_CLICK]: {
    args: { x: number; y: number; button?: 'left' | 'right' | 'middle'; count?: number };
    result: void;
  };
  [IPC_CHANNELS.INPUT_TYPE_TEXT]: {
    args: { text: string };
    result: void;
  };
  [IPC_CHANNELS.INPUT_PRESS_KEY]: {
    args: { key: string; modifiers?: string[] };
    result: void;
  };
  [IPC_CHANNELS.INPUT_SCROLL]: {
    args: { dx: number; dy: number };
    result: void;
  };

  [IPC_CHANNELS.CHAT_SEND]: {
    args: { text: string; screenAttached?: boolean; role?: string; displayId?: number };
    result: {
      streamId: string;
      text?: string;
      error?: string;
      screenRef?: string;
      interrupt?: boolean;
      pendingApproval?: ApprovalRequest;
      model?: string | { kind: string; modelId: string };
    };
  };
  [IPC_CHANNELS.CHAT_CLEAR]: { args: void; result: void };

  [IPC_CHANNELS.VOICE_START]: { args: void; result: void };
  [IPC_CHANNELS.VOICE_STOP]: { args: void; result: void };
  [IPC_CHANNELS.VOICE_STT]: {
    args: { audioBase64: string; mimeType?: string };
    result: { text?: string; error?: string };
  };
  [IPC_CHANNELS.VOICE_STATUS]: {
    args: void;
    result: { sttReady: boolean; sttLoading: boolean; ttsAvailable: boolean };
  };

  [IPC_CHANNELS.REALTIME_CONFIG_GET]: {
    args: { provider: 'openai' | 'gemini' };
    result: { apiKey: string | null };
  };
  [IPC_CHANNELS.REALTIME_CONFIG_SET]: {
    args: { provider: 'openai' | 'gemini'; apiKey: string };
    result: void;
  };

  [IPC_CHANNELS.APPROVAL_RESOLVE]: {
    args: { id: string; approved: boolean };
    result: void;
  };

  [IPC_CHANNELS.SETTINGS_GET]: { args: void; result: Settings };
  [IPC_CHANNELS.SETTINGS_UPDATE]: {
    args: Partial<Settings>;
    result: Settings;
  };
  [IPC_CHANNELS.MODELS_LIST]: { args: void; result: LocalModelInfo[] };
  [IPC_CHANNELS.MODELS_ACTIVE]: {
    args: { role: string; providerId: string };
    result: void;
  };
  [IPC_CHANNELS.MODELS_PICK_DIR]: { args: void; result: { path: string | null } };
  [IPC_CHANNELS.MODELS_STATUS]: {
    args: void;
    result: Array<{ role: string; providerId: string; modelId: string; kind: 'cloud' | 'local'; ready: boolean; reason: string }>;
  };

  [IPC_CHANNELS.CLOUD_KEY_SET]: {
    args: { provider: string; key: string };
    result: void;
  };
  [IPC_CHANNELS.CLOUD_KEY_GET]: {
    args: { provider: string };
    result: { key: string | null };
  };
  [IPC_CHANNELS.CLOUD_KEY_REMOVE]: {
    args: { provider: string };
    result: void;
  };
  [IPC_CHANNELS.CLOUD_KEYS_LIST]: {
    args: void;
    result: Array<{ provider: string; configured: boolean }>;
  };

  [IPC_CHANNELS.PANIC_KILL]: { args: void; result: { stopped: boolean } };
  [IPC_CHANNELS.UPDATE_CHECK]: { args: void; result: { updateAvailable: boolean; version?: string; releaseNotes?: string } | null };
}

export interface IpcEventMap {
  [IPC_CHANNELS.CHAT_STREAM]: ChatChunk;
  [IPC_CHANNELS.VOICE_STATE]: VoiceState;
  [IPC_CHANNELS.APPROVAL_REQUEST]: ApprovalRequest;
  [IPC_CHANNELS.UPDATE_CHECK]: { available: boolean; version?: string };
}
