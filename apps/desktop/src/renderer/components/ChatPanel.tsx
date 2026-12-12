import React, { useEffect, useRef, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { api } from '@/lib/api';
import { ApprovalDialog } from './ApprovalDialog';

export function ChatPanel() {
  const { messages, isTyping, streamId, setMessages, addMessage, setStreamId, setTyping, pendingApproval, resolveApproval, clearChat, voiceState, setListening, setView } = useAppStore();
  const [input, setInput] = useState('');
  const [attachedScreen, setAttachedScreen] = useState(false);
  const [streamingModel, setStreamingModel] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeStreamId = useRef<string | null>(null);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, streamId]);

  // Subscribe to stream deltas from main process
  useEffect(() => {
    const unsubscribe = api.onChatChunk((chunk) => {
      if (chunk.streamId !== activeStreamId.current) return;

      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (chunk.type === 'text-delta' && chunk.text) {
          if (last && last.role === 'assistant' && last.streamId === chunk.streamId) {
            // Append delta to existing assistant message
            const updated = { ...last, content: (last.content ?? '') + chunk.text };
            return [...prev.slice(0, -1), updated];
          }
          // Create new assistant message
          return [
            ...prev,
            { id: `a_${Date.now()}`, role: 'assistant' as const, content: chunk.text, ts: Date.now(), streamId: chunk.streamId },
          ];
        }
        if (chunk.type === 'done') {
          setTyping(false);
          activeStreamId.current = null;
          setStreamingModel(null);
          return prev;
        }
        if (chunk.type === 'error') {
          setTyping(false);
          activeStreamId.current = null;
          setStreamingModel(null);
          return [...prev, { id: `e_${Date.now()}`, role: 'assistant' as const, content: `Error: ${chunk.error}`, ts: Date.now() }];
        }
        return prev;
      });
    });
    return unsubscribe;
  }, []);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    const userMsg = { id: `u_${Date.now()}`, role: 'user' as const, content: text, ts: Date.now() };
    addMessage(userMsg);
    setInput('');
    const streamId = `s_${Date.now()}`;
    setStreamId(streamId);
    setTyping(true);

    try {
      const res = await api.sendMessage(text, { screenAttached: attachedScreen });
      if (res.error) {
        addMessage({ id: `e_${Date.now()}`, role: 'assistant', content: res.error, ts: Date.now() });
        setTyping(false);
      } else {
        // Start streaming: create empty assistant message, deltas arrive via onChatChunk
        activeStreamId.current = res.streamId;
        setStreamingModel(res.model ? `${res.model.kind}:${res.model.modelId}` : null);
        addMessage({ id: `a_${Date.now()}`, role: 'assistant' as const, content: '', ts: Date.now(), streamId: res.streamId });
      }
    } catch (err) {
      addMessage({ id: `e_${Date.now()}`, role: 'assistant', content: `Error: ${(err as Error).message}`, ts: Date.now() });
      setTyping(false);
    } finally {
      setTyping(true);
    }
  };

  const modelBadge = streamingModel ? (
    <span className="text-[10px] px-2 py-0.5 rounded bg-slate-700 text-slate-300 mt-1 inline-block">
      {streamingModel}
    </span>
  ) : null;

  const handleMarkup = async () => {
    await api.openOverlay('markup');
  };

  const handleCapture = async () => {
    try {
      const cap = await api.captureCurrentDisplay();
      setAttachedScreen(true);
      addMessage({
        id: `cap_${Date.now()}`,
        role: 'user',
        content: `[Screen captured — ${cap.width}x${cap.height}]`,
        ts: Date.now(),
      });
    } catch (err) {
      console.error('capture failed', err);
    }
  };

  const toggleVoice = async () => {
    if (voiceState.listening) {
      await api.stopListening();
      setListening(false);
    } else {
      await api.startListening();
      setListening(true);
    }
  };

  return (
    <div className="flex flex-col h-full w-full max-w-4xl mx-auto p-6">
      <div className="flex flex-col h-full">
        {/* header */}
        <div className="flex items-center justify-between mb-4">
          <h1 className="text-xl font-semibold text-indigo-300 flex items-center gap-2">
            <div className="w-6 h-6 rounded-full bg-indigo-500 flex items-center justify-center text-[10px]">C</div>
            Copilot
          </h1>
          <div className="flex items-center gap-3">
            <button
              onClick={handleCapture}
              className="p-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
              title="Capture screen"
            >
              📷
            </button>
            <button
              onClick={handleMarkup}
              className="p-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
              title="Markup screen"
            >
              ⬜
            </button>
            <button
              onClick={toggleVoice}
              className={`p-2 rounded ${voiceState.listening ? 'bg-red-500/20 text-red-400 border border-red-500/30' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'} transition`}
              title="Voice"
            >
              🎙️
            </button>
            <button
              onClick={() => clearChat()}
              className="p-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 transition"
              title="Clear chat"
            >
              🗑️
            </button>
            <button
              onClick={() => setView('settings')}
              className="p-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
              title="Settings"
            >
              ⚙️
            </button>
          </div>
        </div>

        {/* messages */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto hide-scrollbar space-y-4 pr-2 mb-4">
          {messages.map((m) => (
            <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[80%] rounded-lg p-3 break-words text-sm ${
                  m.role === 'user'
                    ? 'bg-indigo-600 text-white rounded-tr-none'
                    : 'bg-slate-800 text-slate-200 rounded-tl-none border border-slate-700'
                } ${m.role === 'tool' ? 'opacity-70 italic' : ''}`}
              >
                {m.content}
                {m.agent && <span className="text-xs block text-slate-500 mt-1">• {m.agent}</span>}
                {m.streamId === activeStreamId.current && modelBadge}
              </div>
            </div>
          ))}
          {isTyping && (
            <div className="flex justify-start">
              <div className="bg-slate-800 rounded-lg p-3 border border-slate-700 text-slate-400 text-sm animate-pulse flex items-center gap-1">
                <span className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-[bounce_1s_infinite]"></span>
                <span className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-[bounce_1s_infinite]"></span>
                <span className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-[bounce_1s_infinite]"></span>
                <span className="ml-1">thinking…</span>
              </div>
            </div>
          )}
        </div>

        {/* input */}
        <form onSubmit={handleSend} className="flex gap-2 border-t border-slate-800 p-4 bg-slate-900/80 backdrop-blur">
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask anything about your screen…"
            className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-4 py-2 text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
            disabled={isTyping}
          />
          <button type="submit" disabled={!input.trim() || isTyping} className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white px-4 py-2 rounded-lg font-medium transition">
            Send
          </button>
        </form>
      </div>

      {pendingApproval && <ApprovalDialog request={pendingApproval} onResolve={resolveApproval} />}
    </div>
  );
}
