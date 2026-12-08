// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The text of the letters experiment on the page: one element a word, each
// rewritten when its share of kept letters changes what it shows.

import { type Falloff, kept } from "../fovea.ts";
import type { Point } from "../frame.ts";
import { swapped } from "../letters.ts";

interface Word {
  element: HTMLElement;
  text: string;
  thresholds: number[];
  x: number;
  y: number;
  shown: string;
}

export class SwappedText {
  private readonly words: Word[] = [];
  /** Letters swapped in the last picture, of the letters on the screen. */
  swappedShare = 0;
  /** The place the letters were last written for. */
  private anchor: Point | null = null;

  /** Takes over the words of `container`, whose text must be in a font where every letter is as wide as any other. */
  constructor(container: HTMLElement, width: number, height: number) {
    let seed = 2024;
    const chance = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (const element of container.querySelectorAll<HTMLElement>("span")) {
      const box = element.getBoundingClientRect();
      // The columns that fell off the screen are never looked at.
      if (box.right < 0 || box.left > width || box.bottom < 0 || box.top > height) continue;
      const text = element.textContent ?? "";
      this.words.push({ element, text, thresholds: Array.from(text, () => chance()), x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2, shown: text });
    }
  }

  /**
   * Rewrites the words for a gaze and radii in pixels; with no falloff the
   * text is whole. The letters are written for one place and stay as they
   * are until the gaze has left it by more than `hold` pixels: a gaze that
   * trembles about a fixation changes nothing, and the letters change only
   * with a jump of the eye, during which little is seen.
   */
  update(gaze: Point, falloff: Falloff | null, hold: number): void {
    if (this.anchor && falloff && Math.hypot(gaze.x - this.anchor.x, gaze.y - this.anchor.y) <= hold) return;
    this.anchor = falloff ? gaze : null;
    const at = gaze;
    let letters = 0;
    let changed = 0;
    for (const word of this.words) {
      const next = falloff ? swapped(word.text, kept(Math.hypot(word.x - at.x, word.y - at.y), falloff), word.thresholds) : word.text;
      if (next !== word.shown) {
        word.element.textContent = next;
        word.shown = next;
      }
      letters += next.length;
      for (let i = 0; i < next.length; i++) if (next[i] !== word.text[i]) changed++;
    }
    this.swappedShare = letters ? changed / letters : 0;
  }
}
