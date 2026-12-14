import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, Sigma, Trash2, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useInputAssist, type ActiveAssistField } from '../context/InputAssistContext';

interface BaseAssistProps {
  value?: string;
  onValueChange?: (next: string) => void;
  disableMath?: boolean;
  assistLabel?: string;
  wrapperClassName?: string;
}

export type AssistiveInputProps = React.InputHTMLAttributes<HTMLInputElement> & BaseAssistProps;
export type AssistiveTextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & BaseAssistProps;

const ARROW_TOKEN_RE = /((?:⇌|→)\[[^\]]*\])/g;
const ARROW_PARSE_RE = /^([⇌→])\[([^\]]*)\]$/;

function parseArrowToken(token: string): { arrow: '⇌' | '→'; above: string; below: string } | null {
  const m = token.match(ARROW_PARSE_RE);
  if (!m) return null;
  const arrow = m[1] === '→' ? '→' : '⇌';
  const inner = m[2];
  const pipeIdx = inner.indexOf('|');
  const above = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
  const below = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : '').trim();
  return { arrow, above, below };
}

function buildArrowTokenStr(arrow: '⇌' | '→', aboveRaw: string, belowRaw: string): string {
  const above = aboveRaw.trim().replace(/[\[\]|]/g, '');
  const below = belowRaw.trim().replace(/[\[\]|]/g, '');
  if (!above && !below) return arrow;
  if (above && !below) return `${arrow}[${above}]`;
  return `${arrow}[${above}|${below}]`;
}

function populateArrowWidget(el: HTMLSpanElement, token: string, isBn: boolean): boolean {
  const parsed = parseArrowToken(token);
  if (!parsed || (!parsed.above && !parsed.below)) return false;

  el.setAttribute('contenteditable', 'false');
  el.dataset.arrowToken = buildArrowTokenStr(parsed.arrow, parsed.above, parsed.below);
  el.className =
    'inline-flex flex-col items-center justify-center align-middle mx-1 px-1.5 py-0.5 rounded-md bg-teal-50/90 dark:bg-teal-950/60 border border-teal-300/80 dark:border-teal-700/80 text-teal-950 dark:text-teal-100 leading-none select-none cursor-pointer hover:border-teal-500 transition-colors';
  el.title = isBn ? 'ট্যাপ করে উপরে/নিচে এডিট করুন' : 'Tap to edit above/below text';
  el.innerHTML = '';

  const topSpan = document.createElement('span');
  if (parsed.above) {
    topSpan.className = 'text-[0.68em] font-medium leading-[1.1] whitespace-nowrap';
    topSpan.textContent = parsed.above;
  } else {
    topSpan.className = 'text-[0.52em] leading-[0.75] opacity-0 select-none';
    topSpan.setAttribute('aria-hidden', 'true');
    topSpan.textContent = '·';
  }

  const arrowSpan = document.createElement('span');
  arrowSpan.className = 'text-[1.06em] leading-[0.85] font-normal';
  arrowSpan.textContent = parsed.arrow;

  const bottomSpan = document.createElement('span');
  if (parsed.below) {
    bottomSpan.className = 'text-[0.68em] font-medium leading-[1.1] whitespace-nowrap';
    bottomSpan.textContent = parsed.below;
  } else {
    bottomSpan.className = 'text-[0.52em] leading-[0.75] opacity-0 select-none';
    bottomSpan.setAttribute('aria-hidden', 'true');
    bottomSpan.textContent = '·';
  }

  el.appendChild(topSpan);
  el.appendChild(arrowSpan);
  el.appendChild(bottomSpan);
  return true;
}

function createArrowWidget(token: string, isBn: boolean): HTMLSpanElement | null {
  const el = document.createElement('span');
  if (!populateArrowWidget(el, token, isBn)) return null;
  return el;
}

function appendLineSegments(container: HTMLElement, text: string, isBn: boolean) {
  const parts = text.split(ARROW_TOKEN_RE);
  for (const part of parts) {
    if (!part) continue;
    if (ARROW_PARSE_RE.test(part)) {
      const widget = createArrowWidget(part, isBn);
      if (widget) {
        container.appendChild(widget);
        continue;
      }
    }
    container.appendChild(document.createTextNode(part));
  }
}

