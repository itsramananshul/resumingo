import * as Scroll from '@radix-ui/react-scroll-area'
import * as SwitchPrimitive from '@radix-ui/react-switch'
import * as SliderPrimitive from '@radix-ui/react-slider'
import type { ComponentProps } from 'react'
import { cn } from '../../lib/cn'

export function ScrollBar({ className, orientation = 'vertical', ...props }: ComponentProps<typeof Scroll.Scrollbar>) {
  return <Scroll.Scrollbar orientation={orientation} {...props}
    className={cn('flex touch-none select-none p-0.5', orientation === 'vertical' ? 'h-full w-2.5' : 'h-2.5 flex-col', className)}>
    <Scroll.Thumb className="relative flex-1 rounded-full bg-muted/55" />
  </Scroll.Scrollbar>
}
export function ScrollArea({ className, children, ...props }: ComponentProps<typeof Scroll.Root>) {
  return <Scroll.Root {...props} className={cn('relative overflow-hidden', className)}>
    <Scroll.Viewport className="size-full rounded-[inherit]">{children}</Scroll.Viewport>
    <ScrollBar /><Scroll.Corner />
  </Scroll.Root>
}
export function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return <SwitchPrimitive.Root {...props} className={cn('relative h-6 w-10 shrink-0 rounded-full border border-border bg-subtle transition-colors data-[state=checked]:border-accent data-[state=checked]:bg-accent disabled:opacity-50', className)}>
    <SwitchPrimitive.Thumb className="block size-4 translate-x-1 rounded-full bg-muted transition-transform data-[state=checked]:translate-x-[1.15rem] data-[state=checked]:bg-canvas" />
  </SwitchPrimitive.Root>
}
export function Slider({ className, value, defaultValue, ...props }: ComponentProps<typeof SliderPrimitive.Root>) {
  return <SliderPrimitive.Root {...props} value={value} defaultValue={defaultValue} className={cn('relative flex min-h-8 w-full touch-none select-none items-center', className)}>
    <SliderPrimitive.Track className="relative h-1.5 flex-1 rounded-full bg-subtle">
      <SliderPrimitive.Range className="absolute h-full rounded-full bg-accent" />
    </SliderPrimitive.Track>
    {(value ?? defaultValue ?? [0]).map((_, index) => <SliderPrimitive.Thumb key={index} aria-label={props['aria-label']} aria-labelledby={props['aria-labelledby']} className="block size-5 rounded-full border-2 border-accent bg-panel" />)}
  </SliderPrimitive.Root>
}
