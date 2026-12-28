// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Compiles `proto/paris` with protox and keeps the encoded descriptor set,
//! which the world adds to its Welcome schema bundle.

use std::{env, fs, path::PathBuf};

use protox::prost::Message;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let proto = PathBuf::from(env::var("CARGO_MANIFEST_DIR")?).join("proto");
    println!("cargo:rerun-if-changed={}", proto.display());

    let core = proto.join("../../../../spec/proto");
    println!("cargo:rerun-if-changed={}", core.join("osage/math/v1/math.proto").display());
    let descriptors = protox::compile(["paris/v1/paris.proto"], [&proto, &core])?;
    let out = PathBuf::from(env::var("OUT_DIR")?);
    fs::write(out.join("paris_descriptors.bin"), descriptors.encode_to_vec())?;

    prost_build::Config::new()
        .extern_path(".osage.math.v1", "::osage_world_module_api::osage_proto::math")
        .compile_fds(descriptors)?;
    let opening = protox::compile(["paris/v1/opening.proto"], [&proto])?;
    fs::write(out.join("opening_descriptors.bin"), opening.encode_to_vec())?;
    prost_build::Config::new().compile_fds(opening)?;
    if cfg!(feature = "road-animation") {
        let impact = protox::compile(["paris/v1/impact.proto"], [&proto])?;
        fs::write(out.join("impact_descriptors.bin"), impact.encode_to_vec())?;
        prost_build::Config::new().compile_fds(impact)?;
    }
    Ok(())
}
