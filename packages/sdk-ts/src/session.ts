// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { type MessageInitShape, clone, create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  ClientMessageSchema,
  CredentialsSchema,
  GoodbyeReason,
  type Hello,
  HelloSchema,
  IndependentComponentSchema,
  Role,
  type ServerMessage,
  ServerMessageSchema,
  Tier,
  type Welcome,
} from "./gen/osage/v0/protocol_pb.js";
import { FrameReader, frame } from "./framing.js";
import { ComponentBases } from "./suffix.js";
import { IndependentReader } from "./independent.js";

/** Protocol version spoken by this SDK. */
export const PROTOCOL_VERSION = "0.1";

/** A `Hello` for an anonymous client of the given role and tier. */
export function hello(implementation: string, version: string, role: Role, tier: Tier): Hello {
  return create(HelloSchema, {
    protocolVersions: [PROTOCOL_VERSION],
    client: { implementation, version },
    role,
    capabilities: { tier, contentKinds: ["builtin"], snapshotTickFloor: true },
    credentials: { credential: { case: "anonymous", value: {} } },
  });
}

/** `hello` presenting an identity credential (D-013) instead of being anonymous. */
export function withIdentity(helloMessage: Hello, credential: string): Hello {
  const copy = clone(HelloSchema, helloMessage);
  const value = new TextEncoder().encode(credential);
  copy.credentials = create(CredentialsSchema, { credential: { case: "verifiablePresentation", value } });
  return copy;
}

/** `hello` for an agent presenting the delegation of its responsible human. */
export function withDelegation(helloMessage: Hello, delegation: string): Hello {
  const copy = clone(HelloSchema, helloMessage);
  const value = new TextEncoder().encode(delegation);
  copy.role = Role.AGENT;
  copy.credentials = create(CredentialsSchema, { credential: { case: "delegation", value } });
  return copy;
}

/** Action asking the world for an agent delegation; the token is in `ActionResult.result`. */
export const DELEGATE_AGENT = "osage.delegate_agent";

/** Where a gateway announces its WebTransport endpoint, on its WebSocket host. */
export const WEBTRANSPORT_DISCOVERY_PATH = "/.well-known/osage/webtransport";

/** How a session reaches its gateway (ADR-0002 §3). */
export type Transport = "webtransport" | "websocket";

/** A gateway's WebTransport endpoint, as announced by `discover`. */
export interface WebTransportEndpoint {
  url: string;
  /** SHA-256 hashes of the gateway's self-signed certificate (development); empty: the web PKI vouches for it. */
  certificateHashes: Uint8Array<ArrayBuffer>[];
}

/** The gateway refused the session: its `Goodbye`. */
export class RefusedError extends Error {
  constructor(
    readonly reason: GoodbyeReason,
    readonly detail: string,
  ) {
    super(`refused by the gateway: ${GoodbyeReason[reason]} ${detail}`);
  }
}

const DISCOVERY_TIMEOUT_MS = 2000;
const WEBTRANSPORT_TIMEOUT_MS = 3000;

/** Application-stream offsets include the length prefix, starting at the first byte of Welcome.
 * Times use performance.timeOrigin + performance.now(). readUnixMs marks the read that completed this frame.
 */
export interface ReliableFrameTiming {
  /** Offsets are local to this stream. Older readers supplied timing only for the game stream. */
  lane?: "game" | "independent";
  /** Exact length-delimited record payload before conversion to ComponentChanged, on the independent stream. */
  wirePayload?: Uint8Array;
  start: number;
  end: number;
  readUnixMs: number;
  decodedUnixMs: number;
}

type FrameObserver = (message: ServerMessage, timing: ReliableFrameTiming) => void;
type Deliver = (bytes: Uint8Array, timing?: Omit<ReliableFrameTiming, "decodedUnixMs">, datagram?: boolean, independent?: boolean) => void;

type Listener = (message: ServerMessage) => void;

/** One connection to a gateway; delivers each encoded server message to the callback it was opened with. */
interface Link {
  readonly datagramDesiredSize?: number | null;
  readonly transport: Transport;
  /** Sends one encoded `ClientMessage`; a `volatile` one may travel as a datagram. */
  send(bytes: Uint8Array<ArrayBuffer>, volatile: boolean): void;
  close(): void;
  startIndependent?(): void;
  readonly closed: Promise<void>;
}

/** An open session with an osage gateway. */
export class Session {
  private readonly listeners = new Set<Listener>();
  /** Messages received before the first listener, handed to it. */
  private pending: ServerMessage[] | undefined = [];

