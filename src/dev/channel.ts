import type { CheckResult } from '../check/format.ts'

export const DEV_CHILD_ENV = 'OWNED_DEV_CHILD'

export type ChildMessage = { type: 'checked'; result: CheckResult } | { type: 'listening'; port: number }

export interface DevChannel {
  checked: (result: CheckResult) => void
  listening: (port: number) => void
}

export function devChannel(): DevChannel | undefined {
  const send = process.send?.bind(process)
  if (send === undefined || process.env[DEV_CHILD_ENV] !== '1') return undefined
  process.once('disconnect', () => process.exit(0))
  process.channel?.unref()
  const post = (message: ChildMessage) => {
    send(message)
  }
  return {
    checked: (result) => post({ type: 'checked', result }),
    listening: (port) => post({ type: 'listening', port }),
  }
}
