import type { ComponentProps } from 'react'
import { cn } from '../../lib/cn'

export function Card({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('min-w-0 rounded-xl border border-border bg-panel shadow-sm', className)} />
}
export function CardHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('space-y-1.5 p-5', className)} />
}
export function CardTitle({ className, ...props }: ComponentProps<'h3'>) {
  return <h3 {...props} className={cn('font-semibold tracking-tight', className)} />
}
export function CardDescription({ className, ...props }: ComponentProps<'p'>) {
  return <p {...props} className={cn('text-sm text-muted', className)} />
}
export function CardContent({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('p-5 pt-0', className)} />
}
export function CardSection({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('border-b border-border/70 px-4 py-3 last:border-b-0', className)} />
}
export function CardFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('flex items-center gap-2 p-5 pt-0', className)} />
}