function renderValueToEditor(root: HTMLElement, value: string, multiline: boolean, isBn: boolean) {
  root.innerHTML = '';
  if (!value) return;

  if (!multiline) {
    const cleanSingle = value.replace(/\r?\n/g, ' ');
    if (cleanSingle) appendLineSegments(root, cleanSingle, isBn);
    return;
  }

  const lines = value.replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const lineDiv = document.createElement('div');
    if (!line) {
      lineDiv.appendChild(document.createElement('br'));
    } else {
      appendLineSegments(lineDiv, line, isBn);
    }
    root.appendChild(lineDiv);
  }
}

function serializeInlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent || '').replace(/\u200B/g, '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as HTMLElement;
  if (el.dataset.arrowToken) return el.dataset.arrowToken;
  if (el.tagName === 'BR') return '\n';
  let out = '';
  for (const child of Array.from(el.childNodes)) {
    out += serializeInlineNode(child);
  }
  return out;
}

function serializeEditorToString(root: HTMLElement, multiline: boolean): string {
  if (!multiline) {
    return serializeInlineNode(root).replace(/\r?\n/g, ' ');
  }

  const lines: string[] = [];
  let currentLine = '';
  let hasCurrent = false;

  for (const child of Array.from(root.childNodes)) {
    if (
      child.nodeType === Node.ELEMENT_NODE &&
      ['DIV', 'P', 'LI'].includes((child as HTMLElement).tagName)
    ) {
      if (hasCurrent || currentLine.length > 0) {
        lines.push(currentLine);
        currentLine = '';
        hasCurrent = false;
      }
      let blockStr = '';
      for (const grand of Array.from(child.childNodes)) {
        blockStr += serializeInlineNode(grand);
      }
      if (blockStr.endsWith('\n')) {
        blockStr = blockStr.slice(0, -1);
      }
      lines.push(blockStr);
    } else if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).tagName === 'BR') {
      if (lines.length === 0 && !hasCurrent && child === root.lastChild) {
        continue;
      }
      lines.push(currentLine);
      currentLine = '';
      hasCurrent = false;
    } else {
      currentLine += serializeInlineNode(child);
      hasCurrent = true;
    }
  }

  if (hasCurrent || currentLine.length > 0) {
    lines.push(currentLine);
  }

  return lines.join('\n');
}

function findAdjacentArrowWidget(range: Range, direction: 'backward' | 'forward'): HTMLSpanElement | null {
  if (!range.collapsed) return null;
  const container = range.startContainer;
  const offset = range.startOffset;

  const getArrowSpan = (node: Node | null): HTMLSpanElement | null => {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
    const el = node as HTMLElement;
    return el.dataset.arrowToken ? (el as HTMLSpanElement) : null;
  };

  if (container.nodeType === Node.TEXT_NODE) {
    const len = container.textContent?.length ?? 0;
    if (direction === 'backward' && offset === 0) {
      return getArrowSpan(container.previousSibling);
    }
    if (direction === 'forward' && offset === len) {
      return getArrowSpan(container.nextSibling);
    }
    return null;
  }

  if (container.nodeType === Node.ELEMENT_NODE) {
    const el = container as HTMLElement;
    if (direction === 'backward' && offset > 0) {
      return getArrowSpan(el.childNodes[offset - 1] || null);
    }
    if (direction === 'forward' && offset < el.childNodes.length) {
      return getArrowSpan(el.childNodes[offset] || null);
    }
  }

  return null;
}

