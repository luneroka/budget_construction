import type { ProjectTransactionRead } from '@/api/types'
import type { Transaction } from '@/types'
import { transactionToDomain } from '@/lib/apiAdapters'
import { formatCurrency } from '@/lib/format'
import { QUOTES_AND_INVOICES_PATH } from '@/lib/legacyRoutes'
import { statusLabels } from '@/lib/statusLabels'

// What « Devis et factures » lists: a Type and a Statut, or « Documents
// manquants » (reached from the Dashboard only), kept in the URL as
// `?quick_view=`. Choosing a Type resets its Statut to « Tous »/« Toutes »,
// so each Type-Statut pair is one view.
//
// This module is where the page decides which rows sit behind each Dashboard
// amount (spec 2026-12-19, decision 1): it must follow the financial engine's
// definitions (summary §6.4). `test_transaction_list_reconciliation.py` holds
// the backend side of the same rules.
export type QuickViewId =
  | 'all'
  | 'all_quotes'
  | 'validated_quotes'
  | 'pending_quotes'
  | 'rejected_quotes'
  | 'all_invoices'
  | 'paid_invoices'
  | 'invoices_to_pay'
  | 'missing_documents'

export type TypeChoice = 'all' | 'quote' | 'invoice'

export type TransactionWorkspaceRow = {
  transaction: Transaction
  documentFilenames: string[]
  searchText: string
}

// The Type control; each choice opens its Statut « Tous »/« Toutes ».
export const typeChoices: Array<{
  value: TypeChoice
  label: string
  view: QuickViewId
}> = [
  { value: 'all', label: 'Tous', view: 'all' },
  { value: 'quote', label: 'Devis', view: 'all_quotes' },
  { value: 'invoice', label: 'Factures', view: 'all_invoices' },
]

// The Statut control of each Type; « Tous » has none.
export const statusChoices: Record<
  Exclude<TypeChoice, 'all'>,
  Array<{ view: QuickViewId; label: string }>
> = {
  quote: [
    { view: 'all_quotes', label: 'Tous' },
    { view: 'validated_quotes', label: 'Validés' },
    { view: 'pending_quotes', label: 'En attente' },
    { view: 'rejected_quotes', label: 'Rejetés' },
  ],
  invoice: [
    { view: 'all_invoices', label: 'Toutes' },
    { view: 'paid_invoices', label: 'Payées' },
    { view: 'invoices_to_pay', label: 'À payer' },
  ],
}

// The Type a view belongs to; « Documents manquants » shows « Tous ».
export function typeOfView(view: QuickViewId): TypeChoice {
  if (statusChoices.quote.some((choice) => choice.view === view)) return 'quote'
  if (statusChoices.invoice.some((choice) => choice.view === view)) {
    return 'invoice'
  }
  return 'all'
}

export type AmountCardId = 'planned' | 'invoiced' | 'paid' | 'to_pay'

// The Dashboard's four amounts, each with the view that lists its rows.
export const amountCards: Array<{
  id: AmountCardId
  label: string
  view: QuickViewId
}> = [
  { id: 'planned', label: 'Coût prévu', view: 'validated_quotes' },
  { id: 'invoiced', label: 'Facturé', view: 'all_invoices' },
  { id: 'paid', label: 'Payé', view: 'paid_invoices' },
  { id: 'to_pay', label: 'À payer', view: 'invoices_to_pay' },
]

const quickViewIds = new Set<string>([
  'all',
  'missing_documents',
  ...statusChoices.quote.map((choice) => choice.view),
  ...statusChoices.invoice.map((choice) => choice.view),
])

// Links made before the Type and Statut filters, the Dashboard's included.
const formerQuickViewIds: Record<string, QuickViewId> = {
  unpaid_invoices: 'invoices_to_pay',
  quotes_to_confirm: 'pending_quotes',
  quotes_to_negotiate: 'pending_quotes',
  quotes_rejected: 'rejected_quotes',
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
    // « Coût prévu »
    case 'validated_quotes':
      return isQuote && transaction.quote_status === 'validated'
    // What is left to validate, « À négocier » included: the Dashboard widget
    // « Devis en attente ».
    case 'pending_quotes':
      return (
        isQuote &&
        (transaction.quote_status === 'to_confirm' ||
          transaction.quote_status === 'to_negotiate')
      )
    case 'rejected_quotes':
      return isQuote && transaction.quote_status === 'rejected'
    // « Facturé »: every invoice, whatever its status.
    case 'all_invoices':
      return isInvoice
    // « Payé »
    case 'paid_invoices':
      return isInvoice && transaction.invoice_status === 'paid'
    // « À payer », and the Dashboard widget « Factures à payer »: unpaid and
    // on hold.
    case 'invoices_to_pay':
      return (
        isInvoice &&
        (transaction.invoice_status === 'unpaid' ||
          transaction.invoice_status === 'on_hold')
      )
    case 'missing_documents':
      return transaction.document_state === 'missing'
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
