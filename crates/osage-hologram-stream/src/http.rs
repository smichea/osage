// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The holograms' own small HTTP/1.1: a server beside a world that sends
//! block files and answers what a viewer needs, and a client that asks
//! for them over one kept-alive connection.
//!
//! - `GET /h/PATH`: the file at PATH under the server's folder of holograms.
//! - `GET /need?QUERY`: what the world answers for QUERY (a viewer's place
//!   and speed, say), as JSON.

use std::{
    io::{self, BufRead as _, BufReader, Read as _, Write as _},
    net::{TcpListener, TcpStream},
    path::PathBuf,
    sync::Arc,
    thread,
    time::Duration,
};

/// What a world answers to `/need?QUERY`: JSON, or none for a bad query.
pub type Need = dyn Fn(&str) -> Option<String> + Send + Sync;

/// Serves `root`'s files and `need` on `listener`, a thread a connection;
/// runs until the program ends.
pub fn serve(listener: TcpListener, root: PathBuf, need: Arc<Need>) -> io::Result<thread::JoinHandle<()>> {
    thread::Builder::new().name("hologram-http".to_owned()).spawn(move || {
        for stream in listener.incoming().flatten() {
            let (root, need) = (root.clone(), need.clone());
            let _ = thread::Builder::new().name("hologram-http-client".to_owned()).spawn(move || {
                let _ = answer(stream, &root, &*need);
            });
        }
    })
}

fn answer(stream: TcpStream, root: &std::path::Path, need: &Need) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(60)))?;
    stream.set_nodelay(true)?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut writer = stream;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            return Ok(());
        }
        // The headers: none is needed (no request has a body).
        loop {
            let mut header = String::new();
            if reader.read_line(&mut header)? == 0 || header.trim().is_empty() {
                break;
            }
        }
        let mut parts = line.split_whitespace();
        let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
        if method != "GET" {
            reply(&mut writer, "405 Method Not Allowed", "text/plain", b"GET only")?;
        } else if let Some(query) = target.strip_prefix("/need?") {
            match need(query) {
                Some(json) => reply(&mut writer, "200 OK", "application/json", json.as_bytes())?,
                None => reply(&mut writer, "400 Bad Request", "text/plain", b"bad query")?,
            }
        } else if let Some(path) = target.strip_prefix("/h/").filter(|p| safe(p)) {
            match std::fs::read(root.join(path)) {
                Ok(bytes) => {
                    let kind = if path.ends_with(".json") { "application/json" } else { "application/octet-stream" };
                    reply(&mut writer, "200 OK", kind, &bytes)?;
                }
                Err(_) => reply(&mut writer, "404 Not Found", "text/plain", b"no such file")?,
            }
        } else {
            reply(&mut writer, "404 Not Found", "text/plain", b"no such thing")?;
        }
    }
}

/// A path of plain names: letters, digits, `-`, `_`, `.`, `+`, `/`, never `..`.
fn safe(path: &str) -> bool {
    !path.is_empty()
        && !path.contains("..")
        && !path.starts_with('/')
        && path.chars().all(|c| c.is_ascii_alphanumeric() || "-_.+/".contains(c))
}

fn reply(stream: &mut TcpStream, status: &str, kind: &str, body: &[u8]) -> io::Result<()> {
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\n\r\n", body.len());
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()
}

/// Asks a hologram server, over one connection kept alive (made again when
/// the server closes it).
pub struct Client {
    address: String,
    connection: Option<BufReader<TcpStream>>,
}

impl Client {
    /// A client of the server at `address` (`host:port`).
    pub fn new(address: impl Into<String>) -> Self {
        Self { address: address.into(), connection: None }
    }

    /// The body of `GET path` (`/h/...` or `/need?...`); an error unless 200.
    pub fn get(&mut self, path: &str) -> io::Result<Vec<u8>> {
        self.get_checked(path, None, None)
    }

