import { z } from 'zod';

export const RectSchema = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
});

export const CaptureResultSchema = z.object({
  png: z.string(),
  width: z.number(),
  height: z.number(),
  scaleFactor: z.number(),
  displayId: z.number(),
});

export const WindowInfoSchema = z.object({
  id: z.string(),
  title: z.string(),
  appName: z.string(),
  bounds: RectSchema,
  displayId: z.number(),
});

export const AxNodeSchema: z.ZodTypeAny = z.lazy(() =>
  z.object({
    role: z.string(),
    name: z.string(),
    value: z.string().optional(),
    bounds: RectSchema,
    children: z.array(z.lazy(() => AxNodeSchema)),
    actionable: z.boolean(),
  })
);

export const ChatMessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant', 'system', 'tool']),
  content: z.string(),
  ts: z.number(),
  agent: z.string().optional(),
  screenRef: z.string().optional(),
  streamId: z.string().optional(),
});

export const ChatChunkSchema = z.object({
  streamId: z.string(),
  type: z.enum(['text', 'text-delta', 'tool_call', 'tool_result', 'done', 'error']),
  delta: z.string().optional(),
  text: z.string().optional(),
  error: z.string().optional(),
  toolName: z.string().optional(),
  toolArgs: z.record(z.unknown()).optional(),
  ts: z.number(),
});

export const VoiceStateSchema = z.object({
  listening: z.boolean(),
  speaking: z.boolean(),
  transcript: z.string().optional(),
  error: z.string().optional(),
});

export const ApprovalRequestSchema = z.object({
  id: z.string(),
  tool: z.string(),
  args: z.record(z.unknown()),
  reason: z.string(),
  screenshot: z.string().optional(),
  targetNode: AxNodeSchema.optional(),
  ts: z.number(),
});

export const SettingsSchema = z.object({
  globalHotkey: z.string(),
  markupHotkey: z.string(),
  voiceHotkey: z.string(),
  panicHotkey: z.string(),
  modelPreference: z.record(z.enum(['cloud', 'local'])),
  cloudModelOverrides: z.record(z.string()), // role -> "provider:model"
  localModelsDir: z.string(),
  voiceEnabled: z.boolean(),
  privacyMode: z.boolean(),
  captureIntervalSec: z.number().int().nonnegative(),
  auditRetentionDays: z.number().int().nonnegative(),
  // provider -> true if key is configured (stored in keytar, not here)
  cloudKeysConfigured: z.record(z.boolean()),
});

export const LocalModelInfoSchema = z.object({
  path: z.string(),
  name: z.string(),
  sizeBytes: z.number(),
  hasVision: z.boolean(),
  mmprojPath: z.string().optional(),
});

export const CloudKeyEntrySchema = z.object({
  provider: z.string(),
  configured: z.boolean(),
});

export type CloudKeyEntry = z.infer<typeof CloudKeyEntrySchema>;
export type Rect = z.infer<typeof RectSchema>;
export type CaptureResult = z.infer<typeof CaptureResultSchema>;
export type WindowInfo = z.infer<typeof WindowInfoSchema>;
export type AxNode = z.infer<typeof AxNodeSchema>;
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type ChatChunk = z.infer<typeof ChatChunkSchema>;
export type VoiceState = z.infer<typeof VoiceStateSchema>;
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;
export type Settings = z.infer<typeof SettingsSchema>;
export type LocalModelInfo = z.infer<typeof LocalModelInfoSchema>;

export const ToolRiskSchema = z.enum(['read', 'write', 'destructive']);
