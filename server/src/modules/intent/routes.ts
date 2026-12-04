import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { NotFoundError } from '../../platform/errors.js';

/**
 * intent module.
 *   GET  /pulls/:id/intent → stored PrIntentRecord (404 until derived; `stale` when head moved)
 *   POST /pulls/:id/intent → (re-)derive via the classifier LLM, returns the record
 */
export default async function intentRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;

  app.get('/pulls/:id/intent', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    const record = await container.intent.getForPull(workspaceId, req.params.id);
    if (!record) throw new NotFoundError('Intent not derived yet');
    return record;
  });

  // Tight limit: each call is a paid LLM request. Body-less POST.
  app.post(
    '/pulls/:id/intent',
    { schema: { params: IdParams }, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return container.intent.derive(workspaceId, req.params.id, { logger: req.log });
    },
  );
}
