// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Send ordinary public transforms from the same region as the private
//! participant. Compare scripted motion with private, autonomous roles.
use super::*;
mod cast;

pub(super) fn audit(app: &App) {
    cast::audit(app);
}

const ACTORS: usize = 512;
const WATCHED: usize = 187;
const PAUSE: u64 = 6 * HZ as u64;
const HARNESS: &str = "client-three/bench/run-walk.mjs";

#[derive(Resource)]
pub(super) struct Routes {
    lanes: Vec<Vec<Vec3>>,
    message: Option<cast::Message>,
}

impl Routes {
    fn load() -> Self {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../packages/client-three/bench/street-fixture.py");
        let output = std::process::Command::new("python3").arg("-B").arg(path).arg("--lanes").output().unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        let paths: Vec<Vec<[f32; 3]>> = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(paths.len(), 6);
        Self {
            lanes: paths.into_iter().map(|lane| lane.into_iter().map(Vec3::from_array).collect()).collect(),
            message: None,
        }
    }

    fn pose(&self, index: usize, elapsed: u64) -> Transform {
        let (lane, origin) =
            if index < 480 { (index % 4, index as f32 / 480.0) } else { (4 + index % 2, (index - 480) as f32 / 32.0) };
        let path = &self.lanes[lane];
        let length = (path.len() - 1) as f32;
        let sign = if lane % 2 == 0 { -1.0 } else { 1.0 };
        let wait = if lane == 3 { elapsed.saturating_sub(PAUSE).min(2 * u64::from(HZ)) } else { 0 };
        let metres = 1.2 * (elapsed - wait) as f32 / HZ as f32;
        let at = (origin * length + sign * metres).rem_euclid(length);
        let k = (at as usize).min(path.len() - 2);
        let delta = path[k + 1] - path[k];
        Transform::from_translation(path[k] + delta * (at - k as f32))
            .with_rotation(Quat::from_rotation_y((sign * delta.x).atan2(sign * delta.z)))
    }

    pub(super) fn stop(&self) -> (Vec3, f64) {
        if let Some(message) = self.message {
            return self.expected_pause(message);
        }
        let mut last = self.pose(WATCHED, 0).translation;
        let mut travel = 0.0;
        for tick in 1..=PAUSE {
            let at = self.pose(WATCHED, tick).translation;
            travel += f64::from((at - last).xz().length());
            last = at;
        }
        let start = (WATCHED * 197 % ACTORS) as f64 / ACTORS as f64;
        (last, (start + travel / (0.979 * 40.0 / 30.0)).fract())
    }
}

#[derive(Component)]
struct Walker(usize);

pub(super) fn install(app: &mut App, routes: Routes) {
    if routes.message.is_some() {
        cast::install(app);
    } else {
        app.insert_resource(routes).add_systems(Update, move_walkers.after(participate).before(RegionSet::Replicate));
    }
}

fn move_walkers(
    mut commands: Commands,
    host: Res<ScenarioHost>,
    routes: Res<Routes>,
    tick: Res<Tick>,
    mut ids: ResMut<EntityIds>,
    mut start: Local<Option<u64>>,
    mut walkers: Query<(&Walker, &mut Transform)>,
) {
    if host.run().cut() == 0 {
        return;
    }
    let elapsed = tick.0 - *start.get_or_insert(tick.0);
    if elapsed == 0 {
        for i in 0..ACTORS {
            let id = ids.next_id();
            assert_eq!(id.0, i as u64 + 1);
            commands.spawn((id, Walker(i), routes.pose(i, 0)));
        }
    } else {
        for (walker, mut transform) in &mut walkers {
            transform.set_if_neq(routes.pose(walker.0, elapsed));
        }
    }
}

pub(super) fn check(output: &[u8], (expected, phase): (Vec3, f64)) {
    let report: serde_json::Value = serde_json::from_slice(output).unwrap();
    let public = &report["public"];
    assert_eq!(public["entered"], ACTORS);
    assert!(public["updated"].as_u64().unwrap() > 400 * ACTORS as u64);
    assert!(public["heldMs"].as_f64().unwrap() > 1000.);
    assert_eq!(public["resumed"], true);
    let drift = public["phase"].as_f64().unwrap() - phase;
    assert!((drift - drift.round()).abs() < 0.005, "stride drift at stop {drift}");
    let at: [f32; 3] = serde_json::from_value(public["position"].clone()).unwrap();
    assert_eq!(Vec3::from_array(at), expected, "renderer held the wrong position");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "paced public walking crowd and private role in headless Chromium with SwiftShader"]
async fn regional_walkers_t1() {
    browser_scene(HARNESS, "impostor", "T1", Some(Routes::load())).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "paced public walking crowd and private role in headless Chromium with SwiftShader"]
async fn regional_walkers_t4() {
    browser_scene(HARNESS, "impostor", "T4", Some(Routes::load())).await;
}
