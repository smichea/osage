<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# A suspended Paris walker transaction owner

Run the Linux oracle on a local filesystem with flock support. It uses the existing flat Paris SDK crossing trial, two Paris regions and a single-region movement reference. All processes run under the current user. It needs a C compiler, Python with pidfd support and a readable `/proc/locks`.

```sh
cargo test --offline -p osage-paris-server --test visit_region_ids --no-run
python3 worlds/paris/server/tests/experiments/check-stopped-walker-lock.py \
    /absolute/path/to/target/debug/deps/visit_region_ids-HASH \
    /absolute/path/to/new-output-directory
```

Use the test executable printed by Cargo. It launches the server at Cargo's `CARGO_BIN_EXE_paris-server` path. For comparison with a saved binary, mount the saved binary over that one path only within a private user/mount/network namespace. Such a run starts by running `ip link set lo up` inside the namespace. The receipt identifies the executable actually used by its SHA-256. A fresh output directory retains a snapshot of the journal, archived decisions and clock at stop, before resume and after resume.

The probe arms one real region process during a committed B→A handoff. A test-only dynamic-library wrapper calls libc's real `flock`. After an exclusive acquisition succeeds, it stops the process only if both the PID and the descriptor's file identity match the armed walker transaction. Kernel evidence is collected independently. Region A must be stopped (state T), its descriptor's kernel lock record must agree with the holder line in `/proc/locks`, and B must be waiting for the same inode. Matching the descriptor also handles filesystems where the subvolume device returned by stat differs from the device in the kernel lock record. The already-running world reference, clients and clock driver continue normally during the measured hold.

The default trial keeps the holder stopped for at least five seconds. Both blocking administrative readers must be present in the kernel wait queue. The receipt records their elapsed time, the released clock, completed region ticks, frozen checkpoint digest, and an independent WebSocket upgrade on B's gateway. On resume the historical owner must match the pre-stop answer. The SDK oracle then compares every remaining movement tick and observes the same player, stable home socket and separate resident.

With a server that supports the optional CLI diagnostics, append `--check-try`. While the normal readers and B are parked, the two `--try` commands must return exactly `{"transaction":"busy"}`. After the measured window, the test pauses its SDK clock driver, resumes A and waits until both regions finish the released tick. Each nonblocking result must then equal the corresponding normal query. A query for an unknown actor must still fail.

This experiment tests deliberate suspension of a verified lock holder. An earlier S5 failure in which the admin timed out recorded no kernel holder evidence, so its owning PID remains unknown.

The final-source repeat in `bench/out/agent-roadmap/regional-mixed-transport/held-walker-final-1/receipt.json` used server SHA-256 `0aeac371782b645e4948e04b5255324fa9b3d1af84b7079044145b81e3077f6c`. The kernel-confirmed owner was stopped for 5,157.9 ms. The two ordinary administrative calls waited at least 5.15 s. The status and owner probes reported transaction contention within 18.51 and 18.44 ms of starting their respective CLI processes. Both regions remained at tick 126. On resume, actor 1002 kept home session 1 across 32 physical crossings and the 96 checked ticks matched the single-region control. The times include process startup and scheduling.
