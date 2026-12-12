/**
 * Text chat abstraction for the model gateway.
 * Mirrors packages/model/src/vision.ts but for text-only streaming chat,
 * with optional tool-call support for agent use in M4+.
 */

import type { LocalModelInfo } from '@copilot/shared';
import { ModelRouter } from './router';

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  /** Only used for tool messages */
  tool_call_id?: string;
}

export interface ChatChunk {
  type: 'text-delta' | 'tool-call' | 'done' | 'error';
  text?: string;
  tool_call_id?: string;
  error?: string;
}

/** Capability flags */
export interface ChatCapabilities {
  supportsTools: boolean;
  supportsStreaming: boolean;
}

/** Error categories surfaced by resolve() so UI can render helpful messages. */
export type ModelErrorCode =
  | 'NO_LOCAL_MODEL'
  | 'NO_API_KEY'
  | 'PROVIDER_UNAVAILABLE'
  | 'MODEL_LOAD_FAILED'
  | 'GENERATION_FAILED';

export interface ModelResolveError {
  code: ModelErrorCode;
  role: string;
  message: string;
  hint?: string;
}

/** Abstract chat model provider. */
export interface ChatModel {
  id: string;
  kind: 'cloud' | 'local';
  capabilities: ChatCapabilities;

  /**
   * Stream text deltas. Returns an async iterator of ChatChunk.
   * Implements may yield one 'done' chunk at the end.
   */
  stream(messages: ChatMessage[], opts?: { temperature?: number; topP?: number }): AsyncGenerator<ChatChunk>;

  /** One-shot generation (non-streaming) convenience wrapper. */
  generate(messages: ChatMessage[], opts?: { temperature?: number; topP?: number }): Promise<string>;
}

/** Resolved route for a role: which provider + model + kind to use. */
export interface ResolvedRoute {
  role: string;
  providerId: string;
  modelId: string;
  kind: 'cloud' | 'local';
  reason: string;
}

// ---------------------------------------------------------------------------
// Cloud chat via Vercel AI SDK
// ---------------------------------------------------------------------------

export class CloudChatModel implements ChatModel {
  public readonly id: string;
  public readonly kind = 'cloud' as const;
  public readonly capabilities: ChatCapabilities = { supportsTools: true, supportsStreaming: true };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private provider: any;
  private modelId: string;

  constructor(provider: any, modelId: string) {
    this.provider = provider;
    this.modelId = modelId;
    this.id = `cloud:${modelId}`;
  }

