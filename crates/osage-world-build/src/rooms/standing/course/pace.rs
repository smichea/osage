// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Minimum number of whole ticks between two horizontal waypoints.

use super::{NonZeroU32, Point};

pub(super) fn minimum(a: Point, b: Point, speed: NonZeroU32, hz: u32) -> Option<u64> {
    let v = u128::from(speed.get());
    let [x, y] = [0, 1].map(|i| u128::from(a[i].abs_diff(b[i])) * u128::from(hz));
    let square = if let Some(sum) = x.checked_mul(x).and_then(|a| a.checked_add(y.checked_mul(y)?)) {
        sum.div_ceil(v * v)
    } else {
        // A component times the frequency can need 96 bits. Divide
        // before squaring. For x/v = a + r/v and y/v = b + s/v,
        // pull the integer part of 2(ar + bs)/v out of the remainder.
        let (a, b, r, s) = (x / v, y / v, x % v, y % v);
        let whole = a.checked_mul(a)?.checked_add(b.checked_mul(b)?)?;
        // Now a and b each fit 64 bits, r and s fit 32.
        let cross = 2 * (a * r + b * s);
        let residue = (cross % v) * v + r * r + s * s;
        whole.checked_add(cross / v + residue.div_ceil(v * v))?
    };
    // For integer t, t² >= z iff t² >= ceil(z).
    let root = square.isqrt();
    u64::try_from((root + u128::from(root * root != square)).max(1)).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_minima_match_small_integer_enumeration() {
        let mut cases = 0;
        for x in 0i64..=31 {
            for y in 0i64..=31 {
                for hz in [1, 7, 37, 60] {
                    for speed in [1, 7, 21, 90, 127, 147, 300, 915] {
                        let needed = (x * x + y * y) * i64::from(hz).pow(2);
                        let expected = (1..).find(|&n: &i64| (n * i64::from(speed)).pow(2) >= needed).unwrap();
                        let result = minimum([17, 5, 0], [17 - x, y + 5, 400], speed.try_into().unwrap(), hz);
                        assert_eq!(result, Some(expected as u64));
                        cases += 1;
                    }
                }
            }
        }
        assert_eq!(cases, 32768);
    }

    #[test]
    fn ratios_across_the_full_coordinate_range_keep_the_last_tick() {
        let v = u32::MAX;
        let ticks = |x: u64, y: u64, s: u32, hz: u32| {
            let lo = i64::MIN;
            minimum(
                [lo, lo, 0],
                [lo.checked_add_unsigned(x).unwrap(), lo.checked_add_unsigned(y).unwrap(), 0],
                s.try_into().unwrap(),
                hz,
            )
        };
        let m = u64::MAX;
        assert_eq!(ticks(m, 0, v, v), Some(m));
        assert_eq!(ticks(m, 1, v, v), None);
        assert_eq!(ticks(m, m, v, v), None);
        assert_eq!(ticks(m, 0, v - 1, v), None);
        assert_eq!(ticks(m, m, 1, v), None);
        // 3² + 4² = 5². Keep the fractional parts even when the
        // frequency times either component cannot be squared.
        for k in [m / 5, m / 5 - 1, m / 5 - 177, m / 7] {
            for speed in [v - 19, v - 2, v] {
                for hz in [v / 3, v - 33, v] {
                    let t = (5 * u128::from(k) * u128::from(hz)).div_ceil(u128::from(speed));
                    assert_eq!(ticks(3 * k, 4 * k, speed, hz), t.try_into().ok());
                }
            }
        }
    }
}
