export type ApprovalDecision = { approved: boolean; reason?: string };

export const DEFAULT_TOOLS = [
  { id: 'capture', name: 'capture', risk: 'read' as const, description: 'Capture screen or region' },
  { id: 'list_windows', name: 'list_windows', risk: 'read' as const, description: 'List open windows' },
  { id: 'read_ax', name: 'read_ax', risk: 'read' as const, description: 'Read accessibility tree' },
  { id: 'click', name: 'click', risk: 'write' as const, description: 'Click at coordinates' },
  { id: 'type', name: 'type', risk: 'write' as const, description: 'Type text' },
  { id: 'press_key', name: 'press_key', risk: 'write' as const, description: 'Press keys' },
  { id: 'run_shell', name: 'run_shell', risk: 'destructive' as const, description: 'Run shell command' },
  { id: 'write_file', name: 'write_file', risk: 'write' as const, description: 'Write a file' },
  { id: 'delete_file', name: 'delete_file', risk: 'destructive' as const, description: 'Delete a file' },
] as const;
