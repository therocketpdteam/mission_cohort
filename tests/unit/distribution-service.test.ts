import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { prisma } from "../../src/lib/prisma";
import { getCohortDistribution } from "../../src/services/distributionService";
import { listCohorts } from "../../src/services/cohortService";

function replaceMethod<T, K extends keyof T>(t: TestContext, target: T, key: K, implementation: unknown) {
  const original = target[key];
  target[key] = implementation as T[K];
  t.after(() => { target[key] = original; });
}

const invoice = { registrationId: "r1", status: "SENT", paidAmount: 200 };
const registration = { id: "r1", totalAmount: 1000, paymentStatus: "PARTIALLY_PAID" };
const distribution = { commissionPercent: 35, tlSharePercent: 65, quickBooksVendorRef: "vendor", quickBooksExpenseAccountRef: "expense", payouts: [] };
const cohort = { id: "c1", status: "COMPLETED", endDate: new Date("2026-01-01"), sessions: [], presenter: { firstName: "Avery", lastName: "Example" }, distribution };

test("distribution detail loads invoice payment evidence into its financial totals", async (t) => {
  replaceMethod(t, prisma.cohort, "findUnique", async () => cohort);
  replaceMethod(t, prisma.paymentRecord, "findMany", async () => []);
  replaceMethod(t, prisma.registration, "findMany", async (args: { include?: { invoiceDrafts?: unknown } }) => {
    // Mirror the database projection: omitted relations are not returned.
    return [{ ...registration, ...(args.include?.invoiceDrafts ? { invoiceDrafts: [invoice] } : {}) }];
  });
  replaceMethod(t, prisma.cohortDistribution, "upsert", async () => distribution);
  const result = await getCohortDistribution("c1");
  assert.equal(result.totals.paidAmount, 200);
  assert.equal(result.totals.paidPercent, 20);
  assert.equal(result.totals.pendingPayout, 130);
});

test("cohort list distribution summary uses the same invoice collections as detail", async (t) => {
  replaceMethod(t, prisma.cohort, "findMany", async () => [{ ...cohort, registrations: [registration], paymentRecords: [], invoiceDrafts: [invoice] }]);
  const result = await listCohorts();
  assert.equal(result[0].distributionSummary.paidAmount, 200);
  assert.equal(result[0].distributionSummary.paidPercent, 20);
  assert.equal(result[0].distributionSummary.pendingPayout, 130);
});
