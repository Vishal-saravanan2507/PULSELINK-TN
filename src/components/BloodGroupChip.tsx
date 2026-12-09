import type { BloodGroup } from '../types';

export function BloodGroupChip({
  group,
  size = 'sm',
}: {
  group: BloodGroup;
  size?: 'sm' | 'md';
}) {
  const isNegative = group.endsWith('-');
  return (
    <span
      className={`inline-flex items-center justify-center font-mono font-semibold tabular-nums rounded border whitespace-nowrap shrink-0 ${
        size === 'md' ? 'px-2.5 py-1 text-xs min-w-[2.75rem]' : 'px-2 py-0.5 text-xs min-w-[2.4rem]'
      } ${
        isNegative
          ? 'bg-red-50 text-red-800 border-red-200'
          : 'bg-slate-100 text-slate-900 border-slate-300'
      }`}
    >
      {group}
    </span>
  );
}
