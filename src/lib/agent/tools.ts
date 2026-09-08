import { prisma } from "@/lib/db";
import { direction, formatInr, formatLakh, formatPct } from "@/lib/format";
import {
  explainRevenueChange,
  getBusinessPulse,
  getDormantCustomers,
  getEnquiryHealth,
  getProductPerformance,
  getSalesSummary,
  getTopCustomers,
} from "@/lib/metrics";
import { PeriodName, isPeriodName } from "@/lib/period";
import { AnswerView, SuggestedAction } from "@/lib/agent/types";

export type ToolResult = {
  /** Compact factual digest handed back to the model to narrate. */
  facts: string;
  view: AnswerView;
  suggestedActions?: SuggestedAction[];
};

export type ToolContext = { businessId: string; now: Date };

export type ToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
};

const PERIOD_ENUM = [
  "today",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "last_30_days",
  "last_90_days",
  "this_year",
];

function periodArg(args: Record<string, unknown>, fallback: PeriodName = "this_month"): PeriodName {
  const value = args.period;
  return typeof value === "string" && isPeriodName(value) ? value : fallback;
}

function periodParam(description: string) {
  return {
    type: "object",
    properties: {
      period: { type: "string", enum: PERIOD_ENUM, description },
    },
    required: ["period"],
  };
}

const salesView = (summary: Awaited<ReturnType<typeof getSalesSummary>>): AnswerView => ({
  kpis: [
    {
      label: `Revenue (${summary.period})`,
      value: formatLakh(summary.revenue),
      delta: {
        value: `${formatPct(summary.comparison.revenueChangePct)} vs ${summary.comparison.period}`,
        direction: direction(summary.comparison.revenueChangePct),
      },
    },
    { label: "Orders", value: String(summary.orders), delta: { value: formatPct(summary.comparison.orderChangePct), direction: direction(summary.comparison.orderChangePct) } },
    { label: "Average order value", value: formatInr(summary.averageOrderValue) },
    { label: "Customers who bought", value: String(summary.uniqueCustomers) },
  ],
  chart: {
    type: "line",
    title: `Daily revenue — ${summary.period}`,
    valuePrefix: "₹",
    data: summary.series.map((point) => ({ label: point.date.slice(5), value: point.revenue })),
  },
});

