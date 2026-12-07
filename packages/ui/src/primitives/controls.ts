/**
 * Shared Quiet Studio control recipes.
 *
 * Geometry discipline:
 * - Containers (panels, dialogs, stage): rounded-xl (12px)
 * - Actions, inputs, selects, rows: rounded-lg (8px), h-9 (36px)
 * - Chips, tabs, segmented pills, icon circles: rounded-full, h-8 (32px) or size-11/14
 * - Focus ring comes from the global `:focus-visible` rule in `index.css`
 */

export const TACTILE_PRESS =
  'motion-safe:active:scale-[0.97] transition-[transform,background-color,border-color,color,opacity] duration-150 ease-calm';

export const BTN_PRIMARY = `inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-accent px-3.5 text-sm font-semibold text-accent-ink hover:bg-accent-hover disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`;

export const BTN_SECONDARY = `inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-line-strong bg-transparent px-3.5 text-sm font-medium text-fg-2 hover:bg-raised hover:text-fg disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`;

export const BTN_GHOST = `inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-fg-3 hover:bg-raised hover:text-fg disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`;

export const BTN_DANGER = `inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-tone-alert/40 bg-tone-alert/12 px-3 text-sm font-medium text-tone-alert hover:bg-tone-alert/20 disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`;

/** Choice pill for sr-only radio inputs; focus outline sits on the visible label. */
export const CHOICE_CHIP = `inline-flex h-8 cursor-pointer items-center justify-center rounded-full border border-line-strong px-3 text-sm text-fg-2 hover:bg-raised hover:text-fg has-[:checked]:border-accent/60 has-[:checked]:bg-accent-soft has-[:checked]:text-accent-text has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus ${TACTILE_PRESS}`;

export const FIELD =
  'h-9 w-full rounded-lg border border-field bg-sunken px-3 text-sm tabular-nums text-fg caret-accent-text placeholder:text-fg-3 transition-colors duration-150 aria-invalid:border-tone-alert';

export const FIELD_LABEL = 'mb-1 block text-xs font-medium text-fg-2';

export const PANEL = 'rounded-xl border border-line bg-surface p-5 text-fg';

export const TILE = 'rounded-lg border border-line bg-raised/70 p-3';

export const ALERT_TEXT = 'text-xs font-medium text-tone-alert';

export const NOTICE_TEXT = 'text-xs font-medium text-accent-text';

export const SCRIM = 'fixed inset-0 z-50 bg-scrim backdrop-blur-xs motion-safe:animate-fade-in';
