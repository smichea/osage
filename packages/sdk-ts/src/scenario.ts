// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

/** Private role participation in worlds offering the optional scenario actions. */
import { ActionStatus, type ActionResult } from "./gen/osage/v0/protocol_pb.js";
import type { Session } from "./session.js";
import { decodePage, unsigned, type Observation, type Situation, type Stamp } from "./scenario-wire.js";

export type { Advice, Input, Meaning, Observation, Situation } from "./scenario-wire.js";
export const READ = "osage.scenario.read/1";
export const WATCH = "osage.scenario.watch/1";
export const CHOOSE = "osage.scenario.choose/1";
export const TELL = "osage.scenario.tell/1";
export const ASK = "osage.scenario.ask/1";
export const CONTRADICT = "osage.scenario.contradict/1";

export interface Contradict {
  recipient: bigint;
  topic: bigint;
  believed: bigint;
  said: bigint;
}

export interface Ask {
  recipient: bigint;
  topic: bigint;
  commitment?: bigint | null;
}

export interface Tell {
  recipient: bigint;
  topic: bigint;
  value: bigint;
}

export interface Choice {
  destination: bigint;
  commitment?: bigint | null;
  replace_since?: bigint | null;
}

export interface Update {
  /** Complete instants only, in delivery order. */
  observations: Observation[];
  /** May follow the last observations on a separate page. Keep reading while absent. */
  current: Situation | null;
}

export interface ReaderOptions {
  /** Across all pages. An unfinished tick must leave room for another input.
   * Omit for no limit, or use zero to accept only pages without observations. */
  maxObservationsPerTick?: number;
  /** Request the carrier's current handover on hosts supporting meeting updates. */
  meetings?: boolean;
  /** Include origin names expressly cited to this role for the whole assignment. */
  citations?: boolean;
}

const encoder = new TextEncoder();

function request(id: bigint, action: string, body: string) {
  return {
    case: "actionRequest" as const,
    value: { requestId: unsigned(id), action, target: 0n, arguments: encoder.encode(body) },
  };
}

function optional(value?: bigint | null) {
  return value == null ? "null" : unsigned(value).toString();
}

/** One continuous assignment. Send one read at a time, independently of choices. */
export class Reader {
  #last?: Stamp;
  #through?: bigint;
  #pending: Observation[] = [];
  #finished = false;
  readonly #maxObservationsPerTick?: number;

  readonly #meetings: boolean;
  readonly #citations: boolean;

  constructor({ maxObservationsPerTick: max, meetings = false, citations = false }: ReaderOptions = {}) {
    if (typeof meetings !== "boolean") throw new TypeError("meetings must be a boolean");
    this.#meetings = meetings;
    if (typeof citations !== "boolean") throw new TypeError("citations must be a boolean");
    this.#citations = citations;
    if (max !== undefined && (!Number.isInteger(max) || max < 0 || max > 0xffffffff)) {
      throw new RangeError("maxObservationsPerTick must be an unsigned 32-bit integer");
    }
    this.#maxObservationsPerTick = max;
  }

  get finished(): boolean {
    return this.#finished;
  }

  #read(id: bigint, action: string) {
    const s = this.#last;
    const after = s ? `{"assignment":[${s.assignment}],"page":${s.page}}` : "null";
    const extra = (this.#meetings ? ',"meetings":true' : "") + (this.#citations ? ',"citations":true' : "");
    return request(id, action, `{"after":${after}${extra}}`);
  }

  poll(id: bigint) {
    return this.#read(id, READ);
  }

  watch(id: bigint) {
    return this.#read(id, WATCH);
  }

