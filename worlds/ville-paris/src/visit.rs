// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The browser and native pilot share one door at a fixed location in the built-in sector.

use anyhow::{Context, Result, ensure};
use bevy::prelude::*;
use osage_render::OsageCamera;
use serde::{Deserialize, Serialize};
use std::{
    sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender},
    time::Duration,
};

#[derive(Deserialize)]
struct Door {
    id: String,
    hinge: [f32; 3],
    parts: Vec<DoorPart>,
    angle_deg: f32,
    eye: [f32; 3],
    target: [f32; 3],
}

#[derive(Deserialize)]
struct DoorPart {
    leaf: bool,
    size: [f32; 3],
    center: [f32; 3],
    rgb: [u8; 3],
}

fn door() -> Result<Door> {
    Ok(serde_json::from_str(include_str!("../visit/door.json"))?)
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
struct State {
    id: String,
    open: bool,
    revision: u64,
}

struct Server {
    base: String,
    agent: ureq::Agent,
}

impl Server {
    fn new(url: &str) -> Result<Self> {
        let uri: ureq::http::Uri = Context::context(url.parse(), "invalid visit URL")?;
        ensure!(
            matches!(uri.scheme_str(), Some("http" | "https"))
                && uri.host().is_some()
                && uri.query().is_none()
                && !url.contains('#'),
            "use the HTTP(S) base URL of the visit server"
        );
        let agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(3))).build().into();
        Ok(Self { base: url.trim_end_matches('/').to_owned(), agent })
    }

    fn state(&self, id: &str, desired: Option<bool>) -> Result<State> {
        let mut response = if let Some(open) = desired {
            let bytes = serde_json::to_vec(&serde_json::json!({ "open": open }))?;
            self.agent
                .post(format!("{}/door", self.base))
                .header("Content-Type", "application/json")
                .send(bytes.as_slice())?
        } else {
            self.agent.get(format!("{}/state", self.base)).call()?
        };
        let bytes = response.body_mut().with_config().limit(4096).read_to_vec()?;
        let state: State = serde_json::from_slice(&bytes)?;
        ensure!(state.id == id, "server returned a different door");
        Ok(state)
    }
}

pub(crate) fn state_cli(mut args: impl Iterator<Item = String>) -> Result<()> {
    let url = Context::context(args.next(), "--visit-state requires the base URL of the visit")?;
    let desired = match args.next().as_deref() {
        None => None,
        Some("open") => Some(true),
        Some("close") => Some(false),
        _ => anyhow::bail!("expected open or close"),
    };
    ensure!(args.next().is_none(), "unexpected visit-state argument");
    println!("{}", serde_json::to_string(&Server::new(&url)?.state(&door()?.id, desired)?)?);
    Ok(())
}

pub(crate) struct Visit {
    door: Door,
    changes: SyncSender<bool>,
    replies: Receiver<(bool, Result<State>)>,
    focused: bool,
    connected: bool,
    pending: bool,
    last: Option<State>,
}

impl Visit {
    pub(crate) fn connect(url: &str, snapshot: bool) -> Result<Self> {
        let server = Server::new(url)?;
        let door = door()?;
        let id = door.id.clone();
        let (changes, commands) = mpsc::sync_channel(1);
        let (notify, replies) = mpsc::sync_channel(1);
        if snapshot {
            let state = server.state(&id, None)?;
            notify.send((false, Ok(state))).expect("visit receiver was just created");
        } else {
            std::thread::Builder::new().name("ville-paris-door".into()).spawn(move || {
                let mut desired = None;
                loop {
                    if notify.send((desired.is_some(), server.state(&id, desired))).is_err() {
                        break;
                    }
                    desired = match commands.recv_timeout(Duration::from_millis(500)) {
                        Ok(open) => Some(open),
                        Err(RecvTimeoutError::Timeout) => None,
                        Err(RecvTimeoutError::Disconnected) => break,
                    };
                }
            })?;
        }
        Ok(Self { door, changes, replies, focused: true, connected: false, pending: false, last: None })
    }
}

#[derive(Component)]
pub(crate) struct Hinge;

pub(crate) fn spawn_door(
    mut commands: Commands,
    visit: NonSend<Visit>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
) {
    let frame = commands.spawn((Transform::from_translation(visit.door.hinge.into()), Visibility::Inherited)).id();
    let hinge = commands.spawn((Hinge, ChildOf(frame), Transform::IDENTITY, Visibility::Hidden)).id();
    let cube = meshes.add(Cuboid::new(1., 1., 1.));
    for part in &visit.door.parts {
        let [r, g, b] = part.rgb;
        commands.spawn((
            ChildOf(if part.leaf { hinge } else { frame }),
            Mesh3d(cube.clone()),
            MeshMaterial3d(materials.add(StandardMaterial { base_color: Color::srgb_u8(r, g, b), ..default() })),
            Transform::from_translation(part.center.into()).with_scale(part.size.into()),
        ));
    }
}

pub(crate) fn update(
    mut visit: NonSendMut<Visit>,
    keys: Res<ButtonInput<KeyCode>>,
    mut camera: Single<&mut Transform, With<OsageCamera>>,
    mut door: Single<(&Hinge, &mut Transform, &mut Visibility), Without<OsageCamera>>,
    window: Option<Single<&mut Window>>,
) {
    if keys.just_pressed(KeyCode::Digit4) {
        visit.focused = true;
    } else if keys.any_just_pressed([KeyCode::Digit1, KeyCode::Digit2, KeyCode::Digit3]) {
        visit.focused = false;
    }
    if visit.focused {
        **camera =
            Transform::from_translation(visit.door.eye.into()).looking_at(Vec3::from(visit.door.target), Vec3::Y);
    }
    let mut status_changed = window.as_ref().is_some_and(|w| w.is_added());
    while let Ok((acknowledges_change, result)) = visit.replies.try_recv() {
        status_changed |= visit.connected != result.is_ok();
        visit.connected = result.is_ok();
        if acknowledges_change {
            visit.pending = false;
        }
        if let Ok(state) = result {
            status_changed |= visit.last.as_ref() != Some(&state);
            let angle = if state.open { visit.door.angle_deg } else { 0. };
            door.1.rotation = Quat::from_rotation_y(angle.to_radians());
            *door.2 = Visibility::Inherited;
            visit.last = Some(state);
        }
    }
    if keys.just_pressed(KeyCode::KeyE)
        && visit.focused
        && visit.connected
        && !visit.pending
        && let Some(last) = &visit.last
    {
        visit.pending = visit.changes.try_send(!last.open).is_ok();
    }
    if !status_changed {
        return;
    }
    let Some(mut window) = window else { return };
    let label = match &visit.last {
        Some(state) if visit.connected => {
            format!("porte {} · rév. {}", if state.open { "ouverte" } else { "fermée" }, state.revision)
        }
        _ => "connexion au serveur…".to_owned(),
    };
    let title = format!("Osage · Bir-Hakeim · {label} · E porte · 1/2/3 chutes · 4 façade");
    if window.title != title {
        window.title = title;
    }
}
