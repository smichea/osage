// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Serve logical door state from a local projection without joining the writer set.
use super::{
    outbox::{Projection, Stream},
    *,
};
use osage_world_module_api::{SpatialInterest, TypeSpec, WorldModule};
use std::sync::{Arc, Mutex};
use std::{fs, thread, time::Duration};

#[derive(Resource, Clone)]
pub struct Replica {
    stream: Stream,
    hinge: [f32; 3],
    latest: Arc<Mutex<Arc<proto::DoorState>>>,
    applied: Arc<proto::DoorState>,
}

impl Replica {
    pub fn open(path: PathBuf, stream: Stream, manifest: [u8; 32]) -> io::Result<Self> {
        if stream.manifest != manifest {
            return Err(io::Error::other("door replica belongs to another visit"));
        }
        let hinge = DoorStore::builtin_hinge()?;
        let read = move || -> io::Result<Projection> { Ok(serde_json::from_slice(&fs::read(&path)?)?) };
        let mut current = read()?;
        let applied = Arc::new(current.state(&stream)?);
        let latest = Arc::new(Mutex::new(applied.clone()));
        let sender = Arc::downgrade(&latest);
        let expected = stream.clone();
        thread::Builder::new().name("door-follow".into()).spawn(move || {
            let mut warned = false;
            while sender.strong_count() > 0 {
                thread::sleep(Duration::from_millis(100));
                let next = read().and_then(|image| {
                    let state = image.state(&expected)?;
                    if image.advances(&current)? {
                        current = image;
                        if let Some(latest) = sender.upgrade() {
                            *latest.lock().expect("door projection") = Arc::new(state);
                        }
                    }
                    Ok(())
                });
                match next {
                    Err(e) if !warned => {
                        tracing::warn!(%e, "retaining previous door projection");
                        warned = true;
                    }
                    Ok(()) => warned = false,
                    Err(_) => (),
                }
            }
        })?;
        Ok(Self { stream, hinge, latest, applied })
    }
}

fn spawn(mut commands: Commands, replica: ResMut<Replica>, ids: Res<EntityIds>, schema: Res<Schema>) {
    let stream = &replica.stream;
    ids.validate_shared_id(stream.namespace, stream.entity).expect("invalid shared door reservation");
    let id = Replicated(stream.entity);
    let transform = Transform::from_translation(Vec3::from_array(replica.hinge));
    let replica = replica.into_inner();
    replica.applied = replica.latest.lock().expect("door projection").clone();
    commands.spawn((Door, id, transform, Discrete::default().with(schema.id(types::DOOR).unwrap(), &*replica.applied)));
}

fn refresh(replica: ResMut<Replica>, mut door: Single<&mut Discrete, With<Door>>, schema: Res<Schema>) {
    let replica = replica.into_inner();
    let Ok(latest) = replica.latest.try_lock() else { return };
    if !Arc::ptr_eq(&latest, &replica.applied) {
        replica.applied = latest.clone();
        drop(latest);
        door.set(schema.id(types::DOOR).unwrap(), &*replica.applied);
    }
}

pub struct ReplicaVisit<W> {
    world: W,
    replica: Option<Replica>,
}

impl<W: WorldModule> ReplicaVisit<W> {
    pub fn new(world: W, replica: Option<Replica>) -> io::Result<Self> {
        if replica.is_some()
            && (world.actions().contains(&SET) || world.component_types().iter().any(|t| t.name == types::DOOR))
        {
            return Err(io::Error::other("door replica conflicts with existing door"));
        }
        Ok(Self { world, replica })
    }
}

impl<W: WorldModule> Plugin for ReplicaVisit<W> {
    fn build(&self, app: &mut App) {
        self.world.build(app);
        if let Some(replica) = &self.replica {
            app.insert_resource(replica.clone())
                .add_systems(Startup, spawn)
                .add_systems(Update, refresh.in_set(RegionSet::World));
        }
    }
}

impl<W: WorldModule> WorldModule for ReplicaVisit<W> {
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        self.world.spatial_interest()
    }
    fn actions(&self) -> &'static [&'static str] {
        self.world.actions()
    }
    fn descriptors(&self) -> Vec<u8> {
        self.world.descriptors()
    }
    fn component_types(&self) -> Vec<TypeSpec> {
        let mut types = self.world.component_types();
        if self.replica.is_some() {
            types.push(TypeSpec {
                name: types::DOOR.into(),
                message_type: "paris.v1.DoorState".into(),
                volatile: false,
                description: "Read-only shared visit door.".into(),
            });
        }
        types
    }
}
