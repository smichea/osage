// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


import { Frustum, Matrix4, Plane, Sphere, Vector3, type PerspectiveCamera } from "three";

/** An unbroken vertical rectangle inside opaque, depth-writing geometry.
 * Supply only walls rendered from both sides in the same camera pass. */
export interface OpaqueWall {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  bottom: number;
  top: number;
}

class Barrier {
  readonly corners: Vector3[];
  readonly back = new Plane();
  readonly edges = Array.from({ length: 4 }, () => new Plane());
  active = false;

  constructor({ ax, az, bx, bz, bottom, top }: OpaqueWall) {
    if (![ax, az, bx, bz, bottom, top].every((x) => Number.isFinite(Math.fround(x))) ||
        !(top > bottom) || (ax === bx && az === bz)) throw new RangeError("invalid opaque wall");
    this.corners = [new Vector3(ax, bottom, az), new Vector3(bx, bottom, bz),
      new Vector3(bx, top, bz), new Vector3(ax, top, az)];
    this.back.setFromCoplanarPoints(this.corners[0], this.corners[1], this.corners[2]);
  }

  update(eye: Vector3, frustum: Frustum) {
    this.active = false;
    const points = this.corners;
    // The entire occluder must survive near and far clipping. The
    // other four planes can cut the wall at the image boundary.
    for (const point of points) {
      if (!(frustum.planes[4].distanceToPoint(point) > 0.01 &&
          frustum.planes[5].distanceToPoint(point) > 0.01)) return;
    }
    const distance = this.back.distanceToPoint(eye);
    if (!(Math.abs(distance) > 0.01)) return;
    if (distance > 0) this.back.negate();
    for (let i = 0; i < 4; ++i) {
      const plane = this.edges[i].setFromCoplanarPoints(eye, points[i], points[(i + 1) % 4]);
      if (plane.distanceToPoint(points[(i + 2) % 4]) < 0) plane.negate();
    }
    this.active = true;
  }

  hides(center: Vector3, radius: number, reach: number) {
    if (!this.active || !(this.back.distanceToPoint(center) > reach)) return false;
    for (const edge of this.edges) if (!(edge.distanceToPoint(center) > radius)) return false;
    return true;
  }
}

/** Per-camera visibility for a colour pass. Rebuild when walls change.
 * Never use visual culling to determine simulation or role knowledge. */
export class CrowdVisibility {
  readonly #walls: Barrier[];
  readonly #frustum = new Frustum();
  readonly #projection = new Matrix4();
  readonly #sphere = new Sphere();
  readonly #eye = new Vector3();
  #pixel = Infinity;

  constructor(walls: readonly OpaqueWall[] = []) {
    this.#walls = walls.map((wall) => new Barrier(wall));
  }

  /** The camera world and projection matrices must already be current. */
  prepare(camera: PerspectiveCamera, width: number, height: number) {
    if (!camera.isPerspectiveCamera || !Number.isSafeInteger(width) || width < 1 ||
        !Number.isSafeInteger(height) || height < 1) throw new RangeError("invalid visibility viewport");
    const p = camera.projectionMatrix;
    this.#eye.setFromMatrixPosition(camera.matrixWorld);
    this.#pixel = 2 / Math.min(width * Math.abs(p.elements[0]), height * Math.abs(p.elements[5]));
    this.#projection.multiplyMatrices(p, camera.matrixWorldInverse);
    this.#frustum.setFromProjectionMatrix(this.#projection, camera.coordinateSystem, camera.reversedDepth);
    for (const wall of this.#walls) wall.update(this.#eye, this.#frustum);
  }

  /** Depth reconstruction moves along rays. Only the depth limits and
   * the wall itself need the additional distance, not its edge planes. */
  classify(x: number, y: number, z: number, radius: number, rayOffset = 0) {
    if (!(radius >= 0 && rayOffset >= 0)) return "visible";
    const sphere = this.#sphere, center = sphere.center.set(x, y, z);
    const distance = center.distanceTo(this.#eye);
    const pad = 0.01 + this.#pixel * (distance + radius + rayOffset);
    if (!Number.isFinite(pad)) return "visible";
    sphere.radius = radius + rayOffset + pad;
    if (!this.#frustum.intersectsSphere(sphere)) return "outside";
    for (const wall of this.#walls) {
      if (wall.hides(center, radius + pad, sphere.radius)) return "occluded";
    }
    return "visible";
  }
}
