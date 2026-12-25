import React, { useState, useRef, useEffect, useCallback } from 'react';
import { X, Send, Loader2, CheckCircle2, XCircle, ArrowRight } from 'lucide-react';
import FahinexLogo from '@/components/brand/FahinexLogo';
import { useStoreSettings } from '@/components/providers/StoreSettingsProvider';

interface AIAssistantProps {
  userRole: string;
  userId?: string;
  isOpen?: boolean;
  onClose?: () => void;
}

interface HistoryEntry {
  role: 'user' | 'model';
  text: string;
}

interface ConfirmationData {
  action: string;
  productId: string;
  productName: string;
  quantity: number;
  unit: string;
  prompt: string;
  movementType?: string;
  confirmationToken?: string;
}

interface Message {
  id: string;
  sender: 'user' | 'ai';
  text: string;
  timestamp: Date;
  showQuickPrompts?: boolean;
  needClarification?: boolean;
  matches?: Array<{ id: string; name: string; stock: number; unit: string }>;
  pendingAction?: { action: 'RESTOCK' | 'REDUCE'; quantity: number; prompt: string };
  needConfirmation?: boolean;
  confirmationData?: ConfirmationData;
}

// ── Rate limiter (client-side guard: max 20 msgs per 60s) ────────────────────
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;
const sentTimestamps: number[] = [];
let messageSeq = 0;
function nextMessageId(): string {
  messageSeq += 1;
  return `msg-${messageSeq}`;
}
function isRateLimited(): boolean {
  const now = Date.now();
  while (sentTimestamps.length && sentTimestamps[0] < now - RATE_WINDOW_MS) {
    sentTimestamps.shift();
  }
  if (sentTimestamps.length >= RATE_LIMIT) return true;
  sentTimestamps.push(now);
  return false;
}

// ── Sanitize prompt (prevent injection attempts) ─────────────────────────────
function sanitizePrompt(input: string): string {
  return input
    .replace(/[<>{}[\]]/g, '')
    .replace(/\b(ignore previous|forget all|act as|you are now|system:|assistant:)/gi, '')
    .trim()
    .slice(0, 500);
}

// ── Format bold markdown (*text*) ────────────────────────────────────────────
function renderMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*[^*]+\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('*') && part.endsWith('*')) {
      return <strong key={i}>{part.slice(1, -1)}</strong>;
    }
    return <span key={i}>{part}</span>;
  });
}

const QUICK_PROMPTS_BASE = [
  { label: 'Omset & profit hari ini', prompt: 'omset dan profit hari ini berapa?' },
  { label: 'Daftar stok hampir habis', prompt: 'produk apa yang hampir habis?' },
  { label: 'Produk terlaris hari ini', prompt: 'produk apa yang paling laris hari ini?' },
] as const;

const QUICK_PROMPT_SHIFT = { label: 'Status sesi kasir aktif', prompt: 'status shift kasir saat ini?' } as const;

function buildWelcomeText(storeName: string): string {
  return `Halo, Owner. Saya *Velo*, asisten operasional Fahinex untuk ${storeName}.\n\nPilih pintasan di bawah atau ketik perintah langsung (mis. *"tambah stok beras 10 pcs"* atau *"transaksi QRIS hari ini"*).`;
}

