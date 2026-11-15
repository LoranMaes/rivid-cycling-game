import { describe, expect, it } from "vitest";
import { COLLECTION } from "./harmony";
import { createRandom } from "./random";
import { createScore, RELEASE_S, STEP_S, VOICE, type Voice } from "./score";

interface Note {
  voice: Voice;
  timeS: number;
  lastsS: number;
  midi: number;
  level: number;
  pan: number;
}

/** Plays the score against a made-up clock, a frame at a time, and collects its notes. */
function play(seed: number, seconds: number, mood: (timeS: number) => { intensity: number; night: number }, frameS = 0.1): Note[] {
  const score = createScore(createRandom(seed));
  const notes: Note[] = [];
  for (let now = 0; now < seconds; now += frameS) {
    const { intensity, night } = mood(now);
    score.advance(now, 1, intensity, night, (voice, timeS, lastsS, midi, level, pan) => {
      expect(timeS).toBeGreaterThanOrEqual(now);
      notes.push({ voice, timeS, lastsS, midi, level, pan });
    });
  }
  return notes;
}
const calmDay = () => ({ intensity: 0, night: 0 });
const hardDay = () => ({ intensity: 1, night: 0 });
const of = (notes: Note[], voice: Voice): Note[] => notes.filter((note) => note.voice === voice);

