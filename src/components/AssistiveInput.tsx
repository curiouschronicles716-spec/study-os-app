import React, { useCallback, useEffect, useId, useRef } from 'react';
import { Sigma } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useInputAssist } from '../context/InputAssistContext';

interface BaseAssistProps {
  value?: string;
  onValueChange?: (next: string) => void;
  disableMath?: boolean;
  assistLabel?: string;
  wrapperClassName?: string;
}

export type AssistiveInputProps = React.InputHTMLAttributes<HTMLInputElement> & BaseAssistProps;
export type AssistiveTextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & BaseAssistProps;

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
  ...rest
}) => {
  const { language } = useApp();
  const isBn = language === 'bn';
  const assist = useInputAssist();
  const fieldId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const valStr = value !== undefined && value !== null ? String(value) : '';
  const valueRef = useRef<string>(valStr);
  valueRef.current = valStr;
  const selectionRef = useRef<{ start: number; end: number }>({ start: valStr.length, end: valStr.length });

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

  const fieldDescriptor = {
    fieldId,
    label: assistLabel || rest.placeholder || '',
    getValue: () => valueRef.current,
    setValue: emitValue,
    getElement: () => inputRef.current,
    selectionRef,
  };

  useEffect(() => {
    assist?.updateActiveField(fieldDescriptor);
  });

  const syncSelection = () => {
    const el = inputRef.current;
    if (el && typeof el.selectionStart === 'number') {
      selectionRef.current = {
        start: el.selectionStart ?? valueRef.current.length,
        end: el.selectionEnd ?? valueRef.current.length,
      };
    }
  };

  const paddingRightClass = !disableMath ? 'pr-10' : '';
  const isKeyboardTarget = assist?.activeFieldId === fieldId;

  return (
    <div className={`w-full min-w-0 ${wrapperClassName}`}>
      <div className="relative w-full min-w-0 flex items-center">
        <input
          ref={inputRef}
          {...(value !== undefined ? { value } : {})}
          onChange={(e) => {
            syncSelection();
            onChange?.(e);
            onValueChange?.(e.target.value);
          }}
          onSelect={(e) => {
            syncSelection();
            onSelect?.(e);
          }}
          onKeyUp={(e) => {
            syncSelection();
            onKeyUp?.(e);
          }}
          onClick={(e) => {
            syncSelection();
            onClick?.(e);
          }}
          className={`${className} ${paddingRightClass}`}
          {...rest}
        />
        {!disableMath && (
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center shrink-0">
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                syncSelection();
                assist?.toggleKeyboardFor(fieldDescriptor);
                inputRef.current?.focus();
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
  ...rest
}) => {
  const { language } = useApp();
  const isBn = language === 'bn';
  const assist = useInputAssist();
  const fieldId = useId();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const valStr = value !== undefined && value !== null ? String(value) : '';
  const valueRef = useRef<string>(valStr);
  valueRef.current = valStr;
  const selectionRef = useRef<{ start: number; end: number }>({ start: valStr.length, end: valStr.length });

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

  const fieldDescriptor = {
    fieldId,
    label: assistLabel || rest.placeholder || '',
    getValue: () => valueRef.current,
    setValue: emitValue,
    getElement: () => textareaRef.current,
    selectionRef,
  };

  useEffect(() => {
    assist?.updateActiveField(fieldDescriptor);
  });

  const syncSelection = () => {
    const el = textareaRef.current;
    if (el && typeof el.selectionStart === 'number') {
      selectionRef.current = {
        start: el.selectionStart ?? valueRef.current.length,
        end: el.selectionEnd ?? valueRef.current.length,
      };
    }
  };

  const isKeyboardTarget = assist?.activeFieldId === fieldId;

  return (
    <div className={`w-full min-w-0 space-y-1.5 ${wrapperClassName}`}>
      <div className="relative w-full min-w-0">
        <textarea
          ref={textareaRef}
          {...(value !== undefined ? { value } : {})}
          onChange={(e) => {
            syncSelection();
            onChange?.(e);
            onValueChange?.(e.target.value);
          }}
          onSelect={(e) => {
            syncSelection();
            onSelect?.(e);
          }}
          onKeyUp={(e) => {
            syncSelection();
            onKeyUp?.(e);
          }}
          onClick={(e) => {
            syncSelection();
            onClick?.(e);
          }}
          className={className}
          {...rest}
        />
      </div>

      {!disableMath && (
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              syncSelection();
              assist?.toggleKeyboardFor(fieldDescriptor);
              textareaRef.current?.focus();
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
