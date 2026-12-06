import type { RelevanceTag, ReelSegment, StudyPlanConfig, TranscriptCue, TutorialRecord } from '@focusreels/core';

/**
 * Placeholder ID for the demo tutorial. It is not a real YouTube video, so the
 * live player may show "unavailable". The Mock player (`?mockPlayer=1`) plays it.
 */
export const DEMO_VIDEO_ID = 'FocusDemo01';

const REEL_SEC = 60;
const DEMO_TARGET_DAYS = 3;
const DEMO_REELS_PER_SET = 5;

interface DemoReelSpec {
  title: string;
  relevance: RelevanceTag;
  summary: string;
  /** One transcript line that the reel covers. */
  line: string;
}

const DEMO_REELS: ReadonlyArray<DemoReelSpec> = [
  {
    title: 'Welcome and channel reminder',
    relevance: 'filler',
    summary: 'Greeting and channel reminder. Safe to skip.',
    line: 'Hi everyone, welcome back. Please subscribe before we start the lesson.'
  },
  {
    title: 'What you will build',
    relevance: 'core',
    summary: 'A small typed task list built with React and TypeScript.',
    line: 'Today we build a task list. Every prop and state value gets a type.'
  },
  {
    title: 'Create the project with Vite',
    relevance: 'core',
    summary: 'Scaffold a React and TypeScript project with one command.',
    line: 'Run the Vite scaffold command and choose the react-ts template.'
  },
  {
    title: 'Walk through the project folder',
    relevance: 'example',
    summary: 'Where the components, types, and config files live.',
    line: 'The source folder holds the entry point, the components, and tsconfig.'
  },
  {
    title: 'Turn on strict mode',
    relevance: 'core',
    summary: 'Strict mode catches null and implicit any bugs early.',
    line: 'Set strict to true in tsconfig. It is the most useful single option.'
  },
  {
    title: 'Type props with interfaces',
    relevance: 'core',
    summary: 'Describe component props with a named interface.',
    line: 'An interface describes exactly which props a component accepts.'
  },
  {
    title: 'Sponsor break',
    relevance: 'filler',
    summary: 'Sponsor message. Not part of the lesson.',
    line: 'This video is sponsored by a coffee brand. Anyway, back to the code.'
  },
  {
    title: 'Use typed props in a real component',
    relevance: 'example',
    summary: 'A TaskItem component with typed title and done props.',
    line: 'Here is a TaskItem component that takes a title and a done flag.'
  },
  {
    title: 'Type useState explicitly',
    relevance: 'core',
    summary: 'Pass a generic when an empty initial value cannot infer the type.',
    line: 'useState with an empty array needs a type argument for the items.'
  },
  {
    title: 'Type event handlers',
    relevance: 'core',
    summary: 'Use ChangeEvent and FormEvent types for form handlers.',
    line: 'The input change handler receives a ChangeEvent for an HTML input.'
  },
  {
    title: 'Quick aside about my setup',
    relevance: 'filler',
    summary: 'Personal aside about lighting and keyboards.',
    line: 'By the way, the lighting in this room changed since last week.'
  },
  {
    title: 'Model state with discriminated unions',
    relevance: 'core',
    summary: 'A status field with literal types prevents impossible states.',
    line: 'Loading, success, and error each carry different data in a union.'
  },
  {
    title: 'Manage state with useReducer',
    relevance: 'core',
    summary: 'Typed actions make reducer logic easy to check.',
    line: 'The reducer takes the current state and a discriminated action.'
  },
  {
    title: 'Test the reducer',
    relevance: 'example',
    summary: 'Call the reducer directly with sample actions and check the result.',
    line: 'A plain function test needs no React rendering at all.'
  },
  {
    title: 'Recap and next steps',
    relevance: 'core',
    summary: 'Review the typed patterns from this tutorial.',
    line: 'We covered strict mode, typed props, state, events, and reducers.'
  }
];

/**
 * Builds a 15-reel sample tutorial (about 15 minutes) about TypeScript with React.
 * The plan covers 3 days with 5 reels per day and 5 reels per set.
 * Each reel has a summary and a relevance tag. The matching transcript cues are returned too.
 */
export function createDemoTutorial(todayIso: string): { tutorial: TutorialRecord; cues: TranscriptCue[] } {
  const videoId = DEMO_VIDEO_ID;
  const durationSec = DEMO_REELS.length * REEL_SEC;

  const reels: ReelSegment[] = DEMO_REELS.map((spec, index) => {
    const reel: ReelSegment = {
      id: `${videoId}-reel-${index}`,
      videoId,
      index,
      startSec: index * REEL_SEC,
      endSec: (index + 1) * REEL_SEC,
      title: spec.title,
      summary: spec.summary,
      relevance: spec.relevance,
      source: 'transcript'
    };
    return reel;
  });

  const cues: TranscriptCue[] = DEMO_REELS.map((spec, index) => ({
    startSec: index * REEL_SEC,
    durationSec: REEL_SEC,
    text: spec.line
  }));

  const planConfig: StudyPlanConfig = {
    mode: 'days',
    targetDays: DEMO_TARGET_DAYS,
    reelsPerSet: DEMO_REELS_PER_SET,
    startDateIso: todayIso
  };

  const createdAtIso = `${todayIso}T00:00:00.000Z`;

  const tutorial: TutorialRecord = {
    metadata: {
      videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title: 'TypeScript for React Developers (Demo)',
      channelTitle: 'FocusReels Demo',
      durationSec,
      thumbnailUrl: '/icon.svg'
    },
    reels,
    planConfig,
    completedReelIds: [],
    awardedReelIds: [],
    currentReelIndex: 0,
    currentTimeSec: 0,
    watchMode: 'full',
    reelEndBehavior: 'auto-advance',
    bookmarks: [],
    createdAtIso,
    updatedAtIso: createdAtIso
  };

  return { tutorial, cues };
}
