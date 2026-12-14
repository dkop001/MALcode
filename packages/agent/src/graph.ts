/**
 * CopilotGraph — M6 multi-agent orchestrator built on LangGraph.js.
 *
 * Graph shape:
 *
 *   Supervisor (router/classifier)
 *     ├─ ScreenAnalyst    (vision, read-only)
 *     ├─ ComputerOperator (input, approval-gated)
 *     ├─ Developer        (shell/files/git, sandboxed, gated)
 *     ├─ Researcher       (headless browser, read-only net)
 *     └─ FileOrganizer    (fs, gated)
 *
 * Shared state: { messages, screenContext, plan, pendingApproval, auditRef, currentAgent }
 *
 * Write/destructive tools pass through LangGraph `interrupt()` for human approval.
 * Screen-derived actions are always gated (prompt-injection defense).
 */

import { StateGraph, Annotation, START, END, MemorySaver, interrupt, Command } from '@langchain/langgraph';
import type { ChatMessage, ChatChunk, AxNode, CaptureResult } from '@copilot/shared';
import type {
  ChatModel,
  ResolvedModel,
  ModelGateway,
  ModelResolveError,
} from '@copilot/model';
import {
  TOOL_RISK_MATRIX,
  toolRisk,
  requiresApproval,
  screenDerived,
  type ToolRisk,
} from './policy';
import { ScreenAnalyst } from './screen-analyst';

// ---------------------------------------------------------------------------
// Shared graph state
// ---------------------------------------------------------------------------

export const CopilotState = Annotation.Root({
  messages: Annotation<ChatMessage[]>({
    value: (x: ChatMessage[], y: ChatMessage[]) => [...(x ?? []), ...(y ?? [])],
    default: () => [],
  }),
  screenContext: Annotation<CaptureResult | null>({
    value: (x: CaptureResult | null, y: CaptureResult | null) => y ?? x,
    default: () => null,
  }),
  plan: Annotation<string>({
    value: (x: string, y: string) => y ?? x,
    default: () => '',
  }),
  pendingApproval: Annotation<{
    id: string;
    tool: string;
    args: Record<string, unknown>;
    reason: string;
    screenshot?: string;
    targetNode?: AxNode;
  } | null>({
    value: (x: { id: string; tool: string; args: Record<string, unknown>; reason: string; screenshot?: string; targetNode?: AxNode } | null, y: { id: string; tool: string; args: Record<string, unknown>; reason: string; screenshot?: string; targetNode?: AxNode } | null) => y ?? x,
    default: () => null,
  }),
  auditRef: Annotation<string | null>({
    value: (x: string | null, y: string | null) => y ?? x,
    default: () => null,
  }),
  currentAgent: Annotation<string | null>({
    value: (x: string | null, y: string | null) => y ?? x,
    default: () => null,
  }),
});

// ---------------------------------------------------------------------------
// Agent specs
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// CopilotGraph
// ---------------------------------------------------------------------------

export class CopilotGraph {
  private agents: Map<string, AgentSpec> = new Map();
  private tools: Map<string, ToolSpec> = new Map();
  private gateway: ModelGateway | null = null;
  private compiled: any = null; // CompiledStateGraph

  constructor(gateway: ModelGateway) {
    this.gateway = gateway;
    this.registerDefaultAgents();
    this.registerDefaultTools();
  }

  private registerDefaultAgents() {
    this.registerAgent({
      name: 'supervisor',
      role: 'router',
      systemPrompt:
        'You are the supervisor router for a desktop copilot. Classify the user intent into one of: ' +
        'screen (vision Q&A about the current screen), ' +
        'operator (mouse/keyboard input), ' +
        'developer (shell commands, code, files), ' +
        'researcher (web research), ' +
        'organizer (file organization), ' +
        'or chat (general conversation). ' +
        'Respond with just the role name.',
      tools: [],
      modelPreference: 'cloud',
    });
    this.registerAgent({
      name: 'screen-analyst',
      role: 'screen',
      systemPrompt:
        'You are ScreenAnalyst, a vision assistant. Answer questions about the user\'s screen based on ' +
        'the provided screenshot and accessibility context. Be accurate and concise.',
      tools: ['capture', 'list_windows', 'read_ax'],
      modelPreference: 'cloud',
    });
    this.registerAgent({
      name: 'computer-operator',
      role: 'operator',
      systemPrompt:
        'You are ComputerOperator. You control the desktop via mouse and keyboard input. ' +
        'All write actions require human approval. Describe what you will do before doing it.',
      tools: ['move_mouse', 'click', 'type', 'press_key', 'scroll'],
      modelPreference: 'cloud',
    });
    this.registerAgent({
      name: 'developer',
      role: 'developer',
      systemPrompt:
        'You are Developer. You can run shell commands and manage files. ' +
        'All destructive actions require explicit human approval.',
      tools: ['run_shell', 'write_file', 'delete_file', 'capture', 'list_windows'],
      modelPreference: 'cloud',
    });
    this.registerAgent({
      name: 'researcher',
      role: 'researcher',
      systemPrompt:
        'You are Researcher. You browse the web and research topics. ' +
        'Read-only network access only.',
      tools: ['capture'],
      modelPreference: 'cloud',
    });
    this.registerAgent({
      name: 'file-organizer',
      role: 'organizer',
      systemPrompt:
        'You are FileOrganizer. You organize files and directories. ' +
        'All write actions require human approval.',
      tools: ['write_file', 'delete_file', 'capture', 'list_windows'],
      modelPreference: 'cloud',
    });
  }

