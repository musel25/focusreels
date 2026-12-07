import {
  MAX_COURSE_FRAMES, MAX_COURSE_FRAME_DATA_URL_LENGTH, type CourseVisualInput
} from '@focusreels/core';

const SAMPLE_INTERVAL_SEC = 12;
const MEDIA_TIMEOUT_MS = 10_000;
const JPEG_PREFIX = 'data:image/jpeg;base64,';

function waitForVideo(
  video: HTMLVideoElement,
  events: string[],
  ready: () => boolean,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    function cleanup() {
      window.clearTimeout(timer);
      for (const event of events) video.removeEventListener(event, check);
      video.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    }

    function onError() {
      cleanup();
      reject(new Error('Could not decode the video.'));
    }

    function onAbort() {
      cleanup();
      reject(signal.reason);
    }

    function check() {
      if (video.error) onError();
      else if (ready()) {
        cleanup();
        resolve();
      }
    }

    const timer = window.setTimeout(onError, MEDIA_TIMEOUT_MS);
    for (const event of events) video.addEventListener(event, check);
    video.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    check();
  });
}

function frameDataUrl(video: HTMLVideoElement, context: CanvasRenderingContext2D): string {
  const { canvas } = context;
  const sourceEdge = Math.max(video.videoWidth, video.videoHeight);
  for (const maxEdge of [960, 720, 480, 320, 224]) {
    const scale = Math.min(1, maxEdge / sourceEdge);
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    context.imageSmoothingQuality = 'high';
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.67]) {
      const imageDataUrl = canvas.toDataURL('image/jpeg', quality);
      if (!imageDataUrl.startsWith(JPEG_PREFIX)) throw new Error('Could not encode a JPEG frame.');
      if (imageDataUrl.length < MAX_COURSE_FRAME_DATA_URL_LENGTH) return imageDataUrl;
    }
  }
  throw new Error('A frame is too large to send.');
}

export async function collectCourseFrames(file: File, signal: AbortSignal): Promise<CourseVisualInput> {
  signal.throwIfAborted();
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('aria-hidden', 'true');
  // Keep the decoding element in the document for browsers that defer off-DOM media.
  video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Could not prepare a canvas for video frames.');

  const source = URL.createObjectURL(file);
  try {
    document.body.append(video);
    video.src = source;
    await waitForVideo(video, ['loadedmetadata'], () => video.readyState >= video.HAVE_METADATA, signal);
    const durationSec = video.duration;
    if (!Number.isFinite(durationSec) || durationSec <= 0 || !video.videoWidth || !video.videoHeight) {
      throw new Error('The file has no readable video track or duration.');
    }

    const count = Math.min(MAX_COURSE_FRAMES, Math.ceil(durationSec / SAMPLE_INTERVAL_SEC));
    const frames: CourseVisualInput['frames'] = [];
    for (let index = 0; index < count; index++) {
      signal.throwIfAborted();
      // Seek to the middle of each interval to avoid the exact start and end of the file.
      const timeSec = durationSec * ((index + 0.5) / count);
      video.currentTime = timeSec;
      await waitForVideo(video, ['seeked', 'loadeddata', 'canplay'],
        () => !video.seeking && video.readyState >= video.HAVE_CURRENT_DATA, signal);
      frames.push({ timeSec, imageDataUrl: frameDataUrl(video, context) });
    }
    return { durationSec, frames };
  } finally {
    video.removeAttribute('src');
    video.load();
    video.remove();
    URL.revokeObjectURL(source);
    canvas.width = canvas.height = 0;
  }
}
