import { useId, useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react';
import {
  Archive, ArchiveRestore, BookOpen, Check, ChevronDown, CircleAlert, Folder, FolderOpen, FolderPlus, GripVertical,
  Inbox, Loader, Plus, Search
} from 'lucide-react';
import { getCourseDayProgress, getCourseProgress, localDateIso, type CourseImportJob, type CourseRecord, type TimeRange } from '@focusreels/core';
import { BTN_GHOST, BTN_PRIMARY, BTN_SECONDARY, EmptyState, FIELD, FIELD_LABEL } from '@focusreels/ui';
import { DailyStudyProgress, studyDay } from './daily-study.js';
import { shortDate, videoMinutes } from './format.js';
import { courseImportStage, courseImportStatus, courseImportTitle, hasPlayableLessons } from './import-lifecycle.js';
import { CourseMeter } from './outline.js';

/** A blank collection clears the collection. */
export type CourseLibraryDetails = Partial<Pick<CourseRecord, 'title' | 'collection' | 'archived'>>;

export interface CourseLibraryProps {
  records: CourseRecord[];
  activeCourseId: string | null;
  readCoverage: (videoId: string) => TimeRange[];
  imports: CourseImportJob[];
  today?: string;
  folderNames?: string[];
  onOpenCourse: (id: string) => void;
  onViewPlan?: (id: string) => void;
  onOpenImport: (id: string) => void;
  onDismissImport?: (id: string) => void;
  onAddCourse: () => void;
  onCreateFolder?: (name: string) => void;
  onUpdateCourse: (id: string, details: CourseLibraryDetails) => void;
  beforeCourses?: ReactNode;
}

type Status = 'in-progress' | 'not-started' | 'finished';

interface Entry {
  record: CourseRecord;
  title: string;
  collection: string;
  status: Status;
  moduleCount: number;
  lessonCount: number;
  progress: ReturnType<typeof getCourseProgress>;
  importNote?: string;
}

const TOUCH = 'min-h-11';
const FIELD_TOUCH = FIELD + ' ' + TOUCH;
const BTN_PRIMARY_TOUCH = BTN_PRIMARY + ' ' + TOUCH;
const BTN_SECONDARY_TOUCH = BTN_SECONDARY + ' ' + TOUCH;
const BTN_GHOST_TOUCH = BTN_GHOST + ' ' + TOUCH;
const COURSE_DRAG_TYPE = 'application/x-focusreels-course';
const NO_FOLDERS: string[] = [];

function plural(count: number, noun: string) {
  return String(count) + ' ' + noun + (count === 1 ? '' : 's');
}

function toEntry(record: CourseRecord, readCoverage: CourseLibraryProps['readCoverage'], job?: CourseImportJob): Entry {
  const progress = getCourseProgress(record.outline, readCoverage);
  const started = record.lastStudiedAtIso || progress.remainingSec < progress.totalSec || progress.completedLessonIds.length > 0;
  const currentLessonsComplete = progress.totalModules > 0 && progress.nextLesson === null;
  let importNote: string | undefined;
  if (currentLessonsComplete && job) {
    if (isBuildingImport(job)) importNote = 'More lessons are building';
    else if (needsImportAttention(job)) importNote = 'Available lessons complete';
  }
  const finished = currentLessonsComplete && !importNote;
  return {
    record,
    title: record.title?.trim() || record.outline.title,
    collection: record.collection?.trim() ?? '',
    status: finished ? 'finished' : started ? 'in-progress' : 'not-started',
    moduleCount: record.outline.modules.length,
    lessonCount: record.outline.modules.reduce((total, module) => total + module.lessons.length, 0),
    progress,
    importNote
  };
}

function progressLabel({ status, progress, importNote }: Entry) {
  const modules = String(progress.completedModules) + ' of ' + String(progress.totalModules) + ' modules';
  if (importNote) return importNote + ' · ' + modules;
  if (status === 'finished') return 'Finished · ' + modules;
  if (status === 'not-started') return modules + ' · ' + videoMinutes(progress.totalSec) + ' to learn';
  const percent = Math.min(99, Math.floor(100 * (progress.totalSec - progress.remainingSec) / Math.max(1, progress.totalSec)));
  return String(percent) + '% complete · ' + modules + ' · ' + videoMinutes(progress.remainingSec) + ' left';
}

function matches(query: string, ...fields: string[]) {
  const needle = query.trim().toLowerCase();
  return !needle || fields.some((field) => field.toLowerCase().includes(needle));
}

function byRecency(activeId: string | null) {
  return (a: Entry, b: Entry) => {
    if ((a.record.id === activeId) !== (b.record.id === activeId)) return a.record.id === activeId ? -1 : 1;
    return (b.record.lastStudiedAtIso ?? '').localeCompare(a.record.lastStudiedAtIso ?? '');
  };
}

function NewFolderForm({ names, onCreate }: { names: string[]; onCreate: (name: string) => void }) {
  const id = useId();
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const buttonRef = useRef<HTMLButtonElement>(null);

  function close() {
    setShowForm(false);
    setName('');
    setError('');
    buttonRef.current?.focus();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const folder = name.trim();
    if (!folder) {
      setError('Enter a folder name.');
      return;
    }
    if (names.some((existing) => existing.toLowerCase() === folder.toLowerCase())) {
      setError('A folder with this name already exists.');
      return;
    }
    onCreate(folder);
    close();
  }

  return (
    <>
      <button type="button" ref={buttonRef} className={BTN_SECONDARY_TOUCH} aria-expanded={showForm}
        aria-controls={showForm ? id + '-form' : undefined} onClick={showForm ? close : () => setShowForm(true)}>
        <FolderPlus aria-hidden="true" size={16} />New folder
      </button>
      {showForm ? (
        <form id={id + '-form'} className="flex basis-full flex-wrap items-end gap-2" onSubmit={submit}>
          <div className="min-w-0 grow basis-40">
            <label htmlFor={id + '-name'} className={FIELD_LABEL}>Folder name</label>
            <input id={id + '-name'} className={FIELD_TOUCH} value={name} maxLength={48} autoFocus
              aria-invalid={error ? true : undefined} aria-describedby={error ? id + '-error' : undefined}
              onChange={(event) => { setName(event.target.value); setError(''); }} />
          </div>
          <button type="submit" className={BTN_PRIMARY_TOUCH}>Create folder</button>
          <button type="button" className={BTN_GHOST_TOUCH} onClick={close}>Cancel</button>
          {error ? <p id={id + '-error'} role="alert" className="basis-full text-xs font-medium text-tone-alert">{error}</p> : null}
        </form>
      ) : null}
    </>
  );
}

function ManageForm({ entry, folders, onSave, onArchive }: {
  entry: Entry;
  folders: string[];
  onSave: (details: CourseLibraryDetails) => void;
  onArchive: () => void;
}) {
  const id = useId();
  const [name, setName] = useState<string | null>(null);
  const [collection, setCollection] = useState<string | null>(null);
  const [error, setError] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const nextName = (name ?? entry.title).trim();
    const nextCollection = collection ?? entry.collection;
    if (!nextName) {
      setError('Enter a course name.');
      return;
    }
    setError('');
    setName(null);
    setCollection(null);
    const details: CourseLibraryDetails = {};
    if (nextName !== entry.title) details.title = nextName;
    if (nextCollection !== entry.collection) details.collection = nextCollection;
    if (Object.keys(details).length > 0) onSave(details);
  }

  return (
    <form className="space-y-3 border-t border-line px-3 py-3" onSubmit={submit} noValidate>
      <div>
        <label htmlFor={id + '-name'} className={FIELD_LABEL}>Course name</label>
        <input id={id + '-name'} className={FIELD_TOUCH} value={name ?? entry.title} maxLength={160} aria-invalid={error ? true : undefined}
          aria-describedby={error ? id + '-error' : undefined} onChange={(event) => setName(event.target.value)} />
        {error ? <p id={id + '-error'} role="alert" className="mt-1 text-xs font-medium text-tone-alert">{error}</p> : null}
      </div>
      {folders.length > 0 ? (
        <div>
          <label htmlFor={id + '-folder'} className={FIELD_LABEL}>Move to folder</label>
          <select id={id + '-folder'} className={FIELD_TOUCH} value={collection ?? entry.collection}
            onChange={(event) => setCollection(event.target.value)}>
            <option value="">Unfiled courses</option>
            {folders.map((folder) => <option key={folder} value={folder}>{folder}</option>)}
          </select>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={BTN_PRIMARY_TOUCH}>Save details</button>
        <button type="button" className={BTN_SECONDARY_TOUCH} onClick={onArchive}>
          <Archive aria-hidden="true" size={16} />Archive course
        </button>
      </div>
      <p className="text-xs text-fg-3">Archiving hides the course here. Your progress stays saved.</p>
    </form>
  );
}

function CourseCard({ entry, active, folders, today, readCoverage, onOpen, onViewPlan, onUpdate, onDragStart, onDragEnd }: {
  entry: Entry;
  active: boolean;
  folders: string[];
  today: string;
  readCoverage: CourseLibraryProps['readCoverage'];
  onOpen: () => void;
  onViewPlan?: () => void;
  onUpdate: (details: CourseLibraryDetails) => void;
  onDragStart: (event: DragEvent) => void;
  onDragEnd: () => void;
}) {
  const titleId = useId();
  const { record, title, status, progress, importNote } = entry;
  const finished = status === 'finished';
  const reviewing = finished || Boolean(importNote);
  const day = finished ? null : studyDay(record, readCoverage, today);
  const daily = day ? getCourseDayProgress(day, readCoverage) : null;
  const verb = reviewing ? 'Review' : status === 'in-progress' ? 'Continue' : 'Start';
  const cover = record.outline.videos[0]?.thumbnailUrl;
  const [coverFailed, setCoverFailed] = useState(false);
  return (
    <article
      aria-labelledby={titleId}
      className={'flex min-w-0 flex-col overflow-hidden rounded-xl border bg-surface '
        + (active ? 'border-accent/50' : finished ? 'border-accent/25 bg-accent-soft/40' : 'border-line')}
    >
      <div className="flex grow flex-col gap-3 p-4">
        <div className="flex items-start gap-3">
          {cover && !coverFailed && !finished ? (
            <img src={cover} alt="" width={64} height={44} loading="lazy" draggable={false} onError={() => setCoverFailed(true)}
              className="h-11 w-16 shrink-0 rounded-md bg-raised object-cover" />
          ) : (
            <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-text">
              {finished ? <Check size={18} /> : <BookOpen size={18} />}
            </span>
          )}
          <div className="min-w-0">
            <h4 id={titleId} className="break-words text-base font-semibold leading-snug text-fg">{title}</h4>
            <p className="mt-0.5 text-xs text-fg-3">{plural(entry.moduleCount, 'module') + ' · ' + plural(entry.lessonCount, 'lesson')}</p>
          </div>
          {folders.length > 0 ? (
            <span aria-hidden="true" draggable title="Drag to move to a folder" onDragStart={onDragStart} onDragEnd={onDragEnd}
              className="ml-auto hidden size-8 shrink-0 cursor-grab place-items-center rounded-md text-fg-3 hover:bg-raised hover:text-fg active:cursor-grabbing any-pointer-fine:grid">
              <GripVertical size={18} className="pointer-events-none" />
            </span>
          ) : null}
        </div>
        {active || entry.collection || record.lastStudiedAtIso ? (
          <div className="flex flex-wrap gap-1.5 text-xs">
            {active ? <span className="rounded-full bg-accent-soft px-2 py-0.5 font-medium text-accent-text">Current course</span> : null}
            {entry.collection ? <span className="max-w-full rounded-full border border-line px-2 py-0.5 text-fg-2 [overflow-wrap:anywhere]">{entry.collection}</span> : null}
            {record.lastStudiedAtIso ? <span className="py-0.5 text-fg-3">{'Studied ' + shortDate(localDateIso(new Date(record.lastStudiedAtIso)))}</span> : null}
          </div>
        ) : null}
        <div>
          <p className="text-sm text-fg-2">{progressLabel(entry)}</p>
          <CourseMeter label={title + (importNote ? ' available lesson progress' : ' progress')}
            max={progress.totalSec} value={progress.totalSec - progress.remainingSec} />
        </div>
        {day && daily ? (
          <div className="space-y-1 border-t border-line pt-3">
            <DailyStudyProgress targetSec={day.targetSec} completedSec={daily.completedSec} />
            <p className="text-xs text-fg-3">
              {record.pace.mode === 'daily' ? record.pace.minutesPerDay + ' min/day pace' : 'Finish by ' + shortDate(record.pace.finishDateIso)}
            </p>
          </div>
        ) : null}
        {progress.nextLesson ? <p className="break-words text-sm text-fg-3">Next · {progress.nextLesson.title}</p> : null}
        <div className="mt-auto flex flex-wrap gap-2">
          <button type="button" aria-label={verb + ' ' + title}
            className={(reviewing ? BTN_SECONDARY_TOUCH : BTN_PRIMARY_TOUCH) + ' flex-1'} onClick={onOpen}>
            {verb}
          </button>
          {!finished && onViewPlan ? (
            <button type="button" aria-label={'View plan for ' + title} className={BTN_SECONDARY_TOUCH} onClick={onViewPlan}>
              View plan
            </button>
          ) : null}
        </div>
      </div>
      <details className="group border-t border-line">
        <summary className={'flex ' + TOUCH + ' cursor-pointer list-none items-center justify-between gap-2 rounded-b-xl px-4 text-sm text-fg-3 hover:text-fg [&::-webkit-details-marker]:hidden'}>
          <span>Manage<span className="sr-only">{' ' + title}</span></span>
          <ChevronDown aria-hidden="true" size={16} className="group-open:rotate-180" />
        </summary>
        <ManageForm entry={entry} folders={folders} onSave={onUpdate}
          onArchive={() => onUpdate({ archived: true })} />
      </details>
    </article>
  );
}

function ImportCard({ job, onOpen, onDismiss }: {
  job: CourseImportJob;
  onOpen: () => void;
  onDismiss?: () => void;
}) {
  const titleId = useId();
  const title = courseImportTitle(job);
  const working = isBuildingImport(job);
  const action = working ? 'View progress' : 'Review import';
  const stage = courseImportStage(job);
  const status = job.status === 'ready' ? 'No playable lessons' : job.status === 'failed' ? 'Import failed' : courseImportStatus(job);
  return (
    <article aria-labelledby={titleId} className={'flex min-w-0 flex-col gap-3 rounded-xl border bg-surface p-4 '
      + (working ? 'border-line' : 'border-tone-alert/40')}>
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className={'mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-raised '
          + (working ? 'text-fg-2' : 'text-tone-alert')}>
          {working ? <Loader size={18} className={job.status === 'running' ? 'motion-safe:animate-spin' : ''} /> : <CircleAlert size={18} />}
        </span>
        <div className="min-w-0">
          <h4 id={titleId} className="break-words text-base font-semibold leading-snug text-fg">{title}</h4>
          <p className={'text-xs ' + (working ? 'text-fg-3' : 'text-tone-alert')}>{status}</p>
        </div>
      </div>
      {stage || job.total > 0 || job.message ? (
        <div>
          {stage ? <p className="text-sm text-fg-2">{stage}</p> : null}
          {job.total > 0 ? (
            <>
              <p className="text-xs text-fg-3">{String(job.processed) + ' of ' + String(job.total) + ' videos checked'}</p>
              <CourseMeter label={title + ' import progress'} max={job.total} value={job.processed} />
            </>
          ) : null}
          {job.message ? <p className="mt-1 break-words text-xs text-fg-3">{job.message}</p> : null}
        </div>
      ) : null}
      <div className="mt-auto flex flex-wrap gap-2">
        <button type="button" aria-label={action + ' for ' + title} className={BTN_SECONDARY_TOUCH + ' grow'} onClick={onOpen}>
          {action}
        </button>
        {!working && onDismiss ? (
          <button type="button" aria-label={'Dismiss import for ' + title} className={BTN_GHOST_TOUCH} onClick={onDismiss}>Dismiss</button>
        ) : null}
      </div>
    </article>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3">
      <div className="flex items-baseline gap-2">
        <h3 id={id} className="text-sm font-semibold text-fg">{title}</h3>
        <span className="text-xs tabular-nums text-fg-3">{count}</span>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

function isBuildingImport(job: CourseImportJob) {
  return job.status === 'queued' || job.status === 'running';
}

function needsImportAttention(job: CourseImportJob) {
  return job.status === 'paused' || job.status === 'failed' || (job.status === 'ready' && !hasPlayableLessons(job.outline));
}

export function CourseLibrary({
  records, activeCourseId, readCoverage, imports, today = localDateIso(), folderNames = NO_FOLDERS, onOpenCourse, onViewPlan, onOpenImport, onDismissImport,
  onAddCourse, onCreateFolder, onUpdateCourse, beforeCourses
}: CourseLibraryProps) {
  const [query, setQuery] = useState('');
  const [selectedFolder, setSelectedFolder] = useState('');
  const [notice, setNotice] = useState('');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const foldersId = useId();

  const entries = useMemo(() => {
    const jobs = new Map(imports.map((job) => [job.id, job]));
    return records.map((record) => toEntry(record, readCoverage, jobs.get(record.id)));
  }, [imports, records, readCoverage]);
  const folders = useMemo(
    () => [...new Set([...folderNames.map((name) => name.trim()), ...entries.map((entry) => entry.collection)].filter(Boolean))]
      .sort((a, b) => a.localeCompare(b)),
    [entries, folderNames]
  );
  const activeFolder = folders.includes(selectedFolder) ? selectedFolder : '';
  const searching = query.trim() !== '';
  const byId = new Map(entries.map((entry) => [entry.record.id, entry]));
  const matching = entries.filter((entry) => (!activeFolder || entry.collection === activeFolder)
    && matches(query, entry.title, entry.record.outline.title, entry.collection));
  const drafts = imports.filter((job) => isBuildingImport(job) && !byId.has(job.id));
  const attention = imports.filter(needsImportAttention);
  const building = activeFolder ? [] : drafts.filter((job) =>
    matches(query, courseImportTitle(job), courseImportStage(job) ?? '', courseImportStatus(job)));
  const needsAttention = attention.filter((job) => {
    const entry = byId.get(job.id);
    return (!activeFolder || entry?.collection === activeFolder)
      && matches(query, courseImportTitle(job), courseImportStatus(job), entry?.title ?? '', entry?.collection ?? '');
  });
  const active = matching.filter((entry) => !entry.record.archived && (activeFolder || searching || !entry.collection));
  const archived = matching.filter((entry) => entry.record.archived);
  const allActive = entries.filter((entry) => !entry.record.archived);
  const hasAnything = records.length > 0 || drafts.length > 0 || attention.length > 0;
  const inProgressCount = allActive.filter((entry) => entry.status === 'in-progress').length;
  const sortEntries = byRecency(activeCourseId);
  const draggedEntry = draggedId ? byId.get(draggedId) : undefined;

  function openFolder(name: string) {
    setSelectedFolder(name);
    setQuery('');
  }

  function update(entry: Entry, details: CourseLibraryDetails) {
    onUpdateCourse(entry.record.id, details);
    const title = details.title ?? entry.title;
    if (details.archived === true) setNotice(entry.title + ' archived. Find it under Archived.');
    else if (details.archived === false) setNotice(entry.title + ' restored.');
    else if (details.collection !== undefined) setNotice(title + ' moved to ' + (details.collection || 'Unfiled courses') + '.');
    else setNotice(title + ' updated.');
    if (details.archived !== undefined || details.collection !== undefined) headingRef.current?.focus();
  }

  function endDrag() {
    setDraggedId(null);
    setDropTarget(null);
  }

  function renderFolder(name: string) {
    const selected = name === activeFolder && (Boolean(activeFolder) || !searching);
    const canDrop = draggedEntry && !draggedEntry.record.archived && draggedEntry.collection !== name;
    const highlighting = canDrop && dropTarget === name;
    const Icon = !name ? Inbox : selected ? FolderOpen : Folder;
    const appearance = highlighting ? 'border-accent bg-accent-soft text-accent-text'
      : selected ? 'border-accent/50 bg-accent-soft text-accent-text'
      : canDrop ? 'border-dashed border-accent/50 bg-surface text-fg-2'
      : 'border-line bg-surface text-fg-2 hover:bg-raised hover:text-fg';
    const label = name || 'Unfiled courses';
    return (
      <button key={name} type="button" aria-pressed={selected} aria-label={name ? 'Open folder ' + name : undefined}
        title={label} onClick={() => openFolder(name)}
        className={'inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm font-medium ' + appearance}
        onDragOver={canDrop ? (event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setDropTarget(name);
        } : undefined}
        onDragLeave={canDrop ? (event) => {
          if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
            setDropTarget((current) => current === name ? null : current);
          }
        } : undefined}
        onDrop={canDrop ? (event) => {
          event.preventDefault();
          if (event.dataTransfer.getData(COURSE_DRAG_TYPE) === draggedEntry.record.id) update(draggedEntry, { collection: name });
          endDrag();
        } : undefined}>
        <Icon aria-hidden="true" size={16} className="pointer-events-none shrink-0" />
        <span className="pointer-events-none min-w-0 [overflow-wrap:anywhere]">{label}</span>
      </button>
    );
  }

  function renderCard(entry: Entry) {
    return (
      <CourseCard key={entry.record.id} entry={entry} active={entry.record.id === activeCourseId} folders={folders}
        today={today} readCoverage={readCoverage} onViewPlan={onViewPlan ? () => onViewPlan(entry.record.id) : undefined}
        onOpen={() => onOpenCourse(entry.record.id)} onUpdate={(details) => update(entry, details)}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(COURSE_DRAG_TYPE, entry.record.id);
          setDraggedId(entry.record.id);
        }} onDragEnd={endDrag} />
    );
  }

  function renderImport(job: CourseImportJob) {
    return (
      <ImportCard key={job.id} job={job} onOpen={() => onOpenImport(job.id)} onDismiss={onDismissImport ? () => {
        onDismissImport(job.id);
        setNotice('Dismissed import for ' + courseImportTitle(job) + '.');
        headingRef.current?.focus();
      } : undefined} />
    );
  }

  const cardsFor = (status: Status) => active.filter((entry) => entry.status === status).sort(sortEntries).map(renderCard);
  const sections = [
    { key: 'in-progress', title: 'In progress', cards: cardsFor('in-progress') },
    { key: 'building', title: 'Building', cards: building.map(renderImport) },
    { key: 'attention', title: 'Needs attention', cards: needsAttention.map(renderImport) },
    { key: 'not-started', title: 'Ready to start', cards: cardsFor('not-started') },
    { key: 'finished', title: 'Finished', cards: cardsFor('finished') }
  ].filter((section) => section.cards.length > 0).map((section) => ({ ...section, count: section.cards.length }));

  const summary = hasAnything
    ? plural(allActive.length, 'course') + (inProgressCount > 0 ? ' · ' + String(inProgressCount) + ' in progress' : '')
    : '';
  const addButton = <button type="button" className={BTN_PRIMARY_TOUCH} onClick={() => {
    openFolder('');
    onAddCourse();
  }}>
    <Plus aria-hidden="true" size={16} />Add course
  </button>;

  let emptyState: ReactNode = null;
  if (sections.length === 0) {
    if (searching) {
      if (archived.length === 0) emptyState = <EmptyState title="Nothing found" description={'No courses match “' + query.trim() + '”.'}
        actions={<button type="button" className={BTN_SECONDARY_TOUCH} onClick={() => {
          setQuery('');
          searchRef.current?.focus();
        }}>Clear search</button>} />;
    } else if (activeFolder) {
      emptyState = archived.length > 0
        ? <EmptyState title="No active courses in this folder" description="Restore a course from Archived to study it again." />
        : <EmptyState title="This folder is empty" description="Open Manage on a course and choose Move to folder." />;
    } else if (allActive.length > 0) {
      emptyState = <EmptyState title="No unfiled courses" description="Open a folder to see its courses." />;
    } else if (hasAnything) {
      emptyState = <EmptyState title="No active courses" description="Restore a course from Archived, or add a new one." />;
    } else if (!beforeCourses) {
      emptyState = <EmptyState title="Build your first course"
        description="Paste a YouTube video or playlist link. FocusReels turns it into modules and short lessons, then saves your place."
        actions={addButton} />;
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 ref={headingRef} tabIndex={-1} className="text-3xl font-semibold tracking-tight text-fg">Course library</h2>
          {summary ? <p className="text-sm text-fg-3">{summary}</p> : null}
        </div>
        {hasAnything || activeFolder ? addButton : null}
      </header>
      <p role="status" className={notice ? 'rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent-text [overflow-wrap:anywhere]' : 'sr-only'}>{notice}</p>
      {beforeCourses}

      {hasAnything ? (
        <div className="min-w-0 sm:max-w-md">
          <label htmlFor={searchId} className={FIELD_LABEL}>Search courses</label>
          <div className="relative">
            <Search aria-hidden="true" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
            <input id={searchId} ref={searchRef} type="search" className={FIELD_TOUCH + ' pl-9'} value={query}
              placeholder={activeFolder ? 'Title in this folder' : 'Title or folder'} onChange={(event) => setQuery(event.target.value)} />
          </div>
        </div>
      ) : null}

      {folders.length > 0 || onCreateFolder ? (
        <section aria-labelledby={foldersId} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id={foldersId} className="text-sm font-semibold text-fg">Folders</h3>
            {onCreateFolder ? <NewFolderForm names={folders} onCreate={(name) => {
              onCreateFolder(name);
              openFolder(name);
              setNotice('Created folder ' + name + '.');
            }} /> : null}
          </div>
          {folders.length > 0 ? (
            <nav aria-label="Course folders" className="flex flex-wrap gap-2">
              {renderFolder('')}
              {folders.map(renderFolder)}
            </nav>
          ) : null}
        </section>
      ) : null}

      {emptyState}
      {sections.map(({ key, title, count, cards }) => (
        <Section key={key} title={title} count={count}>{cards}</Section>
      ))}

      {archived.length > 0 ? (
        <details className="group rounded-xl border border-line bg-surface/60">
          <summary className={'flex ' + TOUCH + ' cursor-pointer list-none items-center justify-between gap-2 px-4 text-sm font-semibold text-fg-2 [&::-webkit-details-marker]:hidden'}>
            <span>{'Archived (' + String(archived.length) + ')'}</span>
            <ChevronDown aria-hidden="true" size={16} className="group-open:rotate-180" />
          </summary>
          <ul className="divide-y divide-line border-t border-line">
            {archived.map((entry) => (
              <li key={entry.record.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
                <div className="min-w-0 grow basis-48">
                  <p className="break-words text-sm font-medium text-fg">{entry.title}</p>
                  <p className="text-xs text-fg-3">{progressLabel(entry)}</p>
                </div>
                <button type="button" className={BTN_SECONDARY_TOUCH} aria-label={'Restore ' + entry.title}
                  onClick={() => update(entry, { archived: false })}>
                  <ArchiveRestore aria-hidden="true" size={16} />Restore
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
