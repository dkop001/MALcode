export { CopilotGraph } from './graph';
export type { AgentSpec, ToolSpec } from './graph';
export type { ToolRisk } from '@copilot/shared';
export { ScreenAnalyst } from './screen-analyst';
export type { ApprovalDecision } from './tools';
export {
  TOOL_RISK_MATRIX,
  toolRisk,
  requiresApproval,
  screenDerived,
  type ToolRiskSpec,
} from './policy';
export type { CopilotState } from './graph';

/**
 * Multi-agent orchestrator built on LangGraph.js.
 *
 * Supervisor routes intents to specialist subgraphs:
 *   ScreenAnalyst (vision, read-only)
 *   ComputerOperator (input, approval-gated)
 *   Developer (shell/files, sandboxed, gated)
 *   Researcher (headless browser, read-only net)
 *   FileOrganizer (fs, gated)
 *
 * All write/destructive tools pass through interrupt() for human approval.
 */
