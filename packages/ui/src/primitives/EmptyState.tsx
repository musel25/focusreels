import { useId, type ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  description: string;
  actions?: ReactNode;
}

/** Calm, consistent empty state surface shared across Watch, Plan, and Library. */
export function EmptyState({ title, description, actions }: EmptyStateProps) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="mx-auto max-w-xl rounded-xl border border-dashed border-line-strong bg-surface/70 px-6 py-10 text-center text-fg"
    >
      <h2 id={headingId} className="text-base font-semibold tracking-tight text-fg">
        {title}
      </h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-fg-3">{description}</p>
      {actions ? <div className="mt-5 flex flex-wrap justify-center gap-2.5">{actions}</div> : null}
    </section>
  );
}
