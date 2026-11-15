import { describe, expect, it } from "vitest";
import { atOrAbove, COLLECTION, cueNotes, DAY, MELODY, midiToHz, nextChord, NIGHT, type RideEvent, suitsMelody } from "./harmony";
import { createRandom } from "./random";

describe("harmony", () => {
  it("tunes A above middle C to 440 Hz", () => {
    expect(midiToHz(69)).toBeCloseTo(440);
    expect(midiToHz(57)).toBeCloseTo(220);
  });

  it("finds the nearest note of a name at or above a floor", () => {
    expect(atOrAbove(2, 48)).toBe(50); // the first D from C3 up
    expect(atOrAbove(0, 48)).toBe(48);
    expect(atOrAbove(11, 48)).toBe(59);
  });

  it("draws every chord, by day and by night, from the same seven notes", () => {
    expect(COLLECTION).toHaveLength(7);
    for (const palette of [DAY, NIGHT]) {
      for (const chord of palette.chords) {
        expect(COLLECTION).toContain(chord.bass);
        expect(chord.tones.length).toBeGreaterThanOrEqual(5);
        expect(new Set(chord.tones).size).toBe(chord.tones.length);
        for (const tone of chord.tones) expect(COLLECTION).toContain(tone);
      }
    }
    for (const note of MELODY) expect(COLLECTION).toContain(note);
  });

  it("centres the day on D and the night on B", () => {
    expect(DAY.chords[0]!.bass).toBe(2);
    expect(NIGHT.chords[0]!.bass).toBe(11);
  });

  it("never repeats a chord, and can always get home", () => {
    for (const palette of [DAY, NIGHT]) {
      palette.chords.forEach((chord, index) => {
        expect(chord.moves).toHaveLength(palette.chords.length);
        expect(chord.moves[index]).toBe(0);
        expect(chord.moves.filter((weight) => weight > 0).length).toBeGreaterThanOrEqual(2);
        if (index > 0) expect(chord.moves[0]).toBeGreaterThan(0);
      });
    }
  });

  it("moves by the weights, and is pulled home after a while away", () => {
    const random = createRandom(11);
    let homeSoon = 0;
    let homeLate = 0;
    for (let i = 0; i < 2000; i++) {
      const next = nextChord(DAY, 2, 0, random);
      expect(next).not.toBe(2);
      expect(DAY.chords[2]!.moves[next]).toBeGreaterThan(0);
      if (next === 0) homeSoon++;
      if (nextChord(DAY, 2, 6, random) === 0) homeLate++;
    }
    expect(homeLate).toBeGreaterThan(homeSoon * 1.4);
  });

  it("keeps the melody off notes that grate against the chord", () => {
    const withCSharp = DAY.chords.find((chord) => chord.tones.slice(0, 4).includes(1) && !chord.tones.includes(2))!;
    // D sits a semitone above the chord's C sharp: left out.
    expect(suitsMelody(2, withCSharp)).toBe(false);
    // A chord's own notes always suit it.
    for (const palette of [DAY, NIGHT]) for (const chord of palette.chords) for (const tone of chord.tones.slice(0, 4)) expect(suitsMelody(tone, chord)).toBe(true);
    // Every chord leaves the melody at least three notes to an octave.
    for (const palette of [DAY, NIGHT]) {
      for (const chord of palette.chords) {
        expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].filter((pc) => suitsMelody(pc, chord)).length).toBeGreaterThanOrEqual(4);
      }
    }
  });
});

describe("cueNotes", () => {
  const collect = (event: RideEvent, chord = DAY.chords[0]!) => {
    const notes: { atS: number; lastsS: number; midi: number; level: number }[] = [];
    cueNotes(event, chord, (atS, lastsS, midi, level) => notes.push({ atS, lastsS, midi, level }));
    return notes;
  };

  it("plays a short rising figure in the key of the music, for every chord", () => {
    for (const palette of [DAY, NIGHT]) {
      for (const chord of palette.chords) {
        for (const event of ["junction", "summit", "lap"] as const) {
          const notes = collect(event, chord);
          expect(notes.length).toBeGreaterThanOrEqual(2);
          expect(notes[0]!.atS).toBe(0);
          expect(notes[0]!.midi % 12).toBe(chord.bass);
          for (let i = 0; i < notes.length; i++) {
            expect(COLLECTION).toContain(notes[i]!.midi % 12);
            expect(notes[i]!.midi).toBeGreaterThanOrEqual(57);
            expect(notes[i]!.midi).toBeLessThanOrEqual(93);
            if (i > 0) {
              expect(notes[i]!.atS).toBeGreaterThan(notes[i - 1]!.atS);
              expect(notes[i]!.midi).toBeGreaterThan(notes[i - 1]!.midi);
            }
          }
        }
      }
    }
  });

  it("makes the summit the grandest and the junction the slightest", () => {
    const length = (event: RideEvent): number => Math.max(...collect(event).map((note) => note.atS + note.lastsS));
    expect(collect("summit").length).toBeGreaterThan(collect("lap").length);
    expect(collect("lap").length).toBeGreaterThan(collect("junction").length);
    expect(length("summit")).toBeGreaterThan(length("lap"));
    expect(length("junction")).toBeLessThan(2);
    expect(length("summit")).toBeLessThan(6);
  });
});
