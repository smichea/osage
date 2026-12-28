// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { create, fromBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { LatestFrame, Session, scenario, v0 } from "../src/index.js";

const assignment = Array(16).fill(255);
const max = (1n << 64n) - 1n;
const content = { topic: 50, value: 3 };
const current = {
  tick: 40, person: 10, place: 2, possessions: [9], waiting_since: null,
  accounts: [{ from: 20, content }], commitments: [],
};
const saw = (tick: number) => ({ tick, input: { saw: content } });
const encode = (text: string) => new TextEncoder().encode(text);
const body = (request: ReturnType<scenario.Reader["watch"]>) => new TextDecoder().decode(request.value.arguments);

function page(n: number, patch: object = {}) {
  const json = JSON.stringify({ stamp: { assignment, page: n }, observations: [], unfinished: false, current: null, ...patch });
  return create(v0.ActionResultSchema, { requestId: BigInt(n), status: v0.ActionStatus.OK, result: encode(json) });
}

describe("private role pages", () => {
  it("accepts only requested citations, including names outside the safe number range", () => {
    const reader = new scenario.Reader({ meetings: true, citations: true });
    expect(body(reader.poll(1n))).toBe('{"after":null,"meetings":true,"citations":true}');
    const cited = { ...content, cited_origin: 11 };
    const account = { from: 30, content: cited };
    const direct = { tick: 2, input: { received: account } };
    const spoken = { tick: 3, input: { heard: { from: 20, language: 2, form: 9, understood: cited } } };
    const reply = page(1, { observations: [direct, spoken], current: { ...current, accounts: [account] } });
    reply.result = encode(new TextDecoder().decode(reply.result)
      .replaceAll('"cited_origin":11', '"cited_origin":18446744073709551615'));
    const old = new scenario.Reader();
    for (const patch of [{ observations: [direct] }, { observations: [spoken] }, { current: { ...current, accounts: [account] } }]) {
      expect(() => old.accept(1n, page(1, patch))).toThrow("unexpected citation");
    }
    expect(body(old.watch(1n))).toBe('{"after":null}');
    for (const name of [null, -1, "11", false]) {
      const bad = { from: 20, content: { ...content, cited_origin: name } };
      expect(() => reader.accept(1n, page(1, { current: { ...current, accounts: [bad] } }))).toThrow();
    }
    expect(() => reader.accept(1n, page(1, { observations: [{ tick: 1, input: { saw: cited } }] }))).toThrow();
    const update = reader.accept(1n, reply);
    expect(update.current?.accounts[0].content.cited_origin).toBe(max);
    expect(update.observations[0].input).toMatchObject({ received: { content: { cited_origin: max } } });
    expect(update.observations[1].input).toMatchObject({ heard: { understood: { cited_origin: max } } });
    expect(body(reader.watch(2n))).toContain('"citations":true');
  });

  it("requests only the carrier's own handover and keeps a bad update retryable", () => {
    const reader = new scenario.Reader({ meetings: true });
    const waiting = { commitment: 2, recipient: 50, object: 77, offered: false };
    const first = page(1, { current: { ...current, meeting: waiting } });
    expect(body(reader.poll(1n))).toBe('{"after":null,"meetings":true}');
    const old = new scenario.Reader();
    expect(() => old.accept(1n, first)).toThrow("unexpected meeting");
    expect(old.accept(1n, page(1, { current })).current?.meeting).toBeNull();
    expect(reader.accept(1n, first).current?.meeting)
      .toEqual({ commitment: 2n, recipient: 50n, object: 77n, offered: false });
    const next = body(reader.watch(2n));
    expect(next).toContain('"meetings":true');
    for (const meeting of [{ ...waiting, offered: 1 }, { ...waiting, arrival: 42 }, { ...waiting, recipient: -1 }]) {
      expect(() => reader.accept(2n, page(2, { current: { ...current, meeting } }))).toThrow();
      expect(body(reader.watch(2n))).toBe(next);
    }
    const offered = page(2, { current: { ...current, meeting: { ...waiting, offered: true } } });
    expect(reader.accept(2n, offered).current?.meeting?.offered).toBe(true);
    expect(reader.accept(3n, page(3, { current })).current?.meeting).toBeNull();
  });

  it("preserves all bits in both directions and keeps order arguments scoped to the role", () => {
    const reader = new scenario.Reader();
    expect(() => reader.choose(1n, { destination: 3n })).toThrow("assignment");
    expect(body(reader.watch(1n))).toBe('{"after":null}');
    const result = page(1, { observations: [saw(1)], current });
    result.result = encode(new TextDecoder().decode(result.result)
      .replace('"tick":1', '"tick":9007199254740993')
      .replace('"value":3', '"value":18446744073709551615')
      .replace('"tick":40', '"tick":18446744073709551615'));
    const update = reader.accept(1n, result);
    expect(update.observations).toEqual([{ tick: 9007199254740993n, input: { saw: { topic: 50n, value: max } } }]);
    expect(update.current?.tick).toBe(max);
    const order = reader.choose(max, { destination: max, commitment: max, replace_since: max });
    expect(order.value.requestId).toBe(max);
    expect(order.value.target).toBe(0n);
    expect(body(order)).toBe(`{"assignment":[${assignment}],"choice":{"destination":${max},"commitment":${max},"replace_since":${max}}}`);
    expect(order.value.arguments.length).toBeLessThanOrEqual(512);
    for (const destination of [-1n, max + 1n, 2 as unknown as bigint]) {
      expect(() => reader.choose(2n, { destination })).toThrow();
    }
  });

  it("asks about an unresolved topic without leaking the assignment's actor or suggesting an answer", () => {
    const reader = new scenario.Reader();
    const question = { recipient: max, topic: 9007199254740993n };
    expect(() => reader.ask(2n, question)).toThrow("assignment");
    reader.accept(1n, page(1, { current }));
    for (const commitment of [undefined, null, max]) {
      const request = reader.ask(max, { ...question, commitment });
      expect(request.value).toMatchObject({ action: "osage.scenario.ask/1", requestId: max, target: 0n });
      expect(body(request)).toBe(`{"assignment":[${assignment}],"choice":{"recipient":${max},"topic":9007199254740993,"commitment":${commitment ?? null}}}`);
      expect(request.value.arguments.length).toBeLessThanOrEqual(512);
    }
    for (const field of ["recipient", "topic", "commitment"]) {
      for (const value of [-1n, max + 1n, 1]) {
        expect(() => reader.ask(2n, { ...question, [field]: value })).toThrow();
      }
    }
  });

  it("binds two distinct full-width values to an assigned speaker", () => {
    const reader = new scenario.Reader();
    const claim = { recipient: max, topic: max, believed: max - 1n, said: max };
    expect(() => reader.contradict(1n, claim)).toThrow("assignment");
    reader.accept(1n, page(1, { current }));
    const attempt = reader.contradict(max, claim);
    expect(attempt.value).toMatchObject({ requestId: max, target: 0n, action: "osage.scenario.contradict/1" });
    expect(body(attempt)).toBe(`{"assignment":[${assignment}],"choice":{"recipient":${max},"topic":${max},"believed":${max - 1n},"said":${max}}}`);
    expect(attempt.value.arguments.length).toBeLessThanOrEqual(512);
    for (const field of Object.keys(claim)) {
      for (const value of [-1n, max + 1n, 1]) {
        expect(() => reader.contradict(2n, { ...claim, [field]: value })).toThrow();
      }
    }
  });

  it("addresses a known claim with no speaker or private channel on the wire", () => {
    const reader = new scenario.Reader();
    const claim = { recipient: max, topic: max, value: max };
    expect(() => reader.tell(1n, claim)).toThrow("assignment");
    reader.accept(1n, page(1, { current }));
    const attempt = reader.tell(max, claim);
    expect(attempt.value).toMatchObject({ requestId: max, target: 0n, action: "osage.scenario.tell/1" });
    expect(body(attempt)).toBe(`{"assignment":[${assignment}],"choice":{"recipient":${max},"topic":${max},"value":${max}}}`);
    expect(attempt.value.arguments.length).toBeLessThanOrEqual(512);
    for (const field of ["recipient", "topic", "value"]) {
      for (const value of [-1n, max + 1n, 1]) {
        expect(() => reader.tell(2n, { ...claim, [field]: value })).toThrow();
      }
    }
  });

  it("keeps the unfinished tick and receipt unchanged across failures and retries", () => {
    const reader = new scenario.Reader();
    const update = reader.accept(1n, page(1, { observations: [saw(4), saw(5)], unfinished: true }));
    expect(update.observations.map((o) => o.tick)).toEqual([4n]);
    const before = body(reader.watch(2n));
    expect(JSON.parse(before)).toEqual({ after: { assignment, page: 1 } });
    const good = page(2, { observations: [saw(5), saw(5), saw(6)], unfinished: true });
    const malformed = new TextDecoder().decode(good.result);
    for (const bad of [
      page(2), page(2, { observations: [saw(6)] }), page(2, { observations: [saw(5), saw(4)] }),
      page(2, { observations: [saw(5)], finished: true }),
      page(2, { observations: [saw(5)], unfinished: true, current }),
      page(2, { observations: [saw(5)], current: { ...current, tick: 3 } }),
      { ...good, status: v0.ActionStatus.REJECTED }, { ...good, requestId: 55n },
      { ...good, result: new Uint8Array(65537) }, { ...good, result: Uint8Array.of(0xff) },
      ...["18446744073709551616", "1.5", "-1", "3e0", '"3"'].map((token) =>
        ({ ...good, result: encode(malformed.replace('"value":3', '"value":' + token)) })),
      ...["0", "256", ""].map((token) => ({ ...good, result: encode(malformed.replace("255", token)) })),
      { ...good, result: encode(malformed.replace('"page":2', '"page":3')) },
    ]) {
      expect(() => reader.accept(2n, bad)).toThrow();
      expect(body(reader.poll(2n))).toBe(before);
    }
    expect(reader.accept(2n, good).observations.map((o) => o.tick)).toEqual([5n, 5n, 5n]);
    expect(reader.accept(3n, page(3, { observations: [saw(6)] })).observations).toHaveLength(2);
    expect(() => reader.accept(4n, page(4, { observations: [saw(6)] }))).toThrow();
  });

  it("releases a crowded instant only on the last page and keeps parse errors private", () => {
    const reader = new scenario.Reader();
    for (let n = 1; n <= 512; ++n) {
      const row = { tick: 40, input: { asked: { by: n, about: 50 } } };
      const next = reader.accept(BigInt(n), page(n, {
        observations: [row], unfinished: n < 512, current: n < 512 ? null : current,
      }));
      if (n < 512) expect(next).toEqual({ observations: [], current: null });
      else {
        expect(next.observations).toHaveLength(512);
        expect(next.observations.map((o) => "asked" in o.input && o.input.asked.by))
          .toEqual(Array.from({ length: 512 }, (_, i) => BigInt(i + 1)));
      }
    }
    const malformed = { ...page(513), result: encode('{"private":unpublished}') };
    expect(() => reader.accept(513n, malformed)).toThrow(/^invalid scenario page$/);
  });

  it("counts each tick separately and rejects the whole page before publishing any part", () => {
    const reader = new scenario.Reader({ maxObservationsPerTick: 3 });
    reader.accept(1n, page(1, { observations: [saw(4), saw(5), saw(5)], unfinished: true }));
    const before = body(reader.watch(2n));
    for (const bad of [
      page(2, { observations: [saw(5), saw(5)], current, finished: true }),
      page(2, { observations: [saw(5)], unfinished: true }),
      page(2, { observations: [5, 6, 6, 6, 6, 7].map(saw), unfinished: true }),
      page(2, { observations: [5, 6, 6, 6].map(saw), unfinished: true }),
    ]) {
      expect(() => reader.accept(2n, bad)).toThrow(RangeError);
      expect(body(reader.poll(2n))).toBe(before);
      expect(reader.finished).toBe(false);
    }
    const next = reader.accept(2n, page(2, { observations: [5, 6, 6, 6, 7, 7].map(saw), unfinished: true }));
    expect(next.observations.map((o) => o.tick)).toEqual([5n, 5n, 5n, 6n, 6n, 6n]);
    const last = reader.accept(3n, page(3, { observations: [saw(7)] }));
    expect(last.observations.map((o) => o.tick)).toEqual([7n, 7n, 7n]);
  });

  it("rejects a promised continuation at capacity and still accepts a complete tick", () => {
    const reader = new scenario.Reader({ maxObservationsPerTick: 512 });
    for (let n = 1; n < 512; ++n) {
      expect(reader.accept(BigInt(n), page(n, { observations: [saw(1)], unfinished: true })).observations).toEqual([]);
    }
    const before = body(reader.watch(512n));
    expect(() => reader.accept(512n, page(512, { observations: [saw(1)], unfinished: true }))).toThrow(RangeError);
    expect(body(reader.watch(512n))).toBe(before);
    expect(reader.accept(512n, page(512, { observations: [saw(1)] })).observations).toHaveLength(512);
  });

  it("requires a u32 limit and permits situation-only updates at zero", () => {
    for (const n of [-1, 0.1, NaN, Infinity, 2 ** 32, null as unknown as number]) {
      expect(() => new scenario.Reader({ maxObservationsPerTick: n })).toThrow(RangeError);
    }
    expect(() => new scenario.Reader({ maxObservationsPerTick: 0xffffffff })).not.toThrow();
    const reader = new scenario.Reader({ maxObservationsPerTick: 0 });
    expect(() => reader.accept(1n, page(1, { observations: [saw(1)], current, finished: true }))).toThrow(RangeError);
    expect(body(reader.poll(1n))).toBe('{"after":null}');
    expect(reader.finished).toBe(false);
    expect(reader.accept(1n, page(1, { current, finished: true })).current?.tick).toBe(40n);
    expect(reader.finished).toBe(true);
  });

  it("recognizes all perception and advice variants and checks nested widths", () => {
    const reader = new scenario.Reader();
    const inputs = [
      { heard: { from: 4, language: 5, form: 6, understood: null } },
      { heard: { from: 4, language: 5, form: 6, understood: content } },
      { asked: { by: 4, about: 50 } },
      { received: { from: 4, content } },
      { saw: content },
    ];
    const remarks = [
      "early", "late", "need_information", "disputed", "no_response",
      { destination: 3 }, { need_sources: { stated: 1, minimum: 2 } },
    ];
    const commitments = remarks.map((advice, key) => ({
      key, topic: 50, deadline: 44, expected_duration: 3,
      comparisons: [{ speaker: 20, agreements: 1, checks: 0xffffffff }], advice,
    }));
    const observations = inputs.map((input) => ({ tick: 40, input }));
    for (const invalid of [
      { observations: [{ tick: 40, input: { ...inputs[2], ...inputs[3] } }] },
      { current: { ...current, commitments: [{ ...commitments[0], advice: "unknown" }] } },
      { current: { ...current, commitments: [{ ...commitments[0], comparisons: [{ speaker: 1, agreements: 0, checks: 2 ** 32 }] }] } },
      { current: { ...current, accounts: [null] } },
      { current: { ...current, person: "10" } }, { current: { ...current, secret: 5 } },
      { current, finished: 1 }, { observations, unfinished: 0 },
    ]) expect(() => reader.accept(1n, page(1, invalid))).toThrow();
    const accepted = reader.accept(1n, page(1, { current: { ...current, commitments }, observations, finished: true }));
    expect(accepted.observations).toHaveLength(5);
    expect(accepted.current?.commitments.at(-1)?.advice).toEqual({ need_sources: { stated: 1n, minimum: 2n } });
    expect(accepted.current?.commitments[0].comparisons[0].checks).toBe(0xffffffff);
    expect(reader.finished).toBe(true);
  });
});

