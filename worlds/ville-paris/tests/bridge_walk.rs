// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::{fs::File, path::Path, process::Command};

#[test]
#[ignore = "requires the manifest's installed Quaternius humanoid assets"]
fn compare_turning_contacts_on_the_bridge() {
    let dir = tempfile::tempdir().unwrap();
    let traces = ["--trace", "--trace-clip"].map(|mode| {
        let path = dir.path().join(format!("{mode}.csv"));
        let status = Command::new(env!("CARGO_BIN_EXE_ville-paris"))
            .args(["--walk-bridge", mode])
            .stdout(File::create(&path).unwrap())
            .status()
            .unwrap();
        assert!(status.success(), "{mode} exited with {status}");
        path
    });
    let status = Command::new("python3")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("check-bridge-walk.py"))
        .args(traces)
        .status()
        .unwrap();
    assert!(status.success());
}
