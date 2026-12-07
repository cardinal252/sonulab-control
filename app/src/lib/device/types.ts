// Device-neutral model: what the UI needs to know about a device, whatever protocol it speaks.
// No node paths, no wire tokens, no hardware constants. Backends (the pedal adapter, the
// simulator, an audio engine) translate into this; the UI reads capabilities instead of
// assuming one device's limits. See docs/engine-plan.md.

export type DeviceKind = "pedal" | "engine" | "sim";
export type Category = "gate" | "pitch" | "expr" | "comp" | "mod" | "drive" | "amp" | "ir" | "eq" | "delay" | "reverb" | "misc";

export type ParamKind = "float" | "enum" | "toggle" | "asset";
export interface ParamDescriptor {
  /** Stable within its block instance. Not a path. */
  id: string;
  label: string;
  kind: ParamKind;
  value: unknown;
  default?: unknown;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** For `enum`: the choices. For `asset`: empty (the list comes from the device's assets). */
  options?: string[];
  readonly?: boolean;
}

/** A kind of block the device offers (what the Add effect picker lists). */
export interface BlockType {
  id: string;
  label: string;
  category: Category;
  /** Key of a designed faceplate; absent means the generic parameter rows are used. */
  faceplate?: string;
  /** How many instances may exist at once; null = no fixed limit (CPU is the only one). */
  maxInstances: number | null;
}

/** One block that exists on the device and may be placed in the chain. */
export interface BlockInstance {
  id: string;
  type: string;
  label: string;
  bypassed: boolean | null;
  params: ParamDescriptor[];
}

/** Signal graph. Linear chains are the special case with no `split` or `mix` nodes. */
export type NodeKind = "input" | "output" | "block" | "split" | "mix";
export interface GraphNode {
  id: string;
  kind: NodeKind;
  /** For `block`: the `BlockInstance.id`. */
  block?: string;
  /** Cannot be moved or removed. */
  fixed?: boolean;
}
export interface GraphEdge { from: string; to: string }
export interface ChainGraph { nodes: GraphNode[]; edges: GraphEdge[] }

/**
 * `linked-slots`: an ordered list of slots where each link between neighbours is series or parallel
 * (blocks joined by parallel links form one group of single-block branches). `graph`: any
 * acyclic routing, including nested splits and branches of any length.
 */
export type Topology = "linked-slots" | "graph";

export interface Capabilities {
  chain: {
    topology: Topology;
    /** Fixed number of slots for `linked-slots`; null = unbounded. */
    maxSlots: number | null;
    /** Soft ceiling on blocks in total (CPU budget); null = none. */
    maxBlocks: number | null;
    /** Deepest nesting of splits allowed; null = unlimited. 1 = no nesting. */
    maxNesting: number | null;
    /** Per-branch level, pan, polarity (graph devices). */
    branchControls: boolean;
  };
  assets: {
    /** Which asset kinds can be uploaded, selected, deleted. */
    upload: string[];
    select: string[];
    remove: string[];
  };
  presets: { save: boolean; saveAs: boolean; reorder: boolean; remove: boolean; rename: boolean; scenes: boolean };
  controllers: { slots: number | null };
  /** Largest number of value writes that may be sent together. */
  maxBatchWrites: number;
  meters: { tuner: boolean; cpu: boolean; latency: boolean };
  audioIO: boolean;
}

export interface DeviceModel {
  kind: DeviceKind;
  name: string;
  version: string;
  capabilities: Capabilities;
  blockTypes: BlockType[];
  blocks: BlockInstance[];
  chain: ChainGraph;
}

/** What every backend offers the store. Reads return the whole model; writes return the new model. */
export interface DeviceBackend {
  model(): DeviceModel;
  setChain(chain: ChainGraph): DeviceModel;
  writeParam(block: string, param: string, value: unknown): DeviceModel;
}