function fixture() {
  const sent: { requestId: bigint, action: string }[] = [];
  const session = new Session({
    transport: "websocket",
    send(bytes) {
      const { message } = fromBinary(v0.ClientMessageSchema, bytes);
      if (message.case !== "actionRequest") throw new Error("expected reliable action");
      sent.push(message.value);
    },
    close() {},
    closed: Promise.resolve(),
  }, create(v0.WelcomeSchema));
  const reply = (value: v0.ActionResult) =>
    session.deliver(create(v0.ServerMessageSchema, { message: { case: "actionResult", value } }));
  return { sent, session, reply };
}

it("can ask during a watch without advancing it on the acknowledgement", () => {
  const { sent, session, reply } = fixture();
  const updates: boolean[] = [];
  let id = 0n;
  const role = scenario.follow(session, () => ++id, (_, done) => updates.push(done), (e) => { throw e; });
  const question = { recipient: 10n, topic: 50n };
  reply(page(1, { current }));
  expect(role.ask(question)).toBe(3n);
  expect(sent.map((s) => s.action)).toEqual([scenario.WATCH, scenario.WATCH, scenario.ASK]);
  reply(page(3));
  expect(updates).toEqual([false]);
  reply(page(2, { current, finished: true }));
  expect(updates).toEqual([false, true]);
  expect(() => role.ask(question)).toThrow("stopped");
});

