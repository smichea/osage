// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Experimental State envelope codec shared only by offline replay tools.
use osage_proto::v0::{ServerMessage, server_message::Message};
use prost::Message as _;
const UNIT: &[u8] = &[26, 15, 13, 0, 0, 128, 63, 21, 0, 0, 128, 63, 29, 0, 0, 128, 63];
const IDENTITY: &[u8] = &[18, 5, 37, 0, 0, 128, 63];

fn expand(value: &[u8]) -> Option<Vec<u8>> {
    let (&layout, data) = value.split_first()?;
    if layout == 0 {
        return Some(data.to_vec());
    }
    let mut out = Vec::with_capacity(46);
    match (layout, data.len()) {
        (1, 12) | (2, 20) => {
            out.extend([10, 15]);
            for (tag, word) in [13, 21, 29].into_iter().zip(data.as_chunks::<4>().0) {
                out.push(tag);
                out.extend(word);
            }
            if layout == 2 {
                out.extend([18, 10, 21]);
                out.extend(&data[12..16]);
                out.push(37);
                out.extend(&data[16..]);
            } else {
                out.extend(IDENTITY);
            }
        }
        (3, 0) => {
            out.extend([10, 0]);
            out.extend(IDENTITY);
        }
        _ => return None,
    }
    out.extend(UNIT);
    Some(out)
}

pub(crate) fn pack(value: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(21);
    let offsets: &[usize] = match value.len() {
        41 => {
            bytes.push(1);
            &[3, 8, 13]
        }
        46 => {
            bytes.push(2);
            &[3, 8, 13, 20, 25]
        }
        26 => {
            bytes.push(3);
            &[]
        }
        _ => &[],
    };
    for &offset in offsets {
        bytes.extend(&value[offset..offset + 4]);
    }
    // Require every constant byte to match, even for an unfamiliar same-size pose.
    if expand(&bytes).as_deref() == Some(value) {
        return bytes;
    }
    bytes.clear();
    bytes.push(0);
    bytes.extend(value);
    bytes
}

fn convert(raw: &[u8], ty: u32, compact: bool) -> Option<Vec<u8>> {
    let mut msg = ServerMessage::decode(raw).ok()?;
    if msg.encode_to_vec() != raw {
        return None;
    }
    let Message::State(state) = msg.message.as_mut()? else {
        return None;
    };
    for c in state.values.iter_mut().filter_map(|v| v.component.as_mut()).filter(|c| c.r#type == ty) {
        c.value = if compact { pack(&c.value) } else { expand(&c.value)? };
    }
    let mut out = Vec::with_capacity(msg.encoded_len() + 1);
    if compact {
        out.push(0);
    }
    msg.encode(&mut out).ok()?;
    Some(out)
}

pub(crate) fn encode(raw: &[u8], ty: u32) -> Vec<u8> {
    convert(raw, ty, true).filter(|packet| packet.len() < raw.len()).unwrap_or_else(|| raw.to_vec())
}

pub(crate) fn decode(packet: &[u8], ty: u32) -> Option<Vec<u8>> {
    if *packet.first()? == 0 { convert(&packet[1..], ty, false) } else { Some(packet.to_vec()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_layouts_and_literal_fallback() {
        for (layout, n) in [(1, 12), (2, 20), (3, 0)] {
            let compact: Vec<_> = std::iter::once(layout).chain(0..n).collect();
            let mut original = expand(&compact).unwrap();
            assert_eq!(pack(&original), compact);
            original[0] ^= 1;
            assert_eq!(pack(&original)[0], 0);
            assert_eq!(expand(&pack(&original)).unwrap(), original);
        }
        for bad in [&[][..], &[1], &[2, 0], &[3, 1], &[4]] {
            assert!(expand(bad).is_none());
        }
    }
}
