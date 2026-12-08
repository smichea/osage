// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// A scene whose number of faces follows the eyes: each ball is drawn at a
// level of detail given by its distance on the screen from the place looked
// at, along the same curve as the blur of the text.

import * as THREE from "three";
import { type Falloff, levelAt } from "../fovea.ts";
import type { Point } from "../frame.ts";

/** Subdivisions of the icosahedron at each level, coarsest first: 20, 80, 180, 320, 720, 1620, 3380 and 7220 faces. */
const DETAILS = [0, 1, 2, 3, 5, 8, 12, 18];
const COLUMNS = 14;
const ROWS = 8;

export class FoveatedScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.OrthographicCamera;
  private readonly levels: THREE.BufferGeometry[];
  private readonly faces: number[];
  private readonly balls: { mesh: THREE.Mesh; x: number; y: number }[] = [];
  private readonly material: THREE.MeshStandardMaterial;
  /** Faces drawn in the last picture, and what drawing every ball at its finest would take. */
  drawn = 0;
  readonly full: number;

  constructor(canvas: HTMLCanvasElement, width: number, height: number, ratio: number) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.renderer.setClearColor(0x05070a);
    // One unit of the scene is one pixel of the page; the scene's y goes up, the page's down.
    this.camera = new THREE.OrthographicCamera(0, width, height, 0, -2000, 2000);
    this.levels = DETAILS.map((detail) => new THREE.IcosahedronGeometry(1, detail));
    this.faces = this.levels.map((geometry) => geometry.attributes.position.count / 3);
    // Flat faces: what is saved is what is seen.
    this.material = new THREE.MeshStandardMaterial({ color: 0xd9c9a3, flatShading: true, roughness: 0.6, metalness: 0.05 });
    const size = Math.min(width / COLUMNS, height / ROWS);
    for (let row = 0; row < ROWS; row++) {
      for (let column = 0; column < COLUMNS; column++) {
        const x = ((column + 0.5) * width) / COLUMNS;
        const y = ((row + 0.5) * height) / ROWS;
        const mesh = new THREE.Mesh(this.levels[0], this.material);
        mesh.position.set(x, height - y, 0);
        mesh.scale.setScalar(size * 0.42);
        this.scene.add(mesh);
        this.balls.push({ mesh, x, y });
      }
    }
    this.full = this.balls.length * this.faces[this.faces.length - 1];
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(-0.5, 0.8, 1);
    this.scene.add(sun, new THREE.AmbientLight(0x8899bb, 0.5));
  }

  /** Whether the edges of the faces are drawn instead of the faces. */
  set wire(on: boolean) {
    this.material.wireframe = on;
  }
  get wire(): boolean {
    return this.material.wireframe;
  }

  /** Draws the scene for a gaze and radii in pixels of the page. With no falloff every ball is at its finest. */
  draw(at: Point, falloff: Falloff | null, seconds: number): void {
    this.drawn = 0;
    for (const ball of this.balls) {
      const level = falloff ? levelAt(Math.hypot(ball.x - at.x, ball.y - at.y), falloff, this.levels.length) : this.levels.length - 1;
      ball.mesh.geometry = this.levels[level];
      ball.mesh.rotation.set(0.3 * seconds, 0.2 * seconds, 0);
      this.drawn += this.faces[level];
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    for (const geometry of this.levels) geometry.dispose();
    this.material.dispose();
    this.renderer.dispose();
  }
}