  /** Send once. An OK result means admission. Wait for the world to report the outcome. */
  choose(id: bigint, choice: Choice) {
    if (!this.#last) throw new Error("no scenario assignment");
    const destination = unsigned(choice.destination);
    const commitment = optional(choice.commitment);
    const since = optional(choice.replace_since);
    const body = `{"destination":${destination},"commitment":${commitment},"replace_since":${since}}`;
    return request(id, CHOOSE, `{"assignment":[${this.#last.assignment}],"choice":${body}}`);
  }

  /** Try once to state a known claim. OK says nothing about contact or understanding. */
  tell(id: bigint, claim: Tell) {
    if (!this.#last) throw new Error("no scenario assignment");
    const { recipient, topic, value } = claim;
    const body = `{"recipient":${unsigned(recipient)},"topic":${unsigned(topic)},"value":${unsigned(value)}}`;
    return request(id, TELL, `{"assignment":[${this.#last.assignment}],"choice":${body}}`);
  }

  /** Try an explicit alternative while pinning the speaker's own account. */
  contradict(id: bigint, claim: Contradict) {
    if (!this.#last) throw new Error("no scenario assignment");
    const { recipient, topic, believed, said } = claim;
    const body = `{"recipient":${unsigned(recipient)},"topic":${unsigned(topic)},"believed":${unsigned(believed)},"said":${unsigned(said)}}`;
    return request(id, CONTRADICT, `{"assignment":[${this.#last.assignment}],"choice":${body}}`);
  }

  /** Ask once about an unresolved topic. Only a later observation can carry an answer. */
  ask(id: bigint, question: Ask) {
    if (!this.#last) throw new Error("no scenario assignment");
    const { recipient, topic, commitment } = question;
    const body = `{"recipient":${unsigned(recipient)},"topic":${unsigned(topic)},"commitment":${optional(commitment)}}`;
    return request(id, ASK, `{"assignment":[${this.#last.assignment}],"choice":${body}}`);
  }

  /** A rejected reply leaves both the receipt and unfinished instant intact. */
  accept(id: bigint, reply: ActionResult): Update {
    if (reply.requestId !== id) throw new Error("wrong scenario request");
    if (reply.status !== ActionStatus.OK) throw new Error(`scenario read status ${reply.status}`);
    const page = decodePage(reply.result);
    const { stamp, observations, current, unfinished, finished } = page;
    if (!this.#meetings && current?.meeting) throw new Error("unexpected meeting");
    if (!this.#citations && (current?.accounts.some(a => a.content.cited_origin !== undefined) ||
      observations.some(({ input }) =>
        ("heard" in input && input.heard.understood?.cited_origin !== undefined) ||
        ("received" in input && input.received.content.cited_origin !== undefined)))) {
      throw new Error("unexpected citation");
    }
    const prev = this.#last;
    if (stamp.page !== (prev?.page ?? 0n) + 1n ||
        (prev && stamp.assignment.some((b, i) => b !== prev.assignment[i]))) {
      throw new Error("out of sequence scenario page");
    }

    const first = observations[0]?.tick;
    const last = observations.at(-1)?.tick;
    const latest = last ?? this.#through;
    if ((finished && !current) || (unfinished && (last === undefined || current)) ||
        (this.#pending.length && first !== this.#pending[0].tick) ||
        (first !== undefined && this.#through !== undefined && first <= this.#through) ||
        observations.some((o, i) => i > 0 && o.tick < observations[i - 1].tick) ||
        (current && latest !== undefined && current.tick < latest)) {
      throw new Error("inconsistent scenario ticks");
    }

    // Only scan the incoming page. An unfinished tick can span many pages.
    const max = this.#maxObservationsPerTick;
    if (max !== undefined) {
      let tick = first;
      let count = this.#pending.length;
      for (const o of observations) {
        if (o.tick !== tick) {
          tick = o.tick;
          count = 0;
        }
        ++count;
        if (count > max || (unfinished && tick === last && count === max)) {
          throw new RangeError("scenario observation limit exceeded for one tick");
        }
      }
    }
    let split = observations.length;
    if (unfinished) while (split > 0 && observations[split - 1].tick === last) --split;
    this.#last = stamp;
    this.#finished ||= finished;
    if (split === 0 && unfinished) {
      this.#pending.push(...observations);
      return { observations: [], current: null };
    }
    const complete = this.#pending;
    this.#pending = observations.splice(split);
    complete.push(...observations);
    this.#through = current?.tick ?? complete.at(-1)?.tick ?? this.#through;
    return { observations: complete, current };
  }
}

/**
 * Renew one watch whenever it resolves. Use a session-wide ID allocator.
 * Order results remain on Session.onMessage. Stop on handover or disconnect
 * and clear the caller's private UI. Only the server can release the seat.
 */
export function follow(
  session: Pick<Session, "onMessage" | "send">,
  nextId: () => bigint,
  update: (page: Update, finished: boolean) => void,
  failed: (error: unknown) => void,
  options?: ReaderOptions,
) {
  let reader: Reader | undefined = new Reader(options);
  let waiting: bigint | undefined;
  function renew() {
    if (!reader) return;
    waiting = nextId();
    session.send(reader.watch(waiting));
  }
  function stop() {
    reader = undefined;
    unsubscribe();
  }
  const unsubscribe = session.onMessage(({ message }) => {
    if (!reader || waiting === undefined || message.case !== "actionResult") return;
    const reply = message.value;
    if (reply.requestId !== waiting) return;
    try {
      const page = reader.accept(waiting, reply);
      waiting = undefined;
      const finished = reader.finished;
      if (finished) stop();
      update(page, finished);
      if (!finished) renew();
    } catch (error) {
      stop();
      failed(error);
    }
  });
  try {
    renew();
  } catch (error) {
    stop();
    throw error;
  }
  return {
    stop,
    ask(question: Ask): bigint {
      if (!reader) throw new Error("scenario watch stopped");
      const id = nextId();
      session.send(reader.ask(id, question));
      return id;
    },
    contradict(claim: Contradict): bigint {
      if (!reader) throw new Error("scenario watch stopped");
      const id = nextId();
      session.send(reader.contradict(id, claim));
      return id;
    },
    tell(claim: Tell): bigint {
      if (!reader) throw new Error("scenario watch stopped");
      const id = nextId();
      session.send(reader.tell(id, claim));
      return id;
    },
    choose(choice: Choice): bigint {
      if (!reader) throw new Error("scenario watch stopped");
      const id = nextId();
      session.send(reader.choose(id, choice));
      return id;
    },
  };
}
