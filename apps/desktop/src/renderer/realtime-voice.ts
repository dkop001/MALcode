/**
 * RealtimeVoice — M7 full-duplex voice pipeline (renderer process).
 *
 * Supports two realtime providers:
 *   openai  -> Realtime API over WebRTC (PeerConnection + audio tracks)
 *   gemini  -> Gemini Live API over WebSocket
 *
 * Features:
 *   - Full-duplex: send mic audio, receive model audio simultaneously
 *   - VAD-based barge-in: user speaking interrupts model output
 *   - Session handling: connect, mute/unmute, disconnect
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RealtimeProvider = 'openai' | 'gemini';

export type RealtimeConfig = {
  provider: RealtimeProvider;
  apiKey: string;
  model?: string;
  voice?: string;
  systemInstruction?: string;
  /** Enable barge-in (user speech interrupts model output) */
  bargeIn: boolean;
};

export type RealtimeEvent =
  | { type: 'connected' }
  | { type: 'disconnected' }
  | { type: 'error'; error: string }
  | { type: 'audio-start'; provider: string }
  | { type: 'audio-stop' }
  | { type: 'transcript'; text: string; final: boolean }
  | { type: 'model-speak-start' }
  | { type: 'model-speak-stop' }
  | { type: 'barge-in' };

export type RealtimeCallbacks = {
  onEvent: (e: RealtimeEvent) => void;
};

// ---------------------------------------------------------------------------
// VAD helper (lightweight energy-based VAD, works without WASM)
// ---------------------------------------------------------------------------

function createSimpleVAD(onSpeechStart: () => void, onSpeechEnd: () => void) {
  let speaking = false;
  let speechFrames = 0;
  let silenceFrames = 0;
  const SPEECH_THRESHOLD = 0.02;
  const SPEECH_FRAMES_REQUIRED = 3;
  const SILENCE_FRAMES_REQUIRED = 10;

  return {
    process(pcm: Float32Array) {
      // RMS energy
      let sum = 0;
      for (let i = 0; i < pcm.length; i++) {
        sum += pcm[i] * pcm[i];
      }
      const rms = Math.sqrt(sum / pcm.length);

      if (rms > SPEECH_THRESHOLD) {
        speechFrames++;
        silenceFrames = 0;
        if (!speaking && speechFrames >= SPEECH_FRAMES_REQUIRED) {
          speaking = true;
          onSpeechStart();
        }
      } else {
        silenceFrames++;
        speechFrames = 0;
        if (speaking && silenceFrames >= SILENCE_FRAMES_REQUIRED) {
          speaking = false;
          onSpeechEnd();
        }
      }
    },
    get isSpeaking() {
      return speaking;
    },
  };
}

// ---------------------------------------------------------------------------
// Base realtime session
// ---------------------------------------------------------------------------

export abstract class RealtimeSession {
  protected config: RealtimeConfig;
  protected callbacks: RealtimeCallbacks;
  protected connected = false;
  protected modelSpeaking = false;

  get isConnected(): boolean {
    return this.connected;
  }

  get isModelSpeaking(): boolean {
    return this.modelSpeaking;
  }
  protected vad: ReturnType<typeof createSimpleVAD> | null = null;
  protected audioContext: AudioContext | null = null;
  protected outputGain: GainNode | null = null;

  constructor(config: RealtimeConfig, callbacks: RealtimeCallbacks) {
    this.config = config;
    this.callbacks = callbacks;
  }

  abstract connect(): Promise<void>;
  abstract disconnect(): void;
  abstract sendAudio(frame: Float32Array): void;
  abstract mute(muted: boolean): void;

  protected emit(e: RealtimeEvent) {
    this.callbacks.onEvent(e);
  }

