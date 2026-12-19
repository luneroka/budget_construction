import { describe, expect, it } from 'vitest'

import type { ProjectTransactionRead } from '@/api/types'
import {
  amountCards,
  buildTransactionRow,
  lotLabel,
  matchesQuickView,
  parseQuickView,
  quickViewPath,
  sortTransactions,
  statusChoices,
  typeChoices,
  typeOfView,
  transactionDisplayTitle,
  transactionTotals,
  viewAfterCardPress,
  type QuickViewId,
  type TransactionWorkspaceRow,
} from '@/lib/transactionWorkspace'

function apiTransaction(
  overrides: Partial<ProjectTransactionRead> = {},
): ProjectTransactionRead {
  return {
    id: 7,
    project_id: 1,
    lot_id: 3,
    lot_code: '02',
    lot_designation: 'Gros œuvre / Maçonnerie',
    has_documents: false,
    document_count: 0,
    supplier_id: 4,
    supplier_name: 'Maçon Durand',
    transaction_type: 'quote',
    title: null,
    reference: null,
    amount_ht: '1000.00',
    vat_rate: '20.00',
    amount_vat: '200.00',
    amount_ttc: '1200.00',
    issued_date: '2026-06-01',
    due_date: null,
    payment_date: null,
    description: null,
    quote_status: 'to_confirm',
    invoice_status: null,
    invoice_type: null,
    payment_method: null,
    created_at: '2026-06-01T10:00:00',
    updated_at: '2026-06-01T10:00:00',
    deleted_at: null,
    document_original_filenames: [],
    ...overrides,
  }
}

describe('transactionDisplayTitle', () => {
  it('uses the libellé when there is one', () => {
    expect(
      transactionDisplayTitle({
        title: 'Dalle garage',
        transaction_type: 'quote',
        supplier_name: 'Maçon Durand',
      }),
    ).toBe('Dalle garage')
  })

  it('falls back to the type and the supplier', () => {
    expect(
      transactionDisplayTitle({
        title: '  ',
        transaction_type: 'invoice',
        supplier_name: 'Maçon Durand',
      }),
    ).toBe('Facture · Maçon Durand')
  })

  it('says just the type without a supplier', () => {
    expect(
      transactionDisplayTitle({
        title: null,
        transaction_type: 'quote',
        supplier_name: null,
      }),
    ).toBe('Devis')
  })
})

describe('buildTransactionRow', () => {
  it('finds a transaction by its libellé, its référence and its lot', () => {
    const row = buildTransactionRow(
      apiTransaction({ title: 'Dalle garage', reference: 'DEV-2026-14' }),
    )

    expect(row.searchText).toContain('dalle garage')
    expect(row.searchText).toContain('dev-2026-14')
    expect(row.searchText).toContain('gros œuvre')
    expect(row.transaction.lot_id).toBe(3)
  })
})

describe('lotLabel', () => {
  it('reads code then designation', () => {
    expect(
      lotLabel({ code: '00', designation: 'Préparation de chantier' }),
    ).toBe('00 · Préparation de chantier')
  })
})