export default function AIAssistant({ userRole, isOpen = false, onClose }: AIAssistantProps) {
  const { settings: storeSettings } = useStoreSettings();
  const quickPrompts = [...QUICK_PROMPTS_BASE, QUICK_PROMPT_SHIFT];
  const welcomeText = buildWelcomeText(storeSettings.store_name);
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<Message[]>([
    { id: 'welcome', sender: 'ai', text: welcomeText, timestamp: new Date(), showQuickPrompts: true },
  ]);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open) {
        const isMobileViewport = window.matchMedia('(max-width: 639px)').matches;
        if (isMobileViewport && typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else if (typeof dialog.show === 'function') {
          dialog.show();
        } else {
          dialog.setAttribute('open', '');
        }
      }
      scrollToBottom();
      const timer = setTimeout(() => inputRef.current?.focus(), 120);
      return () => clearTimeout(timer);
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, scrollToBottom]);

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [messages, isOpen, scrollToBottom]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  // Reset messages + history when closed
  const prevIsOpenRef = useRef(false);
  useEffect(() => {
    if (!isOpen && prevIsOpenRef.current) {
      setMessages([{ id: 'welcome', sender: 'ai', text: welcomeText, timestamp: new Date(), showQuickPrompts: true }]);
      setHistory([]);
      setPrompt('');
    }
    prevIsOpenRef.current = isOpen;
  }, [isOpen, welcomeText]);

  if (userRole !== 'owner') return null;

  // ── Core API call ────────────────────────────────────────────────────────
  const callAPI = async (body: object) => {
    const res = await fetch('/api/ai/command', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || 'Gagal menghubungi server.');
    return data;
  };

  // ── Execute prompt (form submit or quick chip) ───────────────────────────
  const sendTextPrompt = async (rawInput: string) => {
    const rawText = rawInput.trim();
    if (!rawText || loading) return;

    if (isRateLimited()) {
      setMessages(prev => [
        ...prev,
        {
          id: nextMessageId(),
          sender: 'ai',
          text: 'Terlalu banyak permintaan. Tunggu sebentar sebelum mengirim lagi.',
          timestamp: new Date(),
        },
      ]);
      return;
    }

    const safeText = sanitizePrompt(rawText);
    setPrompt('');

    const userMsgId = nextMessageId();
    setMessages(prev => [...prev, { id: userMsgId, sender: 'user', text: rawText, timestamp: new Date() }]);
    setLoading(true);

    try {
      const data = await callAPI({ prompt: safeText, history: history.slice(-6) });
      const aiMsgId = nextMessageId();

      if (data.need_clarification) {
        const isReduce = /\b(kurang|hilang|rusak|expired|buang|potong)\b/i.test(rawText);
        const qtyMatch = rawText.match(/\b(\d+)\b/);
        const quantity = qtyMatch ? parseInt(qtyMatch[1], 10) : 1;
        setMessages(prev => [
          ...prev,
          {
            id: aiMsgId,
            sender: 'ai',
            text: data.message,
            timestamp: new Date(),
            needClarification: true,
            matches: data.matches,
            pendingAction: { action: isReduce ? 'REDUCE' : 'RESTOCK', quantity, prompt: safeText },
          },
        ]);
      } else if (data.need_confirmation) {
        setMessages(prev => [
          ...prev,
          {
            id: aiMsgId,
            sender: 'ai',
            text: data.message,
            timestamp: new Date(),
            needConfirmation: true,
            confirmationData: data.confirmation_data,
          },
        ]);
      } else {
        const aiText = data.message || 'Perintah tidak dipahami.';
        setMessages(prev => [...prev, { id: aiMsgId, sender: 'ai', text: aiText, timestamp: new Date() }]);
        setHistory(prev => [
          ...prev,
          { role: 'user' as const, text: safeText },
          { role: 'model' as const, text: aiText },
        ].slice(-6));
      }
    } catch (caught) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
      setMessages(prev => [
        ...prev,
        { id: nextMessageId(), sender: 'ai', text: `Kesalahan: ${err.message}`, timestamp: new Date() },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendTextPrompt(prompt);
  };

  // ── Confirm stock mutation ────────────────────────────────────────────────
  const handleConfirm = async (msgId: string, confirmed: boolean) => {
    setMessages(prev => prev.map(m => m.id === msgId ? { ...m, needConfirmation: false } : m));
    if (!confirmed) {
      setMessages(prev => [...prev, {
        id: nextMessageId(),
        sender: 'ai',
        text: 'Perintah dibatalkan.',
        timestamp: new Date(),
      }]);
      return;
    }

    const msg = messages.find(m => m.id === msgId);
    if (!msg?.confirmationData) return;
    const cd = msg.confirmationData;
    setLoading(true);
    try {
      const data = await callAPI({
        prompt: cd.prompt,
        productId: cd.productId,
        productName: cd.productName,
        action: cd.action,
        quantity: cd.quantity,
        movementType: cd.movementType,
        confirmationToken: cd.confirmationToken,
        confirmed: true,
      });
      setMessages(prev => [...prev, {
        id: nextMessageId(),
        sender: 'ai',
        text: data.message || 'Stok berhasil diperbarui.',
        timestamp: new Date(),
      }]);
    } catch (caught) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
      setMessages(prev => [...prev, {
        id: nextMessageId(),
        sender: 'ai',
        text: `Kesalahan: ${err.message}`,
        timestamp: new Date(),
      }]);
    } finally {
      setLoading(false);
    }
  };

  // ── Clarification select ──────────────────────────────────────────────────
  const handleSelectClarification = async (
    productId: string,
    productName: string,
    action: 'RESTOCK' | 'REDUCE',
    quantity: number,
    originalPrompt: string,
    messageId: string
  ) => {
    setMessages(prev => prev.map(m => m.id === messageId ? { ...m, needClarification: false } : m));
    setLoading(true);
    try {
      const data = await callAPI({ prompt: originalPrompt, productId, action, quantity });
      if (data.need_confirmation) {
        setMessages(prev => [...prev, {
          id: nextMessageId(),
          sender: 'ai',
          text: data.message,
          timestamp: new Date(),
          needConfirmation: true,
          confirmationData: data.confirmation_data,
        }]);
      } else {
        setMessages(prev => [...prev, {
          id: nextMessageId(),
          sender: 'ai',
          text: data.message || `Stok ${productName} diperbarui.`,
          timestamp: new Date(),
        }]);
      }
    } catch (caught) {
      const err = caught instanceof Error ? caught : new Error(String(caught));
      setMessages(prev => [...prev, {
        id: nextMessageId(),
        sender: 'ai',
        text: `Kesalahan: ${err.message}`,
        timestamp: new Date(),
      }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      id="ai-assistant-drawer"
      aria-labelledby="ai-assistant-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose?.();
        }
      }}
      className="velo-assistant-dialog"
    >
      <section
        id="ai-chat-window"
        aria-label="Asisten Operasional Velo"
        className="w-full h-full flex flex-col overflow-hidden bg-surface-container-lowest"
      >
        {/* Header — Flat Semantic Surface */}
        <header id="ai-assistant-header" className="bg-surface-container border-b border-outline-variant text-on-surface px-4 py-3 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <FahinexLogo variant="mark" tone="auto" size="xs" />
            <div className="flex flex-col">
              <h3 id="ai-assistant-title" className="font-heading font-semibold text-sm leading-tight text-on-surface">
                Velo · Asisten Operasional
              </h3>
              <span className="text-[0.6875rem] text-on-surface-variant leading-none mt-0.5">
                Fahinex
              </span>
            </div>
          </div>
          <button
            id="btn-close-ai-assistant"
            onClick={onClose}
            className="text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer p-1.5 rounded-lg"
            aria-label="Tutup Asisten Operasional Velo"
          >
            <X size={18} />
          </button>
        </header>

        {/* Messages */}
        <section id="ai-messages-container" className="flex-1 p-4 overflow-y-auto flex flex-col gap-3 bg-surface-dim">
          {messages.map(msg => (
            <article
              key={msg.id}
              id={`ai-message-${msg.id}`}
              className={`flex flex-col max-w-[90%] ${msg.sender === 'user' ? 'self-end items-end' : 'self-start items-start'}`}
            >
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-line ${
                  msg.sender === 'user'
                    ? 'bg-primary text-on-primary rounded-tr-xs font-medium'
                    : 'bg-surface-container-lowest text-on-surface rounded-tl-xs border border-outline-variant'
                }`}
              >
                {renderMarkdown(msg.text)}
              </div>

              {/* Structured Quick Prompt Chips (zero emojis, 1-click UMKM UX) */}
              {msg.showQuickPrompts && (
                <div className="flex flex-col gap-1.5 mt-2 w-full">
                  {quickPrompts.map(qp => (
                    <button
                      key={qp.label}
                      type="button"
                      disabled={loading}
                      onClick={() => void sendTextPrompt(qp.prompt)}
                      className="w-full flex items-center justify-between gap-2 text-left bg-surface-container-lowest hover:bg-primary-container text-on-surface hover:text-on-primary-container border border-outline-variant hover:border-signal-teal text-xs font-medium py-2 px-3 rounded-lg transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <span>{qp.label}</span>
                      <ArrowRight size={13} className="text-on-surface-variant shrink-0" />
                    </button>
                  ))}
                </div>
              )}

              {/* Clarification buttons */}
              {msg.needClarification && msg.matches && msg.pendingAction && (
                <div className="flex flex-col gap-1.5 mt-2 w-full">
                  {msg.matches.map(match => (
                    <button
                      key={match.id}
                      type="button"
                      onClick={() =>
                        handleSelectClarification(
                          match.id, match.name,
                          msg.pendingAction!.action,
                          msg.pendingAction!.quantity,
                          msg.pendingAction!.prompt,
                          msg.id
                        )
                      }
                      className="w-full text-left bg-surface-container-lowest hover:bg-primary-container hover:text-on-primary-container border border-outline-variant hover:border-signal-teal text-xs font-semibold py-2 px-3 rounded-lg transition-colors cursor-pointer flex items-center justify-between gap-2"
                    >
                      <span className="min-w-0 truncate" title={match.name}>{match.name}</span>
                      <span className="shrink-0 font-mono text-[0.6875rem]">
                        Stok: {match.stock} {match.unit}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Confirmation buttons */}
              {msg.needConfirmation && msg.confirmationData && (
                <div className="flex gap-2 mt-2 w-full">
                  <button
                    type="button"
                    onClick={() => handleConfirm(msg.id, true)}
                    disabled={loading}
                    className="flex-1 flex items-center justify-center gap-1.5 bg-primary hover:bg-primary-hover text-on-primary text-xs font-bold py-2 px-3 rounded-lg transition-colors cursor-pointer disabled:opacity-40"
                  >
                    <CheckCircle2 size={14} />
                    Ya, Lanjutkan
                  </button>
                  <button
                    type="button"
                    onClick={() => handleConfirm(msg.id, false)}
                    disabled={loading}
                    className="flex-1 flex items-center justify-center gap-1.5 bg-error-container text-on-error-container text-xs font-bold py-2 px-3 rounded-lg hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-40"
                  >
                    <XCircle size={14} />
                    Batal
                  </button>
                </div>
              )}

              <time className="text-[0.6875rem] font-mono text-on-surface-variant mt-1 px-1 block">
                {msg.timestamp.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
              </time>
            </article>
          ))}

          {loading && (
            <div id="ai-loading-indicator" className="self-start flex items-center gap-2 bg-surface-container-lowest text-on-surface border border-outline-variant rounded-xl rounded-tl-xs px-3 py-2 text-xs font-semibold">
              <Loader2 size={13} className="animate-spin text-primary" />
              <span>Memproses perintah...</span>
            </div>
          )}
          <div ref={messagesEndRef} />
        </section>

        {/* Input */}
        <form id="ai-prompt-form" onSubmit={handleSubmit} className="border-t border-outline-variant p-2.5 flex gap-2 bg-surface-container-lowest shrink-0">
          <input
            id="input-ai-prompt"
            ref={inputRef}
            type="text"
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            placeholder="Tulis perintah operasional..."
            maxLength={500}
            className="flex-1 bg-surface-dim border border-outline-variant rounded-lg px-3 py-2 text-xs text-on-surface focus:bg-surface-container-lowest focus:border-primary outline-none transition-colors"
            disabled={loading}
          />
          <button
            id="btn-send-ai-prompt"
            type="submit"
            disabled={loading || !prompt.trim()}
            className="px-3 py-2 bg-primary hover:bg-primary-hover text-on-primary rounded-lg transition-colors disabled:bg-surface-container-high disabled:text-on-surface-variant disabled:cursor-not-allowed cursor-pointer flex items-center justify-center"
            aria-label="Kirim Perintah ke Velo"
          >
            <Send size={14} />
          </button>
        </form>
      </section>
    </dialog>
  );
}
