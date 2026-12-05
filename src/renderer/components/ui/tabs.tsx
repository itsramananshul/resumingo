import * as Primitive from '@radix-ui/react-tabs'
import type { ComponentProps } from 'react'
import { cn } from '../../lib/cn'

export const Tabs = Primitive.Root
export function TabsList({ className, ...props }: ComponentProps<typeof Primitive.List>) {
  return <Primitive.List {...props} className={cn('inline-flex max-w-full flex-wrap items-center gap-1 rounded-lg bg-subtle p-1', className)} />
}
export function TabsTrigger({ className, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Trigger {...props} className={cn('min-h-8 rounded-md px-3 text-sm font-medium text-muted hover:text-foreground disabled:opacity-50 data-[state=active]:bg-panel data-[state=active]:text-foreground data-[state=active]:shadow-sm', className)} />
}
export function TabsContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Content {...props} className={cn('mt-4 min-w-0', className)} />
}
