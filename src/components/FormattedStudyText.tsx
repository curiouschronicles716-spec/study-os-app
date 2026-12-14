import React from 'react';

interface FormattedStudyTextProps {
  text: string;
  className?: string;
  highlightQuery?: string;
}

const ARROW_TOKEN_RE = /((?:⇌|→)\[[^\]]*\])/g;
const ARROW_PARSE_RE = /^([⇌→])\[([^\]]*)\]$/;

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedSegment(segment: string, query: string, keyPrefix: string): React.ReactNode {
  const trimmed = query.trim();
  if (!trimmed || !segment) return segment;

  const lowerSeg = segment.toLowerCase();
  const lowerQ = trimmed.toLowerCase();
  let patternStr = '';

  if (lowerSeg.includes(lowerQ)) {
    patternStr = escapeRegExp(trimmed);
  } else {
    const terms = Array.from(
      new Set(
        trimmed
          .split(/\s+/)
          .map((t) => t.trim())
          .filter((t) => t.length >= 1)
      )
    );
    if (terms.length === 0) return segment;
    patternStr = terms.map(escapeRegExp).join('|');
  }

  try {
    const re = new RegExp(`(${patternStr})`, 'gi');
    const pieces = segment.split(re);
    if (pieces.length <= 1) return segment;
    return pieces.map((piece, i) => {
      if (!piece) return null;
      if (i % 2 === 1) {
        return (
          <mark
            key={`${keyPrefix}-m-${i}`}
            className="bg-amber-200/85 dark:bg-amber-500/35 text-inherit rounded px-0.5"
          >
            {piece}
          </mark>
        );
      }
      return <React.Fragment key={`${keyPrefix}-t-${i}`}>{piece}</React.Fragment>;
    });
  } catch {
    return segment;
  }
}

export function normalizeSearchableStudyText(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/([⇌→])\[([^\]]*)\]/g, (_full, arrow: string, inner: string) => {
      const cleaned = inner.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
      return cleaned ? `${arrow} ${cleaned}` : arrow;
    })
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export const FormattedStudyText: React.FC<FormattedStudyTextProps> = ({
  text,
  className = '',
  highlightQuery = '',
}) => {
  const safeText = String(text ?? '');
  if (!safeText) return null;

  const parts = safeText.split(ARROW_TOKEN_RE);

  return (
    <span className={`whitespace-pre-wrap break-words ${className}`}>
      {parts.map((part, idx) => {
        if (!part) return null;
        const match = part.match(ARROW_PARSE_RE);
        if (!match) {
          return (
            <React.Fragment key={idx}>
              {renderHighlightedSegment(part, highlightQuery, `seg-${idx}`)}
            </React.Fragment>
          );
        }

        const arrow = match[1];
        const inner = match[2];
        const pipeIdx = inner.indexOf('|');
        const above = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
        const below = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : '').trim();

        if (!above && !below) {
          return (
            <React.Fragment key={idx}>
              {renderHighlightedSegment(arrow, highlightQuery, `arr-${idx}`)}
            </React.Fragment>
          );
        }

        return (
          <span
            key={idx}
            className="inline-flex flex-col items-center justify-center align-middle mx-1 px-0.5 leading-none"
          >
            {above ? (
              <span className="text-[0.72em] font-medium leading-[1.1] whitespace-nowrap">
                {renderHighlightedSegment(above, highlightQuery, `ab-${idx}`)}
              </span>
            ) : (
              <span className="text-[0.55em] leading-[0.8] opacity-0 select-none" aria-hidden="true">
                ·
              </span>
            )}
            <span className="text-[1.08em] leading-[0.85] font-normal select-none">
              {arrow}
            </span>
            {below ? (
              <span className="text-[0.72em] font-medium leading-[1.1] whitespace-nowrap">
                {renderHighlightedSegment(below, highlightQuery, `bl-${idx}`)}
              </span>
            ) : (
              <span className="text-[0.55em] leading-[0.8] opacity-0 select-none" aria-hidden="true">
                ·
              </span>
            )}
          </span>
        );
      })}
    </span>
  );
};
