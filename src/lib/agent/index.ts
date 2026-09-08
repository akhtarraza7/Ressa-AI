import OpenAI from "openai";
import type {
  ChatCompletionFunctionTool,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";
import type { FunctionParameters } from "openai/resources/shared";

import { ToolContext, tools, toolsByName } from "@/lib/agent/tools";
import { answerWithFallback } from "@/lib/agent/fallback";
import { AnswerView, ChatMessage, RessaAnswer, SuggestedAction } from "@/lib/agent/types";

const MODEL = process.env.RESSA_MODEL ?? "gpt-4o-mini";
const MAX_TOOL_ROUNDS = 4;

function systemPrompt(now: Date): string {
  return [
    "You are Ressa, an AI employee working inside one small business. You are not a general assistant.",
    `Today is ${now.toDateString()}.`,
    "",
    "Hard rules:",
    "- Never state a number, name, date or trend that did not come from a tool result in this conversation. If you do not have it, call a tool. If a tool cannot provide it, say plainly that the data is not in the system.",
    "- Do not invent context about the business. The tools are the only source of truth.",
    "- Answer like a sharp employee reporting to the owner: lead with the number, then the one thing that explains it, then what to do about it. Two to four short sentences. No bullet lists, no markdown, no preamble.",
    "- The owner also sees charts and tables rendered from the same tool result, so do not read out every figure — highlight what matters.",
    "- Amounts are Indian rupees; use lakh/crore phrasing for large amounts.",
    "- Resolve follow-up questions against earlier turns: 'why did it go down', 'what about last month', 'and compared to August' refer to the previously discussed metric and period.",
    "- When something needs doing (unanswered enquiries, a customer gone quiet), offer to act rather than lecturing the owner about best practices.",
    "- Your reply will be spoken aloud, so write it the way you would say it.",
  ].join("\n");
}

function toOpenAITools(): ChatCompletionFunctionTool[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters as FunctionParameters,
    },
  }));
}

function mergeViews(views: AnswerView[]): AnswerView {
  const merged: AnswerView = { kpis: [] };
  for (const view of views) {
    merged.kpis.push(...view.kpis);
    merged.chart = view.chart ?? merged.chart;
    merged.table = view.table ?? merged.table;
    if (view.drafts) merged.drafts = [...(merged.drafts ?? []), ...view.drafts];
  }
  const seen = new Set<string>();
  merged.kpis = merged.kpis.filter((kpi) => !seen.has(kpi.label) && seen.add(kpi.label));
  return merged;
}

export function isLlmConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY);
}

export async function askRessa(messages: ChatMessage[], ctx: ToolContext): Promise<RessaAnswer> {
  if (!isLlmConfigured()) return answerWithFallback(messages, ctx);

  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const thread: ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt(ctx.now) },
    ...messages.map((m) => ({ role: m.role, content: m.content }) as ChatCompletionMessageParam),
  ];

  const views: AnswerView[] = [];
  const suggestedActions: SuggestedAction[] = [];
  const toolsUsed: string[] = [];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const completion = await client.chat.completions.create({
      model: MODEL,
      messages: thread,
      tools: toOpenAITools(),
      temperature: 0.3,
    });

    const choice = completion.choices[0].message;
    thread.push(choice);

    const calls = choice.tool_calls ?? [];
    if (calls.length === 0) {
      return {
        answer: choice.content?.trim() ?? "",
        view: mergeViews(views),
        suggestedActions,
        toolsUsed,
        grounded: toolsUsed.length > 0,
      };
    }

    for (const call of calls) {
      if (call.type !== "function") continue;
      const tool = toolsByName.get(call.function.name);
      if (!tool) {
        thread.push({ role: "tool", tool_call_id: call.id, content: `Unknown tool ${call.function.name}` });
        continue;
      }
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch {
        args = {};
      }
      const result = await tool.run(args, ctx);
      toolsUsed.push(tool.name);
      views.push(result.view);
      if (result.suggestedActions) suggestedActions.push(...result.suggestedActions);
      thread.push({ role: "tool", tool_call_id: call.id, content: result.facts });
    }
  }

  // Ran out of tool rounds: fall back to the facts already gathered rather than
  // letting the model improvise a closing answer without them.
  return answerWithFallback(messages, ctx);
}
