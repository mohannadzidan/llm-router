import { createHash, timingSafeEqual } from 'crypto'
import type { FastifyInstance } from 'fastify'

const digest = (value: string) => createHash('sha256').update(value).digest()

/** OpenAI clients can only send a bearer token; on other routes Authorization is the Claude login. */
const BEARER_ROUTES = new Set(['/v1/chat/completions', '/v1/models'])

export function requireGatewayKey(app: FastifyInstance, gatewayKey: string) {
  if (!gatewayKey) throw new Error('A gateway key is required')
  const expected = digest(gatewayKey)
  const matches = (value: unknown) => typeof value === 'string' && timingSafeEqual(digest(value), expected)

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
    if (matches(request.headers['x-gateway-key']) || matches(bearer)) return
    return reply.code(401).send({
      error: { message: 'Missing or invalid x-gateway-key', type: 'authentication_error' },
    })
  })
}
