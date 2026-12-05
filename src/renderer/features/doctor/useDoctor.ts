import { useCallback, useEffect, useRef, useState } from 'react'
import type { DoctorReport } from '../../../shared/types'
import { errorMessage, useAppEvent, useInvoke } from '../../lib/api'

export function useDoctor() {
  const invoke = useInvoke()
  const [report, setReport] = useState<DoctorReport>()
  const [checks, setChecks] = useState<DoctorReport['checks']>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const request = useRef(0)

  const run = useCallback(async () => {
    const version = ++request.current
    setBusy(true)
    setError('')
    setChecks([])
    try {
      const result = await invoke('doctor:run', undefined)
      if (version !== request.current) return
      setReport(result)
      setChecks(result.checks)
    } catch (cause) {
      if (version === request.current) setError(errorMessage(cause))
    } finally {
      if (version === request.current) setBusy(false)
    }
  }, [invoke])

  useAppEvent('doctor:check', (check) => setChecks((current) => {
    const index = current.findIndex(({ id }) => id === check.id)
    return index === -1 ? [...current, check] : current.map((item, i) => i === index ? check : item)
  }))
  useAppEvent('workspace:changed', () => { void run() })
  useEffect(() => { void run(); return () => { request.current += 1 } }, [run])
  return { report, checks, busy, error, run }
}
