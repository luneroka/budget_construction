import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, Eye, Trash2 } from 'lucide-react'

import { invalidateDocumentQueries } from '@/api/budget-workspace-cache'
import { getApiErrorMessage } from '@/api/client'
import {
  documentQueryKeys,
  getDocumentDownloadUrl,
  useDeleteDocumentMutation,
  useDocumentsQuery,
} from '@/api/documents'
import {
  getSupplierDocumentDownloadUrl,
  invalidateSupplierDocumentQueries,
  useDeleteSupplierDocumentMutation,
} from '@/api/supplier-documents'
import { trashQueryKeys } from '@/api/trash'
import type { DocumentListRead, DocumentsListItem } from '@/api/types'
import { PageHeader } from '@/components/shared/PageHeader'
import { ConfirmationDialog } from '@/components/shared/ConfirmationDialog'
import { DocumentViewerDialog } from '@/components/shared/DocumentViewerDialog'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { SupplierDocumentTypeBadge } from '@/components/suppliers/SupplierDocumentBadges'
import { SupplierLink } from '@/components/suppliers/SupplierLink'
import { PaginationFooter } from '@/components/shared/PaginationFooter'
import { TableToolbar } from '@/components/shared/TableToolbar'
import {
  paginationPageSizeOptions,
  usePagination,
} from '@/components/shared/usePagination'
import { Button } from '@/components/ui/button'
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
  downloadDocument,
  downloadSupplierDocument,
  formatDocumentPositionLabel,
  formatDocumentViewerTitle,
  formatOriginalFilename,
} from '@/lib/documents'
import { formatCurrency, formatDate } from '@/lib/format'
import { supplierDocumentTypeLabels } from '@/lib/supplierDocuments'
import { notifyError, notifySuccess } from '@/lib/toasts'
import { useSelectedProjectId } from '@/state/appState'
import { normalizeSearchText } from '@/lib/searchHighlight'

type DocumentAction = 'view' | 'download'

const documentTransactionTypeLabels: Record<
  DocumentListRead['transaction_type'],
  string
> = {
  quote: 'Devis',
  invoice: 'Facture',
}

function formatTransactionTitle(description: string | null): string | null {
  if (!description) return null

  const [documentLabel, ...subjectParts] = description.split(' - ')
  const subject = subjectParts.join(' - ')

  if (!subject) return description

  return `${subject} - ${documentLabel}`
}

function formatDocumentDisplayName(document: DocumentsListItem): string {
  if (document.type === 'supplier_document') {
    return `${supplierDocumentTypeLabels[document.document_type]} • ${document.supplier_name}`
  }

  const typeLabel = documentTransactionTypeLabels[document.transaction_type]
  const supplier = document.supplier_name
  const amount = document.amount_ttc
    ? formatCurrency(Number(document.amount_ttc))
    : null
  const title = document.transaction_title?.trim()
  const primaryLabel = title ? `${typeLabel} ${title}` : typeLabel
  const lot = `${document.lot_code} · ${document.lot_designation}`

  return [primaryLabel, lot, document.transaction_reference, supplier, amount]
    .filter(Boolean)
    .join(' • ')
}

function sortDocuments(documents: DocumentsListItem[]): DocumentsListItem[] {
  return [...documents].sort(
    (left, right) =>
      new Date(right.created_at).getTime() -
      new Date(left.created_at).getTime(),
  )
}

function buildTransactionDocumentPositions(
  documents: DocumentsListItem[],
): Map<number, { index: number; total: number }> {
  const groups = new Map<number, DocumentListRead[]>()

  for (const document of documents) {
    if (document.type !== 'document') continue
    const group = groups.get(document.transaction_id) ?? []
    group.push(document)
    groups.set(document.transaction_id, group)
  }

  const positions = new Map<number, { index: number; total: number }>()
  for (const group of groups.values()) {
    if (group.length < 2) continue
    group.forEach((document, index) => {
      positions.set(document.id, { index: index + 1, total: group.length })
    })
  }

  return positions
}

