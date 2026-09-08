import { NextResponse } from "next/server";
import { z } from "zod";

import { askRessa } from "@/lib/agent";
import { prisma } from "@/lib/db";

const bodySchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1) }))
    .min(1)
    .max(20),
  businessId: z.string().optional(),
});

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request", details: parsed.error.issues }, { status: 400 });
  }

  const business = parsed.data.businessId
    ? await prisma.business.findUnique({ where: { id: parsed.data.businessId } })
    : await prisma.business.findFirst();

  if (!business) {
    return NextResponse.json(
      { error: "No business found. Run `npm run db:seed` to load the demo business." },
      { status: 404 },
    );
  }

  try {
    const answer = await askRessa(parsed.data.messages, { businessId: business.id, now: new Date() });
    return NextResponse.json(answer);
  } catch (error) {
    console.error("askRessa failed", error);
    return NextResponse.json({ error: "Ressa could not answer that right now." }, { status: 500 });
  }
}