function createEndOfEditorRange(root: HTMLElement): Range {
  const range = document.createRange();
  const last = root.lastChild;
  if (last && last.nodeType === Node.ELEMENT_NODE && ['DIV', 'P'].includes((last as HTMLElement).tagName)) {
    const lastBlock = last as HTMLElement;
    if (
      lastBlock.childNodes.length === 1 &&
      lastBlock.firstChild?.nodeType === Node.ELEMENT_NODE &&
      (lastBlock.firstChild as HTMLElement).tagName === 'BR'
    ) {
      range.setStartBefore(lastBlock.firstChild);
    } else {
      range.selectNodeContents(lastBlock);
      range.collapse(false);
    }
  } else {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  return range;
}

function getRowsMinHeightClass(rows?: number): string {
  if (!rows) return 'min-h-[92px]';
  if (rows <= 1) return 'min-h-[42px]';
  if (rows === 2) return 'min-h-[68px]';
  if (rows === 3) return 'min-h-[92px]';
  if (rows === 4) return 'min-h-[116px]';
  return 'min-h-[140px]';
}

interface RichChemEditableProps {
  value: string;
  onEmitValue: (next: string) => void;
  multiline: boolean;
  rows?: number;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  name?: string;
  id?: string;
  ariaLabel?: string;
  assistLabel?: string;
  className?: string;
  wrapperClassName?: string;
  onFocus?: (e: React.FocusEvent<HTMLElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLElement>) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLElement>) => void;
  onKeyUp?: (e: React.KeyboardEvent<HTMLElement>) => void;
  onClick?: (e: React.MouseEvent<HTMLElement>) => void;
}

