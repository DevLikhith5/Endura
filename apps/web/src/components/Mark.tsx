import { cn } from './ui';

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={cn('h-5 w-5', className)}>
      <path
        d="M5.6 14.4 L9.5 10.5 L13.9 5.6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="5" cy="15" r="2" fill="currentColor" />
      <circle cx="10" cy="10" r="2" fill="currentColor" />
      <circle cx="15" cy="5" r="2" fill="currentColor" />
    </svg>
  );
}
