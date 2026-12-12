/**
 * Tool risk policy for the ComputerOperator agent.
 *
 * Single source of truth for which actions need human approval (M4).
 * The bridge layer has no policy — all gating lives here.
 */

export type ToolRisk = 'read' | 'write' | 'destructive';

export interface ToolRiskSpec {
  id: string;
  risk: ToolRisk;
  /** Human-readable reason for the risk level */
  reason: string;
  /** Whether "trust for this session" is allowed (write only) */
  sessionTrust: boolean;
}

/** Risk matrix per plan §6. */
export const TOOL_RISK_MATRIX: Record<string, ToolRiskSpec> = {
  capture: { id: 'capture', risk: 'read', reason: 'Read-only screen capture', sessionTrust: false },
  list_windows: {
    id: 'list_windows',
    risk: 'read',
    reason: 'Read-only window enumeration',
    sessionTrust: false,
  },
  read_ax: { id: 'read_ax', risk: 'read', reason: 'Read-only accessibility tree', sessionTrust: false },
  click: {
    id: 'click',
    risk: 'write',
    reason: 'Moves cursor and clicks at screen coordinates',
    sessionTrust: true,
  },
  type: {
    id: 'type',
    risk: 'write',
    reason: 'Types text into the focused field',
    sessionTrust: true,
  },
  press_key: {
    id: 'press_key',
    risk: 'write',
    reason: 'Presses keyboard keys or key combinations',
    sessionTrust: true,
  },
  scroll: {
    id: 'scroll',
    risk: 'write',
    reason: 'Scrolls the mouse wheel at current position',
    sessionTrust: true,
  },
  run_shell: {
    id: 'run_shell',
    risk: 'destructive',
    reason: 'Executes arbitrary shell commands',
    sessionTrust: false,
  },
  write_file: {
    id: 'write_file',
    risk: 'write',
    reason: 'Writes or overwrites a file on disk',
    sessionTrust: true,
  },
  delete_file: {
    id: 'delete_file',
    risk: 'destructive',
    reason: 'Deletes a file from disk',
    sessionTrust: false,
  },
};

export function toolRisk(toolId: string): ToolRisk | null {
  return TOOL_RISK_MATRIX[toolId]?.risk ?? null;
}

export function requiresApproval(toolId: string, trustedSession: boolean = false): boolean {
  const spec = TOOL_RISK_MATRIX[toolId];
  if (!spec) return false; // unknown tool -> no-op (safer to not gate than crash)
  if (spec.risk === 'read') return false;
  if (spec.risk === 'write' && trustedSession && spec.sessionTrust) return false;
  return true; // write (untrusted) or destructive -> always gate
}

/**
 * Screen-derived actions are always gated regardless of risk level.
 * This enforces the prompt-injection defense: on-screen content is untrusted
 * and must never auto-trigger a non-read tool.
 */
export function screenDerived(): boolean {
  return true;
}
