import { useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Archive, ArchiveRestore, BookOpen, Check, ChevronDown, Loader, Plus, Search } from 'lucide-react';
import { getCourseProgress, localDateIso, type CourseImportJob, type CourseRecord, type TimeRange } from '@focusreels/core';
import { BTN_PRIMARY, BTN_SECONDARY, EmptyState, FIELD, FIELD_LABEL } from '@focusreels/ui';
import { shortDate, videoMinutes } from './format.js';
import { CourseMeter } from './outline.js';

/** A blank collection clears the collection. */
export type CourseLibraryDetails = Partial<Pick<CourseRecord, 'title' | 'collection' | 'archived'>>;

export interface CourseLibraryProps {
  records: CourseRecord[];
  activeCourseId: string | null;
  readCoverage: (videoId: string) => TimeRange[];
  imports: CourseImportJob[];
  onOpenCourse: (id: string) => void;
  onOpenImport: (id: string) => void;
  onAddCourse: () => void;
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
}

const TOUCH = 'min-h-11';
const FIELD_TOUCH = FIELD + ' ' + TOUCH;
const BTN_PRIMARY_TOUCH = BTN_PRIMARY + ' ' + TOUCH;
const BTN_SECONDARY_TOUCH = BTN_SECONDARY + ' ' + TOUCH;

function plural(count: number, noun: string) {
  return String(count) + ' ' + noun + (count === 1 ? '' : 's');
}

function toEntry(record: CourseRecord, readCoverage: CourseLibraryProps['readCoverage']): Entry {
  const progress = getCourseProgress(record.outline, readCoverage);
  const started = record.lastStudiedAtIso || progress.remainingSec < progress.totalSec || progress.completedLessonIds.length > 0;
  const finished = progress.totalModules > 0 && progress.nextLesson === null;
  return {
    record,
    title: record.title?.trim() || record.outline.title,
    collection: record.collection?.trim() ?? '',
    status: finished ? 'finished' : started ? 'in-progress' : 'not-started',
    moduleCount: record.outline.modules.length,
    lessonCount: record.outline.modules.reduce((total, module) => total + module.lessons.length, 0),
    progress
  };
}

