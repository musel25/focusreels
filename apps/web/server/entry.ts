import { serve } from '@hono/node-server';
import { createApp } from './index';

const port = Number(process.env.PORT ?? 8787);

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  throw new Error(`Invalid PORT value: ${process.env.PORT ?? ''}`);
}

const app = createApp();

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`FocusReels API listening on http://localhost:${info.port}`);
});

server.on('error', (error) => {
  console.error('FocusReels API failed to start:', error);
  process.exitCode = 1;
});