    /// Retrieve a complete body matching an optional exact declaration and
    /// an independent optional inclusive byte allowance.
    ///
    /// Checks precede payload allocation and explicit body reads. Buffered
    /// header reads may prefetch bytes. Length agreement cannot authenticate
    /// content or establish an independent limit on server declarations.
    pub fn get_checked(
        &mut self,
        path: &str,
        expected_bytes: Option<u64>,
        max_bytes: Option<u64>,
    ) -> io::Result<Vec<u8>> {
        let address = &self.address;
        exchange(
            &mut self.connection,
            BodyLimits { expected_bytes, max_bytes },
            || {
                let stream = TcpStream::connect(address)?;
                stream.set_nodelay(true)?;
                stream.set_read_timeout(Some(Duration::from_secs(30)))?;
                Ok(BufReader::new(stream))
            },
            |stream| {
                let request = format!("GET {path} HTTP/1.1\r\nHost: {address}\r\nUser-Agent: osage-hologram\r\n\r\n");
                stream.write_all(request.as_bytes())
            },
        )
    }
}

// Both byte limits include line endings.
const LINE_BYTES: usize = 8192;
const HEAD_BYTES: usize = 32768;
const HEAD_FIELDS: usize = 128;

#[derive(Clone, Copy)]
struct BodyLimits {
    expected_bytes: Option<u64>,
    max_bytes: Option<u64>,
}

impl BodyLimits {
    fn preflight(self) -> io::Result<()> {
        if let (Some(expected), Some(maximum)) = (self.expected_bytes, self.max_bytes)
            && expected > maximum
        {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "expected body exceeds allowance"));
        }
        Ok(())
    }

    fn admit(self, length: u64) -> io::Result<usize> {
        if self.expected_bytes.is_some_and(|expected| expected != length) {
            return Err(invalid_response("Content-Length mismatch"));
        }
        if self.max_bytes.is_some_and(|maximum| length > maximum) {
            return Err(invalid_response("body exceeds allowance"));
        }
        let size = usize::try_from(length).map_err(|_| invalid_response("body exceeds address space"))?;
        if size > isize::MAX as usize {
            return Err(invalid_response("body exceeds allocation limit"));
        }
        Ok(size)
    }
}

fn invalid_response(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

fn stale_connection(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::BrokenPipe
            | io::ErrorKind::ConnectionReset
            | io::ErrorKind::ConnectionAborted
            | io::ErrorKind::NotConnected
            | io::ErrorKind::UnexpectedEof
    )
}

// Restore the connection only after consuming a complete persistent response.
fn exchange<R, O, S>(
    slot: &mut Option<BufReader<R>>,
    limits: BodyLimits,
    mut open: O,
    mut send: S,
) -> io::Result<Vec<u8>>
where
    R: io::Read,
    O: FnMut() -> io::Result<BufReader<R>>,
    S: FnMut(&mut R) -> io::Result<()>,
{
    limits.preflight()?;
    let mut reused = slot.is_some();
    loop {
        let mut reader = match slot.take() {
            Some(reader) => reader,
            None => open()?,
        };
        let started = send(reader.get_mut()).and_then(|()| {
            if reader.fill_buf()?.is_empty() { Err(io::Error::from(io::ErrorKind::UnexpectedEof)) } else { Ok(()) }
        });
        if let Err(error) = started {
            if reused && stale_connection(&error) {
                reused = false;
                continue;
            }
            return Err(error);
        }

        // Once any response byte arrives, parsing and body errors are final.
        let (body, persistent) = read_response(&mut reader, limits, allocate_body)?;
        if persistent {
            *slot = Some(reader);
        }
        return Ok(body);
    }
}