  private registerDefaultTools() {
    for (const [id, spec] of Object.entries(TOOL_RISK_MATRIX)) {
      this.registerTool({
        id,
        name: spec.id,
        risk: spec.risk,
        description: spec.reason,
        inputSchema: {},
      });
    }
  }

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

  private classifyTool(text: string): string {
    const lc = text.toLowerCase();
    if (lc.includes('click')) return 'click';
    if (lc.includes('type')) return 'type';
    if (lc.includes('press')) return 'press_key';
    if (lc.includes('scroll')) return 'scroll';
    if (lc.includes('move')) return 'move_mouse';
    return 'click';
  }

  // ---------------------------------------------------------------------------
  // Graph construction
  // ---------------------------------------------------------------------------

  build() {
    if (this.compiled) return this.compiled;

    const gateway = this.gateway!;
    const self = this;

    // --- Supervisor node ---
    async function supervisor(state: typeof CopilotState.State) {
      const lastUserMsg =
        state.messages
          .slice()
          .reverse()
          .find((m) => m.role === 'user')?.content ?? '';

      // Classify intent using the chat model
      let route = 'chat';
      try {
        const model = await gateway.resolve('chat');
        const response = await model.model.generate(
          [
            { role: 'system', content: self.agents.get('supervisor')?.systemPrompt ?? '' },
            { role: 'user', content: `Intent: "${lastUserMsg}"` },
          ],
          { temperature: 0.3 },
        );
        route = (response ?? 'chat').trim().toLowerCase();
        if (!['screen', 'operator', 'developer', 'researcher', 'organizer', 'chat'].includes(route)) {
          route = 'chat';
        }
      } catch (err) {
        // Fallback to keyword-based routing
        const lc = lastUserMsg.toLowerCase();
        if (lc.includes('screen') || lc.includes('see') || lc.includes('look at')) route = 'screen';
        else if (lc.includes('click') || lc.includes('type') || lc.includes('press')) route = 'operator';
        else if (lc.includes('run') || lc.includes('shell') || lc.includes('code')) route = 'developer';
        else if (lc.includes('search') || lc.includes('research') || lc.includes('web')) route = 'researcher';
        else if (lc.includes('organize') || lc.includes('file')) route = 'organizer';
        else route = 'chat';
      }

      const agentMap: Record<string, string> = {
        screen: 'screen-analyst',
        operator: 'computer-operator',
        developer: 'developer',
        researcher: 'researcher',
        organizer: 'file-organizer',
        chat: 'screen-analyst', // default fallback for general chat
      };

      const targetAgent = agentMap[route] ?? 'screen-analyst';

      return {
        currentAgent: targetAgent,
        plan: `Routed to ${targetAgent} for: ${lastUserMsg.slice(0, 80)}`,
      };
    }

    // --- ScreenAnalyst node ---
    async function screenAnalystNode(state: typeof CopilotState.State) {
      const lastUserMsg =
        state.messages
          .slice()
          .reverse()
          .find((m) => m.role === 'user')?.content ?? '';

      // Capture screen if we don't have context
      if (!state.screenContext) {
        return {
          messages: [
            {
              id: `m_${Date.now()}`,
              role: 'assistant',
              content: `I need to see your screen to answer that. Please capture the screen first.`,
              ts: Date.now(),
              agent: 'screen-analyst',
            },
          ],
          currentAgent: 'screen-analyst',
          _goto: 'supervisor',
        };
      }

      try {
        const model = await gateway.resolve('screen');
        const analyst = new ScreenAnalyst(model.model as any);
        const answer = await analyst.askAboutScreen(
          state.screenContext.png,
          lastUserMsg,
        );
        return {
          messages: [
            {
              id: `m_${Date.now()}`,
              role: 'assistant',
              content: answer,
              ts: Date.now(),
              agent: 'screen-analyst',
              screenRef: `capture_${Date.now()}`,
            },
          ],
          currentAgent: 'screen-analyst',
          _goto: 'supervisor',
        };
      } catch (err) {
        const e = err as ModelResolveError;
        return {
          messages: [
            {
              id: `m_${Date.now()}`,
              role: 'assistant',
              content: e.hint || e.message || 'Screen analysis unavailable.',
              ts: Date.now(),
              agent: 'screen-analyst',
            },
          ],
          currentAgent: 'screen-analyst',
          _goto: 'supervisor',
        };
      }
    }

    // --- ComputerOperator node ---
    async function computerOperatorNode(state: typeof CopilotState.State) {
      const lastUserMsg =
        state.messages
          .slice()
          .reverse()
          .find((m) => m.role === 'user')?.content ?? '';

      const toolId = self.classifyTool(lastUserMsg);
      const risk = toolRisk(toolId);
      const gated = risk !== 'read' && requiresApproval(toolId, false);

      if (gated) {
        const approval = interrupt({
          kind: 'approval',
          tool: toolId,
          args: {},
          reason: `ComputerOperator: ${toolId} action requested`,
          screenshot: state.screenContext?.png ?? undefined,
          targetNode: null,
        }) as { approved: boolean; reason?: string };

        if (!approval.approved) {
          return {
            messages: [
              {
                id: `m_${Date.now()}`,
                role: 'assistant',
                content: `Action "${toolId}" was not approved.`,
                ts: Date.now(),
                agent: 'computer-operator',
              },
            ],
            pendingApproval: null,
            currentAgent: 'computer-operator',
            _goto: 'supervisor',
          };
        }
      }

      return {
        messages: [
          {
            id: `m_${Date.now()}`,
            role: 'assistant',
            content: `I would execute "${toolId}" now. Tool execution is handled by the main process.`,
            ts: Date.now(),
            agent: 'computer-operator',
          },
        ],
        currentAgent: 'computer-operator',
        _goto: 'supervisor',
      };
    }

    // --- Developer node ---
    async function developerNode(state: typeof CopilotState.State) {
      const lastUserMsg =
        state.messages
          .slice()
          .reverse()
          .find((m) => m.role === 'user')?.content ?? '';

      try {
        const model = await gateway.resolve('code');
        const response = await model.model.generate(
          [
            { role: 'system', content: 'You are Developer. Help with shell commands and code.' },
            { role: 'user', content: lastUserMsg },
          ],
          { temperature: 0.5 },
        );
        return {
          messages: [
            {
              id: `m_${Date.now()}`,
              role: 'assistant',
              content: response,
              ts: Date.now(),
              agent: 'developer',
            },
          ],
          currentAgent: 'developer',
          _goto: 'supervisor',
        };
      } catch (err) {
        const e = err as ModelResolveError;
        return {
          messages: [
            {
              id: `m_${Date.now()}`,
              role: 'assistant',
              content: e.hint || e.message || 'Developer unavailable.',
              ts: Date.now(),
              agent: 'developer',
            },
          ],
          currentAgent: 'developer',
          _goto: 'supervisor',
        };
      }
    }

    // --- Researcher node ---
    async function researcherNode(state: typeof CopilotState.State) {
      const lastUserMsg =
        state.messages
          .slice()
          .reverse()
          .find((m) => m.role === 'user')?.content ?? '';

      try {
        const model = await gateway.resolve('research');
        const response = await model.model.generate(
          [
            { role: 'system', content: 'You are Researcher. Research topics and summarize findings.' },
            { role: 'user', content: lastUserMsg },
          ],
          { temperature: 0.5 },
        );
        return {
          messages: [
            {
              id: `m_${Date.now()}`,
              role: 'assistant',
              content: response,
              ts: Date.now(),
              agent: 'researcher',
            },
          ],
          currentAgent: 'researcher',
          _goto: 'supervisor',
        };
      } catch (err) {
        const e = err as ModelResolveError;
        return {
          messages: [
            {
              id: `m_${Date.now()}`,
              role: 'assistant',
              content: e.hint || e.message || 'Researcher unavailable.',
              ts: Date.now(),
              agent: 'researcher',
            },
          ],
          currentAgent: 'researcher',
          _goto: 'supervisor',
        };
      }
    }

    // --- FileOrganizer node ---
    async function fileOrganizerNode(state: typeof CopilotState.State) {
      const lastUserMsg =
        state.messages
          .slice()
          .reverse()
          .find((m) => m.role === 'user')?.content ?? '';

      const toolId = 'write_file';
      const gated = requiresApproval(toolId, false);

      if (gated) {
        const approval = interrupt({
          kind: 'approval',
          tool: toolId,
          args: {},
          reason: `FileOrganizer: ${toolId} action requested`,
          screenshot: state.screenContext?.png ?? undefined,
          targetNode: null,
        }) as { approved: boolean; reason?: string };

        if (!approval.approved) {
          return {
            messages: [
              {
                id: `m_${Date.now()}`,
                role: 'assistant',
                content: `Action "${toolId}" was not approved.`,
                ts: Date.now(),
                agent: 'file-organizer',
              },
            ],
            pendingApproval: null,
            currentAgent: 'file-organizer',
            _goto: 'supervisor',
          };
        }
      }

      return {
        messages: [
          {
            id: `m_${Date.now()}`,
            role: 'assistant',
            content: `I would organize files per your request. Tool execution is handled by the main process.`,
            ts: Date.now(),
            agent: 'file-organizer',
          },
        ],
        currentAgent: 'file-organizer',
        _goto: 'supervisor',
      };
    }

    // --- Router: after each specialist, go back to supervisor or end ---
    function routeAfterSpecialist(state: typeof CopilotState.State) {
      const goto = (state as any)._goto ?? 'supervisor';
      delete (state as any)._goto;
      if (goto === '__end__') return END;
      return 'supervisor';
    }

    // Build the graph
    const graph = new StateGraph(CopilotState)
      .addNode('supervisor', supervisor)
      .addNode('screen-analyst', screenAnalystNode)
      .addNode('computer-operator', computerOperatorNode)
      .addNode('developer', developerNode)
      .addNode('researcher', researcherNode)
      .addNode('file-organizer', fileOrganizerNode)
      .addEdge(START, 'supervisor')
      .addConditionalEdges('supervisor', (state) => state.currentAgent ?? 'screen-analyst', {
        'screen-analyst': 'screen-analyst',
        'computer-operator': 'computer-operator',
        developer: 'developer',
        researcher: 'researcher',
        'file-organizer': 'file-organizer',
      })
      .addConditionalEdges('screen-analyst', routeAfterSpecialist)
      .addConditionalEdges('computer-operator', routeAfterSpecialist)
      .addConditionalEdges('developer', routeAfterSpecialist)
      .addConditionalEdges('researcher', routeAfterSpecialist)
      .addConditionalEdges('file-organizer', routeAfterSpecialist);

    this.compiled = graph.compile({ checkpointer: new MemorySaver() });
    return this.compiled;
  }