  protected async ensureAudioContext() {
    if (!this.audioContext) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      this.audioContext = new AC();
      this.outputGain = this.audioContext.createGain();
      this.outputGain.gain.value = 0.7;
      this.outputGain.connect(this.audioContext.destination);
    }
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }
  }

  protected playAudio(pcm: Float32Array, sampleRate = 24000) {
    if (!this.audioContext || !this.outputGain) return;
    const buffer = this.audioContext.createBuffer(1, pcm.length, sampleRate);
    const ch = buffer.getChannelData(0);
    ch.set(pcm);
    const source = this.audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(this.outputGain);
    source.start(0);
    source.onended = () => source.disconnect();
  }

  stopModelAudio() {
    this.modelSpeaking = false;
    this.emit({ type: 'model-speak-stop' });
  }
}

// ---------------------------------------------------------------------------
// OpenAI Realtime API — WebRTC based
// ---------------------------------------------------------------------------

export class OpenAIRealtimeSession extends RealtimeSession {
  private pc: RTCPeerConnection | null = null;
  private micTrack: MediaStreamTrack | null = null;
  private muted = false;
  private audioEl: HTMLAudioElement | null = null;

  async connect() {
    try {
      await this.ensureAudioContext();

      // Get mic
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.micTrack = stream.getAudioTracks()[0];

      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      this.pc = pc;

      // Add mic track
      pc.addTrack(this.micTrack, stream);

      // Handle incoming audio from model
      pc.ontrack = (e) => {
        if (e.track.kind === 'audio') {
          this.modelSpeaking = true;
          this.emit({ type: 'model-speak-start' });

          // Play model audio through output device
          const audioEl = new Audio();
          audioEl.srcObject = new MediaStream([e.track]);
          audioEl.play().catch(() => {});
          this.audioEl = audioEl;

          e.track.onended = () => {
            this.modelSpeaking = false;
            this.emit({ type: 'model-speak-stop' });
          };
        }
      };

      // Create offer
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: false,
      });
      await pc.setLocalDescription(offer);

      // Signal to OpenAI Realtime API
      const sdp = pc.localDescription!.sdp!;
      const resp = await fetch(
        'https://api.openai.com/v1/realtime?model=' +
          (this.config.model ?? 'gpt-4o-realtime-preview-2024-10-01'),
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            'Content-Type': 'application/sdp',
          },
          body: sdp,
        },
      );

      if (!resp.ok) {
        throw new Error(`OpenAI Realtime connect failed: ${resp.statusText}`);
      }

      const answerSdp = await resp.text();
      await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });

      this.connected = true;
      this.emit({ type: 'connected' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emit({ type: 'error', error: msg });
    }
  }

  disconnect() {
    this.micTrack?.stop();
    this.micTrack = null;
    this.audioEl?.pause();
    this.audioEl = null;
    this.pc?.close();
    this.pc = null;
    this.connected = false;
    this.modelSpeaking = false;
    this.emit({ type: 'disconnected' });
  }

  sendAudio(_frame: Float32Array) {
    // Audio sent via MediaStreamTrack added to PeerConnection
  }

  mute(muted: boolean) {
    this.muted = muted;
    this.micTrack!.enabled = !muted;
  }
}

// ---------------------------------------------------------------------------
// Gemini Live API — WebSocket based
// ---------------------------------------------------------------------------

export class GeminiLiveSession extends RealtimeSession {
  private ws: WebSocket | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private micStream: MediaStream | null = null;
  private muted = false;