fn response_line<'a, R: io::Read>(
    reader: &mut BufReader<R>,
    storage: &'a mut [u8; LINE_BYTES],
    remaining: &mut usize,
) -> io::Result<&'a [u8]> {
    let mut used = 0;
    loop {
        let room = (storage.len() - used).min(*remaining);
        if room == 0 {
            return Err(invalid_response("response head exceeds limit"));
        }
        let available = reader.fill_buf()?;
        if available.is_empty() {
            return Err(io::Error::from(io::ErrorKind::UnexpectedEof));
        }
        let part = &available[..available.len().min(room)];
        let newline = part.iter().position(|&byte| byte == b'\n');
        let count = newline.map_or(part.len(), |index| index + 1);
        storage[used..used + count].copy_from_slice(&part[..count]);
        reader.consume(count);
        used += count;
        *remaining -= count;

        if newline.is_some() {
            let line = storage[..used].strip_suffix(b"\r\n").ok_or_else(|| invalid_response("expected CRLF"))?;
            if line.iter().any(|&b| (b < b' ' && b != b'\t') || b == 127) {
                return Err(invalid_response("invalid response control character"));
            }
            return Ok(line);
        }
    }
}

fn token_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&byte)
}

fn decimal_length(value: &[u8]) -> io::Result<u64> {
    if value.is_empty() || !value.iter().all(u8::is_ascii_digit) {
        return Err(invalid_response("invalid Content-Length"));
    }
    value.iter().try_fold(0_u64, |n, &digit| {
        n.checked_mul(10)
            .and_then(|n| n.checked_add(u64::from(digit - b'0')))
            .ok_or_else(|| invalid_response("Content-Length overflow"))
    })
}

fn response_head<R: io::Read>(reader: &mut BufReader<R>, limits: BodyLimits) -> io::Result<(usize, bool)> {
    let mut storage = [0; LINE_BYTES];
    let mut remaining = HEAD_BYTES;
    let status = response_line(reader, &mut storage, &mut remaining)?;
    let http11 = if status.starts_with(b"HTTP/1.1 200 ") {
        true
    } else if status.starts_with(b"HTTP/1.0 200 ") {
        false
    } else {
        return Err(invalid_response("expected HTTP 200 response"));
    };

    let mut length = None;
    let mut close = false;
    let mut keep_alive = false;
    let mut fields = 0;
    loop {
        let line = response_line(reader, &mut storage, &mut remaining)?;
        if line.is_empty() {
            break;
        }
        fields += 1;
        if fields > HEAD_FIELDS {
            return Err(invalid_response("too many response fields"));
        }
        let colon = line.iter().position(|&b| b == b':').ok_or_else(|| invalid_response("missing field delimiter"))?;
        let name = &line[..colon];
        if name.is_empty() || !name.iter().copied().all(token_byte) {
            return Err(invalid_response("invalid field name"));
        }
        // response_line already rejected whitespace controls except HTAB.
        let value = line[colon + 1..].trim_ascii();
        if name.eq_ignore_ascii_case(b"Content-Length") {
            if length.is_some() {
                return Err(invalid_response("repeated Content-Length"));
            }
            length = Some(decimal_length(value)?);
        } else if name.eq_ignore_ascii_case(b"Transfer-Encoding") {
            return Err(invalid_response("unsupported Transfer-Encoding"));
        } else if name.eq_ignore_ascii_case(b"Connection") {
            for item in value.split(|&b| b == b',') {
                let token = item.trim_ascii();
                if token.is_empty() || !token.iter().copied().all(token_byte) {
                    return Err(invalid_response("invalid Connection option"));
                }
                close |= token.eq_ignore_ascii_case(b"close");
                keep_alive |= token.eq_ignore_ascii_case(b"keep-alive");
            }
        }
    }
    let length = length.ok_or_else(|| invalid_response("missing Content-Length"))?;
    Ok((limits.admit(length)?, !close && (http11 || keep_alive)))
}

fn allocate_body(length: usize) -> io::Result<Vec<u8>> {
    let mut body = Vec::new();
    body.try_reserve_exact(length).map_err(|_| io::Error::from(io::ErrorKind::OutOfMemory))?;
    body.resize(length, 0);
    Ok(body)
}

