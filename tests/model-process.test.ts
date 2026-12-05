import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { runModelProcess } from '../src/core/models/process'

vi.mock('node:readline', async (importOriginal) => {
  const readline = await importOriginal<typeof import('node:readline')>()
  return { ...readline, createInterface: vi.fn(readline.createInterface) }
})

it('closes the model stderr readline interface after spawn failure and normal exit', async () => {
  const options = { cwd: process.cwd(), signal: new AbortController().signal, onLog: vi.fn() }
  const cli = { executable: process.execPath, flags: {}, prefix: [], env: process.env }
  const create = vi.mocked(createInterface)
  const original = create.getMockImplementation()!
  const watchClose = () => {
    const close = vi.fn()
    create.mockImplementationOnce((...args) => {
      const lines = original(...args)
      lines.once('close', close)
      return lines
    })
    return close
  }

  const failed = watchClose()
  await expect(runModelProcess({ ...cli, executable: join(process.cwd(), 'does-not-exist.exe') }, [], '', options))
    .rejects.toMatchObject({ code: 'ENOENT' })
  expect(failed).toHaveBeenCalledOnce()

  const finished = watchClose()
  await expect(runModelProcess(cli, ['-e', 'console.error("ready")'], '', options)).resolves.toMatchObject({ code: 0 })
  expect(finished).toHaveBeenCalledOnce()
  expect(options.onLog).toHaveBeenCalledWith('ready', 'stderr')
})
