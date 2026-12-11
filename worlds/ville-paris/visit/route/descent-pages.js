// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {openVisualPages} from './visual-pages.js';

const visualRadius = 90;
const maxFlights = 4;

function distanceToBounds(point, [lo, hi]) {
  let squared = 0;
  for (let i = 0; i < 3; i++) {
    const gap = Math.max(lo[i] - point[i], point[i] - hi[i], 0);
    squared += gap * gap;
  }
  return Math.sqrt(squared);
}

export async function streamedDescent(url, sourceHash, scene, signal, prepare) {
  const pages = await openVisualPages(url, {signal});
  if (pages.index.source_sha256 !== sourceHash) {
    pages.dispose();
    throw Error('Les pages visuelles et les collisions proviennent de versions différentes.');
  }
  let parent;
  try {
    parent = await pages.loadParent({signal});
    signal.throwIfAborted();
  } catch (error) {
    pages.dispose();
    throw error;
  }
  parent.name = 'osage/visual-parent';
  prepare?.(parent);
  scene.add(parent);
  const tiles = pages.index.tiles.filter(tile => tile.visual);
  const resident = new Map(), flights = new Map(), failed = new Map();
  const counts = {requested:0, evicted:0, cancelled:0, maxInFlight:0};
  let wanted = new Map();

  function parentVisible(tile, visible) {
    for (let i = tile.parent_first; i < tile.parent_first + tile.parent_count; i++) {
      parent.children[i].visible = visible;
    }
  }
  function request(tile) {
    const controller = new AbortController();
    const requestSignal = AbortSignal.any([signal, controller.signal]);
    flights.set(tile, controller);
    counts.requested++;
    counts.maxInFlight = Math.max(counts.maxInFlight, flights.size);
    pages.loadTile(tile, {signal:requestSignal}).then(group => {
      if (requestSignal.aborted || !wanted.has(tile)) {
        pages.release(group);
        return;
      }
      group.name = `osage/visual-tile/${tile.x}/${tile.z}`;
      prepare?.(group);
      scene.add(group);
      resident.set(tile, group);
      parentVisible(tile, false);
    }).catch(error => {
      if (!requestSignal.aborted) failed.set(tile, error.message);
    }).finally(() => {
      flights.delete(tile);
      fillSlots();
    });
  }
  function fillSlots() {
    if (signal.aborted) return;
    for (const tile of wanted.keys()) {
      if (flights.size >= maxFlights) break;
      if (!resident.has(tile) && !flights.has(tile) && !failed.has(tile)) request(tile);
    }
  }
  function update(foot, eye) {
    const demand = [];
    for (const tile of tiles) {
      const bounds = tile.visual.bounds;
      const actorDistance = distanceToBounds(foot, bounds);
      const cameraDistance = distanceToBounds(eye, bounds);
      const distance = Math.min(actorDistance, cameraDistance);
      if (distance <= visualRadius) {
        const centre = bounds[0].map((v,i) => (v + bounds[1][i])/2 - foot[i]);
        const priority = actorDistance <= visualRadius
          ? actorDistance + .01 * Math.hypot(...centre) : visualRadius + cameraDistance;
        demand.push([tile, priority]);
      } else if (distance > visualRadius + pages.index.edge_m / 2 && resident.has(tile)) {
        const group = resident.get(tile);
        parentVisible(tile, true);
        group.removeFromParent();
        pages.release(group);
        resident.delete(tile);
        counts.evicted++;
      }
    }
    demand.sort((a,b) => a[1]-b[1]);
    wanted = new Map(demand);
    for (const [tile, task] of flights) {
      if (!wanted.has(tile) && !task.signal.aborted) {
        counts.cancelled++;
        task.abort();
      }
    }
    fillSlots();
  }
  function snapshot() {
    return {...counts, index:url.href, resident:resident.size,
      residentTiles:Array.from(resident.keys(), t => [t.x, t.z]),
      parentPlacementsHidden:parent.children.filter(node => !node.visible).length,
      errors:Array.from(failed, ([tile, reason]) => ({tile:[tile.x,tile.z], reason}))};
  }
  signal.addEventListener('abort', () => pages.dispose(), {once:true});
  return {update, snapshot, retry:() => failed.clear(), get pending() {return flights.size;}};
}
