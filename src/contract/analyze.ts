import type { Auth, RouteShape } from '../types.ts'
import { CHECKS, type RouteSchemas, type RuleContext } from './checks.ts'
import { parseContract, type Contract } from './contract.ts'
import { describeExposure, type Exposure } from './exposure.ts'
import { parseRouteFile, VALID_PATTERNS, type ParsedRouteFile } from './route-file.ts'
import { violation, type Violation } from './rules.ts'
import { toJsonSchema } from './schema.ts'

export interface RouteAnalysis {
  file: string
  route: ParsedRouteFile | undefined
  shape: RouteShape | undefined
  auth: Auth | undefined
  owner: string | undefined
  violations: Violation[]
  unsafeCount: number
  exposure: Exposure | undefined
  contract: Contract | undefined
}

export function classifyShape(route: ParsedRouteFile): RouteShape {
  if (route.params.length > 0) return 'resource'
  return route.method === 'get' ? 'list' : 'action'
}

function inputSchema(contract: Contract, key: 'params' | 'query' | 'body') {
  const schema = contract.input[key]
  return schema === undefined ? undefined : toJsonSchema(schema, 'input')
}

function jsonSchemasOf(contract: Contract): RouteSchemas {
  return {
    output: toJsonSchema(contract.output, 'output'),
    params: inputSchema(contract, 'params'),
    query: inputSchema(contract, 'query'),
    body: inputSchema(contract, 'body'),
  }
}

interface Inspected {
  violations: Violation[]
  exposure: Exposure | undefined
}

function inspect(ctx: Omit<RuleContext, 'schemas'>): Inspected {
  const withSchemas: RuleContext = { ...ctx, schemas: jsonSchemasOf(ctx.contract) }
  return {
    violations: CHECKS.flatMap((check) => check(withSchemas)),
    exposure: ctx.shape === undefined ? undefined : describeExposure(ctx.shape, ctx.contract, withSchemas.schemas.output),
  }
}

export interface RouteFileAnalysis {
  route: ParsedRouteFile | undefined
  shape: RouteShape | undefined
  violations: Violation[]
}

export function analyzeRouteFile(file: string): RouteFileAnalysis {
  const parsedFile = parseRouteFile(file)
  if (!parsedFile.ok) {
    return {
      route: undefined,
      shape: undefined,
      violations: [violation('file-name', file, `invalid route file name: ${parsedFile.reason}`, VALID_PATTERNS.join('\n'))],
    }
  }
  return { route: parsedFile.route, shape: classifyShape(parsedFile.route), violations: [] }
}

export function analyzeRoute(file: string, def: unknown): RouteAnalysis {
  const { route, shape, violations: fileViolations } = analyzeRouteFile(file)
  const { contract, violations: contractViolations } = parseContract(file, def)
  const inspected: Inspected = contract === undefined ? { violations: [], exposure: undefined } : inspect({ file, route, shape, contract })

  const violations = [...fileViolations, ...contractViolations, ...inspected.violations]
  return {
    file,
    route,
    shape,
    auth: contract?.auth,
    owner: contract?.owner,
    violations,
    unsafeCount: violations.filter((v) => v.id === 'unsafe-used').length,
    exposure: inspected.exposure,
    contract,
  }
}
