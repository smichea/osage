// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

/** JSON carried inside reliable actions, shared with osage-scenario-client. */
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const max = (1n << 64n) - 1n;

function invalid(): never {
  throw new Error("invalid scenario page");
}

export function unsigned(value: unknown): bigint {
  if (typeof value !== "bigint" || value < 0n || value > max) throw new RangeError("expected uint64");
  return value;
}

// JSON numbers have already been rounded when the reviver runs. Read
// the original token even for small IDs. Never promote a rounded Number.
function revive(_key: string, value: unknown, context?: { source?: string }): unknown {
  if (typeof value !== "number") return value;
  const token = context?.source;
  if (token === undefined) throw new Error("scenario participation requires JSON.parse source support");
  if (!/^[0-9]{1,20}$/.test(token)) invalid();
  return unsigned(BigInt(token));
}

type Read<T> = (value: unknown) => T;

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function fields<T extends object>(schema: { [K in keyof T]: Read<T[K]> }): Read<T> {
  const keys = Object.keys(schema) as (keyof T)[];
  return (value) => {
    const row = record(value);
    if (Object.keys(row).some((key) => !Object.hasOwn(schema, key))) invalid();
    const result = {} as T;
    for (const key of keys) result[key] = schema[key](row[String(key)]);
    return result;
  };
}

function list<T>(read: Read<T>): Read<T[]> {
  return (value) => Array.isArray(value) ? value.map(read) : invalid();
}

function nullable<T>(read: Read<T>): Read<T | null> {
  return (value) => value === null ? null : read(value);
}

function flag(value: unknown): boolean {
  return typeof value === "boolean" ? value : invalid();
}

function counter(value: unknown): number {
  const n = unsigned(value);
  return n <= 0xffff_ffffn ? Number(n) : invalid();
}

function assignment(value: unknown): number[] {
  const bytes = list(counter)(value);
  if (bytes.length !== 16 || bytes.some((b) => b > 255)) invalid();
  return bytes;
}

const plain = fields({ topic: unsigned, value: unsigned });
const cited = fields({ topic: unsigned, value: unsigned, cited_origin: unsigned });
export type Meaning = ReturnType<typeof plain> & { cited_origin?: bigint };

function meaning(value: unknown): Meaning {
  return Object.hasOwn(record(value), "cited_origin") ? cited(value) : plain(value);
}
const account = fields({ from: unsigned, content: meaning });
const heard = fields({ from: unsigned, language: unsigned, form: unsigned, understood: nullable(meaning) });
const asked = fields({ by: unsigned, about: unsigned });
const sources = fields({ stated: unsigned, minimum: unsigned });

export type Input =
  | { heard: ReturnType<typeof heard> }
  | { received: ReturnType<typeof account> }
  | { asked: ReturnType<typeof asked> }
  | { saw: Meaning };

function input(value: unknown): Input {
  const row = record(value);
  if (Object.keys(row).length !== 1) invalid();
  if ("heard" in row) return { heard: heard(row.heard) };
  if ("received" in row) return { received: account(row.received) };
  if ("asked" in row) return { asked: asked(row.asked) };
  if ("saw" in row) return { saw: plain(row.saw) };
  return invalid();
}

export type Advice =
  | "early" | "late" | "need_information" | "disputed" | "no_response"
  | { destination: bigint }
  | { need_sources: ReturnType<typeof sources> };

function advice(value: unknown): Advice {
  switch (value) {
    case "early": case "late": case "need_information": case "disputed": case "no_response":
      return value;
  }
  const row = record(value);
  if (Object.keys(row).length !== 1) invalid();
  if ("destination" in row) return { destination: unsigned(row.destination) };
  if ("need_sources" in row) return { need_sources: sources(row.need_sources) };
  return invalid();
}

const comparison = fields({ speaker: unsigned, agreements: counter, checks: counter });
const commitment = fields({
  key: unsigned, topic: unsigned, deadline: unsigned, expected_duration: unsigned,
  comparisons: list(comparison), advice,
});
const meeting = fields({ commitment: unsigned, recipient: unsigned, object: unsigned, offered: flag });
const situation = fields({
  tick: unsigned, person: unsigned, place: nullable(unsigned), possessions: list(unsigned),
  waiting_since: nullable(unsigned), accounts: list(account), commitments: list(commitment),
  meeting: (value: unknown) => value === undefined ? null : meeting(value),
});
const observation = fields({ tick: unsigned, input });
const stamp = fields({ assignment, page: unsigned });
const page = fields({
  stamp, observations: list(observation), unfinished: flag, current: nullable(situation),
  finished: (value: unknown) => value === undefined ? false : flag(value),
});

export type Observation = ReturnType<typeof observation>;
export type Situation = ReturnType<typeof situation>;
export type Stamp = ReturnType<typeof stamp>;

export function decodePage(bytes: Uint8Array) {
  if (bytes.length > 64 * 1024) invalid();
  try {
    return page(JSON.parse(decoder.decode(bytes), revive));
  } catch (error) {
    // SyntaxError messages can include a fragment of a private briefing.
    if (error instanceof SyntaxError) invalid();
    throw error;
  }
}
