import { DistributionPayoutStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { dateInput, moneyInput } from "@/lib/validators";
import { calculateDistributionTotals } from "@/lib/distributionTotals";

export const distributionUpdateSchema = z.object({
  cohortId: z.string().min(1),
  commissionPercent: z.coerce.number().min(0).max(100).default(30),
  tlName: z.string().optional(),
  tlSharePercent: z.coerce.number().min(0).max(100).optional(),
  quickBooksVendorRef: z.string().optional(),
  quickBooksExpenseAccountRef: z.string().optional(),
  notes: z.string().optional()
});

export const distributionPayoutCreateSchema = z.object({
  cohortId: z.string().min(1),
  paymentRecordId: z.string().optional(),
  amount: moneyInput,
  status: z.nativeEnum(DistributionPayoutStatus).default(DistributionPayoutStatus.PLANNED),
  paymentDate: dateInput.optional(),
  attachmentFileKey: z.string().optional(),
  attachmentUrl: z.string().optional(),
  notes: z.string().optional()
});

export const distributionPayoutUpdateSchema = distributionPayoutCreateSchema.partial().extend({
  id: z.string().min(1)
});

export async function getCohortDistribution(cohortId: string) {
  const [cohort, payments, registrations] = await Promise.all([
    prisma.cohort.findUnique({ where: { id: cohortId }, include: { presenter: true, distribution: true } }),
    prisma.paymentRecord.findMany({ where: { cohortId, registration: { archivedAt: null } } }),
    prisma.registration.findMany({
      where: { cohortId, archivedAt: null },
      include: { invoiceDrafts: { select: { registrationId: true, status: true, paidAmount: true } } }
    })
  ]);

  if (!cohort) {
    throw Object.assign(new Error("Cohort not found."), { code: "NOT_FOUND", status: 404 });
  }

  const distribution = await prisma.cohortDistribution.upsert({
    where: { cohortId },
    update: cohort.distribution && (!cohort.distribution.quickBooksVendorRef || !cohort.distribution.quickBooksExpenseAccountRef)
      ? {
        quickBooksVendorRef: cohort.distribution.quickBooksVendorRef ?? cohort.presenter.quickBooksVendorRef,
        quickBooksExpenseAccountRef: cohort.distribution.quickBooksExpenseAccountRef ?? cohort.presenter.quickBooksExpenseAccountRef
      }
      : {},
    create: {
      cohortId,
      commissionPercent: 30,
      tlSharePercent: 70,
      tlName: [cohort.presenter.firstName, cohort.presenter.lastName].filter(Boolean).join(" ") || undefined,
      quickBooksVendorRef: cohort.presenter.quickBooksVendorRef,
      quickBooksExpenseAccountRef: cohort.presenter.quickBooksExpenseAccountRef
    },
    include: { payouts: { orderBy: { createdAt: "desc" }, include: { paymentRecord: true } } }
  });

  const totals = calculateDistributionTotals({
    registrations,
    payments,
    payouts: distribution.payouts,
    commissionPercent: distribution.commissionPercent,
    tlSharePercent: distribution.tlSharePercent
  });

  return {
    cohort,
    distribution,
    totals
  };
}

export async function updateCohortDistribution(input: z.input<typeof distributionUpdateSchema>) {
  const data = distributionUpdateSchema.parse(input);
  return prisma.cohortDistribution.upsert({
    where: { cohortId: data.cohortId },
    create: {
      cohortId: data.cohortId,
      commissionPercent: data.commissionPercent,
      tlSharePercent: data.tlSharePercent ?? 100 - data.commissionPercent,
      tlName: data.tlName,
      quickBooksVendorRef: data.quickBooksVendorRef,
      quickBooksExpenseAccountRef: data.quickBooksExpenseAccountRef,
      notes: data.notes
    },
    update: {
      commissionPercent: data.commissionPercent,
      tlSharePercent: data.tlSharePercent ?? 100 - data.commissionPercent,
      tlName: data.tlName,
      quickBooksVendorRef: data.quickBooksVendorRef,
      quickBooksExpenseAccountRef: data.quickBooksExpenseAccountRef,
      notes: data.notes
    }
  });
}

export async function createDistributionPayout(input: z.input<typeof distributionPayoutCreateSchema>) {
  const data = distributionPayoutCreateSchema.parse(input);
  const distribution = await prisma.cohortDistribution.upsert({
    where: { cohortId: data.cohortId },
    update: {},
    create: { cohortId: data.cohortId, commissionPercent: 30, tlSharePercent: 70 }
  });

  return prisma.distributionPayout.create({
    data: {
      distributionId: distribution.id,
      paymentRecordId: data.paymentRecordId,
      amount: data.amount,
      status: data.status,
      paymentDate: data.paymentDate,
      attachmentFileKey: data.attachmentFileKey,
      attachmentUrl: data.attachmentUrl,
      notes: data.notes
    }
  });
}

export async function updateDistributionPayout(input: z.input<typeof distributionPayoutUpdateSchema>) {
  const data = distributionPayoutUpdateSchema.parse(input);
  return prisma.distributionPayout.update({
    where: { id: data.id },
    data: {
      paymentRecordId: data.paymentRecordId,
      amount: data.amount,
      status: data.status,
      paymentDate: data.paymentDate,
      attachmentFileKey: data.attachmentFileKey,
      attachmentUrl: data.attachmentUrl,
      notes: data.notes
    }
  });
}

export async function cancelDistributionPayout(id: string) {
  return prisma.distributionPayout.update({
    where: { id },
    data: { status: DistributionPayoutStatus.CANCELLED }
  });
}
