// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

/**
 * Send complete, immutable, replaceable visual snapshots to a slow renderer.
 * Never send input, role observations, or incremental changes through this queue.
 * Give each instance its own reply channel. Call complete after drawing.
 */
export class LatestFrame<T> {
  #serial = 0n;
  #active?: bigint;
  #pending?: { snapshot: T };
  #closed = false;

  constructor(private readonly draw: (snapshot: T, serial: bigint) => void) {}

  /** Number of snapshots awaiting completion, including the active draw. */
  get outstanding(): number {
    return Number(this.#active !== undefined) + Number(this.#pending !== undefined);
  }

  /** Returns true if an older waiting snapshot was replaced before dispatch. */
  submit(snapshot: T): boolean {
    if (this.#closed) throw new Error("frame queue closed");
    if (this.#active === undefined) {
      this.#send(snapshot);
      return false;
    }
    const replaced = this.#pending !== undefined;
    this.#pending = { snapshot };
    return replaced;
  }

  /** A duplicate or late acknowledgement must never release the next frame. */
  complete(serial: bigint): boolean {
    if (this.#active === undefined || this.#active !== serial) return false;
    this.#active = undefined;
    const pending = this.#pending;
    this.#pending = undefined;
    if (pending) this.#send(pending.snapshot);
    return true;
  }

  /** Drop waiting work. The owner must also dispose of the worker and any displayed state. */
  close(): void {
    this.#closed = true;
    this.#active = undefined;
    this.#pending = undefined;
  }

  #send(snapshot: T) {
    const serial = ++this.#serial;
    this.#active = serial;
    try {
      this.draw(snapshot, serial);
    } catch (error) {
      this.close();
      throw error;
    }
  }
}
