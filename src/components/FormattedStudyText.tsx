import React from 'react';

interface FormattedStudyTextProps {
  text: string;
  className?: string;
}

const ARROW_TOKEN_RE = /((?:⇌|→)\[[^\]]*\])/g;
const ARROW_PARSE_RE = /^([⇌→])\[([^\]]*)\]$/;

export const FormattedStudyText: React.FC<FormattedStudyTextProps> = ({ text, className = '' }) => {
  const safeText = String(text ?? '');
  if (!safeText) return null;

  const parts = safeText.split(ARROW_TOKEN_RE);

  return (
    <span className={`whitespace-pre-wrap break-words ${className}`}>
      {parts.map((part, idx) => {
        if (!part) return null;
        const match = part.match(ARROW_PARSE_RE);
        if (!match) {
          return <React.Fragment key={idx}>{part}</React.Fragment>;
        }

        const arrow = match[1];
        const inner = match[2];
        const pipeIdx = inner.indexOf('|');
        const above = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
        const below = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : '').trim();

        if (!above && !below) {
          return <React.Fragment key={idx}>{arrow}</React.Fragment>;
        }

        return (
          <span
            key={idx}
            className="inline-flex flex-col items-center justify-center align-middle mx-1 px-0.5 leading-none"
          >
            {above ? (
              <span className="text-[0.72em] font-medium leading-[1.1] whitespace-nowrap">
                {above}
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
                {below}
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
