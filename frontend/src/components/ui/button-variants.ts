import { cn } from '@/lib/utils'

export type ButtonVariant =
  | 'default'
  | 'destructive'
  | 'outline'
  | 'secondary'
  | 'ghost'
  | 'link'
  | 'gold'
  | 'destructiveOutline'

export type ButtonSize = 'default' | 'sm' | 'xs' | 'lg' | 'icon' | 'icon-sm'

const variantClasses: Record<ButtonVariant, string> = {
  default: 'bg-primary text-primary-foreground hover:bg-primary/90',
  destructive:
    'bg-destructive text-destructive-foreground hover:bg-destructive/90',
  // `text-foreground` explicitly: without it the label inherits from whatever
  // wraps the button, and a container set to text-muted-foreground (the
  // pagination footer) rendered an enabled button in the same grey as its
  // disabled state, only a shade darker.
  outline:
    'border border-input bg-background text-foreground hover:bg-accent hover:text-accent-foreground',
  secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
  ghost: 'hover:bg-accent hover:text-accent-foreground',
  link: 'text-accent underline-offset-4 hover:underline',
  gold: 'bg-gold text-gold-foreground hover:bg-gold/90',
  // A destructive action that is not the primary one -- deleting the record a
  // modal is about, offered alongside Fermer: bordered in the destructive
  // colour and filling in on hover, the tone of ccig-app's ModalActionButton.
  destructiveOutline:
    'border border-destructive/30 bg-background text-destructive hover:bg-destructive hover:text-destructive-foreground',
}

// Text size follows the button's size: 16px on the normal 40px button,
// 14px on the small one, which is for dense rows (tables, lists). `xs` (32px,
// 14px) is only for the quick view pills of « Devis et factures », an approved
// exception to 40px filter chips (UI review §2).
const sizeClasses: Record<ButtonSize, string> = {
  default: 'h-10 px-4 py-2 text-base',
  sm: 'h-9 px-3 text-sm',
  xs: 'h-8 px-3 text-sm',
  lg: 'h-11 px-8 text-base',
  icon: 'h-10 w-10',
  'icon-sm': 'h-9 w-9',
}

export function buttonVariants({
  variant = 'default',
  size = 'default',
  className,
}: {
  variant?: ButtonVariant
  size?: ButtonSize
  className?: string
} = {}) {
  return cn(
    'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-normal transition-colors',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
    'disabled:pointer-events-none disabled:opacity-50',
    '[&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0',
    variantClasses[variant],
    sizeClasses[size],
    className,
  )
}
