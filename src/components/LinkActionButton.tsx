import React from 'react';
import { ExternalLink, FileSpreadsheet, Link2, PlaySquare } from 'lucide-react';
import { parseLinkInfo } from '../utils/urlButtonHelper';

interface LinkActionButtonProps {
  url: string;
  isBn: boolean;
  customLabel?: string;
}

export const LinkActionButton: React.FC<LinkActionButtonProps> = ({ url, isBn, customLabel }) => {
  const info = parseLinkInfo(url);
  if (!info) return null;

  const isYt = info.kind === 'youtube';
  const isDrive = info.kind === 'drive';

  const colorClasses = isYt
    ? 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70'
    : isDrive
    ? 'border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70'
    : 'border-teal-200 dark:border-teal-900/70 bg-teal-50/70 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/70';

  const label = customLabel || (isBn ? info.labelBn : info.labelEn);

  return (
    <a
      href={info.href}
      target="_blank"
      rel="noopener noreferrer"
      title={info.href}
      className={`inline-flex items-center gap-2 min-h-[38px] max-w-full px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${colorClasses}`}
    >
      {isYt ? (
        <PlaySquare className="w-4 h-4 shrink-0" />
      ) : isDrive ? (
        <FileSpreadsheet className="w-4 h-4 shrink-0" />
      ) : (
        <Link2 className="w-4 h-4 shrink-0" />
      )}
      <span className="truncate max-w-[200px] sm:max-w-[260px]">{label}</span>
      <ExternalLink className="w-3.5 h-3.5 opacity-75 shrink-0" />
    </a>
  );
};
