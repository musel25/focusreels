import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CourseImportJob, CourseRecord, TimeRange } from '@focusreels/core';
import { CourseLibrary, type CourseLibraryDetails } from '../../src/courses/CourseLibrary.js';

type Extras = { title?: string; collection?: string; archived?: boolean; lastStudiedAtIso?: string };
type LibraryRecord = CourseRecord & Extras;

function video(videoId: string) {
  return { videoId, url: 'https://www.youtube.com/watch?v=' + videoId, title: videoId, durationSec: 360, thumbnailUrl: '' };
}

/** Three required lessons of 2 minutes each: module one has one lesson, module two has two. */
function course(id: string, outlineTitle: string, extras: Extras = {}): LibraryRecord {
  const videoId = id + '-video';
  return {
    id,
    pace: { mode: 'daily', minutesPerDay: 10 },
    outline: {
      title: outlineTitle,
      videos: [video(videoId)],
      modules: [
        { id: id + '-m1', title: 'Basics', lessons: [{ id: id + '-l1', videoId, title: 'One', startSec: 0, endSec: 120 }] },
        { id: id + '-m2', title: 'Practice', lessons: [
          { id: id + '-l2', videoId, title: 'Two', startSec: 120, endSec: 240 },
          { id: id + '-l3', videoId, title: 'Three', startSec: 240, endSec: 360 }
        ] }
      ],
      unavailable: [],
      duplicateCount: 0,
      basic: false
    },
    ...extras
  };
}

const coverageByVideo: Record<string, TimeRange[]> = {
  'sql-video': [{ startSec: 0, endSec: 120 }],
  'rust-video': [],
  'maths-video': [{ startSec: 0, endSec: 360 }],
  'old-video': [{ startSec: 0, endSec: 240 }]
};

const sql = course('sql', 'SQL for analysis', { collection: 'Data' });
const rust = course('rust', 'Rust basics', { collection: 'Code' });
const maths = course('maths', 'Linear algebra', { collection: 'Data' });
const old = course('old', 'Old networking course', { archived: true });

const building: CourseImportJob = { id: 'job-1', status: 'running', stage: 'Reading captions', processed: 3, total: 12 };
const failed: CourseImportJob = { id: 'job-2', status: 'failed', stage: 'Could not read playlist', processed: 0, total: 0,
  message: 'Sign in to continue' };

function setup(overrides: Partial<Parameters<typeof CourseLibrary>[0]> = {}) {
  const handlers = {
    onOpenCourse: vi.fn(),
    onOpenImport: vi.fn(),
    onAddCourse: vi.fn(),
    onUpdateCourse: vi.fn<(id: string, details: CourseLibraryDetails) => void>()
  };
  const props = {
    records: [rust, maths, sql, old],
    activeCourseId: null,
    readCoverage: (videoId: string) => coverageByVideo[videoId] ?? [],
    imports: [building],
    ...handlers,
    ...overrides
  };
  render(<CourseLibrary {...props} />);
  return { user: userEvent.setup(), ...handlers };
}

function sectionHeadings() {
  return screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
}

