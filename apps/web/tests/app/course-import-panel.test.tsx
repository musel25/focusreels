import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CourseImportJob } from '@focusreels/core';
import { createCourseApi, type CourseApi } from '../../src/courses/api.js';
import { CourseImportPanel, useImportJobs } from '../../src/courses/import.js';

const id = 'sql';
const pendingIds = [id];
const paused: CourseImportJob = {
  id, status: 'paused', stage: 'analysis', processed: 0, total: 1,
  title: 'SQL course', message: 'Course analysis stopped. Retry the import or use a basic outline.'
};
const ready: CourseImportJob = {
  id, status: 'ready', stage: 'complete', processed: 1, total: 1,
  outline: {
    title: 'SQL course', basic: false, duplicateCount: 0, unavailable: [],
    videos: [{ videoId: 'first', title: 'Tables', durationSec: 300, thumbnailUrl: '', url: 'https://www.youtube.com/watch?v=first' }],
    modules: [{ id: 'tables', title: 'Work with tables', lessons: [
      { id: 'rows', videoId: 'first', startSec: 0, endSec: 300, title: 'Read rows' }
    ] }]
  }
};

function ImportView({ api, onDismiss }: { api: CourseApi; onDismiss: () => void }) {
  const { jobs, rememberJob, unreachable } = useImportJobs(api, pendingIds);
  const job = jobs[id];
  return <>
    {unreachable ? <p>Waiting for the course service</p> : null}
    {job ? <CourseImportPanel job={job} api={api} onUpdate={rememberJob} onDismiss={onDismiss}
      onStartCourse={() => undefined} onOpenCourse={() => undefined} /> : null}
  </>;
}

describe('course import controls', () => {
  it.each([['Retry import', false], ['Build basic outline', true]] as const)(
    'lets a learner select %s after analysis pauses', async (action, basic) => {
      const user = userEvent.setup();
      const requests: unknown[] = [];
      const fetchImpl: typeof fetch = async (input, init) => {
        if (String(input).endsWith('/retry')) {
          requests.push(JSON.parse(String(init?.body)));
          return Response.json({ id, status: 'queued', stage: 'metadata', processed: 0, total: 1 }, { status: 202 });
        }
        return Response.json(requests.length ? ready : paused);
      };
      render(<ImportView api={createCourseApi(fetchImpl)} onDismiss={() => undefined} />);

      expect(await screen.findByRole('heading', { name: 'SQL course' })).toBeInTheDocument();
      expect(screen.getByText('Paused', { exact: true })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Dismiss import' })).toBeInTheDocument();
      expect(requests).toEqual([]);
      await user.click(screen.getByRole('button', { name: action }));

      expect(await screen.findByRole('button', { name: 'Open course' })).toBeInTheDocument();
      expect(screen.queryByLabelText('Daily minutes')).toBeNull();
      expect(requests).toEqual([{ basic }]);
    }
  );

  it('shows a missing import as a failed import that can be dismissed', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    const api = createCourseApi(async () => Response.json({ error: 'Course import not found.' }, { status: 404 }));
    render(<ImportView api={api} onDismiss={onDismiss} />);

    expect(await screen.findByText('Needs attention', { exact: true })).toBeInTheDocument();
    expect(screen.getByText(/add the YouTube link again/i)).toBeInTheDocument();
    expect(screen.queryByText('Waiting for the course service')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry import' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Dismiss import' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('explains a failed import with no playable lessons and offers a retry', async () => {
    const failed = { ...paused, status: 'failed', message: undefined };
    render(<ImportView api={createCourseApi(async () => Response.json(failed))} onDismiss={() => undefined} />);

    expect(await screen.findByText(/no playable lessons/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry import' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open course' })).toBeNull();
  });
});
