// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! What the kart world looks like, natively. Whoever computes the karts (the
//! network replica when playing, a local simulation in the bench) writes each
//! kart's [`Pose`] in [`Stage::Simulate`]; the modules here draw the rest in
//! [`Stage::Draw`]: the circuit ([`crate::track`]), what stands around it
//! ([`crate::scenery`]), the karts ([`crate::karts`]), their sparks and
//! smoke ([`crate::effects`]), and the camera that chases one of them.
//!
//! All of it is procedural, plus the surfaces of the asset manifest when
//! they have been fetched; the rendering programme (design/03, R6 to R9)
//! replaces it piece by piece with richer content.

use bevy::{core_pipeline::tonemapping::Tonemapping, prelude::*};
use osage_kart_physics::{Ground, Kart, MAX_SPEED};
use osage_render::{Look, OsageCamera, Sun, panorama::Panorama};
use osage_world_kart::Circuit;

use crate::{effects, karts, marks, scenery, track};

/// Kart colours, by `kart.racer/1` colour index: the browser client's palette.
pub const PALETTE: [(f32, f32, f32); 8] = [
    (0.898, 0.325, 0.294),
    (0.325, 0.608, 0.961),
    (0.341, 0.671, 0.353),
    (0.776, 0.565, 0.149),
    (0.690, 0.514, 0.941),
    (0.224, 0.773, 0.812),
    (0.878, 0.510, 0.239),
    (0.969, 0.471, 0.729),
];

/// What a kart can be painted (D-064): the team colours, then the special
/// paints players win in cups — silver, pearl, midnight, gold.
pub const PAINTS: [(f32, f32, f32); 12] = [
    PALETTE[0],
    PALETTE[1],
    PALETTE[2],
    PALETTE[3],
    PALETTE[4],
    PALETTE[5],
    PALETTE[6],
    PALETTE[7],
    (0.76, 0.77, 0.79),
    (0.93, 0.92, 0.88),
    (0.09, 0.11, 0.24),
    (0.86, 0.66, 0.2),
];

/// The colour of the meadows, which the light from below takes: the albedo
/// of mown grass, about a fifth of the light.
pub const GRASS: Color = Color::srgb(0.30, 0.40, 0.17);

/// A time of day: a Poly Haven panorama of the sky, with an unclipped sun,
/// and how far it is turned, radians. At noon the sun comes from the side
/// of the start straight, ahead and to the right, and shapes the karts with
/// light and shade (behind the camera, it flattened them; straight ahead,
/// it washed out the sky). In the evening, 7° up, it comes from behind:
/// ahead, the ground would only be lit by the sky.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sky {
    /// Midday, a few clouds: the bench's.
    Noon,
    /// Late afternoon, the sun low and warm, scattered clouds.
    Evening,
    /// Grey cloud from end to end, no sun: the sky of a race in the rain
    /// (D-069).
    Overcast,
    /// A clear night, stars and a little moon: the sky of a race under
    /// floodlights (D-085).
    Night,
}

impl Sky {
    /// The exposure offset, stops: a camera opens up as the sun sinks.
    /// Midday is a third of a stop over the sunny-day exposure (ACES's
    /// deeper shadows); with the sun at 7°, the ground gets a sixth of the
    /// sun it gets at noon.
    fn exposure(self) -> f32 {
        match self {
            Sky::Noon => 0.33,
            Sky::Evening => 2.0,
            // No sun: the light of a grey day, about a twelfth of a sunny one.
            Sky::Overcast => 3.4,
            // Exposed for the floodlights: a few hundred lux on the road,
            // as a camera at a lit circuit at night.
            Sky::Night => NIGHT_EXPOSURE,
        }
    }

    /// How bright the sky is overhead, cd/m², for a sky with no sun to
    /// scale it by: a heavy overcast, rain falling from it.
    fn overhead(self) -> Option<f32> {
        match self {
            Sky::Overcast => Some(2_200.0),
            // A night sky is far darker than any camera at a lit circuit
            // shows it: it is brightened to read as deep blue with its
            // stars, and its moon to a moonlight that only grazes the land.
            Sky::Night => Some(NIGHT_SKY),
            _ => None,
        }
    }