export function DocumentsPage() {
  const queryClient = useQueryClient()
  const projectId = useSelectedProjectId()
  const [search, setSearch] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [activeDocumentId, setActiveDocumentId] = useState<number | null>(null)
  const [documentPendingDeletion, setDocumentPendingDeletion] =
    useState<DocumentsListItem | null>(null)
  const [viewerDocument, setViewerDocument] = useState<{
    document: DocumentsListItem
    url: string
  } | null>(null)
  const [viewerLoading, setViewerLoading] = useState(false)
  const [viewerError, setViewerError] = useState<string | null>(null)
  const documentsQuery = useDocumentsQuery()
  const deleteDocumentMutation = useDeleteDocumentMutation()
  const deleteSupplierDocumentMutation = useDeleteSupplierDocumentMutation()
  const documents = useMemo(
    () => sortDocuments(documentsQuery.data ?? []),
    [documentsQuery.data],
  )
  const transactionDocumentPositions = useMemo(
    () => buildTransactionDocumentPositions(documents),
    [documents],
  )

  function getDocumentPosition(document: DocumentsListItem) {
    return document.type === 'document'
      ? transactionDocumentPositions.get(document.id)
      : undefined
  }

  function formatViewerTitle(document: DocumentsListItem): string {
    const position = getDocumentPosition(document)

    return formatDocumentViewerTitle(
      formatDocumentDisplayName(document),
      position?.index ?? 1,
      position?.total ?? 1,
    )
  }

  function formatViewerPositionLabel(
    document: DocumentsListItem,
  ): string | null {
    const position = getDocumentPosition(document)

    return formatDocumentPositionLabel(
      position?.index ?? 1,
      position?.total ?? 1,
    )
  }

  const normalizedSearch = normalizeSearchText(search)
  const filteredDocuments = useMemo(() => {
    if (!normalizedSearch) return documents

    return documents.filter((document) => {
      const searchableValues =
        document.type === 'supplier_document'
          ? [
              document.original_filename,
              formatDocumentDisplayName(document),
              document.supplier_name,
            ]
          : [
              document.original_filename,
              formatDocumentDisplayName(document),
              document.transaction_type,
              document.transaction_title,
              document.transaction_reference,
              document.transaction_description,
              document.supplier_name,
              document.lot_code,
              document.lot_designation,
              document.amount_ttc,
              String(document.transaction_id),
            ]

      return searchableValues
        .filter(Boolean)
        .some((value) =>
          normalizeSearchText(String(value)).includes(normalizedSearch),
        )
    })
  }, [documents, normalizedSearch])
  const {
    pageItems: paginatedDocuments,
    pageSize,
    setPageSize,
    currentPage,
    setCurrentPage,
    totalPages,
    pageStart,
    totalCount,
  } = usePagination(filteredDocuments, `${normalizedSearch}|${projectId}`)
  const documentCountLabel = `${filteredDocuments.length} document${
    filteredDocuments.length > 1 ? 's' : ''
  }`
  const documentsError = documentsQuery.isError
    ? getApiErrorMessage(documentsQuery.error)
    : null
  const isLoadingDocuments = documentsQuery.isLoading
  const showRefreshState =
    documentsQuery.isFetching && !isLoadingDocuments && !documentsError
  const showEmptyState =
    !isLoadingDocuments && !documentsError && filteredDocuments.length === 0
  const pendingDeletionTransactionTitle =
    documentPendingDeletion && documentPendingDeletion.type === 'document'
      ? (documentPendingDeletion.transaction_title ??
        formatTransactionTitle(documentPendingDeletion.transaction_description))
      : null

  async function openDocumentAction(
    action: DocumentAction,
    document: DocumentsListItem,
  ) {
    setActiveDocumentId(document.id)
    setViewerLoading(true)
    setActionError(null)
    setViewerError(null)

    try {
      if (action === 'download') {
        if (document.type === 'supplier_document') {
          await downloadSupplierDocument(
            document.id,
            document.original_filename,
          )
        } else {
          await downloadDocument(document.id, document.original_filename)
        }
        return
      }

      const { url } =
        document.type === 'supplier_document'
          ? await getSupplierDocumentDownloadUrl(document.id, true)
          : await getDocumentDownloadUrl(document.id, true)

      if (action === 'view') {
        setViewerDocument({ document, url })
      }
    } catch (error) {
      const message = getApiErrorMessage(error)
      setActionError(message)
      notifyError(
        action === 'download'
          ? `Impossible de télécharger le document. ${message}`
          : `Impossible d’ouvrir le document. ${message}`,
      )
    } finally {
      setViewerLoading(false)
      setActiveDocumentId(null)
    }
  }

  async function deleteDocument(document: DocumentsListItem) {
    setActiveDocumentId(document.id)
    setActionError(null)

    try {
      if (document.type === 'supplier_document') {
        await deleteSupplierDocumentMutation.mutateAsync({
          documentId: document.id,
        })
        invalidateSupplierDocumentQueries(queryClient, document.supplier_id)
      } else {
        await deleteDocumentMutation.mutateAsync({ documentId: document.id })
        invalidateDocumentQueries(queryClient, document.transaction_id)
      }
      queryClient.setQueryData<DocumentsListItem[]>(
        documentQueryKeys.list(false),
        (current) =>
          current?.filter(
            (candidate) =>
              candidate.type !== document.type || candidate.id !== document.id,
          ) ?? [],
      )
      if (projectId !== null) {
        void queryClient.invalidateQueries({
          queryKey: trashQueryKeys.projectList(projectId),
        })
      }
      setDocumentPendingDeletion(null)
      notifySuccess('Document déplacé dans la corbeille.')
    } catch (error) {
      const message = getApiErrorMessage(error)
      setActionError(message)
      notifyError(`Impossible de supprimer le document. ${message}`)
    } finally {
      setActiveDocumentId(null)
    }
  }

  async function handleViewerDownload() {
    if (!viewerDocument) return

    setViewerLoading(true)
    setViewerError(null)

    try {
      if (viewerDocument.document.type === 'supplier_document') {
        await downloadSupplierDocument(
          viewerDocument.document.id,
          viewerDocument.document.original_filename,
        )
      } else {
        await downloadDocument(
          viewerDocument.document.id,
          viewerDocument.document.original_filename,
        )
      }
    } catch (error) {
      const message = getApiErrorMessage(error)
      setViewerError(message)
      notifyError(`Impossible de télécharger le document. ${message}`)
    } finally {
      setViewerLoading(false)
    }
  }

  function emptyStateMessage() {
    if (search.trim() !== '') {
      return 'Aucun document ne correspond à la recherche.'
    }

    return 'Aucun document enregistré.'
  }

  function renderTableBody() {
    if (isLoadingDocuments) {
      return (
        <TableRow>
          <TableCell
            colSpan={5}
            className="py-8 text-center text-muted-foreground"
          >
            Chargement des documents...
          </TableCell>
        </TableRow>
      )
    }

    if (documentsError) {
      return (
        <TableRow>
          <TableCell colSpan={5} className="py-8 text-center text-destructive">
            Impossible de charger les documents.
          </TableCell>
        </TableRow>
      )
    }

    return paginatedDocuments.map((document) => {
      const isBusy = activeDocumentId === document.id
      const displayName = formatViewerTitle(document)

      return (
        <TableRow key={`${document.type}-${document.id}`} dense>
          <TableCell>
            <p className="font-medium text-foreground">{displayName}</p>
            {displayName !== document.original_filename ? (
              <p className="text-xs text-muted-foreground">
                {formatOriginalFilename(document.original_filename)}
              </p>
            ) : null}
          </TableCell>
          <TableCell className="min-w-32 whitespace-nowrap">
            {document.type === 'supplier_document' ? (
              <SupplierDocumentTypeBadge type={document.document_type} />
            ) : (
              <StatusBadge status={document.transaction_type} />
            )}
          </TableCell>
          <TableCell className="font-medium whitespace-nowrap">
            <SupplierLink
              supplierId={document.supplier_id}
              name={document.supplier_name}
            />
          </TableCell>
          <TableCell className="whitespace-nowrap">
            {formatDate(document.created_at)}
          </TableCell>
          <TableCell className="text-center">
            <div className="inline-flex justify-center gap-1">
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Voir le document"
                onClick={() => openDocumentAction('view', document)}
              >
                <Eye aria-hidden />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Télécharger le document"
                disabled={isBusy}
                onClick={() => openDocumentAction('download', document)}
              >
                <Download aria-hidden />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Supprimer le document"
                disabled={isBusy}
                onClick={() => {
                  setActionError(null)
                  setDocumentPendingDeletion(document)
                }}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          </TableCell>
        </TableRow>
      )
    })
  }

  return (
    <section>
      <PageHeader
        title="Documents"
        description="Fichiers rattachés aux transactions et aux fournisseurs."
      />

      {documentsError || actionError ? (
        <div className="mt-4 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {documentsError ?? actionError}
          {documentsError ? (
            <Button
              className="ml-3"
              size="sm"
              variant="outline"
              onClick={() => void documentsQuery.refetch()}
            >
              Réessayer
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="mt-6 overflow-hidden rounded-lg border border-border bg-card">
        <TableToolbar
          searchValue={search}
          searchPlaceholder="Rechercher fichier, type, transaction..."
          onSearchChange={setSearch}
          actions={
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <span className="whitespace-nowrap">{documentCountLabel}</span>
              <Select
                className="w-24"
                aria-label="Documents par page"
                value={String(pageSize)}
                onChange={(event) => setPageSize(Number(event.target.value))}
              >
                {paginationPageSizeOptions.map((option) => (
                  <option key={option} value={option}>
                    {option} / p.
                  </option>
                ))}
              </Select>
            </div>
          }
        />
        {showRefreshState ? (
          <div className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
            Actualisation des documents...
          </div>
        ) : null}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Fichier</TableHead>
              <TableHead className="min-w-32">Type</TableHead>
              <TableHead>Fournisseur</TableHead>
              <TableHead>Ajouté le</TableHead>
              <TableHead className="text-center">Actions</TableHead>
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
        />
        {showEmptyState ? (
          <div className="border-t border-border px-5 py-8 text-center text-sm text-muted-foreground">
            {emptyStateMessage()}
          </div>
        ) : null}
      </div>

      {viewerDocument ? (
        <DocumentViewerDialog
          title={formatDocumentDisplayName(viewerDocument.document)}
          positionLabel={formatViewerPositionLabel(viewerDocument.document)}
          subtitle={formatOriginalFilename(
            viewerDocument.document.original_filename,
          )}
          url={viewerDocument.url}
          isPending={viewerLoading}
          error={viewerError}
          onClose={() => {
            setViewerDocument(null)
            setViewerError(null)
          }}
          onDownload={() => void handleViewerDownload()}
        />
      ) : null}

      {documentPendingDeletion ? (
        <ConfirmationDialog
          title="Supprimer ce document ?"
          description="Ce document sera déplacé dans la corbeille."
          error={actionError}
          isPending={activeDocumentId === documentPendingDeletion.id}
          onCancel={() => {
            if (activeDocumentId === documentPendingDeletion.id) return
            setDocumentPendingDeletion(null)
            setActionError(null)
          }}
          onConfirm={() => deleteDocument(documentPendingDeletion)}
        >
          <p className="font-medium text-foreground">
            {formatDocumentDisplayName(documentPendingDeletion)}
          </p>
          {pendingDeletionTransactionTitle ? (
            <p className="mt-1 text-muted-foreground">
              {pendingDeletionTransactionTitle}
            </p>
          ) : null}
        </ConfirmationDialog>
      ) : null}
    </section>
  )
}
