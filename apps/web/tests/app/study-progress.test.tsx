import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudyMilestone, StudyProgress } from '../../src/courses/StudyProgress.js';

const progress = {
  lessonNumber: 3,
  lessonCount: 12,
  moduleNumber: 2,
  moduleCount: 5,
  completedLessons: 2,
  completedModules: 1,
  dayTargetSec: 20 * 60,
  dayCompletedSec: 12 * 60 + 30,
  courseTotalSec: 4000,
  courseRemainingSec: 3000,
  optional: false
};

function mockReducedMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    onchange: null,
    dispatchEvent: vi.fn()
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('StudyProgress', () => {
  it('shows explicit module, lesson, today, and course progress', () => {
    render(<StudyProgress {...progress} />);
    const region = screen.getByRole('group', { name: 'Study progress' });
    expect(within(region).getByText('Module 2 of 5')).toBeInTheDocument();
    expect(within(region).getByText('Lesson 3 of 12')).toBeInTheDocument();
    expect(within(region).getByText('Today · 12 min 30 sec of 20 min')).toBeInTheDocument();
    expect(within(region).getByText('25%')).toBeInTheDocument();
    expect(within(region).getByText('1 of 5 modules done')).toBeInTheDocument();
    expect(within(region).getByText('50 min left')).toBeInTheDocument();
    expect(within(region).queryByText('Optional lesson')).not.toBeInTheDocument();
  });

  it('exposes a today meter with real values', () => {
    render(<StudyProgress {...progress} />);
    const meter = screen.getByRole('progressbar', { name: "Today's study" });
    expect(meter).toHaveAttribute('aria-valuemin', '0');
    expect(meter).toHaveAttribute('aria-valuemax', '1200');
    expect(meter).toHaveAttribute('aria-valuenow', '750');
    expect(meter).toHaveAttribute('aria-valuetext', '12 min 30 sec of 20 min');
    const course = screen.getByRole('progressbar', { name: 'Course progress' });
    expect(course).toHaveAttribute('aria-valuenow', '25');
  });

  it('caps the meter at the target and never reports a false finished course', () => {
    render(<StudyProgress {...progress} dayCompletedSec={45 * 60} courseRemainingSec={1} courseTotalSec={10000} />);
    expect(screen.getByRole('progressbar', { name: "Today's study" })).toHaveAttribute('aria-valuenow', '1200');
    expect(screen.getByText('Today complete · 20 min')).toBeInTheDocument();
    expect(screen.getByText('99%')).toBeInTheDocument();
  });

  it('shows a finished daily target when the target includes a partial minute', () => {
    render(<StudyProgress {...progress} dayTargetSec={373} dayCompletedSec={373} />);
    expect(screen.getByRole('progressbar', { name: "Today's study" })).toHaveAttribute('aria-valuenow', '373');
    expect(screen.getByText('Today complete · 6 min 13 sec')).toBeInTheDocument();
  });

  it('shows 100% only when nothing remains and guards an empty course', () => {
    const { rerender } = render(<StudyProgress {...progress} courseRemainingSec={0} />);
    expect(screen.getByText('100%')).toBeInTheDocument();
    rerender(<StudyProgress {...progress} courseTotalSec={0} courseRemainingSec={0} dayTargetSec={0} dayCompletedSec={0} />);
    expect(screen.getByText('0%')).toBeInTheDocument();
    expect(screen.getByText('No lessons planned today')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar', { name: "Today's study" })).not.toBeInTheDocument();
  });

  it('marks an optional lesson in text', () => {
    render(<StudyProgress {...progress} optional />);
    expect(screen.getByText('Optional lesson')).toBeInTheDocument();
  });

  it('stays compact for narrow screens', () => {
    render(<StudyProgress {...progress} />);
    const region = screen.getByRole('group', { name: 'Study progress' });
    expect(region.className).toMatch(/\bmin-w-0\b/);
    expect(region.className).toMatch(/\bgrid\b/);
    expect(region.className).not.toMatch(/\bw-\[?\d{3,}/);
  });

  it('has no live region, so it never interrupts study', () => {
    render(<StudyProgress {...progress} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('StudyMilestone', () => {
  const kinds = [
    { kind: 'lesson', label: 'Lesson complete' },
    { kind: 'module', label: 'Module complete' },
    { kind: 'day', label: 'Day complete' },
    { kind: 'course', label: 'Course complete' }
  ] as const;

  it.each(kinds)('announces one status for a $kind milestone', ({ kind, label }) => {
    render(<StudyMilestone kind={kind} title="Joins" description="Nice steady work." animate />);
    const statuses = screen.getAllByRole('status');
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toHaveTextContent(label);
    expect(statuses[0]).toHaveTextContent('Joins');
    expect(statuses[0]).toHaveTextContent('Nice steady work.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('gives each kind a distinct size and icon', () => {
    const marks = kinds.map(({ kind }) => {
      const { container, unmount } = render(<StudyMilestone kind={kind} title="T" description="D" animate />);
      const mark = container.querySelector('[data-milestone-mark]') as HTMLElement;
      const icon = mark.querySelector('svg[data-milestone-icon]') as SVGElement;
      const result = { size: mark.className.match(/\bsize-\d+\b/)?.[0], icon: icon.getAttribute('class') };
      unmount();
      return result;
    });
    for (const mark of marks) expect(mark.size).toBeTruthy();
    expect(new Set(marks.map((mark) => mark.size)).size).toBe(4);
    expect(new Set(marks.map((mark) => mark.icon?.match(/lucide-[a-z-]+/)?.[0])).size).toBe(4);
  });

  it('renders a hierarchy of kind label, title, and description', () => {
    render(<StudyMilestone kind="module" title="Joins" description="You finished the module." animate />);
    const label = screen.getByText('Module complete');
    const title = screen.getByText('Joins');
    const description = screen.getByText('You finished the module.');
    expect(label.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(title.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(title.className).toMatch(/font-semibold/);
  });

  it('plays one motion sequence from existing motion-safe classes', () => {
    mockReducedMotion(false);
    const { container } = render(<StudyMilestone kind="lesson" title="T" description="D" animate />);
    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveAttribute('data-motion', 'on');
    expect(container.querySelector('.motion-safe\\:animate-rise-in')).not.toBeNull();
    expect(container.querySelector('.motion-safe\\:animate-ring-draw')).not.toBeNull();
    expect(container.querySelector('.motion-safe\\:animate-fade-in')).not.toBeNull();
  });

  it('leaves out animation when animate is false', () => {
    mockReducedMotion(false);
    const { container } = render(<StudyMilestone kind="course" title="T" description="D" animate={false} />);
    expect(container.firstElementChild).toHaveAttribute('data-motion', 'off');
    expect(container.innerHTML).not.toMatch(/animate-/);
    expect(screen.getByRole('status')).toHaveTextContent('Course complete');
    expect(container.querySelector('svg[data-milestone-icon]')).not.toBeNull();
  });

  it('leaves out animation when the OS asks for reduced motion', () => {
    mockReducedMotion(true);
    const { container } = render(<StudyMilestone kind="day" title="T" description="D" animate />);
    expect(container.firstElementChild).toHaveAttribute('data-motion', 'off');
    expect(container.innerHTML).not.toMatch(/animate-/);
    expect(screen.getByRole('status')).toHaveTextContent('Day complete');
  });

  it('keeps parent actions outside the status and usable at once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onNext = vi.fn();
    render(
      <>
        <button type="button">Before</button>
        <StudyMilestone kind="lesson" title="T" description="D" animate>
          <button type="button" onClick={onNext}>Next lesson</button>
        </StudyMilestone>
      </>
    );
    const next = screen.getByRole('button', { name: 'Next lesson' });
    expect(screen.getByRole('status')).not.toContainElement(next);
    expect(document.activeElement).toBe(document.body);
    await user.click(next);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('never advances or moves focus by itself', () => {
    vi.useFakeTimers();
    const onNext = vi.fn();
    render(
      <StudyMilestone kind="module" title="T" description="D" animate>
        <button type="button" onClick={onNext}>Next</button>
      </StudyMilestone>
    );
    vi.advanceTimersByTime(60_000);
    expect(onNext).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
    expect(document.querySelector('audio, video')).toBeNull();
  });
});
