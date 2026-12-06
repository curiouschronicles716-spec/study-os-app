import React, { useState } from 'react';
import { Delete, Plus, Space, X } from 'lucide-react';
import { FormattedStudyText } from './FormattedStudyText';

export type MathChemTab = 'powers' | 'chem' | 'math';

interface MathChemKeyboardProps {
  isBn: boolean;
  fieldLabel?: string;
  onInsert: (token: string) => void;
  onBackspace: () => void;
  onClose: () => void;
}

const KEY_GROUPS: Record<MathChemTab, { labelBn: string; labelEn: string; sections: Array<{ titleBn: string; titleEn: string; keys: string[] }> }> = {
  powers: {
    labelBn: 'x² পাওয়ার ও সাব',
    labelEn: 'x² Powers & Sub',
    sections: [
      {
        titleBn: 'সুপারস্ক্রিপ্ট (পাওয়ার / চার্জ)',
        titleEn: 'Superscripts (Powers / Charges)',
        keys: ['⁰', '¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹', '⁺', '⁻', 'ⁿ', 'ˣ', 'ʸ', 'ᵃ', 'ᵇ'],
      },
      {
        titleBn: 'সাবস্ক্রিপ্ট (পরমাণু / ভিত্তি)',
        titleEn: 'Subscripts (Atoms / Bases)',
        keys: ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉', '₊', '₋', 'ₓ', 'ₙ', 'ᵢ', 'ₚ'],
      },
      {
        titleBn: 'দ্রুত পাওয়ার ও ভগ্নাংশ',
        titleEn: 'Quick Powers & Fractions',
        keys: ['x²', 'x³', 'xⁿ', '10⁻', '⁻¹', '⁻²', '½', '⅓', '¼', '⅔', '¾', '^', '_'],
      },
    ],
  },
  chem: {
    labelBn: 'রসায়ন ও ইলেকট্রন বিন্যাস',
    labelEn: 'Chem & Orbitals',
    sections: [
      {
        titleBn: 'ইলেকট্রন বিন্যাস ও অরবিটাল',
        titleEn: 'Electron Configuration & Orbitals',
        keys: [
          '1s²', '2s²', '2p⁶', '3s²', '3p⁶', '3d¹⁰', '4s²', '4p⁶', '4d¹⁰', '4f¹⁴',
          '5s²', '5p⁶', '[He]', '[Ne]', '[Ar]', '[Kr]', '[Xe]', 'sp', 'sp²', 'sp³', 'sp³d', 'sp³d²',
          's', 'p', 'd', 'f',
        ],
      },
      {
        titleBn: 'বিক্রিয়া, আয়ন ও অবস্থা',
        titleEn: 'Reactions, Ions & States',
        keys: [
          '→', '⇌', '↑', '↓', 'Δ', '°C', 'λ', 'ν', 'μ', '·',
          '⁺', '⁻', '²⁺', '³⁺', '²⁻', '³⁻', '(s)', '(l)', '(g)', '(aq)',
        ],
      },
    ],
  },
  math: {
    labelBn: 'গণিত, পদার্থ ও গ্রিক',
    labelEn: 'Math & Greek',
    sections: [
      {
        titleBn: 'অপারেটর ও ক্যালকুলাস',
        titleEn: 'Operators & Calculus',
        keys: [
          '√', '∛', '∫', '∮', '∑', '∏', '∂', '∇', '∞', '±',
          '×', '÷', '·', '≈', '≠', '≤', '≥', '≡', '∝', '⇒', '⇔', '∴', '∵',
        ],
      },
      {
        titleBn: 'জ্যামিতি ও গ্রিক প্রতীক',
        titleEn: 'Geometry & Greek',
        keys: [
          'π', 'θ', 'φ', 'ω', 'α', 'β', 'γ', 'Δ', 'σ', 'ρ', 'ε', 'μ', 'Ω',
          '°', '∠', '⊥', '∥', '△', '∈', '∉', '∪', '∩', '⊂',
        ],
      },
    ],
  },
};

const QUICK_REACTION_CONDITIONS = ['Δ', 'hν', 'Fe', 'Pt', 'Ni', 'V₂O₅', 'H⁺', 'OH⁻', '°C', 'atm'];

