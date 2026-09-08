import { prisma } from "@/lib/db";
import { Period, PeriodName, previousPeriod, resolvePeriod } from "@/lib/period";

/**
 * Every number Ressa says comes from this module. The language model may choose
 * which function to call and how to narrate the result, but it never computes
 * or estimates a figure itself.
 */

export type SalesSummary = {
  period: string;
  revenue: number;
  orders: number;
  unitsSold: number;
  averageOrderValue: number;
  uniqueCustomers: number;
  comparison: {
    period: string;
    revenue: number;
    orders: number;
    revenueChangePct: number | null;
    orderChangePct: number | null;
  };
  series: { date: string; revenue: number; orders: number }[];
};

export type ProductPerformance = {
  period: string;
  products: {
    productId: string;
    name: string;
    sku: string;
    unitsSold: number;
    revenue: number;
    revenuePreviousPeriod: number;
    revenueChangePct: number | null;
  }[];
};

export type CustomerInsight = {
  customerId: string;
  name: string;
  phone: string;
  revenue: number;
  orders: number;
  lastOrderAt: string | null;
  daysSinceLastOrder: number | null;
};

export type EnquiryHealth = {
  period: string;
  received: number;
  responded: number;
  awaitingFollowUp: number;
  medianResponseHours: number | null;
  hotLeads: {
    enquiryId: string;
    contactName: string;
    contactPhone: string;
    channel: string;
    message: string;
    estimatedValue: number;
    hoursWaiting: number;
    score: number;
  }[];
};

export type ChangeDriver = {
  label: string;
  currentRevenue: number;
  previousRevenue: number;
  delta: number;
};

export type ChangeExplanation = {
  period: string;
  comparisonPeriod: string;
  revenue: number;
  comparisonRevenue: number;
  delta: number;
  changePct: number | null;
  orderCountDelta: number;
  averageOrderValueDelta: number;
  customerDrivers: ChangeDriver[];
  productDrivers: ChangeDriver[];
  enquiryDelta: number;
};

function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return round((current - previous) / previous * 100, 1);
}

function round(value: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function hoursBetween(a: Date, b: Date): number {
  return round((b.getTime() - a.getTime()) / 3_600_000, 1);
}

type OrderWithItems = {
  id: string;
  placedAt: Date;
  customerId: string;
  customer: { id: string; name: string; phone: string };
  items: { quantity: number; unitPrice: number; productId: string; product: { name: string; sku: string } }[];
};

async function ordersIn(businessId: string, period: Period): Promise<OrderWithItems[]> {
  return prisma.order.findMany({
    where: {
      businessId,
      status: { not: "cancelled" },
      placedAt: { gte: period.start, lt: period.end },
    },
    include: {
      customer: { select: { id: true, name: true, phone: true } },
      items: { include: { product: { select: { name: true, sku: true } } } },
    },
  });
}

function orderTotal(order: OrderWithItems): number {
  return order.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
}

function revenueOf(orders: OrderWithItems[]): number {
  return round(orders.reduce((sum, o) => sum + orderTotal(o), 0));
}

export async function getSalesSummary(
  businessId: string,
  periodName: PeriodName,
  now: Date = new Date(),
): Promise<SalesSummary> {
  const period = resolvePeriod(periodName, now);
  const comparison = previousPeriod(periodName, now);
  const [current, prior] = await Promise.all([
    ordersIn(businessId, period),
    ordersIn(businessId, comparison),
  ]);

  const revenue = revenueOf(current);
  const priorRevenue = revenueOf(prior);
  const unitsSold = current.reduce((s, o) => s + o.items.reduce((n, i) => n + i.quantity, 0), 0);

  const buckets = new Map<string, { revenue: number; orders: number }>();
  for (const order of current) {
    const key = isoDate(order.placedAt);
    const bucket = buckets.get(key) ?? { revenue: 0, orders: 0 };
    bucket.revenue = round(bucket.revenue + orderTotal(order));
    bucket.orders += 1;
    buckets.set(key, bucket);
  }

  return {
    period: period.label,
    revenue,
    orders: current.length,
    unitsSold,
    averageOrderValue: current.length ? round(revenue / current.length) : 0,
    uniqueCustomers: new Set(current.map((o) => o.customerId)).size,
    comparison: {
      period: comparison.label,
      revenue: priorRevenue,
      orders: prior.length,
      revenueChangePct: pctChange(revenue, priorRevenue),
      orderChangePct: pctChange(current.length, prior.length),
    },
    series: [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, v]) => ({ date, ...v })),
  };
}

