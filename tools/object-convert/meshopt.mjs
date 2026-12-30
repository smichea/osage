// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Use the pinned npm dependency. Both controls keep every original vertex.
import { readFileSync } from 'node:fs';
import { MeshoptSimplifier as simplify } from 'meshoptimizer/simplifier';

const { source, targets } = JSON.parse(readFileSync(0, 'utf8'));
await simplify.ready;
const positions = Float32Array.from(source.positions.flat());
const indices = Uint32Array.from(source.indices);
const uv = source.attrs.TEXCOORD_0;
const color = source.attrs.COLOR_0;
let area = 0;
if (uv) {
    for (let i = 0; i < indices.length; i += 3) {
        const a = uv[indices[i]], b = uv[indices[i+1]], c = uv[indices[i+2]];
        area += Math.abs((b[0]-a[0])*(c[1]-a[1]) - (c[0]-a[0])*(b[1]-a[1])) / 2;
    }
}
const weight = 1 / Math.sqrt(Math.max(1e-10, area));
const weights = [.5,.5,.5, ...(uv ? [weight,weight] : []), ...(color ? [.5,.5,.5,.5] : [])];
const attributes = Float32Array.from(source.attrs.NORMAL.flatMap((n,i) =>
    [...n, ...(uv ? uv[i] : []), ...(color ? color[i].map(c => c/255) : [])]));
const results = [];
for (const target of targets) {
    const [full] = simplify.simplifyWithAttributes(indices, positions, 3,
        attributes, weights.length, weights, null, target*3, 1e8, ['LockBorder']);
    const [basic] = simplify.simplify(indices, positions, 3, target*3, 1e8, ['LockBorder']);
    results.push({method:'meshoptimizer', target, indices:Array.from(full)});
    results.push({method:'meshoptimizer-position', target, indices:Array.from(basic)});
}
process.stdout.write(JSON.stringify(results));