export const tools: ToolDefinition[] = [
  {
    name: "get_business_pulse",
    description:
      "Overall health check for a period: revenue vs previous period, enquiry backlog, top products and customers who have gone quiet. Use for broad questions like 'how is my business doing this week?'.",
    parameters: periodParam("Period to summarise. Default to this_week for 'how is business doing'."),
    run: async (args, ctx) => {
      const period = periodArg(args, "this_week");
      const pulse = await getBusinessPulse(ctx.businessId, period, ctx.now);
      const view = salesView(pulse.sales);
      view.kpis.push({
        label: "Enquiries awaiting follow-up",
        value: String(pulse.enquiries.awaitingFollowUp),
      });
      view.table = {
        title: `Best sellers — ${pulse.sales.period}`,
        columns: ["Product", "Units", "Revenue"],
        rows: pulse.topProducts.map((p) => [p.name, String(p.unitsSold), formatInr(p.revenue)]),
      };

      const facts = [
        `Period: ${pulse.sales.period}. Revenue ${formatInr(pulse.sales.revenue)} from ${pulse.sales.orders} orders (${formatPct(pulse.sales.comparison.revenueChangePct)} vs ${pulse.sales.comparison.period}: ${formatInr(pulse.sales.comparison.revenue)}).`,
        `Enquiries received: ${pulse.enquiries.received}; awaiting follow-up overall: ${pulse.enquiries.awaitingFollowUp}; median response time: ${pulse.enquiries.medianResponseHours ?? "n/a"} hours.`,
        `Top products: ${pulse.topProducts.map((p) => `${p.name} (${p.unitsSold} units, ${formatInr(p.revenue)})`).join("; ") || "none"}.`,
        `Customers gone quiet: ${pulse.dormantCustomers.map((c) => `${c.name}, last order ${c.daysSinceLastOrder} days ago, usually every ${c.averageGapDays ?? "?"} days, lifetime ${formatInr(c.revenue)}`).join("; ") || "none"}.`,
      ].join("\n");

      const suggestedActions: SuggestedAction[] = [];
      if (pulse.enquiries.awaitingFollowUp > 0) {
        suggestedActions.push({ label: "Draft follow-ups for waiting enquiries", prompt: "Draft follow-up messages for the enquiries that haven't been answered" });
      }
      if (pulse.dormantCustomers.length > 0) {
        suggestedActions.push({ label: `Win back ${pulse.dormantCustomers[0].name}`, prompt: "Draft a message to win back my customers who have gone quiet" });
      }
      suggestedActions.push({ label: "Why did it change?", prompt: `Why did sales change ${period.replace(/_/g, " ")}?` });

      return { facts, view, suggestedActions };
    },
  },
  {
    name: "get_sales_summary",
    description:
      "Revenue, order count, units, average order value and a daily revenue series for a period, with comparison to the previous period. Use for 'how much sales did we do last month?'.",
    parameters: periodParam("Period to report on."),
    run: async (args, ctx) => {
      const summary = await getSalesSummary(ctx.businessId, periodArg(args), ctx.now);
      const facts = `Period ${summary.period}: revenue ${formatInr(summary.revenue)}, ${summary.orders} orders, ${summary.unitsSold} units, average order value ${formatInr(summary.averageOrderValue)}, ${summary.uniqueCustomers} distinct customers. Previous period ${summary.comparison.period}: revenue ${formatInr(summary.comparison.revenue)} across ${summary.comparison.orders} orders. Revenue change ${formatPct(summary.comparison.revenueChangePct)}.`;
      return {
        facts,
        view: salesView(summary),
        suggestedActions: [
          { label: "Best-selling products", prompt: "Which products sold the most in that period?" },
          { label: "Why did it change?", prompt: "Why did sales change in that period?" },
        ],
      };
    },
  },
  {
    name: "get_product_performance",
    description:
      "Ranks products by revenue for a period, best or worst first, including each product's revenue in the previous period. Use for 'which product sold the most' or 'which products are not selling'.",
    parameters: {
      type: "object",
      properties: {
        period: { type: "string", enum: PERIOD_ENUM },
        direction: { type: "string", enum: ["best", "worst"], description: "best = highest revenue first, worst = weakest first (includes catalogue products with no sales)" },
        limit: { type: "number", description: "How many products to return (default 5)" },
      },
      required: ["period", "direction"],
    },
    run: async (args, ctx) => {
      const dir = args.direction === "worst" ? "worst" : "best";
      const limit = typeof args.limit === "number" ? Math.min(args.limit, 10) : 5;
      const result = await getProductPerformance(ctx.businessId, periodArg(args), { direction: dir, limit }, ctx.now);
      const facts = `${dir === "best" ? "Best" : "Weakest"} products for ${result.period}: ${result.products
        .map((p) => `${p.name} — ${p.unitsSold} units, ${formatInr(p.revenue)} (previous period ${formatInr(p.revenuePreviousPeriod)}, ${formatPct(p.revenueChangePct)})`)
        .join("; ")}`;
      return {
        facts,
        view: {
          kpis: result.products.slice(0, 1).map((p) => ({
            label: dir === "best" ? `Top product — ${result.period}` : `Weakest product — ${result.period}`,
            value: p.name,
            delta: { value: `${p.unitsSold} units · ${formatInr(p.revenue)}`, direction: direction(p.revenueChangePct) },
          })),
          chart: {
            type: "bar",
            title: `Product revenue — ${result.period}`,
            valuePrefix: "₹",
            data: result.products.map((p) => ({ label: p.name, value: p.revenue })),
          },
          table: {
            title: "Product detail",
            columns: ["Product", "Units", "Revenue", "vs previous"],
            rows: result.products.map((p) => [p.name, String(p.unitsSold), formatInr(p.revenue), formatPct(p.revenueChangePct)]),
          },
        },
        suggestedActions: [
          { label: dir === "best" ? "Show weak performers" : "Show best sellers", prompt: dir === "best" ? "Which products are performing weakest?" : "Which products sold the most?" },
        ],
      };
    },
  },
  {
    name: "get_top_customers",
    description: "Highest-spending customers in a period with order counts and recency.",
    parameters: {
      type: "object",
      properties: {
        period: { type: "string", enum: PERIOD_ENUM },
        limit: { type: "number" },
      },
      required: ["period"],
    },
    run: async (args, ctx) => {
      const limit = typeof args.limit === "number" ? Math.min(args.limit, 10) : 5;
      const customers = await getTopCustomers(ctx.businessId, periodArg(args), limit, ctx.now);
      const facts = `Top customers: ${customers.map((c) => `${c.name} — ${formatInr(c.revenue)} across ${c.orders} orders, last order ${c.daysSinceLastOrder} days ago`).join("; ") || "no orders in this period"}`;
      return {
        facts,
        view: {
          kpis: [],
          table: {
            title: "Top customers",
            columns: ["Customer", "Revenue", "Orders", "Last order"],
            rows: customers.map((c) => [c.name, formatInr(c.revenue), String(c.orders), c.daysSinceLastOrder === null ? "—" : `${c.daysSinceLastOrder} days ago`]),
          },
          chart: {
            type: "bar",
            title: "Revenue by customer",
            valuePrefix: "₹",
            data: customers.map((c) => ({ label: c.name, value: c.revenue })),
          },
        },
      };
    },
  },
  {
    name: "get_dormant_customers",
    description:
      "Customers who used to order regularly and have gone quiet, judged against each customer's own ordering rhythm. Use for 'who should I follow up with' or win-back questions.",
    parameters: { type: "object", properties: { limit: { type: "number" } } },
    run: async (args, ctx) => {
      const limit = typeof args.limit === "number" ? Math.min(args.limit, 10) : 5;
      const customers = await getDormantCustomers(ctx.businessId, { limit }, ctx.now);
      const facts = customers.length
        ? `Dormant customers: ${customers.map((c) => `${c.name} (${c.phone}) last ordered ${c.daysSinceLastOrder} days ago, normally orders every ${c.averageGapDays} days, lifetime value ${formatInr(c.revenue)}`).join("; ")}`
        : "No customers are overdue relative to their usual ordering pattern.";
      return {
        facts,
        view: {
          kpis: customers.slice(0, 1).map((c) => ({
            label: "Most valuable customer gone quiet",
            value: c.name,
            delta: { value: `${c.daysSinceLastOrder} days since last order`, direction: "down" },
          })),
          table: {
            title: "Customers gone quiet",
            columns: ["Customer", "Last order", "Usual gap", "Lifetime value"],
            rows: customers.map((c) => [c.name, `${c.daysSinceLastOrder} days ago`, c.averageGapDays ? `${c.averageGapDays} days` : "—", formatInr(c.revenue)]),
          },
        },
        suggestedActions: customers.length
          ? [{ label: "Draft win-back messages", prompt: "Draft win-back messages for these customers" }]
          : [],
      };
    },
  },
  {
    name: "get_enquiry_health",
    description:
      "Enquiry and lead pipeline: how many came in, how many are still awaiting a reply, median response time, and the hottest waiting leads ranked by value and waiting time.",
    parameters: periodParam("Period for enquiry counts."),
    run: async (args, ctx) => {
      const health = await getEnquiryHealth(ctx.businessId, periodArg(args, "this_week"), ctx.now);
      const facts = [
        `${health.period}: ${health.received} enquiries received, ${health.responded} answered, median response ${health.medianResponseHours ?? "n/a"} hours.`,
        `${health.awaitingFollowUp} enquiries are still waiting for a reply overall.`,
        `Hottest waiting leads: ${health.hotLeads.map((l) => `${l.contactName} (${l.contactPhone}) — ${formatInr(l.estimatedValue)} potential, waiting ${Math.round(l.hoursWaiting)}h, asked: "${l.message}"`).join("; ") || "none"}`,
      ].join("\n");
      return {
        facts,
        view: {
          kpis: [
            { label: "Awaiting follow-up", value: String(health.awaitingFollowUp) },
            { label: `Received (${health.period})`, value: String(health.received) },
            { label: "Median response", value: health.medianResponseHours === null ? "—" : `${health.medianResponseHours} h` },
          ],
          table: {
            title: "Hottest leads waiting",
            columns: ["Lead", "Potential value", "Waiting", "Asked"],
            rows: health.hotLeads.map((l) => [l.contactName, formatInr(l.estimatedValue), `${Math.round(l.hoursWaiting)} h`, l.message]),
          },
        },
        suggestedActions: health.hotLeads.length
          ? [{ label: "Draft replies to these leads", prompt: "Draft replies for the leads that are waiting" }]
          : [],
      };
    },
  },
  {
    name: "explain_revenue_change",
    description:
      "Attributes a revenue increase or drop to the specific customers and products that moved, plus order-count, average-order-value and enquiry changes. Use whenever the owner asks 'why'.",
    parameters: periodParam("Period whose change should be explained."),
    run: async (args, ctx) => {
      const explanation = await explainRevenueChange(ctx.businessId, periodArg(args, "this_week"), ctx.now);
      const facts = [
        `${explanation.period}: ${formatInr(explanation.revenue)} vs ${explanation.comparisonPeriod}: ${formatInr(explanation.comparisonRevenue)} (${formatPct(explanation.changePct)}, ${formatInr(explanation.delta)}).`,
        `Order count changed by ${explanation.orderCountDelta}; average order value changed by ${formatInr(explanation.averageOrderValueDelta)}; enquiries changed by ${explanation.enquiryDelta}.`,
        `Customer movements: ${explanation.customerDrivers.map((d) => `${d.label} ${formatInr(d.delta)} (${formatInr(d.previousRevenue)} → ${formatInr(d.currentRevenue)})`).join("; ")}`,
        `Product movements: ${explanation.productDrivers.map((d) => `${d.label} ${formatInr(d.delta)}`).join("; ")}`,
      ].join("\n");
      return {
        facts,
        view: {
          kpis: [
            {
              label: `${explanation.period} vs ${explanation.comparisonPeriod}`,
              value: formatLakh(explanation.revenue),
              delta: { value: `${formatPct(explanation.changePct)} (${formatInr(explanation.delta)})`, direction: direction(explanation.delta) },
            },
            { label: "Order count change", value: String(explanation.orderCountDelta) },
            { label: "Enquiry change", value: String(explanation.enquiryDelta) },
          ],
          chart: {
            type: "bar",
            title: "What moved the revenue (by customer)",
            valuePrefix: "₹",
            data: explanation.customerDrivers.map((d) => ({ label: d.label, value: d.delta })),
          },
          table: {
            title: "Customer movement detail",
            columns: ["Customer", explanation.comparisonPeriod, explanation.period, "Change"],
            rows: explanation.customerDrivers.map((d) => [d.label, formatInr(d.previousRevenue), formatInr(d.currentRevenue), formatInr(d.delta)]),
          },
        },
        suggestedActions: [{ label: "Draft win-back messages", prompt: "Draft messages for the customers who dropped off" }],
      };
    },
  },
  {
    name: "draft_follow_up_messages",
    description:
      "Prepares ready-to-send WhatsApp follow-ups for either unanswered enquiries or customers who have gone quiet. Returns real contact names and numbers from the business data; the owner still confirms before anything is sent.",
    parameters: {
      type: "object",
      properties: {
        target: { type: "string", enum: ["unanswered_enquiries", "dormant_customers"] },
        limit: { type: "number" },
      },
      required: ["target"],
    },
    run: async (args, ctx) => {
      const limit = typeof args.limit === "number" ? Math.min(args.limit, 5) : 3;
      const business = await prisma.business.findUniqueOrThrow({ where: { id: ctx.businessId } });

      if (args.target === "dormant_customers") {
        const customers = await getDormantCustomers(ctx.businessId, { limit }, ctx.now);
        const drafts = customers.map((c) => ({
          to: `${c.name} (${c.phone})`,
          channel: "whatsapp",
          body: `Namaste ${c.name.split(" ")[0]} ji, this is ${business.name}. We noticed it has been ${c.daysSinceLastOrder} days since your last order. Do you need a restock of your usual items? We can hold current rates and deliver this week.`,
        }));
        return {
          facts: `Prepared ${drafts.length} win-back drafts for: ${customers.map((c) => c.name).join(", ")}. Brand tone: ${business.brandTone}.`,
          view: { kpis: [{ label: "Drafts ready", value: String(drafts.length) }], drafts },
        };
      }

      const health = await getEnquiryHealth(ctx.businessId, "this_week", ctx.now);
      const drafts = health.hotLeads.slice(0, limit).map((lead) => ({
        to: `${lead.contactName} (${lead.contactPhone})`,
        channel: lead.channel,
        body: `Namaste ${lead.contactName.split(" ")[0]} ji, thank you for reaching out to ${business.name} regarding "${lead.message}" We are sorry for the delay. We can share a detailed quotation today — shall I send it on WhatsApp, or would you prefer a call?`,
      }));
      return {
        facts: `Prepared ${drafts.length} follow-up drafts for waiting leads: ${health.hotLeads.slice(0, limit).map((l) => `${l.contactName} (${formatInr(l.estimatedValue)} potential, waiting ${Math.round(l.hoursWaiting)}h)`).join(", ")}. Brand tone: ${business.brandTone}.`,
        view: { kpis: [{ label: "Drafts ready", value: String(drafts.length) }], drafts },
      };
    },
  },
  {
    name: "get_business_profile",
    description:
      "The business's own profile: name, what it does, brand tone, product catalogue size, customer count, and saved FAQs with their answers. Use for questions about the business itself or its policies.",
    parameters: { type: "object", properties: {} },
    run: async (_args, ctx) => {
      const business = await prisma.business.findUniqueOrThrow({
        where: { id: ctx.businessId },
        include: { faqs: true, _count: { select: { products: true, customers: true, orders: true } } },
      });
      const facts = [
        `${business.name} — ${business.industry}. ${business.about}`,
        `Brand tone: ${business.brandTone}.`,
        `${business._count.products} products, ${business._count.customers} customers, ${business._count.orders} orders on record.`,
        `FAQs: ${business.faqs.map((f) => `Q: ${f.question} A: ${f.answer}`).join(" | ")}`,
      ].join("\n");
      return {
        facts,
        view: {
          kpis: [
            { label: "Products", value: String(business._count.products) },
            { label: "Customers", value: String(business._count.customers) },
            { label: "Orders on record", value: String(business._count.orders) },
          ],
        },
      };
    },
  },
];

export const toolsByName = new Map(tools.map((tool) => [tool.name, tool]));