export async function getProductPerformance(
  businessId: string,
  periodName: PeriodName,
  options: { direction?: "best" | "worst"; limit?: number } = {},
  now: Date = new Date(),
): Promise<ProductPerformance> {
  const { direction = "best", limit = 5 } = options;
  const period = resolvePeriod(periodName, now);
  const comparison = previousPeriod(periodName, now);
  const [current, prior] = await Promise.all([
    ordersIn(businessId, period),
    ordersIn(businessId, comparison),
  ]);

  type Row = { productId: string; name: string; sku: string; unitsSold: number; revenue: number };
  const rows = new Map<string, Row>();
  for (const order of current) {
    for (const item of order.items) {
      const row = rows.get(item.productId) ?? {
        productId: item.productId,
        name: item.product.name,
        sku: item.product.sku,
        unitsSold: 0,
        revenue: 0,
      };
      row.unitsSold += item.quantity;
      row.revenue = round(row.revenue + item.quantity * item.unitPrice);
      rows.set(item.productId, row);
    }
  }

  const priorRevenue = new Map<string, number>();
  for (const order of prior) {
    for (const item of order.items) {
      priorRevenue.set(
        item.productId,
        round((priorRevenue.get(item.productId) ?? 0) + item.quantity * item.unitPrice),
      );
    }
  }

  // "Worst performing" means products the business actually sells that lost the
  // most ground, so catalogue products with no sales this period are included.
  if (direction === "worst") {
    const catalogue = await prisma.product.findMany({ where: { businessId, active: true } });
    for (const product of catalogue) {
      if (!rows.has(product.id)) {
        rows.set(product.id, {
          productId: product.id,
          name: product.name,
          sku: product.sku,
          unitsSold: 0,
          revenue: 0,
        });
      }
    }
  }

  const products = [...rows.values()]
    .map((row) => {
      const previous = priorRevenue.get(row.productId) ?? 0;
      return {
        ...row,
        revenuePreviousPeriod: previous,
        revenueChangePct: pctChange(row.revenue, previous),
      };
    })
    .sort((a, b) =>
      direction === "best"
        ? b.revenue - a.revenue
        : a.revenue - b.revenue || a.revenue - a.revenuePreviousPeriod - (b.revenue - b.revenuePreviousPeriod),
    )
    .slice(0, limit);

  return { period: period.label, products };
}

