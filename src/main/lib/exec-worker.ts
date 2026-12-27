import { parentPort } from 'node:worker_threads'
import { execHere, type ExecOptions, type ExecResult } from './exec'

export interface ExecRequest {
  id: number
  file: string
  args: readonly string[]
  options: ExecOptions
}

export type ExecAnswer = ExecResult & { id: number }

parentPort!.on('message', ({ id, file, args, options }: ExecRequest) => {
  void execHere(file, args, options).then((result) => parentPort!.postMessage({ id, ...result } satisfies ExecAnswer))
})
