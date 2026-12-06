import { useId } from 'react';
import { getTutorialProgressStats, type TutorialRecord } from '@focusreels/core';
import { Trash2 } from 'lucide-react';
import { formatDuration, pluralize } from './format.js';

export interface TutorialLibraryProps {
  tutorials: TutorialRecord[];
  activeVideoId: string | null;
  onSelectTutorial: (videoId: string) => void;
  onDeleteTutorial: (videoId: string) => void;
}

/** Returns a valid 0-based reel index, or 0 when the tutorial has no reels. */
function clampReelIndex(index: number, reelCount: number): number {
  if (reelCount <= 0 || !Number.isFinite(index)) {
    return 0;
  }
  return Math.min(Math.max(0, Math.trunc(index)), reelCount - 1);
}

interface TutorialCardProps {
  tutorial: TutorialRecord;
  isActive: boolean;
  onSelect: (videoId: string) => void;
  onDelete: (videoId: string) => void;
}

function TutorialCard({ tutorial, isActive, onSelect, onDelete }: TutorialCardProps) {
  const baseId = useId();
  const { metadata } = tutorial;
  const stats = getTutorialProgressStats(tutorial);
  const resumeNumber = clampReelIndex(tutorial.currentReelIndex, tutorial.reels.length) + 1;

  return (
    <article
      aria-labelledby={`${baseId}-title`}
      className="flex h-full flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 text-zinc-100"
    >
      <div className="relative aspect-video bg-zinc-800">
        <img
          src={metadata.thumbnailUrl}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover"
        />
        {isActive ? (
          <span className="absolute left-2 top-2 rounded-full bg-sky-500 px-2 py-0.5 text-xs font-semibold text-zinc-950">
            Now playing
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="min-w-0">
          <h3 id={`${baseId}-title`} className="line-clamp-2 text-base font-semibold text-zinc-100">
            {metadata.title}
          </h3>
          {metadata.channelTitle ? (
            <p className="truncate text-xs text-zinc-400">{metadata.channelTitle}</p>
          ) : null}
        </div>

        <div>
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>{`${stats.percent}% complete`}</span>
            <span>{`${stats.completedCount} of ${pluralize(stats.totalCount, 'reel')}`}</span>
          </div>
          <div
            role="progressbar"
            aria-label={`${metadata.title} progress`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={stats.percent}
            className="mt-1 h-2 overflow-hidden rounded-full bg-zinc-800"
          >
            <div className="h-full rounded-full bg-emerald-400" style={{ width: `${stats.percent}%` }} />
          </div>
          <p className="mt-1 text-xs text-zinc-400">{`${formatDuration(stats.remainingSec)} left`}</p>
        </div>

        <div className="mt-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => onSelect(metadata.videoId)}
            className="flex-1 rounded-lg bg-sky-500 px-3 py-2 text-sm font-semibold text-zinc-950 hover:bg-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
          >
            {`Resume Reel #${resumeNumber}`}
          </button>
          <button
            type="button"
            aria-label={`Delete ${metadata.title}`}
            onClick={() => onDelete(metadata.videoId)}
            className="rounded-lg border border-zinc-700 p-2 text-zinc-300 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <Trash2 aria-hidden="true" size={16} />
          </button>
        </div>
      </div>
    </article>
  );
}

/** Shows saved tutorials as a responsive card grid, with progress and quick resume. */
export function TutorialLibrary({
  tutorials,
  activeVideoId,
  onSelectTutorial,
  onDeleteTutorial
}: TutorialLibraryProps) {
  const headingId = useId();

  if (tutorials.length === 0) {
    return (
      <section
        aria-labelledby={headingId}
        className="rounded-2xl border border-dashed border-zinc-700 bg-zinc-900/60 p-8 text-center text-zinc-100"
      >
        <h2 id={headingId} className="text-lg font-semibold">
          No tutorials yet
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">
          Paste a YouTube link in the import form. The video becomes short reels, and you can study
          a few reels at a time.
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} className="text-lg font-semibold text-zinc-100">
        Your tutorials
      </h2>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {tutorials.map((tutorial) => (
          <li key={tutorial.metadata.videoId} className="min-w-0">
            <TutorialCard
              tutorial={tutorial}
              isActive={tutorial.metadata.videoId === activeVideoId}
              onSelect={onSelectTutorial}
              onDelete={onDeleteTutorial}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