const RichChemEditable: React.FC<RichChemEditableProps> = ({
  value,
  onEmitValue,
  multiline,
  rows,
  placeholder = '',
  disabled = false,
  readOnly = false,
  required = false,
  autoFocus = false,
  id,
  ariaLabel,
  assistLabel,
  className = '',
  wrapperClassName = '',
  onFocus,
  onBlur,
  onKeyDown,
  onKeyUp,
  onClick,
}) => {
  const { language } = useApp();
  const isBn = language === 'bn';
  const assist = useInputAssist();
  const fieldId = useId();
  const editorRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef<string>(value);
  valueRef.current = value;
  const lastEmittedRef = useRef<string | null>(null);
  const isComposingRef = useRef<boolean>(false);
  const savedRangeRef = useRef<Range | null>(null);
  const selectionRef = useRef<{ start: number; end: number }>({ start: value.length, end: value.length });

  const [editingArrow, setEditingArrow] = useState<{
    element: HTMLSpanElement;
    arrow: '⇌' | '→';
    above: string;
    below: string;
  } | null>(null);

  const saveCurrentRange = useCallback(() => {
    const root = editorRef.current;
    if (!root) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const r = sel.getRangeAt(0);
    if (root.contains(r.commonAncestorContainer)) {
      savedRangeRef.current = r.cloneRange();
    }
  }, []);

  const restoreOrEndRange = useCallback((): Range | null => {
    const root = editorRef.current;
    if (!root) return null;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const current = sel.getRangeAt(0);
      if (root.contains(current.commonAncestorContainer)) {
        return current;
      }
    }
    const saved = savedRangeRef.current;
    if (saved && root.contains(saved.commonAncestorContainer)) {
      return saved.cloneRange();
    }
    return createEndOfEditorRange(root);
  }, []);

  const syncDomValue = useCallback(
    (normalizeEmptyDom = false) => {
      const root = editorRef.current;
      if (!root) return;
      const next = serializeEditorToString(root, multiline);
      if (normalizeEmptyDom && next === '' && root.innerHTML !== '' && !isComposingRef.current) {
        root.innerHTML = '';
      }
      lastEmittedRef.current = next;
      valueRef.current = next;
      selectionRef.current = { start: next.length, end: next.length };
      onEmitValue(next);
    },
    [multiline, onEmitValue]
  );

  // Sync external `value` into DOM when it wasn't just emitted by typing in this editor
  useEffect(() => {
    const root = editorRef.current;
    if (!root) return;
    if (isComposingRef.current) return;
    if (lastEmittedRef.current === value) {
      const currentSerialized = serializeEditorToString(root, multiline);
      if (currentSerialized === value) {
        if (value === '' && root.innerHTML !== '') {
          root.innerHTML = '';
        }
        return;
      }
    }
    renderValueToEditor(root, value, multiline, isBn);
    lastEmittedRef.current = value;
    savedRangeRef.current = null;
  }, [value, multiline, isBn]);

  useEffect(() => {
    if (autoFocus && editorRef.current) {
      editorRef.current.focus();
    }
  }, [autoFocus]);

  useEffect(() => {
    const handleSelectionChange = () => {
      saveCurrentRange();
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [saveCurrentRange]);

  const insertTokenIntoEditor = useCallback(
    (token: string) => {
      const root = editorRef.current;
      if (!root || disabled || readOnly) return;
      root.focus({ preventScroll: true });

      const range = restoreOrEndRange();
      if (!range) return;

      if (!range.collapsed) {
        range.deleteContents();
      }

      const cleanToken = multiline ? token.replace(/\r\n/g, '\n') : token.replace(/\r?\n/g, ' ');
      const parts = cleanToken.split(ARROW_TOKEN_RE);
      let lastInserted: Node | null = null;

      for (const part of parts) {
        if (!part) continue;
        if (ARROW_PARSE_RE.test(part)) {
          const widget = createArrowWidget(part, isBn);
          if (widget) {
            range.insertNode(widget);
            range.setStartAfter(widget);
            range.collapse(true);
            lastInserted = widget;
            continue;
          }
        }
        if (multiline && part.includes('\n')) {
          const lines = part.split('\n');
          for (let i = 0; i < lines.length; i++) {
            if (i > 0) {
              const br = document.createElement('br');
              range.insertNode(br);
              range.setStartAfter(br);
              range.collapse(true);
              lastInserted = br;
            }
            if (lines[i]) {
              const tn = document.createTextNode(lines[i]);
              range.insertNode(tn);
              range.setStartAfter(tn);
              range.collapse(true);
              lastInserted = tn;
            }
          }
        } else {
          const tn = document.createTextNode(part);
          range.insertNode(tn);
          range.setStartAfter(tn);
          range.collapse(true);
          lastInserted = tn;
        }
      }

      if (lastInserted) {
        const sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(range);
        }
        savedRangeRef.current = range.cloneRange();
      }

      syncDomValue(true);
    },
    [disabled, isBn, multiline, readOnly, restoreOrEndRange, syncDomValue]
  );

  const backspaceInEditor = useCallback(() => {
    const root = editorRef.current;
    if (!root || disabled || readOnly) return;
    root.focus({ preventScroll: true });

    const range = restoreOrEndRange();
    if (!range) return;

    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }

    if (!range.collapsed) {
      range.deleteContents();
      savedRangeRef.current = range.cloneRange();
      syncDomValue(true);
      return;
    }

    const adjWidget = findAdjacentArrowWidget(range, 'backward');
    if (adjWidget) {
      const parent = adjWidget.parentNode;
      if (parent) {
        const idx = Array.from(parent.childNodes).indexOf(adjWidget);
        adjWidget.remove();
        const nextRange = document.createRange();
        nextRange.setStart(parent, Math.max(0, idx));
        nextRange.collapse(true);
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(nextRange);
        }
        savedRangeRef.current = nextRange.cloneRange();
        syncDomValue(true);
        return;
      }
    }

    try {
      document.execCommand('delete');
    } catch {
      // Fallback: remove last character of value string
      const cur = valueRef.current;
      if (cur.length > 0) {
        const chars = Array.from(cur);
        chars.pop();
        const next = chars.join('');
        renderValueToEditor(root, next, multiline, isBn);
        const endR = createEndOfEditorRange(root);
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(endR);
        }
        savedRangeRef.current = endR.cloneRange();
        syncDomValue(true);
        return;
      }
    }
    saveCurrentRange();
    syncDomValue(true);
  }, [disabled, isBn, multiline, readOnly, restoreOrEndRange, saveCurrentRange, syncDomValue]);

  const fieldDescriptor: ActiveAssistField = {
    fieldId,
    label: assistLabel || placeholder || '',
    getValue: () => valueRef.current,
    setValue: onEmitValue,
    getElement: () => editorRef.current,
    selectionRef,
    insertToken: insertTokenIntoEditor,
    backspace: backspaceInEditor,
  };

  useEffect(() => {
    assist?.updateActiveField(fieldDescriptor);
  });

  const isKeyboardTarget = assist?.activeFieldId === fieldId;

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;

    if (!multiline && e.key === 'Enter') {
      e.preventDefault();
      editorRef.current?.closest('form')?.requestSubmit();
      return;
    }

    if ((e.key === 'Backspace' || e.key === 'Delete') && !isComposingRef.current) {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const root = editorRef.current;
        if (root && root.contains(range.commonAncestorContainer) && range.collapsed) {
          const dir = e.key === 'Backspace' ? 'backward' : 'forward';
          const widget = findAdjacentArrowWidget(range, dir);
          if (widget && widget.parentNode) {
            e.preventDefault();
            const parent = widget.parentNode;
            const idx = Array.from(parent.childNodes).indexOf(widget);
            widget.remove();
            const nextRange = document.createRange();
            nextRange.setStart(parent, Math.max(0, idx));
            nextRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(nextRange);
            savedRangeRef.current = nextRange.cloneRange();
            syncDomValue(true);
          }
        }
      }
    }
  };

  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    saveCurrentRange();
    onClick?.(e);
    const target = e.target as HTMLElement | null;
    const arrowEl = target?.closest('[data-arrow-token]') as HTMLSpanElement | null;
    if (arrowEl && editorRef.current?.contains(arrowEl) && !disabled && !readOnly) {
      const token = arrowEl.dataset.arrowToken || '';
      const parsed = parseArrowToken(token);
      if (parsed) {
        setEditingArrow({
          element: arrowEl,
          arrow: parsed.arrow,
          above: parsed.above,
          below: parsed.below,
        });
      }
    }
  };

  const handleApplyArrowEdit = () => {
    if (!editingArrow) return;
    const root = editorRef.current;
    const { element, arrow, above, below } = editingArrow;
    if (root && root.contains(element)) {
      const nextToken = buildArrowTokenStr(arrow, above, below);
      if (nextToken === '⇌' || nextToken === '→') {
        const tn = document.createTextNode(nextToken);
        element.replaceWith(tn);
      } else {
        populateArrowWidget(element, nextToken, isBn);
      }
      syncDomValue(true);
    }
    setEditingArrow(null);
    root?.focus({ preventScroll: true });
  };

  const handleDeleteArrowWidget = () => {
    if (!editingArrow) return;
    const root = editorRef.current;
    const { element } = editingArrow;
    if (root && root.contains(element)) {
      element.remove();
      syncDomValue(true);
    }
    setEditingArrow(null);
    root?.focus({ preventScroll: true });
  };

  const sizeClass = multiline
    ? `${getRowsMinHeightClass(rows)} py-2.5 leading-relaxed whitespace-pre-wrap break-words`
    : 'py-2 pr-10 leading-normal whitespace-nowrap overflow-x-auto';

  const placeholderBaseClass =
    'empty:before:content-[attr(data-placeholder)] empty:before:text-slate-400 dark:empty:before:text-slate-500 empty:before:pointer-events-none empty:before:select-none';

  return (
    <div className={`w-full min-w-0 ${multiline ? 'space-y-1.5' : ''} ${wrapperClassName}`}>
      <div className={`relative w-full min-w-0 ${multiline ? '' : 'flex items-center'}`}>
        {required && (
          <input
            type="text"
            tabIndex={-1}
            aria-hidden="true"
            required
            value={value}
            onChange={() => {}}
            className="sr-only pointer-events-none"
          />
        )}

        <div
          ref={editorRef}
          id={id}
          role="textbox"
          aria-multiline={multiline}
          aria-label={ariaLabel || placeholder || assistLabel}
          contentEditable={!disabled && !readOnly}
          suppressContentEditableWarning
          data-placeholder={placeholder}
          onInput={() => {
            if (isComposingRef.current) return;
            saveCurrentRange();
            syncDomValue(true);
          }}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
            saveCurrentRange();
            syncDomValue(true);
          }}
          onPaste={(e) => {
            e.preventDefault();
            const text = e.clipboardData?.getData('text/plain') || '';
            if (text) insertTokenIntoEditor(text);
          }}
          onKeyDown={handleEditorKeyDown}
          onKeyUp={(e) => {
            saveCurrentRange();
            onKeyUp?.(e);
          }}
          onMouseUp={() => saveCurrentRange()}
          onTouchEnd={() => saveCurrentRange()}
          onClick={handleEditorClick}
          onFocus={(e) => {
            saveCurrentRange();
            onFocus?.(e);
          }}
          onBlur={(e) => {
            saveCurrentRange();
            syncDomValue(true);
            onBlur?.(e);
          }}
          className={`${className} ${sizeClass} ${placeholderBaseClass} focus:outline-none focus:ring-2 focus:ring-teal-500/30`}
        />

        {!multiline && (
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center shrink-0">
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                saveCurrentRange();
                assist?.toggleKeyboardFor(fieldDescriptor);
                editorRef.current?.focus({ preventScroll: true });
              }}
              title={isBn ? 'গণিত ও রসায়ন কীবোর্ড' : 'Math & Chemistry Keyboard'}
              aria-label={isBn ? 'গণিত ও রসায়ন কীবোর্ড' : 'Math & Chemistry Keyboard'}
              className={`w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                isKeyboardTarget
                  ? 'bg-teal-600 text-white'
                  : 'text-slate-400 hover:text-teal-600 hover:bg-slate-200/70 dark:hover:bg-slate-800'
              }`}
            >
              <Sigma className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Inline quick-editor when tapping an existing stacked ⇌ / → arrow inside the box */}
      {editingArrow && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="mt-1.5 rounded-xl border border-teal-300 dark:border-teal-800 bg-teal-50/90 dark:bg-teal-950/60 p-2.5 space-y-2 text-xs shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-teal-800 dark:text-teal-200">
              {isBn ? 'বিক্রিয়া তীর সম্পাদনা' : 'Edit Reaction Arrow'}
            </span>
            <div className="flex items-center gap-1">
              {(['⇌', '→'] as const).map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => setEditingArrow((prev) => (prev ? { ...prev, arrow: sym } : prev))}
                  className={`min-h-[26px] px-2 rounded-md border font-mono font-bold cursor-pointer ${
                    editingArrow.arrow === sym
                      ? 'bg-teal-600 border-teal-600 text-white'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {sym}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setEditingArrow(null)}
                aria-label={isBn ? 'বন্ধ করুন' : 'Close'}
                className="p-1 rounded-md text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            <input
              type="text"
              value={editingArrow.above}
              onChange={(e) => setEditingArrow((prev) => (prev ? { ...prev, above: e.target.value } : prev))}
              placeholder={isBn ? 'উপরে (যেমন: 450°C, Δ)' : 'Above (e.g. 450°C, Δ)'}
              className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            />
            <input
              type="text"
              value={editingArrow.below}
              onChange={(e) => setEditingArrow((prev) => (prev ? { ...prev, below: e.target.value } : prev))}
              placeholder={isBn ? 'নিচে (যেমন: Fe, 200 atm)' : 'Below (e.g. Fe, 200 atm)'}
              className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            />
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={handleDeleteArrowWidget}
              className="min-h-[30px] px-2.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>{isBn ? 'মুছুন' : 'Remove'}</span>
            </button>
            <button
              type="button"
              onClick={handleApplyArrowEdit}
              className="min-h-[30px] px-3 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Check className="w-3 h-3" />
              <span>{isBn ? 'আপডেট' : 'Update'}</span>
            </button>
          </div>
        </div>
      )}

      {multiline && (
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              saveCurrentRange();
              assist?.toggleKeyboardFor(fieldDescriptor);
              editorRef.current?.focus({ preventScroll: true });
            }}
            className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              isKeyboardTarget
                ? 'border-teal-600 bg-teal-600 text-white'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-teal-500 hover:text-teal-600'
            }`}
          >
            <Sigma className="w-3.5 h-3.5 shrink-0" />
            <span>{isBn ? 'গণিত / রসায়ন' : 'Math / Chem'}</span>
          </button>
        </div>
      )}
    </div>
  );
};

