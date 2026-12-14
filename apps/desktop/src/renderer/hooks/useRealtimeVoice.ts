/**
 * useRealtimeVoice — M7 full-duplex voice hook.
 *
 * Connects to OpenAI Realtime (WebRTC) or Gemini Live (WebSocket)
 * using API keys from the OS keychain. Provides full-duplex voice
 * with VAD-based barge-in.
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { api } from '@/lib/api';
import type { RealtimeConfig, RealtimeEvent } from '@/realtime-voice';
import { RealtimeVoice } from '@/realtime-voice';

export function useRealtimeVoice() {
  const [isConnected, setIsConnected] = useState(false);
  const [provider, setProvider] = useState<'openai' | 'gemini' | null>(null);
  const [modelSpeaking, setModelSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bargeInEnabled, setBargeInEnabled] = useState(true);

  const realtimeRef = useRef<RealtimeVoice | null>(null);

  // Check for stored API keys on mount
  useEffect(() => {
    const checkKeys = async () => {
      try {
        const oa = await api.getRealtimeConfig('openai');
        const gm = await api.getRealtimeConfig('gemini');
        // Just checking availability; keys are in keychain
      } catch (err) {
        console.warn('Failed to check realtime keys:', err);
      }
    };
    checkKeys();
  }, []);

  const connect = useCallback(
    async (prov: 'openai' | 'gemini') => {
      try {
        const res = await api.getRealtimeConfig(prov);
        if (!res.apiKey) {
          setError(`No API key configured for ${prov}. Add it in Settings.`);
          return;
        }

        const config: RealtimeConfig = {
          provider: prov,
          apiKey: res.apiKey,
          model: prov === 'openai' ? 'gpt-4o-realtime-preview-2024-10-01' : 'models/gemini-2.0-flash-exp',
          voice: prov === 'openai' ? 'alloy' : 'Puck',
          systemInstruction:
            'You are a helpful desktop copilot. Keep responses concise and natural for voice conversation.',
          bargeIn: bargeInEnabled,
        };

        realtimeRef.current = new RealtimeVoice({
          onEvent: (e: RealtimeEvent) => {
            switch (e.type) {
              case 'connected':
                setIsConnected(true);
                setProvider(prov);
                setError(null);
                break;
              case 'disconnected':
                setIsConnected(false);
                setProvider(null);
                break;
              case 'error':
                setError(e.error);
                setIsConnected(false);
                break;
              case 'model-speak-start':
                setModelSpeaking(true);
                break;
              case 'model-speak-stop':
                setModelSpeaking(false);
                break;
              case 'barge-in':
                setModelSpeaking(false);
                break;
            }
          },
        });

        await realtimeRef.current.start(config);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setIsConnected(false);
      }
    },
    [bargeInEnabled],
  );

  const disconnect = useCallback(() => {
    realtimeRef.current?.stop();
    setIsConnected(false);
    setProvider(null);
    setError(null);
  }, []);

  const toggleMute = useCallback(() => {
    realtimeRef.current?.mute(!realtimeRef.current?.muted);
  }, []);

  return {
    isConnected,
    provider,
    modelSpeaking,
    error,
    bargeInEnabled,
    setBargeInEnabled,
    connect,
    disconnect,
    toggleMute,
  };
}
