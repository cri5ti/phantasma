// A timeline snapshot saved before Color, Tones and Channels became one effect, loaded now.
import assert from 'node:assert/strict';
import { produce } from 'immer';
import { scopeById } from '../../src/editor/history/scopes';
import type { Project } from '../../src/core/types';
import { it } from '../each';

it('grade: an old snapshot is converted when it is loaded', () => {
  const now = { layers: [], tracks: [] } as unknown as Project;
  const snap = { layers: [{ id: 'a', effects: [{ id: 'x', type: 'channels', enabled: true, params: { gRLift: 0.1 } }, { id: 'y', type: 'tones', enabled: true, params: { gBlacks: 0.1 } }] }], tracks: [] };
  const after = produce(now, (d) => scopeById('timeline')!.snapshots!.apply(d, snap));
  assert.deepEqual(after.layers[0].effects, [{ id: 'x', type: 'color', enabled: true, params: { gROff: 0.1, gBlacks: 0.1 } }]);
  assert.equal(snap.layers[0].effects.length, 2, 'the snapshot itself is left as it was');
});
