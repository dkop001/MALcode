/**
 * Persisted settings store for the copilot desktop app.
 *
 * Settings are saved to JSON in the Electron userData directory and validated
 * against the shared SettingsSchema on every read. Atomic-ish write (write to
 * .tmp then rename) so a crash mid-write doesn't corrupt the file.
 */

import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { SettingsSchema, type Settings } from '@copilot/shared';

const FILENAME = 'settings.json';

function userDataDir(): string {
  return app.getPath('userData');
}

function settingsPath(): string {
  return path.join(userDataDir(), FILENAME);
}

/** Deep-merge a patch over defaults, then validate. Returns a valid Settings. */
export function loadSettings(): Settings {
  const defaults = { ...require('@copilot/shared').DEFAULT_SETTINGS } as Settings;
  let raw: unknown = defaults;

  try {
    const p = settingsPath();
    if (fs.existsSync(p)) {
      raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    }
  } catch (err) {
    // Corrupt settings file — fall back to defaults, don't crash the app.
    // eslint-disable-next-line no-console
    console.warn('Failed to read settings, using defaults:', err);
    raw = defaults;
  }

  const parsed = SettingsSchema.safeParse(raw);
  if (!parsed.success) {
    // eslint-disable-next-line no-console
    console.warn('Settings validation failed, merging with defaults:', parsed.error.flatten());
    // Merge validated fields over defaults
    const merged = { ...defaults, ...raw };
    const reparsed = SettingsSchema.safeParse(merged);
    if (!reparsed.success) return defaults;
    return reparsed.data;
  }

  return parsed.data;
}

export function saveSettings(settings: Settings): void {
  try {
    const p = settingsPath();
    const tmp = p + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8');
    fs.renameSync(tmp, p);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Failed to save settings:', err);
  }
}
