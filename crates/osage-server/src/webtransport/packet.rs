// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Boundaries of automatic State datagrams and the reliable remainder.
use osage_proto::v0::{EntityComponent, ServerMessage, StateDatagram, server_message};
use prost::Message as _;

/// Cuts `state` into encoded `ServerMessage`s of at most `max` bytes, each a
/// complete `StateDatagram` of the same tick; values too large for any
/// datagram are returned apart.
pub(crate) fn split_state(state: &StateDatagram, max: usize) -> (Vec<Vec<u8>>, Vec<EntityComponent>) {
    // A `StateDatagram` inside a `ServerMessage`: field tag, length, message.
    let wrapped_len =
        |s: &StateDatagram| 1 + prost::encoding::encoded_len_varint(s.encoded_len() as u64) + s.encoded_len();
    let encode = |s: StateDatagram| ServerMessage { message: Some(server_message::Message::State(s)) }.encode_to_vec();
    let empty = StateDatagram { values: Vec::new(), ..state.clone() };
    // Projection may supply the last selected value on the game stream.
    // This datagram still advances the recipient's ordinary world clock.
    if state.values.is_empty() {
        return (vec![encode(empty)], Vec::new());
    }
    let (mut datagrams, mut too_large, mut part) = (Vec::new(), Vec::new(), empty.clone());
    for value in &state.values {
        part.values.push(value.clone());
        if wrapped_len(&part) <= max {
            continue;
        }
        part.values.pop();
        if !part.values.is_empty() {
            datagrams.push(encode(std::mem::replace(&mut part, empty.clone())));
            part.values.push(value.clone());
            if wrapped_len(&part) <= max {
                continue;
            }
            part.values.pop();
        }
        too_large.push(value.clone());
    }
    if !part.values.is_empty() {
        datagrams.push(encode(part));
    }
    (datagrams, too_large)
}

/// Preserve the original State header. Oversized values precede refused datagrams.
pub(crate) fn fallback(
    state: &StateDatagram,
    too_large: Vec<EntityComponent>,
    unsent: Vec<Vec<u8>>,
) -> Option<ServerMessage> {
    if too_large.is_empty() && unsent.is_empty() {
        return None;
    }
    let mut rest = StateDatagram { values: too_large, ..state.clone() };
    for datagram in unsent {
        if let Ok(ServerMessage { message: Some(server_message::Message::State(part)) }) =
            ServerMessage::decode(datagram.as_slice())
        {
            rest.values.extend(part.values);
        }
    }
    Some(ServerMessage { message: Some(server_message::Message::State(rest)) })
}
