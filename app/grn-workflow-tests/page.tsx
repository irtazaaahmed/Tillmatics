'use client';

import React, { useState } from 'react';
import { FlaskConical, RotateCw, CheckCircle2, XCircle } from 'lucide-react';
import { runGrnWorkflowTests } from '@/lib/grn-workflow-tests';

export default function GrnWorkflowTestsPage() {
  const [results, setResults] = useState(() => runGrnWorkflowTests());
  const [ranAt, setRanAt] = useState(() => new Date());

  const rerun = () => {
    setResults(runGrnWorkflowTests());
    setRanAt(new Date());
  };

  const passed = results.filter((r) => r.passed).length;
  const total = results.length;
  const allGreen = passed === total;

  return (
    <main className="min-h-screen bg-white text-gray-900">
      <div className="mx-auto max-w-4xl px-4 py-10">
        {/* Header */}
        <div className="flex flex-col gap-4 border-b border-gray-200 pb-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gray-900 text-white">
              <FlaskConical size={18} />
            </div>
            <div>
              <h1 className="text-balance text-xl font-bold leading-tight">Goods-Receipt Workflow Tests</h1>
              <p className="mt-1 text-[13px] leading-relaxed text-gray-500">
                Spec §25 — {total} automated cases exercising the live, transactional store.
              </p>
            </div>
          </div>
          <button
            onClick={rerun}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-gray-900 px-4 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-gray-700"
          >
            <RotateCw size={15} />
            Re-run
          </button>
        </div>

        {/* Summary */}
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <div
            className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-bold ${
              allGreen ? 'border-gray-900 bg-gray-900 text-white' : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {allGreen ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
            {passed} / {total} passed
          </div>
          <div
            className="h-2 flex-1 overflow-hidden rounded-full bg-gray-100"
            role="progressbar"
            aria-valuenow={passed}
            aria-valuemin={0}
            aria-valuemax={total}
          >
            <div
              className={`h-full rounded-full transition-all ${allGreen ? 'bg-gray-900' : 'bg-red-500'}`}
              style={{ width: `${total ? (passed / total) * 100 : 0}%` }}
            />
          </div>
          <span className="text-[12px] tabular-nums text-gray-400">Last run {ranAt.toLocaleTimeString()}</span>
        </div>

        {/* Cases */}
        <ul className="mt-8 flex flex-col gap-3">
          {results.map((r) => (
            <li
              key={r.id}
              className={`overflow-hidden rounded-xl border ${r.passed ? 'border-gray-200' : 'border-red-200'}`}
            >
              <div className="flex items-center gap-3 px-4 py-3">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    r.passed ? 'bg-gray-900 text-white' : 'bg-red-500 text-white'
                  }`}
                >
                  {r.id}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold">{r.name}</p>
                  <p className="text-[11px] uppercase tracking-wide text-gray-400">{r.category}</p>
                </div>
                {r.passed ? (
                  <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-gray-500">
                    <CheckCircle2 size={15} /> Pass
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-red-600">
                    <XCircle size={15} /> Fail
                  </span>
                )}
              </div>

              {/* Checks */}
              {!r.passed && (
                <div className="border-t border-red-100 bg-red-50/50 px-4 py-3">
                  {r.error && (
                    <p className="mb-2 rounded-md bg-red-100 px-2.5 py-1.5 font-mono text-[12px] text-red-800">
                      {r.error}
                    </p>
                  )}
                  <ul className="flex flex-col gap-1.5">
                    {r.checks.map((c, i) => (
                      <li key={i} className="flex items-start gap-2 text-[12px] leading-relaxed">
                        {c.ok ? (
                          <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-gray-400" />
                        ) : (
                          <XCircle size={14} className="mt-0.5 shrink-0 text-red-500" />
                        )}
                        <span className={c.ok ? 'text-gray-500' : 'font-medium text-red-700'}>
                          {c.label}
                          {!c.ok && c.detail ? <span className="text-gray-500"> — {c.detail}</span> : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          ))}
        </ul>

        <p className="mt-8 text-[12px] leading-relaxed text-gray-400">
          Each case resets the store to its seeded baseline and runs against the same mutations the
          Inventory UI calls — receiving, corrections, amendments, cancellations, returns, and the
          permission / separation-of-duties gates. A green board means the workflow is transactional
          and server-validated end to end.
        </p>
      </div>
    </main>
  );
}
