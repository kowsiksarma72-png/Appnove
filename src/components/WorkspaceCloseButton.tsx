import { X } from 'lucide-react';

export function WorkspaceCloseButton({
  onClose,
  label = 'Close',
  className = '',
}: {
  onClose: () => void;
  label?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label={label}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-red-400 hover:text-red-600 dark:hover:text-red-400 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${className}`}
    >
      <X className="w-3.5 h-3.5" />
      <span>{label}</span>
    </button>
  );
}
