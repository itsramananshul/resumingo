import * as Menu from '@radix-ui/react-dropdown-menu'
import * as Tip from '@radix-ui/react-tooltip'
import * as Pop from '@radix-ui/react-popover'
import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import type { ComponentProps } from 'react'
import { cn } from '../../lib/cn'

const surface = 'z-[65] rounded-lg border border-border bg-panel text-foreground shadow-lg motion-safe:animate-fade-in'
const item = 'relative flex min-h-8 cursor-default select-none items-center gap-2 rounded-md px-2 text-sm outline-none data-[highlighted]:bg-subtle data-[disabled]:opacity-50'

export const DropdownMenu = Menu.Root
export const DropdownMenuTrigger = Menu.Trigger
export const DropdownMenuGroup = Menu.Group
export const DropdownMenuRadioGroup = Menu.RadioGroup
export function DropdownMenuContent({ className, sideOffset = 6, ...props }: ComponentProps<typeof Menu.Content>) {
  return <Menu.Portal><Menu.Content sideOffset={sideOffset} {...props} className={cn(surface, 'min-w-36 p-1', className)} /></Menu.Portal>
}
export function DropdownMenuItem({ className, ...props }: ComponentProps<typeof Menu.Item>) {
  return <Menu.Item {...props} className={cn(item, className)} />
}
export function DropdownMenuCheckboxItem({ children, className, ...props }: ComponentProps<typeof Menu.CheckboxItem>) {
  return <Menu.CheckboxItem {...props} className={cn(item, 'pl-7', className)}>
    <Menu.ItemIndicator className="absolute left-2"><Check size={13} aria-hidden /></Menu.ItemIndicator>{children}
  </Menu.CheckboxItem>
}
export function DropdownMenuRadioItem({ children, className, ...props }: ComponentProps<typeof Menu.RadioItem>) {
  return <Menu.RadioItem {...props} className={cn(item, 'pl-7', className)}>
    <Menu.ItemIndicator className="absolute left-2"><Check size={13} aria-hidden /></Menu.ItemIndicator>{children}
  </Menu.RadioItem>
}
export function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof Menu.Label>) {
  return <Menu.Label {...props} className={cn('px-2 py-1 text-xs font-medium text-muted', className)} />
}
export function DropdownMenuSeparator({ className, ...props }: ComponentProps<typeof Menu.Separator>) {
  return <Menu.Separator {...props} className={cn('my-1 h-px bg-border', className)} />
}
export const TooltipProvider = Tip.Provider
export const Tooltip = Tip.Root
export const TooltipTrigger = Tip.Trigger
export function TooltipContent({ className, sideOffset = 6, ...props }: ComponentProps<typeof Tip.Content>) {
  return <Tip.Portal><Tip.Content sideOffset={sideOffset} {...props} className={cn(surface, 'max-w-xs px-2.5 py-1.5 text-xs', className)} /></Tip.Portal>
}
export const Popover = Pop.Root
export const PopoverTrigger = Pop.Trigger
export const PopoverClose = Pop.Close
export function PopoverContent({ className, sideOffset = 6, ...props }: ComponentProps<typeof Pop.Content>) {
  return <Pop.Portal><Pop.Content sideOffset={sideOffset} {...props} className={cn(surface, 'w-72 p-3', className)} /></Pop.Portal>
}
export const Select = SelectPrimitive.Root
export const SelectValue = SelectPrimitive.Value
export const SelectGroup = SelectPrimitive.Group
export function SelectTrigger({ className, children, ...props }: ComponentProps<typeof SelectPrimitive.Trigger>) {
  return <SelectPrimitive.Trigger {...props} className={cn('flex h-9 min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-canvas px-3 text-sm disabled:opacity-60', className)}>
    {children}<SelectPrimitive.Icon asChild><ChevronDown size={15} className="shrink-0 text-muted" aria-hidden /></SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
}
export function SelectContent({ className, children, position = 'popper', sideOffset = 5, ...props }: ComponentProps<typeof SelectPrimitive.Content>) {
  return <SelectPrimitive.Portal><SelectPrimitive.Content position={position} sideOffset={sideOffset} {...props} className={cn(surface, 'max-h-[var(--radix-select-content-available-height)] min-w-[var(--radix-select-trigger-width)] overflow-hidden', className)}>
    <SelectPrimitive.ScrollUpButton className="grid place-items-center"><ChevronUp size={14} aria-hidden /></SelectPrimitive.ScrollUpButton>
    <SelectPrimitive.Viewport className="p-1">{children}</SelectPrimitive.Viewport>
    <SelectPrimitive.ScrollDownButton className="grid place-items-center"><ChevronDown size={14} aria-hidden /></SelectPrimitive.ScrollDownButton>
  </SelectPrimitive.Content></SelectPrimitive.Portal>
}
export function SelectItem({ className, children, ...props }: ComponentProps<typeof SelectPrimitive.Item>) {
  return <SelectPrimitive.Item {...props} className={cn(item, 'pl-7', className)}>
    <SelectPrimitive.ItemIndicator className="absolute left-2"><Check size={13} aria-hidden /></SelectPrimitive.ItemIndicator>
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
  </SelectPrimitive.Item>
}
export function SelectLabel({ className, ...props }: ComponentProps<typeof SelectPrimitive.Label>) {
  return <SelectPrimitive.Label {...props} className={cn('px-2 py-1 text-xs text-muted', className)} />
}
export function SelectSeparator({ className, ...props }: ComponentProps<typeof SelectPrimitive.Separator>) {
  return <SelectPrimitive.Separator {...props} className={cn('my-1 h-px bg-border', className)} />
}
