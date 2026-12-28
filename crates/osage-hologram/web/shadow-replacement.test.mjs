// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0


import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {shadowReplacement} from './shadow-replacement.mjs';

function fixture() {
  const view = new T.PerspectiveCamera(), shadowCamera = new T.DirectionalLight().shadow.camera;
  const layers = shadowCamera.layers;
  function make(layer = 30, source = new T.Mesh()) {
    source.castShadow = true;
    source.renderOrder = 4;
    const child = new T.Mesh();
    let count = 0;
    const pass = shadowReplacement(source, child, {
      view, shadowCamera, layer, release() { count++; },
    });
    return {pass, source, child, releases: () => count};
  }
  // Selection in r187 WebGLShadowMap, for a non-variance shadow.
  const casts = mesh => mesh.castShadow && mesh.layers.test(layers.mask & ~1 ? layers : view.layers);
  return {view, layers, make, casts};
}

test('switching from coarse to fine preserves both colour views and the original caster',()=>{
  for(const scope of ['both','direct','mirror']){
    const {view,layers,make,casts}=fixture();
    const mirror=new T.PerspectiveCamera();
    const coarse=make(),{source}=coarse,fine=make(30,source);
    if(scope!=='both'){
      layers.enable(7);
      view.layers.enable(8);
      mirror.layers.enable(9);
      source.layers.set(7);
      source.layers.enable(scope==='direct'?8:9);
    }
    const original=source.layers.mask,shadow=layers.mask;
    function check(owner){
      const colour=[[],[]],casters=[];
      source.traverseVisible(mesh=>{
        if(mesh.layers.test(view.layers))colour[0].push(mesh.id);
        if(mesh.layers.test(mirror.layers))colour[1].push(mesh.id);
        if(casts(mesh))casters.push(mesh.id);
      });
      assert.deepEqual(colour,[scope==='mirror'?[]:[owner.id],scope==='direct'?[]:[owner.id]]);
      assert.deepEqual(casters,[source.id]);
    }
    check(source);
    assert(coarse.pass.active(true));
    check(coarse.child);
    assert(!fine.pass.active(true));
    check(coarse.child);
    coarse.pass.active(false);
    check(source);
    assert(fine.pass.active(true));
    coarse.pass.dispose();
    check(fine.child);
    fine.pass.dispose();
    check(source);
    assert.equal(source.layers.mask,original);
    assert.equal(layers.mask,shadow);
    assert.deepEqual([coarse.releases(),fine.releases()],[1,1]);
  }
});

test('retiring either group keeps the other caster, then restores the default', () => {
  for (const reverse of [false, true]) {
    const {view, layers, make, casts} = fixture();
    const a = make(), b = make();
    for (const {pass, source, child} of [a, b]) {
      assert(pass.active(true));
      assert(pass.active(true));
      assert.equal(source.children.length, 1);
      assert.equal(child.parent, source);
      assert(!view.layers.test(source.layers));
      assert(view.layers.test(child.layers));
      assert(casts(source));
      assert(!casts(child));
      assert(child.receiveShadow);
      assert.equal(child.renderOrder, source.renderOrder);
    }
    const [first, last] = reverse ? [b, a] : [a, b];
    first.pass.dispose();
    first.pass.dispose();
    assert.equal(first.releases(), 1);
    assert.equal(first.pass.active(true), false);
    assert.equal(first.source.layers.mask, 1);
    assert.equal(first.child.parent, null);
    assert(casts(last.source));
    assert(casts(first.source));
    last.pass.active(false);
    last.pass.active(false);
    assert.equal(layers.mask, 1);
    assert.equal(last.source.layers.mask, 1);
    assert(last.pass.active(true));
    last.pass.dispose();
    assert.equal(last.releases(), 1);
    assert.equal(layers.mask, 1);
  }
});

test('recover the full mesh on the next activation after a removal listener throws', () => {
  const {layers,make,casts,view}=fixture();
  const a=make(),b=make();
  const stop=()=>{throw Error('interrupted removal');};
  a.child.addEventListener('removed',stop);
  assert(a.pass.active(true));
  assert(b.pass.active(true));
  assert.throws(()=>a.child.removeFromParent(),/interrupted removal/);
  assert.equal(a.child.parent,null);
  assert.equal(a.pass.active(true),false);
  assert(a.source.layers.test(view.layers));
  assert(casts(a.source) && casts(b.source));
  assert(layers.isEnabled(30));
  a.child.removeEventListener('removed',stop);
  assert(a.pass.active(true));
  assert.equal(a.child.parent,a.source);
  b.pass.dispose();
  a.pass.dispose();
  assert.equal(layers.mask,1);
  assert.equal(a.releases(),1);
  assert.equal(b.releases(),1);
});