    fn panorama(self) -> (&'static str, f32) {
        match self {
            Sky::Noon => ("kloofendal_48d_partly_cloudy_puresky", 5.6),
            // Its sun behind the start straight's camera: everything in view
            // catches the warm light, shadows stretch ahead.
            Sky::Evening => ("table_mountain_2_puresky", 2.73),
            Sky::Overcast => ("kloofendal_overcast_puresky", 0.0),
            Sky::Night => ("kloppenheim_02_puresky", 0.0),
        }
    }
}

/// The exposure of a night race, stops over a sunny day's (D-085).
pub const NIGHT_EXPOSURE: f32 = 7.5;
/// How bright the night sky is shown overhead, cd/m².
const NIGHT_SKY: f32 = 0.6;

/// The race is run at night (D-085): floodlights along the track, lights on
/// the karts, the night sky.
#[derive(Resource, Default, Clone, Copy, PartialEq, Eq)]
pub struct Night(pub bool);

impl std::str::FromStr for Sky {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        match s {
            "noon" => Ok(Sky::Noon),
            "evening" => Ok(Sky::Evening),
            "overcast" => Ok(Sky::Overcast),
            "night" => Ok(Sky::Night),
            other => Err(format!("unknown sky {other}: noon, evening, overcast or night")),
        }
    }
}

/// What an unlit colour (smoke, rain, sparks' glow) is multiplied by
/// under `look`: unlit surfaces are exposed like the rest, so a camera
/// opened up for a grey day would show them brighter than the noon they
/// were made for (D-069).
pub fn unlit(look: &Look) -> f32 {
    2f32.powf(-(look.exposure - Sky::Noon.exposure()))
}

/// The kart world's look under `sky`: a sunny day as a camera sees it,
/// through a lens, exposed for the light there is.
pub fn look(sky: Sky) -> Look {
    // ACES has the contrast of a photograph printed for a game, where AgX
    // greyed the asphalt and the sky; a third of a stop brighter makes up for
    // its deeper shadows. A lens darkens the corners a little and splits
    // colours a little at the edges.
    Look {
        tonemapping: Tonemapping::AcesFitted,
        saturation: 1.0,
        exposure: sky.exposure(),
        ground: GROUND,
        vignette: 0.3,
        fringe: 0.004,
    }
}

/// What lies under the karts, on average, for the light that comes back from
/// below: asphalt as much as grass.
const GROUND: Color = Color::srgb(0.3, 0.32, 0.25);

/// The sky shown, and whether it follows the track's (D-056): in a game,
/// unless `--sky` chose one; a bench keeps its own.
#[derive(Resource, Clone, Copy)]
pub struct SkyShown {
    pub sky: Sky,
    pub follows: bool,
}

/// A track raced under another sky: its photograph is decoded on a thread
/// of its own (seconds, for a 4k panorama), then it and its exposure
/// replace the shown ones and the rendering works the light out again.
fn follow_the_sky(
    mut commands: Commands,
    course: Res<Course>,
    rain: Res<crate::rain::Rain>,
    night: Res<Night>,
    mut shown: ResMut<SkyShown>,
) {
    if !course.is_changed() && !rain.is_changed() && !night.is_changed() {
        return;
    }
    // At night, the night sky (D-085); in the rain, an overcast one
    // (D-069); else the track's.
    let wanted = if night.0 {
        Ok(Sky::Night)
    } else if rain.falling {
        Ok(Sky::Overcast)
    } else {
        course.0.about.sky.parse::<Sky>()
    };
    let Ok(wanted) = wanted else { return };
    if !shown.follows || wanted == shown.sky {
        return;
    }
    shown.sky = wanted;
    let (tx, rx) = crossbeam_channel::bounded(1);
    let spawned = std::thread::Builder::new().name("osage-sky".to_owned()).spawn(move || {
        let _ = tx.send(panorama(wanted));
    });
    if spawned.is_ok() {
        commands.insert_resource(SkyLoading { sky: wanted, photo: rx });
    }
}

