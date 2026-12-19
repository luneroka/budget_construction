import type { ProjectTransactionRead } from '@/api/types'
import type { Transaction } from '@/types'
import { transactionToDomain } from '@/lib/apiAdapters'
import { formatCurrency } from '@/lib/format'
import { QUOTES_AND_INVOICES_PATH } from '@/lib/legacyRoutes'
import { statusLabels } from '@/lib/statusLabels'

// The views of « Devis et factures », one selected at a time, kept in the URL
// as `?quick_view=`. The six pills, then the three views only an amount card
// selects (« Facturé » is the « Toutes les factures » pill's view).
//
// This module is where the page decides which rows sit behind each Dashboard
// amount (spec 2026-12-19, decision 1): it must follow the financial engine's
// definitions (summary §6.4). `test_transaction_list_reconciliation.py` holds
// the backend side of the same rules.
export type QuickViewId =
  | 'all'
  | 'all_quotes'
  | 'all_invoices'
  | 'pending_quotes'
  | 'unpaid_invoices'
  | 'missing_documents'
  | 'validated_quotes'
  | 'paid_invoices'
  | 'invoices_to_pay'

export type TransactionWorkspaceRow = {
  transaction: Transaction
  documentFilenames: string[]
  searchText: string
}

export const quickViews: Array<{ id: QuickViewId; label: string }> = [
  { id: 'all', label: 'Tous' },
  { id: 'all_quotes', label: 'Tous les devis' },
  { id: 'all_invoices', label: 'Toutes les factures' },
  { id: 'pending_quotes', label: 'Devis en attente' },
  { id: 'unpaid_invoices', label: 'Factures impayées' },
  { id: 'missing_documents', label: 'Documents manquants' },
]

export type AmountCardId = 'planned' | 'invoiced' | 'paid' | 'to_pay'

// The Dashboard's four amounts, each with the view that lists its rows.
export const amountCards: Array<{
  id: AmountCardId
  label: string
  explanation: string
  view: QuickViewId
}> = [
  {
    id: 'planned',
    label: 'Coût prévu',
    explanation: 'Devis validés',
    view: 'validated_quotes',
  },
  {
    id: 'invoiced',
    label: 'Facturé',
    explanation: 'Toutes les factures',
    view: 'all_invoices',
  },
  {
    id: 'paid',
    label: 'Payé',
    explanation: 'Factures payées',
    view: 'paid_invoices',
  },
  {
    id: 'to_pay',
    label: 'À payer',
    explanation: 'Factures impayées ou en attente',
    view: 'invoices_to_pay',
  },
]

const quickViewIds = new Set<string>([
  ...quickViews.map((view) => view.id),
  ...amountCards.map((card) => card.view),
])

// Links made before « Devis en attente » took in « Devis à négocier ».
const formerQuickViewIds: Record<string, QuickViewId> = {
  quotes_to_confirm: 'pending_quotes',
  quotes_to_negotiate: 'pending_quotes',
}

// The view a `?quick_view=` value opens; anything unknown opens « Tous ».
export function parseQuickView(value: string | null): QuickViewId {
  if (value === null) return 'all'
  if (quickViewIds.has(value)) return value as QuickViewId
  return formerQuickViewIds[value] ?? 'all'
}

export function quickViewPath(view: QuickViewId) {
  return view === 'all'
    ? QUOTES_AND_INVOICES_PATH
    : `${QUOTES_AND_INVOICES_PATH}?quick_view=${view}`
}

// Pressing an amount card selects its view, or goes back to « Tous » when
// that view is already selected.
export function viewAfterCardPress(
  activeView: QuickViewId,
  cardView: QuickViewId,
): QuickViewId {
  return activeView === cardView ? 'all' : cardView
}

export const transactionTypeLabels: Record<
  Transaction['transaction_type'],
  string
> = {
  quote: 'Devis',
  invoice: 'Facture',
}

export function getTransactionStatus(transaction: Transaction) {
  return transaction.quote_status ?? transaction.invoice_status
}

// What a transaction is called: its libellé, or else « Devis · Fournisseur »
// / « Facture · Fournisseur », or just its type without a supplier.
export function transactionDisplayTitle(
  transaction: Pick<
    Transaction,
    'title' | 'transaction_type' | 'supplier_name'
  >,
) {
  const title = transaction.title?.trim()
  if (title) return title

  const typeLabel = transactionTypeLabels[transaction.transaction_type]
  return transaction.supplier_name
    ? `${typeLabel} · ${transaction.supplier_name}`
    : typeLabel
}

export function lotLabel(lot: { code: string; designation: string }) {
  return `${lot.code} · ${lot.designation}`
}

export type TransactionSortField = 'date' | 'type' | 'amount' | 'lot' | 'status'

export type TransactionSort = {
  field: TransactionSortField
  direction: 'asc' | 'desc'
}

function statusSortLabel(transaction: Transaction) {
  const status = getTransactionStatus(transaction)
  return status ? (statusLabels[status] ?? status) : ''
}

