import { createHash, timingSafeEqual } from 'crypto'
import type { FastifyInstance } from 'fastify'
import { KEY_PREFIX, type AppStore, type Caller } from './apps'

const digest = (value: string) => createHash('sha256').update(value).digest()

/** OpenAI clients can only send a bearer token; on other routes Authorization is the Claude login. */
const BEARER_ROUTES = new Set(['/v1/chat/completions', '/v1/models'])

/** Routes that spend money, which an app's quota limits. */
const METERED_ROUTES = new Set(['/v1/chat/completions', '/v1/messages'])

const reject = (message: string, type: string) => ({ error: { message, type } })

/**
 * Without `apps`, the gateway key is the one password for everything. With them it only opens
 * the dashboard and its API, and calls to `/v1` need the key of an app that has quota left.
 */
export function requireGatewayKey(app: FastifyInstance, gatewayKey: string, apps?: AppStore) {
  if (!gatewayKey) throw new Error('A gateway key is required')
  const expected = digest(gatewayKey)
  const matches = (value: unknown) => typeof value === 'string' && timingSafeEqual(digest(value), expected)

  app.decorateRequest('caller', undefined)

  app.addHook('onRequest', async (request, reply) => {
    // The matched route, not the raw URL, which may spell /api as /%61pi.
    const route = request.routeOptions.url ?? ''
    const isPage =
      (request.method === 'GET' || request.method === 'HEAD') &&
      request.is404 === false &&
      !/^\/(api|v1)(\/|$)/.test(route)
    // The dashboard's own files hold nothing private; everything it reads is under /api.
    if (isPage) return
    const bearer = BEARER_ROUTES.has(route) ? request.headers.authorization?.replace(/^Bearer /, '') : undefined
    const sent = [request.headers['x-gateway-key'], bearer]

    if (!apps) {
      if (sent.some(matches)) return
      return reply.code(401).send(reject('Missing or invalid x-gateway-key', 'authentication_error'))
    }

    if (!/^\/v1(\/|$)/.test(route)) {
      if (sent.some(matches)) return
      return reply.code(401).send(reject('Missing or invalid x-gateway-key', 'authentication_error'))
    }

    // An app key is told from a Claude login by its prefix, so `Authorization` can carry either.
    const headers = request.headers
    const login = headers.authorization?.replace(/^Bearer /, '')
    const candidates: Array<[string, unknown]> = [
      ['authorization', login],
      ['x-api-key', headers['x-api-key']],
      ['x-gateway-key', headers['x-gateway-key']],
    ]
    let caller: Caller | undefined
    for (const [name, value] of candidates) {
      if (typeof value !== 'string' || !value) continue
      if (name !== 'x-gateway-key' && !value.startsWith(KEY_PREFIX)) continue
      caller = apps.find(value)
      // Ours, so it must never be passed on to a provider as if it were a login.
      if (value.startsWith(KEY_PREFIX)) delete headers[name]
      if (caller) break
    }
    if (!caller) {
      return reply.code(401).send(reject('Missing or invalid API key', 'authentication_error'))
    }
    request.caller = caller
    if (!METERED_ROUTES.has(route)) return
    const standing = apps.standing(caller.appId)
    if (standing && standing.spent >= standing.quotaUsd) {
      return reply.code(429).send(reject('This app has used its quota for the period', 'insufficient_quota'))
    }
  })
}

declare module 'fastify' {
  interface FastifyRequest {
    /** The app and key behind this request, once apps are in use. */
    caller?: Caller
  }
}