it("keeps an alternative report separate from the pending watch", () => {
  const { sent, session, reply } = fixture();
  let id = 0n;
  const updates: boolean[] = [];
  const role = scenario.follow(session, () => ++id, (_, done) => updates.push(done), (e) => { throw e; });
  const claim = { recipient: 20n, topic: 50n, believed: 3n, said: 4n };
  reply(page(1, { current }));
  expect(role.contradict(claim)).toBe(3n);
  expect(sent.map((s) => s.action)).toEqual([scenario.WATCH, scenario.WATCH, scenario.CONTRADICT]);
  reply(page(3));
  reply(page(2, { current, finished: true }));
  expect(updates).toEqual([false, true]);
  expect(() => role.contradict(claim)).toThrow("stopped");
});

it("can tell someone something while the next observation is pending", () => {
  const { sent, session, reply } = fixture();
  let id = 0n;
  const updates: boolean[] = [];
  const role = scenario.follow(session, () => ++id, (_, done) => updates.push(done), (e) => { throw e; });
  const claim = { recipient: 20n, topic: 50n, value: 3n };
  reply(page(1, { current }));
  expect(role.tell(claim)).toBe(3n);
  expect(sent.map((s) => s.action)).toEqual([scenario.WATCH, scenario.WATCH, scenario.TELL]);
  reply(page(3));
  reply(page(2, { current, finished: true }));
  expect(updates).toEqual([false, true]);
  expect(() => role.tell(claim)).toThrow("stopped");
});