  private readonly bases?: ComponentBases;
  private readonly independent?: IndependentReader;
  private invalid = false;
  private pendingBytes = 0;

  constructor(
    private readonly link: Link,
    readonly welcome: Welcome,
  ) {
    if (welcome.independentComponents.length) this.independent = new IndependentReader(new Set(welcome.independentComponents));
    if (welcome.suffixComponents.length) this.bases = new ComponentBases(welcome.suffixComponents);
  }

  /** Live datagram writer capacity, null on error and undefined on WebSocket. */
  get datagramDesiredSize(): number | null | undefined {
    return this.link.datagramDesiredSize;
  }

  get transport(): Transport {
    return this.link.transport;
  }

  /** @internal A reliable decode failure invalidates every subsequent reference. */
  invalidate(): void {
    this.invalid = true;
    this.pending = undefined;
    this.link.close();
  }

  /** @internal */
  deliver(message: ServerMessage, wireBytes?: number): void {
    if (this.invalid) return;
    let waiting: ServerMessage[] | undefined;
    try {
      waiting = this.independent?.afterGame(message);
    } catch {
      this.invalidate();
      return;
    }
    this.submit(message, wireBytes);
    if (waiting) for (const ready of waiting) this.submit(ready);
  }

  /** @internal Decode independently from application delivery, which can wait for its matching EntityEnter. */
  receiveIndependent(bytes: Uint8Array, decoded: (m: ServerMessage) => void): void {
    if (this.invalid) return;
    try {
      if (!this.independent) throw new Error("unrequested independent component");
      const update = fromBinary(IndependentComponentSchema, bytes);
      const message = this.independent.message(update);
      decoded(message);
      const ready = this.independent.receive(update, message, bytes.length);
      if (ready) this.submit(ready, bytes.length);
    } catch {
      this.invalidate();
    }
  }

  private submit(message: ServerMessage, wireBytes?: number): void {
    if (this.invalid) return;
    if (this.bases || this.independent || message.message.case === "componentSuffix") {
      try {
        if (!this.bases && message.message.case === "componentSuffix") throw new Error("unrequested compact component");
        if (this.pending) {
          const suffix = message.message.case === "componentSuffix" ? message.message.value.suffixBytes : 0;
          this.pendingBytes += 128 + (wireBytes ?? toBinary(ServerMessageSchema, message).length) + suffix;
          if (this.pendingBytes > 4 * 1024 * 1024) throw new Error("compact reader backlog full");
        }
        if (this.bases) message = this.bases.expand(message);
      } catch {
        this.invalidate();
        return;
      }
    }
    if (this.pending) this.pending.push(message);
    for (const listener of this.listeners) listener(message);
  }

  /** Calls `listener` for every server message after the Welcome; returns an unsubscribe function. */
  onMessage(listener: Listener): () => void {
    this.listeners.add(listener);
    const pending = this.pending ?? [];
    this.pending = undefined;
    for (const message of pending) listener(message);
    return () => this.listeners.delete(listener);
  }

  /** Resolves when the connection closes. */
  closed(): Promise<void> {
    return this.link.closed;
  }

  send(message: MessageInitShape<typeof ClientMessageSchema>["message"]): void {
    this.link.send(toBinary(ClientMessageSchema, create(ClientMessageSchema, { message })), false);
  }

  /**
   * Sends an Intent for `entity`: `value` encoded as component type `typeId` (see `World.typeId`). Intents are
   * volatile: over WebTransport they travel as datagrams, and the server keeps the latest sequence.
   */
  sendIntent(sequence: bigint, entity: bigint, typeId: number, value: Uint8Array): void {
    const message = create(ClientMessageSchema, {
      message: { case: "intent", value: { sequence, entity, input: { type: typeId, value } } },
    });
    this.link.send(toBinary(ClientMessageSchema, message), true);
  }

  close(): void {
    this.send({ case: "goodbye", value: { reason: GoodbyeReason.NORMAL } });
    this.link.close();
  }
}

/**
 * Connects to the world at `url` (e.g. `ws://127.0.0.1:7878`), sends `hello` and resolves with the session once
 * welcomed. Where the runtime has WebTransport (browsers), uses the gateway's WebTransport endpoint if it announces
 * one and it answers, WebSocket otherwise; `transport` forces one.
 */
