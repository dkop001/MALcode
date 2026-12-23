import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { api } from '@/lib/api';
import type { Settings, ChatMessage, VoiceState, ApprovalRequest } from '@copilot/shared';

interface AppState {
  // UI
  view: 'chat' | 'settings' | null;
  settings: Settings | null;
  isBotVisible: boolean;
  isOverlayOpen: boolean;
  overlayMode: 'markup' | 'annotate';

  // Chat
  messages: ChatMessage[];
  streamId: string | null;
  isTyping: boolean;

  // Voice
  voiceState: VoiceState;
  isListening: boolean;

  // Approvals
  pendingApproval: ApprovalRequest | null;

  // Actions
  setView: (v: 'chat' | 'settings' | null) => void;
  setSettings: (s: Settings) => void;
  setBotVisible: (v: boolean) => void;
  setOverlayOpen: (open: boolean, mode?: 'markup' | 'annotate') => void;
  addMessage: (m: ChatMessage) => void;
  setMessages: (m: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => void;
  setStreamId: (id: string | null) => void;
  setTyping: (t: boolean) => void;
  setVoiceState: (s: Partial<VoiceState>) => void;
  setListening: (l: boolean) => void;
  setPendingApproval: (a: ApprovalRequest | null) => void;
  resolveApproval: (approved: boolean) => void;
  clearChat: () => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      view: 'chat',
      settings: null,
      isBotVisible: true,
      isOverlayOpen: false,
      overlayMode: 'markup',
      messages: [],
      streamId: null,
      isTyping: false,
      voiceState: { listening: false, speaking: false },
      isListening: false,
      pendingApproval: null,

      setView: (v) => set({ view: v }),
      setSettings: (s) => set({ settings: s }),
      setBotVisible: (v) => set({ isBotVisible: v }),
      setOverlayOpen: (open, mode) => set({ isOverlayOpen: open, overlayMode: mode ?? 'markup' }),
      addMessage: (m) => set((state) => ({ messages: [...state.messages, m] })),
      setMessages: (m) =>
        set((state) => ({
          messages: typeof m === 'function' ? m(state.messages) : m,
        })),
      setStreamId: (id) => set({ streamId: id }),
      setTyping: (t) => set({ isTyping: t }),
      setVoiceState: (s) =>
        set((state) => ({ voiceState: { ...state.voiceState, ...s } })),
      setListening: (l) => set({ isListening: l }),
      setPendingApproval: (a) => set({ pendingApproval: a }),
      resolveApproval: async (approved: boolean) => {
        const current = get().pendingApproval;
        if (!current) return;
        try {
          await api.resolveApproval(current.id, approved);
        } catch (err) {
          console.error('Failed to resolve approval:', err);
        }
        set({ pendingApproval: null });
      },
      clearChat: () => set({ messages: [] }),
    }),
    { name: 'copilot-app-store', partialize: (s) => ({ settings: s.settings, isBotVisible: s.isBotVisible }) }
  )
);
