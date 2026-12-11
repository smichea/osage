// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// A text whose letters are swapped for others of a like shape away from the
// place looked at: every stroke stays as sharp as before, and the words stop
// being words. The moving window of the studies of reading (McConkie and
// Rayner, 1975), with the curve of `fovea` deciding how many letters go.

/** Each letter and the one that takes its place: of the same height and a near shape. */
export const SWAPS: Record<string, string> = {
  a: "e", e: "a", o: "c", c: "o", m: "n", n: "m", u: "v", v: "u", r: "s", s: "r", w: "x", x: "w", z: "s",
  l: "t", t: "l", i: "j", j: "i", h: "b", b: "h", d: "k", k: "d", f: "t",
  p: "q", q: "p", g: "y", y: "g",
};

/**
 * A word with some of its letters swapped. `kept` is the share of letters
 * left as they are, from `fovea`; `thresholds` gives each letter a number
 * from 0 to 1, fixed once, so that a letter swapped at some distance stays
 * swapped further away and nothing flickers as the eyes move.
 */
export function swapped(word: string, kept: number, thresholds: number[]): string {
  if (kept >= 1) return word;
  let out = "";
  for (let i = 0; i < word.length; i++) {
    const letter = word[i];
    const lower = letter.toLowerCase();
    const other = SWAPS[lower];
    if (other === undefined || kept > thresholds[i]) out += letter;
    else out += letter === lower ? other : other.toUpperCase();
  }
  return out;
}