it("renews immediately and keeps every observation and order independent of a suspended renderer", () => {
  const { sent, session, reply } = fixture();
  const drawn: bigint[] = [], seen: bigint[] = [];
  const frames = new LatestFrame<bigint>((tick) => drawn.push(tick));
  let id = 0n;
  const role = scenario.follow(session, () => ++id, (update) => {
    for (const o of update.observations) {
      seen.push(o.tick);
      frames.submit(o.tick);
    }
  }, (e) => { throw e; });
  reply(page(1, { observations: [saw(1)] }));
  const order = role.choose({ destination: 3n });
  expect(order).toBe(3n);
  reply(page(3));
  reply(page(1));
  expect(sent.map((s) => s.action)).toEqual([scenario.WATCH, scenario.WATCH, scenario.CHOOSE]);
  reply(page(2, { observations: [saw(2), saw(3)], unfinished: true }));
  reply({ ...page(3, { observations: [saw(3), saw(4)], current, finished: true }), requestId: 4n });
  expect(sent.map((s) => s.requestId)).toEqual([1n, 2n, 3n, 4n]);
  expect(seen).toEqual([1n, 2n, 3n, 3n, 4n]);
  expect(drawn).toEqual([1n]);
  expect(frames.complete(1n)).toBe(true);
  expect(drawn).toEqual([1n, 4n]);
  expect(() => role.choose({ destination: 3n })).toThrow("stopped");
});