export async function getTopCustomers(
  businessId: string,
  periodName: PeriodName,
  limit = 5,
  now: Date = new Date(),
): Promise<CustomerInsight[]> {
  const period = resolvePeriod(periodName, now);
  const orders = await ordersIn(businessId, period);
  const rows = new Map<string, CustomerInsight>();

  for (const order of orders) {
    const row = rows.get(order.customerId) ?? {
      customerId: order.customerId,
      name: order.customer.name,
      phone: order.customer.phone,
      revenue: 0,
      orders: 0,
      lastOrderAt: null,
      daysSinceLastOrder: null,
    };
    row.revenue = round(row.revenue + orderTotal(order));
    row.orders += 1;
    if (!row.lastOrderAt || order.placedAt > new Date(row.lastOrderAt)) {
      row.lastOrderAt = order.placedAt.toISOString();
    }
    rows.set(order.customerId, row);
  }

  return [...rows.values()]
    .map((row) => ({
      ...row,
      daysSinceLastOrder: row.lastOrderAt
        ? Math.floor((now.getTime() - new Date(row.lastOrderAt).getTime()) / 86_400_000)
        : null,
    }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, limit);
}

/**
 * Customers who used to buy regularly and have gone quiet — the "your top
 * customer hasn't ordered in 28 days" signal. Dormancy is judged against the
 * customer's own historic ordering rhythm, not a fixed global threshold.
 */
export async function getDormantCustomers(
  businessId: string,
  options: { minRevenue?: number; limit?: number } = {},
  now: Date = new Date(),
): Promise<(CustomerInsight & { averageGapDays: number | null })[]> {
  const { minRevenue = 0, limit = 5 } = options;
  const customers = await prisma.customer.findMany({
    where: { businessId },
    include: {
      orders: {
        where: { status: { not: "cancelled" } },
        include: { items: true },
        orderBy: { placedAt: "asc" },
      },
    },
  });

  return customers
    .filter((c) => c.orders.length > 0)
    .map((customer) => {
      const revenue = round(
        customer.orders.reduce(
          (sum, o) => sum + o.items.reduce((n, i) => n + i.quantity * i.unitPrice, 0),
          0,
        ),
      );
      const lastOrder = customer.orders[customer.orders.length - 1];
      const daysSince = Math.floor((now.getTime() - lastOrder.placedAt.getTime()) / 86_400_000);
      const gaps: number[] = [];
      for (let i = 1; i < customer.orders.length; i++) {
        gaps.push(
          (customer.orders[i].placedAt.getTime() - customer.orders[i - 1].placedAt.getTime()) /
            86_400_000,
        );
      }
      const averageGapDays = gaps.length
        ? round(gaps.reduce((a, b) => a + b, 0) / gaps.length, 1)
        : null;

      return {
        customerId: customer.id,
        name: customer.name,
        phone: customer.phone,
        revenue,
        orders: customer.orders.length,
        lastOrderAt: lastOrder.placedAt.toISOString(),
        daysSinceLastOrder: daysSince,
        averageGapDays,
      };
    })
    .filter((c) => c.revenue >= minRevenue)
    .filter((c) => (c.averageGapDays === null ? c.daysSinceLastOrder! > 30 : c.daysSinceLastOrder! > c.averageGapDays * 1.5))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, limit);
}

