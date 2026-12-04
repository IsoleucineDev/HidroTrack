import { runSimulation } from './sim';
import type { ForcingChange, SimConfig } from './sim';

self.onmessage = ({ data }: MessageEvent<{ config: SimConfig; changes: ForcingChange[]; preview: boolean }>) => {
  try {
    const result = runSimulation(data.config, data.changes, data.preview ? (preview) => self.postMessage({ preview }) : undefined);
    const { trajectories } = result;
    const transfer = new Set<Transferable>([result.cellContact.buffer, trajectories.samples.buffer,
      trajectories.releaseSteps.buffer, trajectories.strandedHours.buffer]);
    for (const { conc, prob } of result.frames) {
      for (const field of [conc, prob]) {
        if (field.cells.length === 0) continue;
        transfer.add(field.cells.buffer);
        transfer.add(field.values.buffer);
      }
    }
    self.postMessage({ result }, { transfer: [...transfer] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Error de cálculo.' });
  }
};

