import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Eye,
  FileText,
  Files,
  Trash2,
} from 'lucide-react'

import { getApiErrorMessage } from '@/api/client'
import { useProjectLotsQuery } from '@/api/lots'
import {
  useProjectDashboardFinancialOverviewQuery,
  useProjectQuery,
} from '@/api/projects'
import { useSuppliersQuery } from '@/api/suppliers'
import { useProjectTransactionsQuery } from '@/api/transactions'
import { DeleteTransactionDialog } from '@/components/budget/DeleteTransactionDialog'
import type {
  TransactionAction,
  TransactionDeleteState,
  TransactionReviewState,
} from '@/components/budget/types'
import {
  TransactionModal,
  TransactionReviewModal,
  type ViewedTransactionContext,
} from '@/components/budget/TransactionModal'
import { invoicePrefillFromQuote } from '@/components/budget/transaction-form/transactionForm'
import { DocumentViewerDialog } from '@/components/shared/DocumentViewerDialog'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { SupplierLink } from '@/components/suppliers/SupplierLink'
import { PaginationFooter } from '@/components/shared/PaginationFooter'
import {
  paginationPageSizeOptions,
  usePagination,
} from '@/components/shared/usePagination'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Select } from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  decimalToNumber,
  projectToDomain,
  suppliersToDomain,
} from '@/lib/apiAdapters'
import { visibleLots } from '@/lib/lots'
import {
  amountCards,
  buildTransactionRow,
  getTransactionStatus,
  isInCurrentMonth,
  isWithinLastDays,
  lotLabel,
  matchesQuickView,
  parseQuickView,
  statusChoices,
  transactionDisplayTitle,
  transactionTotals,
  typeChoices,
  typeOfView,
  type TypeChoice,
  type AmountCardId,
  type QuickViewId,
  type TransactionWorkspaceRow,
  sortTransactions,
  type TransactionSort,
  type TransactionSortField,
  viewAfterCardPress,
} from '@/lib/transactionWorkspace'
import {
  formatDocumentPositionLabel,
  formatOriginalFilename,
} from '@/lib/documents'
import { formatCurrency, formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { notifyError } from '@/lib/toasts'
import { useSelectedProjectId } from '@/state/appState'
import { useTransactionDocumentViewer } from '@/hooks/useTransactionDocumentViewer'
import type { Transaction } from '@/types'
import { normalizeSearchText } from '@/lib/searchHighlight'

type DateFilter = 'all' | 'last_7_days' | 'last_30_days' | 'current_month'

// The sort buttons a phone shows above its stacked rows.
const phoneSortFields: Array<[TransactionSortField, string]> = [
  ['date', 'Date'],
  ['type', 'Type'],
  ['lot', 'Lot'],
  ['amount', 'Montant'],
  ['status', 'Statut'],
]

// The table's columns. A phone shows one stacked cell per row instead, so
// each row's amount and status read without scrolling sideways.
const COLUMN_COUNT = 8
const desktopCell = 'hidden sm:table-cell'

function matchesDateFilter(row: TransactionWorkspaceRow, filter: DateFilter) {
  if (filter === 'last_7_days') {
    return isWithinLastDays(row.transaction.issued_date, 7)
  }

  if (filter === 'last_30_days') {
    return isWithinLastDays(row.transaction.issued_date, 30)
  }

  if (filter === 'current_month') {
    return isInCurrentMonth(row.transaction.issued_date)
  }

  return true
}

function TransactionTableMessage({
  className,
  message,
  children,
}: {
  className?: string
  message: string
  children?: ReactNode
}) {
  return (
    <TableRow>
      <TableCell colSpan={COLUMN_COUNT} className={className}>
        {message}
        {children}
      </TableCell>
    </TableRow>
  )
}

type SortProps = {
  field: TransactionSortField
  sort: TransactionSort
  onSort: (field: TransactionSortField) => void
}

function SortButton({
  align = 'left',
  children,
  field,
  sort,
  onSort,
}: SortProps & { align?: 'left' | 'right'; children: string }) {
  const isActive = sort.field === field
  const Icon = !isActive
    ? ArrowUpDown
    : sort.direction === 'asc'
      ? ArrowUp
      : ArrowDown

  return (
    <button
      type="button"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-sm text-left font-semibold text-foreground transition-colors hover:text-gold',
        align === 'right' && 'justify-end',
      )}
      onClick={() => onSort(field)}
    >
      {children}
      <Icon className="h-3.5 w-3.5" aria-hidden />
    </button>
  )
}