  // ---------------------------------------------------------------------------
  // Runtime execution
  // ---------------------------------------------------------------------------

  async run(
    userInput: string,
    opts: {
      screenContext?: CaptureResult | null;
      threadId?: string;
      onChunk?: (chunk: ChatChunk) => void;
      onApproval?: (request: {
        id: string;
        tool: string;
        args: Record<string, unknown>;
        reason: string;
        screenshot?: string;
        targetNode?: AxNode;
      }) => Promise<boolean>;
    } = {},
  ) {
    const graph = this.build();
    const threadId = opts.threadId ?? `thread_${Date.now()}`;

    const initialState: typeof CopilotState.State = {
      messages: [{ id: `u_${Date.now()}`, role: 'user', content: userInput, ts: Date.now() }],
      screenContext: opts.screenContext ?? null,
      plan: '',
      pendingApproval: null,
      auditRef: null,
      currentAgent: null,
    };

    const config = { configurable: { threadId } };

    try {
      const result = await graph.invoke(initialState, config);
      return {
        messages: result.messages ?? [],
        screenContext: result.screenContext ?? null,
        plan: result.plan ?? '',
        auditRef: result.auditRef ?? null,
      };
    } catch (err) {
      // LangGraph throws GraphInterrupt when interrupt() is called
      if (err && (err as any).name === 'GraphInterrupt') {
        const interruptData = (err as any).data ?? {};
        return {
          interrupt: true,
          pendingApproval: {
            id: interruptData.id ?? `approval_${Date.now()}`,
            tool: interruptData.tool ?? 'unknown',
            args: interruptData.args ?? {},
            reason: interruptData.reason ?? 'Approval required',
            screenshot: interruptData.screenshot,
            targetNode: interruptData.targetNode,
          },
          messages: [],
        };
      }
      throw err;
    }
  }

  async resume(
    threadId: string,
    decision: { approved: boolean; reason?: string },
  ) {
    const graph = this.build();
    const config = { configurable: { threadId } };

    const result = await graph.invoke(
      new Command({ resume: decision }),
      config,
    );

    return {
      messages: result.messages ?? [],
      screenContext: result.screenContext ?? null,
      plan: result.plan ?? '',
      auditRef: result.auditRef ?? null,
    };
  }
}
