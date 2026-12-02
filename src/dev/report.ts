import { summarize, type CheckResult, type Counts } from '../check/format.ts'
import type { RouteInputNames } from '../contract/exposure.ts'
import type { UnsafeUse } from '../contract/contract.ts'
import type { Violation } from '../contract/rules.ts'
import type { Auth } from '../types.ts'
import { describeRoute } from './describe.ts'

export type DevStatus = 'starting' | 'serving' | 'down'

export interface DevRoute {
  method: string
  path: string
  file: string
  auth: Auth | null
  description: string
  owner: string | null
  input: RouteInputNames
  fields: string[]
  unsafe: UnsafeUse[]
  errors: number
}

export interface DevReport {
  status: DevStatus
  testUsers: boolean
  internalPort: number | null
  counts: Counts
  routes: DevRoute[]
  violations: Violation[]
}

export interface DevState {
  result: CheckResult | undefined
  status: DevStatus
  testUsers: boolean
  internalPort: number | null
}

const NO_INPUT: RouteInputNames = { params: [], query: [], body: [] }

export function buildDevReport(state: DevState): DevReport {
  const violations = state.result?.violations ?? []
  const routes = (state.result?.routes ?? []).map(
    (route): DevRoute => ({
      method: route.method.toUpperCase(),
      path: route.path,
      file: route.file,
      auth: route.auth,
      description: describeRoute(route),
      owner: route.owner,
      input: route.exposure?.input ?? NO_INPUT,
      fields: route.exposure?.fields ?? [],
      unsafe: route.exposure?.unsafe ?? [],
      errors: violations.filter((v) => v.file === route.file && v.severity === 'error').length,
    }),
  )
  return {
    status: state.status,
    testUsers: state.testUsers,
    internalPort: state.internalPort,
    counts: summarize(violations),
    routes,
    violations,
  }
}
