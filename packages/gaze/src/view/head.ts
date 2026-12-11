// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The head as the camera reads it, drawn small in a corner: a solid head
// that turns and moves as the person does, as in a mirror, over an outline
// that stays where the head was when the following began. How far the two
// are apart is how far the person has moved since.

import * as THREE from "three";

function headShape(material: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  const skull = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), material);
  skull.scale.set(0.78, 1, 0.9);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.5, 10), material);
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, -0.1, 0.95);
  group.add(skull, nose);
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), material);
    eye.position.set(0.3 * side, 0.18, 0.74);
    group.add(eye);
  }
  return group;
}

export class HeadView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  private readonly now: THREE.Group;
  private readonly then: THREE.Group;
  private reference: THREE.Matrix4 | null = null;

  constructor(canvas: HTMLCanvasElement, size: number, ratio: number) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(size, size, false);
    this.camera.position.set(0, 0, 6);
    this.now = headShape(new THREE.MeshStandardMaterial({ color: 0xd9c9a3, flatShading: true, side: THREE.DoubleSide }));
    this.then = headShape(new THREE.MeshBasicMaterial({ color: 0x58a6ff, wireframe: true, transparent: true, opacity: 0.35 }));
    // As in a mirror: the person's right is on the right of the picture.
    const mirror = new THREE.Group();
    mirror.scale.x = -1;
    mirror.add(this.now, this.then);
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(0.5, 0.8, 1);
    this.scene.add(mirror, sun, new THREE.AmbientLight(0x8899bb, 0.7));
  }

  /** Takes the head as it is now for the outline. */
  mark(): void {
    this.reference = null;
  }

  /** Draws the head for the landmark model's matrix of it: sixteen numbers, columns first, centimetres. */
  draw(head: number[]): void {
    if (head.length !== 16) return;
    const matrix = new THREE.Matrix4().fromArray(head);
    this.reference ??= matrix.clone();
    const place = (group: THREE.Group, m: THREE.Matrix4): void => {
      const position = new THREE.Vector3();
      const turn = new THREE.Quaternion();
      m.decompose(position, turn, new THREE.Vector3());
      const was = new THREE.Vector3().setFromMatrixPosition(this.reference!);
      group.quaternion.copy(turn);
      // Ten centimetres of the person are one head's height of the picture.
      group.position.copy(position.sub(was).multiplyScalar(0.1));
    };
    place(this.now, matrix);
    place(this.then, this.reference);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.renderer.dispose();
  }
}
