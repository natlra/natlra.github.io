export const STREAMLINES = { min: 10, max: 50, initial: 20 };
export const TUNNEL = { length: 4.48, radius: 1.96 };

const cell = .14;
const grid = [65, 29, 29];
const [nx, ny, nz] = grid;
const plane = nx * ny;
const cells = plane * nz;
const stride = [1, nx, plane];
const midpoint = grid.map(size => (size - 1) / 2);
const offsets = [1, -1, nx, -nx, plane, -plane];
const samples = 165;
const firstX = -4.34;
const dx = -2 * firstX / (samples - 1);
function inletSeeds(count) {
    const seeds = [];
    const rows = Math.round(Math.sqrt(count * .8));
    for (let row = 0; row < rows; row++) {
        const columns = Math.floor(count / rows) + Number(row < count % rows);
        const height = -1.28 + 2.56 * row / (rows - 1);
        const y = Math.abs(height) < .001 ? .13 : height;
        for (let col = 0; col < columns; col++) {
            const z = -1.23 + 2.46 * col / (columns - 1);
            seeds.push([firstX, y, z, 0]);
        }
    }
    return seeds;
}

export function modelRotation(x, y, z) {
    const [rx, ry, rz] = [x, y, z].map(degrees => degrees * Math.PI / 180);
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);
    // Compose X, Y, then Z in the file coordinates. The viewport maps (x, y, z) to (x, z, -y).
    return new Float32Array([
        cz * cy, -sy, -sz * cy,
        cz * sy * cx + sz * sx, cy * cx, cz * sx - sz * sy * cx,
        sz * cx - cz * sy * sx, -cy * sx, sz * sy * sx + cz * cx
    ]);
}

function rasterize(vertices, axis, surface, changes, crossings) {
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    const au = vertices[u], av = vertices[v];
    const bu = vertices[u + 3] - au, bv = vertices[v + 3] - av;
    const cu = vertices[u + 6] - au, cv = vertices[v + 6] - av;
    const det = bu * cv - bv * cu;
    if (Math.abs(det) < 1e-10) return false;
    const ua = Math.max(0, Math.ceil(Math.min(au, au + bu, au + cu)));
    const ub = Math.min(grid[u] - 1, Math.floor(Math.max(au, au + bu, au + cu)));
    const va = Math.max(0, Math.ceil(Math.min(av, av + bv, av + cv)));
    const vb = Math.min(grid[v] - 1, Math.floor(Math.max(av, av + bv, av + cv)));
    let hit = false;
    for (let j = va; j <= vb; j++) {
        for (let i = ua; i <= ub; i++) {
            const b = ((i - au) * cv - (j - av) * cu) / det;
            const c = (bu * (j - av) - bv * (i - au)) / det;
            if (b < 0 || c < 0 || b + c > 1) continue;
            const a = vertices[axis];
            const depth = a + b * (vertices[axis + 3] - a) + c * (vertices[axis + 6] - a);
            const row = i * stride[u] + j * stride[v];
            surface[row + Math.round(depth) * stride[axis]] = 1;
            if (axis === 0) {
                changes[row + Math.ceil(depth)] ^= 1;
                crossings[j * ny + i] ^= 1;
            }
            hit = true;
        }
    }
    return hit;
}

function voxelize(positions, rotation) {
    const solid = new Uint8Array(cells);
    const changes = new Uint8Array(cells);
    const crossings = new Uint8Array(ny * nz);
    const vertices = new Float64Array(9);
    const [a, b, c, d, e, f, g, h, j] = rotation;
    for (let i = 0; i < positions.length; i += 9) {
        for (let corner = 0; corner < 9; corner += 3) {
            const x = positions[i + corner], y = positions[i + corner + 1], z = positions[i + corner + 2];
            // Shift sample rays slightly off grid-aligned triangle edges.
            vertices[corner] = (a * x + d * y + g * z) / cell + midpoint[0] + .00013;
            vertices[corner + 1] = (b * x + e * y + h * z) / cell + midpoint[1] + .00031;
            vertices[corner + 2] = (c * x + f * y + j * z) / cell + midpoint[2] + .00047;
        }
        const ax = vertices[3] - vertices[0], ay = vertices[4] - vertices[1], az = vertices[5] - vertices[2];
        const bx = vertices[6] - vertices[0], by = vertices[7] - vertices[1], bz = vertices[8] - vertices[2];
        const facing = [Math.abs(ay * bz - az * by), Math.abs(az * bx - ax * bz), Math.abs(ax * by - ay * bx)];
        if (Math.max(...facing) < 1e-10) continue;
        const best = facing.indexOf(Math.max(...facing));
        const crossed = rasterize(vertices, 0, solid, changes, crossings);
        const skirt = best !== 0 && rasterize(vertices, best, solid, changes, crossings);
        if (!crossed && !skirt) {
            const x = Math.round((vertices[0] + vertices[3] + vertices[6]) / 3);
            const y = Math.round((vertices[1] + vertices[4] + vertices[7]) / 3);
            const z = Math.round((vertices[2] + vertices[5] + vertices[8]) / 3);
            solid[x + y * nx + z * plane] = 1;
        }
    }
    // Fill closed scanlines and retain the surface voxels of open meshes.
    for (let row = 0; row < ny * nz; row++) {
        if (crossings[row]) continue;
        let inside = 0;
        for (let i = row * nx; i < (row + 1) * nx; i++) {
            inside ^= changes[i];
            solid[i] |= inside;
        }
    }
    return solid;
}

