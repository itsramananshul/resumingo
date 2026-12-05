import { cloneElement, isValidElement, type ComponentProps, type ReactElement } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../../lib/cn'

export const buttonVariants = cva(
  'inline-flex min-h-8 shrink-0 items-center justify-center gap-2 rounded-md whitespace-nowrap text-sm font-medium transition-colors disabled:cursor-default disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-accent text-canvas hover:bg-accent/85',
        primary: 'bg-accent text-canvas hover:bg-accent/85',
        secondary: 'bg-subtle text-foreground hover:bg-border',
        outline: 'border border-border bg-panel text-foreground hover:bg-subtle',
        ghost: 'text-muted hover:bg-subtle hover:text-foreground',
        destructive: 'bg-bad text-canvas hover:bg-bad/85'
      },
      size: { sm: 'min-h-8 px-2.5 text-xs', md: 'min-h-9 px-3.5', default: 'min-h-9 px-3.5', icon: 'size-9' }
    },
    defaultVariants: { variant: 'default', size: 'md' }
  }
)

export type ButtonProps = ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }

export function Button({ variant, size, className, type = 'button', asChild, children, ...props }: ButtonProps) {
  const styles = cn(buttonVariants({ variant, size }), className)
  if (asChild && isValidElement(children)) {
    const child = children as ReactElement<{ className?: string }>
    return cloneElement(child, { ...props, ...child.props, className: cn(styles, child.props.className) })
  }
  return <button {...props} type={type} className={styles}>{children}</button>
}
