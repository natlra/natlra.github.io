export const STREAMLINES = { min: 10, max: 4096, initial: 4096 };
export const TUNNEL = { length: 4.48, radius: 1.96 };
// Approximate kinematic viscosities at 20 °C in mm²/s.
export const VISCOSITY = { water: 1, air: 15 };

const cell = .112;
const grid = [81, 36, 36];
const [nx, ny, nz] = grid;
const plane = nx * ny;
const cells = plane * nz;
const stride = [1, nx, plane];
const midpoint = grid.map(size => (size - 1) / 2);
const offsets = [1, -1, nx, -nx, plane, -plane];
const samples = 145;
const firstX = -4.38;
const segment = .078;
function inletSeeds(count) {
    const seeds = [];
    const rows = Math.round(Math.sqrt(count * .8));
    for (let row = 0; row < rows; row++) {
        const columns = Math.floor(count / rows) + Number(row < count % rows);
        const y = TUNNEL.radius * .96 * (2 * (row + .5) / rows - 1) + .002;
        for (let col = 0; col < columns; col++) {
            const z = TUNNEL.radius * .96 * (2 * (col + .5) / columns - 1) - .003;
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
            if (depth < -.5 || depth >= grid[axis] - .5) continue;
            surface[row + Math.round(depth) * stride[axis]] = 1;
            if (axis === 0) {
                changes[row + Math.min(nx - 1, Math.ceil(depth))] ^= 1;
                crossings[j * ny + i] ^= 1;
            }
            hit = true;
        }
    }
    return hit;
}

