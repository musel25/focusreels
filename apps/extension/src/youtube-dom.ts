import { buildThumbnailUrl, parseYouTubeUrl, type VideoMetadata } from '@focusreels/core';

const MAIN_VIDEO_SELECTOR = 'video.html5-main-video';
const TITLE_SUFFIX = /\s+-\s+YouTube$/;

/**
 * Reads metadata for the video on a YouTube watch page.
 *
 * - `videoId` and `url` come from `parseYouTubeUrl(url)`.
 * - `title` comes from the first `<h1>`, or from `document.title` without the " - YouTube" suffix.
 * - `durationSec` comes from the main `<video>` element. It is `0` while the duration is unknown.
 * - `thumbnailUrl` comes from `buildThumbnailUrl`.
 *
 * Returns `null` when `url` is not a YouTube video reference.
 */
export function readWatchPageMetadata(doc: Document, url: string): VideoMetadata | null {
  const parsed = parseYouTubeUrl(url);
  if (!parsed) {
    return null;
  }

  const isAdShowing = Boolean(doc.querySelector('#movie_player.ad-showing'));
  const video = findMainVideoElement(doc);
  const duration = isAdShowing ? 0 : video?.duration;

  return {
    videoId: parsed.videoId,
    url: parsed.normalizedUrl,
    title: readTitle(doc),
    durationSec: typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : 0,
    thumbnailUrl: buildThumbnailUrl(parsed.videoId)
  };
}

/**
 * Finds the player's main `<video>` element.
 * Prefers `video.html5-main-video`. Falls back to the first `<video>` in the document.
 */
export function findMainVideoElement(doc: Document): HTMLVideoElement | null {
  return doc.querySelector<HTMLVideoElement>(MAIN_VIDEO_SELECTOR) ?? doc.querySelector<HTMLVideoElement>('video');
}

function readTitle(doc: Document): string {
  const watchHeading = doc.querySelector('h1.ytd-watch-metadata')?.textContent?.trim();
  if (watchHeading) {
    return watchHeading;
  }
  const heading = doc.querySelector('h1')?.textContent?.trim();
  if (heading) {
    return heading;
  }
  return (doc.title ?? '').replace(TITLE_SUFFIX, '').trim();
}
