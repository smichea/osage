// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::process::Command;

use osage_credentials::{Level, MAX_IDENTITY_LIFETIME, TestIssuer, verify_identity};

#[test]
fn the_cli_only_prints_credentials_with_a_verifiable_lifetime() {
    let maximum = MAX_IDENTITY_LIFETIME.as_secs() / 60;
    let issue = |minutes: u64| {
        Command::new(env!("CARGO_BIN_EXE_osage-dev-credential"))
            .args(["visitor", "A1", "osage-paris", &minutes.to_string()])
            .output()
            .unwrap()
    };
    for minutes in [0, maximum] {
        let issued = issue(minutes);
        assert!(issued.status.success());
        let token = std::str::from_utf8(&issued.stdout).unwrap().trim();
        let player = verify_identity(token, "osage-paris", &[TestIssuer::insecure_dev().trusted()]).unwrap();
        assert_eq!(player.level, Level::A1);
    }
    for minutes in [maximum + 1, u64::MAX] {
        let refused = issue(minutes);
        assert!(!refused.status.success() && refused.stdout.is_empty());
        assert!(std::str::from_utf8(&refused.stderr).unwrap().contains(&format!("maximum of {maximum} minutes")));
    }
}