test('preserve a pre-existing bit, other owners, and unsigned layer 31', () => {
  for (const existing of [true, false]) {
    const {layers, make} = fixture();
    if (existing) layers.enable(31);
    layers.enable(11);
    const a = make(31), b = make(31);
    assert(a.pass.active(true));
    assert(b.pass.active(true));
    layers.enable(8);
    layers.disable(11);
    b.source.layers.enable(9);
    a.pass.dispose();
    assert(layers.isEnabled(31));
    b.pass.dispose();
    assert.equal(layers.mask, 1 | (1 << 8) | (existing ? 1 << 31 : 0));
    assert.equal(b.source.layers.mask, 1 | (1 << 9));
  }
  const {layers, make} = fixture();
  layers.set(31);
  const a = make();
  a.source.layers.set(31);
  assert(a.pass.active(true));
  a.pass.dispose();
  assert.equal(layers.mask, 2 ** 31);
  assert.equal(a.source.layers.mask, 2 ** 31);
});

test('unsupported masks, a busy source or an attached child never partially switch', () => {
  for (const change of [
    ({view}) => view.layers.enable(30),
    ({view}) => view.layers.enable(7),
    ({source}) => source.layers.enable(30),
    ({source}) => source.layers.set(7),
    ({source}) => { source.castShadow = false; },
    ({child}) => { child.castShadow = true; },
    ({child}) => new T.Group().add(child),
  ]) {
    const {view, layers, make} = fixture();
    const {pass, source, child} = make();
    change({view, layers, source, child});
    const mask = source.layers.mask, parent = child.parent;
    assert.equal(pass.active(true), false);
    assert.equal(source.layers.mask, mask);
    assert.equal(layers.mask, 1);
    assert.equal(child.parent, parent);
  }
  const {view, layers, make} = fixture();
  for (const n of [-1, 0, 1.5, 32]) assert.equal(make(n).pass.active(true), false);
  const a = make();
  assert(a.pass.active(true));
  assert.equal(make(30, a.source).pass.active(true), false);
  assert.equal(make(29).pass.active(true), false);
  view.layers.enable(4);
  assert.equal(make().pass.active(true), false);
  view.layers.disable(4);
  a.pass.dispose();
  assert.equal(layers.mask, 1);
});

test('independent cameras and an explicit caster mask can use separate layers', () => {
  const one = fixture(), two = fixture();
  two.view.layers.enable(8);
  two.layers.enable(7);
  const a = one.make(), b = two.make(29);
  assert(a.pass.active(true));
  assert(b.pass.active(true));
  b.pass.dispose();
  assert.equal(two.layers.mask, 129);
  assert(one.casts(a.source));
  a.pass.dispose();
  assert.equal(one.layers.mask, 1);
});

test('external detachment restores just the withdrawn source', () => {
  const {layers, make, casts} = fixture();
  const a = make(), b = make();
  assert(a.pass.active(true));
  assert(b.pass.active(true));
  a.child.removeFromParent();
  assert.equal(a.source.layers.mask, 1);
  assert(casts(b.source));
  a.pass.dispose();
  b.pass.dispose();
  assert.equal(layers.mask, 1);
  const c = make();
  c.child.addEventListener('added', () => c.child.removeFromParent());
  assert.equal(c.pass.active(true), false);
  assert.equal(c.source.layers.mask, 1);
  assert.equal(layers.mask, 1);
  c.pass.dispose();
});

test('listeners cannot withdraw twice or strand a layer on an exception', () => {
  for (const event of ['added', 'childadded', 'removed', 'childremoved']) {
    const {layers, make, casts} = fixture();
    const a = make(), b = make();
    assert(b.pass.active(true));
    const emitter = event.startsWith('child') ? a.source : a.child;
    emitter.addEventListener(event, () => { throw Error('Listener failed'); });
    if (event.endsWith('added')) {
      assert.throws(() => a.pass.active(true), /Listener failed/);
    } else {
      assert(a.pass.active(true));
      assert.throws(() => a.pass.dispose(), /Listener failed/);
      assert.equal(a.releases(), 1);
    }
    assert.equal(a.child.parent, null);
    assert.equal(a.source.layers.mask, 1);
    assert(casts(b.source));
    a.pass.dispose();
    assert.equal(a.releases(), 1);
    b.pass.dispose();
    assert.equal(layers.mask, 1);
  }
  for (const dispose of [true, false]) {
    const {layers, make, casts} = fixture();
    const a = make(), b = make();
    assert(a.pass.active(true));
    assert(b.pass.active(true));
    const retire = () => dispose ? a.pass.dispose() : a.pass.active(false);
    a.child.addEventListener('removed', retire);
    retire();
    assert(casts(b.source));
    a.pass.dispose();
    assert.equal(a.releases(), 1);
    b.pass.dispose();
    assert.equal(layers.mask, 1);
  }
});
