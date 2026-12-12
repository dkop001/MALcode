import React, { useEffect, useRef, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';
import { api } from '@/lib/api';

export function MarkupOverlay() {
  const { isOverlayOpen, overlayMode, setOverlayOpen } = useAppStore();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drawing, setDrawing] = useState(false);
  const [annotationType, setAnnotationType] = useState<'box' | 'lasso' | 'arrow'>('box');
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!isOverlayOpen) return;
    // listen for close from main (panic etc.)
    const unsub = api.onApprovalRequest(() => {}); // placeholder keep-alive
    return () => unsub();
  }, [isOverlayOpen]);

  const onMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setDrawing(true);
    setStart({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  const onMouseUp = async (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!drawing || !start) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const end = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    setDrawing(false);
    setStart(null);

    const annotations = [
      {
        type: annotationType,
        points: [
          [start.x, start.y],
          [end.x, end.y],
        ],
      },
    ];

    try {
      await api.overlaySubmit?.(annotations);
    } catch (err) {
      // overlaySubmit not yet in preload; close instead
    }
    setOverlayOpen(false);
  };

  if (!isOverlayOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOverlayOpen(false);
      }}
    >
      <canvas
        ref={canvasRef}
        className="overlay-canvas bg-transparent w-full h-full max-w-full max-h-full"
        onMouseDown={onMouseDown}
        onMouseUp={onMouseUp}
      />
      <div className="absolute top-4 left-1/2 -translate-x-1/2 flex gap-2 bg-slate-800/90 backdrop-blur border border-slate-600 rounded-lg p-2">
        <button
          onClick={() => setAnnotationType('box')}
          className={`px-3 py-1 rounded text-sm ${annotationType === 'box' ? 'bg-indigo-500 text-white' : 'text-slate-300 hover:bg-slate-700'}`}
        >
          Box
        </button>
        <button
          onClick={() => setAnnotationType('lasso')}
          className={`px-3 py-1 rounded text-sm ${annotationType === 'lasso' ? 'bg-indigo-500 text-white' : 'text-slate-300 hover:bg-slate-700'}`}
        >
          Lasso
        </button>
        <button
          onClick={() => setAnnotationType('arrow')}
          className={`px-3 py-1 rounded text-sm ${annotationType === 'arrow' ? 'bg-indigo-500 text-white' : 'text-slate-300 hover:bg-slate-700'}`}
        >
          Arrow
        </button>
        <button
          onClick={() => setOverlayOpen(false)}
          className="px-3 py-1 rounded text-sm text-slate-400 hover:text-white"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