// Keep allocation admission observable without duplicating the parser.
fn read_response<R: io::Read>(
    reader: &mut BufReader<R>,
    limits: BodyLimits,
    allocate: impl FnOnce(usize) -> io::Result<Vec<u8>>,
) -> io::Result<(Vec<u8>, bool)> {
    let (length, persistent) = response_head(reader, limits)?;
    let mut body = allocate(length)?;
    if body.len() != length {
        return Err(invalid_response("incorrect body storage length"));
    }
    reader.read_exact(&mut body)?;
    Ok((body, persistent))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_and_needs_come_over_one_connection() {
        let root = std::env::temp_dir().join(format!("osage-hologram-http-{}", std::process::id()));
        std::fs::create_dir_all(root.join("a")).unwrap();
        std::fs::write(root.join("a/view-b00-00.ivf"), b"block").unwrap();
        std::fs::create_dir_all(root.join("+x_1_0_-2")).unwrap();
        std::fs::write(root.join("+x_1_0_-2/mask.ivf"), b"tile").unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let need: Arc<Need> = Arc::new(|query: &str| (query == "x=1").then(|| "[\"a\"]".to_owned()));
        serve(listener, root.clone(), need).unwrap();
        let mut client = Client::new(address);
        assert_eq!(client.get("/h/a/view-b00-00.ivf").unwrap(), b"block");
        assert_eq!(client.get("/h/+x_1_0_-2/mask.ivf").unwrap(), b"tile", "a tile's key");
        assert_eq!(client.get("/need?x=1").unwrap(), b"[\"a\"]");
        assert!(client.get("/need?x=2").is_err());
        assert!(client.get("/h/../secret").is_err());
        assert!(client.get("/h/a/missing.ivf").is_err());
        assert_eq!(client.get("/h/a/view-b00-00.ivf").unwrap(), b"block", "still served after errors");
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
mod proposal_checks {
    use super::{
        BodyLimits, BufReader, HEAD_BYTES, HEAD_FIELDS, LINE_BYTES, allocate_body, exchange, io, read_response,
    };

    fn limits(expected_bytes: Option<u64>, max_bytes: Option<u64>) -> BodyLimits {
        BodyLimits { expected_bytes, max_bytes }
    }

    fn reader(bytes: &[u8]) -> BufReader<&[u8]> {
        BufReader::with_capacity(7, bytes)
    }

    fn unread(input: &BufReader<&[u8]>) -> usize {
        input.buffer().len() + input.get_ref().len()
    }

    fn reject(head: &str, bounds: BodyLimits) {
        let wire = format!("{head}data");
        let mut input = reader(wire.as_bytes());
        let result = read_response(&mut input, bounds, |_| panic!("allocated rejected body"));
        assert!(result.is_err());
        assert!(unread(&input) >= 4);
    }

    #[test]
    fn inconsistent_lengths_fail_before_allocation_and_body_reads() {
        let head = "HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\n";
        for bounds in [limits(Some(3), None), limits(Some(5), None), limits(None, Some(3)), limits(Some(4), Some(3))] {
            reject(head, bounds);
        }
        let wire = format!("{head}data");
        let mut input = reader(wire.as_bytes());
        let (body, persistent) = read_response(&mut input, limits(None, None), allocate_body).unwrap();
        assert_eq!(body, b"data");
        assert!(persistent);
        assert_eq!(unread(&input), 0);
    }

    #[test]
    fn impossible_expectation_precedes_send() {
        let mut slot = Some(reader(b"unchanged"));
        let result =
            exchange(&mut slot, limits(Some(4), Some(3)), || panic!("opened connection"), |_| panic!("sent request"));
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::InvalidInput);
        assert_eq!(unread(slot.as_ref().unwrap()), 9);
    }

    #[test]
    fn ambiguous_and_malformed_lengths_are_rejected() {
        for field in [
            "Other: 4",
            "Content-Length: 4\r\ncontent-length: 4",
            "Content-Length: 4\r\nContent-Length: 3",
            "Content-Length: +4",
            "Content-Length: -4",
            "Content-Length: \t",
            "Content-Length: 4x",
            "Content-Length: 4, 4",
            "Content-Length: 4 0",
            "Content-Length: 18446744073709551616",
            "Content-Length: 18446744073709551615",
            "Content-Length : 4",
            " Content-Length: 4",
            "Content-Length: 4\r\nTransfer-Encoding: chunked",
            "transfer-encoding: identity\r\nContent-Length: 4",
            "Content-Length: 4\r\nBroken",
            "Content-Length: 4\r\nX: bad\0value",
        ] {
            reject(&format!("HTTP/1.1 200 OK\r\n{field}\r\n\r\n"), limits(None, None));
        }
    }

    #[test]
    fn status_and_headers_must_be_complete_and_bounded() {
        for status in ["HTTP/1.1 404 Missing", "HTTP/1.1 2000 Invalid", "OTHER 200 OK"] {
            reject(&format!("{status}\r\nContent-Length: 4\r\n\r\n"), limits(None, None));
        }
        for wire in [
            "HTTP/1.1 200 OK\r\nContent-Length: 4\r\n",
            "HTTP/1.1 200 OK\r\nContent-Length: 4\r",
            "HTTP/1.1 200 OK\nContent-Length: 4\n\n",
            "HTTP/1.1 200 OK\r\nContent-Length: 4\r\n \r\n",
        ] {
            let mut input = reader(wire.as_bytes());
            assert!(read_response(&mut input, limits(None, None), |_| panic!("allocated")).is_err());
        }
        let long = "x".repeat(LINE_BYTES);
        let fields = "X: a\r\n".repeat(HEAD_FIELDS);
        let wide = format!("X: {}\r\n", "x".repeat(4096)).repeat(HEAD_BYTES / 4096 + 1);
        for prefix in [
            format!("HTTP/1.1 200 {long}\r\n"),
            format!("HTTP/1.1 200 OK\r\nX: {long}\r\n"),
            format!("HTTP/1.1 200 OK\r\n{fields}"),
            format!("HTTP/1.1 200 OK\r\n{wide}"),
        ] {
            reject(&format!("{prefix}Content-Length: 4\r\n\r\n"), limits(None, None));
        }
    }

    #[test]
    fn exact_allowance_preserves_buffer_and_next_response() {
        let wire = b"HTTP/1.1 200 OK\r\ncOnTeNt-LeNgTh:\t004 \r\n\r\n\
                     \x00\xffabHTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n";
        let mut input = BufReader::with_capacity(256, &wire[..]);
        let mut address = 0;
        let (body, persistent) = read_response(&mut input, limits(Some(4), Some(4)), |size| {
            assert_eq!(size, 4);
            let buffer = allocate_body(size)?;
            address = buffer.as_ptr() as usize;
            Ok(buffer)
        })
        .unwrap();
        assert_eq!(body.as_ptr() as usize, address);
        assert_eq!(body, b"\x00\xffab");
        assert!(persistent);
        let (empty, persistent) = read_response(&mut input, limits(Some(0), Some(0)), allocate_body).unwrap();
        assert!(empty.is_empty());
        assert!(persistent);
        assert_eq!(unread(&input), 0);
    }

    #[test]
    fn rejection_and_truncation_discard_without_retry() {
        for wire in [
            "HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nwrong",
            "HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nabc",
            "HTTP/1.1 200 OK\r\nContent-Length: 4\r\n",
            "HTTP/1.1 404 Missing\r\nContent-Length: 4\r\n\r\ndata",
            "HTTP/1.1 200 OK\r\nContent-Length: +4\r\n\r\ndata",
        ] {
            let mut slot = Some(reader(wire.as_bytes()));
            let bounds = limits(Some(4), None);
            let result = exchange(&mut slot, bounds, || panic!("retried rejection"), |_| Ok(()));
            assert!(result.is_err());
            assert!(slot.is_none());
            let body = exchange(
                &mut slot,
                bounds,
                || Ok(reader(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\ngood")),
                |_| Ok(()),
            )
            .unwrap();
            assert_eq!(body, b"good");
            assert!(slot.is_some());
        }
    }

    #[test]
    fn stale_reuse_recovers_once_and_close_retires_connection() {
        for broken_write in [false, true] {
            let mut slot = Some(reader(b""));
            let mut opens = 0;
            let mut sends = 0;
            let body = exchange(
                &mut slot,
                limits(Some(2), Some(2)),
                || {
                    opens += 1;
                    Ok(reader(b"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 2\r\n\r\nok"))
                },
                |_| {
                    sends += 1;
                    if broken_write && sends == 1 {
                        return Err(io::ErrorKind::BrokenPipe.into());
                    }
                    Ok(())
                },
            )
            .unwrap();
            assert_eq!(body, b"ok");
            assert_eq!((opens, sends), (1, 2));
            assert!(slot.is_none());
        }
        let mut slot = Some(reader(b""));
        let mut opens = 0;
        let result = exchange(
            &mut slot,
            limits(None, None),
            || {
                opens += 1;
                Ok(reader(b""))
            },
            |_| Ok(()),
        );
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::UnexpectedEof);
        assert_eq!(opens, 1);
        assert!(slot.is_none());
    }

    #[test]
    fn allocation_failure_preserves_unread_body() {
        let mut input = reader(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\ndata");
        let result = read_response(&mut input, limits(Some(4), Some(4)), |size| {
            assert_eq!(size, 4);
            Err(io::ErrorKind::OutOfMemory.into())
        });
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::OutOfMemory);
        assert_eq!(unread(&input), 4);
    }
}

#[cfg(test)]
mod independent_boundary {
    use super::*;
    use std::cell::Cell;
    use std::io::{self, BufReader, Cursor};

    fn lim(expected_bytes: Option<u64>, max_bytes: Option<u64>) -> BodyLimits {
        BodyLimits { expected_bytes, max_bytes }
    }

    fn run(raw: &str, limits: BodyLimits) -> (io::Result<(Vec<u8>, bool)>, usize) {
        let mut reader = BufReader::new(Cursor::new(raw.as_bytes().to_vec()));
        let calls = Cell::new(0usize);
        let result = read_response(&mut reader, limits, |n| {
            calls.set(calls.get() + 1);
            allocate_body(n)
        });
        (result, calls.get())
    }

    #[test]
    fn admission_is_exact_and_mismatch_wins_inside_allowance() {
        assert!(lim(Some(4), None).admit(3).is_err());
        assert!(lim(Some(4), None).admit(5).is_err());
        assert_eq!(lim(Some(4), None).admit(4).unwrap(), 4);
        assert_eq!(lim(None, Some(4)).admit(4).unwrap(), 4);
        assert!(lim(None, Some(4)).admit(5).is_err());
        assert_eq!(lim(Some(4), Some(4)).admit(4).unwrap(), 4);
        // Declaration below the allowance still must match exactly.
        assert!(lim(Some(3), Some(4)).admit(4).is_err());
        assert!(lim(Some(5), Some(4)).preflight().is_err());
        assert!(lim(Some(4), Some(4)).preflight().is_ok());
        assert_eq!(lim(None, None).admit(0).unwrap(), 0);
        assert_eq!(lim(Some(0), Some(0)).admit(0).unwrap(), 0);
        assert!(lim(Some(0), None).admit(1).is_err());
    }

    #[test]
    fn parser_rejects_before_allocation_in_both_directions() {
        let raw = "HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nabcd";
        for limits in [lim(Some(3), None), lim(Some(5), None), lim(None, Some(3)), lim(Some(5), Some(9))] {
            let (result, calls) = run(raw, limits);
            let error = result.unwrap_err();
            assert_eq!(error.kind(), io::ErrorKind::InvalidData);
            assert_eq!(calls, 0);
        }
        let (result, calls) = run(raw, lim(Some(4), Some(4)));
        let (body, persistent) = result.unwrap();
        assert_eq!((body.as_slice(), persistent, calls), (&b"abcd"[..], true, 1));
    }

    #[test]
    fn ambiguous_heads_never_reach_allocation() {
        assert!(decimal_length(b"").is_err());
        for bad in ["+4", "-0", "0x4", "1 0", "4.0", "\u{ff14}", "18446744073709551616"] {
            assert!(decimal_length(bad.as_bytes()).is_err(), "{bad}");
        }
        assert_eq!(decimal_length(b"18446744073709551615").unwrap(), u64::MAX);
        let heads = [
            "HTTP/1.1 200 OK\r\nContent-Length : 4\r\n\r\nabcd",
            "HTTP/1.1 200 OK\r\nContent-Length: 4\r\n 4\r\n\r\nabcd",
            "HTTP/1.1 200 OK\r\nContent-Length: 4\r\ncontent-length: 4\r\n\r\nabcd",
            "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\nabcd",
            "HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\nContent-Length: 4\r\n\r\nabcd",
            "HTTP/1.1 200 OK\r\nContent-Length: +4\r\n\r\nabcd",
            "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close,\r\n\r\nabcd",
            "HTTP/1.1 200 OK\nContent-Length: 4\r\n\r\nabcd",
            "HTTP/1.1 2001 OK\r\nContent-Length: 4\r\n\r\nabcd",
            "HTTP/1.1 204 OK\r\nContent-Length: 4\r\n\r\nabcd",
            "HTTP/1.1 200 OK\r\nX-Only: 1\r\n\r\nabcd",
            "HTTP/1.1 200 OK\r\nContent-Length: 4\r\n",
        ];
        for raw in heads {
            let (result, calls) = run(raw, lim(None, None));
            assert!(result.is_err(), "{raw:?}");
            assert_eq!(calls, 0, "{raw:?}");
        }
    }

    #[test]
    fn consecutive_responses_keep_framing_and_zero_length_works() {
        let first = "HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\n\r\n\r\nab\r\n";
        let second = "HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n";
        let raw = format!("{first}{second}");
        let mut reader = BufReader::new(Cursor::new(raw.into_bytes()));
        let (a, pa) = read_response(&mut reader, lim(Some(8), Some(8)), allocate_body).unwrap();
        assert_eq!((a.as_slice(), pa), (&b"\r\n\r\nab\r\n"[..], true));
        let (b, pb) = read_response(&mut reader, lim(Some(0), Some(0)), allocate_body).unwrap();
        assert!(b.is_empty() && pb);
        let error = read_response(&mut reader, lim(None, None), allocate_body).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::UnexpectedEof);
    }

    #[test]
    fn persistence_follows_version_and_connection_tokens() {
        let cases = [
            ("HTTP/1.1 200 OK", "", true),
            ("HTTP/1.1 200 OK", "Connection: Close\r\n", false),
            ("HTTP/1.1 200 OK", "Connection: keep-alive, close\r\n", false),
            ("HTTP/1.0 200 OK", "", false),
            ("HTTP/1.0 200 OK", "Connection: Keep-Alive\r\n", true),
            ("HTTP/1.0 200 OK", "Connection: keep-alive\r\nConnection: close\r\n", false),
        ];
        for (status, extra, expected) in cases {
            let raw = format!("{status}\r\n{extra}Content-Length: 1\r\n\r\nz");
            let (result, calls) = run(&raw, lim(Some(1), Some(1)));
            let (body, persistent) = result.unwrap();
            assert_eq!((body.as_slice(), persistent, calls), (&b"z"[..], expected, 1));
        }
    }

    #[test]
    fn oversized_lines_and_fields_are_bounded() {
        let long = "a".repeat(LINE_BYTES + 1);
        let raw = format!("HTTP/1.1 200 OK\r\nX: {long}\r\nContent-Length: 1\r\n\r\nz");
        let (result, calls) = run(&raw, lim(None, None));
        assert!(result.is_err());
        assert_eq!(calls, 0);
        let mut many = String::from("HTTP/1.1 200 OK\r\n");
        for _ in 0..=HEAD_FIELDS {
            many.push_str("X: 1\r\n");
        }
        many.push_str("Content-Length: 1\r\n\r\nz");
        let (result, calls) = run(&many, lim(None, None));
        assert!(result.is_err());
        assert_eq!(calls, 0);
    }
}
