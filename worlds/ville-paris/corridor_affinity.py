# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Limit only the corridor's own threads, and verify each Linux affinity mask."""
import os
from pathlib import Path
import subprocess
import tempfile
import time


def parse_cpus(value):
    cpus = set()
    for part in value.split(","):
        ends = part.split("-")
        if len(ends) == 1:
            cpus.add(int(part))
        elif len(ends) == 2 and int(ends[1]) >= int(ends[0]):
            cpus.update(range(int(ends[0]), int(ends[1]) + 1))
        else:
            raise ValueError(f"Invalid CPU list {value!r}")
    return cpus


def topology(cpus):
    result = {}
    for cpu in sorted(cpus):
        root = Path(f"/sys/devices/system/cpu/cpu{cpu}/topology")
        result[cpu] = dict(smt_siblings=sorted(parse_cpus((root/"thread_siblings_list").read_text())),
                           physical_package=int((root/"physical_package_id").read_text()),
                           core=int((root/"core_id").read_text()))
        frequency = root.parent / "cpufreq"
        for key in ("scaling_governor", "scaling_min_freq", "scaling_max_freq"):
            path = frequency / key
            if path.is_file():
                result[cpu][key] = path.read_text().strip()
    return result


def run(command, env, log, timeout, server_list, client_list):
    server, clients = map(parse_cpus, (server_list, client_list))
    if not server or not clients or server & clients or not (server | clients) <= os.sched_getaffinity(0):
        raise ValueError("Choose nonempty disjoint server/client masks allowed by the current cpuset")
    cores = topology(server | clients)
    if any(clients.intersection(cores[number]["smt_siblings"]) for number in server):
        raise ValueError("The server and generator share a physical core")
    # The generator inherits its mask at exec. The region thread pins itself
    # before creating Bevy and the gateway, whose threads inherit its mask.
    observed = {}
    samples = 0
    main_tid = None
    server_names = ("corridor-region", "osage-gateway", "tokio-rt-worker",
                    "tokio-runtime-w", "Compute Task", "IO Task Pool", "Async Compute")
    with tempfile.TemporaryDirectory() as directory:
        ready = Path(directory)/"sessions-ready"
        env.update(OSAGE_CORRIDOR_SERVER_CPUS=server_list, OSAGE_CORRIDOR_AUDIT_READY=str(ready))
        proc = subprocess.Popen(["taskset","--cpu-list",client_list,*command],env=env,stdout=log,stderr=subprocess.STDOUT)
        main_tid = proc.pid
        until = time.monotonic()+timeout
        try:
            while proc.poll() is None:
                if time.monotonic()>until:
                    raise TimeoutError(f"corridor {proc.pid} timed out")
                if ready.exists():
                    for task in Path(f"/proc/{proc.pid}/task").iterdir():
                        try:
                            name=(task/"comm").read_text().strip()
                            mask=os.sched_getaffinity(int(task.name))
                            # Linux proc_pid_stat field 39; a comm can contain spaces.
                            last_cpu=int((task/"stat").read_text().rsplit(")", 1)[1].split()[36])
                        except (ProcessLookupError, FileNotFoundError):
                            continue
                        is_server = name.startswith(server_names)
                        expected = server if is_server else clients
                        if mask != expected or last_cpu not in expected:
                            raise RuntimeError(f"TID {task.name} {name} has mask {mask}, last CPU {last_cpu}, expected {expected}")
                        row=observed.setdefault(int(task.name),dict(name=name,cpus=sorted(mask),
                            last_cpus=set(),role="server" if is_server else "generator"))
                        row["last_cpus"].add(last_cpu)
                    samples += 1
                time.sleep(.5)
        finally:
            if proc.poll() is None:
                proc.kill()
            proc.wait()
        if proc.returncode:
            raise RuntimeError(f"corridor exited {proc.returncode}")
    names = {v["name"] for v in observed.values()}
    if (samples<2 or main_tid not in observed or observed[main_tid]["role"]!="generator"
            or not {"corridor-region", "osage-gateway"} <= names
            or not any(n.startswith("Compute Task") for n in names)
            or not any(n.startswith(("tokio-rt-worker","tokio-runtime-w")) for n in names)):
        raise ValueError(f"Incomplete thread audit: {samples} observations, {names}")
    for row in observed.values():
        row["last_cpus"]=sorted(row["last_cpus"])
    return dict(server_cpus=sorted(server),client_cpus=sorted(clients),threads=observed,samples=samples,
                topology=cores,kernel_schedstats=Path("/proc/sys/kernel/sched_schedstats").read_text().strip())
