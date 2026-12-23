import React, { useEffect, useRef, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { arrayBufferToBase64, base64ToArrayBuffer } from '@/lib/base64';
import { api } from '@/lib/api';
import { ApprovalDialog } from './ApprovalDialog';
import type { VoiceState } from '@copilot/shared';

export function ChatPanel() {
  const {
    messages,
    isTyping,
    streamId,
    setMessages,
    addMessage,
    setStreamId,
    setTyping,
    pendingApproval,
    setPendingApproval,
    resolveApproval,
    clearChat,
    voiceState,
    setListening,
    setView,
    setVoiceState,
  } = useAppStore();
  const [input, setInput] = useState('');
  const [attachedScreen, setAttachedScreen] = useState(false);
  const [streamingModel, setStreamingModel] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [transcript, setTranscript] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeStreamId = useRef<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const kokoroRef = useRef<any>(null);
  const kokoroLoadedRef = useRef<boolean>(false);
  const kokoroLoadingRef = useRef<boolean>(false);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, streamId]);

  // Subscribe to stream deltas from main process
  useEffect(() => {
    const unsubscribe = api.onChatChunk((chunk: any) => {
      if (chunk.streamId !== activeStreamId.current) return;

      setMessages((prev: any[]) => {
        const last = prev[prev.length - 1];
        if (chunk.type === 'text-delta' && chunk.text) {
          if (last && last.role === 'assistant' && last.streamId === chunk.streamId) {
            const updated = { ...last, content: (last.content ?? '') + chunk.text };
            return [...prev.slice(0, -1), updated];
          }
          return [
            ...prev,
            { id: `a_${Date.now()}`, role: 'assistant' as const, content: chunk.text, ts: Date.now(), streamId: chunk.streamId },
          ];
        }
        if (chunk.type === 'done') {
          setTyping(false);
          activeStreamId.current = null;
          setStreamingModel(null);
          // Trigger TTS for the completed message
          const fullText = prev[prev.length - 1]?.content ?? '';
          if (fullText) {
            speak(fullText);
          }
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
  }, [setTyping, setStreamingModel, setMessages]);

  // Subscribe to voice state from main
  useEffect(() => {
    const unsub = api.onVoiceState((state: VoiceState) => {
      setVoiceState(state);
      setListening(state.listening);
      setIsRecording(state.listening);
      if (state.transcript) setTranscript(state.transcript);
    });
    return unsub;
  }, []);

  // Initialize kokoro-js TTS (lazy)
  const initKokoro = async () => {
    if (kokoroLoadedRef.current || kokoroLoadingRef.current) return;
    kokoroLoadingRef.current = true;
    try {
      const KokoroMod: any = await import('kokoro-js');
      const Kokoro = KokoroMod.default || KokoroMod;
      const kokoro = new Kokoro();
      await kokoro.loadVoice('bf_alphonse');
      kokoroRef.current = kokoro;
      kokoroLoadedRef.current = true;
    } catch (err) {
      console.warn('Kokoro TTS not available:', err);
    } finally {
      kokoroLoadingRef.current = false;
    }
  };

  const speak = async (text: string) => {
    await initKokoro();
    const kokoro = kokoroRef.current;
    if (!kokoro) return;
    try {
      setVoiceState({ speaking: true });
      const audio: any = await kokoro.generate(text);
      const audioCtx =
        audioCtxRef.current ||
        (audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)());
      const bufferSource = audioCtx.createBufferSource();
      bufferSource.buffer = audio;
      bufferSource.connect(audioCtx.destination);
      bufferSource.onended = () => {
        setVoiceState({ speaking: false });
      };
      bufferSource.start(0);
    } catch (err) {
      console.error('TTS failed:', err);
      setVoiceState({ speaking: false });
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (e: BlobEvent) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        streamRef.current?.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const arrayBuffer = await audioBlob.arrayBuffer();
        const base64 = arrayBufferToBase64(arrayBuffer);

        setIsRecording(false);
        setVoiceState({ listening: false, transcript: 'Transcribing…' });

        try {
          const res = await api.voiceStt(base64, 'audio/webm');
          if (res.error) {
            setVoiceState({ listening: false, error: res.error });
            setTranscript('');
          } else if (res.text) {
            setTranscript(res.text);
            setVoiceState({ listening: false, transcript: res.text });
            // Auto-send as chat message
            const userMsg = { id: `u_${Date.now()}`, role: 'user' as const, content: res.text, ts: Date.now() };
            addMessage(userMsg);
            setStreamId(null);
            setTyping(true);
            try {
              const chatRes = await api.sendMessage(res.text);
              if (chatRes.error) {
                addMessage({ id: `e_${Date.now()}`, role: 'assistant', content: chatRes.error, ts: Date.now() });
                setTyping(false);
              } else {
                const resolvedStreamId = chatRes.streamId;
                setStreamId(resolvedStreamId);
                activeStreamId.current = resolvedStreamId;
                addMessage({ id: `a_${Date.now()}`, role: 'assistant' as const, content: '', ts: Date.now(), streamId: resolvedStreamId });
              }
            } catch (err) {
              addMessage({ id: `e_${Date.now()}`, role: 'assistant', content: `Error: ${(err as Error).message}`, ts: Date.now() });
              setTyping(false);
            }
          }
        } catch (err) {
          setVoiceState({ listening: false, error: (err as Error).message });
          setTranscript('');
        }
      };

      recorder.start(200);
      setIsRecording(true);
      setVoiceState({ listening: true, transcript: '' });
    } catch (err) {
      console.error('Failed to start recording:', err);
      setVoiceState({ listening: false, error: (err as Error).message });
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const toggleVoice = async () => {
    if (isRecording) {
      stopRecording();
      await api.stopListening();
      setListening(false);
    } else {
      await startRecording();
      await api.startListening();
      setListening(true);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    const userMsg = { id: `u_${Date.now()}`, role: 'user' as const, content: text, ts: Date.now() };
    addMessage(userMsg);
    setInput('');
    setStreamId(null);
    setTyping(true);

    try {
      const res = await api.sendMessage(text, { screenAttached: attachedScreen });
      if (res.error) {
        addMessage({ id: `e_${Date.now()}`, role: 'assistant', content: res.error, ts: Date.now() });
        setTyping(false);
      } else if (res.interrupt && res.pendingApproval) {
        // Approval required — set pending approval so ApprovalDialog shows
        setPendingApproval({
          id: res.pendingApproval.id,
          tool: res.pendingApproval.tool,
          args: res.pendingApproval.args,
          reason: res.pendingApproval.reason,
          screenshot: res.pendingApproval.screenshot,
          targetNode: res.pendingApproval.targetNode,
          ts: Date.now(),
        });
        setTyping(false);
      } else {
        const resolvedStreamId = res.streamId;
        setStreamId(resolvedStreamId);
        activeStreamId.current = resolvedStreamId;
        const modelLabel =
          typeof res.model === 'string'
            ? res.model
            : res.model
              ? `${res.model.kind}:${res.model.modelId}`
              : null;
        setStreamingModel(modelLabel);
        addMessage({ id: `a_${Date.now()}`, role: 'assistant' as const, content: '', ts: Date.now(), streamId: resolvedStreamId });
      }
    } catch (err) {
      addMessage({ id: `e_${Date.now()}`, role: 'assistant', content: `Error: ${(err as Error).message}`, ts: Date.now() });
      setTyping(false);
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
              className={`p-2 rounded ${isRecording ? 'bg-red-500/20 text-red-400 border border-red-500/30' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'} transition`}
              title={isRecording ? 'Stop voice (release to transcribe)' : 'Push-to-talk voice'}
            >
              {isRecording ? '⏹️' : '🎙️'}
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

        {/* voice status */}
        {isRecording || transcript ? (
          <div className="mb-4 p-3 rounded bg-slate-800 border border-slate-700 text-sm">
            {isRecording ? (
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse"></span>
                <span className="text-red-400">Listening… {transcript}</span>
              </div>
            ) : transcript ? (
              <span className="text-emerald-400">Transcribed: {transcript}</span>
            ) : null}
          </div>
        ) : null}

        {/* messages */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto hide-scrollbar space-y-4 pr-2 mb-4">
          {messages.map((m: any) => (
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
            disabled={isTyping || isRecording}
          />
          <button type="submit" disabled={!input.trim() || isTyping || isRecording} className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white px-4 py-2 rounded-lg font-medium transition">
            Send
          </button>
        </form>
      </div>

      {pendingApproval && <ApprovalDialog request={pendingApproval} onResolve={resolveApproval} />}
    </div>
  );
}
