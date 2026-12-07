import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { PANEL } from '@focusreels/ui';
import { StudyMilestone, type StudyMilestoneKind } from './StudyProgress.js';
import { videoDuration } from './format.js';

interface Props {
  sequence: number;
  courseTitle: string;
  moduleTitle: string;
  lessonTitle: string;
  totalModules: number;
  moduleLessons: number;
  targetSec: number;
  completed: Record<StudyMilestoneKind, boolean>;
  atBoundary: boolean;
  children: ReactNode;
}

const ranks: StudyMilestoneKind[] = ['course', 'day', 'module', 'lesson'];

export function StudyFeedback(props: Props) {
  const { sequence, completed, atBoundary, children } = props;
  const [earned, setEarned] = useState<{ sequence: number; kind: StudyMilestoneKind } | null>(null);
  const previous = useRef({ sequence, completed });
  const { course, day, module, lesson } = completed;

  useLayoutEffect(() => {
    const current = { course, day, module, lesson };
    const before = previous.current;
    previous.current = { sequence, completed: current };
    if (before.sequence !== sequence) return;
    const milestone = ranks.find((kind) => current[kind] && !before.completed[kind]);
    if (milestone) {
      setEarned({ sequence, kind: milestone });
    } else if (ranks.some((kind) => before.completed[kind] && !current[kind])) {
      setEarned(null);
    }
  }, [sequence, course, day, module, lesson]);

  const newKind = earned?.sequence === sequence && completed[earned.kind] ? earned.kind : undefined;
  const kind = newKind ?? (lesson ? 'lesson' : atBoundary && day ? 'day' : undefined);
  if (!kind) {
    return atBoundary ? (
      <div className={PANEL + ' space-y-3'}>
        <p role="status" className="text-sm font-semibold">This lesson has unwatched sections</p>
        {children}
      </div>
    ) : null;
  }

  const text = {
    lesson: { title: props.lessonTitle, description: 'Your progress is saved.' },
    module: { title: props.moduleTitle, description: props.moduleLessons + (props.moduleLessons === 1 ? ' lesson complete' : ' lessons complete') },
    day: { title: 'Today’s plan complete', description: videoDuration(Math.ceil(props.targetSec)) + ' of planned video complete' },
    course: { title: props.courseTitle, description: props.totalModules + (props.totalModules === 1 ? ' module complete' : ' modules complete') }
  }[kind];

  return (
    <StudyMilestone key={sequence + '-' + kind} kind={kind} title={text.title} description={text.description}
      animate={newKind === kind}>
      {children}
    </StudyMilestone>
  );
}