export async function connect(
  url: string,
  helloMessage: Hello,
  options: {
    transport?: Transport | "auto";
    onReliableFrame?: FrameObserver;
    /** Experimentally keep eight WebTransport datagram reads pending in issue order. */
    datagramReadAhead?: boolean;
  } = {},
): Promise<Session> {
  const wanted = options.transport ?? "auto";
  if (wanted !== "websocket" && typeof WebTransport !== "undefined") {
    try {
      const endpoint = url.startsWith("https://")
        ? { url, certificateHashes: [] }
        : await within(discover(url), DISCOVERY_TIMEOUT_MS);
      if (endpoint) {
        const opening = open(
          (deliver) => webTransportLink(endpoint, deliver, Boolean(options.onReliableFrame), options.datagramReadAhead),
          helloMessage,
          options.onReliableFrame,
        );
        return await within(opening, WEBTRANSPORT_TIMEOUT_MS, (late) => late.close());
      }
    } catch (error) {
      if (error instanceof RefusedError || wanted === "webtransport") throw error;
      // UDP blocked, endpoint down…: WebSocket.
    }
  }
  if (wanted === "webtransport") throw new Error("WebTransport is not available");
  return open((deliver) => webSocketLink(url, deliver), helloMessage);
}

/** Asks the gateway at `url` (`ws://` or `wss://`) for its WebTransport endpoint; `undefined` if it has none. */
export async function discover(url: string): Promise<WebTransportEndpoint | undefined> {
  const http = url.replace(/^ws(s?):\/\//, "http$1://");
  if (http === url) return undefined;
  const response = await fetch(new URL(WEBTRANSPORT_DISCOVERY_PATH, http), { cache: "no-store" });
  if (!response.ok) return undefined;
  const advert = (await response.json()) as { url: string; certificateHashes?: string[] };
  return { url: advert.url, certificateHashes: (advert.certificateHashes ?? []).map(fromHex) };
}

async function open(makeLink: (deliver: Deliver) => Promise<Link>, helloMessage: Hello, observe?: FrameObserver) {
  let session: Session | undefined;
  let settle!: { resolve: (session: Session) => void; reject: (error: Error) => void };
  const welcomed = new Promise<Session>((resolve, reject) => (settle = { resolve, reject }));
  const link: Link = await makeLink((bytes, timing, datagram, independent) => {
    if (independent) {
      if (!session) throw new Error("independent stream before admission");
      return session.receiveIndependent(bytes, message => {
        if (observe && timing) observe(message, {...timing, lane:"independent", wirePayload:bytes,
          decodedUnixMs: performance.timeOrigin + performance.now()});
      });
    }
    let message: ServerMessage;
    try {
      message = fromBinary(ServerMessageSchema, bytes);
    } catch (error) {
      if (datagram) return;
      if (session) return session.invalidate();
      link.close();
      return settle.reject(error instanceof Error ? error : new Error("malformed Welcome"));
    }
    if (datagram && message.message.case !== "state") return;
    if (observe && timing) observe(message, { ...timing, lane: "game", decodedUnixMs: performance.timeOrigin + performance.now() });
    if (session) return session.deliver(message, bytes.length);
    const first = message.message;
    // A datagram may overtake the Welcome on the stream; its state is of no use yet.
    if (first.case === "state") return;
    if (first.case === "welcome") {
      const projected = first.value.projectedTransformSource;
      if (projected && (!helloMessage.capabilities?.snapshotTickFloor ||
          !first.value.schemas?.types.some(t => t.id === projected && !t.volatile && t.name === helloMessage.capabilities?.projectedTransformSource) ||
          first.value.suffixComponents.includes(projected) || first.value.independentComponents.includes(projected))) {
        link.close();
        return settle.reject(new Error("unrequested transform projection"));
      }
      const wanted = new Set(helloMessage.capabilities?.suffixComponents);
      const allowed = first.value.schemas?.types.filter(t => !t.volatile && wanted.has(t.name)).map(t => t.id) ?? [];
      if (first.value.suffixComponents.some(id => !allowed.includes(id))) {
        link.close();
        return settle.reject(new Error("unrequested compact component"));
      }
      const requested = new Set(helloMessage.capabilities?.independentComponents);
      const valid = new Set(first.value.schemas?.types.filter(t => !t.volatile && requested.has(t.name)).map(t=>t.id));
      const ids = first.value.independentComponents;
      if (ids.length && (!link.startIndependent || new Set(ids).size !== ids.length ||
          ids.some(id => !valid.has(id) || first.value.suffixComponents.includes(id)))) {
        link.close();
        return settle.reject(new Error("unrequested independent component"));
      }
      session = new Session(link, first.value);
      if (ids.length) link.startIndependent!();
      return settle.resolve(session);
    }
    link.close();
    settle.reject(
      first.case === "goodbye"
        ? new RefusedError(first.value.reason, first.value.detail)
        : new Error("expected Welcome as the first server message"),
    );
  });
  link.closed.then(() => settle.reject(new Error("connection closed before Welcome")));
  const first = create(ClientMessageSchema, { message: { case: "hello", value: helloMessage } });
  link.send(toBinary(ClientMessageSchema, first), false);
  return welcomed;
}

function webSocketLink(url: string, deliver: (bytes: Uint8Array) => void): Promise<Link> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    const closed = new Promise<void>((done) => socket.addEventListener("close", () => done(), { once: true }));
    socket.addEventListener("error", () => reject(new Error(`cannot connect to ${url}`)), { once: true });
    socket.addEventListener("message", (event) => deliver(new Uint8Array(event.data as ArrayBuffer)));
    socket.addEventListener(
      "open",
      () =>
        resolve({
          transport: "websocket",
          send: (bytes) => socket.send(bytes),
          close: () => socket.close(),
          closed,
        }),
      { once: true },
    );
  });
}

