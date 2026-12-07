import { fireEvent, render, screen, within } from '@testing-library/react';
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
const filedRecords = [rust, maths, sql, old];
const unfiledRecords = filedRecords.map((record) => ({ ...record, collection: undefined }));

const building: CourseImportJob = { id: 'job-1', status: 'running', stage: 'captions', processed: 3, total: 12 };
const paused: CourseImportJob = { ...building, id: 'sql', status: 'paused', outline: sql.outline,
  message: 'Sign in to continue' };
const failed: CourseImportJob = { id: 'job-2', status: 'failed', stage: 'metadata', processed: 0, total: 0,
  message: 'Could not read playlist' };
const emptyImport: CourseImportJob = { id: 'job-3', status: 'ready', stage: 'complete', processed: 2, total: 2,
  outline: { ...rust.outline, title: 'Unavailable playlist', videos: [], modules: [] } };

function setup(overrides: Partial<Parameters<typeof CourseLibrary>[0]> = {}) {
  const handlers = {
    onOpenCourse: vi.fn(),
    onOpenImport: vi.fn(),
    onDismissImport: vi.fn(),
    onAddCourse: vi.fn(),
    onUpdateCourse: vi.fn<(id: string, details: CourseLibraryDetails) => void>()
  };
  const props = {
    records: unfiledRecords,
    activeCourseId: null,
    readCoverage: (videoId: string) => coverageByVideo[videoId] ?? [],
    imports: [building],
    ...handlers,
    ...overrides
  };
  const { rerender } = render(<CourseLibrary {...props} />);
  return {
    user: userEvent.setup(),
    rerenderLibrary: (next: Partial<typeof props>) => rerender(<CourseLibrary {...props} {...next} />),
    ...handlers
  };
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

  it('puts In progress first, then Building, Ready to start, and Finished', () => {
    setup();
    expect(sectionHeadings()).toEqual(['In progress', 'Building', 'Ready to start', 'Finished']);
    const inProgress = screen.getByRole('region', { name: 'In progress' });
    expect(within(inProgress).getByRole('heading', { name: 'SQL for analysis' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Building' })).getByText('Reading chapters and captions')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Ready to start' })).getByRole('heading', { name: 'Rust basics' })).toBeInTheDocument();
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

  it('shows progress for an active draft in Building', async () => {
    const { user, onOpenImport } = setup({ imports: [building, paused, failed, emptyImport] });
    const region = screen.getByRole('region', { name: 'Building' });
    expect(within(region).getByText('3 of 12 videos checked')).toBeInTheDocument();
    expect(within(region).getAllByRole('article')).toHaveLength(1);
    await user.click(within(region).getByRole('button', { name: /View progress/ }));
    expect(onOpenImport).toHaveBeenCalledWith('job-1');
  });

  it('shows paused, failed, and empty imports in Needs attention', async () => {
    const { user, onOpenImport, onDismissImport } = setup({ imports: [building, paused, failed, emptyImport] });
    const region = screen.getByRole('region', { name: 'Needs attention' });
    const pausedImport = within(region).getByRole('article', { name: 'SQL for analysis' });
    expect(within(pausedImport).getByText('Paused')).toBeInTheDocument();
    expect(within(pausedImport).getByText('Sign in to continue')).toBeInTheDocument();
    const study = screen.getByRole('region', { name: 'In progress' });
    expect(within(study).getByRole('article', { name: 'SQL for analysis' })).toBeInTheDocument();
    await user.click(within(pausedImport).getByRole('button', { name: /Review import/ }));
    expect(onOpenImport).toHaveBeenCalledWith('sql');
    const failedImport = within(region).getByRole('article', { name: 'Course import' });
    expect(within(failedImport).getByText('Could not read playlist')).toBeInTheDocument();
    await user.click(within(failedImport).getByRole('button', { name: /Dismiss/ }));
    expect(onDismissImport).toHaveBeenCalledWith('job-2');
    expect(within(region).getByRole('article', { name: 'Unavailable playlist' })).toBeInTheDocument();
  });

  it('leaves running or playable ready imports out of the sections once a course exists', () => {
    setup({ imports: [
      { ...building, id: 'sql' },
      { ...building, id: 'maths', status: 'ready', outline: maths.outline }
    ] });
    expect(screen.queryByRole('region', { name: 'Building' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Needs attention' })).not.toBeInTheDocument();
  });

  it('keeps a course in progress when its available lessons end during an import', () => {
    setup({ records: [{ ...maths, collection: undefined }], imports: [{ ...building, id: 'maths' }] });
    expect(screen.queryByRole('region', { name: 'Finished' })).not.toBeInTheDocument();
    const region = screen.getByRole('region', { name: 'In progress' });
    const card = within(region).getByRole('article', { name: 'Linear algebra' });
    expect(within(card).getByText(/More lessons are building/)).toBeInTheDocument();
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

  it('searches across folders by course title and folder name', async () => {
    const { user } = setup({ records: filedRecords });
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
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(screen.getByRole('searchbox')).toHaveFocus();
    expect(screen.queryByRole('article', { name: 'Rust basics' })).not.toBeInTheDocument();
  });

  it('opens a folder from an existing collection and returns to unfiled courses', async () => {
    const { user } = setup({ records: [...filedRecords, course('a', 'Alpha')] });
    const folders = screen.getByRole('navigation', { name: 'Course folders' });
    expect(screen.getByRole('article', { name: 'Alpha' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Rust basics' })).not.toBeInTheDocument();
    await user.click(within(folders).getByRole('button', { name: 'Open folder Code' }));
    expect(screen.getByRole('article', { name: 'Rust basics' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'SQL for analysis' })).not.toBeInTheDocument();
    await user.click(within(folders).getByRole('button', { name: 'Unfiled courses' }));
    expect(screen.getByRole('article', { name: 'Alpha' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Rust basics' })).not.toBeInTheDocument();
  });

  it('returns to Unfiled when adding a course so the new import stays visible', async () => {
    const { user, onAddCourse } = setup({ records: filedRecords });
    const folders = screen.getByRole('navigation', { name: 'Course folders' });
    await user.click(within(folders).getByRole('button', { name: 'Open folder Code' }));
    await user.click(screen.getByRole('button', { name: 'Add course' }));
    expect(onAddCourse).toHaveBeenCalledTimes(1);
    expect(within(folders).getByRole('button', { name: 'Unfiled courses' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Building' })).toBeInTheDocument();
  });

  it('hides folder navigation when there are no folders', () => {
    setup({ records: [course('a', 'Alpha')], imports: [] });
    expect(screen.queryByRole('navigation', { name: 'Course folders' })).not.toBeInTheDocument();
  });

  it('creates and opens an empty folder', async () => {
    const onCreateFolder = vi.fn<(name: string) => void>();
    const { user, rerenderLibrary } = setup({ folderNames: ['Study'], onCreateFolder });
    await user.click(screen.getByRole('button', { name: 'New folder' }));
    await user.type(screen.getByRole('textbox', { name: 'Folder name' }), '  Notes  {Enter}');
    expect(onCreateFolder).toHaveBeenCalledWith('Notes');
    rerenderLibrary({ folderNames: ['Study', 'Notes'] });
    const folders = screen.getByRole('navigation', { name: 'Course folders' });
    expect(within(folders).getByRole('button', { name: 'Open folder Notes' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'This folder is empty' })).toBeInTheDocument();
  });

  it('keeps the form open when a folder name already exists with different capitalization', async () => {
    const onCreateFolder = vi.fn();
    const { user } = setup({ records: filedRecords, onCreateFolder });
    await user.click(screen.getByRole('button', { name: 'New folder' }));
    await user.type(screen.getByRole('textbox', { name: 'Folder name' }), 'data{Enter}');
    expect(onCreateFolder).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Folder name' })).toBeInvalid();
  });

  it('moves a course to another folder and back to Unfiled by dragging', async () => {
    const { user, onUpdateCourse, rerenderLibrary } = setup({ records: filedRecords, imports: [], folderNames: ['Study'] });
    const folders = screen.getByRole('navigation', { name: 'Course folders' });
    await user.click(within(folders).getByRole('button', { name: 'Open folder Code' }));
    const studyFolder = within(folders).getByRole('button', { name: 'Open folder Study' });

    function dragRustTo(target: HTMLElement) {
      const dragHandle = within(screen.getByRole('article', { name: 'Rust basics' })).getByTitle('Drag to move to a folder');
      const data = new Map<string, string>();
      const dataTransfer = {
        getData: (type: string) => data.get(type) ?? '',
        setData: (type: string, value: string) => data.set(type, value)
      };
      fireEvent.dragStart(dragHandle, { dataTransfer });
      expect(fireEvent.dragOver(target, { dataTransfer })).toBe(false);
      fireEvent.drop(target, { dataTransfer });
    }

    dragRustTo(studyFolder);
    expect(onUpdateCourse).toHaveBeenLastCalledWith('rust', { collection: 'Study' });
    expect(screen.getByRole('status')).toHaveTextContent('Rust basics moved to Study.');
    rerenderLibrary({ folderNames: ['Code', 'Study'], records: [{ ...rust, collection: 'Study' }, maths, sql, old] });
    await user.click(studyFolder);
    dragRustTo(within(folders).getByRole('button', { name: 'Unfiled courses' }));
    expect(onUpdateCourse).toHaveBeenLastCalledWith('rust', { collection: '' });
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

  it('manages name and archive from a small details panel', async () => {
    const { user, onUpdateCourse } = setup();
    const card = screen.getByRole('article', { name: 'Rust basics' });
    const manage = within(card).getByText('Manage').closest('details')!;
    expect(manage).not.toHaveAttribute('open');
    await user.click(within(card).getByText('Manage'));
    const name = within(card).getByLabelText('Course name');
    expect(name).toHaveValue('Rust basics');
    await user.clear(name);
    await user.type(name, '  Rust for systems ');
    await user.click(within(card).getByRole('button', { name: 'Save details' }));
    expect(onUpdateCourse).toHaveBeenCalledWith('rust', { title: 'Rust for systems' });
    await user.click(within(card).getByRole('button', { name: 'Archive course' }));
    expect(onUpdateCourse).toHaveBeenLastCalledWith('rust', { archived: true });
    expect(screen.getByRole('status')).toHaveTextContent('Rust basics archived');
  });

  it('can move a course from Manage with keyboard access', async () => {
    const { user, onUpdateCourse } = setup({ folderNames: ['Systems'] });
    const card = screen.getByRole('article', { name: 'Rust basics' });
    const manage = within(card).getByText('Manage');
    await user.click(manage);
    manage.closest('summary')?.focus();
    await user.tab();
    expect(within(card).getByLabelText('Course name')).toHaveFocus();
    await user.tab();
    const destination = within(card).getByRole('combobox', { name: 'Move to folder' });
    expect(destination).toHaveFocus();
    await user.selectOptions(destination, 'Systems');
    await user.tab();
    expect(within(card).getByRole('button', { name: 'Save details' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onUpdateCourse).toHaveBeenCalledWith('rust', { collection: 'Systems' });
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
