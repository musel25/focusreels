import { describe, expect, it } from 'vitest';
import type { ReelSegment } from '@focusreels/core';

describe('workspace smoke test', () => {
  it('loads core types cleanly', () => {
    const sample: ReelSegment = {
      id: 'vid1-0',
      videoId: 'vid1',
      index: 0,
      startSec: 0,
      endSec: 60,
      title: 'Part 1',
      relevance: 'core',
      source: 'fixed'
    };
    expect(sample.endSec - sample.startSec).toBe(60);
  });
});
