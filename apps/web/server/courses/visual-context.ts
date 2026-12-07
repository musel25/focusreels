import {
  MAX_COURSE_FRAMES,
  MAX_COURSE_FRAME_DATA_URL_LENGTH,
  type CourseVisualInput
} from '@focusreels/core';

const MAX_VIDEO_SECONDS = 7 * 24 * 60 * 60;
const JPEG_DATA_URL = /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/;

export const MAX_VISUAL_IMPORT_BODY_BYTES = MAX_COURSE_FRAMES * (MAX_COURSE_FRAME_DATA_URL_LENGTH + 128) + 4096;

export class CourseFramesUnsupportedError extends Error {
  constructor() {
    super('This ChatGPT model cannot read video frames.');
  }
}

export function parseCourseVisualInput(value: unknown): CourseVisualInput | undefined {
  if (!value || typeof value !== 'object' || !('durationSec' in value) || !('frames' in value)) return undefined;

  const { durationSec, frames } = value;
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0 || durationSec > MAX_VIDEO_SECONDS ||
      !Array.isArray(frames) || frames.length < 1 || frames.length > MAX_COURSE_FRAMES) return undefined;

  const validFrames: CourseVisualInput['frames'] = [];
  let previousSec = -1;
  for (const frame of frames as unknown[]) {
    if (!frame || typeof frame !== 'object' || !('timeSec' in frame) || !('imageDataUrl' in frame)) return undefined;
    const { timeSec, imageDataUrl } = frame;
    if (typeof timeSec !== 'number' || !Number.isFinite(timeSec) || timeSec < 0 || timeSec <= previousSec || timeSec >= durationSec ||
        typeof imageDataUrl !== 'string' || imageDataUrl.length > MAX_COURSE_FRAME_DATA_URL_LENGTH ||
        !JPEG_DATA_URL.test(imageDataUrl)) return undefined;
    validFrames.push({ timeSec, imageDataUrl });
    previousSec = timeSec;
  }

  return { durationSec, frames: validFrames };
}
