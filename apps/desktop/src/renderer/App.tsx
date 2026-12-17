import React, { useEffect } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { BotWidget } from './components/BotWidget';
import { ChatPanel } from './components/ChatPanel';
import { MarkupOverlay } from './components/MarkupOverlay';
import { SettingsPanel } from './components/SettingsPanel';

export default function App() {
  const { view, setOverlayOpen, overlayMode } = useAppStore();

  useEffect(() => {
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

  return view === 'settings' ? <SettingsPanel /> : <ChatPanel />;
}
