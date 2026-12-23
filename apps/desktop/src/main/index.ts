import { app, BrowserWindow, dialog, globalShortcut, Tray, nativeImage, ipcMain, screen } from 'electron';
import { autoUpdater } from 'electron-updater';
import * as path from 'path';
import * as url from 'url';
import log from 'electron-log';
import keytar from 'keytar';
import {
  IPC_CHANNELS,
  type IpcInvokeMap,
  type IpcEventMap,
  type Settings,
  type AxNode,
} from '@copilot/shared';
import * as NativeBridge from '@copilot/native';
import { ScreenAnalyst } from '@copilot/agent';
import {
  CloudVisionModel,
  LocalVisionModel,
  ModelRouter,
  ModelGateway,
  loadLocalModels,
  createCloudVisionModel,
  CLOUD_PROVIDERS,
  type VisionMessage,
  type ImageInput,
  type ResolvedModel,
} from '@copilot/model';
import { loadSettings, saveSettings } from './settings';
import { haltAgents, isHalted, requestApproval, resolveApproval as resolveApprovalFn } from './approvals';
import { getDB } from './db';
import { requiresApproval, toolRisk, screenDerived } from '@copilot/agent';
import { CopilotGraph } from '@copilot/agent';
import { sendVoiceState, getIsListening, setVoiceListening, whisperReady, whisperLoading, transcribeAudio } from './voice';

const MOD = process.platform === 'darwin' ? 'Command' : 'Control';
const DEFAULT_HOTKEYS = {
  global: `${MOD}+Alt+Space`,
  markup: `${MOD}+Alt+A`,
  voice: `${MOD}+Alt+V`,
  panic: `${MOD}+Alt+Esc`,
} as const;

const DEFAULT_SETTINGS: Settings = {
  globalHotkey: DEFAULT_HOTKEYS.global,
  markupHotkey: DEFAULT_HOTKEYS.markup,
  voiceHotkey: DEFAULT_HOTKEYS.voice,
  panicHotkey: DEFAULT_HOTKEYS.panic,
  modelPreference: {
    chat: 'local',
    screen: 'cloud',
    code: 'cloud',
    research: 'cloud',
  },
  cloudModelOverrides: {},
  localModelsDir: '',
  voiceEnabled: true,
  privacyMode: false,
  captureIntervalSec: 30,
  auditRetentionDays: 30,
  cloudKeysConfigured: {},
};

let currentSettings: Settings = loadSettings();

// ---------------------------------------------------------------------------
// Model gateway + ScreenAnalyst (M2)
// ---------------------------------------------------------------------------

let screenAnalyst: ScreenAnalyst | null = null;
let modelGateway: ModelGateway | null = null;
let copilotGraph: CopilotGraph | null = null;
const pendingThreads: Map<string, string> = new Map(); // approvalId -> threadId

const SERVICE = 'copilot.desktop.agent';

async function getCloudKey(provider: string): Promise<string | null> {
  try {
    return await keytar.getPassword(SERVICE, provider);
  } catch (err) {
    log.warn(`Failed to read cloud key for ${provider}:`, err);
    return null;
  }
}

async function setCloudKey(provider: string, key: string): Promise<void> {
  await keytar.setPassword(SERVICE, provider, key);
}

async function deleteCloudKey(provider: string): Promise<void> {
  await keytar.deletePassword(SERVICE, provider);
}

// settingsKeyConfigured is inlined in CLOUD_KEYS_LIST handler (keytar is async)

