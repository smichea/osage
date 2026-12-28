// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Run the actual slide/fill chain. Only the render-world queue is
//! replaced, so we can delay and fail individual writes without a GPU.

use super::*;

struct Scene {
    app: App,
    eye: Entity,
    object: Entity,
    material: Handle<HologramMaterial>,
}

impl Scene {
    fn new() -> Self {
        let mut app = App::new();
        app.init_resource::<Time>()
            .init_resource::<LayerWrites>()
            .init_resource::<Assets<Image>>()
            .init_resource::<Assets<HologramMaterial>>()
            .add_systems(Update, (slide, fill).chain());
        let mut h = Framing {
            centre: [0.0; 3],
            radius: 1.0,
            aspect: 1.0,
            grid: [-180.0, 180.0, 18.0, -30.0, 30.0, 15.0],
            at: [0.0; 7],
        }
        .hologram("");
        h.window = Some((5, 3));
        let world = app.world_mut();
        let image = Image::default();
        let picture = Arc::new(Pictures::of(1, &image, &image, &image).unwrap());
        let mut reduced = std::collections::HashMap::new();
        let views: Vec<_> = (0..h.grid.len())
            .map(|_| {
                let view = world.resource_mut::<Assets<Image>>().add(image.clone());
                reduced.insert((view.id(), view.id(), view.id(), 1), picture.clone());
                Some(view)
            })
            .collect();
        let sources = Sources {
            views: views.clone(),
            depths: views.clone(),
            normals: views,
            at: None,
            size: (0, 0),
            stale: true,
            made: 0.0,
            reduced,
            filling: None,
            layers: Vec::new(),
            factor: 1,
        };
        let material = world.resource_mut::<Assets<HologramMaterial>>().add(material_of(&h, Default::default()));
        let eye = world.spawn((Camera3d::default(), GlobalTransform::from_xyz(0.0, 0.0, 60.0))).id();
        let object = world.spawn((h, GlobalTransform::IDENTITY, Drawn(material.clone()), sources)).id();
        Self { app, eye, object, material }
    }

    fn look_from(&mut self, x: f32, z: f32) {
        self.app.world_mut().entity_mut(self.eye).insert(GlobalTransform::from_xyz(x, 0.0, z));
    }

    fn sources(&self) -> &Sources {
        self.app.world().get::<Sources>(self.object).unwrap()
    }

    fn tick(&mut self) -> Vec<LayerWrite> {
        self.app.update();
        std::mem::take(&mut self.app.world_mut().resource_mut::<LayerWrites>().0)
    }

    fn drawn(&self, size: (usize, usize)) -> AssetId<Image> {
        let sources = self.sources();
        let (x, y) = sources.at.unwrap();
        let arrays = &self.app.world().resource::<Assets<HologramMaterial>>().get(&self.material).unwrap().extension;
        assert_eq!(sources.size, size);
        assert_eq!(arrays.window, Vec4::new(x as f32, y as f32, size.0 as f32, size.1 as f32));
        assert_eq!(sources.layers.len(), size.0 * size.1);
        for r in y..y + size.1 {
            for c in x..x + size.0 {
                let id = sources.views[r * 21 + c].as_ref().unwrap().id();
                assert_eq!(sources.layers[(r % size.1) * size.0 + c % size.0], [id; 3]);
            }
        }
        arrays.views.as_ref().unwrap().id()
    }

    /// Hold the last write across a frame. The replacement is complete
    /// only after that write, whatever the order of earlier submissions.
    fn stage(&mut self, layers: usize) -> LayerWrite {
        let mut count = 0;
        loop {
            let mut writes = self.tick();
            assert!(!writes.is_empty() && writes.len() <= 3 * FILL_PER_FRAME);
            count += writes.len();
            assert!(count <= layers * 3);
            let held = (count == layers * 3).then(|| writes.pop().unwrap());
            for write in writes {
                write.finish(true);
            }
            if let Some(held) = held {
                assert!(self.tick().is_empty());
                assert!(self.sources().filling.is_some());
                return held;
            }
        }
    }

    fn publish(&mut self, layers: usize) {
        self.stage(layers).finish(true);
        assert!(self.tick().is_empty());
        assert!(self.sources().filling.is_none());
    }
}

