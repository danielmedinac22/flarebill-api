import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const plans = [
    {
      slug: 'free',
      name: 'Free',
      description: 'Starter plan for evaluation and hobby use.',
      monthlyPriceCents: 0,
      tier: 'free',
    },
    {
      slug: 'pro',
      name: 'Pro',
      description: 'For working teams that need collaboration and reporting.',
      monthlyPriceCents: 2900,
      tier: 'pro',
    },
    {
      slug: 'enterprise',
      name: 'Enterprise',
      description: 'SSO, audit logs, priority support, and dedicated onboarding.',
      monthlyPriceCents: 29900,
      tier: 'enterprise',
    },
  ];

  for (const plan of plans) {
    await prisma.plan.upsert({
      where: { slug: plan.slug },
      update: {
        name: plan.name,
        description: plan.description,
        monthlyPriceCents: plan.monthlyPriceCents,
        tier: plan.tier,
      },
      create: plan,
    });
  }

  const count = await prisma.plan.count();
  console.log(`[seed] plans present: ${count}`);
}

main()
  .catch((err) => {
    console.error('[seed] failed', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
