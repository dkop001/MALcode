/**
 * Approval flow for ComputerOperator (M4).
 *
 * Maintains a map of pending approval requests (id → resolver).
 * When a write/destructive tool is about to execute, main sends
 * APPROVAL_REQUEST to the renderer with tool/args/reason/screenshot + focused
 * AX node. The renderer shows the ApprovalDialog; user approves/rejects;
 * main resolves the promise and the tool proceeds or is cancelled.
 *
 * Pending approvals time out after 60s (auto-reject) and are cancelled on
 * panic kill.
 */

import { ipcMain, BrowserWindow } from 'electron';
import log from 'electron-log';
import { IPC_CHANNELS, type ApprovalRequest, type AxNode } from '@copilot/shared';
import { getDB, type ApprovalRecord } from './db';

export type ApprovalResolver = (approved: boolean) => void;

interface PendingApproval {
  id: string;
  resolver: ApprovalResolver;
  timeout: NodeJS.Timeout;
}

const APPROVAL_TIMEOUT_MS = 60_000;

const pending: Map<string, PendingApproval> = new Map();
let agentsHalted = false;

/** Set by panic handler to halt all agent input. */
export function haltAgents() {
  agentsHalted = true;
  // Reject all pending approvals
  for (const [id, p] of pending) {
    clearTimeout(p.timeout);
    p.resolver(false);
  }
  pending.clear();
  log.warn('All agents halted; pending approvals rejected');
}

/** Check whether agents are halted (panic). */
export function isHalted(): boolean {
  return agentsHalted;
}

/**
 * Create an approval request and wait for the user's decision.
 * Returns true if approved, false if rejected/expired/halted.
 * Throws if agents are halted.
 */
export async function requestApproval(
  tool: string,
  args: Record<string, unknown>,
  reason: string,
  screenshot?: string,
  targetNode?: AxNode,
): Promise<boolean> {
  if (agentsHalted) {
    throw new Error('Agents halted by panic kill');
  }

  return new Promise((resolve) => {
    const id = `approval_${Date.now()}_${Math.random().toString(36).slice(2)}`;

    const request: ApprovalRequest = {
      id,
      tool,
      args,
      reason,
      screenshot: screenshot ?? undefined,
      targetNode: targetNode ?? undefined,
      ts: Date.now(),
    };

    // Persist to audit/approvals table
    try {
      const db = getDB();
      db.recordApproval({ tool, args: JSON.stringify(args), reason, screenshot: request.screenshot });
    } catch (err) {
      log.warn('Failed to persist approval:', err);
    }

    // Send request to renderer (main window)
    const mainWindow = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents);
    if (mainWindow) {
      mainWindow.webContents.send(IPC_CHANNELS.APPROVAL_REQUEST, request);
    } else {
      log.warn('No main window to send approval request');
      resolve(false);
      return;
    }

    const timeout = setTimeout(() => {
      pending.delete(id);
      resolve(false);
      try {
        getDB().resolveApproval(id, 'expired');
      } catch (err) {
        log.warn('Failed to expire approval:', err);
      }
      log.warn(`Approval ${id} expired (timeout)`);
    }, APPROVAL_TIMEOUT_MS);

    pending.set(id, { id, resolver: resolve as ApprovalResolver, timeout });
  });
}

/** Resolve a pending approval from the renderer. */
export function resolveApproval(id: string, approved: boolean): void {
  const p = pending.get(id);
  if (!p) {
    log.warn(`Approval ${id} not found (already resolved or expired)`);
    return;
  }
  clearTimeout(p.timeout);
  pending.delete(id);

  try {
    getDB().resolveApproval(id, approved ? 'approved' : 'rejected');
  } catch (err) {
    log.warn('Failed to resolve approval in DB:', err);
  }

  p.resolver(approved);
  log.info(`Approval ${id}: ${approved ? 'approved' : 'rejected'}`);
}

/** Get all pending approval IDs (for panic cleanup). */
export function pendingCount(): number {
  return pending.size;
}
