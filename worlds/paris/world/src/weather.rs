// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A short authored shower on the Paris region clock.

use crate::{TICK_HZ, proto::WeatherKey};

pub(super) fn shower() -> Vec<WeatherKey> {
    // Surface water persists after the last rain. All peers can seek
    // directly to a tick without integrating from the start of a visit.
    let sun = bevy::math::Vec3::new(-80., 140., 35.).normalize();
    [
        (0, 0., 0., 0.),
        (15, 0., 0., 0.),
        (25, 1., 0., 0.),
        (35, 1., 12., 0.65),
        (45, 1., 12., 1.),
        (55, 1., 0., 1.),
        (70, 0., 0., 0.75),
        (120, 0., 0., 0.),
    ]
    .into_iter()
    .map(|(seconds, cloud, rain_mm_h, wetness)| WeatherKey {
        tick: seconds * TICK_HZ,
        sun_x: sun.x,
        sun_y: sun.y,
        sun_z: sun.z,
        cloud,
        rain_mm_h,
        wind_x: cloud * 1.5,
        wind_z: -cloud * 0.5,
        wetness,
    })
    .collect()
}

/// Sample the same closed, region-tick episode as regional-weather.js.
pub(super) fn wetness(keys: &[WeatherKey], tick: u64) -> f32 {
    let phase = (tick % u64::from(keys.last().unwrap().tick)) as u32;
    let i = keys.partition_point(|key| key.tick <= phase);
    let (a, b) = (&keys[i - 1], &keys[i]);
    let t = f64::from(phase - a.tick) / f64::from(b.tick - a.tick);
    (f64::from(a.wetness) * (1. - t) + f64::from(b.wetness) * t) as f32
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proto::World;
    use prost::Message;

    #[test]
    fn wetness_seeks_through_drying_and_wraps_without_clock_drift() {
        let keys = shower();
        for tick in 0..3600 {
            let wet = wetness(&keys, tick);
            assert_eq!(wet >= 0.5, (981..=2600).contains(&tick));
            assert_eq!(wet, wetness(&keys, 18_000_000_000_000_000_000 + tick));
        }
        assert_eq!(wetness(&keys, 1650), 1.);
        assert_eq!(wetness(&keys, 2100), 0.75);
        assert_eq!(wetness(&keys, 2850), 0.375);
    }

    #[test]
    fn regional_shower_closes_and_drains_after_rain() {
        let mut light = crate::Light { port: 0, horizon: 0., manifest_sha256: None };
        assert_eq!(light.descriptor(), World::default());
        light.manifest_sha256 = Some([17; 32]);
        let world = light.descriptor();
        let bytes = world.encode_to_vec();
        let decoded = World::decode(bytes.as_slice()).unwrap();
        assert_eq!(decoded, world);
        assert!(bytes.len() < 384);
        println!("weather_bytes={bytes:?}");
        let keys = decoded.weather;
        assert!(keys.windows(2).all(|pair| pair[0].tick < pair[1].tick));
        let end = keys.last().unwrap();
        assert_eq!(end.tick, TICK_HZ * 120);
        assert_eq!(keys[0], WeatherKey { tick: 0, ..*end });
        assert!(keys.iter().any(|k| k.rain_mm_h > 0. && k.wetness < 1.));
        assert!(keys.iter().any(|k| k.rain_mm_h == 0. && k.cloud == 0. && k.wetness > 0.));
    }
}
