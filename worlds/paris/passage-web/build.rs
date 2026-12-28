// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let source = "paris/v1/impact.proto";
    println!("cargo:rerun-if-changed=../world/proto/{source}");
    let descriptors = protox::compile([source], ["../world/proto"])?;
    prost_build::Config::new().compile_fds(descriptors)?;
    Ok(())
}