export const MathChemKeyboard: React.FC<MathChemKeyboardProps> = ({
  isBn,
  fieldLabel,
  onInsert,
  onBackspace,
  onClose,
}) => {
  const [tab, setTab] = useState<MathChemTab>('powers');
  const [arrowSymbol, setArrowSymbol] = useState<'⇌' | '→'>('⇌');
  const [arrowTop, setArrowTop] = useState('');
  const [arrowBottom, setArrowBottom] = useState('');
  const [activeArrowSlot, setActiveArrowSlot] = useState<'top' | 'bottom'>('top');
  const activeGroup = KEY_GROUPS[tab];

  const buildReactionArrowToken = () => {
    const top = arrowTop.trim().replace(/[\[\]|]/g, '');
    const bottom = arrowBottom.trim().replace(/[\[\]|]/g, '');
    if (!top && !bottom) return arrowSymbol;
    if (top && !bottom) return `${arrowSymbol}[${top}]`;
    return `${arrowSymbol}[${top}|${bottom}]`;
  };

  const handleInsertReactionArrow = () => {
    const token = buildReactionArrowToken();
    onInsert(token);
    setArrowTop('');
    setArrowBottom('');
  };

  const appendConditionToSlot = (chip: string) => {
    if (activeArrowSlot === 'top') {
      setArrowTop((prev) => (prev ? `${prev}${chip === '°C' || chip === 'atm' ? chip : ` ${chip}`}` : chip));
    } else {
      setArrowBottom((prev) => (prev ? `${prev}${chip === '°C' || chip === 'atm' ? chip : ` ${chip}`}` : chip));
    }
  };

  const previewToken = buildReactionArrowToken();

  return (
    <div
      className="fixed bottom-0 inset-x-0 z-[80] flex justify-center px-2 pb-2 sm:pb-3 pointer-events-none"
      role="region"
      aria-label={isBn ? 'গণিত ও রসায়ন কীবোর্ড' : 'Math & Chemistry Keyboard'}
    >
      <div
        onMouseDown={(e) => e.preventDefault()}
        className="pointer-events-auto w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/98 dark:bg-slate-900/98 backdrop-blur-md shadow-2xl overflow-hidden"
      >
        {/* Header Bar */}
        <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto min-w-0">
            {(['powers', 'chem', 'math'] as MathChemTab[]).map((k) => {
              const g = KEY_GROUPS[k];
              const active = tab === k;
              return (
                <button
                  key={k}
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setTab(k)}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'bg-teal-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                  }`}
                >
                  {isBn ? g.labelBn : g.labelEn}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onInsert(' ')}
              title={isBn ? 'স্পেস' : 'Space'}
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              <Space className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onBackspace}
              title={isBn ? 'মুছুন' : 'Backspace'}
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center cursor-pointer hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600"
            >
              <Delete className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onClose}
              aria-label={isBn ? 'বন্ধ করুন' : 'Close'}
              className="min-h-[34px] min-w-[34px] rounded-lg bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer hover:bg-rose-600 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Target Indicator */}
        {fieldLabel && (
          <div className="px-3 py-1 bg-teal-50/70 dark:bg-teal-950/30 border-b border-slate-100 dark:border-slate-800 text-[11px] text-teal-800 dark:text-teal-300 truncate">
            {isBn ? 'সক্রিয় ঘর:' : 'Active field:'} <strong>{fieldLabel}</strong>
          </div>
        )}

        {/* Key Grid */}
        <div className="p-2.5 sm:p-3 max-h-[42vh] overflow-y-auto space-y-2.5">
          {tab === 'chem' && (
            <div className="rounded-xl border border-teal-200 dark:border-teal-800/80 bg-teal-50/50 dark:bg-teal-950/25 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-teal-800 dark:text-teal-300">
                  {isBn ? '⇌ / → তীরের উপরে ও নিচে লিখুন' : 'Write Above & Below ⇌ / → Arrow'}
                </span>
                <div className="flex items-center gap-1">
                  {(['⇌', '→'] as const).map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setArrowSymbol(sym)}
                      className={`min-h-[28px] px-2.5 rounded-lg text-sm font-mono font-bold border cursor-pointer ${
                        arrowSymbol === sym
                          ? 'bg-teal-600 border-teal-600 text-white'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {sym}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={arrowTop}
                  onFocus={() => setActiveArrowSlot('top')}
                  onMouseDown={(e) => e.stopPropagation()}
                  onChange={(e) => setArrowTop(e.target.value)}
                  placeholder={isBn ? 'উপরে (যেমন: 450°C, Δ, hν)' : 'Above (e.g. 450°C, Δ, hν)'}
                  className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={arrowBottom}
                  onFocus={() => setActiveArrowSlot('bottom')}
                  onMouseDown={(e) => e.stopPropagation()}
                  onChange={(e) => setArrowBottom(e.target.value)}
                  placeholder={isBn ? 'নিচে (যেমন: Fe, Pt, 200 atm)' : 'Below (e.g. Fe, Pt, 200 atm)'}
                  className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {QUICK_REACTION_CONDITIONS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => appendConditionToSlot(chip)}
                    className="min-h-[26px] px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:border-teal-500 cursor-pointer"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                  <span className="text-[10px] text-slate-400">{isBn ? 'প্রিভিউ:' : 'Preview:'}</span>
                  <FormattedStudyText text={previewToken} className="font-medium" />
                </div>
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleInsertReactionArrow}
                  className="min-h-[34px] px-3 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isBn ? 'বিক্রিয়া তীর যোগ করুন' : 'Insert Reaction Arrow'}</span>
                </button>
              </div>
            </div>
          )}

          {activeGroup.sections.map((sec, sIdx) => (
            <div key={sIdx} className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 px-0.5">
                {isBn ? sec.titleBn : sec.titleEn}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {sec.keys.map((token) => (
                  <button
                    key={token}
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onInsert(token)}
                    className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 hover:bg-teal-50 dark:hover:bg-teal-950/60 hover:border-teal-500 text-slate-900 dark:text-slate-100 text-sm font-mono font-medium flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
                  >
                    {token}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