  async *stream(
    messages: ChatMessage[],
    opts: { temperature?: number; topP?: number } = {},
  ): AsyncGenerator<ChatChunk> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { streamText } = require('ai');

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result: any = await streamText({
      model: this.provider(this.modelId),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      messages: messages as any,
      temperature: opts.temperature,
      topP: opts.topP,
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for await (const delta of (result.textStream as any) ?? []) {
      yield { type: 'text-delta', text: typeof delta === 'string' ? delta : String(delta ?? '') };
    }
    yield { type: 'done' };
  }

  async generate(messages: ChatMessage[], opts?: { temperature?: number; topP?: number }): Promise<string> {
    let out = '';
    for await (const c of this.stream(messages, opts)) {
      if (c.type === 'text-delta' && c.text) out += c.text;
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Local chat via node-llama-cpp
// ---------------------------------------------------------------------------

export class LocalChatModel implements ChatModel {
  public readonly id: string;
  public readonly kind = 'local' as const;
  public readonly capabilities: ChatCapabilities = { supportsTools: false, supportsStreaming: false };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private model: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private llamaCppModule: any;

  constructor(modelPath: string, ctxSize = 4096) {
    this.id = `local:${modelPath}`;

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const llamaCpp = require('node-llama-cpp');
    this.llamaCppModule = llamaCpp;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const LlamaModel = (llamaCpp as any).LlamaModel;
    if (!LlamaModel) {
      throw new Error('node-llama-cpp does not export LlamaModel');
    }

    this.model = new LlamaModel({
      modelPath,
      contextSize: ctxSize,
    });
  }

  async *stream(
    messages: ChatMessage[],
    opts: { temperature?: number; topP?: number } = {},
  ): AsyncGenerator<ChatChunk> {
    // node-llama-cpp v3 chat session API
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const LlamaChatSession = (this.llamaCppModule as any).LlamaChatSession;
    const session = new LlamaChatSession({ model: this.model });

    const prompt = messages.map((m) => `${m.role}: ${m.content}`).join('\n') + '\nassistant:';

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result: any = await session.prompt(prompt, {
      temperature: opts.temperature,
      topP: opts.topP,
    });

    const text = result.text ?? result.response ?? '';
    // Simulate streaming by yielding the whole text then done (M3 baseline).
    if (text) yield { type: 'text-delta', text };
    yield { type: 'done' };
  }

  async generate(messages: ChatMessage[], opts?: { temperature?: number; topP?: number }): Promise<string> {
    let out = '';
    for await (const c of this.stream(messages, opts)) {
      if (c.type === 'text-delta' && c.text) out += c.text;
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Model gateway: resolves routes and instantiates/caches models
// ---------------------------------------------------------------------------

import {
  createCloudVisionModel,
  CloudProviderInfo,
  CLOUD_PROVIDERS,
} from './cloud';

/** Resolved route + instantiated model, ready to generate. */
export interface ResolvedModel {
  route: ResolvedRoute;
  model: ChatModel;
}

/** Lookup of cloud provider id -> createCloudVisionModel-compatible constructor args. */
export interface CloudKeyResolver {
  (provider: 'openai' | 'anthropic' | 'google' | 'openrouter'): string | null;
}

/**
 * ModelGateway resolves routes per policy and builds/caches model instances.
 * Callers ask for a role ('chat'|'screen'|'code'|'research'|'vision') and get
 * a ready-to-use ChatModel.
 */
export class ModelGateway {
  private router: ModelRouter;
  private keyResolver: CloudKeyResolver;
  private modelCache: Map<string, ChatModel> = new Map();
  private privacyMode: boolean;

  constructor(
    router: ModelRouter,
    keyResolver: CloudKeyResolver,
    privacyMode = false,
  ) {
    this.router = router;
    this.keyResolver = keyResolver;
    this.privacyMode = privacyMode;
  }

  setPrivacyMode(enabled: boolean) {
    this.privacyMode = enabled;
    this.router.setPrivacyMode(enabled);
    this.modelCache.clear();
  }

  setLocalModels(models: LocalModelInfo[]) {
    // ModelRouter holds its own localModels; mutate via setter-free access is not
    // available, so we clear cache and let the caller reconstruct the router.
    this.modelCache.clear();
  }

  /**
   * Resolve the route for a role and return it with an instantiated model.
   * Throws ModelResolveError when no usable model is available.
   */
  async resolve(role: string): Promise<ResolvedModel> {
    const route = this.router.route(role);
    if (!route) {
      throw this.makeError('NO_LOCAL_MODEL', role, `No routing policy for role "${role}"`);
    }

    // Privacy mode forces local; if none available, error rather than leaking to cloud.
    if (this.privacyMode && route.kind === 'cloud') {
      throw this.makeError(
        'NO_LOCAL_MODEL',
        role,
        'Privacy mode is on but no local model is configured for this role.',
      );
    }

    if (route.kind === 'cloud') {
      const key = this.keyResolver(route.providerId as any);
      if (!key) {
        throw this.makeError(
          'NO_API_KEY',
          role,
          `No API key configured for cloud provider "${route.providerId}".`,
          `Add a key in Settings → Cloud API keys, or switch role "${role}" to local.`,
        );
      }
      const model = this.getOrCreateCloud(route.providerId as any, route.modelId, key);
      return { route, model };
    }

    // local
    const model = this.getOrCreateLocal(route.modelId);
    return { route, model };
  }

  /** Clear all cached model instances (e.g. GGUF swap or settings change). */
  clearCache() {
    this.modelCache.clear();
  }

  // ---------------------------------------------------------------------------
  // internals
  // ---------------------------------------------------------------------------

  private makeError(code: ModelErrorCode, role: string, message: string, hint?: string): ModelResolveError {
    const err: ModelResolveError = { code, role, message };
    if (hint) err.hint = hint;
    return err;
  }

  private getOrCreateCloud(
    provider: 'openai' | 'anthropic' | 'google' | 'openrouter',
    modelId: string,
    apiKey: string,
  ): CloudChatModel {
    const cacheKey = `cloud:${provider}:${modelId}`;
    let cached = this.modelCache.get(cacheKey);
    if (cached instanceof CloudChatModel) return cached;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let providerModule: any;
    switch (provider) {
      case 'openai':
        providerModule = require('@ai-sdk/openai');
        break;
      case 'anthropic':
        providerModule = require('@ai-sdk/anthropic');
        break;
      case 'google':
        providerModule = require('@ai-sdk/google');
        break;
      case 'openrouter':
        providerModule = require('@ai-sdk/openai');
        break;
      default:
        throw this.makeError('PROVIDER_UNAVAILABLE', provider, `Unknown provider "${provider}"`);
    }

    const model = new CloudChatModel(providerModule, modelId);
    this.modelCache.set(cacheKey, model);
    return model;
  }

  private getOrCreateLocal(modelPath: string): LocalChatModel {
    let cached = this.modelCache.get(`local:${modelPath}`);
    if (cached instanceof LocalChatModel) return cached;

    const model = new LocalChatModel(modelPath);
    this.modelCache.set(`local:${modelPath}`, model);
    return model;
  }
}

export { CLOUD_PROVIDERS };
export type { CloudProviderInfo };
