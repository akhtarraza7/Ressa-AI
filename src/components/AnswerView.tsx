"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { AnswerView } from "@/lib/agent/types";

function compactInr(input: unknown): string {
  const value = typeof input === "number" ? input : Number(input ?? 0);
  const abs = Math.abs(value);
  if (abs >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (abs >= 1000) return `₹${(value / 1000).toFixed(0)}k`;
  return `₹${value}`;
}

export function AnswerViewPanel({ view }: { view: AnswerView }) {
  const hasContent = view.kpis.length > 0 || view.chart || view.table || view.drafts?.length;
  if (!hasContent) return null;

  return (
    <div className="mt-3 space-y-3">
      {view.kpis.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {view.kpis.map((kpi) => (
            <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="text-[11px] uppercase tracking-wide text-slate-500">{kpi.label}</p>
              <p className="mt-1 text-lg font-semibold text-slate-900">{kpi.value}</p>
              {kpi.delta && (
                <p
                  className={`text-xs ${
                    kpi.delta.direction === "up"
                      ? "text-emerald-600"
                      : kpi.delta.direction === "down"
                        ? "text-rose-600"
                        : "text-slate-500"
                  }`}
                >
                  {kpi.delta.value}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {view.chart && view.chart.data.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <p className="mb-2 text-xs font-medium text-slate-600">{view.chart.title}</p>
          <ResponsiveContainer width="100%" height={200}>
            {view.chart.type === "line" ? (
              <LineChart data={view.chart.data}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={compactInr} tick={{ fontSize: 11 }} width={52} />
                <Tooltip formatter={compactInr} />
                <Line type="monotone" dataKey="value" stroke="#7c3aed" strokeWidth={2} dot={false} />
              </LineChart>
            ) : (
              <BarChart data={view.chart.data}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={0} angle={-12} height={44} textAnchor="end" />
                <YAxis tickFormatter={compactInr} tick={{ fontSize: 11 }} width={52} />
                <Tooltip formatter={compactInr} />
                <Bar dataKey="value" fill="#7c3aed" radius={[4, 4, 0, 0]} />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      )}

      {view.table && view.table.rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <p className="border-b border-slate-100 px-3 py-2 text-xs font-medium text-slate-600">
            {view.table.title}
          </p>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-[11px] uppercase tracking-wide text-slate-500">
                {view.table.columns.map((column) => (
                  <th key={column} className="px-3 py-2 font-medium">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.table.rows.map((row, index) => (
                <tr key={index} className="border-t border-slate-100">
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} className="px-3 py-2 text-slate-700">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {view.drafts && view.drafts.length > 0 && (
        <div className="space-y-2">
          {view.drafts.map((draft, index) => (
            <div key={index} className="rounded-xl border border-violet-200 bg-violet-50 p-3">
              <p className="text-xs font-medium text-violet-800">
                {draft.channel === "whatsapp" ? "WhatsApp" : draft.channel} → {draft.to}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{draft.body}</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => navigator.clipboard.writeText(draft.body)}
                  className="rounded-lg bg-violet-600 px-3 py-1 text-xs font-medium text-white hover:bg-violet-700"
                >
                  Copy
                </button>
                <span className="self-center text-[11px] text-violet-700">
                  Sending happens only after you confirm
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