  async connect() {
    try {
      await this.ensureAudioContext();

      const model = this.config.model ?? 'models/gemini-2.0-flash-exp';
      const url =
        'https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=' +
        this.config.apiKey;

      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.connected = true;
        this.emit({ type: 'connected' });

        // Setup BidiGenerateContent session
        const setupMsg = JSON.stringify({
          setup: {
            model,
            generationConfig: {
              responseModality: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: this.config.voice ?? 'Puck' },
                },
              },
              temperature: 0.7,
            },
            systemInstruction: {
              parts: [{ text: this.config.systemInstruction ?? 'You are a helpful desktop copilot.' }],
            },
          },
        });
        ws.send(setupMsg);

        // Start mic capture
        this.startMic();
      };

      ws.onmessage = (e) => {
        const data = JSON.parse(e.data as string);

        if (data.serverContent) {
          const sc = data.serverContent;
          if (sc.modelTurn) {
            this.modelSpeaking = true;
            this.emit({ type: 'model-speak-start' });
            for (const part of sc.modelTurn.parts ?? []) {
              if (part.inlineData && part.inlineData.mimeType.startsWith('audio/')) {
                const pcm = this.decodeBase64Audio(part.inlineData.data);
                this.playAudio(pcm, 24000);
              }
            }
          }
          if (sc.turnComplete) {
            this.modelSpeaking = false;
            this.emit({ type: 'model-speak-stop' });
          }
        }

        if (data.setupComplete) {
          // setup done
        }
      };

      ws.onerror = (err) => {
        this.emit({ type: 'error', error: 'WebSocket error' });
      };

      ws.onclose = () => {
        this.connected = false;
        this.modelSpeaking = false;
        this.emit({ type: 'disconnected' });
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emit({ type: 'error', error: msg });
    }
  }

  private startMic() {
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        this.micStream = stream;
        this.mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
        this.mediaRecorder.ondataavailable = (e) => {
          if (this.ws?.readyState === WebSocket.OPEN && !this.muted && e.data.size > 0) {
            const reader = new FileReader();
            reader.onloadend = () => {
              const base64 = (reader.result as string).split(',')[1];
              const msg = JSON.stringify({
                realtimeInput: {
                  media: { data: base64, mimeType: 'audio/pcm' },
                },
              });
              this.ws!.send(msg);
            };
            reader.readAsDataURL(e.data);
          }
        };
        this.mediaRecorder.start(200);
      })
      .catch((err) => {
        this.emit({ type: 'error', error: 'Microphone access denied' });
      });
  }

  private decodeBase64Audio(base64: string): Float32Array {
    const raw = atob(base64);
    const len = raw.length;
    const pcm = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      pcm[i] = (raw.charCodeAt(i) - 128) / 128;
    }
    return pcm;
  }

  disconnect() {
    this.mediaRecorder?.stop();
    this.mediaRecorder = null;
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.ws?.close();
    this.ws = null;
    this.connected = false;
    this.modelSpeaking = false;
    this.emit({ type: 'disconnected' });
  }

  sendAudio(_frame: Float32Array) {
    // Audio sent via MediaRecorder chunks above
  }

  mute(muted: boolean) {
    this.muted = muted;
  }
}

// ---------------------------------------------------------------------------
// RealtimeVoice — main entry point
// ---------------------------------------------------------------------------

export class RealtimeVoice {
  private session: RealtimeSession | null = null;
  private callbacks: RealtimeCallbacks;
  private config: RealtimeConfig | null = null;
  private vad: ReturnType<typeof createSimpleVAD> | null = null;
  private _muted = false;

  constructor(callbacks: RealtimeCallbacks) {
    this.callbacks = callbacks;
  }

  async start(config: RealtimeConfig) {
    this.stop();

    this.config = config;

    if (config.bargeIn) {
      this.vad = createSimpleVAD(
        () => {
          if (this.session?.isModelSpeaking) {
            this.session.stopModelAudio();
            this.callbacks.onEvent({ type: 'barge-in' });
          }
        },
        () => {}
      );
    }

    if (config.provider === 'openai') {
      this.session = new OpenAIRealtimeSession(config, {
        onEvent: (e) => this.handleEvent(e),
      });
    } else {
      this.session = new GeminiLiveSession(config, {
        onEvent: (e) => this.handleEvent(e),
      });
    }

    await this.session.connect();
  }

  stop() {
    if (this.session) {
      this.session.disconnect();
      this.session = null;
    }
    this.config = null;
    this.vad = null;
    this.callbacks.onEvent({ type: 'disconnected' });
  }

  get muted(): boolean {
    return this._muted;
  }

  mute(muted: boolean) {
    this._muted = muted;
    this.session?.mute(muted);
  }

  feedAudio(pcm: Float32Array) {
    if (this.vad) {
      this.vad.process(pcm);
    }
  }

  get isConnected() {
    return this.session?.isConnected ?? false;
  }

  get provider() {
    return this.config?.provider ?? null;
  }

  private handleEvent(e: RealtimeEvent) {
    this.callbacks.onEvent(e);
  }
}
