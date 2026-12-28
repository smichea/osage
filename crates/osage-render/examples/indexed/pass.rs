// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use bevy::{
    render::{
        render_phase::TrackedRenderPass,
        render_resource::*,
        renderer::{RenderDevice, RenderQueue, initialize_renderer},
        settings::WgpuSettings,
    },
    tasks::block_on,
};
use osage_procedural::detail::Choice;
use osage_render::{detail::VertexOrigin, indexed::GpuIndexedBatch};

pub struct Gpu {
    pub device: RenderDevice,
    queue: RenderQueue,
    pub base_vertex: bool,
}

impl Gpu {
    pub fn open() -> Self {
        let options = WgpuSettings::default();
        let resources = block_on(initialize_renderer(options.backends.unwrap(), None, &options));
        let base_vertex = resources.3.get_downlevel_capabilities().flags.contains(DownlevelFlags::BASE_VERTEX);
        eprintln!(
            "{} {:?} {:?} base_vertex={base_vertex}",
            resources.2.name, resources.2.backend, resources.2.device_type
        );
        Self { device: resources.0, queue: resources.1, base_vertex }
    }

    fn wait(&self) {
        self.device.poll(PollType::wait_indefinitely()).unwrap();
    }
}

const COLOR: TextureFormat = TextureFormat::Rgba8Unorm;
const DEPTH: TextureFormat = TextureFormat::Depth32Float;

pub enum Layout {
    Oak,
    Tree,
}

fn pipeline(device: &RenderDevice, layout: Layout) -> RenderPipeline {
    let shader = device.create_and_validate_shader_module(ShaderModuleDescriptor {
        label: Some("indexed comparison"),
        source: ShaderSource::Wgsl(include_str!("geometry.wgsl").into()),
    });
    let attr = |shader_location, offset, format| VertexAttribute { shader_location, offset, format };
    let mut attrs = vec![attr(0, 0, VertexFormat::Float32x3), attr(1, 12, VertexFormat::Float32x3)];
    let (entry, stride) = match layout {
        Layout::Oak => {
            attrs.push(attr(2, 24, VertexFormat::Float32x2));
            attrs.push(attr(3, 32, VertexFormat::Float32x4));
            ("oak", 48)
        }
        Layout::Tree => {
            attrs.push(attr(2, 24, VertexFormat::Float32x3));
            ("tree", 36)
        }
    };
    let matrix: [_; 4] = std::array::from_fn(|i| attr(4 + i as u32, 16 * i as u64, VertexFormat::Float32x4));
    device.create_render_pipeline(&RawRenderPipelineDescriptor {
        label: Some("indexed comparison"),
        layout: None,
        vertex: RawVertexState {
            module: &shader,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            buffers: &[
                Some(RawVertexBufferLayout {
                    array_stride: stride,
                    step_mode: VertexStepMode::Vertex,
                    attributes: &attrs,
                }),
                Some(RawVertexBufferLayout {
                    array_stride: 64,
                    step_mode: VertexStepMode::Instance,
                    attributes: &matrix,
                }),
            ],
        },
        fragment: Some(RawFragmentState {
            module: &shader,
            entry_point: Some("pixel"),
            compilation_options: Default::default(),
            targets: &[Some(COLOR.into())],
        }),
        primitive: Default::default(),
        depth_stencil: Some(DepthStencilState {
            format: DEPTH,
            depth_write_enabled: Some(true),
            depth_compare: Some(CompareFunction::Less),
            stencil: Default::default(),
            bias: Default::default(),
        }),
        multisample: Default::default(),
        multiview_mask: None,
        cache: None,
    })
}

pub struct Target<'a> {
    gpu: &'a Gpu,
    pipeline: RenderPipeline,
    placements: Buffer,
    size: Extent3d,
    color: Texture,
    view: TextureView,
    depth: TextureView,
    readback: Buffer,
}

