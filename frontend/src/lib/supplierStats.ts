import type {
  FinancialTotalsRead,
  LotFinancialSummaryRead,
  ProjectFinancialSummaryRead,
} from '@/api/types'
import { decimalToNumber } from '@/lib/apiAdapters'

// The money figures of a supplier, a supplier in a lot or a lot, as the API
// computes them (the financial summary): nothing is recomputed here.
export type MoneyFigures = {
  /** « Coût prévu »: the validated quotes; invoices never count in it. */
  plannedTtc: number
  invoicedTtc: number
  paidTtc: number
  /** « À payer »: the unpaid and on-hold invoices. */
  toPayTtc: number
  quoteCount: number
  invoiceCount: number
}

export const EMPTY_FIGURES: MoneyFigures = {
  plannedTtc: 0,
  invoicedTtc: 0,
  paidTtc: 0,
  toPayTtc: 0,
  quoteCount: 0,
  invoiceCount: 0,
}

// A group the API does not list (a supplier without an active transaction)
// is all zeros.
export function moneyFigures(
  totals: FinancialTotalsRead | undefined,
): MoneyFigures {
  if (!totals) return EMPTY_FIGURES
  return {
    plannedTtc: decimalToNumber(totals.planned_cost_ttc),
    invoicedTtc: decimalToNumber(totals.invoiced_amount_ttc),
    paidTtc: decimalToNumber(totals.paid_invoice_amount_ttc),
    toPayTtc: decimalToNumber(totals.to_pay_amount_ttc),
    quoteCount: totals.quote_count,
    invoiceCount: totals.invoice_count,
  }
}

/** A supplier over the project's visible lots: the supplier page's Bilan. */
export function supplierFigures(
  summary: ProjectFinancialSummaryRead | undefined,
  supplierId: string | number,
): MoneyFigures {
  return moneyFigures(
    summary?.suppliers.find(
      (row) => String(row.supplier_id) === String(supplierId),
    ),
  )
}

/** One supplier card of a lot page; null is « Sans fournisseur ». */
export function lotSupplierFigures(
  lot: LotFinancialSummaryRead | undefined,
  supplierId: string | null,
): MoneyFigures {
  return moneyFigures(
    lot?.suppliers.find((group) =>
      supplierId === null
        ? group.supplier_id === null
        : String(group.supplier_id) === supplierId,
    ),
  )
}

/**
 * A supplier card's « % du lot », 0–100: its Prévu as a share of the lot's.
 * null, so no badge, when the card or the lot plans nothing.
 */
export function plannedShareOfLot(
  card: MoneyFigures,
  lot: MoneyFigures | null,
): number | null {
  if (!lot || lot.plannedTtc <= 0 || card.plannedTtc <= 0) return null
  return (card.plannedTtc / lot.plannedTtc) * 100
}

/**
 * The supplier cards of a lot page: largest Prévu first, then largest
 * Facturé, so invoice-only suppliers stay in a useful order. A stable sort
 * keeps the grouping order on ties.
 */
export function compareSupplierCards(
  left: MoneyFigures,
  right: MoneyFigures,
): number {
  return (
    right.plannedTtc - left.plannedTtc || right.invoicedTtc - left.invoicedTtc
  )
}
