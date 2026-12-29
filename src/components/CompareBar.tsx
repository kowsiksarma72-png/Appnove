import { useState } from 'react';
import { X, GitCompare } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatBytes } from '../utils/marketplace';
import { AppIcon } from './AppVisual';

export function CompareBar() {
  const { compareList, toggleCompare, clearCompare, navigate } = useApp();
  const [open, setOpen] = useState(false);

  if (compareList.length === 0) return null;

  return (
    <>
      <div className="fixed bottom-4 right-4 z-40 bg-slate-900 dark:bg-slate-800 text-white border border-slate-700 rounded-xl shadow-2xl px-4 py-3 flex items-center gap-4">
        <div className="flex items-center gap-2 text-xs font-medium">
          <GitCompare className="w-4 h-4 text-blue-400" />
          <span className="tabular-nums">{compareList.length} selected to compare</span>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold transition-colors"
        >
          Compare
        </button>
        <button
          type="button"
          onClick={clearCompare}
          aria-label="Clear comparison list"
          className="text-slate-400 hover:text-white p-1"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {open && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Side-by-side app comparison"
        >
          <div
            className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-6 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">Compare Apps</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close comparison dialog"
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800">
                    <th className="py-3 pr-4 text-xs font-medium text-slate-500 w-36">Attribute</th>
                    {compareList.map((app) => (
                      <th key={app.id} className="py-3 px-4 min-w-[180px]">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <AppIcon name={app.name} category={app.category} iconUrl={app.iconUrl} size="sm" />
                            <span className="font-semibold text-slate-900 dark:text-white truncate">{app.name}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleCompare(app)}
                            aria-label={`Remove ${app.name}`}
                            className="text-slate-400 hover:text-red-500"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  <tr>
                    <td className="py-3 pr-4 text-xs text-slate-500">Package</td>
                    {compareList.map((a) => (
                      <td key={a.id} className="py-3 px-4 font-mono text-xs">{a.packageName}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 text-xs text-slate-500">Category</td>
                    {compareList.map((a) => (
                      <td key={a.id} className="py-3 px-4">{a.category}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 text-xs text-slate-500">Developer</td>
                    {compareList.map((a) => (
                      <td key={a.id} className="py-3 px-4">{a.developerName}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 text-xs text-slate-500">Latest Version</td>
                    {compareList.map((a) => (
                      <td key={a.id} className="py-3 px-4 font-mono tabular-nums">{a.versionName || '—'}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 text-xs text-slate-500">Format & Size</td>
                    {compareList.map((a) => (
                      <td key={a.id} className="py-3 px-4 tabular-nums">{a.format} · {formatBytes(a.fileSizeBytes)}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 text-xs text-slate-500">Android Support</td>
                    {compareList.map((a) => (
                      <td key={a.id} className="py-3 px-4 text-xs">{a.supportedAndroid}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 text-xs text-slate-500">Rating</td>
                    {compareList.map((a) => (
                      <td key={a.id} className="py-3 px-4 tabular-nums">{a.ratingAvg > 0 ? `${a.ratingAvg.toFixed(1)} / 5` : 'New'}</td>
                    ))}
                  </tr>
                  <tr>
                    <td className="py-3 pr-4 text-xs text-slate-500">Action</td>
                    {compareList.map((a) => (
                      <td key={a.id} className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => {
                            setOpen(false);
                            navigate({ page: 'app', slug: a.slug });
                          }}
                          className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          View details
                        </button>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
