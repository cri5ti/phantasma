// The idea board as shown inside the Storyboard tab and the Lyrics drawer: the Plan canvas on the default board
// (`storyboard.board`). The board itself lives in src/editor/plan/ — this keeps the old import path alive.
import React from 'react';
import { MAIN } from '../core/plan';
import { PlanCanvas } from './plan/Canvas';

export { applyToShot } from './plan/actions';
export const Board: React.FC = () => <PlanCanvas boardId={MAIN} embedded />;