/// A sky's photograph being decoded.
#[derive(Resource)]
pub struct SkyLoading {
    sky: Sky,
    photo: crossbeam_channel::Receiver<Option<Panorama>>,
}

/// The photograph decoded, the sky changes; if the track changed again
/// meanwhile, only the latest is shown.
fn sky_loaded(mut commands: Commands, loading: Res<SkyLoading>, shown: Res<SkyShown>) {
    let Ok(photo) = loading.photo.try_recv() else { return };
    commands.remove_resource::<SkyLoading>();
    if loading.sky != shown.sky {
        return;
    }
    commands.insert_resource(look(loading.sky));
    if let Some(photo) = photo {
        commands.insert_resource(photo);
    }
}

/// The photograph of the sky, when the asset manifest's content is there.
pub fn panorama(sky: Sky) -> Option<Panorama> {
    let (id, turn) = sky.panorama();
    let photo = osage_content::panorama::load(&osage_content::root()?, id)?;
    Some(Panorama { width: photo.width, height: photo.height, pixels: photo.pixels, turn, overhead: sky.overhead() })
}

pub struct ScenePlugin;

/// The two halves of a frame: something computes the karts, then they are drawn.
#[derive(SystemSet, Debug, Clone, PartialEq, Eq, Hash)]
pub enum Stage {
    Simulate,
    Draw,
}

/// The circuit to draw.
#[derive(Resource)]
pub struct Course(pub Circuit);

/// A kart to draw, as it is now.
#[derive(Component)]
pub struct Pose {
    pub kart: Kart,
    pub color: u32,
    /// What the kart holds, shown on it for all to see.
    pub held: Option<osage_kart_items::Item>,
    /// The colour of the smoke it pours (0xRRGGBB), while it pours some.
    pub smoke: Option<u32>,
    /// It holds its item behind it, on the road (D-052).
    pub trailing: bool,
    /// Seconds of a pit-crew push left, when nothing touches it.
    pub guard: f32,
    /// A ghost (D-062): a run from an earlier time trial, driven again;
    /// drawn seen through, and silent.
    pub ghost: bool,
    /// Its driver finished on the podium, and cheers (D-087).
    pub cheer: bool,
}

/// A place the camera is held at, looking at another, instead of following a kart.
#[derive(Resource, Clone, Copy)]
pub struct Viewpoint {
    pub from: Vec3,
    pub to: Vec3,
}

/// The circuit is photographed: the asset manifest's content is there.
#[derive(Resource)]
pub struct Photographed;

/// The kart the camera follows.
#[derive(Component)]
pub struct Followed;

/// The kart the second player's camera follows, on a split screen (D-086).
#[derive(Component)]
pub struct FollowedSecond;

/// The first player's camera: the one there is but on a split screen.
pub type FirstCamera = (With<OsageCamera>, Without<SecondCamera>);

/// The second player's camera, drawing the lower half of the picture.
#[derive(Component)]
pub struct SecondCamera;

/// Two players at this computer: the picture split in two, one above the
/// other (D-086).
#[derive(Resource, Default, Clone, Copy)]
pub struct Split(pub bool);

/// A piece of the circuit or of its scenery: rebuilt when the circuit changes.
#[derive(Component)]
pub struct Part;

