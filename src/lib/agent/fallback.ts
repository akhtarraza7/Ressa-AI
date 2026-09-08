import { PeriodName } from "@/lib/period";
import { ToolContext, toolsByName } from "@/lib/agent/tools";
import { ChatMessage, RessaAnswer } from "@/lib/agent/types";

/**
 * Keyword router used when no LLM key is configured. It keeps the app fully
 * usable — the numbers are identical, only the phrasing is templated — and it
 * doubles as a deterministic reference for what the model is expected to do.
 */

type Route = { tool: string; args: Record<string, unknown> };

function detectPeriod(text: string, fallback: PeriodName): PeriodName {
  if (/\btoday\b|\baaj\b/.test(text)) return "today";
  if (/last month|previous month|pichle mahine/.test(text)) return "last_month";
  if (/last week|pichle hafte/.test(text)) return "last_week";
  if (/this month|is mahine|month/.test(text)) return "this_month";
  if (/this week|week|hafte/.test(text)) return "this_week";
  if (/90 days|quarter/.test(text)) return "last_90_days";
  if (/30 days/.test(text)) return "last_30_days";
  if (/this year|year|saal/.test(text)) return "this_year";
  return fallback;
}

function route(text: string): Route {
  const q = text.toLowerCase();
  const period = detectPeriod(q, "this_week");

  if (/^(why|kyun|kyu)\b|why (did|is|are|were)|reason/.test(q)) {
    return { tool: "explain_revenue_change", args: { period: detectPeriod(q, "this_week") } };
  }
  if (/draft|reply|replies|follow.?up|message|win.?back|jawab/.test(q)) {
    const target = /customer|win.?back|quiet|dormant|dropped/.test(q) ? "dormant_customers" : "unanswered_enquiries";
    return { tool: "draft_follow_up_messages", args: { target } };
  }
  if (/enquir|lead|inquiry|unanswered|pending/.test(q)) {
    return { tool: "get_enquiry_health", args: { period } };
  }
  if (/product|item|sold the most|best.?sell|slow|not selling|weak/.test(q)) {
    const dir = /weak|slow|not selling|worst|poor|kam/.test(q) ? "worst" : "best";
    return { tool: "get_product_performance", args: { period: detectPeriod(q, "this_month"), direction: dir } };
  }
  if (/customer|client|buyer|quiet|dormant/.test(q)) {
    if (/quiet|dormant|not ordered|gone|follow/.test(q)) return { tool: "get_dormant_customers", args: {} };
    return { tool: "get_top_customers", args: { period: detectPeriod(q, "this_month") } };
  }
  if (/sale|sales|revenue|earn|turnover|kitna|business kaisa|bikri/.test(q)) {
    if (/how is|how's|kaisa|overall|doing|health|summary|pulse/.test(q)) {
      return { tool: "get_business_pulse", args: { period } };
    }
    return { tool: "get_sales_summary", args: { period: detectPeriod(q, "this_month") } };
  }
  if (/faq|policy|timing|delivery|warranty|about|tone/.test(q)) {
    return { tool: "get_business_profile", args: {} };
  }
  return { tool: "get_business_pulse", args: { period } };
}

export async function answerWithFallback(
  messages: ChatMessage[],
  ctx: ToolContext,
): Promise<RessaAnswer> {
  const question = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
  // Follow-ups like "why did it go down?" carry no subject of their own, so the
  // previous user turn is appended to keep the period/topic in scope.
  const previousUser = [...messages].reverse().filter((m) => m.role === "user")[1]?.content ?? "";
  const routed = route(/\b(it|that|this|uska|wo)\b/.test(question.toLowerCase()) ? `${question} ${previousUser}` : question);

  const tool = toolsByName.get(routed.tool)!;
  const result = await tool.run(routed.args, ctx);

  return {
    answer: result.facts,
    view: result.view,
    suggestedActions: result.suggestedActions ?? [],
    toolsUsed: [tool.name],
    grounded: true,
  };
}