describe("createScore", () => {
  it("plays the same music from the same seed, and different music from another", () => {
    const a = play(1, 300, calmDay);
    expect(play(1, 300, calmDay)).toEqual(a);
    expect(play(2, 300, calmDay)).not.toEqual(a);
  });

  it("does not depend on the frame rate", () => {
    // The two runs reach a little differently far past the end, so only what both composed is compared.
    const smooth = play(5, 200, hardDay, 1 / 60).filter((note) => note.timeS < 195);
    const choppy = play(5, 200, hardDay, 0.25).filter((note) => note.timeS < 195);
    expect(choppy.map((n) => n.midi)).toEqual(smooth.map((n) => n.midi));
    choppy.forEach((note, i) => expect(note.timeS).toBeCloseTo(smooth[i]!.timeS, 6));
  });

  describe("over two hours", () => {
    const wave = (t: number) => ({ intensity: 0.5 + 0.5 * Math.sin(t / 97), night: 0.5 + 0.5 * Math.sin(t / 1300) });
    const notes = play(3, 7200, wave);

    it("keeps to its seven notes and to each voice's register: nothing drifts", () => {
      const ranges: Record<Voice, [number, number]> = {
        [VOICE.pad]: [45, 84],
        [VOICE.bass]: [35, 46],
        [VOICE.bell]: [62, 90],
        [VOICE.pulse]: [57, 81],
      };
      for (const note of notes) {
        expect(COLLECTION).toContain(note.midi % 12);
        const [low, high] = ranges[note.voice];
        expect(note.midi).toBeGreaterThanOrEqual(low);
        expect(note.midi).toBeLessThanOrEqual(high);
        expect(note.level).toBeGreaterThan(0);
        expect(note.level).toBeLessThanOrEqual(1);
        expect(Math.abs(note.pan)).toBeLessThanOrEqual(1);
        expect(note.lastsS).toBeGreaterThan(0.2);
      }
      // As busy in the last quarter of an hour as in the first: it neither thins out nor piles up.
      const early = notes.filter((n) => n.timeS < 900).length;
      const late = notes.filter((n) => n.timeS >= 6300).length;
      expect(late / early).toBeGreaterThan(0.6);
      expect(late / early).toBeLessThan(1.6);
    });

    it("stays on the beat to the end", () => {
      const last = of(notes, VOICE.pulse).at(-1)!;
      const first = of(notes, VOICE.pulse)[0]!;
      const steps = (last.timeS - first.timeS) / STEP_S;
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
    });

    it("never sounds more notes at once than a laptop can spare", () => {
      const edges: [number, number][] = [];
      for (const note of notes) {
        edges.push([note.timeS, 1], [note.timeS + note.lastsS + RELEASE_S[note.voice], -1]);
      }
      edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let sounding = 0;
      let most = 0;
      for (const [, change] of edges) most = Math.max(most, (sounding += change));
      expect(most).toBeLessThanOrEqual(28);
      expect(most).toBeGreaterThan(5);
    });

    it("never repeats itself", () => {
      const tune = of(notes, VOICE.bell).map((note) => note.midi);
      expect(tune.length).toBeGreaterThan(1000);
      // No stretch of 40 melody notes comes round again at any distance up to 600 notes.
      for (let shift = 1; shift <= 600; shift++) {
        let same = true;
        for (let i = 0; i < 40 && same; i++) same = tune[100 + i] === tune[100 + i + shift];
        expect(same).toBe(false);
      }
      const chords = of(notes, VOICE.bass).map((note) => note.midi);
      for (let shift = 1; shift <= 60; shift++) {
        let same = true;
        for (let i = 0; i < 24 && same; i++) same = chords[10 + i] === chords[10 + i + shift];
        expect(same).toBe(false);
      }
    });

    it("changes chord slowly, a few times a minute at most", () => {
      const changes = of(notes, VOICE.bass).map((note) => note.timeS);
      for (let i = 1; i < changes.length; i++) {
        const gap = changes[i]! - changes[i - 1]!;
        expect(gap).toBeGreaterThan(15);
        expect(gap).toBeLessThan(40);
      }
    });
  });

  it("comes home to D by day and to B by night, often", () => {
    for (const [night, home] of [[0, 2], [1, 11]] as const) {
      const bass = of(play(4, 3600, () => ({ intensity: 0.4, night })), VOICE.bass).map((note) => note.midi % 12);
      const share = bass.filter((pc) => pc === home).length / bass.length;
      expect(share).toBeGreaterThan(0.25);
      expect(share).toBeLessThan(0.7);
      let away = 0;
      let longestAway = 0;
      for (const pc of bass) longestAway = Math.max(longestAway, (away = pc === home ? 0 : away + 1));
      expect(longestAway).toBeLessThan(12);
    }
  });

  it("starts at home", () => {
    expect(of(play(6, 5, calmDay), VOICE.bass)[0]!.midi % 12).toBe(2);
    expect(of(play(6, 5, () => ({ intensity: 0, night: 1 })), VOICE.bass)[0]!.midi % 12).toBe(11);
  });

  it("is sparse when calm and has more movement when the effort rises", () => {
    const calm = play(7, 1200, calmDay);
    const hard = play(7, 1200, hardDay);
    expect(of(calm, VOICE.pulse)).toHaveLength(0);
    expect(of(hard, VOICE.pulse).length / 20).toBeGreaterThan(60); // a steady quiet pulse
    expect(of(hard, VOICE.bell).length).toBeGreaterThan(of(calm, VOICE.bell).length * 1.5);
    // Calm: a few melody notes a minute, with long rests.
    expect(of(calm, VOICE.bell).length / 20).toBeGreaterThan(3);
    expect(of(calm, VOICE.bell).length / 20).toBeLessThan(22);
    // Fuller chords under effort.
    expect(of(hard, VOICE.pad).length / of(hard, VOICE.bass).length).toBeGreaterThan(of(calm, VOICE.pad).length / of(calm, VOICE.bass).length);
  });

  it("brings the pulse in gradually, not all at once", () => {
    const level = (intensity: number): number => {
      const pulse = of(play(8, 600, () => ({ intensity, night: 0 })), VOICE.pulse);
      return pulse.reduce((sum, note) => sum + note.level, 0) / 600;
    };
    expect(level(0.25)).toBe(0);
    expect(level(0.45)).toBeGreaterThan(0);
    expect(level(0.45)).toBeLessThan(level(0.6));
    expect(level(0.6)).toBeLessThan(level(0.9));
  });

  it("plays lower and sparser at night", () => {
    const mean = (notes: Note[]): number => notes.reduce((sum, note) => sum + note.midi, 0) / notes.length;
    const day = play(9, 1800, () => ({ intensity: 0.3, night: 0 }));
    const night = play(9, 1800, () => ({ intensity: 0.3, night: 1 }));
    expect(mean(of(night, VOICE.bell))).toBeLessThan(mean(of(day, VOICE.bell)) - 2);
    expect(of(night, VOICE.bell).length).toBeLessThan(of(day, VOICE.bell).length);
  });

  it("picks up cleanly after a long gap, with no burst of late notes", () => {
    const score = createScore(createRandom(10));
    const notes: Note[] = [];
    const collect = (voice: Voice, timeS: number, lastsS: number, midi: number, level: number, pan: number) => notes.push({ voice, timeS, lastsS, midi, level, pan });
    for (let now = 0; now < 20; now += 0.1) score.advance(now, 1, 0.8, 0, collect);
    const before = notes.length;
    // The tab was hidden for five minutes.
    score.advance(320, 1, 0.8, 0, collect);
    const after = notes.slice(before);
    for (const note of after) expect(note.timeS).toBeGreaterThanOrEqual(320);
    // One second's worth of notes, not five minutes' worth.
    expect(after.length).toBeLessThan(16);
    // The pad is back at once with a new chord, not left silent until the old one would have ended.
    expect(of(after, VOICE.pad).length).toBeGreaterThanOrEqual(3);
    expect(of(after, VOICE.bass)).toHaveLength(1);
  });

  it("tells which chord is sounding, for the cues to agree with", () => {
    const score = createScore(createRandom(12));
    let bass = -1;
    score.advance(0, 1, 0, 0, (voice, _t, _d, midi) => {
      if (voice === VOICE.bass) bass = midi % 12;
    });
    expect(score.chord.bass).toBe(bass);
  });
});
