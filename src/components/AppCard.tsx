import { Download, Star, GitCompare } from 'lucide-react';
import type { AppSummary } from '../types/appnova';
import { AppIcon } from './AppVisual';
import { formatBytes, formatCompactNumber } from '../utils/marketplace';
import { useApp } from '../context/AppContext';

export function AppCard({
  app,
  compact = false,
}: {
  app: AppSummary;
  compact?: boolean;
}) {
  const { navigate, compareList, toggleCompare } = useApp();
  const inCompare = compareList.some((c) => c.id === app.id);

  return (
    <article
      className="group relative flex flex-col justify-between bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-xl p-4 transition-colors duration-150 hover:border-blue-500/60 dark:hover:border-blue-500/50"
    >
      <div className="flex items-start gap-3.5">
        <button
          type="button"
          onClick={() => navigate({ page: 'app', slug: app.slug })}
          className="text-left focus-visible:outline-2 focus-visible:outline-blue-500 rounded-xl"
          aria-label={`Open ${app.name}`}
        >
          <AppIcon name={app.name} category={app.category} iconUrl={app.iconUrl} size={compact ? 'sm' : 'md'} />
        </button>

        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => navigate({ page: 'app', slug: app.slug })}
            className="block w-full text-left font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors truncate text-[15px] focus-visible:outline-2 focus-visible:outline-blue-500 rounded"
          >
            {app.name}
          </button>

          <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {app.developerName}
            <span aria-hidden="true"> · </span>
            {app.category}
          </p>

          {!compact && (
            <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-2 line-clamp-2 leading-relaxed">
              {app.shortDescription}
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-2 min-w-0 truncate tabular-nums">
          <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-200 font-medium">
            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" aria-hidden="true" />
            {app.ratingAvg > 0 ? app.ratingAvg.toFixed(1) : 'New'}
          </span>
          <span aria-hidden="true">·</span>
          <span>{app.format}</span>
          <span aria-hidden="true">·</span>
          <span>{app.fileSizeBytes > 0 ? formatBytes(app.fileSizeBytes) : '—'}</span>
          {!compact && app.downloadCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <Download className="w-3 h-3" aria-hidden="true" />
                {formatCompactNumber(app.downloadCount)}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => toggleCompare(app)}
            aria-label={inCompare ? `Remove ${app.name} from comparison` : `Compare ${app.name}`}
            title={inCompare ? 'Remove from comparison' : 'Add to comparison'}
            className={`p-1.5 rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 ${
              inCompare
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => navigate({ page: 'app', slug: app.slug })}
            className="px-2.5 py-1 rounded-md text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-500"
          >
            Get
          </button>
        </div>
      </div>
    </article>
  );
}
