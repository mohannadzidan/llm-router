import type { FastifyInstance } from 'fastify'
import type { ModelRegistry } from '../registry/model-registry'

export function registerModelsRoute(app: FastifyInstance, registry: ModelRegistry, startupTime: number) {
  app.get('/v1/models', async (_request, reply) => {
    const names = registry.getListedModels()
    return reply.send({
      object: 'list',
      data: names.map((name) => ({
        id: name,
        object: 'model',
        created: startupTime,
        owned_by: 'llm-router',
      })),
    })
  })
}
