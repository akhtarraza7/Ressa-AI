import { NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { getBusinessPulse } from "@/lib/metrics";

export async function GET() {
  const business = await prisma.business.findFirst();
  if (!business) {
    return NextResponse.json({ error: "No business found. Run `npm run db:seed`." }, { status: 404 });
  }
  const pulse = await getBusinessPulse(business.id, "this_week", new Date());
  return NextResponse.json({ business: { id: business.id, name: business.name }, pulse });
}
