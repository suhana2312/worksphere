'use client';

import { useEffect, useRef, useState } from 'react';
import { Bot, History, Send, Square, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { Citation } from '@worksphere/shared';
import { API_BASE, apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth';

interface ChatMessage {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: Citation[];
  confidence?: number;
  degraded?: boolean;
  blocked?: boolean;
  feedback?: -1 | 1;
  correctionSaved?: boolean;
}

interface ConversationSummary {
  id: string;
  title: string;
  updated_at: string;
}

export function AiAssistantDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { accessToken } = useAuth();
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [correctionText, setCorrectionText] = useState('');
  const [correctingIndex, setCorrectingIndex] = useState<number | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open || !accessToken) return;
    void apiFetch<ConversationSummary[]>('/ai/conversations', { token: accessToken })
      .then(setConversations)
      .catch(() => undefined);
  }, [open, accessToken]);

  if (!open) return null;

  const loadConversation = async (id: string) => {
    try {
      const rows = await apiFetch<Array<{ id: string; role: 'user' | 'assistant'; content: string; citations: Citation[]; confidence: number }>>(
        `/ai/conversations/${id}/messages`,
        { token: accessToken }
      );
      setConversationId(id);
      setMessages(rows.map((r) => ({ id: r.id, role: r.role, content: r.content, citations: r.citations, confidence: r.confidence })));
      setShowHistory(false);
    } catch {
      setError('Could not load conversation history.');
    }
  };

  const stopStream = () => {
    abortRef.current?.abort();
    setStreaming(false);
  };

  const sendQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    if (!q || streaming) return;
    setError(null);
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: q }, { role: 'assistant', content: '' }]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch(`${API_BASE}/ai/query`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({ query: q, conversationId, stream: true }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message ?? 'AI assistant is currently unavailable.');
      }

      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            if (!frame.startsWith('data:')) continue;
            const payload = JSON.parse(frame.slice(5).trim());
            if (payload.type === 'token') {
              setMessages((prev) => {
                const copy = [...prev];
                copy[copy.length - 1] = {
                  ...copy[copy.length - 1],
                  content: copy[copy.length - 1].content + payload.content,
                };
                return copy;
              });
            } else if (payload.type === 'done') {
              setConversationId(payload.meta.conversationId);
              setMessages((prev) => {
                const copy = [...prev];
                copy[copy.length - 1] = {
                  id: payload.meta.messageId,
                  role: 'assistant',
                  content: payload.meta.answer,
                  citations: payload.meta.citations,
                  confidence: payload.meta.confidence,
                  degraded: payload.meta.degraded,
                };
                return copy;
              });
            }
          }
        }
      } else {
        const json = await res.json();
        const data = json.data;
        if (data.conversationId) setConversationId(data.conversationId);
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = {
            id: data.messageId,
            role: 'assistant',
            content: data.answer,
            citations: data.citations,
            confidence: data.confidence,
            blocked: data.blocked,
            degraded: data.degraded,
          };
          return copy;
        });
      }
      void apiFetch<ConversationSummary[]>('/ai/conversations', { token: accessToken })
        .then(setConversations)
        .catch(() => undefined);
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = {
            ...copy[copy.length - 1],
            content: copy[copy.length - 1].content + '\n\n[Generation cancelled]',
          };
          return copy;
        });
      } else {
        setError((err as Error).message || 'AI unavailable — core WorkSphere workflows remain unaffected.');
        setMessages((prev) => prev.slice(0, -1));
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const sendFeedback = async (msgIndex: number, rating: -1 | 1, note?: string) => {
    const msg = messages[msgIndex];
    if (!msg?.id) return;
    await apiFetch(`/ai/messages/${msg.id}/feedback`, {
      method: 'POST',
      token: accessToken,
      body: JSON.stringify({ rating, ...(note ? { note } : {}) }),
    }).catch(() => undefined);
    setMessages((prev) =>
      prev.map((m, i) => (i === msgIndex ? { ...m, feedback: rating, correctionSaved: Boolean(note) } : m))
    );
    if (note) {
      setCorrectingIndex(null);
      setCorrectionText('');
    }
  };

  return (
    <div
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-slate-800 bg-slate-900 shadow-2xl"
      role="dialog"
      aria-modal="true"
      aria-label="WorkSphere AI Assistant"
    >
      <div className="flex h-16 items-center justify-between border-b border-slate-800 px-5">
        <div className="flex items-center gap-2.5">
          <Bot className="h-5 w-5 text-indigo-400" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold">Grounded AI Assistant</h2>
            <p className="text-[11px] text-slate-400">Hybrid vector+FTS · role-scoped</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Toggle conversation history"
            onClick={() => setShowHistory((v) => !v)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800"
          >
            <History className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Close AI Assistant"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {showHistory && (
        <div className="max-h-48 overflow-y-auto border-b border-slate-800 bg-slate-950/90 p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Recent Conversations</p>
            <button
              type="button"
              onClick={() => {
                setConversationId(undefined);
                setMessages([]);
                setShowHistory(false);
              }}
              className="text-[10px] text-indigo-400 hover:underline"
            >
              + New chat
            </button>
          </div>
          {conversations.length === 0 ? (
            <p className="text-xs text-slate-500">No saved conversations yet.</p>
          ) : (
            <ul className="space-y-1">
              {conversations.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => void loadConversation(c.id)}
                    className="w-full truncate rounded px-2 py-1 text-left text-xs text-slate-300 hover:bg-slate-800"
                  >
                    {c.title}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {messages.length === 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400">
            Ask about overdue tasks, blockers, policies, or project health. Verified records are cited explicitly; AI guidance is marked as a suggestion.
          </div>
        )}
        {messages.map((msg, i) => (
          <div
            key={i}
            className={`rounded-xl p-3.5 text-sm leading-relaxed ${
              msg.role === 'user'
                ? 'ml-8 bg-indigo-600/20 text-indigo-100 ring-1 ring-inset ring-indigo-500/30'
                : msg.blocked
                  ? 'mr-4 border border-amber-500/40 bg-amber-950/30 text-amber-100'
                  : 'mr-4 border border-slate-800 bg-slate-950/80 text-slate-200'
            }`}
          >
            <div className="whitespace-pre-wrap">{msg.content || (streaming ? 'Thinking…' : '')}</div>
            {msg.citations && msg.citations.length > 0 && (
              <div className="mt-3 space-y-1.5 border-t border-slate-800 pt-2.5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Verified Sources ({msg.citations.length}) · Confidence {Math.round((msg.confidence ?? 0) * 100)}%
                </p>
                {msg.citations.map((c) => (
                  <div key={c.sourceId} className="rounded bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-300">
                    <span className="font-mono font-semibold text-indigo-300">{c.sourceId}</span> — {c.title}
                  </div>
                ))}
              </div>
            )}
            {msg.role === 'assistant' && msg.id && (
              <div className="mt-2.5 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-slate-500">Helpful?</span>
                  <button
                    type="button"
                    aria-label="Mark response helpful"
                    onClick={() => void sendFeedback(i, 1)}
                    className={`rounded p-1 hover:bg-slate-800 ${msg.feedback === 1 ? 'text-emerald-400' : 'text-slate-500'}`}
                  >
                    <ThumbsUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Mark response unhelpful"
                    onClick={() => void sendFeedback(i, -1)}
                    className={`rounded p-1 hover:bg-slate-800 ${msg.feedback === -1 ? 'text-rose-400' : 'text-slate-500'}`}
                  >
                    <ThumbsDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCorrectingIndex(correctingIndex === i ? null : i)}
                    className="ml-auto text-[10px] text-indigo-400 hover:underline"
                  >
                    {msg.correctionSaved ? 'Correction saved' : 'Suggest correction'}
                  </button>
                </div>
                {correctingIndex === i && (
                  <div className="flex gap-1.5">
                    <input
                      value={correctionText}
                      onChange={(e) => setCorrectionText(e.target.value)}
                      placeholder="Provide the correct fact or context…"
                      className="flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => void sendFeedback(i, -1, correctionText)}
                      className="rounded bg-indigo-600 px-2 py-1 text-[10px] font-semibold text-white"
                    >
                      Save
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
        {error && (
          <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">
            {error}
          </div>
        )}
      </div>

      <form onSubmit={sendQuery} className="border-t border-slate-800 p-4">
        <div className="flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about blockers, tasks, or risks…"
            aria-label="AI prompt input"
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
          />
          {streaming ? (
            <button type="button" onClick={stopStream} aria-label="Stop streaming" className="rounded-lg bg-rose-600 px-3 py-2 text-white hover:bg-rose-500">
              <Square className="h-4 w-4" />
            </button>
          ) : (
            <button type="submit" aria-label="Send prompt" className="rounded-lg bg-indigo-600 px-3 py-2 text-white hover:bg-indigo-500 disabled:opacity-50" disabled={!input.trim()}>
              <Send className="h-4 w-4" />
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
