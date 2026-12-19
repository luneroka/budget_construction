import type { ComponentType } from 'react'
import { Link } from 'react-router-dom'

import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

type KpiCardProps = {
  label: string
  value: string
  detail?: string
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  tone?: 'primary' | 'accent' | 'gold' | 'success' | 'warning' | 'destructive'
  /** Where the card leads: the whole card becomes a link. */
  to?: string
}

const toneClasses = {
  primary: 'text-primary',
  accent: 'text-accent',
  gold: 'text-gold',
  success: 'text-success',
  warning: 'text-warning',
  destructive: 'text-destructive',
}

export function KpiCard({
  label,
  value,
  detail,
  icon: Icon,
  tone = 'primary',
  to,
}: KpiCardProps) {
  const card = (
    <Card className={cn('p-5', to && 'transition-colors hover:bg-muted/50')}>
      <div className="flex items-center justify-between gap-4">
        <span className="text-xs font-medium text-muted-foreground">
          {label}
        </span>
        {Icon ? (
          <Icon
            className={cn('h-4 w-4 shrink-0', toneClasses[tone])}
            aria-hidden
          />
        ) : null}
      </div>
      <p className="mt-2 text-2xl font-bold text-foreground">{value}</p>
      {detail ? (
        <p className="mt-2 text-sm text-muted-foreground">{detail}</p>
      ) : null}
    </Card>
  )

  if (!to) return card

  return (
    <Link
      to={to}
      className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      {card}
    </Link>
  )
}
