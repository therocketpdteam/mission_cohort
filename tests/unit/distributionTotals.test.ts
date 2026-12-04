import assert from "node:assert/strict";
import test from "node:test";
import { calculateDistributionTotals } from "../../src/lib/distributionTotals";

test("calculates the amount currently payable from collected revenue", () => {
  const totals = calculateDistributionTotals({
    registrations: [
      { id: "paid", status: "COMPLETED", paymentStatus: "PAID", totalAmount: 100_000 },
      { status: "COMPLETED", paymentStatus: "INVOICED", totalAmount: 50_000 }
    ],
    payments: [
      { registrationId: "paid", status: "PAID", amount: 100_000 },
      { status: "INVOICED", amount: 50_000 }
    ],
    payouts: [{ status: "PAID", amount: 40_000 }],
    commissionPercent: 35,
    tlSharePercent: 65
  });

  assert.deepEqual(totals, {
    soldAmount: 150_000,
    commissionableAmount: 150_000,
    paidAmount: 100_000,
    outstandingAmount: 50_000,
    commissionAmount: 52_500,
    tlShareAmount: 97_500,
    paymentRatio: 2 / 3,
    paidPercent: 66.7,
    collectibleSales: 150_000,
    uncollectibleAmount: 0,
    tlPayoutDue: 65_000,
    payoutMade: 40_000,
    pendingPayout: 25_000,
    projectReturn: 60_000,
    returnPercent: 60
  });
});

test("excludes cancelled and refunded registrations from commissionable revenue", () => {
  const totals = calculateDistributionTotals({
    registrations: [
      { status: "CANCELLED", paymentStatus: "INVOICED", totalAmount: 500 },
      { status: "COMPLETED", paymentStatus: "REFUNDED", totalAmount: 500 },
      { id: "paid", status: "COMPLETED", paymentStatus: "PAID", totalAmount: 1_000 }
    ],
    payments: [{ registrationId: "paid", status: "PAID", amount: 1_000 }],
    payouts: [{ status: "CANCELLED", amount: 650 }],
    commissionPercent: 35,
    tlSharePercent: 65
  });

  assert.equal(totals.commissionableAmount, 1_000);
  assert.equal(totals.tlPayoutDue, 650);
  assert.equal(totals.payoutMade, 0);
  assert.equal(totals.pendingPayout, 650);
});

test("preserves sold revenue but removes uncollectible balances from commissionable revenue", () => {
  const totals = calculateDistributionTotals({
    registrations: [
      { id: "paid", status: "COMPLETED", paymentStatus: "PAID", totalAmount: 1_000 },
      { status: "COMPLETED", paymentStatus: "UNCOLLECTIBLE", totalAmount: 500 }
    ],
    payments: [
      { registrationId: "paid", status: "PAID", amount: 1_000 },
      { status: "UNCOLLECTIBLE", amount: 500 }
    ],
    payouts: [],
    commissionPercent: 40,
    tlSharePercent: 60
  });

  assert.equal(totals.soldAmount, 1_500);
  assert.equal(totals.commissionableAmount, 1_000);
  assert.equal(totals.outstandingAmount, 0);
  assert.equal(totals.tlPayoutDue, 600);
});

test("finance snapshot and cohort views agree with mixed collection evidence", async () => {
  const { calculateCohortFinance } = await import("../../src/lib/cohortFinance");
  // Sanitized regression for the reported $149,880 / $101,165 mismatch.
  const registrations = [
    { id: "ledger", paymentStatus: "PAID", totalAmount: 101_165 },
    { id: "status-only", paymentStatus: "PAID", totalAmount: 10_000 },
    { id: "invoice-only", paymentStatus: "PARTIALLY_PAID", totalAmount: 20_000,
      invoiceDrafts: [{ registrationId: "invoice-only", status: "SENT", paidAmount: 9_965 }] },
    { id: "unpaid", paymentStatus: "INVOICED", totalAmount: 18_715 }
  ];
  const payments = [{ registrationId: "ledger", status: "PAID", amount: 101_165 }];
  const finance = calculateCohortFinance({ registrations, payments });
  const totals = calculateDistributionTotals({ registrations, payments, payouts: [], commissionPercent: 35, tlSharePercent: 65 });
  assert.equal(totals.soldAmount, 149_880);
  assert.equal(totals.paidAmount, 121_130);
  assert.equal(totals.paidPercent, 80.8);
  assert.equal(totals.paidAmount, finance.paidAmount);
  assert.equal(totals.outstandingAmount, finance.outstandingAmount);
  assert.equal(totals.paidPercent, finance.paidPercent);
  assert.equal(totals.tlPayoutDue, 78_734.5);
  const listShape = calculateDistributionTotals({
    registrations: registrations.map(row => ({ ...row, invoiceDrafts: undefined })), payments,
    invoices: registrations.flatMap(row => row.invoiceDrafts ?? []),
    payouts: [], commissionPercent: 35, tlSharePercent: 65
  });
  assert.deepEqual(listShape, totals);
});

test("does not count duplicated ledger/invoice evidence or excluded registrations toward payout", () => {
  const totals = calculateDistributionTotals({
    registrations: [
      { id: "active", totalAmount: 1000, paymentStatus: "PARTIALLY_PAID" },
      { id: "archived", totalAmount: 500, archivedAt: new Date(), paymentStatus: "PAID" },
      { id: "cancelled", totalAmount: 500, status: "CANCELLED", paymentStatus: "PAID" },
      { id: "refunded", totalAmount: 500, paymentStatus: "REFUNDED" }
    ],
    payments: ["active", "archived", "cancelled", "refunded", "unrelated"].map(registrationId => ({ registrationId, amount: 200, status: "PAID" })),
    invoices: [{ registrationId: "active", status: "SENT", paidAmount: 200 }, { registrationId: "active", status: "VOIDED", paidAmount: 1000 }],
    payouts: [], commissionPercent: 35, tlSharePercent: 65
  });
  assert.equal(totals.soldAmount, 1000);
  assert.equal(totals.paidAmount, 200);
  assert.equal(totals.paidPercent, 20);
  assert.equal(totals.tlPayoutDue, 130);
});

test("retains collected money on partially written-off balances and uses the same denominator", () => {
  const totals = calculateDistributionTotals({
    registrations: [{ id: "writeoff", totalAmount: 1000, paymentStatus: "UNCOLLECTIBLE" }],
    payments: [{ registrationId: "writeoff", status: "PARTIALLY_PAID", amount: 300 }],
    payouts: [{ status: "PAID", amount: 50 }], commissionPercent: 40, tlSharePercent: 60
  });
  assert.equal(totals.paidAmount, 300);
  assert.equal(totals.uncollectibleAmount, 700);
  assert.equal(totals.collectibleSales, 300);
  assert.equal(totals.commissionableAmount, 300);
  assert.equal(totals.paidPercent, 100);
  assert.equal(totals.pendingPayout, 130);
});

test("uses the shared one-decimal percentage without rounding unpaid balances to fully paid", () => {
  const totals = calculateDistributionTotals({
    registrations: [{ id: "partial", totalAmount: 10000 }],
    payments: [{ registrationId: "partial", status: "PARTIALLY_PAID", amount: 9999.99 }],
    payouts: [], commissionPercent: 35, tlSharePercent: 65
  });
  assert.equal(totals.paidPercent, 99.9);
  assert.equal(totals.outstandingAmount, 0.01);
});