export const AssistiveInput: React.FC<AssistiveInputProps> = ({
  value,
  onChange,
  onValueChange,
  disableMath = false,
  assistLabel,
  wrapperClassName = '',
  className = '',
  onSelect,
  onKeyUp,
  onClick,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}) => {
  const valStr = value !== undefined && value !== null ? String(value) : '';
  const isTextLike = !rest.type || rest.type === 'text' || rest.type === 'search';

  const emitValue = useCallback(
    (next: string) => {
      if (onValueChange) {
        onValueChange(next);
        return;
      }
      if (onChange) {
        const synthetic = {
          target: { value: next, name: rest.name || '' } as HTMLInputElement,
          currentTarget: { value: next, name: rest.name || '' } as HTMLInputElement,
        } as React.ChangeEvent<HTMLInputElement>;
        onChange(synthetic);
      }
    },
    [onChange, onValueChange, rest.name]
  );

  if (!disableMath && isTextLike) {
    return (
      <RichChemEditable
        value={valStr}
        onEmitValue={emitValue}
        multiline={false}
        placeholder={rest.placeholder}
        disabled={rest.disabled}
        readOnly={rest.readOnly}
        required={rest.required}
        autoFocus={rest.autoFocus}
        name={rest.name}
        id={rest.id}
        ariaLabel={rest['aria-label']}
        assistLabel={assistLabel}
        className={className}
        wrapperClassName={wrapperClassName}
        onFocus={onFocus as React.FocusEventHandler<HTMLElement> | undefined}
        onBlur={onBlur as React.FocusEventHandler<HTMLElement> | undefined}
        onKeyDown={onKeyDown as React.KeyboardEventHandler<HTMLElement> | undefined}
        onKeyUp={onKeyUp as React.KeyboardEventHandler<HTMLElement> | undefined}
        onClick={onClick as React.MouseEventHandler<HTMLElement> | undefined}
      />
    );
  }

  return (
    <div className={`w-full min-w-0 ${wrapperClassName}`}>
      <div className="relative w-full min-w-0 flex items-center">
        <input
          {...(value !== undefined ? { value } : {})}
          onChange={(e) => {
            onChange?.(e);
            onValueChange?.(e.target.value);
          }}
          onSelect={onSelect}
          onKeyUp={onKeyUp}
          onClick={onClick}
          onFocus={onFocus}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
          className={className}
          {...rest}
        />
      </div>
    </div>
  );
};

