// The MIDI bridge (desktop app), split out of the main store. CCs arriving on a computer MIDI port move parameters
// live. Changes are applied to the tree but never mark the preset as edited and are never saved: choosing a preset
// brings back what is stored.
import * as api from "./api";
import { loadBridge, saveBridge, type BridgeRule } from "./prefs";

/** What the bridge needs from the store. */
export interface BridgeHost {
  connected(): boolean;
  /** Apply device-reported changes to the tree (not `dirty`: a live change is not an edit of the preset). */
  applyChanges(changes: { path: string; value: unknown }[]): void;
}

export class MidiBridge {
  port = $state(loadBridge().port);
  rules = $state<BridgeRule[]>(loadBridge().rules);
  on = $state(false);
  error = $state("");
  seen = $state<api.MidiSeen | null>(null);
  /** The rule being learned: the next CC seen on the port fills in its channel and CC. */
  learn = $state<number | null>(null);
  #off: (() => void) | null = null;
  #host: BridgeHost;
  constructor(host: BridgeHost) { this.#host = host; }

  #save() { saveBridge({ port: this.port, rules: this.rules.map((r) => ({ ...r })) }); }
  #dto() { return this.rules.filter((r) => r.target).map((r) => ({ ...r })); }
  async setRules(rules: BridgeRule[]) {
    this.rules = rules;
    this.#save();
    if (!this.on) return;
    try { await api.bridgeSetRules(this.#dto()); this.error = ""; } catch (e) { this.error = e instanceof Error ? e.message : String(e); }
  }
  setPort(port: string) { this.port = port; this.#save(); }
  async start() {
    if (!this.#host.connected() || this.on) return;
    this.error = "";
    try {
      this.#off = await api.bridgeStart(this.port, this.#dto(), {
        change: (c) => this.#host.applyChanges(c),
        seen: (s) => {
          this.seen = s;
          if (this.learn !== null && this.rules[this.learn]) {
            const rules = this.rules.map((r, i) => (i === this.learn ? { ...r, channel: s.channel, cc: s.cc } : r));
            this.learn = null;
            void this.setRules(rules);
          }
        },
        error: (m) => (this.error = m),
      });
      this.on = true;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    }
  }
  async stop() {
    this.#off?.(); this.#off = null;
    this.on = false; this.learn = null;
    try { await api.bridgeStop(); } catch (e) { this.error = e instanceof Error ? e.message : String(e); }
  }
}
