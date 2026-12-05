import { serve } from '@hono/node-server';
import { createApp } from './index';

const port = Number(process.env.PORT ?? 8787);

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  throw new Error(`Invalid PORT value: ${process.env.PORT ?? ''}`);
}

const hostname = process.env.HOST ?? '127.0.0.1';
const app = createApp();

const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`FocusReels API listening on http://${hostname}:${info.port}`);
});

server.on('error', (error) => {
  console.error('FocusReels API failed to start:', error);
  process.exitCode = 1;
});