function compareBy(
  field: TransactionSortField,
  left: Transaction,
  right: Transaction,
) {
  if (field === 'amount') return left.amount_ttc - right.amount_ttc

  if (field === 'type') {
    // Ascending: devis first.
    const rank = (transaction: Transaction) =>
      transaction.transaction_type === 'quote' ? 0 : 1
    return rank(left) - rank(right)
  }

  if (field === 'lot') {
    // By code then name, « 2 » before « 10 ».
    const label = (transaction: Transaction) =>
      lotLabel({
        code: transaction.lot_code,
        designation: transaction.lot_designation,
      })
    return label(left).localeCompare(label(right), 'fr', { numeric: true })
  }

  if (field === 'status') {
    return statusSortLabel(left).localeCompare(statusSortLabel(right), 'fr')
  }

  return left.issued_date.localeCompare(right.issued_date)
}

export function sortTransactions(
  rows: TransactionWorkspaceRow[],
  { field, direction }: TransactionSort,
): TransactionWorkspaceRow[] {
  const sign = direction === 'asc' ? 1 : -1

  return [...rows].sort(
    ({ transaction: left }, { transaction: right }) =>
      compareBy(field, left, right) * sign ||
      // Inside one type, lot or status, the newest first.
      (field === 'type' || field === 'lot' || field === 'status'
        ? compareBy('date', right, left)
        : 0) ||
      Number(right.id) - Number(left.id),
  )
}

function buildSearchText({
  transaction,
  documentFilenames,
}: TransactionWorkspaceRow) {
  return [
    transaction.supplier_name ?? '',
    lotLabel({
      code: transaction.lot_code,
      designation: transaction.lot_designation,
    }),
    transaction.title ?? '',
    transaction.reference ?? '',
    transaction.transaction_type,
    transactionTypeLabels[transaction.transaction_type],
    String(transaction.amount_ttc),
    transaction.amount_ttc.toFixed(2),
    formatCurrency(transaction.amount_ttc),
    ...documentFilenames,
  ]
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
}

export function buildTransactionRow(
  transaction: ProjectTransactionRead,
): TransactionWorkspaceRow {
  const row = {
    documentFilenames: transaction.document_original_filenames,
    searchText: '',
    transaction: transactionToDomain(transaction),
  }

  return {
    ...row,
    searchText: buildSearchText(row),
  }
}

function dateAtStart(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate())
}

export function isWithinLastDays(
  value: string,
  days: number,
  now = new Date(),
) {
  const issuedDate = dateAtStart(new Date(`${value}T00:00:00`))
  const today = dateAtStart(now)
  const cutoff = new Date(today)
  cutoff.setDate(today.getDate() - days + 1)

  return issuedDate >= cutoff && issuedDate <= today
}

export function isInCurrentMonth(value: string, now = new Date()) {
  const issuedDate = new Date(`${value}T00:00:00`)

  return (
    issuedDate.getFullYear() === now.getFullYear() &&
    issuedDate.getMonth() === now.getMonth()
  )
}

export function matchesQuickView(
  row: TransactionWorkspaceRow,
  quickView: QuickViewId,
) {
  const { transaction } = row
  const isQuote = transaction.transaction_type === 'quote'
  const isInvoice = transaction.transaction_type === 'invoice'

  switch (quickView) {
    case 'all_quotes':
      return isQuote
    // « Facturé »: every invoice, whatever its status.
    case 'all_invoices':
      return isInvoice
    // The Dashboard widget « Devis en attente »: to confirm or to negotiate.
    case 'pending_quotes':
      return (
        isQuote &&
        (transaction.quote_status === 'to_confirm' ||
          transaction.quote_status === 'to_negotiate')
      )
    // Not « À payer »: invoices on hold are left out.
    case 'unpaid_invoices':
      return isInvoice && transaction.invoice_status === 'unpaid'
    case 'missing_documents':
      return transaction.document_state === 'missing'
    // « Coût prévu »
    case 'validated_quotes':
      return isQuote && transaction.quote_status === 'validated'
    // « Payé »
    case 'paid_invoices':
      return isInvoice && transaction.invoice_status === 'paid'
    // « À payer »
    case 'invoices_to_pay':
      return (
        isInvoice &&
        (transaction.invoice_status === 'unpaid' ||
          transaction.invoice_status === 'on_hold')
      )
    case 'all':
      return true
  }
}

export type TransactionGroupTotal = { count: number; totalTtc: number }

export type TransactionTotals = {
  count: number
  validatedQuotes: TransactionGroupTotal
  // Every other devis, rejected ones included.
  otherQuotes: TransactionGroupTotal
  invoices: TransactionGroupTotal
}

// The total line under the filters: devis and factures are summed apart and
// never added together. Sums are made in cents so they hold to the cent.
export function transactionTotals(
  rows: TransactionWorkspaceRow[],
): TransactionTotals {
  const cents = { validatedQuotes: 0, otherQuotes: 0, invoices: 0 }
  const counts = { validatedQuotes: 0, otherQuotes: 0, invoices: 0 }

  rows.forEach(({ transaction }) => {
    const group =
      transaction.transaction_type === 'invoice'
        ? 'invoices'
        : transaction.quote_status === 'validated'
          ? 'validatedQuotes'
          : 'otherQuotes'
    cents[group] += Math.round(transaction.amount_ttc * 100)
    counts[group] += 1
  })

  const total = (group: keyof typeof cents) => ({
    count: counts[group],
    totalTtc: cents[group] / 100,
  })

  return {
    count: rows.length,
    validatedQuotes: total('validatedQuotes'),
    otherQuotes: total('otherQuotes'),
    invoices: total('invoices'),
  }
}
