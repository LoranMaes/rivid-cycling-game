// A stand-in for the browser's audio engine, for tests: it makes no sound, but it keeps a record of
// every node made, every connection, and every change scheduled on every setting, and it refuses
// the same mistakes the real one refuses (a time in the past it cannot honour is fine; a NaN or a
// ramp to zero on a ratio scale is not).

export interface ParamEvent {
  kind: "set" | "linear" | "exponential" | "target" | "cancel";
  value: number;
  timeS: number;
  tauS?: number;
}

export class FakeParam {
  value: number;
  /** "a-rate": worked out for every sample. "k-rate": once per block, far cheaper for a filter. */
  automationRate: "a-rate" | "k-rate" = "a-rate";
  readonly events: ParamEvent[] = [];
  /** Nodes whose signal is added to this setting. */
  readonly modulators: FakeNode[] = [];

  constructor(
    readonly name: string,
    initial: number,
  ) {
    this.value = initial;
  }

  private add(kind: ParamEvent["kind"], value: number, timeS: number, tauS?: number): this {
    if (!Number.isFinite(value) || !Number.isFinite(timeS) || timeS < 0) throw new TypeError(`${this.name}.${kind}: bad value ${value} or time ${timeS}`);
    this.events.push(tauS === undefined ? { kind, value, timeS } : { kind, value, timeS, tauS });
    return this;
  }
  setValueAtTime(value: number, timeS: number): this {
    return this.add("set", value, timeS);
  }
  linearRampToValueAtTime(value: number, timeS: number): this {
    return this.add("linear", value, timeS);
  }
  exponentialRampToValueAtTime(value: number, timeS: number): this {
    if (value === 0) throw new RangeError(`${this.name}: cannot ramp exponentially to 0`);
    return this.add("exponential", value, timeS);
  }
  setTargetAtTime(value: number, timeS: number, tauS: number): this {
    if (!Number.isFinite(tauS) || tauS < 0) throw new RangeError(`${this.name}: bad time constant ${tauS}`);
    return this.add("target", value, timeS, tauS);
  }
  cancelScheduledValues(timeS: number): this {
    return this.add("cancel", 0, timeS);
  }

  /** Where the setting is heading: the value of the last change scheduled, or its plain value. */
  get heading(): number {
    for (let i = this.events.length - 1; i >= 0; i--) if (this.events[i]!.kind !== "cancel") return this.events[i]!.value;
    return this.value;
  }
}

export type NodeKind =
  | "destination"
  | "gain"
  | "oscillator"
  | "bufferSource"
  | "constantSource"
  | "biquad"
  | "convolver"
  | "compressor"
  | "waveShaper"
  | "panner"
  | "delay"
  | "analyser";

export class FakeBuffer {
  readonly duration: number;
  private readonly channels: Float32Array[];
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.duration = length / sampleRate;
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(channel: number): Float32Array {
    const data = this.channels[channel];
    if (!data) throw new RangeError(`no channel ${channel}`);
    return data;
  }
}

export class FakeNode {
  /** Where this node's sound goes: other nodes, or settings of other nodes. */
  readonly outputs: (FakeNode | FakeParam)[] = [];
  readonly inputs: FakeNode[] = [];
  readonly params: Record<string, FakeParam> = {};
  startedAtS: number | null = null;
  stoppedAtS: number | null = null;
  onended: (() => void) | null = null;
  // The plain properties the real nodes have; only those the engine sets.
  type = "";
  /** An analyser's window. The fake hears nothing, so what it reads is silence. */
  fftSize = 2048;
  getFloatTimeDomainData(into: Float32Array): void {
    into.fill(0);
  }
  buffer: FakeBuffer | null = null;
  loop = false;
  normalize = true;
  curve: Float32Array | null = null;
  oversample = "none";
  wave: unknown = null;

  constructor(
    readonly context: FakeAudioContext,
    readonly kind: NodeKind,
    params: Record<string, number>,
  ) {
    for (const [name, initial] of Object.entries(params)) {
      const param = new FakeParam(`${kind}.${name}`, initial);
      this.params[name] = param;
      // The real nodes have their settings as properties: gain.gain, filter.frequency, and so on.
      (this as unknown as Record<string, FakeParam>)[name] = param;
    }
  }

  connect<T extends FakeNode | FakeParam>(to: T): T {
    if (!this.outputs.includes(to)) {
      this.outputs.push(to);
      if (to instanceof FakeNode) to.inputs.push(this);
      else to.modulators.push(this);
    }
    return to;
  }

