export * from './ipc';
export * from './schema';
import type { Settings } from './schema';

export const PLATFORM = (() => {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  if (process.platform === 'linux') return 'linux';
  return 'unknown';
})();

export const MOD = process.platform === 'darwin' ? 'Command' : 'Control';

export const DEFAULT_HOTKEYS = {
  global: `${MOD}+Alt+Space`,
  markup: `${MOD}+Alt+A`,
  voice: `${MOD}+Alt+V`,
  panic: `${MOD}+Alt+Esc`,
} as const;

export const DEFAULT_SETTINGS: Settings = {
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

export const TOOL_RISK = {
  READ: 'read',
  WRITE: 'write',
  DESTRUCTIVE: 'destructive',
} as const;

export type ToolRisk = (typeof TOOL_RISK)[keyof typeof TOOL_RISK];
