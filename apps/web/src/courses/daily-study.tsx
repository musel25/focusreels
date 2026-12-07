import { createCourseDay, type CourseRecord, type TimeRange } from '@focusreels/core';
import { videoDuration } from './format.js';
import { CourseMeter } from './outline.js';

export function studyDay(record: CourseRecord, readCoverage: (id: string) => TimeRange[], today: string) {
  return record.day?.dateIso === today ? record.day : createCourseDay(record.outline, record.pace, readCoverage, today);
}

export function DailyStudyProgress({ targetSec, completedSec }: { targetSec: number; completedSec: number }) {
  const complete = completedSec >= targetSec;
  const target = videoDuration(Math.ceil(targetSec));
  const valueText = videoDuration(complete ? Math.ceil(targetSec) : completedSec) + ' of ' + target;
  return (
    <div>
      <p className="text-sm tabular-nums text-fg-2">
        {targetSec <= 0 ? 'No lessons planned today' : complete ? 'Today complete · ' + target : 'Today · ' + valueText}
      </p>
      {targetSec > 0 ? (
        <CourseMeter label="Today's study" max={targetSec} value={completedSec} valueText={valueText} />
      ) : null}
    </div>
  );
}
