// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A controlled road for the common-clock tunnel recording.
use osage_world_paris::road_vehicle::{DriverInput, RoadSurface, RoadVehicle, STEP_SECONDS};
use serde_json::json;

#[test]
fn two_portals_under_powertrain_and_tyre_noise() {
    for surface in [RoadSurface::DryAsphalt, RoadSurface::WetAsphalt] {
        drive(surface);
    }
}

fn drive(surface: RoadSurface) {
    let (near, far, width, height) = (45., 135., 6., 4.5);
    let solids = [
        [[-width - 0.4, 0., near], [-width, height, far]],
        [[width, 0., near], [width + 0.4, height, far]],
        [[-width - 0.4, height, near], [width + 0.4, height + 0.6, far]],
    ];
    let mut vehicle = RoadVehicle::new(
        vec![[-width, 0., -60.], [-width, 0., 260.], [width, 0., 260.], [width, 0., -60.]],
        vec![[0, 1, 2], [0, 2, 3]],
        [-2.5, 0.],
        [0., 1.],
        surface,
    )
    .unwrap();
    for [lo, hi] in solids {
        vehicle = vehicle.with_wall(lo, hi).unwrap();
    }
    for _ in 0..120 {
        vehicle.step(DriverInput::default());
    }
    let speed = 15.;
    vehicle.set_forward_speed(speed).unwrap();
    let start = vehicle.state();
    let mut frames = Vec::new();
    let mut crossings = Vec::new();
    let mut inside = false;
    let mut error = 0_f32;
    for i in 0..720 {
        let state = vehicle.state();
        assert_eq!(state.tick, start.tick + i);
        assert!(state.wheel_contacts.iter().all(|&hit| hit));
        assert!(state.wheel_loads_n.iter().all(|&load| load > 0.));
        let [x, y, z] = state.center_m;
        // The sound scene uses an exact straight track at constant speed.
        let expected = start.center_m[2] + speed * i as f32 * STEP_SECONDS;
        error = error.max((z - expected).abs()).max((x - start.center_m[0]).abs()).max((y - start.center_m[1]).abs());
        let covered = (near..far).contains(&z);
        if inside != covered {
            crossings.push(i);
            inside = covered;
        }
        frames.push(state);
        vehicle.step(DriverInput::default());
    }
    println!("{surface:?} covered interval {crossings:?}, peak axis error {error:.6} m");
    assert!(error < 0.005);
    assert_eq!(crossings.len(), 2);
    assert!(crossings[0].abs_diff(180) <= 1 && crossings[1].abs_diff(540) <= 1);
    if let Some(path) = std::env::var_os("OSAGE_TUNNEL_DRIVE") {
        let path = std::path::PathBuf::from(path);
        let path = match surface {
            RoadSurface::DryAsphalt => path,
            RoadSurface::WetAsphalt => path.with_extension("wet.json"),
        };
        let road = vehicle.surface();
        let trace = json!({"surface":road,"rolling_db":road.rolling_db(),"friction":road.tyre_friction(),"frames":frames,"solids":solids,"crossings":crossings,"speed":speed,"hz":60});
        std::fs::write(path, serde_json::to_vec(&trace).unwrap()).unwrap();
    }
}

#[test]
#[cfg(feature = "road-impact")]
fn steering_excites_the_loaded_tyres() {
    use osage_world_paris::road_vehicle::impact::sound::{RoadCarVoice, SAMPLES_PER_STEP};
    for surface in [RoadSurface::DryAsphalt, RoadSurface::WetAsphalt] {
        let mut vehicle = RoadVehicle::new(
            vec![[-100., 0., -100.], [-100., 0., 100.], [100., 0., 100.], [100., 0., -100.]],
            vec![[0, 1, 2], [0, 2, 3]],
            [0., 0.],
            [0., 1.],
            surface,
        )
        .unwrap();
        for _ in 0..120 {
            vehicle.step(DriverInput::default());
        }
        vehicle.set_forward_speed(15.).unwrap();
        let mut voice = RoadCarVoice::new(18, surface);
        let mut control = RoadCarVoice::new(18, surface);
        let mut recording = Vec::new();
        let mut residual = Vec::new();
        let mut work = 0.;
        let mut first = None;
        for i in 0..240 {
            let steering = if (60..78).contains(&i) { 1. } else { 0. };
            let mut state = vehicle.step(DriverInput { steering, ..Default::default() });
            let watts = state.lateral_power_w.iter().sum::<f32>();
            assert!(watts.is_finite() && watts >= 0.);
            work += watts * STEP_SECONDS;
            if i < 60 {
                assert_eq!(watts, 0.);
            }
            if i == 60 {
                let expected = 0.5 * 1250. * 9.81 * surface.tyre_friction() * 15. * 0.5_f32.sin();
                assert!((watts - expected).abs() < 1., "{watts} versus {expected}");
                assert_eq!(&state.lateral_power_w[2..], &[0.; 2]);
                println!("{surface:?} first turn {watts:.1} W");
            }
            let mut samples = [0.; SAMPLES_PER_STEP];
            let mut baseline = [0.; SAMPLES_PER_STEP];
            voice.render_step(&state, &mut samples);
            state.lateral_power_w = [0.; 4];
            control.render_step(&state, &mut baseline);
            for (s, b) in samples.into_iter().zip(baseline) {
                assert!(s.is_finite() && s.abs() <= 1.);
                if (s - b).abs() > 0.0001 {
                    first.get_or_insert(residual.len());
                }
                recording.extend_from_slice(&s.to_le_bytes());
                residual.push(s - b);
            }
        }
        let rms = |start, end| {
            let window = &residual[start * SAMPLES_PER_STEP..end * SAMPLES_PER_STEP];
            (window.iter().map(|x| x * x).sum::<f32>() / window.len() as f32).sqrt()
        };
        println!("{surface:?} work {work:.2} J, first {first:?}, scrub RMS {}, final {}", rms(60, 78), rms(210, 240));
        assert!(first.unwrap().abs_diff(60 * SAMPLES_PER_STEP) < 128);
        assert!(rms(60, 78) > 0.005 && rms(210, 240) < 0.001);
        if let Some(dir) = std::env::var_os("OSAGE_TYRE_SCRUB") {
            std::fs::write(std::path::PathBuf::from(dir).join(format!("{surface:?}.f32")), recording).unwrap();
        }
    }
}

