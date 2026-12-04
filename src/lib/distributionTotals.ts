import { calculateCohortFinance } from "./cohortFinance";

type DistributionPayout = {
  status?: string | null;
  amount?: unknown;
};

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

export function calculateDistributionTotals(input: {
  registrations: Parameters<typeof calculateCohortFinance>[0]["registrations"];
  payments: NonNullable<Parameters<typeof calculateCohortFinance>[0]["payments"]>;
  invoices?: Parameters<typeof calculateCohortFinance>[0]["invoices"];
  payouts: DistributionPayout[];
  commissionPercent: unknown;
  tlSharePercent: unknown;
}) {
  // Use the same registration, invoice and payment evidence as the cohort list
  // and overview. Ledger-only totals miss registrations already marked paid.
  const finance = calculateCohortFinance(input);
  const soldAmount = finance.totalSales;
  const paidAmount = finance.paidAmount;
  const payoutMade = input.payouts
    .filter((payout) => payout.status === "PAID" || payout.status === "PARTIAL")
    .reduce((sum, payout) => sum + Number(payout.amount ?? 0), 0);
  const collectibleAmount = finance.collectibleSales;
  const commissionableAmount = Math.max(paidAmount, collectibleAmount);
  const commissionAmount = roundMoney(commissionableAmount * (Number(input.commissionPercent ?? 0) / 100));
  const tlShareAmount = roundMoney(commissionableAmount * (Number(input.tlSharePercent ?? 0) / 100));
  const paymentRatio = commissionableAmount > 0 ? paidAmount / commissionableAmount : 0;
  const tlPayoutDue = roundMoney(paidAmount * (Number(input.tlSharePercent ?? 0) / 100));
  const pendingPayout = roundMoney(Math.max(tlPayoutDue - payoutMade, 0));
  const projectReturn = roundMoney(paidAmount - payoutMade);

  return {
    soldAmount,
    commissionableAmount,
    paidAmount,
    outstandingAmount: finance.outstandingAmount,
    commissionAmount,
    tlShareAmount,
    paymentRatio,
    paidPercent: finance.paidPercent,
    collectibleSales: finance.collectibleSales,
    uncollectibleAmount: finance.uncollectibleAmount,
    tlPayoutDue,
    payoutMade,
    pendingPayout,
    projectReturn,
    returnPercent: paidAmount > 0 ? roundMoney((projectReturn / paidAmount) * 100) : 0
  };
}