it("stops a failed watch and never assigns a late reply to the next occupant", () => {
  const { sent, session, reply } = fixture();
  let errors = 0, updates = 0, id = 0n;
  const start = () => scenario.follow(session, () => ++id, () => { updates++; }, () => { errors++; });
  const first = start();
  first.stop();
  const next = start();
  reply(page(1));
  expect(() => next.choose({ destination: 3n })).toThrow("assignment");
  reply({ ...page(1), requestId: 2n, status: v0.ActionStatus.REJECTED });
  reply({ ...page(1), requestId: 2n });
  expect([errors, updates, sent.length]).toEqual([1, 0, 2]);
  expect(() => next.choose({ destination: 3n })).toThrow("stopped");
});

it("stops renewing and reports an oversized tick only once", () => {
  const { sent, session, reply } = fixture();
  const errors: unknown[] = [], updates: scenario.Update[] = [];
  let id = 0n;
  const role = scenario.follow(session, () => ++id, (u) => updates.push(u), (e) => errors.push(e),
    { maxObservationsPerTick: 2 });
  reply(page(1, { observations: [saw(1)], unfinished: true }));
  reply(page(2, { observations: [saw(1), saw(2), saw(2)], unfinished: true }));
  reply(page(2, { observations: [saw(1)] }));
  expect(errors).toHaveLength(1);
  expect(errors[0]).toBeInstanceOf(RangeError);
  expect(updates).toEqual([{ observations: [], current: null }]);
  expect(sent.map((s) => s.requestId)).toEqual([1n, 2n]);
  expect(() => role.choose({ destination: 3n })).toThrow("stopped");
});
