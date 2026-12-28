// AI: which models the chats and agents use, generation defaults and limits (this computer, every project).
// Accounts and keys are still read from .env (the page is a placeholder).
import { page } from './types';

const m = page('ai-models', 'app', 'Chats and agents');
const scr = m.in('Per screen');
const sound = m.in('Lyrics');

/** an LLM choice: 'claude' / 'openai' alone (its default model) or 'claude:<model>' — '' on a screen: the default */
export const LLM_SCREENS = ['plan', 'lyrics', 'analysis', 'ideas'] as const;

export const aiModels = {
  'ai.llm': m.text('Default model', 'claude', { hidden: true }),
  'ai.claudeModel': m.text('Claude model', 'claude-opus-5-5', { env: 'MV_CLAUDE_MODEL', hidden: true }),
  'ai.openaiModels': m.list('OpenAI models', ['gpt-5'], { env: 'OPENAI_MODELS', help: 'Offered in the pickers; the first is the default OpenAI model.' }),
  'ai.effort': m.select('Thinking effort', 'medium', [
    { value: 'low', label: 'Low: faster, cheaper' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High: better, slower' },
  ], { help: 'Claude’s effort and OpenAI’s reasoning, for every chat and agent. Medium leaves OpenAI at the model’s own default; the Plan ideas chat thinks a step less (low at medium). OpenAI models without reasoning take only Medium.' }),
  'ai.maxTokens': m.num('Longest answer', 64000, { min: 1000, max: 128000, step: 1000, unit: 'tokens', help: 'The card tools and the lyrics chat may write this much. The Plan agent (32 000) and the ideas chat (4 096, 12 000 with a skill) keep their own smaller limits, never above this.' }),

  // which screen is which: src/editor/usePersist.ts (LLMScreen)
  'ai.llm.plan': scr.text('Card tools and skills', '', { hidden: true, help: 'Split, merge and ask on a board’s cards; Generate → Text and skills when no model is picked there.' }),
  'ai.llm.lyrics': scr.text('Lyrics chat', '', { hidden: true }),
  'ai.llm.analysis': scr.text('Lyrics analysis', '', { hidden: true, help: 'The meaning of each block: emotion, imagery, narrative.' }),
  'ai.llm.ideas': scr.text('Plan chat', '', { hidden: true, help: 'The Plan AI panel: ideas, and acting on the plan with its tools.' }),

  'ai.transcribeModel': sound.text('Transcription model', 'whisper-1', { env: 'MV_TRANSCRIBE_MODEL', help: 'The OpenAI model that writes down a song’s lyrics.' }),
  'ai.separation': sound.select('Vocal separation', 'htdemucs', [
    { value: 'htdemucs', label: 'htdemucs (fast)' },
    { value: 'htdemucs_ft', label: 'htdemucs_ft (cleaner, ~4× slower)' },
    { value: 'mdx_extra', label: 'mdx_extra' },
  ], { help: 'The Demucs model that isolates the vocals before transcription.' }),
};

const g = page('ai-generation', 'app', 'Defaults');
const spend = g.in('Spending');
const local = g.in('Local pictures');
const prices = g.in('OpenAI picture prices');
const wait = g.in('Waiting');

export const aiGeneration = {
  /** '' = automatic: the free mock (nothing paid until picked), else the first gateway set up. The Generate bar's picker sets it */
  'gen.gateway.text': g.text('Text', '', { hidden: true }),
  'gen.gateway.image': g.text('Pictures', '', { hidden: true }),
  'gen.gateway.video': g.text('Videos', '', { hidden: true }),
  'gen.gateway.audio': g.text('Audio', '', { hidden: true }),
  /** the Generate bar's remembered choices (tab, models, parameters, favourites, sorting; never the count): was localStorage mv.gen */
  'gen.bar': g.json<Record<string, unknown>>('Generate bar', {}),

  'gen.confirmAbove': spend.num('Ask before spending more than', 0, { min: 0, max: 1000, step: 0.5, unit: 'USD a click', help: 'The Generate bar asks before sending when its estimate is higher. 0: never ask.' }),
  'gen.maxPerClick': spend.num('Requests at most per click', 8, { min: 1, max: 64, step: 1, help: 'The Generate bar’s count, and what an agent may ask for at once.' }),
  'gen.concurrency': spend.num('Requests running at once', 0, { min: 0, max: 64, step: 1, help: 'Per gateway; the others wait their turn. 0: no limit.' }),

  'gen.localSize': local.select('Size', '16:9', [
    { value: '256', label: '256² (thumbnail)' }, { value: '384', label: '384² (draft)' }, { value: '640:16:9', label: '640×352 (16:9 draft)' },
    { value: '512', label: '512²' }, { value: '768', label: '768²' }, { value: '1024', label: '1024²' },
    { value: '16:9', label: '1024×576 (16:9)' }, { value: '9:16', label: '576×1024 (9:16)' }, { value: '1280', label: '1280×768' },
  ], { help: 'DreamLite on this computer, in the AI panel and the inspector.' }),
  'gen.localSteps': local.num('Steps', 4, { min: 1, max: 12, step: 1, help: 'The model is distilled for 4: 2 is a quick draft, more adds little. The AI panel’s menu sets it too.' }),

  'gen.price.text': prices.num('Text in', 5, { min: 0, max: 1000, step: 0.1, unit: 'USD / 1M tokens' }),
  'gen.price.image': prices.num('Pictures in', 8, { min: 0, max: 1000, step: 0.1, unit: 'USD / 1M tokens' }),
  'gen.price.out': prices.num('Pictures out', 30, { min: 0, max: 1000, step: 0.1, unit: 'USD / 1M tokens' }),
  'gen.price.asOf': prices.text('Prices as of', '2026-12-05', { help: 'For cost estimates of gpt-image models; APIMart prices are read live.' }),

  'gen.pollSecs': wait.num('Check progress every', 2, { min: 0.5, max: 60, step: 0.5, unit: 's' }),
  'gen.pollVideoSecs': wait.num('Check video progress every', 4, { min: 0.5, max: 120, step: 0.5, unit: 's' }),
  'gen.giveUpMin': wait.num('Give up on a task after', 60, { min: 1, max: 1440, step: 5, unit: 'min', help: 'Slow video models can need more than an hour.' }),
};

const ag = page('ai-agents', 'app', 'The in-app agent');
const mcp = ag.in('MCP agents');
const ctx = ag.in('What the chats are sent');

export const aiAgents = {
  'agent.maxSteps': ag.num('Tool rounds at most', 30, { min: 1, max: 500, step: 1, help: 'A long Plan block-out can need more.' }),
  'agent.toolTimeout': ag.num('One tool may take', 120, { min: 5, max: 3600, step: 5, unit: 's' }),

  'mcp.toolTimeout': mcp.num('One tool may take', 300, { min: 5, max: 3600, step: 5, unit: 's' }),
  'mcp.waitDefault': mcp.num('Wait for a generation', 120, { min: 0, max: 3600, step: 10, unit: 's' }),
  'mcp.waitMax': mcp.num('Wait at most', 900, { min: 10, max: 7200, step: 30, unit: 's' }),
  'mcp.batchMax': mcp.num('Generations in one batch', 20, { min: 1, max: 200, step: 1 }),

  'ctx.pinnedCards': ctx.num('Pinned cards', 20, { min: 0, max: 500, step: 1 }),
  'ctx.boardCards': ctx.num('Cards of the board', 60, { min: 0, max: 2000, step: 10 }),
  'ctx.cardChars': ctx.num('Characters of a card', 600, { min: 50, max: 20000, step: 50 }),
  'ctx.quickPrompts': ctx.list('Lyrics chat quick prompts', ['Tighten these lines', 'Give me 3 alternatives', 'Less literal, more imagery', 'Fix the meter to match verse 1', 'Suggest layers for this block', 'Draft a chorus hook'], { help: 'The buttons under the lyrics chat, one per line.' }),
};
