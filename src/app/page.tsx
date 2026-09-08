"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { AnswerViewPanel } from "@/components/AnswerView";
import { speak, useVoice } from "@/hooks/useVoice";
import type { AnswerView, RessaAnswer, SuggestedAction } from "@/lib/agent/types";

type Turn = {
  role: "user" | "assistant";
  content: string;
  view?: AnswerView;
  suggestedActions?: SuggestedAction[];
};

type Briefing = {
  business: { name: string };
  headline: string;
  alerts: { text: string; prompt: string }[];
};

const STARTERS = [
  "How is my business doing this week?",
  "How much sales did we do last month?",
  "Which product sold the most?",
  "Which enquiries haven't been answered?",
];

export default function Home() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [briefing, setBriefing] = useState<Briefing | null>(null);
  const [voiceReplies, setVoiceReplies] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);

  const send = useCallback(
    async (text: string) => {
      const question = text.trim();
      if (!question || busy) return;

      const history = [...turns, { role: "user" as const, content: question }];
      setTurns(history);
      setInput("");
      setBusy(true);

      try {
        const response = await fetch("/api/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: history.map(({ role, content }) => ({ role, content })),
          }),
        });
        const data = (await response.json()) as RessaAnswer & { error?: string };
        if (data.error) {
          setTurns([...history, { role: "assistant", content: data.error }]);
          return;
        }
        setTurns([
          ...history,
          {
            role: "assistant",
            content: data.answer,
            view: data.view,
            suggestedActions: data.suggestedActions,
          },
        ]);
        if (voiceReplies) speak(data.answer);
      } catch {
        setTurns([...history, { role: "assistant", content: "I could not reach the business data just now." }]);
      } finally {
        setBusy(false);
      }
    },
    [busy, turns, voiceReplies],
  );

  const voice = useVoice(send);

  useEffect(() => {
    fetch("/api/pulse")
      .then((r) => r.json())
      .then((data) => {
        if (!data?.pulse) return;
        const { sales, enquiries, dormantCustomers } = data.pulse;
        const change = sales.comparison.revenueChangePct;
        const alerts: Briefing["alerts"] = [];
        if (enquiries.awaitingFollowUp > 0) {
          alerts.push({
            text: `${enquiries.awaitingFollowUp} enquiries have not received a follow-up`,
            prompt: "Which enquiries haven't been answered, and draft replies for the top ones",
          });
        }
        if (dormantCustomers.length > 0) {
          const top = dormantCustomers[0];
          alerts.push({
            text: `${top.name} hasn't ordered in ${top.daysSinceLastOrder} days`,
            prompt: `Why has ${top.name} stopped ordering, and draft a win-back message`,
          });
        }
        if (change !== null && change < 0) {
          alerts.push({ text: `Sales are ${Math.abs(change)}% down this week`, prompt: "Why did sales drop this week?" });
        }
        setBriefing({
          business: data.business,
          headline:
            change === null
              ? `${sales.orders} orders so far ${sales.period}`
              : `Sales ${change >= 0 ? "up" : "down"} ${Math.abs(change)}% ${sales.period} vs ${sales.comparison.period}`,
          alerts,
        });
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: "smooth" });
  }, [turns, busy]);

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-4 p-4 sm:p-6">
      <header className="rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-600 p-5 text-white">
        <p className="text-xs uppercase tracking-[0.2em] text-violet-200">Ressa · your AI employee</p>
        <h1 className="mt-1 text-2xl font-semibold">{briefing?.business.name ?? "Loading your business…"}</h1>
        {briefing && <p className="mt-1 text-sm text-violet-100">{briefing.headline}</p>}
        {briefing && briefing.alerts.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {briefing.alerts.map((alert) => (
              <button
                key={alert.text}
                type="button"
                onClick={() => send(alert.prompt)}
                className="rounded-full bg-white/15 px-3 py-1 text-xs font-medium text-white hover:bg-white/25"
              >
                {alert.text}
              </button>
            ))}
          </div>
        )}
      </header>

      <div ref={threadRef} className="flex-1 space-y-4 overflow-y-auto">
        {turns.length === 0 && (
          <div className="rounded-2xl border border-dashed border-slate-300 p-5">
            <p className="text-sm text-slate-600">
              Talk to your business. Ask about sales, products, customers or enquiries — every answer is
              computed from your own data.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {STARTERS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => send(starter)}
                  className="rounded-full border border-slate-300 px-3 py-1 text-xs text-slate-700 hover:border-violet-400 hover:text-violet-700"
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn, index) => (
          <div key={index}>
            {turn.role === "user" ? (
              <p className="ml-auto w-fit max-w-[85%] rounded-2xl bg-slate-900 px-4 py-2 text-sm text-white">
                {turn.content}
              </p>
            ) : (
              <div className="max-w-full">
                <p className="w-fit max-w-[95%] whitespace-pre-wrap rounded-2xl bg-slate-100 px-4 py-2 text-sm text-slate-900">
                  {turn.content}
                </p>
                {turn.view && <AnswerViewPanel view={turn.view} />}
                {turn.suggestedActions && turn.suggestedActions.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {turn.suggestedActions.map((action) => (
                      <button
                        key={action.label}
                        type="button"
                        onClick={() => send(action.prompt)}
                        className="rounded-full border border-violet-300 px-3 py-1 text-xs text-violet-700 hover:bg-violet-50"
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}

        {busy && <p className="text-sm text-slate-500">Analysing your business…</p>}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          send(input);
        }}
        className="sticky bottom-0 flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2"
      >
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Ask Ressa about your business…"
          className="flex-1 bg-transparent px-3 py-2 text-sm outline-none"
        />
        {voice.supported && (
          <button
            type="button"
            onMouseDown={voice.start}
            onMouseUp={voice.stop}
            onTouchStart={voice.start}
            onTouchEnd={voice.stop}
            className={`rounded-full px-3 py-2 text-sm ${voice.listening ? "bg-rose-100 text-rose-700" : "bg-slate-100 text-slate-700"}`}
            title="Hold to talk"
          >
            {voice.listening ? "Listening…" : "🎙"}
          </button>
        )}
        <button
          type="button"
          onClick={() => setVoiceReplies((value) => !value)}
          className={`rounded-full px-3 py-2 text-xs ${voiceReplies ? "bg-violet-100 text-violet-700" : "bg-slate-100 text-slate-600"}`}
          title="Speak answers aloud"
        >
          🔊
        </button>
        <button
          type="submit"
          disabled={busy}
          className="rounded-full bg-violet-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Ask
        </button>
      </form>
    </main>
  );
}