impl Plugin for ScenePlugin {
    fn build(&self, app: &mut App) {
        let circuit =
            (track::build, scenery::build, marks::build).chain().run_if(resource_exists_and_changed::<Course>);
        app.configure_sets(Update, (Stage::Simulate, Stage::Draw).chain())
            .init_resource::<View>()
            .init_resource::<Glance>()
            .init_resource::<Night>()
            .add_plugins(crate::lights::LightsPlugin)
            .add_plugins(crate::crowd::CrowdPlugin)
            .add_plugins(crate::wildlife::WildlifePlugin)
            .init_resource::<marks::Marks>()
            .add_plugins(crate::rain::RainPlugin)
            .add_systems(Startup, (setup, karts::setup, effects::setup, scenery::load_roadside))
            .add_systems(
                Update,
                (
                    follow_the_sky.run_if(resource_exists::<SkyShown>).run_if(resource_exists::<Course>),
                    circuit,
                    karts::dress,
                    karts::park,
                    karts::animate.run_if(crate::bench::moving),
                    track::drift_clouds,
                    scenery::spare_the_rays,
                    effects::emit.run_if(crate::bench::moving),
                    effects::gloom,
                    marks::lay,
                    effects::update,
                    effects::prewarm.run_if(crate::bench::moving),
                    scenery::bob,
                    scenery::turn,
                    track::flow,
                    choose_view,
                    follow.run_if(crate::bench::moving),
                    split_view,
                    sky_loaded.run_if(resource_exists::<SkyLoading>),
                )
                    .chain()
                    .in_set(Stage::Draw),
            );
    }
}

/// Where the camera is: behind the kart (the default), at the driver's
/// eyes, or high above and behind.
#[derive(Resource, Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum View {
    #[default]
    Chase,
    Cockpit,
    Bird,
}

/// Where the player looks, as a turn from ahead (radians, positive to the
/// left): held keys or the right stick.
#[derive(Resource, Clone, Copy, Debug, Default)]
pub struct Glance(pub f32);

/// C (or a gamepad's Select) cycles the views; Q and E, held, look left
/// and right, X behind; a gamepad's right stick looks round.
fn choose_view(
    keys: Res<ButtonInput<KeyCode>>,
    gamepads: Query<&Gamepad>,
    mut view: ResMut<View>,
    mut glance: ResMut<Glance>,
) {
    let pad = gamepads.iter().next();
    if keys.just_pressed(KeyCode::KeyC) || pad.is_some_and(|pad| pad.just_pressed(GamepadButton::Select)) {
        *view = match *view {
            View::Chase => View::Cockpit,
            View::Cockpit => View::Bird,
            View::Bird => View::Chase,
        };
    }
    let quarter = std::f32::consts::FRAC_PI_2;
    glance.0 = if keys.pressed(KeyCode::KeyX) {
        std::f32::consts::PI
    } else if keys.pressed(KeyCode::KeyQ) {
        quarter
    } else if keys.pressed(KeyCode::KeyE) {
        -quarter
    } else {
        0.0
    };
    if let Some(pad) = pad {
        let (x, y) =
            (pad.get(GamepadAxis::RightStickX).unwrap_or(0.0), pad.get(GamepadAxis::RightStickY).unwrap_or(0.0));
        if y < -0.6 {
            glance.0 = std::f32::consts::PI;
        } else if x.abs() > 0.2 {
            glance.0 = -x * quarter;
        }
    }
}

/// The chasing camera's state: where it looks, eased like its position;
/// the kart's heading and speed a frame ago, to feel it turn and slow; how
/// far the camera banks; what is left of a jolt; the time, for its shake.
#[derive(Component)]
struct Chase {
    /// Where the camera is, eased, before it shakes.
    place: Vec3,
    look: Vec3,
    heading: f32,
    speed: f32,
    roll: f32,
    jolt: f32,
    time: f32,
    /// The glance, eased: the head turns, it does not jump.
    glance: f32,
}

/// What the wheels run on at `x`, `z`, as how much it shakes a kart: kerbs
/// shake (0.6), grass bumps (1), asphalt hums (0.1).
pub fn roughness(course: Option<&Course>, x: f32, z: f32) -> f32 {
    course.map_or(0.1, |course| {
        let track = &course.0.track;
        match track.ground(track.locate(x, z).lateral) {
            Ground::Road => 0.1,
            Ground::Kerb => 0.6,
            Ground::Grass => 1.0,
        }
    })
}

