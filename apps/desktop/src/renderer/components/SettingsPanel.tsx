import React, { useEffect, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { api } from '@/lib/api';
import type { CloudKeyEntry } from '@copilot/shared';

export function SettingsPanel() {
  const { settings, setSettings, setView } = useAppStore();
  const [providers, setProviders] = useState<Array<{ id: string; name: string; configured: boolean }>>([]);
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [localModelsDir, setLocalModelsDir] = useState('');
  const [privacyMode, setPrivacyMode] = useState(false);
  const [status, setStatus] = useState<{ provider: string; message: string } | null>(null);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      const s = await api.getSettings();
      setSettings(s);
      setLocalModelsDir(s.localModelsDir || '');
      setPrivacyMode(!!s.privacyMode);

      const keyStatus = await api.listCloudKeys();
      setProviders(
        keyStatus.map((k: CloudKeyEntry) => ({
          id: k.provider,
          name: k.provider.charAt(0).toUpperCase() + k.provider.slice(1),
          configured: k.configured,
        }))
      );
    } catch (err) {
      setStatus({ provider: 'system', message: `Failed to load settings: ${(err as Error).message}` });
    }
  };

  const setKey = async (provider: string) => {
    const key = keys[provider];
    if (!key) {
      setStatus({ provider, message: 'Please enter a key' });
      return;
    }
    try {
      await api.setCloudKey(provider, key);
      setStatus({ provider, message: 'Key saved to keychain' });
      const updated = await api.listCloudKeys();
      setProviders(
        updated.map((k: CloudKeyEntry) => ({
          id: k.provider,
          name: k.provider.charAt(0).toUpperCase() + k.provider.slice(1),
          configured: k.configured,
        }))
      );
    } catch (err) {
      setStatus({ provider, message: `Failed: ${(err as Error).message}` });
    }
  };

  const removeKey = async (provider: string) => {
    try {
      await api.removeCloudKey(provider);
      setKeys((prev) => { const next = { ...prev }; delete next[provider]; return next; });
      setStatus({ provider, message: 'Key removed' });
      const updated = await api.listCloudKeys();
      setProviders(
        updated.map((k: CloudKeyEntry) => ({
          id: k.provider,
          name: k.provider.charAt(0).toUpperCase() + k.provider.slice(1),
          configured: k.configured,
        }))
      );
    } catch (err) {
      setStatus({ provider, message: `Failed: ${(err as Error).message}` });
    }
  };

  const saveSettings = async () => {
    try {
      const updated = await api.updateSettings({
        localModelsDir,
        privacyMode,
      });
      setSettings(updated);
      setStatus({ provider: 'system', message: 'Settings saved' });
    } catch (err) {
      setStatus({ provider: 'system', message: `Failed: ${(err as Error).message}` });
    }
  };

  const back = () => setView('chat');

  return (
    <div className="flex flex-col h-full w-full max-w-4xl mx-auto p-6">
      <div className="flex items-center justify-between mb-6">
        <button
          onClick={back}
          className="p-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
        >
          ← Back
        </button>
        <h1 className="text-xl font-semibold text-indigo-300">Settings</h1>
      </div>

      <div className="space-y-6">
        {/* Model mode */}
        <div className="bg-slate-800 border border-slate-700 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-300 mb-3 uppercase tracking-wider">Model mode</h2>
          <div className="flex items-center gap-3">
            <input
              id="privacy"
              type="checkbox"
              checked={privacyMode}
              onChange={(e) => setPrivacyMode(e.target.checked)}
              className="rounded bg-slate-700 border-slate-600 text-indigo-600 focus:ring-indigo-500"
            />
            <label htmlFor="privacy" className="text-slate-200 text-sm">
              Privacy mode (local models only, no cloud)
            </label>
          </div>
          {privacyMode && (
            <p className="text-xs text-slate-400 mt-2">
              All AI tasks will run on local GGUF models. Cloud providers are disabled.
            </p>
          )}
        </div>

        {/* Local models */}
        <div className="bg-slate-800 border border-slate-700 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-300 mb-3 uppercase tracking-wider">Local models (GGUF)</h2>
          <div className="flex gap-3 mb-3">
            <input
              type="text"
              value={localModelsDir}
              onChange={(e) => setLocalModelsDir(e.target.value)}
              placeholder="Path to folder with .gguf files"
              className="flex-1 bg-slate-900 border border-slate-600 rounded px-3 py-2 text-sm text-slate-200 focus:ring-2 focus:ring-indigo-500"
            />
            <button
              onClick={saveSettings}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 rounded text-sm text-white"
            >
              Save
            </button>
          </div>
          <p className="text-xs text-slate-400">
            Drop .gguf files (and optional .mmproj for vision) into this folder. Vision models are
            auto-detected for screen Q&A.
          </p>
        </div>

        {/* Cloud API keys */}
        <div className="bg-slate-800 border border-slate-700 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-300 mb-3 uppercase tracking-wider">Cloud API keys</h2>
          <p className="text-xs text-slate-400 mb-4">
            Keys are stored in your OS keychain (Windows Credential Manager / macOS Keychain / Linux Secret Service).
          </p>
          <div className="space-y-3">
            {providers.map((p) => (
              <div key={p.id} className="flex items-center gap-3 bg-slate-900/50 rounded p-3 border border-slate-700/50">
                <div className="flex-1">
                  <div className="text-sm text-slate-200 font-medium">{p.name}</div>
                  <div className={`text-xs mt-1 ${p.configured ? 'text-emerald-400' : 'text-slate-500'}`}>
                    {p.configured ? 'Configured' : 'Not configured'}
                  </div>
                </div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={keys[p.id] || ''}
                    onChange={(e) => setKeys((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    placeholder="sk-…"
                    className="flex-1 bg-slate-900 border border-slate-600 rounded px-3 py-2 text-sm text-slate-200 focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    onClick={() => setKey(p.id)}
                    disabled={!keys[p.id]}
                    className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded text-sm text-white"
                  >
                    Save
                  </button>
                  <button
                    onClick={() => removeKey(p.id)}
                    disabled={!p.configured}
                    className="px-3 py-2 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 rounded text-sm text-slate-300"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Status */}
        {status && (
          <div
            className={`p-3 rounded text-xs ${status.message.includes('Failed') || status.message.includes('Failed') ? 'bg-red-900/20 text-red-400 border border-red-500/30' : 'bg-emerald-900/20 text-emerald-400 border border-emerald-500/30'}`}
          >
            [{status.provider}] {status.message}
          </div>
        )}
      </div>
    </div>
  );
}
