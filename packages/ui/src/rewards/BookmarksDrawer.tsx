import { useId, useState, type FormEvent } from 'react';
import { formatTimestamp, type ReelSegment, type StepBookmark } from '@focusreels/core';

export interface BookmarksDrawerProps {
  bookmarks: StepBookmark[];
  activeReel?: ReelSegment | null;
  currentTimeSec?: number;
  onAddBookmark: (note: string) => void;
  onJumpToBookmark: (bookmark: StepBookmark) => void;
  onDeleteBookmark: (bookmarkId: string) => void;
}

function sortByTime(bookmarks: StepBookmark[]): StepBookmark[] {
  return [...bookmarks].sort(
    (a, b) => a.timestampSec - b.timestampSec || a.createdAtIso.localeCompare(b.createdAtIso)
  );
}

/** Saves, lists, jumps to, and deletes step bookmarks. */
export function BookmarksDrawer({
  bookmarks,
  activeReel = null,
  currentTimeSec = 0,
  onAddBookmark,
  onJumpToBookmark,
  onDeleteBookmark
}: BookmarksDrawerProps) {
  const noteId = useId();
  const defaultNote = activeReel?.summary ?? '';

  // Prefill the note from the active reel. Reset it when the reel changes.
  const activeReelId = activeReel?.id ?? null;
  const [note, setNote] = useState(defaultNote);
  const [noteReelId, setNoteReelId] = useState(activeReelId);
  if (activeReelId !== noteReelId) {
    setNoteReelId(activeReelId);
    setNote(defaultNote);
  }

  const sorted = sortByTime(bookmarks);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeReel) {
      return;
    }
    onAddBookmark(note.trim());
    setNote(defaultNote);
  }

  return (
    <section aria-label="Step bookmarks" className="space-y-4 rounded-xl bg-zinc-900 p-4 text-zinc-100">
      <form onSubmit={handleSubmit} className="space-y-3">
        <h2 className="text-sm font-semibold">Bookmark this step</h2>
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <span className="truncate text-zinc-300">
            {activeReel ? activeReel.title : 'No active step'}
          </span>
          <span className="flex shrink-0 gap-1 text-xs text-zinc-400">
            <span>Saves at</span>
            <span className="tabular-nums text-zinc-200">{formatTimestamp(currentTimeSec)}</span>
          </span>
        </div>
        <label htmlFor={noteId} className="block text-xs text-zinc-400">
          Note
        </label>
        <textarea
          id={noteId}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={2}
          className="w-full rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-100 outline-none focus:ring-1 focus:ring-zinc-500"
        />
        <button
          type="submit"
          disabled={!activeReel}
          className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Save Step
        </button>
      </form>

      <div className="space-y-2">
        <h2 className="text-sm font-semibold">{`Saved steps (${sorted.length})`}</h2>
        {sorted.length === 0 ? (
          <p className="text-sm text-zinc-400">No saved steps yet.</p>
        ) : (
          <ul className="space-y-2">
            {sorted.map((bookmark) => (
              <li key={bookmark.id} className="rounded-lg bg-zinc-800 p-2">
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    aria-label={`Jump to ${bookmark.title} at ${formatTimestamp(bookmark.timestampSec)}`}
                    onClick={() => onJumpToBookmark(bookmark)}
                    className="flex min-w-0 flex-1 items-baseline gap-2 text-left text-sm hover:text-emerald-300"
                  >
                    <span className="shrink-0 tabular-nums text-zinc-400">
                      {formatTimestamp(bookmark.timestampSec)}
                    </span>
                    <span className="truncate">{bookmark.title}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete bookmark ${bookmark.title}`}
                    onClick={() => onDeleteBookmark(bookmark.id)}
                    className="shrink-0 rounded px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-700 hover:text-red-300"
                  >
                    Delete
                  </button>
                </div>
                {bookmark.note ? (
                  <p className="mt-1 whitespace-pre-wrap text-xs text-zinc-400">{bookmark.note}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
