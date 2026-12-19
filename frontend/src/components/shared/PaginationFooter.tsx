import type { ReactNode } from 'react'

import { Button } from '@/components/ui/button'

export function PaginationFooter({
  pageStart,
  pageSize,
  totalCount,
  currentPage,
  totalPages,
  onPageChange,
  leading,
}: {
  pageStart: number
  pageSize: number
  totalCount: number
  currentPage: number
  totalPages: number
  onPageChange: (page: number) => void
  /** On the left, such as the page size. The footer then shows even with a
   * single page; its range and buttons only with more. */
  leading?: ReactNode
}) {
  const hasPages = totalCount > pageSize
  if (!hasPages && !leading) return null

  // Beside a 40px field, the buttons take its height (UI review §2).
  const buttonSize = leading ? 'default' : 'sm'
  const range = (
    <span>
      {pageStart + 1}-{Math.min(pageStart + pageSize, totalCount)} sur{' '}
      {totalCount}
    </span>
  )

  return (
    <div className="flex flex-col gap-3 border-t border-border px-4 py-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      {leading ? (
        <div className="flex flex-wrap items-center gap-3">
          {leading}
          {hasPages ? range : null}
        </div>
      ) : (
        range
      )}
      {hasPages ? (
        <div className="flex gap-2">
          <Button
            size={buttonSize}
            variant="outline"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          >
            Précédent
          </Button>
          <Button
            size={buttonSize}
            variant="outline"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
          >
            Suivant
          </Button>
        </div>
      ) : null}
    </div>
  )
}