export const AssistiveTextarea: React.FC<AssistiveTextareaProps> = ({
  value,
  onChange,
  onValueChange,
  disableMath = false,
  assistLabel,
  wrapperClassName = '',
  className = '',
  onSelect,
  onKeyUp,
  onClick,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}) => {
  const valStr = value !== undefined && value !== null ? String(value) : '';

  const emitValue = useCallback(
    (next: string) => {
      if (onValueChange) {
        onValueChange(next);
        return;
      }
      if (onChange) {
        const synthetic = {
          target: { value: next, name: rest.name || '' } as HTMLTextAreaElement,
          currentTarget: { value: next, name: rest.name || '' } as HTMLTextAreaElement,
        } as React.ChangeEvent<HTMLTextAreaElement>;
        onChange(synthetic);
      }
    },
    [onChange, onValueChange, rest.name]
  );

  if (!disableMath) {
    return (
      <RichChemEditable
        value={valStr}
        onEmitValue={emitValue}
        multiline
        rows={rest.rows}
        placeholder={rest.placeholder}
        disabled={rest.disabled}
        readOnly={rest.readOnly}
        required={rest.required}
        autoFocus={rest.autoFocus}
        name={rest.name}
        id={rest.id}
        ariaLabel={rest['aria-label']}
        assistLabel={assistLabel}
        className={className}
        wrapperClassName={wrapperClassName}
        onFocus={onFocus as React.FocusEventHandler<HTMLElement> | undefined}
        onBlur={onBlur as React.FocusEventHandler<HTMLElement> | undefined}
        onKeyDown={onKeyDown as React.KeyboardEventHandler<HTMLElement> | undefined}
        onKeyUp={onKeyUp as React.KeyboardEventHandler<HTMLElement> | undefined}
        onClick={onClick as React.MouseEventHandler<HTMLElement> | undefined}
      />
    );
  }

  return (
    <div className={`w-full min-w-0 space-y-1.5 ${wrapperClassName}`}>
      <div className="relative w-full min-w-0">
        <textarea
          {...(value !== undefined ? { value } : {})}
          onChange={(e) => {
            onChange?.(e);
            onValueChange?.(e.target.value);
          }}
          onSelect={onSelect}
          onKeyUp={onKeyUp}
          onClick={onClick}
          onFocus={onFocus}
          onBlur={onBlur}
          onKeyDown={onKeyDown}
          className={className}
          {...rest}
        />
      </div>
    </div>
  );
};
