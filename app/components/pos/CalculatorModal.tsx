"use client";

import React, { useState, useEffect, useCallback } from 'react';
import { Calculator, Delete, Trash2 } from 'lucide-react';
import ModalDialog from '@/components/ui/ModalDialog';

interface CalculatorModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function CalculatorModal({ isOpen, onClose }: CalculatorModalProps) {
  const [display, setDisplay] = useState('0');
  const [equation, setEquation] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [shouldReset, setShouldReset] = useState(false);

  const calculate = useCallback((num1: number, operator: string, num2: number): number => {
    switch (operator) {
      case '+': return num1 + num2;
      case '-': return num1 - num2;
      case '*':
      case '×': return num1 * num2;
      case '/':
      case '÷': return num2 !== 0 ? num1 / num2 : 0;
      default: return num2;
    }
  }, []);

  const handleInput = useCallback((val: string) => {
    setDisplay(prev => {
      if (shouldReset) {
        setShouldReset(false);
        return val === '.' ? '0.' : val;
      }
      if (prev === '0' && val !== '.') {
        return val;
      }
      if (val === '.' && prev.includes('.')) {
        return prev;
      }
      // Limit length to prevent overflow
      if (prev.length >= 15) return prev;
      return prev + val;
    });
  }, [shouldReset]);

  const handleOperator = useCallback((op: string) => {
    setShouldReset(true);
    setEquation(prev => {
      // If display has a number and we choose an operator
      const currentVal = Number(display);
      if (!prev) {
        return `${display} ${op}`;
      }
      
      const parts = prev.trim().split(' ');
      if (parts.length === 2) {
        // Evaluate previous step first
        const num1 = Number(parts[0]);
        const prevOp = parts[1];
        const res = calculate(num1, prevOp, currentVal);
        setDisplay(String(res));
        return `${res} ${op}`;
      }
      return `${display} ${op}`;
    });
  }, [display, calculate]);

  const handleEvaluate = useCallback(() => {
    if (!equation) return;
    const parts = equation.trim().split(' ');
    if (parts.length === 2) {
      const num1 = Number(parts[0]);
      const op = parts[1];
      const num2 = Number(display);
      const res = calculate(num1, op, num2);
      
      const formattedRes = Number(res.toFixed(8)); // Avoid floating point issues
      const eqString = `${equation} ${display} =`;
      
      setHistory(prev => [ `${eqString} ${formattedRes}`, ...prev ].slice(0, 10)); // Keep last 10
      setDisplay(String(formattedRes));
      setEquation('');
      setShouldReset(true);
    }
  }, [equation, display, calculate]);

  const handleClear = useCallback(() => {
    setDisplay('0');
    setEquation('');
    setShouldReset(false);
  }, []);

  const handleBackspace = useCallback(() => {
    setDisplay(prev => {
      if (prev.length <= 1 || prev === '0') return '0';
      return prev.slice(0, -1);
    });
  }, []);

  const handlePercentage = useCallback(() => {
    setDisplay(prev => String(Number(prev) / 100));
  }, []);

  const handleToggleSign = useCallback(() => {
    setDisplay(prev => String(Number(prev) * -1));
  }, []);

