import React, { useEffect, useState } from 'react';
import { Eye, FileText, Image as ImageIcon } from 'lucide-react';
import {
  formatFileSize,
  resolveMediaUrl,
  type MediaAttachment,
} from '../utils/localBlobStore';

interface AttachmentStripProps {
  attachments: MediaAttachment[];
  isBn: boolean;
  onOpenViewer: (index: number) => void;
}

export const AttachmentStrip: React.FC<AttachmentStripProps> = ({
  attachments,
  isBn,
  onOpenViewer,
}) => {
  const [resolvedMap, setResolvedMap] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const att of attachments) {
        if (att.kind === 'image') {
          const url = await resolveMediaUrl(att.url);
          if (url) next[att.url] = url;
        }
      }
      if (!cancelled) setResolvedMap(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [attachments]);

  if (attachments.length === 0) return null;

  return (
    <div className="space-y-2 pt-1">
      <div className="flex flex-wrap gap-2">
        {attachments.map((att, idx) => {
          if (att.kind === 'image') {
            const imgSrc = resolvedMap[att.url] || (att.url.startsWith('idb://') ? '' : att.url);
            return (
              <button
                key={att.id + idx}
                type="button"
                onClick={() => onOpenViewer(idx)}
                className="group relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 w-24 h-24 sm:w-28 sm:h-28 shrink-0 cursor-pointer focus:outline-none focus:ring-2 focus:ring-teal-500"
                title={att.name}
              >
                {imgSrc ? (
                  <img
                    src={imgSrc}
                    alt={att.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-150"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-[10px] text-slate-400 p-1">
                    <ImageIcon className="w-5 h-5 mb-1 text-teal-600" />
                    <span className="truncate max-w-full">{att.name}</span>
                  </div>
                )}
                <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md bg-slate-950/75 text-white text-[10px] font-medium inline-flex items-center gap-1">
                  <Eye className="w-3 h-3" />
                </span>
              </button>
            );
          }

          return (
            <button
              key={att.id + idx}
              type="button"
              onClick={() => onOpenViewer(idx)}
              className="inline-flex items-center gap-2 min-h-[40px] max-w-full px-3 py-1.5 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200 text-xs font-medium hover:bg-teal-100 dark:hover:bg-teal-950/70 cursor-pointer"
            >
              <FileText className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
              <span className="truncate max-w-[160px] sm:max-w-[220px]">{att.name}</span>
              {att.size > 0 && (
                <span className="text-[10px] font-mono tabular-nums opacity-75 shrink-0">
                  {formatFileSize(att.size)}
                </span>
              )}
              <span className="text-[11px] font-semibold underline shrink-0 whitespace-nowrap">
                {isBn ? 'দেখুন' : 'View'}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
