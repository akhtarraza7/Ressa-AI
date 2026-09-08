import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Demo dataset for a small electricals & hardware trader. It is shaped so the
 * interesting answers actually exist in the data: a dip in the current week
 * driven by three regular customers, a dormant top account, and a backlog of
 * enquiries nobody followed up on.
 */

const DAY = 86_400_000;

function daysAgo(days: number, hour = 11): Date {
  const d = new Date(Date.now() - days * DAY);
  d.setHours(hour, Math.floor(seededRandom() * 60), 0, 0);
  return d;
}

let seed = 20260908;
function seededRandom(): number {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}

function pick<T>(items: T[]): T {
  return items[Math.floor(seededRandom() * items.length)];
}

async function main() {
  await prisma.business.deleteMany();

  const business = await prisma.business.create({
    data: {
      name: "Verma Electricals & Hardware",
      industry: "Electricals and hardware retail / wholesale",
      about:
        "Family-run electricals and hardware supplier in Indore. Sells to walk-in retail customers, local electricians and small builders. Most enquiries arrive on WhatsApp.",
      brandTone: "warm, respectful, straight to the point; uses ji when addressing customers",
    },
  });

  const productSpecs = [
    { name: "Copper Wire 1.5mm (90m coil)", sku: "WIRE-15", category: "Wiring", unitPrice: 1850, unitCost: 1490 },
    { name: "Copper Wire 2.5mm (90m coil)", sku: "WIRE-25", category: "Wiring", unitPrice: 2950, unitCost: 2410 },
    { name: "Modular Switch 6A", sku: "SW-6A", category: "Switches", unitPrice: 95, unitCost: 62 },
    { name: "MCB 32A Double Pole", sku: "MCB-32", category: "Protection", unitPrice: 640, unitCost: 470 },
    { name: "LED Panel Light 18W", sku: "LED-18", category: "Lighting", unitPrice: 420, unitCost: 265 },
    { name: "Ceiling Fan 1200mm", sku: "FAN-1200", category: "Fans", unitPrice: 2350, unitCost: 1880 },
    { name: "PVC Conduit Pipe 25mm", sku: "PIPE-25", category: "Wiring", unitPrice: 180, unitCost: 118 },
    { name: "Extension Board 4-Socket", sku: "EXT-4", category: "Accessories", unitPrice: 520, unitCost: 355 },
    { name: "Halogen Flood Light 50W", sku: "HAL-50", category: "Lighting", unitPrice: 780, unitCost: 615 },
  ];

  const products = await Promise.all(
    productSpecs.map((spec) => prisma.product.create({ data: { ...spec, businessId: business.id } })),
  );
  const bySku = (sku: string) => products.find((p) => p.sku === sku)!;

  const customerSpecs = [
    { name: "Ramesh Contractors", phone: "+919812340001", city: "Indore", segment: "contractor", regular: true },
    { name: "Sunil Electricals", phone: "+919812340002", city: "Indore", segment: "reseller", regular: true },
    { name: "Bhavna Builders", phone: "+919812340003", city: "Dewas", segment: "builder", regular: true },
    { name: "Kiran Sharma", phone: "+919812340004", city: "Indore", segment: "retail", regular: false },
    { name: "Nexus Interiors", phone: "+919812340005", city: "Ujjain", segment: "builder", regular: false },
    { name: "Farooq Hardware", phone: "+919812340006", city: "Indore", segment: "reseller", regular: false },
    { name: "Anita Deshmukh", phone: "+919812340007", city: "Indore", segment: "retail", regular: false },
    { name: "Shree Ram Constructions", phone: "+919812340008", city: "Dhar", segment: "builder", regular: false },
  ];

  const customers = await Promise.all(
    customerSpecs.map(({ regular: _regular, ...spec }) =>
      prisma.customer.create({ data: { ...spec, businessId: business.id } }),
    ),
  );
  const byName = (name: string) => customers.find((c) => c.name === name)!;

  const regulars = ["Ramesh Contractors", "Sunil Electricals", "Bhavna Builders"];
  const others = customerSpecs.filter((c) => !c.regular).map((c) => c.name);

  type Line = { sku: string; quantity: number };
  const createOrder = async (customerName: string, placedAt: Date, lines: Line[], channel: string) => {
    await prisma.order.create({
      data: {
        businessId: business.id,
        customerId: byName(customerName).id,
        placedAt,
        channel,
        items: {
          create: lines.map((line) => ({
            productId: bySku(line.sku).id,
            quantity: line.quantity,
            unitPrice: bySku(line.sku).unitPrice,
          })),
        },
      },
    });
  };

  const catalogueSkus = productSpecs.map((p) => p.sku);

  // Six months of noisy trading history for the long-range charts.
  for (let day = 180; day >= 14; day--) {
    const date = daysAgo(day, 10 + Math.floor(seededRandom() * 8));

    for (const regular of regulars) {
      if (regular === "Ramesh Contractors" && day < 26) continue; // he goes quiet from here
      if (seededRandom() < 0.22) {
        await createOrder(
          regular,
          date,
          [
            { sku: pick(["WIRE-15", "WIRE-25", "MCB-32"]), quantity: 2 + Math.floor(seededRandom() * 6) },
            { sku: pick(["SW-6A", "PIPE-25", "LED-18"]), quantity: 10 + Math.floor(seededRandom() * 40) },
          ],
          "whatsapp",
        );
      }
    }

    for (let i = 0; i < 2; i++) {
      if (seededRandom() < 0.55) {
        await createOrder(
          pick(others),
          date,
          [
            { sku: pick(catalogueSkus.filter((s) => s !== "HAL-50")), quantity: 1 + Math.floor(seededRandom() * 4) },
          ],
          pick(["walk_in", "phone", "whatsapp"]),
        );
      }
    }
  }

  // The last fortnight is scripted rather than random so the demo story holds no
  // matter which weekday the seed runs on: a steady week, then a week that is
  // roughly a fifth smaller because Ramesh stopped ordering and Sunil cut back.
  for (let day = 13; day >= 0; day--) {
    const date = daysAgo(day, 12);
    const previousWeek = day >= 7;

    if (previousWeek) {
      await createOrder("Ramesh Contractors", date, [{ sku: "WIRE-25", quantity: 3 }], "whatsapp");
      await createOrder("Sunil Electricals", date, [{ sku: "SW-6A", quantity: 40 }], "whatsapp");
      await createOrder("Bhavna Builders", date, [{ sku: "WIRE-15", quantity: 3 }], "whatsapp");
      await createOrder(pick(others), date, [{ sku: "LED-18", quantity: 5 }], "walk_in");
    } else {
      await createOrder("Sunil Electricals", date, [{ sku: "SW-6A", quantity: 30 }], "whatsapp");
      await createOrder("Bhavna Builders", date, [{ sku: "WIRE-15", quantity: 5 }], "whatsapp");
      await createOrder(pick(others), date, [{ sku: "LED-18", quantity: 5 }], "walk_in");
      await createOrder(pick(others), date, [{ sku: "PIPE-25", quantity: 10 }], "phone");
    }
  }

  const enquirySpecs = [
    { contactName: "Deepak Verma", contactPhone: "+919812350011", intent: "quote", estimatedValue: 145000, day: 6, responded: null, message: "Need quotation for wiring an entire 3BHK - 2.5mm wire, switches, MCB box." },
    { contactName: "Manoj Yadav", contactPhone: "+919812350012", intent: "bulk_order", estimatedValue: 88000, day: 5, responded: null, message: "Want 30 ceiling fans for a hostel project. What is your best rate?" },
    { contactName: "Sneha Patil", contactPhone: "+919812350013", intent: "quote", estimatedValue: 42000, day: 4, responded: null, message: "LED panel lights for office - around 60 pieces. Please send price list." },
    { contactName: "Rohit Jain", contactPhone: "+919812350014", intent: "general", estimatedValue: 6000, day: 4, responded: null, message: "Do you have 4 socket extension boards in stock?" },
    { contactName: "Iqbal Khan", contactPhone: "+919812350015", intent: "quote", estimatedValue: 31000, day: 3, responded: null, message: "Rate for 20 coils of 1.5mm copper wire?" },
    { contactName: "Priya Nair", contactPhone: "+919812350016", intent: "general", estimatedValue: 2500, day: 3, responded: null, message: "Is the shop open on Sunday?" },
    { contactName: "Gaurav Singh", contactPhone: "+919812350017", intent: "bulk_order", estimatedValue: 67000, day: 2, responded: null, message: "Need MCBs and distribution boards for 12 flats." },
    { contactName: "Asha Traders", contactPhone: "+919812350018", intent: "quote", estimatedValue: 19000, day: 2, responded: null, message: "Please share dealer pricing for modular switches." },
    { contactName: "Vikas Chouhan", contactPhone: "+919812350019", intent: "general", estimatedValue: 3200, day: 1, responded: null, message: "Do you deliver to Mhow?" },
    { contactName: "Nilesh Agrawal", contactPhone: "+919812350020", intent: "quote", estimatedValue: 54000, day: 1, responded: null, message: "Flood lights for a godown, 25 pieces. Quotation needed." },
    { contactName: "Sadiq Ali", contactPhone: "+919812350021", intent: "general", estimatedValue: 1800, day: 1, responded: null, message: "Warranty on ceiling fans?" },
    { contactName: "Rekha Joshi", contactPhone: "+919812350022", intent: "quote", estimatedValue: 23000, day: 0, responded: null, message: "Need conduit pipes and wire for renovation work." },
    { contactName: "Sunil Electricals", contactPhone: "+919812340002", intent: "bulk_order", estimatedValue: 96000, day: 8, responded: 4, message: "Monthly restock - wire and switches." },
    { contactName: "Kiran Sharma", contactPhone: "+919812340004", intent: "general", estimatedValue: 4500, day: 9, responded: 2, message: "Ceiling fan installation charges?" },
    { contactName: "Farooq Hardware", contactPhone: "+919812340006", intent: "quote", estimatedValue: 38000, day: 12, responded: 6, message: "Bulk rate for LED panels." },
  ];

  for (const spec of enquirySpecs) {
    const receivedAt = daysAgo(spec.day, 12);
    await prisma.enquiry.create({
      data: {
        businessId: business.id,
        contactName: spec.contactName,
        contactPhone: spec.contactPhone,
        channel: "whatsapp",
        message: spec.message,
        intent: spec.intent,
        estimatedValue: spec.estimatedValue,
        receivedAt,
        respondedAt: spec.responded === null ? null : new Date(receivedAt.getTime() + spec.responded * 3_600_000),
        status: spec.responded === null ? "new" : "responded",
      },
    });
  }

  await prisma.faq.createMany({
    data: [
      { businessId: business.id, question: "What are your shop timings?", answer: "Monday to Saturday, 10am to 8pm. Sunday closed." },
      { businessId: business.id, question: "Do you deliver?", answer: "Free delivery within Indore for orders above Rs 5,000. Outside Indore, transport is charged at actuals." },
      { businessId: business.id, question: "Do you give credit to contractors?", answer: "Regular contractors get 15 day credit after three completed orders." },
      { businessId: business.id, question: "What is the warranty on fans and lights?", answer: "Manufacturer warranty applies - 2 years on fans, 1 year on LED panels. We handle the replacement paperwork." },
    ],
  });

  const orderCount = await prisma.order.count();
  console.log(`Seeded ${business.name}: ${products.length} products, ${customers.length} customers, ${orderCount} orders, ${enquirySpecs.length} enquiries.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
