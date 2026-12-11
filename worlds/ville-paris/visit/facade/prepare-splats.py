# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0

"""Build a Brush comparison dataset from the two fitting views and the mapped mesh."""

import argparse
import json
import shutil
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image


def basis(camera):
    eye = np.array(camera["eye"], dtype=float)
    forward = np.array(camera["target"], dtype=float) - eye
    forward /= np.linalg.norm(forward)
    right = np.cross(forward, camera.get("up", [0, 1, 0]))
    right /= np.linalg.norm(right)
    up = np.cross(right, forward)
    transform = np.eye(4)
    transform[:3, :3] = np.column_stack([right, up, -forward])
    transform[:3, 3] = eye
    return transform


def prepare(camera_path, mesh_path, directory):
    cameras = json.loads(camera_path.read_text(encoding="utf-8"))["stations"]
    directory.mkdir(parents=True, exist_ok=True)
    images = directory / "images"
    images.mkdir(exist_ok=True)
    scene = trimesh.load_scene(mesh_path)
    visible = []
    for geometry in scene.dump():
        material = getattr(geometry.visual, "material", None)
        alpha = getattr(material, "baseColorFactor", None)
        if getattr(material, "alphaMode", None) == "MASK" and alpha is not None and alpha[3] == 0:
            continue  # Collision-only triangles are hidden in the Osage view.
        visible.append(trimesh.Trimesh(vertices=geometry.vertices, faces=geometry.faces, process=False))
    mesh = trimesh.util.concatenate(visible)
    snapshots = []
    points, colors = [], []
    for n, camera in enumerate(cameras, 1):
        path = camera_path.parent / "cameras" / f"station{n}-view.png"
        name = f"station{n}{path.suffix}"
        shutil.copyfile(path, images / name)
        with Image.open(path) as image:
            width, height = image.size
            focal = 0.5 * height / np.tan(np.deg2rad(camera["vfov_deg"] / 2))
            pose = basis(camera)
            snapshots.append(dict(file_path=f"images/{name}", transform_matrix=pose.tolist(),
                                  w=width, h=height, fl_x=focal, fl_y=focal, cx=width/2, cy=height/2))
            if n == 3:
                continue
            # Intersect a regular grid in each real fitting picture with the same mesh.
            # The evaluation camera contributes neither a point nor a colour.
            stride = max(3, round(width / 175))
            ys, xs = np.mgrid[stride//2:height:stride, stride//2:width:stride]
            x, y = xs.ravel(), ys.ravel()
            rays = np.column_stack([(x+.5-width/2)/focal, (height/2-y-.5)/focal, -np.ones(len(x))])
            rays = rays @ pose[:3,:3].T
            locations, indices, _ = mesh.ray.intersects_location(
                np.broadcast_to(pose[:3,3], rays.shape), rays, multiple_hits=False)
            points.append(locations)
            colors.append(np.asarray(image.convert("RGB"))[y[indices], x[indices]])
    if len(snapshots) != 3 or not any(len(p) for p in points):
        raise ValueError("Expected two fitting views, one evaluation view and visible mesh intersections")
    positions, rgb = np.concatenate(points), np.concatenate(colors)
    trimesh.points.PointCloud(positions, colors=rgb).export(directory / "points.ply")
    for split, frames in (("train", snapshots[:2]), ("val", snapshots[2:])):
        intrinsics = {k: frames[0][k] for k in ("w", "h", "fl_x", "fl_y", "cx", "cy")}
        (directory / f"transforms_{split}.json").write_text(json.dumps(
            dict(**intrinsics, ply_file_path="points.ply", frames=frames)), encoding="utf-8")
    print(f"{len(positions)} initial points, 2 fitting stations, 1 independent evaluation station")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cameras", type=Path, help="camera.json produced by camera_calibrate.py")
    parser.add_argument("mesh", type=Path)
    parser.add_argument("output_directory", type=Path)
    args = parser.parse_args()
    prepare(args.cameras, args.mesh, args.output_directory)
