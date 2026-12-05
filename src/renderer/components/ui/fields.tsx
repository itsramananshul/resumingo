import type { ComponentProps } from 'react'
import { cn } from '../../lib/cn'

const field = 'w-full min-w-0 rounded-md border border-border bg-canvas px-3 py-2 text-sm text-foreground placeholder:text-muted/80 disabled:opacity-60 aria-invalid:border-bad'

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input {...props} className={cn(field, 'h-9', className)} />
}
export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea {...props} className={cn(field, 'min-h-24 resize-y leading-relaxed', className)} />
}
export function Label({ className, ...props }: ComponentProps<'label'>) {
  return <label {...props} className={cn('text-sm font-medium', className)} />
}