function voxelize(positions, rotation, yOffset) {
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
            vertices[corner + 1] = (b * x + e * y + h * z + yOffset) / cell + midpoint[1] + .00031;
            vertices[corner + 2] = (c * x + f * y + j * z) / cell + midpoint[2] + .00047;
        }
        const ax = vertices[3] - vertices[0], ay = vertices[4] - vertices[1], az = vertices[5] - vertices[2];
        const bx = vertices[6] - vertices[0], by = vertices[7] - vertices[1], bz = vertices[8] - vertices[2];
        const faceX = Math.abs(ay * bz - az * by);
        const faceY = Math.abs(az * bx - ax * bz);
        const faceZ = Math.abs(ax * by - ay * bx);
        if (Math.max(faceX, faceY, faceZ) < 1e-10) continue;
        const best = faceX >= faceY && faceX >= faceZ ? 0 : faceY >= faceZ ? 1 : 2;
        const crossed = rasterize(vertices, 0, solid, changes, crossings);
        const skirt = best !== 0 && rasterize(vertices, best, solid, changes, crossings);
        if (!crossed && !skirt) {
            const x = Math.round((vertices[0] + vertices[3] + vertices[6]) / 3);
            const y = Math.round((vertices[1] + vertices[4] + vertices[7]) / 3);
            const z = Math.round((vertices[2] + vertices[5] + vertices[8]) / 3);
            if (x >= 0 && x < nx && y >= 0 && y < ny && z >= 0 && z < nz) {
                solid[x + y * nx + z * plane] = 1;
            }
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


export function buildField(positions, rotation, yOffset = 0) {
    const solid = voxelize(positions, rotation, yOffset);
    const neighbors = new Uint8Array(cells);
    const invCount = new Float32Array(cells);
    const active = new Int32Array(cells);
    const inlet = new Float32Array(ny * nz);
    let fluidCount = 0;
    for (let z = 0, i = 0; z < nz; z++) {
        for (let y = 0; y < ny; y++) {
            const wallDistance = Math.min(y + .5, ny - y - .5, z + .5, nz - z - .5);
            inlet[y + z * ny] = .40 + .60 * Math.min(1, wallDistance / 2);
            for (let x = 0; x < nx; x++, i++) {
                if (solid[i]) continue;
                let mask = 0, count = 0;
                if (x < nx - 1 && !solid[i + 1]) { mask |= 1; count++; }
                if (x > 0 && !solid[i - 1]) { mask |= 2; count++; }
                if (y < ny - 1 && !solid[i + nx]) { mask |= 4; count++; }
                if (y > 0 && !solid[i - nx]) { mask |= 8; count++; }
                if (z < nz - 1 && !solid[i + plane]) { mask |= 16; count++; }
                if (z > 0 && !solid[i - plane]) { mask |= 32; count++; }
                // An open outlet fixes the pressure gauge. The inlet flux is prescribed.
                if (x === nx - 1) { mask |= 64; count++; }
                if (x === 0) mask |= 128;
                neighbors[i] = mask;
                if (count) {
                    invCount[i] = 1 / count;
                    active[fluidCount++] = i;
                }
            }
        }
    }
    return { solid, neighbors, invCount, inlet, active: active.subarray(0, fluidCount) };
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function interpolate(field, x, y, z) {
    x = clamp(x, 0, nx - 1.00001);
    y = clamp(y, 0, ny - 1.00001);
    z = clamp(z, 0, nz - 1.00001);
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const a = x - ix, b = y - iy, c = z - iz;
    const i = ix + iy * nx + iz * plane;
    const p00 = field[i] + a * (field[i + 1] - field[i]);
    const p10 = field[i + nx] + a * (field[i + nx + 1] - field[i + nx]);
    const p01 = field[i + plane] + a * (field[i + plane + 1] - field[i + plane]);
    const p11 = field[i + plane + nx] + a * (field[i + plane + nx + 1] - field[i + plane + nx]);
    const row0 = p00 + b * (p10 - p00);
    const row1 = p01 + b * (p11 - p01);
    return row0 + c * (row1 - row0);
}

function incomingX(mask, inlet, u, i) {
    return mask & 2 ? u[i - 1] : mask & 128 ? inlet[i / nx] : 0;
}

function project(field, u, v, w, divergence, pressure, passes) {
    const { active, neighbors, invCount, inlet } = field;
    for (const i of active) {
        const mask = neighbors[i];
        divergence[i] = u[i] - incomingX(mask, inlet, u, i) + v[i] - (mask & 8 ? v[i - nx] : 0)
            + w[i] - (mask & 32 ? w[i - plane] : 0);
    }

    // Solve div(u) = Laplacian(p) for the pressure correction on the voxel cells.
    for (let pass = 0; pass < passes; pass++) {
        for (const i of active) {
            const mask = neighbors[i];
            let sum;
            if (mask === 63) {
                sum = pressure[i + 1] + pressure[i - 1] + pressure[i + nx] + pressure[i - nx]
                    + pressure[i + plane] + pressure[i - plane];
            } else {
                sum = 0;
                if (mask & 1) sum += pressure[i + 1];
                if (mask & 2) sum += pressure[i - 1];
                if (mask & 4) sum += pressure[i + nx];
                if (mask & 8) sum += pressure[i - nx];
                if (mask & 16) sum += pressure[i + plane];
                if (mask & 32) sum += pressure[i - plane];
            }
            pressure[i] += 1.76 * ((sum - divergence[i]) * invCount[i] - pressure[i]);
        }
    }

    // Velocities are stored on the positive face of each cell. Blocked faces stay at zero flux.
    for (const i of active) {
        const mask = neighbors[i], here = pressure[i];
        if (mask & 1) u[i] += here - pressure[i + 1];
        else if (mask & 64) u[i] += here;
        if (mask & 4) v[i] += here - pressure[i + nx];
        if (mask & 16) w[i] += here - pressure[i + plane];
    }
}

function laplacian(component, i, mask, inletValue) {
    const here = component[i];
    if (mask === 63) {
        return component[i + 1] + component[i - 1] + component[i + nx] + component[i - nx]
            + component[i + plane] + component[i - plane] - 6 * here;
    }
    // Reflect the velocity across solid boundaries to impose zero wall velocity.
    return (mask & 1 ? component[i + 1] : mask & 64 ? here : -here)
        + (mask & 2 ? component[i - 1] : mask & 128 ? inletValue : -here)
        + (mask & 4 ? component[i + nx] : -here)
        + (mask & 8 ? component[i - nx] : -here)
        + (mask & 16 ? component[i + plane] : -here)
        + (mask & 32 ? component[i - plane] : -here)
        - 6 * here;
}

function gridDiffusion(speed, viscosity) {
    // Meshes are normalized, so scale the reference range into the stable part
    // of the original grid model. Keep the 0.2× solution at the water end.
    // Limit diffusion at the slowest air speed to 0.054, without flattening
    // the slider response or amplifying grid-scale oscillations.
    const rate = Math.max(speed, 2) / 20;
    const water = .016 + .069 * .2 / (.55 + rate);
    const air = .016 + .069 * .88 / (1.5 + rate);
    const fraction = clamp((viscosity - VISCOSITY.water) / (VISCOSITY.air - VISCOSITY.water), 0, 1);
    return water + (air - water) * fraction;
}

function solveFlow(field, speed, viscosity) {
    const { active, neighbors, inlet } = field;
    let u = new Float32Array(cells), v = new Float32Array(cells), w = new Float32Array(cells);
    let uNext = new Float32Array(cells), vNext = new Float32Array(cells), wNext = new Float32Array(cells);
    const pressure = new Float32Array(cells);
    const divergence = new Float32Array(cells);

    for (const i of active) if (neighbors[i] & 65) u[i] = inlet[Math.floor(i / nx)];
    project(field, u, v, w, divergence, pressure, 125);
    pressure.fill(0);

    const dt = 1.45;
    const diffusion = gridDiffusion(speed, viscosity);
    for (let time = 0; time < 36; time++) {
        for (const i of active) {
            const mask = neighbors[i];
            if (!(mask & 85)) continue;
            const row = Math.floor(i / nx);
            const x = i - row * nx, y = row % ny, z = Math.floor(row / ny);
            const up = .5 * (u[i] + incomingX(mask, inlet, u, i));
            const vp = .5 * (v[i] + (mask & 8 ? v[i - nx] : 0));
            const wp = .5 * (w[i] + (mask & 32 ? w[i - plane] : 0));
            const backX = x - up * dt, backY = y - vp * dt, backZ = z - wp * dt;

            // Backtrace each velocity face in the previous field, then diffuse momentum.
            if (mask & 65) {
                const advected = backX < 0 ? inlet[row] : interpolate(u, backX, backY, backZ);
                uNext[i] = advected + diffusion * laplacian(u, i, mask, inlet[row]);
            }
            if (mask & 4) vNext[i] = (backX < 0 ? 0 : interpolate(v, backX, backY, backZ)) + diffusion * laplacian(v, i, mask, 0);
            if (mask & 16) wNext[i] = (backX < 0 ? 0 : interpolate(w, backX, backY, backZ)) + diffusion * laplacian(w, i, mask, 0);
        }
        project(field, uNext, vNext, wNext, divergence, pressure, 14);
        [u, uNext] = [uNext, u];
        [v, vNext] = [vNext, v];
        [w, wNext] = [wNext, w];
    }

    // Reference pressure to the mean at each station to isolate the local disturbance
    // from the tunnel's overall pressure drop.
    const reference = new Float64Array(nx);
    const planeFluid = new Uint32Array(nx);
    for (const i of active) {
        const x = i % nx;
        reference[x] += pressure[i];
        planeFluid[x]++;
    }
    for (let x = 0; x < nx; x++) if (planeFluid[x]) reference[x] /= planeFluid[x];

    const axial = new Float32Array(cells), vertical = new Float32Array(cells), lateral = new Float32Array(cells);
    for (const i of active) {
        const mask = neighbors[i];
        axial[i] = .5 * (u[i] + incomingX(mask, inlet, u, i));
        vertical[i] = .5 * (v[i] + (mask & 8 ? v[i - nx] : 0));
        lateral[i] = .5 * (w[i] + (mask & 32 ? w[i - plane] : 0));
        pressure[i] = 2 * (pressure[i] - reference[i % nx]) / dt;
    }
    return { axial, vertical, lateral, pressure };
}

function occupied(solid, x, y, z) {
    return solid[Math.round(x / cell + midpoint[0]) + Math.round(y / cell + midpoint[1]) * nx
        + Math.round(z / cell + midpoint[2]) * plane];
}

function blockedSegment(solid, x, y, z, endX, endY, endZ) {
    const ax = Math.round(x), ay = Math.round(y), az = Math.round(z);
    const bx = Math.round(endX), by = Math.round(endY), bz = Math.round(endZ);
    if (solid[bx + by * nx + bz * plane]) return true;
    const sx = bx - ax, sy = by - ay, sz = bz - az;
    let crossings = Math.abs(sx) + Math.abs(sy) + Math.abs(sz);
    if (crossings < 2) return false;

    // A step is shorter than one cell. Test the intermediate cells in the order
    // their faces are crossed so a streamline cannot cut through a voxel corner.
    let tx = sx ? ((ax + bx) / 2 - x) / (endX - x) : Infinity;
    let ty = sy ? ((ay + by) / 2 - y) / (endY - y) : Infinity;
    let tz = sz ? ((az + bz) / 2 - z) / (endZ - z) : Infinity;
    let i = ax + ay * nx + az * plane;
    while (--crossings) {
        if (tx <= ty && tx <= tz) { i += sx; tx = Infinity; }
        else if (ty <= tz) { i += sy * nx; ty = Infinity; }
        else { i += sz * plane; tz = Infinity; }
        if (solid[i]) return true;
    }
    return false;
}

function flowAt(solution, x, y, z, vector) {
    x = x / cell + midpoint[0];
    y = y / cell + midpoint[1];
    z = z / cell + midpoint[2];
    vector[0] = interpolate(solution.axial, x, y, z);
    vector[1] = interpolate(solution.vertical, x, y, z);
    vector[2] = interpolate(solution.lateral, x, y, z);
    return Math.sqrt(vector[0] ** 2 + vector[1] ** 2 + vector[2] ** 2);
}

export function traceStreamlines(field, speed, viscosity, count = STREAMLINES.initial) {
    // The worker can switch back and forth between water and air without
    // re-solving either preset until the geometry or flow speed changes.
    if (field.speed !== speed || !field.presets) {
        field.presets = new Map();
        field.solution = null;
        field.speed = speed;
    }
    if (field.viscosity !== viscosity || !field.solution) {
        field.solution = field.presets.get(viscosity) ?? solveFlow(field, speed, viscosity);
        if (viscosity === VISCOSITY.water || viscosity === VISCOSITY.air) field.presets.set(viscosity, field.solution);
        field.viscosity = viscosity;
    }
    const solution = field.solution;
    const seeds = inletSeeds(clamp(Math.round(count), STREAMLINES.min, STREAMLINES.max));
    const points = new Float32Array(seeds.length * samples * 4);
    const pressure = new Float32Array(seeds.length * samples);
    const ranges = [];
    const v = new Float64Array(3), mid = new Float64Array(3);
    const limit = TUNNEL.radius - .002;
    let p = 0;
    for (const seed of seeds) {
        let [x, y, z, time] = seed;
        const first = p / 4;
        for (let s = 0; s < samples; s++) {
            const gx = x / cell + midpoint[0], gy = y / cell + midpoint[1], gz = z / cell + midpoint[2];
            pressure[p / 4] = clamp(interpolate(solution.pressure, gx, gy, gz), -1, 1);
            points[p++] = x;
            points[p++] = y;
            points[p++] = z;
            points[p++] = time;
            if (x >= -firstX) break;
            const magnitude = flowAt(solution, x, y, z, v);
            if (magnitude < .015) break;
            let advanced = false;
            // Step along the 3D velocity, including reversed flow where it exists.
            // Reduce the step near obstacles instead of displacing the trace around them.
            for (let distance = segment; distance >= segment / 16; distance *= .5) {
                const half = distance / (2 * magnitude);
                const hx = x + v[0] * half, hy = y + v[1] * half, hz = z + v[2] * half;
                if (Math.abs(hy) > limit || Math.abs(hz) > limit || occupied(field.solid, hx, hy, hz)) continue;
                const midSpeed = flowAt(solution, hx, hy, hz, mid);
                if (midSpeed < .015) continue;
                const dt = distance / midSpeed;
                const nextX = Math.min(x + mid[0] * dt, -firstX), nextY = y + mid[1] * dt, nextZ = z + mid[2] * dt;
                if (Math.abs(nextY) > limit || Math.abs(nextZ) > limit || nextX < firstX - .015
                    || blockedSegment(field.solid, gx, gy, gz, nextX / cell + midpoint[0],
                        nextY / cell + midpoint[1], nextZ / cell + midpoint[2])) continue;
                x = nextX;
                y = nextY;
                z = nextZ;
                time += dt;
                advanced = true;
                break;
            }
            if (!advanced) break;
        }
        ranges.push({ first, count: p / 4 - first });
    }
    return { points: points.subarray(0, p), pressure: pressure.subarray(0, p / 4), ranges, inlets: Float32Array.from(seeds.flat()) };
}
