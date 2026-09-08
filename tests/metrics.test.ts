import { beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  explainRevenueChange,
  getDormantCustomers,
  getEnquiryHealth,
  getProductPerformance,
  getSalesSummary,
} from "@/lib/metrics";

const NOW = new Date(2026, 8, 8, 18, 0); // Tuesday 8 September 2026
const DAY = 86_400_000;
const at = (daysAgo: number) => new Date(NOW.getTime() - daysAgo * DAY);

let businessId: string;
let wireId: string;
let fanId: string;

beforeAll(async () => {
  await prisma.business.deleteMany();

  const business = await prisma.business.create({
    data: { name: "Test Traders", industry: "hardware" },
  });
  businessId = business.id;

  const wire = await prisma.product.create({
    data: { businessId, name: "Copper Wire", sku: "WIRE", category: "Wiring", unitPrice: 1000, unitCost: 800 },
  });
  const fan = await prisma.product.create({
    data: { businessId, name: "Ceiling Fan", sku: "FAN", category: "Fans", unitPrice: 2000, unitCost: 1600 },
  });
  wireId = wire.id;
  fanId = fan.id;

  const regular = await prisma.customer.create({
    data: { businessId, name: "Regular Ramesh", phone: "+911" },
  });
  const walkIn = await prisma.customer.create({
    data: { businessId, name: "Walk-in Wasim", phone: "+912" },
  });

  const order = (customerId: string, placedAt: Date, productId: string, quantity: number, unitPrice: number) =>
    prisma.order.create({
      data: {
        businessId,
        customerId,
        placedAt,
        items: { create: [{ productId, quantity, unitPrice }] },
      },
    });

  // Last week (Mon 31 Aug - Sun 6 Sep): Ramesh buys twice, Wasim once => 8,000
  await order(regular.id, at(8), wireId, 3, 1000);
  await order(regular.id, at(5), fanId, 2, 2000);
  await order(walkIn.id, at(4), wireId, 1, 1000);
  // This week (from Mon 7 Sep): only Wasim, Ramesh has gone quiet => 2,000
  await order(walkIn.id, at(1), fanId, 1, 2000);
  // Cancelled orders must never count towards revenue.
  const cancelled = await order(regular.id, at(1), fanId, 5, 2000);
  await prisma.order.update({ where: { id: cancelled.id }, data: { status: "cancelled" } });

  await prisma.enquiry.createMany({
    data: [
      { businessId, contactName: "Waiting Wali", contactPhone: "+913", message: "Quote for 20 fans", intent: "quote", estimatedValue: 40000, receivedAt: at(2) },
      { businessId, contactName: "Small Sanjay", contactPhone: "+914", message: "Sunday open?", intent: "general", estimatedValue: 500, receivedAt: at(1) },
      { businessId, contactName: "Answered Anil", contactPhone: "+915", message: "Wire rate?", intent: "quote", estimatedValue: 9000, receivedAt: at(1), respondedAt: new Date(at(1).getTime() + 2 * 3_600_000), status: "responded" },
    ],
  });
});

describe("getSalesSummary", () => {
  it("reports this week's revenue against the same elapsed days of last week", async () => {
    const summary = await getSalesSummary(businessId, "this_week", NOW);
    expect(summary.revenue).toBe(2000);
    expect(summary.orders).toBe(1);
    // Only Ramesh's 31 Aug order falls inside the matching stretch of last week.
    expect(summary.comparison.revenue).toBe(3000);
    expect(summary.comparison.revenueChangePct).toBe(-33.3);
  });

  it("reports a completed week in full", async () => {
    const summary = await getSalesSummary(businessId, "last_week", NOW);
    expect(summary.revenue).toBe(8000);
    expect(summary.orders).toBe(3);
  });

  it("excludes cancelled orders", async () => {
    const summary = await getSalesSummary(businessId, "this_week", NOW);
    expect(summary.unitsSold).toBe(1);
  });

  it("returns a daily series covering only days with orders", async () => {
    const summary = await getSalesSummary(businessId, "this_week", NOW);
    expect(summary.series).toHaveLength(1);
    expect(summary.series[0].revenue).toBe(2000);
  });
});

describe("getProductPerformance", () => {
  it("ranks best sellers by revenue for the period", async () => {
    const result = await getProductPerformance(businessId, "last_week", { direction: "best" }, NOW);
    expect(result.products.map((p) => [p.name, p.unitsSold, p.revenue])).toEqual([
      ["Copper Wire", 4, 4000],
      ["Ceiling Fan", 2, 4000],
    ]);
  });

  it("includes catalogue products with no sales when asked for weak performers", async () => {
    const result = await getProductPerformance(businessId, "this_week", { direction: "worst" }, NOW);
    expect(result.products[0]).toMatchObject({ name: "Copper Wire", unitsSold: 0, revenue: 0 });
  });
});

describe("getEnquiryHealth", () => {
  it("counts the backlog and ranks the highest-value waiting lead first", async () => {
    const health = await getEnquiryHealth(businessId, "this_week", NOW);
    expect(health.awaitingFollowUp).toBe(2);
    expect(health.hotLeads[0].contactName).toBe("Waiting Wali");
    expect(health.medianResponseHours).toBe(2);
  });
});

describe("getDormantCustomers", () => {
  it("flags a customer who is overdue against their own ordering rhythm", async () => {
    const dormant = await getDormantCustomers(businessId, {}, NOW);
    expect(dormant.map((c) => c.name)).toContain("Regular Ramesh");
  });
});

describe("explainRevenueChange", () => {
  it("attributes the drop to the customer who stopped ordering", async () => {
    const explanation = await explainRevenueChange(businessId, "this_week", NOW);
    expect(explanation.delta).toBe(-1000);
    expect(explanation.customerDrivers[0]).toMatchObject({
      label: "Regular Ramesh",
      previousRevenue: 3000,
      currentRevenue: 0,
      delta: -3000,
    });
  });
});
