import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CourseVisualInput } from '@focusreels/core';
import { CourseLinkForm } from '../../src/courses/import.js';

const { collectCourseFrames } = vi.hoisted(() => ({
  collectCourseFrames: vi.fn<(file: File, signal: AbortSignal) => Promise<CourseVisualInput>>()
}));
vi.mock('../../src/courses/visual-frames.js', () => ({ collectCourseFrames }));

const url = 'https://www.youtube.com/watch?v=AbCdEf12345';
const playlistUrl = `${url}&list=PLcourse`;
const file = new File(['video'], 'lesson.webm', { type: 'video/webm' });
const visualContext = { durationSec: 15, frames: [{ timeSec: 7.5, imageDataUrl: 'data:image/jpeg;base64,AAAA' }] };

function fillLink(value: string) {
  fireEvent.change(screen.getByLabelText('YouTube video or playlist link'), { target: { value } });
}

async function chooseFile(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByText('Add video frames (optional)', { exact: true }));
  await user.upload(screen.getByLabelText('Video file', { exact: true }), file);
}

describe('optional video frames', () => {
  beforeEach(() => {
    collectCourseFrames.mockReset();
  });

  it('keeps the link-only import when the frame picker is unavailable', async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    render(<CourseLinkForm busy={false} onStart={onStart} />);
    fillLink(url);

    expect(screen.queryByText('Add video frames (optional)', { exact: true })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Build course' }));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(url);
  });

  it('attaches the prepared frames to the video in a playlist link', async () => {
    const user = userEvent.setup();
    const onStart = vi.fn(async () => undefined);
    collectCourseFrames.mockResolvedValue(visualContext);
    render(<CourseLinkForm busy={false} onStart={onStart} visualContextAvailable />);
    fillLink(playlistUrl);
    await chooseFile(user);

    expect(await screen.findByText('1 frame ready')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Build from video' }));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(playlistUrl, 'video', visualContext);
  });

  it('cancels pending frames for an explicit full playlist import', async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    collectCourseFrames.mockImplementation(() => new Promise(() => undefined));
    render(<CourseLinkForm busy={false} onStart={onStart} visualContextAvailable />);
    fillLink(playlistUrl);
    await chooseFile(user);

    const signal = collectCourseFrames.mock.calls[0]![1];
    expect(screen.getByRole('button', { name: 'Preparing frames…' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Use full playlist without frames' }));
    expect(signal.aborted).toBe(true);
    expect(onStart).toHaveBeenCalledExactlyOnceWith(playlistUrl, 'playlist');
  });

  it('lets the learner continue without frames when the browser cannot read the file', async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    collectCourseFrames.mockRejectedValue(new Error('decode failed'));
    render(<CourseLinkForm busy={false} onStart={onStart} visualContextAvailable />);
    fillLink(url);
    await chooseFile(user);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not read frames from this file');
    await user.click(screen.getByRole('button', { name: 'Build without frames' }));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(url);
  });

  it.each(['https://youtu.be/12345AbCdEf', 'https://www.youtube.com/playlist?list=PLcourse'])(
    'drops prepared frames when the learner changes the link to %s', async (newUrl) => {
      const user = userEvent.setup();
      const onStart = vi.fn();
      collectCourseFrames.mockResolvedValue(visualContext);
      render(<CourseLinkForm busy={false} onStart={onStart} visualContextAvailable />);
      fillLink(url);
      await chooseFile(user);
      expect(await screen.findByText('1 frame ready')).toBeVisible();

      fillLink(newUrl);
      await user.click(screen.getByRole('button', { name: 'Build course' }));
      expect(onStart).toHaveBeenCalledExactlyOnceWith(newUrl);
    }
  );
});