/// A smooth wobble in -1..1: three sines whose periods never line up.
pub fn wobble(t: f32, seed: f32) -> f32 {
    ((t * 1.0 + seed).sin() * 0.5 + (t * 2.31 + seed * 1.7).sin() * 0.3 + (t * 5.17 + seed * 0.3).sin() * 0.2)
        .clamp(-1.0, 1.0)
}

/// On a split screen (D-086), the first player's camera draws the upper
/// half of the picture and the second's the lower; their lenses keep the
/// shape of their half.
fn split_view(
    split: Option<Res<Split>>,
    picture: Option<Res<osage_render::resolution::Picture>>,
    mut cameras: Query<(&mut Camera, Has<SecondCamera>), With<Chase>>,
) {
    let (Some(split), Some(picture)) = (split, picture) else { return };
    if !split.0 {
        return;
    }
    let size = picture.size;
    let half = UVec2::new(size.x, (size.y / 2).max(1));
    for (mut camera, is_second) in &mut cameras {
        let wanted = bevy::camera::Viewport {
            physical_position: UVec2::new(0, if is_second { size.y - half.y } else { 0 }),
            physical_size: half,
            ..default()
        };
        if camera.viewport.as_ref().is_none_or(|now| {
            now.physical_position != wanted.physical_position || now.physical_size != wanted.physical_size
        }) {
            camera.viewport = Some(wanted);
        }
    }
}

/// A chase camera, before it has anything to follow.
fn chase_camera() -> impl Bundle {
    (
        Camera3d::default(),
        OsageCamera,
        Projection::Perspective(PerspectiveProjection { fov: 62f32.to_radians(), far: 6000.0, ..default() }),
        Transform::from_xyz(0.0, 120.0, -160.0).looking_at(Vec3::new(-60.0, 0.0, 0.0), Vec3::Y),
        Chase {
            place: Vec3::new(0.0, 120.0, -160.0),
            look: Vec3::new(-60.0, 0.0, 0.0),
            heading: 0.0,
            speed: 0.0,
            roll: 0.0,
            jolt: 0.0,
            time: 0.0,
            glance: 0.0,
        },
    )
}

fn setup(mut commands: Commands, split: Option<Res<Split>>) {
    if osage_content::root().is_some() {
        commands.insert_resource(Photographed);
    }
    commands.spawn(chase_camera());
    // The second player's (D-086): drawn after the first's into the same
    // picture, its lower half, without clearing the first's.
    if split.is_some_and(|split| split.0) {
        commands.spawn((
            chase_camera(),
            SecondCamera,
            Camera { order: 1, clear_color: ClearColorConfig::None, ..default() },
        ));
    }
    // A sun of mid-morning, behind the grid's right shoulder.
    commands.spawn((
        DirectionalLight::default(),
        Sun,
        Transform::from_xyz(55.0, 60.0, 35.0).looking_at(Vec3::ZERO, Vec3::Y),
    ));
}

/// Chase camera: behind the followed kart, a little above; it looks ahead of
/// the kart and widens its view with speed, more when the kart boosts.
#[allow(clippy::too_many_arguments)]
fn follow(
    time: Res<Time>,
    course: Option<Res<Course>>,
    view: Option<Res<View>>,
    glance: Option<Res<Glance>>,
    viewpoint: Option<Res<Viewpoint>>,
    followed: Query<&Pose, With<Followed>>,
    second: Query<&Pose, With<FollowedSecond>>,
    mut cameras: Query<(&mut Transform, &mut Chase, &mut Projection, Has<SecondCamera>)>,
) {
    for (mut camera, mut chase, mut projection, is_second) in &mut cameras {
        // A viewpoint is the first player's camera's (the show, the photo mode).
        if let (Some(viewpoint), false) = (viewpoint.as_deref(), is_second) {
            *camera = Transform::from_translation(viewpoint.from).looking_at(viewpoint.to, Vec3::Y);
            // When the viewpoint goes, the chase camera eases from here.
            (chase.place, chase.look, chase.roll) = (viewpoint.from, viewpoint.to, 0.0);
            continue;
        }
        let pose = if is_second { second.iter().next() } else { followed.iter().next() };
        let Some(pose) = pose else { continue };
        chase_one(
            &time,
            course.as_deref(),
            view.as_deref(),
            glance.as_deref(),
            pose,
            &mut camera,
            &mut chase,
            &mut projection,
        );
    }
}

