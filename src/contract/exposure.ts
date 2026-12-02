import type { RouteShape } from '../types.ts'
import { unsafeUses, type Contract, type UnsafeUse } from './contract.ts'
import type { RouteSchemas } from './checks.ts'
import { listFieldPaths, rootProperties, rootType, type JsonSchema } from './schema.ts'

export type Enforcement = 'before-handler' | 'list-filter' | 'response'

export type Ownership =
  | { kind: 'public' }
  | { kind: 'admin' }
  | { kind: 'owned'; owner: string; enforcement: Enforcement }
  | { kind: 'not-owned'; reason: string }
  | { kind: 'undeclared' }

export interface RouteInputNames {
  params: string[]
  query: string[]
  body: string[]
}

export interface Exposure {
  ownership: Ownership
  fields: string[]
  unsafe: UnsafeUse[]
  input: RouteInputNames
}

const ENFORCEMENT: Record<RouteShape, Enforcement> = {
  resource: 'before-handler',
  list: 'list-filter',
  action: 'response',
}

const ROOT_ITEMS = '[].'

function enforcementOf(shape: RouteShape, output: JsonSchema): Enforcement {
  return shape === 'list' && rootType(output) !== 'array' ? 'response' : ENFORCEMENT[shape]
}

function ownershipOf(shape: RouteShape, contract: Contract, output: JsonSchema): Ownership {
  if (contract.auth === 'public') return { kind: 'public' }
  if (contract.auth === 'admin') return { kind: 'admin' }
  if (contract.owner !== undefined) return { kind: 'owned', owner: contract.owner, enforcement: enforcementOf(shape, output) }
  if (contract.unsafe.noOwner !== undefined) return { kind: 'not-owned', reason: contract.unsafe.noOwner }
  return { kind: 'undeclared' }
}

function fieldsOf(output: JsonSchema): string[] {
  return listFieldPaths(output).map((path) => (path.startsWith(ROOT_ITEMS) ? path.slice(ROOT_ITEMS.length) : path))
}

function names(schema: JsonSchema | undefined): string[] {
  return schema === undefined ? [] : rootProperties(schema)
}

export function describeExposure(shape: RouteShape, contract: Contract, schemas: RouteSchemas): Exposure {
  return {
    ownership: ownershipOf(shape, contract, schemas.output),
    fields: fieldsOf(schemas.output),
    unsafe: unsafeUses(contract.unsafe),
    input: { params: names(schemas.params), query: names(schemas.query), body: names(schemas.body) },
  }
}
