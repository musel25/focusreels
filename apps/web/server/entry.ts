import { serve } from '@hono/node-server';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { callAIProvider } from './ai-proxy';
import { createChatGptProvider, isLocalChatGptRequest } from './chatgpt';
import { createCourseRouter, type CourseRouterOptions } from './courses';
import { loadYouTubeStoryboard } from './courses/youtube-storyboard';
import { createApp } from './index';

const port = Number(process.env.PORT ?? 8787);

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  throw new Error(`Invalid PORT value: ${process.env.PORT ?? ''}`);
}

const hostname = process.env.HOST ?? '127.0.0.1';
const app = createApp();

const local = process.env.NODE_ENV !== 'production' && ['127.0.0.1', '::1', 'localhost'].includes(hostname);
const stateDirectory = process.env.FOCUSREELS_STATE_DIR ?? process.env.STATE_DIRECTORY
  ?? join(homedir(), '.local', 'state', 'focusreels');
const provider = process.env.FOCUSREELS_COURSE_AI_PROVIDER;
const model = process.env.FOCUSREELS_COURSE_AI_MODEL;
const frontendOrigin = process.env.FOCUSREELS_FRONTEND_ORIGIN ?? 'http://localhost:5173';
const chatGpt = provider === 'chatgpt' && local
  ? createChatGptProvider({ directory: join(stateDirectory, 'chatgpt'), model, frontendOrigin })
  : undefined;

let analyze: CourseRouterOptions['analyze'] = chatGpt?.analyze;
if (provider === 'gemini' || provider === 'ollama' || provider === 'openai-compatible') {
  const config = { provider, model } as const;
  analyze = (prompt, responseSchema) => callAIProvider(prompt, config, fetch, { responseSchema });
}
if (chatGpt) {
  app.route('/api/course-ai', chatGpt.router);
  app.use('/api/courses/*', async (context, next) => {
    if (!isLocalChatGptRequest(context.req.raw, frontendOrigin)) {
      return context.json({ error: 'Personal course imports are available on this computer.' }, 403);
    }
    await next();
  });
}
app.route('/api/courses', createCourseRouter({
  directory: join(stateDirectory, 'course-jobs'),
  youtubeApiKey: process.env.YOUTUBE_DATA_API_KEY,
  allowLocalCaptions: local,
  allowLocalVisualContext: Boolean(chatGpt),
  loadStoryboard: chatGpt && process.env.FOCUSREELS_COURSE_STORYBOARDS === '1' ? loadYouTubeStoryboard : undefined,
  analyze
}));

const server = serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`FocusReels API listening on http://${hostname}:${info.port}`);
});

server.on('error', (error) => {
  console.error('FocusReels API failed to start:', error);
  process.exitCode = 1;
});