function buildModelRouter(settings: Settings): ModelRouter {
  const policies = [
    { role: 'chat', prefer: settings.modelPreference?.chat ?? 'local', providerId: 'openai', modelId: 'gpt-4o-mini' },
    { role: 'screen', prefer: settings.modelPreference?.screen ?? 'cloud', providerId: 'openai', modelId: 'gpt-4o-mini' },
    { role: 'code', prefer: settings.modelPreference?.code ?? 'cloud', providerId: 'openai', modelId: 'gpt-4o-mini' },
    { role: 'research', prefer: settings.modelPreference?.research ?? 'cloud', providerId: 'openai', modelId: 'gpt-4o-mini' },
  ];
  const localModels = settings.localModelsDir ? loadLocalModels(settings.localModelsDir) : [];
  return new ModelRouter({
    policies,
    localModels,
    privacyMode: !!settings.privacyMode,
    cloudModelOverrides: settings.cloudModelOverrides ?? {},
  });
}

async function initScreenAnalyst(settings: Settings) {
  // Try local vision model first
  if (settings.localModelsDir) {
    const localModels = loadLocalModels(settings.localModelsDir);
    const visionModel = localModels.find((m) => m.hasVision);
    if (visionModel) {
      try {
        const localVm = new LocalVisionModel(
          visionModel.path,
          visionModel.mmprojPath,
          4096,
        );
        screenAnalyst = new ScreenAnalyst(localVm);
        log.info('ScreenAnalyst initialized with local model:', visionModel.name);
        return;
      } catch (err) {
        log.warn('Failed to load local vision model:', err);
      }
    }
  }

  // Fall back to cloud vision using keytar-stored API keys
  if (!settings.privacyMode) {
    // Check for per-role override first, then default to screen role
    const override = settings.cloudModelOverrides?.screen;
    let providerId: string;
    let modelId: string;

    if (override && override.includes(':')) {
      [providerId, modelId] = override.split(':');
    } else {
      providerId = 'openai';
      modelId = 'gpt-4o-mini';
    }

    try {
      const apiKey = await getCloudKey(providerId);
      if (!apiKey) {
        log.warn(`No cloud key configured for ${providerId}`);
        screenAnalyst = null;
        return;
      }

      const cloudVm = createCloudVisionModel(
        providerId as 'openai' | 'anthropic' | 'google' | 'openrouter',
        modelId,
        apiKey,
      );
      screenAnalyst = new ScreenAnalyst(cloudVm);
      log.info('ScreenAnalyst initialized with cloud model:', providerId, modelId);
      return;
    } catch (err) {
      log.warn('Cloud vision not available:', err);
    }
  }

  screenAnalyst = null;
  log.warn('No vision model available for ScreenAnalyst');
}

async function initModelGateway(settings: Settings) {
  const router = buildModelRouter(settings);
  const keyResolver = async (provider: string): Promise<string | null> => getCloudKey(provider);
  const gateway = new ModelGateway(
    router,
    keyResolver,
    !!settings.privacyMode,
  );
  modelGateway = gateway;
  log.info('Model gateway initialized (privacyMode=', settings.privacyMode, ')');
}

async function initCopilotGraph(settings: Settings) {
  if (!modelGateway) {
    await initModelGateway(settings);
  }
  copilotGraph = new CopilotGraph(modelGateway!);
  log.info('CopilotGraph initialized');
}

async function resolveChatModel(settings: Settings): Promise<ResolvedModel> {
  if (!modelGateway) {
    await initModelGateway(settings);
  }
  const gateway = modelGateway!;
  return gateway.resolve('chat');
}

// Preload path (compiled by electron-vite)
const PRELOAD_PATH = path.join(__dirname, '../preload/index.js');

const RENDERER_DIR = path.join(__dirname, '../renderer');
const RENDERER_URL = process.env.ELECTRON_RENDERER_URL;
const isDev = process.env.NODE_ENV === 'development' || Boolean(RENDERER_URL);

function getRendererUrl(hash: string): string {
  if (RENDERER_URL) {
    return `${RENDERER_URL}#${hash}`;
  }
  return url.format({
    pathname: path.join(RENDERER_DIR, 'index.html'),
    protocol: 'file:',
    slashes: true,
    hash,
  });
}

log.transports.file.level = 'info';
log.info('Copilot desktop starting', { isDev });

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

