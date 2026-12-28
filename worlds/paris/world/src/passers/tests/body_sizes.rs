// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use osage_world_module_api::{SessionKind, osage_proto::v0::Role};

#[test]
fn small_and_large_walkers_take_different_passages_on_the_same_street() {
    let ends = [Vec2::new(2., 3.), Vec2::new(12., 3.)];
    let (cols, rows) = (224, 96);
    let terrain: Vec<_> = (0..rows)
        .flat_map(|z| {
            (0..cols).map(move |x| {
                if !(64..160).contains(&x) || (44..52).contains(&z) || (72..88).contains(&z) { 0_f32 } else { f32::NAN }
            })
        })
        .flat_map(f32::to_le_bytes)
        .collect();
    for radii in [[0.10, 0.35], [0.35, 0.10]] {
        let header = serde_json::json!({"cell":0.0625,"columns":cols,"rows":rows,"origin":[0,0],"start":[1,0,1],
            "patrols":[{"ends":[[2,3],[12,3]], "collision_radius_m":radii[0]},
                       {"ends":[[12,3],[2,3]], "collision_radius_m":radii[1]}]});
        let mut app = app(Walk::parse(&header.to_string(), &terrain).unwrap());
        let actors = pair(&mut app);
        let bodies = actors.map(|id| app.world().get::<BodyGrid>(id).unwrap().0.clone());
        let walker = app.world().resource::<Ids>().walker;
        for (i, id) in actors.into_iter().enumerate() {
            let data = app.world().get::<Discrete>(id).unwrap();
            assert_eq!(proto::Walker::decode(data.0[&walker].as_slice()).unwrap().collision_radius_m, Some(radii[i]));
        }
        let mut old = ends;
        let mut visits = [0; 2];
        let mut crossings = [0; 2];
        for _ in 0..1200 {
            app.update();
            let now = actors.map(|id| app.world().get::<Transform>(id).unwrap().translation.xz());
            for i in 0..2 {
                assert!(bodies[i].clear_segment(old[i], now[i]));
                if (old[i].x < 7.) != (now[i].x < 7.) {
                    let (lo, hi) = if radii[i] < RADIUS { (2.75, 3.25) } else { (4.5, 5.5) };
                    assert!((lo + radii[i]..=hi - radii[i]).contains(&now[i].y));
                    crossings[i] += 1;
                }
                if now[i].distance(ends[(i + visits[i] + 1) % 2]) < ARRIVAL {
                    visits[i] += 1;
                }
            }
            let a = old[0].as_dvec2() - old[1].as_dvec2();
            let v = now[0].as_dvec2() - now[1].as_dvec2() - a;
            let t = if v.length_squared() > 0. { (-a.dot(v) / v.length_squared()).clamp(0., 1.) } else { 0. };
            assert!((a + v * t).length() >= f64::from(radii[0] + radii[1]) - 1e-5);
            old = now;
            if visits.iter().all(|v| *v >= 2) {
                break;
            }
        }
        assert!(visits.iter().all(|v| *v >= 2) && crossings.iter().all(|v| *v >= 2), "{visits:?}, {crossings:?}");
    }
}

#[test]
fn entrances_and_patrol_starts_reserve_the_sum_of_the_radii() {
    let mut grid = flat();
    grid.start = Vec3::ZERO;
    grid.patrols = Some(vec![
        StreetPatrol::Body { dwell_ticks: [0; 2], ends: [[0., 0.], [0., 2.]], collision_radius_m: 0.9 },
        StreetPatrol::Ends([[0.8, 0.], [2., 2.]]),
    ]);
    let mut app = app(grid);
    let join = Joined { session: 7, kind: SessionKind::Human, role: Role::Player, controller: Default::default() };
    app.world_mut().write_message(join);
    app.update();
    let world = app.world_mut();
    let resident = world.query_filtered::<&Transform, With<Patrol>>().single(world).unwrap().translation;
    let player = world.query_filtered::<&Transform, With<Striding>>().single(world).unwrap().translation;
    assert!(player.xz().distance(resident.xz()) >= 1.1);
}

#[test]
fn two_wide_bodies_pass_head_on_without_crossing_their_combined_radius() {
    let mut grid = flat();
    grid.patrols = Some(vec![
        StreetPatrol::Body { dwell_ticks: [0; 2], ends: [[-3., 0.], [3., 0.]], collision_radius_m: 0.55 },
        StreetPatrol::Body { dwell_ticks: [0; 2], ends: [[3., 0.], [-3., 0.]], collision_radius_m: 0.35 },
    ]);
    let mut app = app(grid);
    let actors = pair(&mut app);
    let (gap, reversals) = track(&mut app, actors, "mixed head-on");
    assert!(gap >= 0.90 - 1e-5 && reversals.iter().all(|&n| n >= 2), "{gap} {reversals:?}");
}
