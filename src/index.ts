import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { Env, ExecutionContext, ScheduledController } from './types';
import claudeDirectRoutes from './routes/claudeDirectRoutes';
import geminiDirectRoutes, { handleGeminiDirectProxy } from './routes/geminiDirectRoutes';
import adminRoutes from './routes/adminRoutes';
import { configManager } from './config/configManager';
import { payloadLogger } from './services/payloadLogger';

const app = new Hono<{ Bindings: Env }>();

app.use(
  '*',
  cors({
    origin: '*',
    allowHeaders: [
      'Content-Type',
      'Authorization',
      'x-api-key',
      'x-goog-api-key',
      'x-admin-key',
      'anthropic-version',
      'anthropic-beta',
      'x-timeout-ms',
      'x-scheduling-strategy',
      'x-strategy',
    ],
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    exposeHeaders: ['Content-Length', 'X-Requested-With'],
    maxAge: 86400,
  })
);

app.get('/health', (c) => {
  return c.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Admin routes
app.route('/api/admin', adminRoutes);

// Gemini routes on /v1/models/*:*
app.all('/v1/models/:modelAndMethod', async (c, next) => {
  const param = c.req.param('modelAndMethod');
  if (param && param.includes(':')) {
    return handleGeminiDirectProxy(c);
  }
  return next();
});

// Claude routes on /v1
app.route('/v1', claudeDirectRoutes);

// Gemini routes on /v1beta
app.route('/v1beta', geminiDirectRoutes);

// Static Assets fallback for SPA
app.all('*', async (c) => {
  if (c.env.ASSETS) {
    return await c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('app-hub local gateway is running', 200);
});

export async function scheduled(
  _controller: ScheduledController,
  env: Env,
  ctx: ExecutionContext
): Promise<void> {
  const task = (async () => {
    try {
      const config = await configManager.getConfig(env);
      if (config.logRetentionDays > 0) {
        await payloadLogger.cleanupExpiredLogs(env, config.logRetentionDays, config.timeZone);
      }
    } catch (err) {
      console.error('[Scheduled] error cleaning up expired logs:', err);
    }
  })();

  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(task);
  } else {
    await task;
  }
}

export default Object.assign(app, { scheduled });
