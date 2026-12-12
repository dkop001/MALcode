import React, { useEffect, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { BotWidget } from './components/BotWidget';
import { ChatPanel } from './components/ChatPanel';
import { MarkupOverlay } from './components/MarkupOverlay';
import { SettingsPanel } from './components/SettingsPanel';

export default function App() {
  const { view, setOverlayOpen, overlayMode } = useAppStore();
  const [mounted, setMounted] = useState(false);

  // Deep-link hash decides which chrome this window is:
  //   #bot      -> bot widget window (renders only the floating icon)
  //   #overlay  -> full-screen markup overlay
  //   #main / ''-> main chat window (settings shown inline via view)
  useEffect(() => {
    setMounted(true);
    const hash = window.location.hash.replace('#', '') as 'bot' | 'overlay' | 'main' | '';
    if (hash === 'overlay') {
      setOverlayOpen(true, 'markup');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hash = window.location.hash.replace('#', '');

  if (hash === 'bot') {
    return <BotWidget />;
  }
  if (hash === 'overlay') {
    return <MarkupOverlay />;
  }

  // Main window: route by store view
  if (view === 'settings') {
    return <SettingsPanel />;
  }
  return <ChatPanel />;
}