/**
 * One bidirectional stream carries every reliable message, length-prefixed; server states arrive as datagrams,
 * and intents leave as datagrams when they fit.
 */
async function webTransportLink(endpoint: WebTransportEndpoint, deliver: Deliver, trace: boolean, readAhead = false): Promise<Link> {
  const serverCertificateHashes = endpoint.certificateHashes.map((value) => ({ algorithm: "sha-256", value }));
  const transport = new WebTransport(endpoint.url, serverCertificateHashes.length ? { serverCertificateHashes } : {});
  await transport.ready;
  const stream = await transport.createBidirectionalStream();
  const writer = stream.writable.getWriter();
  const datagrams = transport.datagrams.writable.getWriter();
  const closed = transport.closed.then(
    () => undefined,
    () => undefined,
  );

  async function readStream(readable: ReadableStream<Uint8Array>, independent = false) {
    const frames = new FrameReader();
    const reader = readable.getReader();
    let received = 0, start = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const readUnixMs = trace ? performance.timeOrigin + performance.now() : 0;
      if (trace) received += value.byteLength;
      frames.push(value);
      for (let payload = frames.next(); payload; payload = frames.next()) {
        const end = trace ? received - frames.bufferedBytes : 0;
        deliver(payload, trace ? {start, end, readUnixMs} : undefined, false, independent);
        start = end;
      }
    }
  }
  void readStream(stream.readable).catch(() => {}).finally(() => transport.close());
  void (async () => {
    const reader = transport.datagrams.readable.getReader();
    if (readAhead) return readAheadDatagrams(reader, value => deliver(value, undefined, true));
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      deliver(value, undefined, true);
    }
  })().catch(() => {});

  return {
    transport: "webtransport",
    get datagramDesiredSize() { return datagrams.desiredSize; },
    startIndependent() {
      const incoming = transport.incomingUnidirectionalStreams.getReader();
      void (async () => {
        const first = await incoming.read();
        if (first.done) return;
        await Promise.race([readStream(first.value, true), incoming.read()]);
      })().catch(() => {}).finally(() => transport.close());
    },
    send(bytes, volatile) {
      if (volatile && bytes.length <= transport.datagrams.maxDatagramSize) {
        datagrams.write(bytes).catch(() => {});
      } else {
        writer.write(frame(bytes)).catch(() => {});
      }
    },
    close: () => transport.close(),
    closed,
  };
}

/** @internal Bounded read-ahead for a single volatile datagram lane. */
export async function readAheadDatagrams(
  reader: Pick<ReadableStreamDefaultReader<Uint8Array>, "read">,
  deliver: (value: Uint8Array) => void,
): Promise<void> {
  // A transport failure can reject all outstanding reads at once. Observe
  // each rejection immediately, including those behind the current head.
  const next = () => reader.read().catch(() => undefined);
  const pending = Array.from({ length: 8 }, next);
  for (let head = 0; ; head = (head + 1) % pending.length) {
    const packet = await pending[head];
    if (!packet || packet.done) return;
    pending[head] = next();
    deliver(packet.value);
  }
}

/** `promise`, or a timeout error after `ms`; `late` receives a result that comes after the timeout. */
function within<T>(promise: Promise<T>, ms: number, late?: (value: T) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error(`no answer within ${ms} ms`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        if (expired) late?.(value);
        else resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
}
