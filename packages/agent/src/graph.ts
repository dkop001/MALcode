import type { ToolRisk } from '@copilot/shared';

export type AgentSpec = {
  name: string;
  role: string;
  systemPrompt: string;
  tools: string[]; // tool ids this agent may call
  modelPreference: 'cloud' | 'local';
};

export type ToolSpec = {
  id: string;
  name: string;
  risk: ToolRisk;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type ApprovalDecision = { approved: boolean; reason?: string };

export class CopilotGraph {
  private agents: Map<string, AgentSpec> = new Map();
  private tools: Map<string, ToolSpec> = new Map();

  registerAgent(spec: AgentSpec) {
    this.agents.set(spec.name, spec);
  }

  registerTool(spec: ToolSpec) {
    this.tools.set(spec.id, spec);
  }

  requiresApproval(toolId: string): boolean {
    const t = this.tools.get(toolId);
    return !!t && (t.risk === 'write' || t.risk === 'destructive');
  }

  // LangGraph graph construction happens here (scaffold).
  build() {
    // TODO: wire @langchain/langgraph StateGraph with HITL interrupts.
    return { agents: Array.from(this.agents.keys()), tools: Array.from(this.tools.keys()) };
  }
}