#[test]
fn approach_retreat_and_failure_keep_the_last_complete_arrays() {
    let mut scene = Scene::new();
    scene.publish(15);
    let far = scene.drawn((5, 3));
    scene.look_from(0.0, 1.1);
    let last = scene.stage(105);
    assert_eq!(scene.drawn((5, 3)), far);
    last.finish(true);
    assert!(scene.tick().is_empty());
    let near = scene.drawn((21, 5));
    assert_ne!(near, far);

    scene.look_from(0.0, 60.0);
    scene.stage(15).finish(false);
    assert!(scene.tick().is_empty());
    assert_eq!(scene.drawn((21, 5)), near);
    scene.publish(15);
    let returned = scene.drawn((5, 3));
    assert_ne!(returned, near);
    assert!(scene.tick().is_empty());
    assert_eq!(scene.drawn((5, 3)), returned);
}

#[test]
fn reversing_a_resize_can_slide_the_drawn_arrays_immediately() {
    let mut scene = Scene::new();
    scene.publish(15);
    let far = scene.drawn((5, 3));
    scene.look_from(0.0, 1.1);
    let abandoned = scene.tick();
    assert_eq!(abandoned.len(), 3 * FILL_PER_FRAME);
    scene.look_from(108.0, 60.0);
    let slide = scene.tick();
    assert!(scene.sources().filling.is_none());
    assert!(!slide.is_empty() && slide.len() <= 15 * 3);
    assert!(slide.iter().all(|w| w.batch.is_none()));
    for write in abandoned {
        write.finish(true);
    }
    assert_eq!(scene.drawn((5, 3)), far);
    assert!(scene.tick().is_empty());
}

#[test]
fn incompatible_layers_never_replace_the_drawn_arrays_in_place() {
    let mut scene = Scene::new();
    scene.publish(15);
    let far = scene.drawn((5, 3));
    let world = scene.app.world_mut();
    let mut image = Image::default();
    image.resize(bevy::render::render_resource::Extent3d { width: 2, height: 2, depth_or_array_layers: 1 });
    let picture = Arc::new(Pictures::of(1, &image, &image, &image).unwrap());
    let view = world.resource_mut::<Assets<Image>>().add(image);
    world.resource_mut::<Time>().advance_by(std::time::Duration::from_secs(2));
    {
        let mut sources = world.get_mut::<Sources>(scene.object).unwrap();
        let (x, y) = sources.at.unwrap();
        let index = y * 21 + x;
        sources.reduced.insert((view.id(), view.id(), view.id(), 1), picture);
        sources.views[index] = Some(view.clone());
        sources.depths[index] = Some(view.clone());
        sources.normals[index] = Some(view.clone());
        sources.stale = true;
    }
    // Mixed layouts cannot form one texture array.
    assert!(scene.tick().is_empty());
    assert!(scene.sources().stale);
    assert!(scene.sources().filling.is_none());
    {
        let mut sources = scene.app.world_mut().get_mut::<Sources>(scene.object).unwrap();
        sources.views.fill(Some(view.clone()));
        sources.depths.fill(Some(view.clone()));
        sources.normals.fill(Some(view));
    }
    // Homogeneous again, but the drawn arrays have the old dimensions.
    scene.publish(15);
    assert_ne!(scene.drawn((5, 3)), far);
}

#[test]
fn one_streamed_triplet_can_fill_every_slot_from_the_first_frame() {
    let mut scene = Scene::new();
    let id = {
        let mut sources = scene.app.world_mut().get_mut::<Sources>(scene.object).unwrap();
        let view = sources.views[52].clone().unwrap();
        sources.views.fill(None);
        sources.depths.fill(None);
        sources.normals.fill(None);
        sources.views[52] = Some(view.clone());
        sources.depths[52] = Some(view.clone());
        sources.normals[52] = Some(view.clone());
        sources.reduced.clear();
        view.id()
    };
    scene.publish(15);
    let sources = scene.sources();
    assert_eq!(sources.reduced.len(), 1);
    assert_eq!(sources.size, (5, 3));
    assert_eq!(sources.layers, vec![[id; 3]; 15]);
}