describe('CourseLibrary', () => {
  it('shows a useful empty state with one clear way to add a course', async () => {
    const { user, onAddCourse } = setup({ records: [], imports: [] });
    expect(screen.getByRole('heading', { name: 'Build your first course' })).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: 'Add course' });
    await user.click(buttons[buttons.length - 1]!);
    expect(onAddCourse).toHaveBeenCalledTimes(1);
  });

  it('puts In progress first, then Building, Not started, and Finished', () => {
    setup();
    expect(sectionHeadings()).toEqual(['In progress', 'Building', 'Not started', 'Finished']);
    const inProgress = screen.getByRole('region', { name: 'In progress' });
    expect(within(inProgress).getByRole('heading', { name: 'SQL for analysis' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Building' })).getByText('Reading captions')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Not started' })).getByRole('heading', { name: 'Rust basics' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Finished' })).getByRole('heading', { name: 'Linear algebra' })).toBeInTheDocument();
  });

  it('generates progress labels from the real course data', () => {
    setup();
    const card = screen.getByRole('article', { name: 'SQL for analysis' });
    expect(within(card).getByText('2 modules · 3 lessons')).toBeInTheDocument();
    expect(within(card).getByText('33% complete · 1 of 2 modules · 4 min left')).toBeInTheDocument();
    expect(within(card).getByRole('progressbar', { name: 'SQL for analysis progress' })).toHaveAttribute('aria-valuenow', '120');
    const fresh = screen.getByRole('article', { name: 'Rust basics' });
    expect(within(fresh).getByText('0 of 2 modules · 6 min to learn')).toBeInTheDocument();
    const done = screen.getByRole('article', { name: 'Linear algebra' });
    expect(within(done).getByText('Finished · 2 of 2 modules')).toBeInTheDocument();
  });

  it('shows import progress in Building and opens the import', async () => {
    const { user, onOpenImport } = setup({ imports: [building, failed] });
    const region = screen.getByRole('region', { name: 'Building' });
    expect(within(region).getByText('3 of 12 videos read')).toBeInTheDocument();
    expect(within(region).getByText('Sign in to continue')).toBeInTheDocument();
    await user.click(within(region).getByRole('button', { name: /Open import.*Could not read playlist/ }));
    expect(onOpenImport).toHaveBeenCalledWith('job-2');
  });

  it('does not list an import that already became a course', () => {
    setup({ imports: [{ ...building, id: 'sql', status: 'ready' }] });
    expect(screen.queryByRole('region', { name: 'Building' })).not.toBeInTheDocument();
  });

  it('opens a course and marks the active one', async () => {
    const { user, onOpenCourse } = setup({ activeCourseId: 'sql' });
    const card = screen.getByRole('article', { name: 'SQL for analysis' });
    expect(within(card).getByText('Current course')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Continue SQL for analysis' }));
    expect(onOpenCourse).toHaveBeenCalledWith('sql');
    expect(screen.getByRole('button', { name: 'Start Rust basics' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review Linear algebra' })).toBeInTheDocument();
  });

  it('uses a custom title when the course has one', () => {
    setup({ records: [course('sql', 'SQL for analysis', { title: 'Queries I use at work' })], imports: [] });
    expect(screen.getByRole('article', { name: 'Queries I use at work' })).toBeInTheDocument();
  });

  it('searches by title and collection and can clear the search', async () => {
    const { user } = setup();
    await user.type(screen.getByRole('searchbox', { name: 'Search courses' }), 'rust');
    expect(screen.getByRole('article', { name: 'Rust basics' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'SQL for analysis' })).not.toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox'));
    await user.type(screen.getByRole('searchbox'), 'data');
    expect(screen.getByRole('article', { name: 'SQL for analysis' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Linear algebra' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Rust basics' })).not.toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox'));
    await user.type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.getByText('No courses match “zzz”.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('article', { name: 'Rust basics' })).toBeInTheDocument();
  });

  it('filters by collection only when collections exist', async () => {
    const { user } = setup();
    await user.selectOptions(screen.getByLabelText('Collection'), 'Code');
    expect(screen.getByRole('article', { name: 'Rust basics' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'SQL for analysis' })).not.toBeInTheDocument();
  });

  it('hides the collection filter when no course has a collection', () => {
    setup({ records: [course('a', 'Alpha')], imports: [] });
    expect(screen.queryByLabelText('Collection')).not.toBeInTheDocument();
  });

  it('keeps archived courses collapsed and restores them without data loss', async () => {
    const { user, onUpdateCourse } = setup();
    const archived = screen.getByText('Archived (1)').closest('details')!;
    expect(archived).not.toHaveAttribute('open');
    expect(screen.queryByRole('article', { name: 'Old networking course' })).toBeNull();
    await user.click(screen.getByText('Archived (1)'));
    expect(archived).toHaveAttribute('open');
    await user.click(within(archived).getByRole('button', { name: 'Restore Old networking course' }));
    expect(onUpdateCourse).toHaveBeenCalledWith('old', { archived: false });
  });

  it('manages name, collection and archive from a small details panel', async () => {
    const { user, onUpdateCourse } = setup();
    const card = screen.getByRole('article', { name: 'Rust basics' });
    const manage = within(card).getByText('Manage').closest('details')!;
    expect(manage).not.toHaveAttribute('open');
    await user.click(within(card).getByText('Manage'));
    const name = within(card).getByLabelText('Course name');
    expect(name).toHaveValue('Rust basics');
    await user.clear(name);
    await user.type(name, '  Rust for systems ');
    const collection = within(card).getByLabelText('Collection name');
    await user.clear(collection);
    await user.type(collection, 'Systems');
    await user.click(within(card).getByRole('button', { name: 'Save details' }));
    expect(onUpdateCourse).toHaveBeenCalledWith('rust', { title: 'Rust for systems', collection: 'Systems' });
    await user.click(within(card).getByRole('button', { name: 'Archive course' }));
    expect(onUpdateCourse).toHaveBeenLastCalledWith('rust', { archived: true });
    expect(screen.getByRole('status')).toHaveTextContent('Rust basics archived');
  });

  it('rejects an empty name and offers no delete action', async () => {
    const { user, onUpdateCourse } = setup();
    const card = screen.getByRole('article', { name: 'Rust basics' });
    await user.click(within(card).getByText('Manage'));
    await user.clear(within(card).getByLabelText('Course name'));
    await user.click(within(card).getByRole('button', { name: 'Save details' }));
    expect(onUpdateCourse).not.toHaveBeenCalled();
    expect(within(card).getByLabelText('Course name')).toBeInvalid();
    expect(within(card).getByRole('alert')).toHaveTextContent('Enter a course name');
    expect(screen.queryByRole('button', { name: /delete|remove/i })).not.toBeInTheDocument();
  });

  it('keeps the main controls at touch size', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Add course' }).className).toContain('min-h-11');
    expect(screen.getByRole('searchbox', { name: 'Search courses' }).className).toContain('min-h-11');
    expect(screen.getByRole('button', { name: 'Continue SQL for analysis' }).className).toContain('min-h-11');
    expect(screen.getAllByText('Manage')[0]!.closest('summary')!.className).toContain('min-h-11');
  });
});
