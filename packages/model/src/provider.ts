export interface ProviderCapability {
  supportsVision: boolean;
  supportsTools: boolean;
  supportsStreaming: boolean;
}

export interface ModelProvider {
  id: string;
  kind: 'cloud' | 'local';
  role: string;
  capability: ProviderCapability;
  // Streaming chat completion. Implementation-specific; normalized upstream.
  createChat: unknown;
}
