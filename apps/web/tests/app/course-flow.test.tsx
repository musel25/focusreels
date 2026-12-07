import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryStorageAdapter } from '@focusreels/core';
import { createMockPlayerAdapter, type MockPlayerAdapter } from '@focusreels/ui';
import { App } from '../../src/App.js';

const url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const videoId = 'dQw4w9WgXcQ';
const video = { videoId, url, title: 'SQL for analysis', durationSec: 240, thumbnailUrl: '' };
const job = {
  id: 'sql-course',
  status: 'ready',
  stage: 'Course ready',
  processed: 1,
  total: 1,
  outline: {
    title: 'SQL for analysis',
    videos: [video],
    modules: [
      { id: 'read', title: 'Read tables', lessons: [
        { id: 'select', videoId, title: 'Select rows', startSec: 0, endSec: 120 }
      ] },
      { id: 'filter', title: 'Filter tables', lessons: [
        { id: 'where', videoId, title: 'Filter rows', startSec: 120, endSec: 240 }
      ] }
    ],
    unavailable: [],
    duplicateCount: 0,
    basic: false
  }
};

describe('Course flow', () => {
  it('builds a course, saves a paused position, and requires credit to finish a lesson', async () => {
    const user = userEvent.setup();
    const storage = createMemoryStorageAdapter();
    const players: MockPlayerAdapter[] = [];
    const fetchImpl = vi.fn(async () => Response.json(job));
    const props = {
      storageAdapter: storage,
      fetchImpl,
      todayIsoOverride: '2026-12-06',
      createPlayer: () => {
        const player = createMockPlayerAdapter();
        players.push(player);
        return player;
      }
    };
    const session = render(<App {...props} />);
    await user.type(await screen.findByLabelText('YouTube video or playlist link'), url);
    await user.click(screen.getByRole('button', { name: 'Build course' }));
    await user.clear(await screen.findByLabelText('Daily minutes'));
    await user.type(screen.getByLabelText('Daily minutes'), '2');
    await user.click(screen.getByRole('button', { name: 'Start first lesson' }));
    await screen.findByRole('heading', { name: 'Select rows' });
    expect(fetchImpl).toHaveBeenCalledWith('/api/courses/jobs', expect.objectContaining({ method: 'POST' }));

    act(() => players.at(-1)?.simulateTime(42));
    await user.click(screen.getByRole('button', { name: 'Back to course' }));
    session.unmount();

    render(<App {...props} />);
    await user.click(await screen.findByRole('button', { name: 'Resume Select rows' }));
    await waitFor(() => expect(players.at(-1)?.getCurrentTime()).toBe(42));
    expect(players.at(-1)?.getSnapshot().isPlaying).toBe(false);

    act(() => players.at(-1)?.simulateTime(120));
    act(() => players.at(-1)?.simulatePlaying(true));
    expect(players.at(-1)?.getSnapshot().isPlaying).toBe(false);
    expect(screen.queryByText('Lesson complete')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark lesson done' }));
    expect(await screen.findByText('Lesson complete')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done for today' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep going' })).toBeInTheDocument();
  });
});