export function buildField(positions, rotation) {
    const solid = voxelize(positions, rotation);
    const neighbors = new Uint8Array(cells);
    const source = new Float32Array(cells);
    const invCount = new Float32Array(cells);
    const active = [];
    for (let z = 0, i = 0; z < nz; z++) {
        for (let y = 0; y < ny; y++) {
            for (let x = 0; x < nx; x++, i++) {
                if (solid[i]) continue;
                const available = [x < nx - 1, x > 0, y < ny - 1, y > 0, z < nz - 1, z > 0];
                let count = 0;
                for (let face = 0; face < offsets.length; face++) {
                    if (!available[face] || solid[i + offsets[face]]) continue;
                    neighbors[i] |= 1 << face;
                    count++;
                }
                if (count && x > 0 && x < nx - 1) {
                    active.push(i);
                    invCount[i] = 1 / count;
                    source[i] = Number(Boolean(neighbors[i] & 1)) - Number(Boolean(neighbors[i] & 2));
                }
            }
        }
    }

    // Solve a Laplace correction to uniform flow. Solid faces have zero normal flux.
    const phi = new Float32Array(cells);
    for (let pass = 0; pass < 120; pass++) {
        for (const i of active) {
            const mask = neighbors[i];
            let sum = source[i];
            if (mask & 1) sum += phi[i + 1];
            if (mask & 2) sum += phi[i - 1];
            if (mask & 4) sum += phi[i + nx];
            if (mask & 8) sum += phi[i - nx];
            if (mask & 16) sum += phi[i + plane];
            if (mask & 32) sum += phi[i - plane];
            phi[i] += 1.72 * (sum * invCount[i] - phi[i]);
        }
    }

    const velocity = new Float32Array(cells * 3);
    for (let i = 0; i < cells; i++) {
        if (solid[i]) continue;
        const mask = neighbors[i], here = phi[i];
        velocity[i * 3] = .5 * ((mask & 1 ? 1 + phi[i + 1] - here : Number(i % nx === nx - 1)) + (mask & 2 ? 1 + here - phi[i - 1] : Number(i % nx === 0)));
        velocity[i * 3 + 1] = .5 * ((mask & 4 ? phi[i + nx] - here : 0) + (mask & 8 ? here - phi[i - nx] : 0));
        velocity[i * 3 + 2] = .5 * ((mask & 16 ? phi[i + plane] - here : 0) + (mask & 32 ? here - phi[i - plane] : 0));

        // Keep interpolated traces off the voxel surface near sharp corners.
        if (i % nx < nx - 1 && solid[i + 1]) {
            const upper = mask & 4 ? solid[i + nx + 1] : 1, lower = mask & 8 ? solid[i - nx + 1] : 1;
            const near = mask & 16 ? solid[i + plane + 1] : 1, far = mask & 32 ? solid[i - plane + 1] : 1;
            velocity[i * 3 + 1] += .21 * (lower - upper);
            velocity[i * 3 + 2] += .21 * (far - near);
        }
    }
    return { solid, velocity };
}

