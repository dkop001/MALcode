import React from 'react';
import { useAppStore } from '@/store/useAppStore';
import type { ApprovalRequest } from '@copilot/shared';

interface ApprovalDialogProps {
  request: ApprovalRequest;
  onResolve: (approved: boolean) => void;
}

export function ApprovalDialog({ request, onResolve }: ApprovalDialogProps) {
  const { setPendingApproval } = useAppStore();

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-slate-800 border border-slate-600 rounded-xl shadow-2xl max-w-md w-full p-6">
        <div className="flex items-start gap-3 mb-4">
          <div className="w-8 h-8 rounded bg-amber-500/20 text-amber-400 flex items-center justify-center text-lg mt-0.5">⚠️</div>
          <div className="flex-1">
            <h3 className="text-lg font-semibold text-slate-100">Agent action needs approval</h3>
            <p className="text-sm text-slate-400 mt-1">{request.reason}</p>
          </div>
        </div>

        <div className="space-y-3 mb-6 text-sm">
          <div className="flex justify-between">
            <span className="text-slate-400">Tool</span>
            <span className="text-slate-200 font-mono text-xs">{request.tool}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Args</span>
            <span className="text-slate-300 font-mono text-xs break-all">{JSON.stringify(request.args)}</span>
          </div>
          {request.targetNode && (
            <div className="flex justify-between">
              <span className="text-slate-400">Target</span>
              <span className="text-slate-300 font-mono text-xs">{request.targetNode.role}: {request.targetNode.name}</span>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-3">
          <button
            onClick={() => {
              onResolve(false);
              setPendingApproval(null);
            }}
            className="px-4 py-2 rounded bg-slate-700 hover:bg-slate-600 text-slate-300 transition"
          >
            Reject
          </button>
          <button
            onClick={() => {
              onResolve(true);
              setPendingApproval(null);
            }}
            className="px-4 py-2 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium transition"
          >
            Approve
          </button>
        </div>
      </div>
    </div>
  );
}
