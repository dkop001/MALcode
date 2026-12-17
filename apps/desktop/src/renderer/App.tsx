import React, { useEffect, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { BotWidget } from './components/BotWidget';
import { ChatPanel } from './components/ChatPanel';
import { MarkupOverlay } from './components/MarkupOverlay';
import { SettingsPanel } from './components/SettingsPanel';
import { ErrorBoundary } from './components/ErrorBoundary';

export default function App() {
  const { view, setOverlayOpen, overlayMode } = useAppStore();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const hash = window.location.hash.replace('#', '') as 'bot' | 'overlay' | 'main' | '';
    if (hash === 'overlay') {
      setOverlayOpen(true, 'markup');
    }
  }, []);

  const hash = window.location.hash.replace('#', '');

  if (hash === 'bot') {
    return <BotWidget />;
  }
  if (hash === 'overlay') {
    return <MarkupOverlay />;
  }

  return (
    <ErrorBoundary fallback={<div className="flex flex-col items-center justify-center h-full p-4 text-slate-300 bg-slate-900">
      <h2 className="text-lg font-medium mb-2">Copilot renderer error</h2>
      <p className="text-sm text-slate-400 mb-4">Check the main process log for details.</p>
    </div>}>
      {view === 'settings' ? <SettingsPanel /> : <ChatPanel />}
    </ErrorBoundary>
  );
}
