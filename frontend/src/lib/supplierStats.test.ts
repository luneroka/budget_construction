import { describe, expect, it } from 'vitest'

import type {
  FinancialTotalsRead,
  LotFinancialSummaryRead,
  ProjectFinancialSummaryRead,
} from '@/api/types'

import {
  compareSupplierCards,
  EMPTY_FIGURES,
  lotSupplierFigures,
  type MoneyFigures,
  moneyFigures,
  plannedShareOfLot,
  supplierFigures,
} from './supplierStats'

const totals = (
  overrides: Partial<FinancialTotalsRead> = {},
): FinancialTotalsRead => ({
  planned_cost_ttc: '1500.00',
  invoiced_amount_ttc: '650.00',
  paid_invoice_amount_ttc: '600.00',
  unpaid_invoice_amount_ttc: '0.00',
  on_hold_invoice_amount_ttc: '50.00',
  to_pay_amount_ttc: '50.00',
  quote_count: 5,
  validated_quote_count: 2,
  invoice_count: 2,
  ...overrides,
})

const lot = (
  suppliers: LotFinancialSummaryRead['suppliers'],
): LotFinancialSummaryRead => ({
  ...totals(),
  lot_id: 2,
  project_id: null,
  code: '02',
  designation: 'Gros œuvre / Maçonnerie',
  is_global: true,
  suppliers,
})

describe('moneyFigures', () => {
  it('reads the figures the API computed, as they are', () => {
    expect(moneyFigures(totals())).toEqual({
      plannedTtc: 1500,
      invoicedTtc: 650,
      paidTtc: 600,
      toPayTtc: 50,
      quoteCount: 5,
      invoiceCount: 2,
    })
  })

  it('is all zeros for a group the API does not list', () => {
    expect(moneyFigures(undefined)).toEqual(EMPTY_FIGURES)
  })
})

describe('supplierFigures', () => {
  const summary = {
    ...totals(),
    suppliers: [
      { ...totals({ planned_cost_ttc: '340.00' }), supplier_id: 7 },
      { ...totals(), supplier_id: 12 },
    ],
  } as ProjectFinancialSummaryRead

  it('picks the supplier by id', () => {
    expect(supplierFigures(summary, '7').plannedTtc).toBe(340)
    expect(supplierFigures(summary, 12).plannedTtc).toBe(1500)
  })

  it('is all zeros for a supplier without a transaction in the project', () => {
    expect(supplierFigures(summary, '99')).toEqual(EMPTY_FIGURES)
    expect(supplierFigures(undefined, '7')).toEqual(EMPTY_FIGURES)
  })
})

describe('lotSupplierFigures', () => {
  const lot02 = lot([
    { ...totals({ planned_cost_ttc: '1000.00' }), supplier_id: 12 },
    { ...totals({ planned_cost_ttc: '150.00' }), supplier_id: null },
  ])

  it('picks the supplier card and the « Sans fournisseur » card', () => {
    expect(lotSupplierFigures(lot02, '12').plannedTtc).toBe(1000)
    expect(lotSupplierFigures(lot02, null).plannedTtc).toBe(150)
  })

  it('is all zeros for an assigned supplier with nothing in the lot', () => {
    expect(lotSupplierFigures(lot02, '7')).toEqual(EMPTY_FIGURES)
  })
})

const figures = (overrides: Partial<MoneyFigures> = {}): MoneyFigures => ({
  ...EMPTY_FIGURES,
  ...overrides,
})

describe('plannedShareOfLot', () => {
  const lot02 = figures({ plannedTtc: 1300 })

  it("is the card's share of the lot's validated quotes", () => {
    expect(plannedShareOfLot(figures({ plannedTtc: 200 }), lot02)).toBeCloseTo(
      (200 / 1300) * 100,
    )
    expect(plannedShareOfLot(figures({ plannedTtc: 1300 }), lot02)).toBe(100)
  })

  it('shows no badge on a card that plans nothing', () => {
    expect(
      plannedShareOfLot(figures({ plannedTtc: 0, invoicedTtc: 80 }), lot02),
    ).toBeNull()
  })

  it('shows no badge when the lot plans nothing', () => {
    const empty = figures({ plannedTtc: 0, invoicedTtc: 80 })
    expect(plannedShareOfLot(figures({ invoicedTtc: 80 }), empty)).toBeNull()
    expect(plannedShareOfLot(figures({ plannedTtc: 100 }), null)).toBeNull()
  })
})

describe('compareSupplierCards', () => {
  it('sorts by Prévu, then by Facturé, largest first, ties in grouping order', () => {
    const cards = [
      { name: 'invoices 80', figures: figures({ invoicedTtc: 80 }) },
      { name: 'quoted 200', figures: figures({ plannedTtc: 200 }) },
      { name: 'invoices 260', figures: figures({ invoicedTtc: 260 }) },
      {
        name: 'quoted 1000',
        figures: figures({ plannedTtc: 1000, invoicedTtc: 10 }),
      },
      { name: 'empty A', figures: figures() },
      {
        name: 'quoted 200, invoiced 50',
        figures: figures({ plannedTtc: 200, invoicedTtc: 50 }),
      },
      { name: 'empty B', figures: figures() },
    ]

    const sorted = [...cards].sort((left, right) =>
      compareSupplierCards(left.figures, right.figures),
    )

    expect(sorted.map((card) => card.name)).toEqual([
      'quoted 1000',
      'quoted 200, invoiced 50',
      'quoted 200',
      'invoices 260',
      'invoices 80',
      'empty A',
      'empty B',
    ])
  })
})
