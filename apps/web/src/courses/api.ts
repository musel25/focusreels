import type { CourseImportJob, CourseVisualInput } from '@focusreels/core';

export type ImportScope = 'video' | 'playlist';

type ChatGptStatus = { connected: boolean; message?: string };
const JOB_PATH = '/api/courses/jobs';

export class CourseApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function createCourseApi(fetchImpl: typeof fetch = fetch) {
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetchImpl(path, init);
    const contentType = response.headers.get('content-type') ?? '';
    const data = contentType.includes('json') ? await response.json() : null;
    if (!response.ok || !data) {
      throw new CourseApiError(
        typeof data?.error === 'string' ? data.error : 'The course service is unavailable. Try again.', response.status
      );
    }
    return data as T;
  }

  function post<T>(path: string, body: object): Promise<T> {
    return request<T>(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  }

  return {
    start: (url: string, scope?: ImportScope, visualContext?: CourseVisualInput) =>
      post<CourseImportJob>(JOB_PATH, { url, scope, visualContext }),
    capabilities: (signal?: AbortSignal) => request<{ visualContext: boolean }>('/api/courses/capabilities', { signal }),
    get: (id: string, signal?: AbortSignal) => request<CourseImportJob>(
      JOB_PATH + '/' + encodeURIComponent(id), { signal }
    ),
    retry: (id: string, basic = false) => post<CourseImportJob>(
      JOB_PATH + '/' + encodeURIComponent(id) + '/retry', { basic }
    ),
    addCaptions: (id: string, videoId: string, text: string) => post<CourseImportJob>(
      JOB_PATH + '/' + encodeURIComponent(id) + '/captions', { videoId, text }
    ),
    chatGptStatus: () => request<ChatGptStatus>('/api/course-ai/status'),
    startChatGpt: () => post<{ url: string }>('/api/course-ai/start', {}),
    signOutChatGpt: () => post<ChatGptStatus>('/api/course-ai/sign-out', {})
  };
}

export type CourseApi = ReturnType<typeof createCourseApi>;