describe('sortTransactions', () => {
  const rows = [
    apiTransaction({ id: 1, lot_code: '10', quote_status: 'validated' }),
    apiTransaction({ id: 2, lot_code: '2', issued_date: '2026-05-01' }),
    apiTransaction({
      id: 3,
      lot_code: '2',
      transaction_type: 'invoice',
      quote_status: null,
      invoice_status: 'paid',
    }),
  ].map(buildTransactionRow)

  const ids = (sorted: typeof rows) =>
    sorted.map((row) => Number(row.transaction.id))

  it('sorts by lot number, newest first inside a lot', () => {
    expect(
      ids(sortTransactions(rows, { field: 'lot', direction: 'asc' })),
    ).toEqual([3, 2, 1])
    expect(
      ids(sortTransactions(rows, { field: 'lot', direction: 'desc' })),
    ).toEqual([1, 3, 2])
  })

  it('sorts devis first or factures first, newest first in each', () => {
    const typed = [
      apiTransaction({ id: 1, issued_date: '2026-01-01' }),
      apiTransaction({
        id: 2,
        transaction_type: 'invoice',
        quote_status: null,
        invoice_status: 'unpaid',
        issued_date: '2026-02-01',
      }),
      apiTransaction({ id: 3, issued_date: '2026-03-01' }),
      apiTransaction({
        id: 4,
        transaction_type: 'invoice',
        quote_status: null,
        invoice_status: 'paid',
        issued_date: '2026-04-01',
      }),
    ].map(buildTransactionRow)

    expect(
      ids(sortTransactions(typed, { field: 'type', direction: 'asc' })),
    ).toEqual([3, 1, 4, 2])
    expect(
      ids(sortTransactions(typed, { field: 'type', direction: 'desc' })),
    ).toEqual([4, 2, 3, 1])
  })

  it('sorts by the status label shown in the table', () => {
    // « En attente », « Payée », « Validé »
    expect(
      ids(sortTransactions(rows, { field: 'status', direction: 'asc' })),
    ).toEqual([2, 3, 1])
    expect(
      ids(sortTransactions(rows, { field: 'status', direction: 'desc' })),
    ).toEqual([1, 3, 2])
  })
})

// What the list endpoint returns for the backend reconciliation scenario
// (test_transaction_list_reconciliation.py): every quote and invoice status,
// rows without supplier, a soft-deleted supplier's rows (still listed and
// counted) and a lot with invoices only. Soft-deleted rows and other
// projects' rows never reach the page: the endpoint leaves them out.
// Amounts in cents that drift when added as floats.
function quote(id: number, amount: string, status: string, extra = {}) {
  return apiTransaction({
    id,
    amount_ttc: amount,
    quote_status: status as ProjectTransactionRead['quote_status'],
    ...extra,
  })
}

function invoice(id: number, amount: string, status: string, extra = {}) {
  return apiTransaction({
    id,
    transaction_type: 'invoice',
    amount_ttc: amount,
    quote_status: null,
    invoice_status: status as ProjectTransactionRead['invoice_status'],
    ...extra,
  })
}

const noSupplier = { supplier_id: null, supplier_name: null }
const binnedSupplier = { supplier_id: 9, supplier_name: 'Ancien artisan' }
const invoicesOnlyLot = {
  lot_id: 90,
  lot_code: '90',
  lot_designation: 'Abri de jardin',
}
const withDocument = { has_documents: true, document_count: 1 }

const scenarioRows = [
  quote(1, '1200.10', 'validated', withDocument),
  quote(2, '480.20', 'to_confirm'),
  quote(3, '360.30', 'to_negotiate'),
  quote(4, '1080.00', 'rejected'),
  invoice(5, '720.10', 'paid', withDocument),
  invoice(6, '60.20', 'on_hold'),
  quote(7, '120.20', 'validated', noSupplier),
  invoice(8, '180.10', 'unpaid', noSupplier),
  quote(9, '0.10', 'validated', binnedSupplier),
  invoice(10, '0.20', 'paid', binnedSupplier),
  invoice(11, '96.10', 'unpaid', invoicesOnlyLot),
].map(buildTransactionRow)

function rowsOf(view: QuickViewId, rows = scenarioRows) {
  return rows.filter((row) => matchesQuickView(row, view))
}

function idsOf(rows: TransactionWorkspaceRow[]) {
  return rows.map((row) => Number(row.transaction.id))
}

