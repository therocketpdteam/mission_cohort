import { isCompedRegistration } from "./formatting";

type PaymentInput = { registrationId?: string | null; status?: string | null; amount?: unknown };
type InvoiceInput = { registrationId?: string | null; status?: string | null; paidAmount?: unknown };
type RegistrationInput = {
  id?: string;
  status?: string | null;
  paymentStatus?: string | null;
  paymentMethod?: string | null;
  archivedAt?: unknown;
  totalAmount?: unknown;
  participantCount?: unknown;
  paymentRecords?: PaymentInput[];
  invoiceDrafts?: InvoiceInput[];
};

const status = (value: unknown) => String(value ?? "").toUpperCase();
const amount = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0;
const roundMoney = (value: number) => Math.round(value * 100) / 100;

function relatedRows<T extends { registrationId?: string | null }>(registration: RegistrationInput, rows: T[] | undefined, fallback: T[] | undefined) {
  const related = registration.id ? rows?.filter(row => row.registrationId === registration.id) : undefined;
  return related?.length ? related : fallback ?? [];
}

export function registrationCollectedAmount(registration: RegistrationInput, paymentRows?: PaymentInput[], invoiceRows?: InvoiceInput[], allowStatusFallback = true) {
  if (isCompedRegistration({
    paymentMethod: registration.paymentMethod,
    paymentStatus: registration.paymentStatus,
    totalAmount: amount(registration.totalAmount),
    participantCount: amount(registration.participantCount)
  })) return 0;

  const fromPayments = relatedRows(registration, paymentRows, registration.paymentRecords)
    .filter(payment => ["PAID", "PARTIALLY_PAID"].includes(status(payment.status)))
    .reduce((sum, payment) => sum + amount(payment.amount), 0);
  const fromInvoices = relatedRows(registration, invoiceRows, registration.invoiceDrafts)
    .filter(invoice => !["VOIDED", "CANCELLED"].includes(status(invoice.status)))
    .reduce((sum, invoice) => sum + amount(invoice.paidAmount), 0);
  const recorded = Math.max(fromPayments, fromInvoices);

  return recorded > 0 ? recorded : allowStatusFallback && status(registration.paymentStatus) === "PAID" ? amount(registration.totalAmount) : 0;
}

function groupByRegistration<T extends { registrationId?: string | null }>(rows: T[] = []) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    if (!row.registrationId) continue;
    const group = grouped.get(row.registrationId) ?? [];
    group.push(row);
    grouped.set(row.registrationId, group);
  }
  return grouped;
}

export function registrationExcessPayment(row: RegistrationInput, payments?: PaymentInput[], invoices?: InvoiceInput[]) {
  if (row.archivedAt || status(row.status) === "CANCELLED" || ["CANCELLED", "REFUNDED"].includes(status(row.paymentStatus))) return 0;
  return Math.max(0, roundMoney(registrationCollectedAmount(row, payments, invoices, false) - amount(row.totalAmount)));
}

export function calculateCohortFinance(input: { registrations: RegistrationInput[]; payments?: PaymentInput[]; invoices?: InvoiceInput[] }) {
  const payments = groupByRegistration(input.payments), invoices = groupByRegistration(input.invoices);
  let totalSales = 0, paidAmount = 0, uncollectibleAmount = 0;
  let appliedCents = 0, pendingCents = 0, invoicedCents = 0, otherOpenCents = 0;
  let excessCents = 0, statusOnlyCents = 0;
  let openRegistrationCount = 0, partialCents = 0;

  for (const registration of input.registrations) {
    if (registration.archivedAt || status(registration.status) === "CANCELLED" || ["CANCELLED", "REFUNDED"].includes(status(registration.paymentStatus))) continue;
    const total = amount(registration.totalAmount);
    const collected = registrationCollectedAmount(registration, payments.get(registration.id ?? ""), invoices.get(registration.id ?? ""));
    totalSales += total;
    paidAmount += collected;
    const totalCents = Math.max(0, Math.round(total * 100));
    const applied = Math.min(totalCents, Math.max(0, Math.round(collected * 100)));
    const recorded = registrationCollectedAmount(registration, payments.get(registration.id ?? ""), invoices.get(registration.id ?? ""), false);
    excessCents += Math.max(0, Math.round(recorded * 100) - totalCents);
    statusOnlyCents += Math.max(0, applied - Math.round(recorded * 100));
    const balance = totalCents - applied;
    if (balance > 0 && status(registration.paymentStatus) !== "UNCOLLECTIBLE") openRegistrationCount++;
    appliedCents += applied;
    switch (status(registration.paymentStatus)) {
      case "UNCOLLECTIBLE": uncollectibleAmount += balance / 100; break;
      case "PENDING": pendingCents += balance; break;
      case "INVOICED": invoicedCents += balance; break;
      default:
        otherOpenCents += balance;
        if (status(registration.paymentStatus) === "PARTIALLY_PAID") partialCents += balance;
    }
  }

  totalSales = roundMoney(totalSales);
  paidAmount = roundMoney(paidAmount);
  uncollectibleAmount = roundMoney(uncollectibleAmount);
  const collectibleSales = roundMoney(Math.max(totalSales - uncollectibleAmount, 0));
  const outstandingAmount = (pendingCents + invoicedCents + otherOpenCents) / 100;
  const appliedAmount = appliedCents / 100;
  const paidPercent = collectibleSales <= 0 ? 0 : outstandingAmount <= 0 ? 100
    : Math.max(0, Math.min(99.9, Math.round(appliedAmount / collectibleSales * 1000) / 10));

  return { totalSales, collectibleSales, paidAmount, appliedAmount, uncollectibleAmount, outstandingAmount, paidPercent,
    excessPaymentAmount: excessCents / 100, statusOnlyPaidAmount: statusOnlyCents / 100,
    openRegistrationCount, partiallyPaidBalance: partialCents / 100,
    pendingAmount: pendingCents / 100, invoicedAmount: invoicedCents / 100, otherOpenAmount: otherOpenCents / 100 };
}

export type CohortFinanceSummary = ReturnType<typeof calculateCohortFinance>;