function progressLabel({ status, progress }: Entry) {
  const modules = String(progress.completedModules) + ' of ' + String(progress.totalModules) + ' modules';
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

function ManageForm({ entry, collections, onSave, onArchive }: {
  entry: Entry;
  collections: string[];
  onSave: (details: CourseLibraryDetails) => void;
  onArchive: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(entry.title);
  const [collection, setCollection] = useState(entry.collection);
  const [error, setError] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const nextName = name.trim();
    const nextCollection = collection.trim();
    if (!nextName) {
      setError('Enter a course name.');
      return;
    }
    setError('');
    setName(nextName);
    setCollection(nextCollection);
    const details: CourseLibraryDetails = {};
    if (nextName !== entry.title) details.title = nextName;
    if (nextCollection !== entry.collection) details.collection = nextCollection;
    if (Object.keys(details).length > 0) onSave(details);
  }

  return (
    <form className="space-y-3 border-t border-line px-3 py-3" onSubmit={submit} noValidate>
      <div>
        <label htmlFor={id + '-name'} className={FIELD_LABEL}>Course name</label>
        <input id={id + '-name'} className={FIELD_TOUCH} value={name} maxLength={160} aria-invalid={error ? true : undefined}
          aria-describedby={error ? id + '-error' : undefined} onChange={(event) => setName(event.target.value)} />
        {error ? <p id={id + '-error'} role="alert" className="mt-1 text-xs font-medium text-tone-alert">{error}</p> : null}
      </div>
      <div>
        <label htmlFor={id + '-collection'} className={FIELD_LABEL}>Collection name</label>
        <input id={id + '-collection'} className={FIELD_TOUCH} value={collection} maxLength={48} list={id + '-collections'}
          placeholder="Optional, for example Data" onChange={(event) => setCollection(event.target.value)} />
        <datalist id={id + '-collections'}>{collections.map((item) => <option key={item} value={item} />)}</datalist>
      </div>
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

function CourseCard({ entry, active, collections, onOpen, onUpdate }: {
  entry: Entry;
  active: boolean;
  collections: string[];
  onOpen: () => void;
  onUpdate: (details: CourseLibraryDetails) => void;
}) {
  const titleId = useId();
  const { record, title, status, progress } = entry;
  const finished = status === 'finished';
  const verb = finished ? 'Review' : status === 'in-progress' ? 'Continue' : 'Start';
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
            <img src={cover} alt="" width={64} height={44} loading="lazy" onError={() => setCoverFailed(true)}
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
        </div>
        {active || entry.collection || record.lastStudiedAtIso ? (
          <div className="flex flex-wrap gap-1.5 text-xs">
            {active ? <span className="rounded-full bg-accent-soft px-2 py-0.5 font-medium text-accent-text">Current course</span> : null}
            {entry.collection ? <span className="rounded-full border border-line px-2 py-0.5 text-fg-2">{entry.collection}</span> : null}
            {record.lastStudiedAtIso ? <span className="py-0.5 text-fg-3">{'Studied ' + shortDate(localDateIso(new Date(record.lastStudiedAtIso)))}</span> : null}
          </div>
        ) : null}
        <div>
          <p className="text-sm text-fg-2">{progressLabel(entry)}</p>
          <CourseMeter label={title + ' progress'} max={progress.totalSec} value={progress.totalSec - progress.remainingSec} />
        </div>
        {progress.nextLesson ? <p className="break-words text-sm text-fg-3">Next · {progress.nextLesson.title}</p> : null}
        <button type="button" aria-label={verb + ' ' + title} className={(finished ? BTN_SECONDARY : BTN_PRIMARY) + ' ' + TOUCH + ' mt-auto w-full'}
          onClick={onOpen}>
          {verb}
        </button>
      </div>
      <details className="group border-t border-line">
        <summary className={'flex ' + TOUCH + ' cursor-pointer list-none items-center justify-between gap-2 rounded-b-xl px-4 text-sm text-fg-3 hover:text-fg [&::-webkit-details-marker]:hidden'}>
          <span>Manage<span className="sr-only">{' ' + title}</span></span>
          <ChevronDown aria-hidden="true" size={16} className="group-open:rotate-180" />
        </summary>
        <ManageForm entry={entry} collections={collections} onSave={onUpdate}
          onArchive={() => onUpdate({ archived: true })} />
      </details>
    </article>
  );
}

function importTitle(job: CourseImportJob) {
  return job.outline?.title ?? 'Course import';
}

function ImportCard({ job, onOpen }: { job: CourseImportJob; onOpen: () => void }) {
  const titleId = useId();
  const title = importTitle(job);
  const failed = job.status === 'failed';
  const ready = job.status === 'ready';
  const action = ready ? 'Set up course' : failed ? 'Fix import' : 'View progress';
  const note = job.status === 'paused' ? 'Paused' : failed ? 'Needs attention' : ready ? 'Ready' : 'Working';
  return (
    <article aria-labelledby={titleId} className={'flex min-w-0 flex-col gap-3 rounded-xl border bg-surface p-4 '
      + (failed ? 'border-tone-alert/40' : 'border-line')}>
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-raised text-fg-2">
          <Loader size={18} className={failed || ready || job.status === 'paused' ? '' : 'motion-safe:animate-spin'} />
        </span>
        <div className="min-w-0">
          <h4 id={titleId} className="break-words text-base font-semibold leading-snug text-fg">{title}</h4>
          <p className={'text-xs ' + (failed ? 'text-tone-alert' : 'text-fg-3')}>{note}</p>
        </div>
      </div>
      <div>
        <p className="text-sm text-fg-2">{job.stage}</p>
        {job.total > 0 ? (
          <>
            <p className="text-xs text-fg-3">{String(job.processed) + ' of ' + String(job.total) + ' videos read'}</p>
            <CourseMeter label={title + ' import progress'} max={job.total} value={job.processed} />
          </>
        ) : null}
        {job.message ? <p className="mt-1 text-xs text-fg-3">{job.message}</p> : null}
      </div>
      <button type="button" aria-label={'Open import ' + title + ' (' + job.stage + ')'}
        className={BTN_SECONDARY_TOUCH + ' mt-auto w-full'} onClick={onOpen}>
        {action}
      </button>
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

export function CourseLibrary({
  records, activeCourseId, readCoverage, imports, onOpenCourse, onOpenImport, onAddCourse, onUpdateCourse, beforeCourses
}: CourseLibraryProps) {
  const [query, setQuery] = useState('');
  const [collectionFilter, setCollectionFilter] = useState('');
  const [notice, setNotice] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const searchId = useId();
  const collectionId = useId();

  const entries = useMemo(
    () => records.map((record) => toEntry(record, readCoverage)),
    [records, readCoverage]
  );
  const collections = useMemo(
    () => [...new Set(entries.map((entry) => entry.collection).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [entries]
  );
  const showCollections = collections.length > 1 || (collections.length === 1 && entries.some((entry) => !entry.collection));
  const activeCollection = showCollections && collections.includes(collectionFilter) ? collectionFilter : '';

  const recordIds = new Set(records.map((record) => record.id));
  const filtering = query.trim() !== '' || activeCollection !== '';
  const visible = entries.filter((entry) => (!activeCollection || entry.collection === activeCollection)
    && matches(query, entry.title, entry.record.outline.title, entry.collection));
  const building = imports.filter((job) => !recordIds.has(job.id) && !activeCollection
    && matches(query, importTitle(job), job.stage));
  const active = visible.filter((entry) => !entry.record.archived);
  const archived = visible.filter((entry) => entry.record.archived);
  const hasAnything = records.length > 0 || imports.some((job) => !recordIds.has(job.id));
  const hasAnyActive = entries.some((entry) => !entry.record.archived) || imports.some((job) => !recordIds.has(job.id));
  const inProgressCount = entries.filter((entry) => !entry.record.archived && entry.status === 'in-progress').length;
  const sortEntries = byRecency(activeCourseId);

  function update(entry: Entry, details: CourseLibraryDetails) {
    onUpdateCourse(entry.record.id, details);
    if (details.archived === true) setNotice(entry.title + ' archived. Find it under Archived.');
    else if (details.archived === false) setNotice(entry.title + ' restored.');
    else setNotice((details.title ?? entry.title) + ' updated.');
    if (details.archived !== undefined) headingRef.current?.focus();
  }

  function renderCard(entry: Entry) {
    return (
      <CourseCard key={entry.record.id} entry={entry} active={entry.record.id === activeCourseId} collections={collections}
        onOpen={() => onOpenCourse(entry.record.id)} onUpdate={(details) => update(entry, details)} />
    );
  }

  const cardsFor = (status: Status) => active.filter((entry) => entry.status === status).sort(sortEntries).map(renderCard);
  const sections = [
    { key: 'in-progress', title: 'In progress', cards: cardsFor('in-progress') },
    { key: 'building', title: 'Building',
      cards: building.map((job) => <ImportCard key={job.id} job={job} onOpen={() => onOpenImport(job.id)} />) },
    { key: 'not-started', title: 'Not started', cards: cardsFor('not-started') },
    { key: 'finished', title: 'Finished', cards: cardsFor('finished') }
  ].filter((section) => section.cards.length > 0).map((section) => ({ ...section, count: section.cards.length }));

  const summary = hasAnything
    ? plural(entries.filter((entry) => !entry.record.archived).length, 'course')
      + (inProgressCount > 0 ? ' · ' + String(inProgressCount) + ' in progress' : '')
    : '';

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 ref={headingRef} tabIndex={-1} className="text-3xl font-semibold tracking-tight text-fg">Course library</h2>
          {summary ? <p className="text-sm text-fg-3">{summary}</p> : null}
        </div>
        {hasAnything ? <button type="button" className={BTN_PRIMARY_TOUCH} onClick={onAddCourse}>
          <Plus aria-hidden="true" size={16} />Add course
        </button> : null}
      </header>
      <p role="status" className={notice ? 'rounded-lg bg-accent-soft px-3 py-2 text-sm text-accent-text' : 'sr-only'}>{notice}</p>
      {beforeCourses}

      {!hasAnything ? beforeCourses ? null : (
        <EmptyState
          title="Build your first course"
          description="Paste a YouTube video or playlist link. FocusReels turns it into modules and short lessons, then saves your place."
          actions={<button type="button" className={BTN_PRIMARY_TOUCH} onClick={onAddCourse}><Plus aria-hidden="true" size={16} />Add course</button>}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-48 grow sm:max-w-md">
              <label htmlFor={searchId} className={FIELD_LABEL}>Search courses</label>
              <div className="relative">
                <Search aria-hidden="true" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
                <input id={searchId} type="search" className={FIELD_TOUCH + ' pl-9'} value={query}
                  placeholder="Title or collection" onChange={(event) => setQuery(event.target.value)} />
              </div>
            </div>
            {showCollections ? (
              <div className="min-w-40">
                <label htmlFor={collectionId} className={FIELD_LABEL}>Collection</label>
                <select id={collectionId} className={FIELD_TOUCH} value={activeCollection}
                  onChange={(event) => setCollectionFilter(event.target.value)}>
                  <option value="">All collections</option>
                  {collections.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </div>
            ) : null}
          </div>

          {active.length === 0 && building.length === 0 && archived.length === 0 && filtering ? (
            <EmptyState
              title="Nothing found"
              description={query.trim() ? 'No courses match “' + query.trim() + '”.' : 'No courses in this collection.'}
              actions={<button type="button" className={BTN_SECONDARY_TOUCH}
                onClick={() => { setQuery(''); setCollectionFilter(''); }}>Clear filters</button>}
            />
          ) : null}

          {!hasAnyActive && !filtering ? (
            <EmptyState
              title="No active courses"
              description="Restore a course from Archived, or add a new one."
              actions={<button type="button" className={BTN_PRIMARY_TOUCH} onClick={onAddCourse}><Plus aria-hidden="true" size={16} />Add course</button>}
            />
          ) : null}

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
        </>
      )}
    </div>
  );
}