describe('the views behind the four amounts', () => {
  // The dashboard figures of the scenario, from the engine's definitions.
  const dashboard = {
    planned: 1320.4,
    invoiced: 1056.7,
    paid: 720.3,
    to_pay: 336.4,
  }

  it('lists exactly the rows of each amount', () => {
    const views = Object.fromEntries(
      amountCards.map((card) => [card.id, idsOf(rowsOf(card.view))]),
    )

    expect(views).toEqual({
      planned: [1, 7, 9],
      invoiced: [5, 6, 8, 10, 11],
      paid: [5, 10],
      to_pay: [6, 8, 11],
    })
  })

  it('adds each amount up to the cent, under its filter name', () => {
    const sums = (view: QuickViewId) =>
      transactionTotals(rowsOf(view), view).groups.map((group) => [
        group.label,
        group.totalTtc,
      ])

    expect(sums('validated_quotes')).toEqual([
      ['Devis validés', dashboard.planned],
    ])
    expect(sums('all_invoices')).toEqual([['Factures', dashboard.invoiced]])
    expect(sums('paid_invoices')).toEqual([['Factures payées', dashboard.paid]])
    expect(sums('invoices_to_pay')).toEqual([
      ['Factures à payer', dashboard.to_pay],
    ])
  })

  it('makes each card a Type and a Statut', () => {
    const choices = Object.fromEntries(
      amountCards.map((card) => [
        card.id,
        [
          typeChoices.find((type) => type.value === typeOfView(card.view))
            ?.label,
          statusChoices[typeOfView(card.view) as 'quote' | 'invoice'].find(
            (choice) => choice.view === card.view,
          )?.label,
        ],
      ]),
    )

    expect(choices).toEqual({
      planned: ['Devis', 'Validés'],
      invoiced: ['Factures', 'Toutes'],
      paid: ['Factures', 'Payées'],
      to_pay: ['Factures', 'À payer'],
    })
  })
})

describe('the Type and Statut choices', () => {
  it('offer the approved choices', () => {
    expect(typeChoices.map((type) => type.label)).toEqual([
      'Tous',
      'Devis',
      'Factures',
    ])
    expect(statusChoices.quote.map((choice) => choice.label)).toEqual([
      'Tous',
      'Validés',
      'En attente',
      'Rejetés',
    ])
    expect(statusChoices.invoice.map((choice) => choice.label)).toEqual([
      'Toutes',
      'Payées',
      'À payer',
    ])
  })

  it('open each Type on its Statut « Tous »', () => {
    expect(typeChoices.map((type) => type.view)).toEqual([
      'all',
      'all_quotes',
      'all_invoices',
    ])
    expect(typeOfView('pending_quotes')).toBe('quote')
    expect(typeOfView('invoices_to_pay')).toBe('invoice')
    // « Documents manquants » shows Type « Tous » and no Statut.
    expect(typeOfView('missing_documents')).toBe('all')
  })

  it('list their rows', () => {
    expect(idsOf(rowsOf('all'))).toHaveLength(11)
    // Every devis, rejected included; every facture, whatever its status.
    expect(idsOf(rowsOf('all_quotes'))).toEqual([1, 2, 3, 4, 7, 9])
    expect(idsOf(rowsOf('validated_quotes'))).toEqual([1, 7, 9])
    // « En attente » and « À négocier », not « Rejeté » nor « Validé ».
    expect(idsOf(rowsOf('pending_quotes'))).toEqual([2, 3])
    expect(idsOf(rowsOf('rejected_quotes'))).toEqual([4])
    expect(idsOf(rowsOf('all_invoices'))).toEqual([5, 6, 8, 10, 11])
    expect(idsOf(rowsOf('paid_invoices'))).toEqual([5, 10])
    // « Impayée » and « En attente ».
    expect(idsOf(rowsOf('invoices_to_pay'))).toEqual([6, 8, 11])
    expect(idsOf(rowsOf('missing_documents'))).toEqual([
      2, 3, 4, 6, 7, 8, 9, 10, 11,
    ])
  })
})

