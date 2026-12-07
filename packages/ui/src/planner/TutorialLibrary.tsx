import { useId, useState } from 'react';
import { getTutorialProgressStats, type TutorialRecord } from '@focusreels/core';
import { Trash2 } from 'lucide-react';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY } from '../primitives/controls.js';
import { EmptyState } from '../primitives/EmptyState.js';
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
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const { metadata } = tutorial;
  const stats = getTutorialProgressStats(tutorial);
  const resumeNumber = clampReelIndex(tutorial.currentReelIndex, tutorial.reels.length) + 1;

  return (
    <article
      aria-labelledby={`${baseId}-title`}
      className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface text-fg transition-colors duration-150 hover:border-line-strong"
    >
      <div className="relative aspect-video bg-sunken">
        <img
          src={metadata.thumbnailUrl}
          alt=""
          loading="lazy"
          className="h-full w-full object-cover"
        />
        {isActive ? (
          <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-overlay px-2.5 py-0.5 text-xs font-medium text-accent-text backdrop-blur-md">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
            Now playing
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="min-w-0 space-y-0.5">
          <h3 id={`${baseId}-title`} className="line-clamp-2 text-base font-semibold tracking-tight text-fg">
            {metadata.title}
          </h3>
          {metadata.channelTitle ? (
            <p className="truncate text-xs text-fg-3">{metadata.channelTitle}</p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs tabular-nums text-fg-3">
            <span className="font-medium text-fg-2">{`${stats.percent}% complete`}</span>
            <span>{`${stats.completedCount} of ${pluralize(stats.totalCount, 'reel')}`}</span>
          </div>
          <div
            role="progressbar"
            aria-label={`${metadata.title} progress`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={stats.percent}
            className="h-1 overflow-hidden rounded-full bg-raised"
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-[360ms] ease-calm"
              style={{ width: `${stats.percent}%` }}
            />
          </div>
          <p className="text-xs tabular-nums text-fg-3">{`${formatDuration(stats.remainingSec)} left`}</p>
        </div>

        <div className="mt-auto flex items-center gap-2 pt-1">
          {confirmingDelete ? (
            <>
              <button
                type="button"
                aria-label={`Confirm delete ${metadata.title}`}
                onClick={() => onDelete(metadata.videoId)}
                className={`${BTN_DANGER} flex-1`}
              >
                Confirm delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                className={BTN_SECONDARY}
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onSelect(metadata.videoId)}
                className={`${BTN_PRIMARY} flex-1`}
              >
                {`Resume Reel #${resumeNumber}`}
              </button>
              <button
                type="button"
                aria-label={`Delete ${metadata.title}`}
                onClick={() => setConfirmingDelete(true)}
                className={`${BTN_SECONDARY} px-2.5 text-fg-3 hover:text-tone-alert`}
              >
                <Trash2 aria-hidden="true" className="size-4" />
              </button>
            </>
          )}
        </div>
      </div>
    </article>
  );
}

/** Shows saved tutorials as a responsive card grid, with progress, resume, and inline delete confirmation. */
export function TutorialLibrary({
  tutorials,
  activeVideoId,
  onSelectTutorial,
  onDeleteTutorial
}: TutorialLibraryProps) {
  const headingId = useId();

  if (tutorials.length === 0) {
    return (
      <EmptyState
        title="No tutorials yet"
        description="Paste a YouTube link above. FocusReels splits the video into short reels so you can study a few at a time."
      />
    );
  }

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id={headingId} className="text-base font-semibold tracking-tight text-fg">
          Your tutorials
        </h2>
        <span className="text-xs tabular-nums text-fg-3">{pluralize(tutorials.length, 'tutorial')}</span>
      </div>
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
