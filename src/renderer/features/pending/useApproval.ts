import { useCallback } from 'react'
import { useToast } from '../../components/ui'
import { errorMessage, useInvoke } from '../../lib/api'
import type { ApprovalResult } from '../../../core/proposals'

export function useApprovalFeedback() {
  const invoke = useInvoke()
  const toast = useToast()
  return useCallback((result: ApprovalResult, title?: string) => {
    const { applied, sha, warnings } = result
    if (!applied.length) return
    toast({
      title: title ?? (applied.length === 1 ? 'Change approved' : applied.length + ' changes approved'),
      description: warnings.join(' ') || undefined,
      duration: 10000,
      action: sha ? {
        label: 'Undo',
        onClick: () => {
          void invoke('history:undo', { sha }).then(
            () => toast({ title: 'Changes undone' }),
            (error: unknown) => toast({ title: 'Undo refused', description: errorMessage(error), variant: 'error' })
          )
        }
      } : undefined
    })
  }, [invoke, toast])
}