/// One chase camera after its kart.
#[allow(clippy::too_many_arguments)]
fn chase_one(
    time: &Time,
    course: Option<&Course>,
    view: Option<&View>,
    glance: Option<&Glance>,
    pose: &Pose,
    camera: &mut Transform,
    chase: &mut Chase,
    projection: &mut Projection,
) {
    let (kart, seconds) = (&pose.kart, time.delta_secs());
    let forward = Vec3::new(kart.heading.sin(), 0.0, kart.heading.cos());
    // The kart's left: it faces +Z with its left at +X.
    let left = Vec3::new(kart.heading.cos(), 0.0, -kart.heading.sin());
    // Over a crest and in the air, the camera rises and falls with the kart.
    let at = Vec3::new(kart.x, kart.height, kart.z);
    let step = seconds.max(1e-4);
    chase.time += step;
    // How fast it turns (positive to the left) and how hard it slows: a
    // stop harder than brakes give is a knock.
    let turning = (osage_kart_physics::wrap(kart.heading - chase.heading) / step).clamp(-3.0, 3.0);
    let slowing = (chase.speed - kart.speed) / step;
    (chase.heading, chase.speed) = (kart.heading, kart.speed);
    if slowing > 30.0 {
        chase.jolt = (chase.jolt + slowing / 80.0).min(1.0);
    }
    chase.jolt *= (-step * 5.0).exp();
    let surface = roughness(course, kart.x, kart.z);
    let pace = (kart.speed.abs() / MAX_SPEED).clamp(0.0, 1.3);
    let view = view.map_or(View::Chase, |view| *view);
    let wanted_glance = glance.map_or(0.0, |glance| glance.0);
    chase.glance += (wanted_glance - chase.glance) * (1.0 - (-seconds * 9.0).exp());
    // Where the player looks: ahead, turned by the glance.
    let (sin, cos) = chase.glance.sin_cos();
    let looking = forward * cos + left * sin;
    let amplitude =
        (0.003 + 0.016 * surface * pace + 0.06 * chase.jolt) * if view == View::Cockpit { 0.5 } else { 1.0 };
    let shake = Vec3::new(wobble(chase.time * 23.0, 1.0), wobble(chase.time * 31.0, 4.0), 0.0) * amplitude;
    let (place, look, ease) = match view {
        // A camera crew's car would follow a real kart this close, a
        // little late, and looks into the bend the kart turns into.
        View::Chase => (
            at - looking * 3.4 + Vec3::Y * 1.35,
            at + looking * 2.6 + Vec3::Y * 0.55 + left * turning * 0.9 * cos.max(0.0),
            7.0,
        ),
        // The driver's eyes, inside the helmet (whose inside is not drawn),
        // fixed to the kart.
        View::Cockpit => {
            let eyes = at + Vec3::Y * 0.87 - forward * 0.17;
            (eyes, eyes + looking * 10.0 - Vec3::Y * 0.9 + left * turning * 1.5 * cos.max(0.0), 40.0)
        }
        // High above and behind, the race laid out ahead.
        View::Bird => (at - looking * 11.0 + Vec3::Y * 8.5, at + looking * 4.0, 5.0),
    };
    chase.place = if view == View::Cockpit {
        // Fixed to the kart, without lag: a camera that eased after the
        // eyes fell behind the helmet at speed (v / ease metres).
        place
    } else {
        chase.place.lerp(place, 1.0 - (-seconds * ease).exp())
    };
    camera.translation = chase.place;
    chase.look = chase.look.lerp(look, 1.0 - (-seconds * ease.max(10.0)).exp());
    camera.look_at(chase.look, Vec3::Y);
    let offset = camera.rotation * shake;
    camera.translation += offset;
    // It banks a little into the bend, as a following car leans.
    let bank = (turning * 0.03 + kart.slide * 0.004).clamp(-0.045, 0.045);
    chase.roll += (bank - chase.roll) * (1.0 - (-seconds * 4.0).exp());
    camera.rotate_local_z(chase.roll);
    if let Projection::Perspective(lens) = projection {
        let pace = (kart.speed / MAX_SPEED).clamp(0.0, 1.4);
        let base = match view {
            View::Chase => 56.0,
            View::Cockpit => 72.0,
            View::Bird => 50.0,
        };
        let wanted = (base + 8.0 * pace + if kart.boost > 0.0 { 4.0 } else { 0.0 }).to_radians();
        lens.fov += (wanted - lens.fov) * (seconds * 4.0).min(1.0);
    }
}

