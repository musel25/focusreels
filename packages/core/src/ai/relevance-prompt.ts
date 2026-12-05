import type { TranscriptChunk } from './transcript-chunks.js';

const DEFAULT_TARGET_SEGMENT_SEC = 60;

/**
 * Builds the prompt that asks an LLM to split one transcript chunk into
 * sequential learning reels. The model must answer with a JSON array only.
 */
export function buildRelevancePrompt(
  chunk: TranscriptChunk,
  options: { targetSegmentSec?: number; videoTitle?: string } = {}
): string {
  const targetSegmentSec =
    options.targetSegmentSec !== undefined &&
    Number.isFinite(options.targetSegmentSec) &&
    options.targetSegmentSec > 0
      ? options.targetSegmentSec
      : DEFAULT_TARGET_SEGMENT_SEC;

  const titleLine = options.videoTitle?.trim()
    ? `Video title: ${options.videoTitle.trim()}\n`
    : '';

  const startSec = Math.round(chunk.startSec);
  const endSec = Math.round(chunk.endSec);

  return [
    'You are an instructional designer. Split a tutorial transcript into short learning reels.',
    '',
    titleLine + `Transcript range: ${startSec}s to ${endSec}s.`,
    '',
    'Rules:',
    `1. Divide the ENTIRE transcript range into sequential reels. The first reel must start at ${startSec}s. The last reel must end at ${endSec}s. Reels must not leave gaps or overlap.`,
    `2. Aim for each reel to last about ${targetSegmentSec} seconds. Prefer to end a reel at a natural topic boundary.`,
    '3. Do not drop tutorial content. Every part of the transcript must belong to a reel.',
    '4. Tag each reel with a "relevance" value:',
    '   - "core": a key concept, step, or instruction that the learner must follow.',
    '   - "example": a demonstration, worked example, or sample that supports a core point.',
    '   - "filler": a greeting, sponsor message, repeated remark, off-topic chatter, or long pause.',
    '   A filler reel is still a reel. Tag it as "filler". Do not omit it.',
    '5. Keep "title" under 8 words. Keep "summary" to one sentence.',
    '6. All timestamps are seconds from the start of the video. Keep every startSec and endSec inside the transcript range.',
    '7. Output ONLY a JSON array. Do not write prose, comments, or markdown code fences.',
    '',
    'Each array item must use this shape:',
    '{"startSec": number, "endSec": number, "title": string, "summary": string, "relevance": "core" | "example" | "filler"}',
    '',
    'Transcript (each line starts with the cue start time in seconds):',
    chunk.text
  ].join('\n');
}