function SortableHeader({
  align = 'left',
  children,
  ...sortProps
}: SortProps & { align?: 'left' | 'right'; children: string }) {
  return (
    <TableHead
      className={cn(
        desktopCell,
        'whitespace-nowrap',
        align === 'right' && 'text-right',
      )}
    >
      <SortButton align={align} {...sortProps}>
        {children}
      </SortButton>
    </TableHead>
  )
}

function RowActions({
  transaction,
  isOpeningDocuments,
  onOpenDocuments,
  onReview,
  onDelete,
}: {
  transaction: Transaction
  isOpeningDocuments: boolean
  onOpenDocuments: () => void
  onReview: () => void
  onDelete: () => void
}) {
  return (
    <div className="inline-flex justify-end gap-1">
      {transaction.document_state === 'attached' ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={
            transaction.document_count > 1
              ? 'Voir les documents'
              : 'Voir le document'
          }
          disabled={isOpeningDocuments}
          onClick={onOpenDocuments}
        >
          {transaction.document_count > 1 ? (
            <Files aria-hidden />
          ) : (
            <FileText aria-hidden />
          )}
        </Button>
      ) : null}
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="Voir la transaction"
        onClick={onReview}
      >
        <Eye aria-hidden />
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="Supprimer la transaction"
        onClick={onDelete}
      >
        <Trash2 aria-hidden />
      </Button>
    </div>
  )
}