let mainWindow: BrowserWindow | null = null;
let botWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let mainWindowRestoreCount = 0;
const MAX_MAIN_WINDOW_RESTORES = 3;

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 700,
    show: true,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: true,
    },
  });

  const startUrl = getRendererUrl('main');

  mainWindow.loadURL(startUrl);
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  mainWindow.webContents.on('crashed', () => {
    log.error('Main window renderer crashed');
    if (mainWindowRestoreCount < MAX_MAIN_WINDOW_RESTORES) {
      mainWindowRestoreCount++;
      log.info(`Recreating main window (attempt ${mainWindowRestoreCount})`);
      setTimeout(() => createMainWindow(), 1000);
    }
  });
  mainWindow.webContents.on('did-fail-load', () => {
    log.error('Main window failed to load, reloading');
    mainWindow?.reload();
  });
  mainWindow.webContents.on('unresponsive', () => {
    log.warn('Main window renderer unresponsive');
  });
  // Forward renderer console to main for debugging
  mainWindow.webContents.on('console-message', (_event, level, message, lineNumber, sourceId) => {
    try {
      const levelName = ['debug', 'log', 'info', 'warning', 'error'][level ?? 4] ?? 'log';
      const fn = log[levelName as keyof typeof log];
      if (typeof fn === 'function') {
        fn(`[renderer:${lineNumber ?? 0}] ${message}`);
      }
    } catch {
      // best effort
    }
  });
}

function createBotWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  botWindow = new BrowserWindow({
    width: 64,
    height: 64,
    x: width - 96,
    y: height - 96,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  botWindow.loadURL(getRendererUrl('bot'));  botWindow.setIgnoreMouseEvents(false);
  botWindow.on('closed', () => {
    botWindow = null;
  });
  botWindow.webContents.on('crashed', () => {
    log.error('Bot window renderer crashed');
  });
}

function createOverlayWindow(displayId?: number) {
  const displays = screen.getAllDisplays();
  const display = displayId !== undefined ? displays.find((d) => d.id === displayId) ?? displays[0] : displays[0];
  const { x, y, width, height } = display.bounds;
  const scaleFactor = display.scaleFactor ?? 1;

  overlayWindow = new BrowserWindow({
    x: Math.floor(x * scaleFactor),
    y: Math.floor(y * scaleFactor),
    width: Math.floor(width * scaleFactor),
    height: Math.floor(height * scaleFactor),
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: true,
    fullscreenable: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  overlayWindow.loadURL(getRendererUrl('overlay'));
  overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  overlayWindow.on('closed', () => {
    overlayWindow = null;
  });
}

// ---------------------------------------------------------------------------
// Tray
// ---------------------------------------------------------------------------

let tray: Tray | null = null;

function createTray() {
  const icon = nativeImage.createFromDataURL(
    'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPHBhdGggZD0iTTEyIDJDNi40NzcyIDIgMiA2LjQ3NzIgMiAxMlMyMC41MjI4IDIyIDEyIDIyIDIyIDIwLjUyMjggMjIgMTJDMjIgNi40NzcyIDE3LjUyMjggMiAxMiAyWiIvPgo8cGF0aCBkPSJNMTAuNTMgMTcuNThsLTMuMDMgMi4yNmg0LjUxbDMuMDMtMi4yNnYtMi44NEgxMC41M3oiIGZpbGw9IiNGRkYiLz4KPHBhdGggZD0iTTcuNDggMTMuODJsMi4yNy0zLjA0aDIuODRMMTIuNyAxMy44MkMxMi43IDEzLjggMTIuOCAxMy43IDEyLjggMTMuNkwxMi43IDE0SDcuNDhjLTAuMiAwLTAuNC0wLjEtMC40LTAuMiAwLTAuMSAwLTAuMiAwLTAuMyAxMi43IiBmaWxsPSIjRkZGIi8+Cjwvc3ZnPg=='
  );
  tray = new Tray(icon);
  tray.setToolTip('Copilot — Multi-Agent Desktop Assistant');
  tray.on('click', () => {
    if (mainWindow) {
      mainWindow.isVisible() ? mainWindow.hide() : mainWindow.show();
    } else {
      createMainWindow();
    }
  });
}

// ---------------------------------------------------------------------------
// Global hotkeys
// ---------------------------------------------------------------------------

function registerHotkeys() {
  const hotkeys = [
    { accelerator: DEFAULT_HOTKEYS.global, action: () => toggleMain() },
    { accelerator: DEFAULT_HOTKEYS.markup, action: () => openOverlay('markup') },
    { accelerator: DEFAULT_HOTKEYS.voice, action: () => ipcMain.emit('voice:toggle') },
    { accelerator: DEFAULT_HOTKEYS.panic, action: () => panicKill() },
  ];

  for (const { accelerator, action } of hotkeys) {
    const ok = globalShortcut.register(accelerator, action);
    if (!ok) {
      log.warn(`Failed to register hotkey: ${accelerator}`);
    }
  }
}

function toggleMain() {
  if (mainWindow) {
    mainWindow.isVisible() ? mainWindow.hide() : mainWindow.show();
    if (!mainWindow.isVisible()) return;
    mainWindow.focus();
  } else {
    createMainWindow();
  }
}

function openOverlay(mode: 'markup' | 'annotate' = 'markup') {
  if (overlayWindow) {
    overlayWindow.close();
  }
  createOverlayWindow();
  // Pass mode via IPC event to renderer once loaded
  overlayWindow?.webContents.once('did-finish-load', () => {
    overlayWindow?.webContents.send(IPC_CHANNELS.OVERLAY_OPEN, { mode });
  });
}

function panicKill() {
  log.warn('PANIC KILL triggered — stopping all agents & input');
  haltAgents();
  ipcMain.emit('panic:kill');
  overlayWindow?.close();
  mainWindow?.webContents.send(IPC_CHANNELS.PANIC_KILL, { stopped: true });
}

// ---------------------------------------------------------------------------
// Auto-update (M7)
// ---------------------------------------------------------------------------

async function checkForUpdates() {
  if (process.env.NODE_ENV === 'development') {
    log.info('Skipping update check in dev mode');
    return;
  }
  try {
    autoUpdater.setFeedURL({
      provider: 'github',
      owner: 'dkop001',
      repo: 'MALcode',
    });
    autoUpdater.checkForUpdatesAndNotify();
  } catch (err) {
    log.warn('Update check failed:', err);
  }
}

autoUpdater.on('update-available', (_info) => {
  log.info('Update available');
  mainWindow?.webContents.send(IPC_CHANNELS.UPDATE_CHECK, {
    available: true,
    version: _info.version,
  });
});

autoUpdater.on('update-not-available', (_info) => {
  log.info('No update available');
  mainWindow?.webContents.send(IPC_CHANNELS.UPDATE_CHECK, {
    available: false,
  });
});

autoUpdater.on('download-progress', (_progress) => {
  log.info(`Download progress: ${_progress.percent.toFixed(1)}%`);
});

autoUpdater.on('update-downloaded', (_info) => {
  log.info('Update downloaded');
  mainWindow?.webContents.send(IPC_CHANNELS.UPDATE_CHECK, {
    available: true,
    version: _info.version,
    releaseNotes: _info.releaseNotes,
  });
});

// ---------------------------------------------------------------------------
// IPC handlers (typed allowlist)
// ---------------------------------------------------------------------------

function registerIpc() {
  // Bot
  ipcMain.handle(IPC_CHANNELS.BOT_SHOW, async () => {
    botWindow?.show();
  });
  ipcMain.handle(IPC_CHANNELS.BOT_HIDE, async () => {
    botWindow?.hide();
  });
  ipcMain.handle(IPC_CHANNELS.BOT_POSITION, async (_event, args) => {
    if (botWindow && args) {
      botWindow.setPosition(args.x, args.y);
    }
  });
  ipcMain.handle(IPC_CHANNELS.BOT_TOGGLE, async () => {
    const visible = botWindow ? !botWindow.isVisible() : true;
    if (botWindow) {
      visible ? botWindow.show() : botWindow.hide();
    } else {
      createBotWindow();
    }
    return { visible };
  });

  // Overlay
  ipcMain.handle(IPC_CHANNELS.OVERLAY_OPEN, async (_event, args) => {
    openOverlay(args?.mode ?? 'markup');
  });
  ipcMain.handle(IPC_CHANNELS.OVERLAY_CLOSE, async () => {
    overlayWindow?.close();
  });

  // Screen capture via native bridge
  ipcMain.handle(IPC_CHANNELS.CAPTURE_CURRENT, async (_event, args) => {
    return NativeBridge.captureScreen(args?.displayId);
  });
  ipcMain.handle(IPC_CHANNELS.CAPTURE_WINDOW, async (_event, args) => {
    return NativeBridge.captureWindow(args.windowId);
  });
  ipcMain.handle(IPC_CHANNELS.CAPTURE_REGION, async (_event, args) => {
    return NativeBridge.captureRegion(args.rect, args?.displayId);
  });
  ipcMain.handle(IPC_CHANNELS.LIST_WINDOWS, async () => {
    return NativeBridge.listWindows();
  });
  ipcMain.handle(IPC_CHANNELS.A11Y_TREE, async (_event, args) => {
    return NativeBridge.getAccessibilityTree(args?.windowId, args?.maxDepth);
  });

  // Chat — M6: multi-agent routing via CopilotGraph
  ipcMain.handle(IPC_CHANNELS.CHAT_SEND, async (_event, args) => {
    log.info('chat send:', args.text, 'screenAttached:', args.screenAttached);

    if (!copilotGraph) {
      await initCopilotGraph(currentSettings);
    }
    const graph = copilotGraph!;

    const streamId = `stream_${Date.now()}`;

    // Capture screen if screenAttached
    let screenContext: CaptureResult | undefined;
    if (args.screenAttached) {
      const capture = NativeBridge.captureScreen(args.displayId);
      if (capture.png) {
        screenContext = capture;
      }
    }

    // Run the multi-agent graph
    let graphResult: any;
    try {
      graphResult = await graph.run(args.text, {
        screenContext,
        threadId: `thread_${streamId}`,
        onApproval: async (request) => {
          // Send approval request to renderer
          const mainWindow = BrowserWindow.getAllWindows().find(
            (w) => !w.isDestroyed() && w.webContents,
          );
          if (mainWindow) {
            mainWindow.webContents.send(IPC_CHANNELS.APPROVAL_REQUEST, {
              id: request.id,
              tool: request.tool,
              args: request.args,
              reason: request.reason,
              screenshot: request.screenshot,
              targetNode: request.targetNode,
              ts: Date.now(),
            });
          }
          // The interrupt will pause execution; renderer resolves via APPROVAL_RESOLVE
          return new Promise<boolean>((resolve) => {
            // We don't resolve here; the renderer sends APPROVAL_RESOLVE which calls graph.resume()
            // This promise is never resolved directly — execution resumes via resume()
            // eslint-disable-next-line no-empty
          });
        },
      });
    } catch (err) {
      log.error('CopilotGraph run failed:', err);
      return {
        streamId,
        error: (err as Error).message || 'Agent graph failed.',
      };
    }

    // Check for interrupt (pending approval)
    if (graphResult.interrupt) {
      pendingThreads.set(graphResult.pendingApproval.id, `thread_${streamId}`);
      return {
        streamId,
        interrupt: true,
        pendingApproval: graphResult.pendingApproval,
      };
    }

    // Stream messages back to renderer
    (async () => {
      try {
        // Yield so the invoke response with streamId reaches the renderer first.
        await new Promise((r) => setTimeout(r, 0));
        for (const msg of graphResult.messages ?? []) {
          if (msg.role === 'assistant') {
            mainWindow?.webContents.send(IPC_CHANNELS.CHAT_STREAM, {
              streamId,
              type: 'text-delta',
              text: msg.content,
            });
            // Small delay between messages for readability
            await new Promise((r) => setTimeout(r, 50));
          }
        }
        mainWindow?.webContents.send(IPC_CHANNELS.CHAT_STREAM, {
          streamId,
          type: 'done',
        });
      } catch (err) {
        log.error('Chat stream failed:', err);
        mainWindow?.webContents.send(IPC_CHANNELS.CHAT_STREAM, {
          streamId,
          type: 'error',
          error: (err as Error).message,
        });
      }
    })();

    return {
      streamId,
      model: 'multi-agent',
    };
  });
  ipcMain.handle(IPC_CHANNELS.CHAT_CLEAR, async () => {
    return undefined;
  });

  // ---------------------------------------------------------------------------
  // ComputerOperator — approval-gated input tools (M4)
  // ---------------------------------------------------------------------------

  async function runInputTool(
    toolId: string,
    fn: () => Promise<void>,
    opts: { captureBefore?: boolean; focusedElement?: AxNode | null },
  ) {
    if (isHalted()) {
      throw new Error('Agents halted by panic kill');
    }

    const risk = toolRisk(toolId);
    const gated = risk !== 'read' && requiresApproval(toolId, false);

    // Capture before screenshot + focused element for audit/approval context
    let beforePng: string | undefined;
    let axNode: AxNode | null = null;
    if (opts.captureBefore || gated) {
      try {
        const cap = NativeBridge.captureScreen();
        beforePng = cap.png;
      } catch (err) {
        log.warn('Failed to capture before screenshot:', err);
      }
      try {
        axNode = NativeBridge.getFocusedElement();
      } catch (err) {
        log.warn('Failed to get focused element:', err);
      }
    }

    // Request approval if gated
    if (gated) {
      const approved = await requestApproval(
        toolId,
        {},
        `ComputerOperator: ${toolRisk(toolId) ?? 'write'} action — ${toolId}`,
        beforePng,
        axNode,
      );
      if (!approved) {
        // Audit the rejection
        try {
          const db = getDB();
          const id = db.auditStart({ agent: 'ComputerOperator', tool: toolId, args: '{}' });
          db.auditEnd(id, 'rejected by user', 0);
        } catch (err) {
          log.warn('Failed to audit rejected action:', err);
        }
        throw new Error(`Action ${toolId} rejected by user`);
      }
    }

    // Execute via native bridge
    await fn();

    // Audit success
    try {
      const db = getDB();
      const id = db.auditStart({ agent: 'ComputerOperator', tool: toolId, args: '{}', before_png: beforePng });
      try {
        const cap = NativeBridge.captureScreen();
        db.auditEnd(id, 'ok', 1, cap.png);
      } catch (err) {
        db.auditEnd(id, 'ok', 1, undefined);
      }
    } catch (err) {
      log.warn('Failed to audit action:', err);
    }
  }

  ipcMain.handle(IPC_CHANNELS.INPUT_MOVE_MOUSE, async (_event, args) => {
    await runInputTool('move_mouse', () => NativeBridge.moveMouse(args.x, args.y), {
      captureBefore: false,
    });
    return undefined;
  });
  ipcMain.handle(IPC_CHANNELS.INPUT_CLICK, async (_event, args) => {
    await runInputTool('click', () => NativeBridge.click(args.x, args.y, args.button ?? 'left', args.count ?? 1), {
      captureBefore: true,
    });
    return undefined;
  });
  ipcMain.handle(IPC_CHANNELS.INPUT_TYPE_TEXT, async (_event, args) => {
    await runInputTool('type', () => NativeBridge.typeText(args.text), { captureBefore: true });
    return undefined;
  });
  ipcMain.handle(IPC_CHANNELS.INPUT_PRESS_KEY, async (_event, args) => {
    await runInputTool('press_key', () => NativeBridge.pressKey(args.key, args.modifiers), {
      captureBefore: true,
    });
    return undefined;
  });
  ipcMain.handle(IPC_CHANNELS.INPUT_SCROLL, async (_event, args) => {
    await runInputTool('scroll', () => NativeBridge.scroll(args.dx, args.dy), {
      captureBefore: true,
    });
    return undefined;
  });

  // Voice (M5 — whisper.cpp STT + kokoro-js TTS)
  ipcMain.handle(IPC_CHANNELS.VOICE_START, async () => {
    if (isHalted()) {
      log.warn('Voice start blocked: agents halted');
      return { error: 'Agents halted by panic kill' };
    }
    if (getIsListening()) return { ok: true };
    setVoiceListening(true);
    sendVoiceState({ listening: true });
    log.info('Voice listening started');
    return { ok: true };
  });
  ipcMain.handle(IPC_CHANNELS.VOICE_STOP, async () => {
    if (!getIsListening()) return { ok: true };
    setVoiceListening(false);
    sendVoiceState({ listening: false });
    log.info('Voice listening stopped');
    return { ok: true };
  });
  ipcMain.handle(IPC_CHANNELS.VOICE_STT, async (_event, args) => {
    if (isHalted()) {
      return { error: 'Agents halted by panic kill' };
    }
    try {
      const { audioBase64, mimeType = 'audio/webm' } = args as {
        audioBase64: string;
        mimeType?: string;
      };
      const buffer = Buffer.from(audioBase64, 'base64');
      const blob = new Blob([buffer], { type: mimeType });
      const text = await transcribeAudio(blob);
      log.info('STT result:', text);
      return { text };
    } catch (err) {
      log.error('STT failed:', err);
      return { error: (err as Error).message };
    }
  });
  ipcMain.handle(IPC_CHANNELS.VOICE_STATUS, async () => {
    return {
      sttReady: whisperReady,
      sttLoading: whisperLoading,
      ttsAvailable: true,
    };
  });

  // Approvals
  ipcMain.handle(IPC_CHANNELS.APPROVAL_RESOLVE, async (_event, args) => {
    resolveApprovalFn(args.id, args.approved);
    const threadId = pendingThreads.get(args.id);
    if (threadId && copilotGraph) {
      try {
        const result = await copilotGraph.resume(threadId, {
          approved: args.approved,
          reason: args.approved ? 'User approved' : 'User rejected',
        });
        // Stream resumed messages
        const mainWindow = BrowserWindow.getAllWindows().find(
          (w) => !w.isDestroyed() && w.webContents,
        );
        if (mainWindow) {
          for (const msg of result.messages ?? []) {
            if (msg.role === 'assistant') {
              mainWindow.webContents.send(IPC_CHANNELS.CHAT_STREAM, {
                streamId: `resumed_${Date.now()}`,
                type: 'text-delta',
                text: msg.content,
              });
            }
          }
          mainWindow.webContents.send(IPC_CHANNELS.CHAT_STREAM, {
            streamId: `resumed_${Date.now()}`,
            type: 'done',
          });
        }
      } catch (err) {
        log.error('Graph resume failed:', err);
      }
      pendingThreads.delete(args.id);
    }
    return undefined;
  });

  // Settings / models
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, async () => {
    return currentSettings;
  });
  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, async (_event, patch) => {
    currentSettings = { ...currentSettings, ...patch };
    saveSettings(currentSettings);
    await initScreenAnalyst(currentSettings);
    await initModelGateway(currentSettings);
    log.info('settings updated, ScreenAnalyst + ModelGateway re-initialized');
    return currentSettings;
  });
  ipcMain.handle(IPC_CHANNELS.MODELS_LIST, async () => {
    return currentSettings.localModelsDir ? loadLocalModels(currentSettings.localModelsDir) : [];
  });
  ipcMain.handle(IPC_CHANNELS.MODELS_PICK_DIR, async () => {
    const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Select local GGUF models folder',
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { path: null };
    }
    const dir = result.filePaths[0];
    currentSettings.localModelsDir = dir;
    saveSettings(currentSettings);
    await initScreenAnalyst(currentSettings);
    await initModelGateway(currentSettings);
    return { path: dir };
  });
  ipcMain.handle(IPC_CHANNELS.MODELS_STATUS, async () => {
    const router = buildModelRouter(currentSettings);
    const roles = ['chat', 'screen', 'code', 'research'];
    const out: Array<{ role: string; providerId: string; modelId: string; kind: 'cloud' | 'local'; ready: boolean; reason: string }> = [];
    for (const role of roles) {
      const route = router.route(role);
      if (!route) continue;
      let ready = false;
      let reason = route.reason;
      if (route.kind === 'local') {
        const fs = require('fs');
        ready = fs.existsSync(route.modelId);
        reason = ready ? 'local model ready' : 'local model file missing';
      } else {
        try {
          const key = await getCloudKey(route.providerId);
          ready = !!key;
          reason = ready ? 'cloud key configured' : 'no cloud key configured';
        } catch {
          ready = false;
          reason = 'key check failed';
        }
      }
      out.push({ role, providerId: route.providerId, modelId: route.modelId, kind: route.kind, ready, reason });
    }
    return out;
  });
  ipcMain.handle(IPC_CHANNELS.MODELS_ACTIVE, async () => {
    return undefined;
  });

  // Cloud API keys
  ipcMain.handle(IPC_CHANNELS.CLOUD_KEY_SET, async (_event, args) => {
    await setCloudKey(args.provider, args.key);
    // Mark as configured in settings is done via SETTINGS_UPDATE from renderer
    return undefined;
  });
  ipcMain.handle(IPC_CHANNELS.CLOUD_KEY_GET, async (_event, args) => {
    const key = await getCloudKey(args.provider);
    return { key };
  });
  ipcMain.handle(IPC_CHANNELS.CLOUD_KEY_REMOVE, async (_event, args) => {
    await deleteCloudKey(args.provider);
    return undefined;
  });
  ipcMain.handle(IPC_CHANNELS.CLOUD_KEYS_LIST, async () => {
    const results: Array<{ provider: string; configured: boolean }> = [];
    for (const p of CLOUD_PROVIDERS) {
      try {
        const key = await keytar.getPassword(SERVICE, p.id);
        results.push({ provider: p.id, configured: !!key });
      } catch {
        results.push({ provider: p.id, configured: false });
      }
    }
    return results;
  });

  // Realtime voice API keys (M7)
  ipcMain.handle(IPC_CHANNELS.REALTIME_CONFIG_GET, async (_event, args) => {
    const key = await getCloudKey(args.provider);
    return { key };
  });
  ipcMain.handle(IPC_CHANNELS.REALTIME_CONFIG_SET, async (_event, args) => {
    await setCloudKey(args.provider, args.apiKey);
    return undefined;
  });

  // Panic
  ipcMain.handle(IPC_CHANNELS.PANIC_KILL, async () => {
    panicKill();
    return { stopped: true };
  });

  // Auto-update
  ipcMain.handle(IPC_CHANNELS.UPDATE_CHECK, async () => {
    void checkForUpdates();
    return null;
  });

  // Renderer crash reporting
  ipcMain.on('renderer:error', (_event, err) => {
    log.error(`Renderer error: ${err.message} at ${err.filename}:${err.lineno}:${err.colno}`);
  });
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

app.whenReady().then(() => {
  createTray();
  createMainWindow();
  createBotWindow();
  registerIpc();
  registerHotkeys();
  void initScreenAnalyst(currentSettings);
  void initModelGateway(currentSettings);
  void initCopilotGraph(currentSettings);
  void checkForUpdates();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  // Keep app running in tray on all platforms
});

app.on('before-quit', () => {
  globalShortcut.unregisterAll();
});

export { createOverlayWindow, openOverlay };
