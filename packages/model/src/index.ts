export { ModelRouter } from './router';
export type { RoleModelRoute, RoutingPolicy, ModelRouterOptions, CloudKeyStatus } from './router';
export type { ModelProvider, ProviderCapability } from './provider';
export {
  CloudVisionModel,
  LocalVisionModel,
  type VisionModel,
  type VisionMessage,
  type VisionResponse,
  type ImageInput,
  type VisionGenerateFn,
  loadLocalModels,
} from './vision';
export {
  createCloudVisionModel,
  type CloudProviderInfo,
  CLOUD_PROVIDERS,
} from './cloud';
export {
  CloudChatModel,
  LocalChatModel,
  ModelGateway,
  type ChatModel,
  type ChatMessage,
  type ChatChunk,
  type ChatCapabilities,
  type ResolvedRoute,
  type ResolvedModel,
  type ModelResolveError,
  type ModelErrorCode,
  type CloudKeyResolver,
} from './chat';

/**
 * Model gateway abstraction.
 *
 * Roles: chat | screen | code | research | vision
 * Preference: cloud | local (per role, overridable by global privacy toggle)
 * Local: any GGUF via node-llama-cpp (vision via mmproj)
 * Cloud: Vercel AI SDK providers (OpenAI, Anthropic, Google, OpenRouter)
 */
