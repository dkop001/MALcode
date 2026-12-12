import type { VisionMessage, ImageInput, VisionResponse, VisionGenerateFn, VisionModel, VisionCapabilities } from './vision';

/**
 * Cloud vision model adapter wrapping Vercel AI SDK.
 *
 * Supported providers:
 *   openai    -> gpt-4o, gpt-4o-mini, gpt-5-vision
 *   anthropic -> claude-3-5-sonnet, claude-3-opus, claude-3-haiku
 *   google    -> gemini-1.5-pro, gemini-1.5-flash
 *   openrouter-> any openrouter vision model
 */
export class CloudVisionModel implements VisionModel {
  public readonly id: string;
  public readonly kind = 'cloud' as const;
  public readonly capabilities: VisionCapabilities = { supportsVision: true };

  private generateFn: VisionGenerateFn;

  constructor(modelId: string, generateFn: VisionGenerateFn) {
    this.id = `cloud:${modelId}`;
    this.generateFn = generateFn;
  }

  async generate(messages: VisionMessage[]): Promise<VisionResponse> {
    return this.generateFn(messages);
  }
}

/**
 * Builds a CloudVisionModel for a given provider + model.
 *
 * @param provider - 'openai' | 'anthropic' | 'google' | 'openrouter'
 * @param modelId - model id (e.g. 'gpt-4o-mini')
 * @param apiKey - provider API key
 * @param baseUrl - optional custom base URL (openrouter / self-hosted)
 */
export function createCloudVisionModel(
  provider: 'openai' | 'anthropic' | 'google' | 'openrouter',
  modelId: string,
  apiKey: string,
  baseUrl?: string,
): CloudVisionModel {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let generateFn: VisionGenerateFn;

  switch (provider) {
    case 'openai': {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { openai } = require('@ai-sdk/openai');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { generateText } = require('ai');

      const model = openai(modelId, { apiKey, baseUrl });

      generateFn = async (messages: VisionMessage[]): Promise<VisionResponse> => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result: any = await generateText({
          model,
          messages: messages as any,
        });
        return { text: result.text ?? '' };
      };
      break;
    }

    case 'anthropic': {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { anthropic } = require('@ai-sdk/anthropic');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { generateText } = require('ai');

      const model = anthropic(modelId, { apiKey, baseUrl });

      generateFn = async (messages: VisionMessage[]): Promise<VisionResponse> => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result: any = await generateText({
          model,
          messages: messages as any,
        });
        return { text: result.text ?? '' };
      };
      break;
    }

    case 'google': {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { google } = require('@ai-sdk/google');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { generateText } = require('ai');

      const model = google(modelId, { apiKey, baseUrl });

      generateFn = async (messages: VisionMessage[]): Promise<VisionResponse> => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result: any = await generateText({
          model,
          messages: messages as any,
        });
        return { text: result.text ?? '' };
      };
      break;
    }

    case 'openrouter': {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { createOpenAI } = require('@ai-sdk/openai');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { generateText } = require('ai');

      const openaiLike = createOpenAI({
        apiKey,
        baseUrl: baseUrl ?? 'https://openrouter.ai/api/v1',
      });
      const model = openaiLike(modelId);

      generateFn = async (messages: VisionMessage[]): Promise<VisionResponse> => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result: any = await generateText({
          model,
          messages: messages as any,
        });
        return { text: result.text ?? '' };
      };
      break;
    }

    default:
      throw new Error(`Unsupported cloud provider: ${provider}`);
  }

  return new CloudVisionModel(modelId, generateFn);
}

export interface CloudProviderInfo {
  id: string;
  name: string;
  models: string[];
  requiresKey: boolean;
  defaultBaseUrl?: string;
}

export const CLOUD_PROVIDERS: CloudProviderInfo[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-5-vision', 'gpt-4-turbo'],
    requiresKey: true,
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    models: ['claude-3-5-sonnet', 'claude-3-opus', 'claude-3-haiku'],
    requiresKey: true,
  },
  {
    id: 'google',
    name: 'Google',
    models: ['gemini-1.5-flash', 'gemini-1.5-pro'],
    requiresKey: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    models: ['openrouter/auto', 'anthropic/claude-3.5-sonnet', 'openai/gpt-4o-mini'],
    requiresKey: true,
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
  },
];
