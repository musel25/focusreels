import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { formatTimestamp, type ReelSegment, type StepBookmark } from '@focusreels/core';
import {
  BTN_DANGER,
  BTN_GHOST,
  BTN_PRIMARY,
  BTN_SECONDARY,
  FIELD_LABEL,
  SCRIM,
  TACTILE_PRESS
} from '../primitives/controls.js';
import { useDialog } from '../primitives/useDialog.js';

export interface BookmarksDrawerProps {
  bookmarks: StepBookmark[];
  activeReel?: ReelSegment | null;
  currentTimeSec?: number;
  onAddBookmark: (note: string) => void;
  onJumpToBookmark: (bookmark: StepBookmark) => void;
  onDeleteBookmark: (bookmarkId: string) => void;
}

export interface BookmarksDialogProps extends BookmarksDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

const SAVED_FEEDBACK_MS = 900;

function sortByTime(bookmarks: StepBookmark[]): StepBookmark[] {
  return [...bookmarks].sort(
    (a, b) => a.timestampSec - b.timestampSec || a.createdAtIso.localeCompare(b.createdAtIso)
  );
}

/** Saves, lists, jumps to, and deletes step bookmarks with inline delete confirmation. */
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
  const [justSaved, setJustSaved] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement | null>(null);
  const deleteTriggerRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const listHeadingRef = useRef<HTMLHeadingElement | null>(null);

  if (activeReelId !== noteReelId) {
    setNoteReelId(activeReelId);
    setNote(defaultNote);
  }

  useEffect(() => {
    if (confirmingId !== null) {
      cancelDeleteRef.current?.focus();
    }
  }, [confirmingId]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        clearTimeout(savedTimerRef.current);
      }
    };
  }, []);

  const sorted = sortByTime(bookmarks);
  const hasUnsavedNoteDraft = note.trim() !== defaultNote.trim();

  function cancelConfirm(bookmarkId: string): void {
    setConfirmingId(null);
    requestAnimationFrame(() => {
      deleteTriggerRefs.current.get(bookmarkId)?.focus();
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeReel) {
      return;
    }
    onAddBookmark(note.trim());
    setNote(defaultNote);
    setJustSaved(true);
    if (savedTimerRef.current !== null) {
      clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = setTimeout(() => {
      setJustSaved(false);
      savedTimerRef.current = null;
    }, SAVED_FEEDBACK_MS);
  }

  return (
    <section aria-label="Step bookmarks" className="space-y-5 rounded-xl border border-line bg-surface p-4 text-fg">
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-fg">Bookmark this step</h2>
          <span className="flex shrink-0 gap-1 text-xs text-fg-3">
            <span>Saves at</span>
            <span className="font-medium tabular-nums text-fg-2">{formatTimestamp(currentTimeSec)}</span>
          </span>
        </div>
        <p className="truncate text-sm text-fg-2">{activeReel ? activeReel.title : 'No active step'}</p>
        <div>
          <label htmlFor={noteId} className={FIELD_LABEL}>
            Note
          </label>
          <textarea
            id={noteId}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && hasUnsavedNoteDraft) {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            rows={2}
            className="w-full rounded-lg border border-field bg-sunken px-3 py-2 text-sm text-fg caret-accent-text placeholder:text-fg-3 transition-colors duration-150"
          />
        </div>
        <div className="flex items-center gap-3">
          <button type="submit" disabled={!activeReel} className={BTN_PRIMARY}>
            Save Step
          </button>
          <span role="status" aria-live="polite" className="text-xs font-medium text-accent-text">
            {justSaved ? 'Saved' : ''}
          </span>
        </div>
      </form>

      <div className="space-y-2 border-t border-line pt-4">
        <h2 ref={listHeadingRef} tabIndex={-1} className="text-sm font-semibold text-fg outline-none">
          {`Saved steps (${sorted.length})`}
        </h2>
        {sorted.length === 0 ? (
          <p className="text-sm text-fg-3">No saved steps yet.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-sunken/60">
            {sorted.map((bookmark) => {
              const isConfirming = confirmingId === bookmark.id;
              return (
                <li
                  key={bookmark.id}
                  className="p-2.5"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && isConfirming) {
                      event.preventDefault();
                      cancelConfirm(bookmark.id);
                    }
                  }}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      aria-label={`Jump to ${bookmark.title} at ${formatTimestamp(bookmark.timestampSec)}`}
                      onClick={() => onJumpToBookmark(bookmark)}
                      className="flex min-w-0 flex-1 items-baseline gap-2.5 rounded-md text-left text-sm text-fg transition-colors duration-150 hover:text-accent-text"
                    >
                      <span className="shrink-0 text-xs font-medium tabular-nums text-fg-3">
                        {formatTimestamp(bookmark.timestampSec)}
                      </span>
                      <span className="truncate font-medium">{bookmark.title}</span>
                    </button>
                    {isConfirming ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Confirm delete bookmark ${bookmark.title}`}
                          onClick={() => {
                            setConfirmingId(null);
                            onDeleteBookmark(bookmark.id);
                            listHeadingRef.current?.focus();
                          }}
                          className={`${BTN_DANGER} h-7 px-2 text-xs`}
                        >
                          Confirm
                        </button>
                        <button
                          ref={cancelDeleteRef}
                          type="button"
                          onClick={() => cancelConfirm(bookmark.id)}
                          className={`${BTN_SECONDARY} h-7 px-2 text-xs`}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        ref={(node) => {
                          if (node) {
                            deleteTriggerRefs.current.set(bookmark.id, node);
                          } else {
                            deleteTriggerRefs.current.delete(bookmark.id);
                          }
                        }}
                        type="button"
                        aria-label={`Delete bookmark ${bookmark.title}`}
                        onClick={() => setConfirmingId(bookmark.id)}
                        className={`shrink-0 rounded-md px-2 py-1 text-xs font-medium text-fg-3 hover:bg-raised hover:text-tone-alert focus-visible:text-tone-alert ${TACTILE_PRESS}`}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                  {bookmark.note ? (
                    <p className="mt-1 whitespace-pre-wrap pl-11 text-xs leading-relaxed text-fg-3">
                      {bookmark.note}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Accessible slide-over dialog (bottom sheet on mobile, right sheet on desktop) hosting `BookmarksDrawer`. */
export function BookmarksDialog({ isOpen, onClose, ...drawerProps }: BookmarksDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialog({ isOpen, onClose, dialogRef });

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className={`${SCRIM} flex items-end justify-end sm:items-stretch`}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Saved bookmarks"
        tabIndex={-1}
        className="flex max-h-[85dvh] w-full flex-col gap-3 overflow-y-auto rounded-t-xl border-t border-line bg-overlay p-4 text-fg shadow-float backdrop-blur-md outline-none motion-safe:animate-rise-in sm:h-full sm:max-h-none sm:max-w-md sm:rounded-none sm:border-l sm:border-t-0"
      >
        <div className="flex items-center justify-between">
          <span className="eyebrow">Bookmarks</span>
          <button type="button" onClick={onClose} className={BTN_GHOST}>
            <X aria-hidden="true" className="size-4" />
            Close
          </button>
        </div>
        <BookmarksDrawer {...drawerProps} />
      </div>
    </div>
  );
}
