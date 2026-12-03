// The Plan's main board as shown in the Lyrics drawer: the Plan canvas on `storyboard.board`.
// The board itself lives in src/editor/plan/.
import React from 'react';
import { MAIN } from '../core/plan';
import { PlanCanvas } from './plan/Canvas';

export const Board: React.FC = () => <PlanCanvas boardId={MAIN} embedded />;
