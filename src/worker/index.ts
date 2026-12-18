/**
 * Worker entry (SPEC §5): the auth routes that check their own credentials
 * (status, login, setup, ai-check), then a session bearer over every other
 * /api route, then sync / content / ai / dedup routes. Static assets are served by Workers Static
 * Assets (wrangler.jsonc `assets`), not by this app.
 */
import { Hono } from 'hono';
import type { HealthResponse } from '../shared/types';
import { authMiddleware } from './auth';
import { aiRoutes } from './routes/ai';
import { authPublicRoutes, authSessionRoutes } from './routes/auth';
import { contentRoutes } from './routes/content';
import { dedupRoutes } from './routes/dedup';
import { syncRoutes } from './routes/sync';

const app = new Hono<{ Bindings: Env }>();

// Pre-auth surface (§5): status / login / setup / ai-check manage their
// credentials themselves (ai-check: a session OR the AUTH_TOKEN recovery
// bearer).
app.route('/api/auth', authPublicRoutes);

// Everything else — /api/health included — requires a live session bearer.
app.use('/api/*', authMiddleware);

app.route('/api/auth', authSessionRoutes);

app.get('/api/health', (c) => {
  const body: HealthResponse = { ok: true, version: '0.1.0' };
  return c.json(body);
});

app.route('/api/sync', syncRoutes);
app.route('/api', contentRoutes);
app.route('/api/ai', aiRoutes);
// The deck check's "Keep both" pairs (SPEC §5, §7 Library): no AI key needed.
app.route('/api/dedup', dedupRoutes);

export default app;
