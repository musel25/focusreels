import type { CourseRecord } from '@focusreels/core';

export const SAMPLE_COURSE_ID = 'sample-sql';

export function sampleCourse(): CourseRecord {
  const videoId = 'PyYgERKq25I';
  const video = {
    videoId,
    url: 'https://www.youtube.com/watch?v=' + videoId,
    title: 'SQL Basics Tutorial for Beginners',
    channelTitle: 'Alex The Analyst',
    durationSec: 373,
    thumbnailUrl: 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg'
  };
  return {
    id: SAMPLE_COURSE_ID,
    pace: { mode: 'daily', minutesPerDay: 7 },
    outline: {
      title: 'Read data with SQL',
      videos: [video],
      modules: [
        {
          id: 'select-data', title: 'Select data',
          lessons: [
            { id: 'choose-columns', videoId, startSec: 0, endSec: 75.54, title: 'Choose columns with SELECT' },
            { id: 'preview-results', videoId, startSec: 75.54, endSec: 192.319, title: 'Limit results and find distinct values' }
          ]
        },
        {
          id: 'understand-source', title: 'Summarize data and identify its source',
          lessons: [
            { id: 'summarize-values', videoId, startSec: 192.319, endSec: 275.99, title: 'Summarize values in a column' },
            { id: 'identify-table', videoId, startSec: 275.99, endSec: 373, title: 'Identify the source table with FROM' }
          ]
        }
      ],
      unavailable: [],
      duplicateCount: 0,
      basic: false
    }
  };
}
