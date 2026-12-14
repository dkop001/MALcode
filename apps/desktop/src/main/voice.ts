/**
 * Voice service — M5: local STT (whisper.cpp via @xenova/transformers).
 *
 * Provides whisper-tiny.en speech-to-text running in the main process.
 * IPC handlers live in main/index.ts; this module exports the STT logic
 * and voice state getters/setters used by those handlers.
 */

import log from 'electron-log';
import { IPC_CHANNELS, type VoiceState } from '@copilot/shared';

let isListening = false;

export function getIsListening(): boolean {
  return isListening;
}

export function setVoiceListening(val: boolean) {
  isListening = val;
}

// ---------------------------------------------------------------------------
// Whisper.cpp STT (lazy-loaded)
// ---------------------------------------------------------------------------

let whisperModel: any = null;
let whisperReady = false;
let whisperLoading = false;

async function ensureWhisper() {
  if (whisperReady) return whisperModel;
  if (whisperLoading) {
    // Wait for in-flight load
    while (whisperLoading && !whisperReady) {
      await new Promise((r) => setTimeout(r, 100));
    }
    return whisperModel;
  }
  whisperLoading = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { pipeline } = require('@xenova/transformers');
    whisperModel = await pipeline(
      'automatic-speech-recognition',
      'Xenova/whisper-tiny.en',
    );
    whisperReady = true;
    log.info('Whisper STT model loaded');
    return whisperModel;
  } catch (err) {
    log.error('Failed to load Whisper model:', err);
    throw err;
  } finally {
    whisperLoading = false;
  }
}

export async function transcribeAudio(audioBlob: Blob): Promise<string> {
  const recognizer = await ensureWhisper();
  const arrayBuffer = await audioBlob.arrayBuffer();
  const output: any = await recognizer(arrayBuffer, {
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: false,
  });
  return output.text ?? output.transcription ?? '';
}

export function sendVoiceState(override: Partial<VoiceState>) {
  const { BrowserWindow } = require('electron');
  const state: VoiceState = {
    listening: isListening,
    speaking: false,
    ...override,
  };
  const mainWindow = BrowserWindow.getAllWindows().find(
    (w) => !w.isDestroyed() && w.webContents,
  );
  if (mainWindow) {
    mainWindow.webContents.send(IPC_CHANNELS.VOICE_STATE, state);
  }
}

export { whisperReady, whisperLoading };
