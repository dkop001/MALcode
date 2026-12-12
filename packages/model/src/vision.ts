import type { LocalModelInfo } from '@copilot/shared';

/** A single image attachment for vision models. */
export interface ImageInput {
  /** base64-encoded PNG (no data URI prefix) */
  data: string;
  /** MIME type, e.g. "image/png" */
  mimeType: string;
}

/** Unified message for vision-capable models. */
export interface VisionMessage {
  role: 'user' | 'assistant' | 'system';
  text: string;
  images?: ImageInput[];
}

export interface VisionResponse {
  text: string;
}

export interface VisionCapabilities {
  supportsVision: boolean;
}

/** Generate function signature: provider handles AI SDK / llama.cpp internally. */
export type VisionGenerateFn = (messages: VisionMessage[]) => Promise<VisionResponse>;

/** Abstract vision model provider. */
export interface VisionModel {
  id: string;
  kind: 'cloud' | 'local';
  capabilities: VisionCapabilities;
  generate(messages: VisionMessage[]): Promise<VisionResponse>;
}

/**
 * Cloud vision provider.
 * Caller passes a generateFn that wraps the Vercel AI SDK call
 * (openai / anthropic / google / openrouter) with the right model.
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
 * Local vision provider via node-llama-cpp.
 * Requires a GGUF + mmproj multimodal model (e.g. Qwen2.5-VL-7B).
 */
export class LocalVisionModel implements VisionModel {
  public readonly id: string;
  public readonly kind = 'local' as const;
  public readonly capabilities: VisionCapabilities = { supportsVision: true };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private model: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private llamaCppModule: any;

  constructor(modelPath: string, mmprojPath?: string, ctxSize = 4096) {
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
      mmprojPath: mmprojPath ?? undefined,
      contextSize: ctxSize,
    });
  }

  async generate(messages: VisionMessage[]): Promise<VisionResponse> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const LlamaChatSession = (this.llamaCppModule as any).LlamaChatSession;
    const session = new LlamaChatSession({ model: this.model });

    const promptParts: string[] = [];
    for (const m of messages) {
      if (m.images && m.images.length > 0) {
        promptParts.push(`[Image: ${m.images.length} image(s)] ${m.text}`);
      } else {
        promptParts.push(`${m.role}: ${m.text}`);
      }
    }
    const prompt = promptParts.join('\n');

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result: any = await session.prompt(prompt, {
      temperature: 0.7,
      topP: 0.9,
    });

    return { text: result.text ?? result.response ?? '' };
  }
}

export function loadLocalModels(dir: string): LocalModelInfo[] {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('fs');
  const path = require('path');
  const models: LocalModelInfo[] = [];

  if (!fs.existsSync(dir)) return models;

  for (const file of fs.readdirSync(dir)) {
    const fullPath = path.join(dir, file);
    if (!fs.statSync(fullPath).isFile()) continue;
    if (!file.endsWith('.gguf')) continue;

    const stat = fs.statSync(fullPath);
    const mmproj = file.replace('.gguf', '.mmproj');
    const mmprojPath = path.join(dir, mmproj);
    const hasVision = fs.existsSync(mmprojPath);

    models.push({
      path: fullPath,
      name: file,
      sizeBytes: stat.size,
      hasVision,
      mmprojPath: hasVision ? mmprojPath : undefined,
    });
  }

  return models;
}