pub enum Draws<'a> {
    Separate(&'a [GpuIndexedBatch]),
    Shared(&'a GpuIndexedBatch),
    Local(&'a GpuIndexedBatch),
    Instanced(&'a GpuIndexedBatch),
    Individual(&'a GpuIndexedBatch, &'a [Choice]),
    Selected(&'a GpuIndexedBatch, &'a [Choice], VertexOrigin),
}

impl<'a> Target<'a> {
    pub fn new(gpu: &'a Gpu, layout: Layout, width: u32, height: u32, count: usize) -> Self {
        assert_eq!(width % 64, 0, "readback rows must be 256-byte aligned");
        let size = Extent3d { width, height, depth_or_array_layers: 1 };
        let texture = |format, extra| {
            gpu.device.create_texture(&TextureDescriptor {
                label: None,
                size,
                mip_level_count: 1,
                sample_count: 1,
                dimension: TextureDimension::D2,
                format,
                usage: TextureUsages::RENDER_ATTACHMENT | extra,
                view_formats: &[],
            })
        };
        let color = texture(COLOR, TextureUsages::COPY_SRC);
        let view = color.create_view(&Default::default());
        let depth = texture(DEPTH, TextureUsages::empty()).create_view(&Default::default());
        let buffer = |size, usage| {
            gpu.device.create_buffer(&BufferDescriptor {
                label: None,
                size,
                usage: BufferUsages::COPY_DST | usage,
                mapped_at_creation: false,
            })
        };
        let placements = buffer(64 * count as u64, BufferUsages::VERTEX);
        let readback = buffer(u64::from(width) * u64::from(height) * 4, BufferUsages::MAP_READ);
        Self { gpu, pipeline: pipeline(&gpu.device, layout), placements, size, color, view, depth, readback }
    }

    pub fn draw(&self, transforms: &[[f32; 16]], draws: Draws<'_>) {
        let gpu = self.gpu;
        if !transforms.is_empty() {
            gpu.queue.write_buffer(&self.placements, 0, bytemuck::cast_slice(transforms));
        }
        let mut encoder = gpu.device.create_command_encoder(&Default::default());
        {
            let raw = encoder.begin_render_pass(&RenderPassDescriptor {
                color_attachments: &[Some(RenderPassColorAttachment {
                    view: &self.view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: Operations { load: LoadOp::Clear(Default::default()), store: StoreOp::Store },
                })],
                depth_stencil_attachment: Some(RenderPassDepthStencilAttachment {
                    view: &self.depth,
                    depth_ops: Some(Operations { load: LoadOp::Clear(1.), store: StoreOp::Discard }),
                    stencil_ops: None,
                }),
                ..Default::default()
            });
            let mut pass = TrackedRenderPass::new(&gpu.device, raw);
            pass.set_render_pipeline(&self.pipeline);
            pass.set_vertex_buffer(1, self.placements.slice(..));
            let count = transforms.len() as u32;
            if let Draws::Selected(batch, choices, origin) = draws {
                assert_eq!(choices.len(), transforms.len());
                batch.draw_choices(&mut pass, choices, 0, origin).unwrap();
            } else if let Draws::Instanced(batch) = draws {
                assert!(batch.draw(&mut pass, 0, 0..count));
            } else {
                for i in 0..count {
                    let one = i..i + 1;
                    let j = i as usize;
                    assert!(match draws {
                        Draws::Separate(batches) => batches[j].draw(&mut pass, 0, one),
                        Draws::Individual(batch, choices) => batch.draw_local(&mut pass, choices[j].key, one),
                        Draws::Shared(batch) if gpu.base_vertex => batch.draw(&mut pass, j, one),
                        Draws::Shared(batch) | Draws::Local(batch) => batch.draw_local(&mut pass, j, one),
                        Draws::Instanced(_) | Draws::Selected(..) => unreachable!(),
                    });
                }
            }
        }
        gpu.queue.submit([encoder.finish()]);
        gpu.wait();
    }

    pub fn pixels(&self) -> Vec<u8> {
        let mut encoder = self.gpu.device.create_command_encoder(&Default::default());
        encoder.copy_texture_to_buffer(
            self.color.as_image_copy(),
            TexelCopyBufferInfo {
                buffer: &self.readback,
                layout: TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(self.size.width * 4),
                    rows_per_image: None,
                },
            },
            self.size,
        );
        self.gpu.queue.submit([encoder.finish()]);
        let slice = self.readback.slice(..);
        let (send, receive) = std::sync::mpsc::channel();
        slice.map_async(MapMode::Read, move |result| send.send(result).unwrap());
        self.gpu.wait();
        receive.recv().unwrap().unwrap();
        let bytes = slice.get_mapped_range().unwrap().to_vec();
        self.readback.unmap();
        bytes
    }
}
