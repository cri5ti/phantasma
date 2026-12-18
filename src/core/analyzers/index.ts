// The analyzers (see types.ts): run them all (or the ones switched on) over a project.
import { blank } from './blank';
import { coverage } from './coverage';
import { crossfade } from './crossfade';
import { frameRate } from './frameRate';
import { invisible } from './invisible';
import { loopTail } from './loopTail';
import { lyricsBrief } from './lyricsBrief';
import type { Analyzer, AnalyzerCtx, AnalyzerResult } from './types';

export type { Analyzer, AnalyzerCtx, AnalyzerResult, Issue } from './types';

/** in the order the "!" menu lists them */
export const ANALYZERS: Analyzer[] = [loopTail, blank, coverage, invisible, crossfade, frameRate, lyricsBrief];

/** run the analyzers `on` accepts; one that crashes on odd project data reports that, and the rest still run */
export function runAnalyzers(ctx: AnalyzerCtx, on: (id: string) => boolean = () => true): AnalyzerResult[] {
  return ANALYZERS.filter((a) => on(a.id)).map((analyzer) => {
    try {
      return { analyzer, issues: analyzer.run(ctx) };
    } catch (e) {
      return { analyzer, issues: [], error: e instanceof Error ? e.message : String(e) };
    }
  });
}
