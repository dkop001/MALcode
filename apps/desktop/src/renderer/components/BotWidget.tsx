import React, { useEffect, useRef, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { api } from '@/lib/api';

export function BotWidget() {
  const { isBotVisible, setBotVisible, view, setView } = useAppStore();
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const startRef = useRef({ x: 0, y: 0, left: 0, top: 0 });

  useEffect(() => {
    api.toggleBot().then(({ visible }) => setBotVisible(visible));
  }, []);

  const onMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setDragging(true);
    startRef.current = { x: e.clientX, y: e.clientY, left: pos.x, top: pos.y };
  };

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragging) return;
      const dx = e.clientX - startRef.current.x;
      const dy = e.clientY - startRef.current.y;
      setPos({ x: startRef.current.left + dx, y: startRef.current.top + dy });
    };
    const onUp = () => {
      setDragging(false);
      api.setBotPosition({ x: pos.x, y: pos.y });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging, pos]);

  if (!isBotVisible) return null;

  return (
    <div
      className="fixed bottom-6 right-6 z-50 w-14 h-14 rounded-full bg-indigo-600 shadow-2xl border border-indigo-400/30 backdrop-blur-sm flex items-center justify-center cursor-pointer select-none"
      style={{ left: pos.x, top: pos.y }}
      onMouseDown={onMouseDown}
      onClick={() => {
        setView(view === 'chat' ? null : 'chat');
      }}
    >
      <div className="bot-draggable w-6 h-6 rounded-full bg-white/20 flex items-center justify-center border border-white/10"></div>
      <div className="absolute -top-2 -right-2 w-3 h-3 rounded-full bg-emerald-400 animate-pulse border border-slate-900" />
      <span className="bot-no-drag absolute -bottom-8 left-1/2 -translate-x-1/2 px-2 py-1 rounded bg-slate-800 text-xs text-slate-300 border border-slate-700 whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity group">
        Copilot
      </span>
    </div>
  );
}