  // Listen to physical keyboard events
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Stop events from propagating to POS global hotkeys (like Escape clearing cart, or F-keys switching modes)
      e.stopPropagation();

      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleInput(e.key);
      } else if (e.key === '.') {
        e.preventDefault();
        handleInput('.');
      } else if (e.key === '+') {
        e.preventDefault();
        handleOperator('+');
      } else if (e.key === '-') {
        e.preventDefault();
        handleOperator('-');
      } else if (e.key === '*') {
        e.preventDefault();
        handleOperator('×');
      } else if (e.key === '/') {
        e.preventDefault();
        handleOperator('÷');
      } else if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        handleEvaluate();
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Escape' || e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        // If display is already 0 and equation is empty, Escape closes the calculator.
        // Otherwise, it clears the current state first.
        if (display === '0' && !equation) {
          onClose();
        } else {
          handleClear();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, display, equation, handleInput, handleOperator, handleEvaluate, handleBackspace, handleClear, onClose]);

  return (
    <ModalDialog
      id="calculator-modal-dialog"
      open={isOpen}
      onClose={onClose}
      title="Kalkulator POS"
      subtitle="Tekan angka keyboard atau Esc untuk reset/tutup"
      icon={<Calculator size={18} aria-hidden="true" />}
      maxWidth="36rem"
      bodyClassName="p-0 overflow-y-auto md:overflow-hidden flex-1 min-h-0"
    >
      <section
        id="calculator-modal-card"
        className="w-full flex flex-col-reverse md:flex-row md:h-[420px]"
      >
        {/* History Panel */}
        <aside id="calculator-history-sidebar" className="flex-1 bg-surface-dim border-t md:border-t-0 md:border-r border-outline-variant p-4 flex flex-col gap-3 max-h-44 md:max-h-none overflow-hidden">
          <header id="calculator-history-header" className="flex items-center justify-between border-b border-outline-variant pb-2">
            <h3 className="font-medium text-xs text-on-surface-variant">Riwayat hitung</h3>
            {history.length > 0 && (
              <button
                id="btn-clear-calculator-history"
                type="button"
                onClick={() => setHistory([])}
                className="text-xs font-medium text-error hover:text-error/85 transition-colors flex items-center gap-1 cursor-pointer"
              >
                <Trash2 size={12} aria-hidden="true" />
                Hapus
              </button>
            )}
          </header>
          <div id="calculator-history-list" className="flex-1 overflow-y-auto flex flex-col gap-2 pr-1 scrollbar-hide">
            {history.length === 0 ? (
              <div className="h-full min-h-20 flex flex-col items-center justify-center text-center text-xs text-on-surface-variant gap-1.5">
                <Calculator size={18} aria-hidden="true" />
                <span>Belum ada riwayat kalkulasi.</span>
              </div>
            ) : (
              history.map((h, idx) => {
                const parts = h.split(' = ');
                return (
                  <article
                    key={idx}
                    id={`calculator-history-item-${idx}`}
                    className="p-2.5 bg-surface-container-lowest border border-outline-variant rounded-lg flex flex-col items-end gap-1 cursor-pointer hover:border-outline transition-colors"
                    onClick={() => {
                      setDisplay(parts[1]);
                      setEquation('');
                      setShouldReset(true);
                    }}
                    title="Salin hasil ke kalkulator"
                  >
                    <span className="text-[0.6875rem] text-on-surface-variant font-mono tracking-tight text-right break-all w-full">{parts[0]}</span>
                    <output className="text-sm font-bold text-on-surface font-mono tracking-tight tabular-nums block">{parts[1]}</output>
                  </article>
                );
              })
            )}
          </div>
        </aside>

        {/* Keypad Panel */}
        <div id="calculator-keypad-panel" className="w-full md:w-[320px] shrink-0 flex flex-col bg-surface-container-lowest">
          {/* Screen Display */}
          <output id="calculator-display-output" className="p-4 flex flex-col justify-end items-end bg-surface-dim border-b border-outline-variant min-h-24 select-all font-mono block">
            {equation && (
              <span id="calculator-equation-text" className="text-xs text-on-surface-variant tracking-tight font-medium break-all max-w-full block text-right">
                {equation}
              </span>
            )}
            <span id="calculator-result-text" className="text-3xl font-bold text-on-surface tracking-tight tabular-nums mt-1 max-w-full overflow-x-auto whitespace-nowrap block text-right">
              {display.toLocaleString()}
            </span>
          </output>

          {/* Keyboard Grid */}
          <section id="calculator-keypad-grid" aria-label="Tombol Angka dan Operator Kalkulator" className="flex-1 p-3.5 grid grid-cols-4 gap-2">
            {/* Row 1 */}
            <button id="btn-calc-clear" type="button" onClick={handleClear} className="h-11 rounded-lg bg-error-container hover:opacity-90 text-on-error-container font-semibold text-sm transition-colors cursor-pointer">
              C
            </button>
            <button id="btn-calc-toggle-sign" type="button" onClick={handleToggleSign} className="h-11 rounded-lg bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-semibold text-sm transition-colors cursor-pointer">
              +/-
            </button>
            <button id="btn-calc-percent" type="button" onClick={handlePercentage} className="h-11 rounded-lg bg-surface-container-high hover:bg-surface-container-highest text-on-surface font-semibold text-sm transition-colors cursor-pointer">
              %
            </button>
            <button id="btn-calc-divide" type="button" onClick={() => handleOperator('÷')} className="h-11 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface font-semibold text-base transition-colors cursor-pointer">
              ÷
            </button>

            {/* Row 2 */}
            <button id="btn-calc-7" type="button" onClick={() => handleInput('7')} className="h-11 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface font-semibold text-base font-mono transition-colors cursor-pointer">
              7
            </button>
            <button id="btn-calc-8" type="button" onClick={() => handleInput('8')} className="h-11 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface font-semibold text-base font-mono transition-colors cursor-pointer">
              8
            </button>
            <button id="btn-calc-9" type="button" onClick={() => handleInput('9')} className="h-11 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface font-semibold text-base font-mono transition-colors cursor-pointer">
              9
            </button>
            <button id="btn-calc-multiply" type="button" onClick={() => handleOperator('×')} className="h-11 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface font-semibold text-base transition-colors cursor-pointer">
              ×
            </button>

            {/* Row 3 */}
            <button id="btn-calc-4" type="button" onClick={() => handleInput('4')} className="h-11 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface font-semibold text-base font-mono transition-colors cursor-pointer">
              4
            </button>
            <button id="btn-calc-5" type="button" onClick={() => handleInput('5')} className="h-11 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface font-semibold text-base font-mono transition-colors cursor-pointer">
              5
            </button>
            <button id="btn-calc-6" type="button" onClick={() => handleInput('6')} className="h-11 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface font-semibold text-base font-mono transition-colors cursor-pointer">
              6
            </button>
            <button id="btn-calc-subtract" type="button" onClick={() => handleOperator('-')} className="h-11 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface font-semibold text-base transition-colors cursor-pointer">
              -
            </button>

            {/* Row 4 */}
            <button id="btn-calc-1" type="button" onClick={() => handleInput('1')} className="h-11 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface font-semibold text-base font-mono transition-colors cursor-pointer">
              1
            </button>
            <button id="btn-calc-2" type="button" onClick={() => handleInput('2')} className="h-11 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface font-semibold text-base font-mono transition-colors cursor-pointer">
              2
            </button>
            <button id="btn-calc-3" type="button" onClick={() => handleInput('3')} className="h-11 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface font-semibold text-base font-mono transition-colors cursor-pointer">
              3
            </button>
            <button id="btn-calc-add" type="button" onClick={() => handleOperator('+')} className="h-11 rounded-lg bg-surface-container-high hover:bg-surface-container-highest border border-outline-variant text-on-surface font-semibold text-base transition-colors cursor-pointer">
              +
            </button>

            {/* Row 5 */}
            <button id="btn-calc-0" type="button" onClick={() => handleInput('0')} className="h-11 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface font-semibold text-base font-mono transition-colors cursor-pointer">
              0
            </button>
            <button id="btn-calc-decimal" type="button" onClick={() => handleInput('.')} className="h-11 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant text-on-surface font-semibold text-base font-mono transition-colors cursor-pointer">
              .
            </button>
            <button id="btn-calc-backspace" type="button" onClick={handleBackspace} className="h-11 rounded-lg bg-surface-container-high hover:bg-surface-container-highest text-on-surface flex items-center justify-center transition-colors cursor-pointer" aria-label="Hapus Angka Terakhir">
              <Delete size={18} />
            </button>
            <button id="btn-calc-equals" type="button" onClick={handleEvaluate} className="h-11 rounded-lg bg-primary hover:bg-primary-hover text-on-primary font-bold text-lg transition-colors cursor-pointer">
              =
            </button>
          </section>
        </div>
      </section>
    </ModalDialog>
  );
}
