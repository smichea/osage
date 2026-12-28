// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use std::{
    fs::{self, File},
    io::Write,
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicU64, Ordering},
    thread,
    time::Duration,
};

use bevy::prelude::*;
use osage_sdk::{
    Session, World as Replica, components, connect_websocket, hello, types,
    v0::{Role, Tier, server_message::Message},
};
use osage_server::{
    Config,
    world::{RegionSet, Tick, WorldModule},
};
use tokio::time::{sleep, timeout};

const SERVER: &str = env!("CARGO_BIN_EXE_osage-server");

struct Clock(PathBuf);

impl Clock {
    fn new(start: u64) -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let folder = std::env::temp_dir().join(format!(
            "osage-shared-tick-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&folder).unwrap();
        let clock = Self(folder.join("tick"));
        clock.release(start);
        clock
    }

    fn write(&self, bytes: &[u8]) {
        let pending = self.0.with_extension("new");
        let mut f = File::create(&pending).unwrap();
        f.write_all(bytes).unwrap();
        f.sync_all().unwrap();
        fs::rename(pending, &self.0).unwrap();
        File::open(self.0.parent().unwrap()).unwrap().sync_all().unwrap();
    }

    fn release(&self, tick: u64) {
        self.write(format!("{tick}\n").as_bytes());
    }
}
impl Drop for Clock {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(self.0.parent().unwrap());
    }
}

struct SampleWorld(crossbeam_channel::Sender<(u64, Duration, Duration)>);
impl Plugin for SampleWorld {
    fn build(&self, app: &mut App) {
        let observe = || {
            let send = self.0.clone();
            move |tick: Res<Tick>, time: Res<Time>| send.send((tick.0, time.elapsed(), time.delta())).unwrap()
        };
        app.add_systems(Startup, observe()).add_systems(Update, observe().in_set(RegionSet::World));
    }
}
impl WorldModule for SampleWorld {}

#[test]
fn a_paused_world_admits_at_its_current_tick_and_runs_every_released_step() {
    let clock = Clock::new(700);
    let config = Config { tick_hz: 20, region_tick_file: Some(clock.0.clone()), ..Config::default() };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let (send, samples) = crossbeam_channel::unbounded();
    let thread = thread::spawn(move || osage_server::serve(listener, config, SampleWorld(send)));
    let next = || samples.recv_timeout(Duration::from_secs(8)).unwrap();
    assert_eq!(next(), (700, Duration::from_secs(35), Duration::ZERO));
    assert!(samples.recv_timeout(Duration::from_millis(60)).is_err());
    for (before, after) in [(700, 704), (704, 711)] {
        clock.release(after);
        for tick in before + 1..=after {
            assert_eq!(next(), (tick, Duration::from_millis(50 * tick), Duration::from_millis(50)));
        }
        assert!(samples.recv_timeout(Duration::from_millis(60)).is_err());
    }
    clock.write(b"712x\n");
    assert!(format!("{:#}", thread.join().unwrap().unwrap_err()).contains("unsigned decimal tick"));
    assert!(samples.try_recv().is_err());
}

struct Process(Child);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

struct Reader {
    session: Session,
    replica: Replica,
}

impl Reader {
    async fn start(path: &Path) -> (Process, Self) {
        let addr = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let child = Command::new(SERVER)
            .args(["--listen", &addr.to_string(), "--webtransport", "off", "--tick", "20", "--region-tick-file"])
            .arg(path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let mut process = Process(child);
        let session = timeout(Duration::from_secs(8), async {
            loop {
                assert!(process.0.try_wait().unwrap().is_none(), "shared-tick region exited before Ready");
                if let Ok(s) = connect_websocket(
                    &format!("ws://{addr}"),
                    hello("clock-test", "1", Role::Observer, Tier::T1Minimal),
                )
                .await
                {
                    break s;
                }
                sleep(Duration::from_millis(15)).await;
            }
        })
        .await
        .expect("SDK Hello during a paused clock");
        let replica = Replica::new(session.welcome());
        (process, Self { session, replica })
    }

    async fn cube_at(&mut self, tick: u64) -> components::Transform {
        timeout(Duration::from_secs(8), async {
            loop {
                let msg = self.session.next_message().await.unwrap().unwrap();
                let at = match msg.message.as_ref() {
                    Some(Message::State(state)) => Some(state.tick),
                    Some(Message::EntityEnter(enter)) => enter.snapshot_tick,
                    _ => None,
                };
                self.replica.apply(&msg);
                if at == Some(tick)
                    && let Some(cube) = self.replica.get::<components::Transform>(1, types::TRANSFORM)
                {
                    break cube;
                }
            }
        })
        .await
        .expect("replicated orbit at the released tick")
    }
}

#[tokio::test]
async fn two_cli_regions_join_at_different_times_then_publish_the_same_orbit_and_tick() {
    let clock = Clock::new(500);
    let (mut a, mut left) = Reader::start(&clock.0).await;
    // The gateway has welcomed the observer; simulation-side Join waits for release.
    assert!(timeout(Duration::from_millis(70), left.session.next_message()).await.is_err());
    clock.release(501);
    left.cube_at(501).await;
    clock.release(505);
    let earlier = left.cube_at(505).await;
    let (mut b, mut right) = Reader::start(&clock.0).await;
    assert!(timeout(Duration::from_millis(70), right.session.next_message()).await.is_err());
    clock.release(511);
    let (x, y) = tokio::join!(left.cube_at(511), right.cube_at(511));
    assert_eq!(x, y);
    assert_ne!(earlier, x);
    clock.release(510);
    for server in [&mut a, &mut b] {
        timeout(Duration::from_secs(8), async {
            loop {
                if let Some(status) = server.0.try_wait().unwrap() {
                    assert!(!status.success());
                    break;
                }
                sleep(Duration::from_millis(15)).await;
            }
        })
        .await
        .expect("regressing clock terminates each region");
    }
    println!(
        "two CLI regions admitted at 500 and 505; their SDK observers matched at 511 and both processes stopped on 510"
    );
}

#[test]
fn a_separate_gateway_refuses_the_region_clock_option() {
    let out = Command::new(SERVER)
        .args(["--region-at", "127.0.0.1:1", "--region-tick-file", "does-not-exist"])
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("--region-tick-file belongs on the region process"));
}