function mixWake(solid, speed, viscosity) {
    const wake = new Float32Array(cells);
    const ratio = viscosity / (.55 + speed / 18);
    const diffusion = Math.min(.22, .027 + .105 * ratio);
    const recovery = Math.exp(-cell * (.18 + .32 * ratio));
    for (let x = 1; x < nx; x++) {
        for (let z = 0; z < nz; z++) {
            for (let y = 0; y < ny; y++) {
                const i = x + y * nx + z * plane;
                if (solid[i]) continue;
                const prev = i - 1;
                const center = wake[prev];
                const adjacent = (y ? wake[prev - nx] : center) + (y < ny - 1 ? wake[prev + nx] : center)
                    + (z ? wake[prev - plane] : center) + (z < nz - 1 ? wake[prev + plane] : center);
                wake[i] = solid[prev] ? 1 : recovery * ((1 - 4 * diffusion) * center + diffusion * adjacent);
            }
        }
    }
    return wake;
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function occupied(solid, x, y, z) {
    const ix = Math.round(x / cell + midpoint[0]);
    const iy = Math.round(y / cell + midpoint[1]);
    const iz = Math.round(z / cell + midpoint[2]);
    return solid[ix + iy * nx + iz * plane];
}

function flowAt(velocity, wake, x, y, z, vector) {
    const fx = clamp(x / cell + midpoint[0], 0, nx - 1.001);
    const fy = clamp(y / cell + midpoint[1], 0, ny - 1.001);
    const fz = clamp(z / cell + midpoint[2], 0, nz - 1.001);
    const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
    vector.fill(0);
    let deficit = 0;
    for (let k = 0; k <= 1; k++) {
        for (let j = 0; j <= 1; j++) {
            for (let i = 0; i <= 1; i++) {
                const weight = (i ? fx - ix : 1 - fx + ix) * (j ? fy - iy : 1 - fy + iy) * (k ? fz - iz : 1 - fz + iz);
                const index = ix + i + (iy + j) * nx + (iz + k) * plane;
                vector[0] += weight * velocity[index * 3];
                vector[1] += weight * velocity[index * 3 + 1];
                vector[2] += weight * velocity[index * 3 + 2];
                deficit += weight * wake[index];
            }
        }
    }
    const axial = vector[0] * (1 - .74 * deficit);
    vector[0] = Math.max(.17, axial);
    // Bernoulli-style relative pressure from the estimated local speed and the inlet speed.
    return clamp(1 - axial * axial - vector[1] ** 2 - vector[2] ** 2, -1, 1);
}

function skirtVoxel(solid, x, y, z, radius) {
    // Prefer the nearest open cross-section cell when a step grazes a solid voxel.
    const cy = Math.round(y / cell + midpoint[1]);
    const cz = Math.round(z / cell + midpoint[2]);
    let nearest;
    let distance = Infinity;
    for (let j = -radius; j <= radius; j++) {
        for (let k = -radius; k <= radius; k++) {
            const nextY = (cy + j - midpoint[1]) * cell;
            const nextZ = (cz + k - midpoint[2]) * cell;
            if (Math.max(Math.abs(nextY), Math.abs(nextZ)) >= TUNNEL.radius || occupied(solid, x, nextY, nextZ)) continue;
            const delta = (nextY - y) ** 2 + (nextZ - z) ** 2;
            if (delta < distance) {
                nearest = [nextY, nextZ];
                distance = delta;
            }
        }
    }
    return nearest;
}

export function traceStreamlines(field, speed, viscosity, count = STREAMLINES.initial) {
    const wake = mixWake(field.solid, Math.max(speed, 2), viscosity);
    const seeds = inletSeeds(clamp(Math.round(count), STREAMLINES.min, STREAMLINES.max));
    const points = new Float32Array(seeds.length * samples * 4);
    const pressure = new Float32Array(seeds.length * samples);
    const ranges = [];
    const v = new Float32Array(3);
    const limit = TUNNEL.radius - cell;
    let p = 0;
    for (const seed of seeds) {
        let [x, y, z, time] = seed;
        const first = p / 4;
        for (let s = 0; s < samples; s++) {
            pressure[p / 4] = flowAt(field.velocity, wake, x, y, z, v);
            points[p++] = x;
            points[p++] = y;
            points[p++] = z;
            points[p++] = time;
            if (s === samples - 1) break;
            flowAt(field.velocity, wake, x + dx * .5, y + dx * .5 * v[1] / v[0], z + dx * .5 * v[2] / v[0], v);
            const nextX = x + dx;
            let nextY = clamp(y + dx * clamp(v[1] / v[0], -2.25, 2.25), -limit, limit);
            let nextZ = clamp(z + dx * clamp(v[2] / v[0], -2.25, 2.25), -limit, limit);
            if (occupied(field.solid, nextX, nextY, nextZ)) {
                const opening = skirtVoxel(field.solid, nextX, nextY, nextZ, 2);
                if (!opening) break;
                [nextY, nextZ] = opening;
            }
            x = nextX;
            y = nextY;
            z = nextZ;
            time += dx / v[0];
        }
        ranges.push({ first, count: p / 4 - first });
    }
    return { points: points.subarray(0, p), pressure: pressure.subarray(0, p / 4), ranges, inlets: Float32Array.from(seeds.flat()) };
}
