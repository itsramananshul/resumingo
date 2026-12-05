import type { ComponentProps, ReactNode } from 'react'
import { LoaderCircle, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/cn'

const badgeTones = {
  default: 'bg-accent/15 text-accent', secondary: 'bg-subtle text-muted', outline: 'border-border text-muted',
  good: 'bg-good/10 text-good', warn: 'bg-warn/10 text-warn', bad: 'bg-bad/10 text-bad',
  success: 'bg-good/10 text-good', warning: 'bg-warn/10 text-warn', destructive: 'bg-bad/10 text-bad',
  almost: 'bg-warn/10 text-warn', needs_work: 'bg-bad/10 text-bad', blocked: 'bg-bad/10 text-bad',
  info: 'bg-accent/15 text-accent'
}
export function Badge({ variant = 'default', className, ...props }: ComponentProps<'span'> & { variant?: keyof typeof badgeTones }) {
  return <span {...props} className={cn('inline-flex items-center gap-1 rounded-full border border-transparent px-2 py-0.5 text-xs font-medium', badgeTones[variant], className)} />
}
export function Kbd({ className, ...props }: ComponentProps<'kbd'>) {
  return <kbd {...props} className={cn('rounded border border-border bg-canvas px-1.5 font-mono text-[11px] text-muted', className)} />
}
export function EmptyState({ icon: Icon, title, description, action, children, className }:
  { icon?: LucideIcon; title: ReactNode; description?: ReactNode; action?: ReactNode; children?: ReactNode; className?: string }) {
  return <div className={cn('grid justify-items-center gap-2 rounded-xl border border-dashed border-border p-8 text-center', className)}>
    {Icon && <span className="mb-1 rounded-lg bg-subtle p-2.5 text-accent"><Icon size={20} aria-hidden /></span>}
    <h2 className="font-semibold">{title}</h2>
    {description && <p className="max-w-md text-sm text-muted">{description}</p>}
    {(action || children) && <div className="mt-2">{action}{children}</div>}
  </div>
}
export function Spinner({ className, ...props }: ComponentProps<typeof LoaderCircle>) {
  return <LoaderCircle aria-hidden size={16} {...props} className={cn('shrink-0 motion-safe:animate-spin', className)} />
}
export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} aria-hidden className={cn('rounded bg-subtle motion-safe:animate-pulse', className)} />
}
export function Progress({ value, max = 100, className, ...props }: ComponentProps<'progress'>) {
  return <progress value={value} max={max} {...props} className={cn('ui-progress h-2 w-full', className)} />
}
