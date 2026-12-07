// An in-memory device with whatever limits a test asks for. It exists to prove the model and the
// checks hold for devices unlike the pedal (few slots, no parallel, or a free graph).
import { fitProblems } from "./graph";
import type { BlockInstance, Capabilities, ChainGraph, DeviceBackend, DeviceModel, ParamDescriptor } from "./types";
import { seriesGraph } from "./graph";

export const GRAPH_CAPABILITIES: Capabilities = {
  chain: { topology: "graph", maxSlots: null, maxBlocks: null, maxNesting: null, branchControls: true },
  assets: { upload: ["nam", "ir"], select: ["nam", "ir"], remove: ["nam", "ir"] },
  presets: { save: true, saveAs: true, reorder: true, remove: true, rename: true, scenes: true },
  controllers: { slots: null },
  maxBatchWrites: Number.MAX_SAFE_INTEGER,
  meters: { tuner: true, cpu: true, latency: true },
  audioIO: true,
};

/** Few slots, series only, nothing else: the smallest device the UI must still handle. */
export const MINIMAL_CAPABILITIES: Capabilities = {
  chain: { topology: "linked-slots", maxSlots: 4, maxBlocks: 4, maxNesting: 0, branchControls: false },
  assets: { upload: [], select: [], remove: [] },
  presets: { save: false, saveAs: false, reorder: false, remove: false, rename: false, scenes: false },
  controllers: { slots: 0 },
  maxBatchWrites: 1,
  meters: { tuner: false, cpu: false, latency: false },
  audioIO: false,
};

const gain = (v = 0): ParamDescriptor => ({ id: "gain", label: "Gain", kind: "float", min: -24, max: 24, unit: "dB", default: 0, value: v });

export class FakeBackend implements DeviceBackend {
  private m: DeviceModel;
  constructor(caps: Capabilities, blockIds: string[], chain?: ChainGraph) {
    const blocks: BlockInstance[] = blockIds.map((id) => ({ id, type: "fx", label: id, bypassed: false, params: [gain()] }));
    this.m = {
      kind: "engine", name: "Fake", version: "0", capabilities: caps,
      blockTypes: [{ id: "fx", label: "Effect", category: "misc", maxInstances: null }],
      blocks, chain: chain ?? seriesGraph(blockIds.slice(0, 1)),
    };
  }
  model(): DeviceModel { return structuredClone(this.m); }
  setChain(chain: ChainGraph): DeviceModel {
    const problems = fitProblems(chain, this.m.blocks, this.m.capabilities);
    if (problems.length) throw new Error(problems.join("; "));
    this.m = { ...this.m, chain: structuredClone(chain) };
    return this.model();
  }
  writeParam(block: string, param: string, value: unknown): DeviceModel {
    const p = this.m.blocks.find((b) => b.id === block)?.params.find((x) => x.id === param);
    if (!p) throw new Error(`no such parameter: ${block} ${param}`);
    if (p.readonly) throw new Error("read-only");
    if (p.kind === "float" && (typeof value !== "number" || !Number.isFinite(value) || value < (p.min ?? -Infinity) || value > (p.max ?? Infinity))) throw new Error("out of range");
    p.value = value;
    return this.model();
  }
}
