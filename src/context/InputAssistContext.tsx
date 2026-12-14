import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { MathChemKeyboard } from '../components/MathChemKeyboard';
import { useApp } from './AppContext';

export interface ActiveAssistField {
  fieldId: string;
  label?: string;
  getValue: () => string;
  setValue: (next: string) => void;
  getElement: () => HTMLElement | null;
  selectionRef: React.MutableRefObject<{ start: number; end: number }>;
  insertToken?: (token: string) => void;
  backspace?: () => void;
}

interface InputAssistContextValue {
  activeFieldId: string | null;
  isKeyboardOpen: boolean;
  openKeyboardFor: (field: ActiveAssistField) => void;
  toggleKeyboardFor: (field: ActiveAssistField) => void;
  closeKeyboard: () => void;
  updateActiveField: (field: ActiveAssistField) => void;
}

const InputAssistContext = createContext<InputAssistContextValue | null>(null);

export const InputAssistProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { language } = useApp();
  const isBn = language === 'bn';
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);
  const [fieldLabel, setFieldLabel] = useState<string>('');
  const activeFieldRef = useRef<ActiveAssistField | null>(null);

  const openKeyboardFor = useCallback((field: ActiveAssistField) => {
    activeFieldRef.current = field;
    setActiveFieldId(field.fieldId);
    setFieldLabel(field.label || '');
  }, []);

  const closeKeyboard = useCallback(() => {
    activeFieldRef.current = null;
    setActiveFieldId(null);
    setFieldLabel('');
  }, []);

  const toggleKeyboardFor = useCallback(
    (field: ActiveAssistField) => {
      if (activeFieldRef.current?.fieldId === field.fieldId && activeFieldId === field.fieldId) {
        closeKeyboard();
      } else {
        openKeyboardFor(field);
      }
    },
    [activeFieldId, closeKeyboard, openKeyboardFor]
  );

  const updateActiveField = useCallback((field: ActiveAssistField) => {
    if (activeFieldRef.current?.fieldId === field.fieldId) {
      activeFieldRef.current = field;
      const nextLabel = field.label || '';
      setFieldLabel((prev) => (prev === nextLabel ? prev : nextLabel));
    }
  }, []);

  const handleInsertToken = useCallback((token: string) => {
    const field = activeFieldRef.current;
    if (!field) return;
    if (field.insertToken) {
      field.insertToken(token);
      return;
    }

    const currentVal = field.getValue() || '';
    const rawEl = field.getElement();
    const el = rawEl && 'selectionStart' in rawEl ? (rawEl as HTMLInputElement | HTMLTextAreaElement) : null;
    const selStart =
      el && typeof el.selectionStart === 'number' && document.activeElement === el
        ? el.selectionStart
        : field.selectionRef.current.start ?? currentVal.length;
    const selEnd =
      el && typeof el.selectionEnd === 'number' && document.activeElement === el
        ? el.selectionEnd
        : field.selectionRef.current.end ?? selStart;

    const safeStart = Math.max(0, Math.min(currentVal.length, selStart));
    const safeEnd = Math.max(safeStart, Math.min(currentVal.length, selEnd));
    const nextVal = currentVal.slice(0, safeStart) + token + currentVal.slice(safeEnd);
    const nextCaret = safeStart + token.length;

    field.selectionRef.current = { start: nextCaret, end: nextCaret };
    field.setValue(nextVal);

    requestAnimationFrame(() => {
      const targetEl = field.getElement();
      if (targetEl) {
        targetEl.focus({ preventScroll: true });
        if ('setSelectionRange' in targetEl) {
          try {
            (targetEl as HTMLInputElement | HTMLTextAreaElement).setSelectionRange(nextCaret, nextCaret);
          } catch {
            // ignore on unsupported input types
          }
        }
      }
    });
  }, []);

  const handleBackspace = useCallback(() => {
    const field = activeFieldRef.current;
    if (!field) return;
    if (field.backspace) {
      field.backspace();
      return;
    }

    const currentVal = field.getValue() || '';
    const rawEl = field.getElement();
    const el = rawEl && 'selectionStart' in rawEl ? (rawEl as HTMLInputElement | HTMLTextAreaElement) : null;
    const selStart =
      el && typeof el.selectionStart === 'number' && document.activeElement === el
        ? el.selectionStart
        : field.selectionRef.current.start ?? currentVal.length;
    const selEnd =
      el && typeof el.selectionEnd === 'number' && document.activeElement === el
        ? el.selectionEnd
        : field.selectionRef.current.end ?? selStart;

    const safeStart = Math.max(0, Math.min(currentVal.length, selStart));
    const safeEnd = Math.max(safeStart, Math.min(currentVal.length, selEnd));
    if (safeStart === 0 && safeEnd === 0) return;

    let nextVal = currentVal;
    let nextCaret = safeStart;
    if (safeEnd > safeStart) {
      nextVal = currentVal.slice(0, safeStart) + currentVal.slice(safeEnd);
      nextCaret = safeStart;
    } else {
      const before = Array.from(currentVal.slice(0, safeStart));
      before.pop();
      const joinedBefore = before.join('');
      nextVal = joinedBefore + currentVal.slice(safeEnd);
      nextCaret = joinedBefore.length;
    }

    field.selectionRef.current = { start: nextCaret, end: nextCaret };
    field.setValue(nextVal);

    requestAnimationFrame(() => {
      const targetEl = field.getElement();
      if (targetEl) {
        targetEl.focus({ preventScroll: true });
        if ('setSelectionRange' in targetEl) {
          try {
            (targetEl as HTMLInputElement | HTMLTextAreaElement).setSelectionRange(nextCaret, nextCaret);
          } catch {
            // ignore
          }
        }
      }
    });
  }, []);

  return (
    <InputAssistContext.Provider
      value={{
        activeFieldId,
        isKeyboardOpen: Boolean(activeFieldId),
        openKeyboardFor,
        toggleKeyboardFor,
        closeKeyboard,
        updateActiveField,
      }}
    >
      {children}
      {activeFieldId && (
        <MathChemKeyboard
          isBn={isBn}
          fieldLabel={fieldLabel}
          onInsert={handleInsertToken}
          onBackspace={handleBackspace}
          onClose={closeKeyboard}
        />
      )}
    </InputAssistContext.Provider>
  );
};

export function useInputAssist(): InputAssistContextValue | null {
  return useContext(InputAssistContext);
}
