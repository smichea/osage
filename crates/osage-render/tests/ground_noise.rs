// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Compare the actual material library with the original four scalar
//! samples on one software implementation of WGSL (D-1276).

#![cfg(not(target_arch = "wasm32"))]

use bevy::{
    render::{
        render_resource::*,
        renderer::initialize_renderer,
        settings::{Backends, WgpuSettings},
    },
    tasks::block_on,
};

const REFERENCE: &str = r#"
fn scalar(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let a = hash(i);
    let b = hash(i + vec2<f32>(1.0, 0.0));
    let c = hash(i + vec2<f32>(0.0, 1.0));
    let d = hash(i + vec2<f32>(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

@group(0) @binding(0) var<storage, read_write> samples: array<vec2<f32>>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    // Include lattice points, near-boundary samples and both signs.
    let ij = vec2<u32>(id.x * 5411239u, id.x * 5899621u);
    let a = vec2<f32>(ij >> vec2<u32>(16)) - 32768.0;
    var p = a;
    switch id.x / 131072u {
        case 0u: {}
        case 1u: { p = a * vec2<f32>(0.0625, 0.125); }
        case 2u: { p = a * 0.00071; }
        case 3u: { p = a * 0.18819; }
        case 4u: { p = a + vec2<f32>(0.00001, -0.00001); }
        case 5u: { p = a * 0.125 + vec2<f32>(0.000002, 0.99999); }
        case 6u: { p = a * 4.39039; }
        default: { p = a * 0.016923 + vec2<f32>(13.0, -0.0); }
    }
    samples[id.x] = vec2<f32>(scalar(p), noise(p));
}
"#;

#[test]
#[ignore = "requires a Vulkan CPU adapter"]
fn four_corners_match_scalar_samples() {
    assert!(std::env::var_os("WGPU_ADAPTER_NAME").is_none(), "unset WGPU_ADAPTER_NAME");
    assert!(!matches!(std::env::var("WGPU_FORCE_FALLBACK_ADAPTER").as_deref(), Ok("" | "0" | "false")));
    let settings =
        WgpuSettings { backends: Some(Backends::VULKAN), force_fallback_adapter: true, ..Default::default() };
    let resources = block_on(initialize_renderer(Backends::VULKAN, None, &settings));
    assert_eq!(format!("{:?}", resources.2.device_type), "Cpu", "expected a software adapter");
    let device = resources.0.wgpu_device();
    let source = [include_str!("../src/value_noise.wesl"), REFERENCE].concat();
    let module =
        device.create_shader_module(ShaderModuleDescriptor { label: None, source: ShaderSource::Wgsl(source.into()) });
    let pipeline = device.create_compute_pipeline(&RawComputePipelineDescriptor {
        label: None,
        layout: None,
        module: &module,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    });
    const COUNT: u32 = 1_048_576;
    const BYTES: u64 = COUNT as u64 * 8;
    let buffer =
        |usage| device.create_buffer(&BufferDescriptor { label: None, size: BYTES, usage, mapped_at_creation: false });
    let output = buffer(BufferUsages::STORAGE | BufferUsages::COPY_SRC);
    let read = buffer(BufferUsages::MAP_READ | BufferUsages::COPY_DST);
    let group = device.create_bind_group(&BindGroupDescriptor {
        label: None,
        layout: &pipeline.get_bind_group_layout(0),
        entries: &[BindGroupEntry { binding: 0, resource: output.as_entire_binding() }],
    });
    let mut encoder = device.create_command_encoder(&Default::default());
    {
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(COUNT / 64, 1, 1);
    }
    encoder.copy_buffer_to_buffer(&output, 0, &read, 0, BYTES);
    resources.1.submit([encoder.finish()]);
    read.slice(..).map_async(MapMode::Read, |status| status.unwrap());
    device.poll(PollType::wait_indefinitely()).unwrap();
    let data = read.slice(..).get_mapped_range().unwrap();
    let mut nonzero = 0;
    for (i, sample) in data.as_chunks::<8>().0.iter().enumerate() {
        let (a, b) = sample.split_at(4);
        assert_eq!(a, b, "noise differs at sample {i}");
        let value = f32::from_ne_bytes(a.try_into().unwrap());
        assert!(value.is_finite());
        nonzero += u32::from(value > 0.);
    }
    assert!(nonzero > COUNT / 2);
}