describe('transactionTotals', () => {
  it('sums each devis status and the factures apart', () => {
    const totals = transactionTotals(scenarioRows, 'all')

    expect(totals.count).toBe(11)
    expect(totals.groups).toEqual([
      {
        id: 'validated_quotes',
        label: 'Devis validés',
        count: 3,
        totalTtc: 1320.4,
      },
      // « À négocier » included.
      {
        id: 'pending_quotes',
        label: 'Devis en attente',
        count: 2,
        totalTtc: 840.5,
      },
      {
        id: 'rejected_quotes',
        label: 'Devis rejetés',
        count: 1,
        totalTtc: 1080,
      },
      { id: 'invoices', label: 'Factures', count: 5, totalTtc: 1056.7 },
    ])
    expect(totals.groups.map((group) => group.label)).not.toContain(
      'Autres devis',
    )
  })

  it('names each devis sum after its Statut', () => {
    expect(
      transactionTotals(rowsOf('pending_quotes'), 'pending_quotes').groups,
    ).toEqual([
      {
        id: 'pending_quotes',
        label: 'Devis en attente',
        count: 2,
        totalTtc: 840.5,
      },
    ])
    expect(
      transactionTotals(rowsOf('rejected_quotes'), 'rejected_quotes').groups,
    ).toEqual([
      {
        id: 'rejected_quotes',
        label: 'Devis rejetés',
        count: 1,
        totalTtc: 1080,
      },
    ])
  })

  it('does not drift like a float sum', () => {
    const rows = [invoice(1, '0.10', 'paid'), invoice(2, '0.20', 'paid')].map(
      buildTransactionRow,
    )
    expect(0.1 + 0.2).not.toBe(0.3)
    expect(transactionTotals(rows, 'paid_invoices').groups).toEqual([
      { id: 'invoices', label: 'Factures payées', count: 2, totalTtc: 0.3 },
    ])
  })

  it('shows no sum without rows', () => {
    const totals = transactionTotals([], 'all')
    expect(totals.count).toBe(0)
    expect(totals.groups).toEqual([])
  })
})

describe('parseQuickView', () => {
  it('opens every view kept in the URL', () => {
    for (const view of [
      'all',
      'missing_documents',
      ...statusChoices.quote.map((choice) => choice.view),
      ...statusChoices.invoice.map((choice) => choice.view),
    ] as const) {
      expect(parseQuickView(view)).toBe(view)
    }
  })

  it('keeps the links made before', () => {
    expect(parseQuickView('missing_documents')).toBe('missing_documents')
    expect(parseQuickView('unpaid_invoices')).toBe('invoices_to_pay')
    expect(parseQuickView('quotes_to_confirm')).toBe('pending_quotes')
    expect(parseQuickView('quotes_to_negotiate')).toBe('pending_quotes')
    expect(parseQuickView('quotes_rejected')).toBe('rejected_quotes')
  })

  it('opens « Tous » for nothing or anything unknown', () => {
    expect(parseQuickView(null)).toBe('all')
    expect(parseQuickView('recent')).toBe('all')
    // Not a property every object has.
    expect(parseQuickView('toString')).toBe('all')
    expect(parseQuickView('constructor')).toBe('all')
    expect(parseQuickView('__proto__')).toBe('all')
  })
})

describe('quickViewPath', () => {
  it('leads to the page on the view', () => {
    expect(quickViewPath('validated_quotes')).toBe(
      '/devis-factures?quick_view=validated_quotes',
    )
    expect(quickViewPath('all')).toBe('/devis-factures')
  })
})

describe('viewAfterCardPress', () => {
  it('selects the card, then goes back to « Tous »', () => {
    expect(viewAfterCardPress('all', 'paid_invoices')).toBe('paid_invoices')
    expect(viewAfterCardPress('missing_documents', 'paid_invoices')).toBe(
      'paid_invoices',
    )
    expect(viewAfterCardPress('paid_invoices', 'paid_invoices')).toBe('all')
    // « Facturé » pressed while Factures + Toutes is chosen.
    expect(viewAfterCardPress('all_invoices', 'all_invoices')).toBe('all')
  })
})
