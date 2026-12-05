import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AppApi, AppEventMap, IpcArgs, IpcChannel, IpcResponse } from '../../shared/ipc'

export function useApi(): AppApi {
  return window.api
}

export function useInvoke(): AppApi['invoke']
export function useInvoke<C extends IpcChannel>(channel: C): (...args: IpcArgs<C>) => Promise<IpcResponse<C>>
export function useInvoke<C extends IpcChannel>(channel?: C) {
  const api = useApi()
  const invoke = useCallback(<K extends IpcChannel>(name: K, ...args: IpcArgs<K>) =>
    api.invoke(name, ...args), [api])
  const bound = useCallback((...args: IpcArgs<C>) => invoke(channel!, ...args), [channel, invoke])
  return channel === undefined ? invoke : bound
}

export function useAppEvent<E extends keyof AppEventMap>(type: E, handler: (payload: AppEventMap[E]) => void): void {
  const api = useApi()
  const current = useRef(handler)
  useLayoutEffect(() => { current.current = handler }, [handler])
  useEffect(() => api.subscribe((event) => {
    if (event.type === type) current.current(event.payload as AppEventMap[E])
  }), [api, type])
}

export function useIpcQuery<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>) {
  const invoke = useInvoke(channel)
  const [data, setData] = useState<IpcResponse<C>>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, refresh] = useState(0)
  const key = JSON.stringify(args)
  const refetch = useCallback(() => refresh((value) => value + 1), [])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    const request = JSON.parse(key) as IpcArgs<C>
    void invoke(...request).then((result) => {
      if (active) setData(result)
    }).catch((cause: unknown) => {
      if (active) setError(errorMessage(cause))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [invoke, key, revision])

  return { data, setData, error, loading, refetch }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error)
}
