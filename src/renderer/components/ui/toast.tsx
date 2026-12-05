import * as Primitive from '@radix-ui/react-toast'
import { X } from 'lucide-react'
import { createContext, useCallback, useContext, useState, type ComponentProps, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { Button } from './button'

export const ToastTitle = Primitive.Title
export const ToastDescription = Primitive.Description
export const ToastAction = Primitive.Action
export const ToastClose = Primitive.Close
export const ToastViewport = Primitive.Viewport

export function Toast({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root {...props} className={cn('flex items-start gap-3 rounded-lg border border-border bg-panel p-3 shadow-xl motion-safe:animate-fade-in', className)} />
}

type ToastOptions = {
  title: string; description?: string; variant?: 'error'; action?: { label: string; onClick: () => void }; duration?: number
}
const ToastContext = createContext<(options: ToastOptions) => void>(() => {})
export function useToast() {
  return useContext(ToastContext)
}
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<(ToastOptions & { id: string })[]>([])
  const toast = useCallback((options: ToastOptions) => {
    setToasts((items) => [...items.slice(-3), { ...options, id: crypto.randomUUID() }])
  }, [])
  return <ToastContext.Provider value={toast}>
    <Primitive.Provider swipeDirection="right" duration={7000}>
      {children}
      {toasts.map(({ id, title, description, variant, action, duration }) => <Toast key={id} defaultOpen duration={duration}
        onOpenChange={(open) => { if (!open) setToasts((items) => items.filter((item) => item.id !== id)) }}>
        <div className="min-w-0 flex-1 break-words">
          <ToastTitle className={cn('text-sm font-semibold', variant === 'error' && 'text-bad')}>{title}</ToastTitle>
          {description && <ToastDescription className="mt-1 text-sm text-muted">{description}</ToastDescription>}
        </div>
        {action && <ToastAction asChild altText={action.label}><Button variant="outline" size="sm" onClick={action.onClick}>{action.label}</Button></ToastAction>}
        <ToastClose asChild><Button variant="ghost" size="icon" className="size-8" aria-label="Dismiss notification"><X size={15} aria-hidden /></Button></ToastClose>
      </Toast>)}
      <ToastViewport className="fixed right-4 top-[4.5rem] z-[70] flex w-[min(26rem,calc(100%-2rem))] flex-col gap-2" />
    </Primitive.Provider>
  </ToastContext.Provider>
}
