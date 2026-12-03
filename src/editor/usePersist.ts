// Per-browser settings shared by several screens.
import { useState } from 'react';
import type { LLMChoice } from './storyActions';

const ls = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

export function usePersist<T>(k: string, d: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => ls.get(k, d));
  return [v, (x: T) => { setV(x); ls.set(k, x); }];
}

export const useLLM = () => usePersist<LLMChoice>('mv.llm', { provider: 'claude' });