  disconnect(from?: FakeNode | FakeParam): void {
    const targets = from ? [from] : [...this.outputs];
    for (const target of targets) {
      const at = this.outputs.indexOf(target);
      if (at < 0) {
        if (from) throw new DOMException("not connected", "InvalidAccessError");
        continue;
      }
      this.outputs.splice(at, 1);
      const back = target instanceof FakeNode ? target.inputs : target.modulators;
      back.splice(back.indexOf(this), 1);
    }
  }

  start(whenS = 0, offsetS = 0): void {
    if (this.startedAtS !== null) throw new DOMException("already started", "InvalidStateError");
    if (!Number.isFinite(whenS) || whenS < 0 || !Number.isFinite(offsetS) || offsetS < 0) throw new RangeError(`bad start ${whenS}, ${offsetS}`);
    this.startedAtS = whenS;
  }

  stop(whenS = 0): void {
    if (this.startedAtS === null) throw new DOMException("not started", "InvalidStateError");
    if (!Number.isFinite(whenS) || whenS < 0) throw new RangeError(`bad stop ${whenS}`);
    this.stoppedAtS = whenS;
    this.context.stopping.add(this);
  }

  setPeriodicWave(wave: unknown): void {
    this.wave = wave;
  }

  /** True when this node's sound can reach `target` through the connections. */
  reaches(target: FakeNode, seen = new Set<FakeNode>()): boolean {
    if (this === target) return true;
    if (seen.has(this)) return false;
    seen.add(this);
    return this.outputs.some((next) => next instanceof FakeNode && next.reaches(target, seen));
  }
}

export class FakeAudioContext {
  currentTime = 0;
  readonly sampleRate: number;
  state: "suspended" | "running" | "closed" = "suspended";
  readonly nodes: FakeNode[] = [];
  readonly destination: FakeNode;
  /** Sources that have been told when to stop and have not ended yet: all that `advance` needs to look at. */
  readonly stopping = new Set<FakeNode>();
  resumes = 0;

  constructor(sampleRate = 8000) {
    // A low rate keeps the generated noise small, so tests are quick.
    this.sampleRate = sampleRate;
    this.destination = this.make("destination", {});
  }

  private make(kind: NodeKind, params: Record<string, number>): FakeNode {
    if (this.state === "closed") throw new DOMException("context is closed", "InvalidStateError");
    const node = new FakeNode(this, kind, params);
    this.nodes.push(node);
    return node;
  }

  createGain = (): FakeNode => this.make("gain", { gain: 1 });
  createOscillator = (): FakeNode => this.make("oscillator", { frequency: 440, detune: 0 });
  createBufferSource = (): FakeNode => this.make("bufferSource", { playbackRate: 1, detune: 0 });
  createConstantSource = (): FakeNode => this.make("constantSource", { offset: 1 });
  createBiquadFilter = (): FakeNode => this.make("biquad", { frequency: 350, Q: 1, gain: 0, detune: 0 });
  createConvolver = (): FakeNode => this.make("convolver", {});
  createDynamicsCompressor = (): FakeNode => this.make("compressor", { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 });
  createWaveShaper = (): FakeNode => this.make("waveShaper", {});
  createStereoPanner = (): FakeNode => this.make("panner", { pan: 0 });
  createDelay = (_maxS?: number): FakeNode => this.make("delay", { delayTime: 0 });
  createAnalyser = (): FakeNode => this.make("analyser", {});
  createBuffer = (channels: number, length: number, sampleRate: number): FakeBuffer => new FakeBuffer(channels, length, sampleRate);
  createPeriodicWave = (real: Float32Array, imag: Float32Array): { real: Float32Array; imag: Float32Array } => ({ real, imag });

  async resume(): Promise<void> {
    this.resumes += 1;
    if (this.state !== "closed") this.state = "running";
  }
  async suspend(): Promise<void> {
    if (this.state !== "closed") this.state = "suspended";
  }
  async close(): Promise<void> {
    this.state = "closed";
  }

  /** Lets time pass, and ends the sources whose stop time has come, as the real engine would. */
  advance(seconds: number): void {
    this.currentTime += seconds;
    for (const node of this.stopping) {
      if (node.stoppedAtS === null || node.stoppedAtS > this.currentTime) continue;
      this.stopping.delete(node);
      const ended = node.onended;
      node.onended = null;
      ended?.();
    }
  }

  ofKind(kind: NodeKind): FakeNode[] {
    return this.nodes.filter((node) => node.kind === kind);
  }
  /** Every node whose sound can be heard. */
  audible(): FakeNode[] {
    return this.nodes.filter((node) => node !== this.destination && node.reaches(this.destination));
  }
}

/** The fake, dressed as the real thing for the engine. */
export function asContext(fake: FakeAudioContext): AudioContext {
  return fake as unknown as AudioContext;
}