export async function getEnquiryHealth(
  businessId: string,
  periodName: PeriodName,
  now: Date = new Date(),
): Promise<EnquiryHealth> {
  const period = resolvePeriod(periodName, now);
  const [inPeriod, openEnquiries] = await Promise.all([
    prisma.enquiry.findMany({
      where: { businessId, receivedAt: { gte: period.start, lt: period.end } },
    }),
    prisma.enquiry.findMany({
      where: { businessId, respondedAt: null, status: { notIn: ["closed", "lost"] } },
    }),
  ]);

  const responseTimes = inPeriod
    .filter((e) => e.respondedAt)
    .map((e) => hoursBetween(e.receivedAt, e.respondedAt!))
    .sort((a, b) => a - b);
  const median = responseTimes.length
    ? responseTimes[Math.floor(responseTimes.length / 2)]
    : null;

  const hotLeads = openEnquiries
    .map((e) => {
      const hoursWaiting = hoursBetween(e.receivedAt, now);
      // Value matters most, urgency next: a big quote left waiting two days
      // should outrank a small one that arrived an hour ago.
      const score = round(
        Math.log10(Math.max(e.estimatedValue, 1)) * 10 +
          Math.min(hoursWaiting, 168) / 8 +
          (e.intent === "quote" || e.intent === "bulk_order" ? 12 : 0),
        1,
      );
      return {
        enquiryId: e.id,
        contactName: e.contactName,
        contactPhone: e.contactPhone,
        channel: e.channel,
        message: e.message,
        estimatedValue: e.estimatedValue,
        hoursWaiting,
        score,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  return {
    period: period.label,
    received: inPeriod.length,
    responded: inPeriod.filter((e) => e.respondedAt).length,
    awaitingFollowUp: openEnquiries.length,
    medianResponseHours: median,
    hotLeads,
  };
}

/**
 * Answers "why did sales go down?" by attributing the revenue delta to the
 * customers and products that moved most, instead of letting the model guess.
 */
export async function explainRevenueChange(
  businessId: string,
  periodName: PeriodName,
  now: Date = new Date(),
): Promise<ChangeExplanation> {
  const period = resolvePeriod(periodName, now);
  const comparison = previousPeriod(periodName, now);
  const [current, prior] = await Promise.all([
    ordersIn(businessId, period),
    ordersIn(businessId, comparison),
  ]);

  const revenue = revenueOf(current);
  const comparisonRevenue = revenueOf(prior);

  const byKey = (orders: OrderWithItems[], key: (o: OrderWithItems) => string) => {
    const map = new Map<string, number>();
    for (const order of orders) {
      map.set(key(order), round((map.get(key(order)) ?? 0) + orderTotal(order)));
    }
    return map;
  };

  const currentCustomers = byKey(current, (o) => o.customer.name);
  const priorCustomers = byKey(prior, (o) => o.customer.name);

  const productRevenue = (orders: OrderWithItems[]) => {
    const map = new Map<string, number>();
    for (const order of orders) {
      for (const item of order.items) {
        map.set(
          item.product.name,
          round((map.get(item.product.name) ?? 0) + item.quantity * item.unitPrice),
        );
      }
    }
    return map;
  };
  const currentProducts = productRevenue(current);
  const priorProducts = productRevenue(prior);

  const drivers = (a: Map<string, number>, b: Map<string, number>): ChangeDriver[] =>
    [...new Set([...a.keys(), ...b.keys()])]
      .map((label) => {
        const currentRevenue = a.get(label) ?? 0;
        const previousRevenue = b.get(label) ?? 0;
        return { label, currentRevenue, previousRevenue, delta: round(currentRevenue - previousRevenue) };
      })
      .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))
      .slice(0, 5);

  const [enquiriesNow, enquiriesBefore] = await Promise.all([
    prisma.enquiry.count({ where: { businessId, receivedAt: { gte: period.start, lt: period.end } } }),
    prisma.enquiry.count({
      where: { businessId, receivedAt: { gte: comparison.start, lt: comparison.end } },
    }),
  ]);

  const aov = (orders: OrderWithItems[]) => (orders.length ? revenueOf(orders) / orders.length : 0);

  return {
    period: period.label,
    comparisonPeriod: comparison.label,
    revenue,
    comparisonRevenue,
    delta: round(revenue - comparisonRevenue),
    changePct: pctChange(revenue, comparisonRevenue),
    orderCountDelta: current.length - prior.length,
    averageOrderValueDelta: round(aov(current) - aov(prior)),
    customerDrivers: drivers(currentCustomers, priorCustomers),
    productDrivers: drivers(currentProducts, priorProducts),
    enquiryDelta: enquiriesNow - enquiriesBefore,
  };
}

export type BusinessPulse = {
  sales: SalesSummary;
  enquiries: EnquiryHealth;
  topProducts: ProductPerformance["products"];
  dormantCustomers: Awaited<ReturnType<typeof getDormantCustomers>>;
};

/** The one-call snapshot behind "Ressa, how is my business doing this week?". */
export async function getBusinessPulse(
  businessId: string,
  periodName: PeriodName = "this_week",
  now: Date = new Date(),
): Promise<BusinessPulse> {
  const [sales, enquiries, products, dormantCustomers] = await Promise.all([
    getSalesSummary(businessId, periodName, now),
    getEnquiryHealth(businessId, periodName, now),
    getProductPerformance(businessId, periodName, { direction: "best", limit: 3 }, now),
    getDormantCustomers(businessId, { limit: 3 }, now),
  ]);
  return { sales, enquiries, topProducts: products.products, dormantCustomers };
}
