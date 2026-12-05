import * as Primitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { ComponentProps } from 'react'
import { cn } from '../../lib/cn'
import { Button } from './button'

export const Dialog = Primitive.Root
export const DialogTrigger = Primitive.Trigger
export const DialogClose = Primitive.Close

const overlay = 'fixed inset-0 z-40 bg-black/55 motion-safe:animate-fade-in'
const surface = 'fixed z-50 min-w-0 border border-border bg-panel text-foreground shadow-2xl outline-none'

function CloseButton() {
  return <Primitive.Close asChild>
    <Button variant="ghost" size="icon" className="absolute right-2 top-2" aria-label="Close"><X size={17} aria-hidden /></Button>
  </Primitive.Close>
}
export function DialogContent({ className, children, ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Portal>
    <Primitive.Overlay className={overlay} />
    <Primitive.Content {...props} className={cn(surface, 'left-1/2 top-1/2 max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-auto overscroll-contain rounded-xl p-5 motion-safe:animate-fade-in', className)}>
      {children}<CloseButton />
    </Primitive.Content>
  </Primitive.Portal>
}
export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('mb-4 space-y-1.5 pr-8', className)} />
}
export function DialogTitle({ className, ...props }: ComponentProps<typeof Primitive.Title>) {
  return <Primitive.Title {...props} className={cn('text-lg font-semibold tracking-tight', className)} />
}
export function DialogDescription({ className, ...props }: ComponentProps<typeof Primitive.Description>) {
  return <Primitive.Description {...props} className={cn('text-sm text-muted', className)} />
}
export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div {...props} className={cn('mt-5 flex flex-wrap justify-end gap-2', className)} />
}
export const Sheet = Dialog
export const SheetTrigger = DialogTrigger
export const SheetClose = DialogClose
export const SheetHeader = DialogHeader
export const SheetTitle = DialogTitle
export const SheetDescription = DialogDescription
export const SheetFooter = DialogFooter

export function SheetContent({ side = 'right', className, children, ...props }:
  ComponentProps<typeof Primitive.Content> & { side?: 'left' | 'right' | 'bottom' }) {
  const position = side === 'bottom' ? 'inset-x-0 bottom-0 max-h-[85dvh] rounded-t-xl' :
    cn('inset-y-0 w-full max-w-xl', side === 'right' ? 'right-0' : 'left-0')
  return <Primitive.Portal>
    <Primitive.Overlay className={overlay} />
    <Primitive.Content {...props} className={cn(surface, position, 'flex flex-col p-5 motion-safe:animate-fade-in', className)}>
      {children}<CloseButton />
    </Primitive.Content>
  </Primitive.Portal>
}
export const Drawer = Sheet
export const DrawerTrigger = SheetTrigger
export const DrawerClose = SheetClose
export const DrawerTitle = SheetTitle
export const DrawerDescription = SheetDescription
export const DrawerHeader = SheetHeader
export const DrawerFooter = SheetFooter
export function DrawerContent(props: ComponentProps<typeof SheetContent>) {
  return <SheetContent side="bottom" {...props} />
}