export function TransactionsPage() {
  const projectId = useSelectedProjectId()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeQuickView = parseQuickView(searchParams.get('quick_view'))
  const projectQuery = useProjectQuery(projectId)
  // The Dashboard's own figures, never a sum made here (spec 2026-12-19).
  const overviewQuery = useProjectDashboardFinancialOverviewQuery(projectId)
  const transactionsQuery = useProjectTransactionsQuery(projectId)
  const suppliersQuery = useSuppliersQuery({ enabled: projectId !== null })
  const lotsQuery = useProjectLotsQuery(projectId)
  const pickableLots = useMemo(
    () => visibleLots(lotsQuery.data),
    [lotsQuery.data],
  )
  const project = useMemo(
    () => (projectQuery.data ? projectToDomain(projectQuery.data) : null),
    [projectQuery.data],
  )
  const [search, setSearch] = useState('')
  const [lotFilter, setLotFilter] = useState('all')
  const [supplierFilter, setSupplierFilter] = useState('all')
  const [dateFilter, setDateFilter] = useState<DateFilter>('all')

  // The Fournisseur / Date selects are hidden for now to
  // steer people to the search bar, but the row is kept in the tree rather than
  // deleted: flip this to true to get it back exactly as it was. The filter
  // state above stays at 'all' while hidden, so results are unaffected. The
  // annotation is load-bearing -- without it TS narrows the flag to `false`,
  // marks the JSX unreachable and `noUnusedLocals` then fails on the setters.
  const showSecondaryFilters: boolean = false
  const [sort, setSort] = useState<TransactionSort>({
    field: 'date',
    direction: 'desc',
  })
  const [transactionReview, setTransactionReview] =
    useState<TransactionReviewState | null>(null)
  const [activeAction, setActiveAction] = useState<TransactionAction | null>(
    null,
  )
  const [transactionDelete, setTransactionDelete] =
    useState<TransactionDeleteState | null>(null)
  const documentViewer = useTransactionDocumentViewer()
  const [openingDocumentsTransactionId, setOpeningDocumentsTransactionId] =
    useState<string | null>(null)
  const suppliers = useMemo(
    () => suppliersToDomain(suppliersQuery.data),
    [suppliersQuery.data],
  )
  const transactionRows = useMemo(
    () => (transactionsQuery.data ?? []).map(buildTransactionRow),
    [transactionsQuery.data],
  )
  const normalizedSearch = normalizeSearchText(search)
  const secondaryFilteredRows = useMemo(
    () =>
      transactionRows.filter((row) => {
        if (normalizedSearch && !row.searchText.includes(normalizedSearch)) {
          return false
        }

        if (
          lotFilter !== 'all' &&
          String(row.transaction.lot_id) !== lotFilter
        ) {
          return false
        }

        if (supplierFilter === 'none' && row.transaction.supplier_id !== null) {
          return false
        }

        if (
          supplierFilter !== 'all' &&
          supplierFilter !== 'none' &&
          row.transaction.supplier_id !== supplierFilter
        ) {
          return false
        }

        return matchesDateFilter(row, dateFilter)
      }),
    [dateFilter, lotFilter, normalizedSearch, supplierFilter, transactionRows],
  )
  const activeType = typeOfView(activeQuickView)
  const activeStatusChoices =
    activeType === 'all' ? null : statusChoices[activeType]
  // Each Statut choice's count, under the lot and the search.
  const statusCounts = useMemo(
    () =>
      new Map(
        (activeStatusChoices ?? []).map((choice) => [
          choice.view,
          secondaryFilteredRows.filter((row) =>
            matchesQuickView(row, choice.view),
          ).length,
        ]),
      ),
    [activeStatusChoices, secondaryFilteredRows],
  )
  const isMissingDocuments = activeQuickView === 'missing_documents'
  const filteredRows = useMemo(
    () =>
      secondaryFilteredRows.filter((row) =>
        matchesQuickView(row, activeQuickView),
      ),
    [activeQuickView, secondaryFilteredRows],
  )
  const sortedRows = useMemo(
    () => sortTransactions(filteredRows, sort),
    [filteredRows, sort],
  )
  const totals = useMemo(
    () => transactionTotals(filteredRows, activeQuickView),
    [activeQuickView, filteredRows],
  )
  const overview = overviewQuery.data
  const cardAmounts: Record<AmountCardId, number> | null = overview
    ? {
        planned: decimalToNumber(overview.planned_cost_ttc),
        invoiced: decimalToNumber(overview.invoiced_amount_ttc),
        paid: decimalToNumber(overview.paid_invoice_amount_ttc),
        to_pay: decimalToNumber(overview.to_pay_amount_ttc),
      }
    : null
  // Every lot that holds a transaction, in the project's lot order.
  const lotOptions = useMemo(() => {
    const usedLotIds = new Set(
      transactionRows.map((row) => row.transaction.lot_id),
    )
    return (lotsQuery.data ?? []).filter((lot) => usedLotIds.has(lot.id))
  }, [lotsQuery.data, transactionRows])
  const supplierOptions = useMemo(() => {
    const options = new Map<string, string>()
    let hasNoSupplier = false

    transactionRows.forEach((row) => {
      if (row.transaction.supplier_id === null) {
        hasNoSupplier = true
      } else {
        options.set(
          row.transaction.supplier_id,
          row.transaction.supplier_name ?? 'Fournisseur',
        )
      }
    })

    return {
      hasNoSupplier,
      suppliers: [...options.entries()].sort((left, right) =>
        left[1].localeCompare(right[1], 'fr'),
      ),
    }
  }, [transactionRows])

  // A lot or a search of one project means nothing in another.
  useEffect(() => {
    setLotFilter('all')
    setSearch('')
  }, [projectId])

  function selectQuickView(quickView: QuickViewId) {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (quickView === 'all') {
        next.delete('quick_view')
      } else {
        next.set('quick_view', quickView)
      }
      return next
    })
  }

  // A card lists exactly the rows behind its amount, so it clears lot and
  // search; pressed again, it goes back to « Tous ».
  function pressAmountCard(cardView: QuickViewId) {
    setLotFilter('all')
    setSearch('')
    selectQuickView(viewAfterCardPress(activeQuickView, cardView))
  }

  // A Type opens its Statut « Tous »/« Toutes »; lot and search stay.
  function chooseType(type: TypeChoice) {
    const choice = typeChoices.find((candidate) => candidate.value === type)
    if (choice) selectQuickView(choice.view)
  }

  function showEverything() {
    setLotFilter('all')
    setSearch('')
    selectQuickView('all')
  }

  const {
    pageItems: paginatedRows,
    pageSize,
    setPageSize,
    currentPage,
    setCurrentPage,
    totalPages,
    pageStart,
    totalCount,
  } = usePagination(
    sortedRows,
    `${activeQuickView}|${lotFilter}|${dateFilter}|${normalizedSearch}|${projectId}|${supplierFilter}`,
  )
  const pageError =
    projectQuery.error ??
    transactionsQuery.error ??
    suppliersQuery.error ??
    null
  const isLoading =
    projectQuery.isLoading ||
    transactionsQuery.isLoading ||
    suppliersQuery.isLoading
  const isRefreshing =
    !isLoading &&
    !pageError &&
    (projectQuery.isFetching ||
      transactionsQuery.isFetching ||
      suppliersQuery.isFetching)

  function retryQueries() {
    void projectQuery.refetch()
    void transactionsQuery.refetch()
    void suppliersQuery.refetch()
  }

  function addInvoiceForQuote(quote: Transaction) {
    setTransactionReview(null)
    setActiveAction({
      lotId: quote.lot_id,
      transactionType: 'invoice',
      prefill: invoicePrefillFromQuote(quote),
    })
  }

  function updateSort(field: TransactionSortField) {
    setSort((current) => {
      if (current.field !== field) {
        // Text columns start at A, dates and amounts at the largest.
        // Type starts with the devis.
        const isText = field === 'type' || field === 'lot' || field === 'status'
        return { field, direction: isText ? 'asc' : 'desc' }
      }

      return {
        field,
        direction: current.direction === 'asc' ? 'desc' : 'asc',
      }
    })
  }

  function formatTransactionContextLabel(context: ViewedTransactionContext) {
    return [
      transactionDisplayTitle(context.transaction),
      context.transaction.lot_code,
      formatCurrency(context.transaction.amount_ttc),
    ]
      .filter(Boolean)
      .join(' • ')
  }

  async function openTransactionDocumentsViewer(
    context: ViewedTransactionContext,
  ) {
    const transactionId = Number(context.transaction.id)
    if (!Number.isInteger(transactionId)) {
      notifyError('Identifiant de transaction invalide.')
      return
    }

    setOpeningDocumentsTransactionId(context.transaction.id)
    await documentViewer.open(
      transactionId,
      formatTransactionContextLabel(context),
    )
    setOpeningDocumentsTransactionId(null)
  }

  function renderTableBody() {
    if (isLoading) {
      return (
        <TransactionTableMessage
          className="py-8 text-center text-muted-foreground"
          message="Chargement des devis et factures..."
        />
      )
    }

    if (pageError) {
      return (
        <TransactionTableMessage
          className="py-8 text-center text-destructive"
          message="Impossible de charger les devis et factures."
        />
      )
    }

    if (transactionRows.length === 0) {
      return (
        <TransactionTableMessage
          className="py-8 text-center text-muted-foreground"
          message="Aucun devis ni facture enregistré."
        />
      )
    }

    if (paginatedRows.length === 0) {
      return (
        <TransactionTableMessage
          className="py-8 text-center text-muted-foreground"
          message="Aucun devis ni facture pour ces filtres."
        >
          <div className="mt-3">
            <Button size="sm" variant="outline" onClick={showEverything}>
              Tout afficher
            </Button>
          </div>
        </TransactionTableMessage>
      )
    }

    return paginatedRows.map(({ transaction }) => {
      const status = getTransactionStatus(transaction)
      const context = { transaction }
      const lot = lotLabel({
        code: transaction.lot_code,
        designation: transaction.lot_designation,
      })
      const actions = (
        <RowActions
          transaction={transaction}
          isOpeningDocuments={openingDocumentsTransactionId === transaction.id}
          onOpenDocuments={() => void openTransactionDocumentsViewer(context)}
          onReview={() => setTransactionReview({ context })}
          onDelete={() => setTransactionDelete(context)}
        />
      )

      return (
        <TableRow key={transaction.id} dense>
          <TableCell className={cn(desktopCell, 'whitespace-nowrap')}>
            {formatDate(transaction.issued_date)}
          </TableCell>
          <TableCell className={cn(desktopCell, 'whitespace-nowrap')}>
            <StatusBadge status={transaction.transaction_type} />
          </TableCell>
          <TableCell className={cn(desktopCell, 'min-w-44')}>
            <div className="font-medium">
              {transactionDisplayTitle(transaction)}
            </div>
            {transaction.reference ? (
              <div className="text-xs text-muted-foreground">
                {transaction.reference}
              </div>
            ) : null}
          </TableCell>
          <TableCell className={cn(desktopCell, 'min-w-40 font-medium')}>
            <SupplierLink
              supplierId={transaction.supplier_id}
              name={transaction.supplier_name}
            />
          </TableCell>
          <TableCell className={cn(desktopCell, 'min-w-44')}>
            <Link
              to={`/lots/${transaction.lot_id}`}
              className="underline-offset-4 hover:text-gold hover:underline"
            >
              {lot}
            </Link>
          </TableCell>
          <TableCell
            className={cn(
              desktopCell,
              'whitespace-nowrap text-right font-medium',
            )}
          >
            {formatCurrency(transaction.amount_ttc)}
          </TableCell>
          <TableCell className={cn(desktopCell, 'whitespace-nowrap')}>
            {status ? <StatusBadge status={status} /> : null}
          </TableCell>
          <TableCell
            className={cn(desktopCell, 'whitespace-nowrap text-right')}
          >
            {/* Right-aligned so the rail keeps its position whether or not the
                documents icon is there, matching the lot page's supplier
                table. */}
            {actions}
          </TableCell>
          {/* A phone: libellé and amount, then type, status and actions,
              then date, supplier and lot. */}
          <TableCell className="sm:hidden">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium">
                  {transactionDisplayTitle(transaction)}
                </div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {[
                    formatDate(transaction.issued_date),
                    transaction.supplier_name,
                    lot,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              <div className="shrink-0 whitespace-nowrap text-right font-medium">
                {formatCurrency(transaction.amount_ttc)}
              </div>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                <StatusBadge status={transaction.transaction_type} />
                {status ? <StatusBadge status={status} /> : null}
              </div>
              {actions}
            </div>
          </TableCell>
        </TableRow>
      )
    })
  }

  if (!projectId) {
    return (
      <section>
        <PageHeader
          title="Devis et factures"
          description="Sélectionnez un projet pour consulter ses devis et ses factures."
        />
        <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
          Aucun projet actif.
        </div>
      </section>
    )
  }

  return (
    <section>
      <PageHeader
        title="Devis et factures"
        description="Vue chronologique de tous les devis et factures du projet."
      />

      {/* The Dashboard's four amounts, each listing the rows behind it. They
          never follow the filters: the total line does. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {amountCards.map((card) => {
          const isSelected = activeQuickView === card.view

          return (
            <button
              key={card.id}
              type="button"
              aria-pressed={isSelected}
              className={cn(
                'rounded-lg border bg-card px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                isSelected
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border hover:bg-muted/50',
              )}
              onClick={() => pressAmountCard(card.view)}
            >
              <span
                className={cn(
                  'block text-xs',
                  !isSelected && 'text-muted-foreground',
                )}
              >
                {card.label}
              </span>
              <span
                className={cn(
                  'mt-1 block text-xl font-semibold tabular-nums',
                  !isSelected && 'text-foreground',
                )}
              >
                {cardAmounts ? (
                  formatCurrency(cardAmounts[card.id])
                ) : overviewQuery.isError ? (
                  '—'
                ) : (
                  // Loading: a placeholder, never 0 € as if it were real.
                  <span className="inline-block h-6 w-24 animate-pulse rounded bg-muted align-middle" />
                )}
              </span>
            </button>
          )
        })}
      </div>

      {overviewQuery.isError && !cardAmounts ? (
        <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Impossible de charger les montants du projet.
          <Button
            className="ml-3"
            size="sm"
            variant="outline"
            onClick={() => void overviewQuery.refetch()}
          >
            Réessayer
          </Button>
        </div>
      ) : null}

      {/* One line: Type, a divider and its Statut on the left, search and
          lot on the right. When it does not fit, search and lot move
          together to a second line; a phone stacks Type, Statut, search and
          lot. */}
      <div className="mt-4 flex flex-col gap-3 md:flex-row md:flex-wrap md:items-center">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <SegmentedControl
            aria-label="Type"
            className="w-full md:w-auto [&>button]:flex-1 md:[&>button]:flex-none"
            value={activeType}
            options={typeChoices.map((choice) => ({
              value: choice.value,
              label: choice.label,
            }))}
            onChange={chooseType}
          />
          {activeStatusChoices ? (
            <>
              <span
                aria-hidden
                className="hidden h-6 w-px bg-border md:block"
              />
              <SegmentedControl
                aria-label="Statut"
                variant="chips"
                value={activeQuickView}
                options={activeStatusChoices.map((choice) => ({
                  value: choice.view,
                  label: (
                    <>
                      {choice.label}
                      {/* No count while loading or after a failure: never a
                          0 that is not real. */}
                      {!isLoading && !pageError ? (
                        <span className="ml-1.5 tabular-nums opacity-70">
                          {statusCounts.get(choice.view) ?? 0}
                        </span>
                      ) : null}
                    </>
                  ),
                }))}
                onChange={selectQuickView}
              />
            </>
          ) : null}
        </div>
        <div className="flex flex-col gap-3 md:ml-auto md:flex-row md:items-center">
          <Input
            className="w-full md:w-72"
            aria-label="Rechercher"
            value={search}
            placeholder="Rechercher..."
            onChange={(event) => setSearch(event.target.value)}
          />
          <Select
            className="w-full md:w-72"
            aria-label="Filtrer par lot"
            value={lotFilter}
            onChange={(event) => setLotFilter(event.target.value)}
          >
            <option value="all">Tous les lots</option>
            {lotOptions.map((lot) => (
              <option key={lot.id} value={String(lot.id)}>
                {lotLabel(lot)}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {showSecondaryFilters ? (
        <div className="mt-2 grid gap-2 bg-muted/15 py-2 sm:grid-cols-2">
          <div className="space-y-1">
            <label
              className="text-xs font-medium text-muted-foreground"
              htmlFor="transactions-supplier-filter"
            >
              Fournisseur
            </label>
            <Select
              id="transactions-supplier-filter"
              value={supplierFilter}
              onChange={(event) => setSupplierFilter(event.target.value)}
            >
              <option value="all">Tous les fournisseurs</option>
              {supplierOptions.hasNoSupplier ? (
                <option value="none">Sans fournisseur</option>
              ) : null}
              {supplierOptions.suppliers.map(([supplierId, supplierName]) => (
                <option key={supplierId} value={supplierId}>
                  {supplierName}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <label
              className="text-xs font-medium text-muted-foreground"
              htmlFor="transactions-date-filter"
            >
              Date
            </label>
            <Select
              id="transactions-date-filter"
              value={dateFilter}
              onChange={(event) =>
                setDateFilter(event.target.value as DateFilter)
              }
            >
              <option value="all">Toutes les dates</option>
              <option value="last_7_days">7 derniers jours</option>
              <option value="last_30_days">30 derniers jours</option>
              <option value="current_month">Mois en cours</option>
            </Select>
          </div>
        </div>
      ) : null}

      {pageError ? (
        <div className="mt-4 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {getApiErrorMessage(pageError)}
          <Button
            className="ml-3"
            size="sm"
            variant="outline"
            onClick={retryQueries}
          >
            Réessayer
          </Button>
        </div>
      ) : null}

      <div className="mt-4 overflow-hidden rounded-lg border border-border bg-card">
        {/* What is listed, on every page: devis and factures are summed
            apart, never together. Hidden while loading or after a failure. */}
        {!isLoading &&
        !pageError &&
        (totals.count > 0 || isMissingDocuments) ? (
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-border px-4 py-2 text-sm text-muted-foreground">
            {totals.count > 0 ? (
              <span className="font-medium text-foreground">
                {totals.count} {totals.count > 1 ? 'lignes' : 'ligne'}
              </span>
            ) : null}
            {totals.groups.map((group) => (
              <span key={group.id} className="whitespace-nowrap">
                {group.label} :{' '}
                <span className="font-medium text-foreground tabular-nums">
                  {formatCurrency(group.totalTtc)}
                </span>
              </span>
            ))}
            {/* Reached from the Dashboard only: no control shows it. */}
            {isMissingDocuments ? (
              <span className="whitespace-nowrap">
                <span className="font-medium text-foreground">
                  Documents manquants uniquement
                </span>
                {' · '}
                <button
                  type="button"
                  className="rounded-sm text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={showEverything}
                >
                  Tout afficher
                </button>
              </span>
            ) : null}
          </div>
        ) : null}
        {isRefreshing ? (
          <div className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
            Actualisation des devis et factures...
          </div>
        ) : null}
        <Table>
          <TableHeader>
            <TableRow>
              <SortableHeader field="date" sort={sort} onSort={updateSort}>
                Date
              </SortableHeader>
              <SortableHeader field="type" sort={sort} onSort={updateSort}>
                Type
              </SortableHeader>
              <TableHead className={cn(desktopCell, 'whitespace-nowrap')}>
                Libellé
              </TableHead>
              <TableHead className={cn(desktopCell, 'whitespace-nowrap')}>
                Fournisseur
              </TableHead>
              <SortableHeader field="lot" sort={sort} onSort={updateSort}>
                Lot
              </SortableHeader>
              <SortableHeader
                align="right"
                field="amount"
                sort={sort}
                onSort={updateSort}
              >
                Montant TTC
              </SortableHeader>
              <SortableHeader field="status" sort={sort} onSort={updateSort}>
                Statut
              </SortableHeader>
              <TableHead
                className={cn(desktopCell, 'text-right whitespace-nowrap')}
              >
                Actions
              </TableHead>
              <TableHead className="sm:hidden">
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {phoneSortFields.map(([field, label]) => (
                    <SortButton
                      key={field}
                      field={field}
                      sort={sort}
                      onSort={updateSort}
                    >
                      {label}
                    </SortButton>
                  ))}
                </div>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>{renderTableBody()}</TableBody>
        </Table>
        <PaginationFooter
          pageStart={pageStart}
          pageSize={pageSize}
          totalCount={totalCount}
          currentPage={currentPage}
          totalPages={totalPages}
          onPageChange={setCurrentPage}
          leading={
            <Select
              className="w-24"
              aria-label="Devis et factures par page"
              value={String(pageSize)}
              onChange={(event) => setPageSize(Number(event.target.value))}
            >
              {paginationPageSizeOptions.map((option) => (
                <option key={option} value={option}>
                  {option} / p.
                </option>
              ))}
            </Select>
          }
        />
      </div>

      {project && transactionReview ? (
        <TransactionReviewModal
          project={project}
          context={transactionReview.context}
          lots={pickableLots}
          suppliers={suppliers}
          onAddInvoiceForQuote={addInvoiceForQuote}
          onClose={() => setTransactionReview(null)}
        />
      ) : null}

      {project && activeAction ? (
        <TransactionModal
          project={project}
          lots={pickableLots}
          initialLotId={activeAction.lotId}
          initialType={activeAction.transactionType}
          prefill={activeAction.prefill}
          suppliers={suppliers}
          onClose={() => setActiveAction(null)}
        />
      ) : null}

      {documentViewer.isOpen && documentViewer.document ? (
        <DocumentViewerDialog
          title={documentViewer.contextLabel}
          positionLabel={formatDocumentPositionLabel(
            documentViewer.index + 1,
            documentViewer.count,
          )}
          subtitle={formatOriginalFilename(
            documentViewer.document.original_filename,
          )}
          url={documentViewer.url}
          isPending={documentViewer.isLoading}
          error={documentViewer.error}
          onClose={documentViewer.close}
          onDownload={() => void documentViewer.download()}
          onPrevious={documentViewer.goToPrevious}
          onNext={documentViewer.goToNext}
          hasPrevious={documentViewer.index > 0}
          hasNext={documentViewer.index < documentViewer.count - 1}
        />
      ) : null}

      {transactionDelete ? (
        <DeleteTransactionDialog
          context={transactionDelete}
          projectId={projectId}
          onCancel={() => setTransactionDelete(null)}
          onConfirm={() => setTransactionDelete(null)}
        />
      ) : null}
    </section>
  )
}