#[cfg(test)]
mod bench_camera_tests {
    use super::*;
    use crate::bench::{GridClock, camera_sample, moving, settle, started};
    use bevy::time::{TimePlugin, TimeUpdateStrategy};
    use std::time::Duration;

    #[derive(Resource, Default)]
    struct Samples(Vec<(Duration, u64)>);

    fn sample(time: Res<Time>, mut samples: ResMut<Samples>, camera: Query<(&Transform, &Projection), FirstCamera>) {
        let (transform, lens) = camera.single().unwrap();
        samples.0.push((time.elapsed(), camera_sample(0, transform, lens)));
    }

    // Exercise Bevy's real clock update, draw and Last schedule ordering.
    // The control lets the camera advance during the same loading interval.
    fn trial(delay: &[usize], control: bool) -> Vec<(Duration, u64)> {
        let dt = Duration::from_secs_f32(osage_kart_physics::DT);
        let mut app = App::new();
        app.add_plugins(TimePlugin)
            .init_resource::<Samples>()
            .init_resource::<GridClock>()
            .insert_resource(osage_props::Waiting(0))
            .insert_resource(TimeUpdateStrategy::ManualDuration(if control { dt } else { Duration::ZERO }))
            .add_systems(Last, (settle, sample.run_if(started)).chain());
        if control {
            app.add_systems(Update, follow);
        } else {
            app.add_systems(Update, follow.run_if(moving));
        }
        let world = app.world_mut();
        world.spawn(chase_camera());
        world.spawn(Part);
        world.spawn((
            Followed,
            Pose {
                kart: Kart { heading: 0.4, ..default() },
                color: 0,
                held: None,
                smoke: None,
                trailing: false,
                guard: 0.0,
                ghost: false,
                cheer: false,
            },
        ));
        for &waiting in delay {
            app.world_mut().resource_mut::<osage_props::Waiting>().0 = waiting;
            app.update();
        }
        app.world_mut().resource_mut::<osage_props::Waiting>().0 = 0;
        for _ in 0..165 {
            app.update();
        }
        let samples = app.world_mut().remove_resource::<Samples>().unwrap().0;
        assert_eq!(samples.len(), 160);
        if !control {
            for (i, (time, _)) in samples.iter().enumerate() {
                assert_eq!(*time, dt * (3 + i as u32));
            }
        }
        samples
    }

    #[test]
    fn loading_delay_does_not_change_the_chase() {
        let delayed = [1; 17];
        assert_ne!(trial(&[], true)[19].1, trial(&delayed, true)[19].1);
        let reference = trial(&[], false);
        assert_ne!(reference[0].1, reference[19].1);
        for delay in [&[1][..], &delayed, &[1, 0, 0, 1]] {
            assert_eq!(trial(delay, false), reference);
        }
    }

    #[test]
    fn camera_path_includes_projection_and_history() {
        let lens = Projection::Perspective(PerspectiveProjection::default());
        let mut wide = lens.clone();
        if let Projection::Perspective(p) = &mut wide {
            p.fov *= 1.2;
        }
        let pose = Transform::default();
        let initial = camera_sample(0, &pose, &lens);
        assert_ne!(initial, camera_sample(0, &pose, &wide));
        assert_ne!(camera_sample(initial, &pose, &lens), initial);
    }
}
