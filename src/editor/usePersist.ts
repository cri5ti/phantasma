// Per-browser settings shared by several screens, and the language model each AI screen uses.
import { useState } from 'react';
import type { LLM_SCREENS } from '../core/settings';
import type { LLMChoice } from './mediaActions';
import { getSetting, setSetting, useSetting } from './settingsStore';

const ls = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

export function usePersist<T>(k: string, d: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => ls.get(k, d));
  return [v, (x: T) => { setV(x); ls.set(k, x); }];
}

/**
 * The AI screens, each with its own model (Settings → AI → Models → Per screen; unset = the default model):
 *   plan      the card tools on a board (split, merge, ask), and Generate → Text / skills when no model is picked there
 *   ideas     the Plan AI panel's chat (brainstorming, and acting on the plan with its tools on)
 *   lyrics    the Lyrics chat
 *   analysis  the lyrics' meaning analysis (the profile, the timeline's emotion lane)
 */
export type LLMScreen = (typeof LLM_SCREENS)[number];

/** a setting's text as a choice: 'claude' / 'openai' (that provider's default model) or 'claude:<model>' */
export const parseLLM = (v: string): LLMChoice => {
  const i = v.indexOf(':');
  const p = (i < 0 ? v : v.slice(0, i)).trim(), model = i < 0 ? '' : v.slice(i + 1).trim();
  return { provider: p === 'openai' ? 'openai' : 'claude', ...(model ? { model } : {}) };
};
export const llmText = (c: LLMChoice) => (c.model ? `${c.provider}:${c.model}` : c.provider);

/** a screen's model now (outside React) */
export const llmFor = (screen: LLMScreen): LLMChoice => parseLLM(getSetting(`ai.llm.${screen}`) || getSetting('ai.llm'));

/** a screen's model, and its picker's setter (which sets that screen's choice) */
export function useLLM(screen: LLMScreen): [LLMChoice, (c: LLMChoice) => void] {
  const own = useSetting(`ai.llm.${screen}`);
  const def = useSetting('ai.llm');
  return [parseLLM(own || def), (c) => setSetting(`ai.llm.${screen}`, llmText(c))];
}