#[test]
#[cfg(feature = "road-impact")]
fn finite_wall_scrapes_only_while_loaded_and_sliding() {
    use osage_world_paris::road_vehicle::impact::sound::{RoadCarVoice, SAMPLES_PER_STEP};
    for surface in [RoadSurface::DryAsphalt, RoadSurface::WetAsphalt] {
        let run = |wall_x: f32| {
            let mut car = RoadVehicle::new(
                vec![[-12., 0., -10.], [-12., 0., 120.], [12., 0., 120.], [12., 0., -10.]],
                vec![[0, 1, 2], [0, 2, 3]],
                [0., 0.],
                [0.08, 1.],
                surface,
            )
            .unwrap()
            .with_wall([wall_x, 0., 3.], [wall_x + 0.4, 3., 25.])
            .unwrap();
            for _ in 0..120 {
                assert_eq!(car.step(DriverInput::default()).wall_power_w, 0.);
            }
            car.set_forward_speed(15.).unwrap();
            let mut voice = RoadCarVoice::new(18, surface);
            let mut control = RoadCarVoice::new(18, surface);
            let mut work = 0.;
            let mut active = Vec::new();
            let mut audible = Vec::new();
            let mut recording = Vec::new();
            let mut reference = Vec::new();
            let mut peak = 0_f32;
            for tick in 0..240 {
                let mut state = car.step(DriverInput::default());
                let watts = state.wall_power_w;
                assert!(watts.is_finite() && watts >= 0.);
                if watts > 0. {
                    assert!((0.5..27.5).contains(&state.center_m[2]));
                    work += watts * STEP_SECONDS;
                    active.push(tick);
                }
                let mut samples = [0.; SAMPLES_PER_STEP];
                let mut baseline = [0.; SAMPLES_PER_STEP];
                voice.render_step(&state, &mut samples);
                state.wall_power_w = 0.;
                control.render_step(&state, &mut baseline);
                if active.is_empty() || tick > 210 {
                    assert_eq!(samples, baseline);
                }
                if samples != baseline {
                    audible.push(tick);
                }
                for (s, b) in samples.into_iter().zip(baseline) {
                    recording.extend_from_slice(&s.to_le_bytes());
                    reference.extend_from_slice(&b.to_le_bytes());
                    assert!(s.is_finite() && s.abs() <= 1.);
                    peak = peak.max((s - b).abs());
                }
            }
            assert_eq!(audible.first(), active.first());
            if let Some(&last) = active.last() {
                let release = audible.last().unwrap() - last;
                assert!((1..=12).contains(&release), "release took {release} ticks");
                if let Some(dir) = std::env::var_os("OSAGE_SCRAPE_OUT") {
                    let dir = std::path::PathBuf::from(dir);
                    std::fs::write(dir.join(format!("{surface:?}-wall.f32")), recording).unwrap();
                    std::fs::write(dir.join(format!("{surface:?}-control.f32")), reference).unwrap();
                }
            }
            println!(
                "{surface:?} wall x={wall_x} first {:?} last {:?} loaded={} work={work:.2} J peak={peak}",
                active.first(),
                active.last(),
                active.len()
            );
            (active.len(), work, peak)
        };
        assert_eq!(run(10.), (0, 0., 0.));
        let (ticks, work, peak) = run(1.7);
        assert!(ticks >= 2 && work > 1. && peak > 0.001);
    }
}
