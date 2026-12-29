export const STREAMLINES = { min: 10, max: 4096, initial: 4096 };
export const TUNNEL = { length: 4.48, radius: 1.96 };
// Relative wind in standard sea-level air at 15 °C. Keep full precision in SI.
const mph = 65;
export const AIR = { mph, speed: mph * 0.44704, density: 1.225, dynamicViscosity: 1.789e-5 };

const grid = [97, 43, 43];
const [nx, ny, nz] = grid;
const cell = 2 * TUNNEL.length / (nx - 1);
const plane = nx * ny;
const cells = plane * nz;
const stride = [1, nx, plane];
const midpoint = grid.map(size => (size - 1) / 2);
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

function rasterize(vertices, axis, surface, changes) {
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
            const crossing = Math.ceil(depth);
            if (crossing < grid[axis]) changes[row + crossing * stride[axis]] ^= 1 << axis;
            hit = true;
        }
    }
    return hit;
}

function voxelize(positions, rotation, yOffset) {
    const surface = new Uint8Array(cells);
    const changes = new Uint8Array(cells);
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
        const hitX = rasterize(vertices, 0, surface, changes);
        const hitY = rasterize(vertices, 1, surface, changes);
        const hitZ = rasterize(vertices, 2, surface, changes);
        if (!hitX && !hitY && !hitZ) {
            const x = Math.round((vertices[0] + vertices[3] + vertices[6]) / 3);
            const y = Math.round((vertices[1] + vertices[4] + vertices[7]) / 3);
            const z = Math.round((vertices[2] + vertices[5] + vertices[8]) / 3);
            if (x >= 0 && x < nx && y >= 0 && y < ny && z >= 0 && z < nz) {
                surface[x + y * nx + z * plane] = 1;
            }
        }
    }
    // Test cell centers along all three axes. Filling every touched cell
    // artificially thickens the body, especially under a low chassis.
    const votes = new Uint8Array(cells);
    for (let axis = 0; axis < 3; axis++) {
        const u = (axis + 1) % 3, v = (axis + 2) % 3;
        const bit = 1 << axis, step = stride[axis];
        for (let j = 0; j < grid[u]; j++) for (let k = 0; k < grid[v]; k++) {
            const first = j * stride[u] + k * stride[v], end = first + grid[axis] * step;
            let parity = 0;
            for (let i = first; i < end; i += step) parity ^= changes[i] & bit;
            if (parity) continue; // Open scanline; defer to the other axes.
            for (let i = first; i < end; i += step) {
                parity ^= changes[i] & bit;
                if (parity) votes[i]++;
            }
        }
    }
    // Preserve thin parts with no interior cell, without leaving detached
    // surface pixels alongside a sloped edge of a closed body.
    const solid = new Uint8Array(cells);
    for (let i = 0; i < cells; i++) {
        if (votes[i] >= 2) solid[i] = 1;
        else if (surface[i]) {
            let near = false;
            for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) {
                const j = i + y * nx + z * plane;
                if (votes[j - 1] >= 2 || votes[j] >= 2 || votes[j + 1] >= 2) near = true;
            }
            if (!near) solid[i] = 1;
        }
    }
    // The outer tunnel is connected to the inlet. Sealed cavities inside
    // the model must not produce pressure forces or a second pressure gauge.
    const queue = new Int32Array(cells);
    let front = 0, end = 0;
    function visit(i) {
        if (solid[i] === 0) {
            solid[i] = 2;
            queue[end++] = i;
        }
    }
    visit(0);
    while (front < end) {
        const i = queue[front++], x = i % nx, y = Math.floor(i / nx) % ny;
        if (x > 0) visit(i - 1);
        if (x < nx - 1) visit(i + 1);
        if (y > 0) visit(i - nx);
        if (y < ny - 1) visit(i + nx);
        if (i >= plane) visit(i - plane);
        if (i + plane < cells) visit(i + plane);
    }
    for (let i = 0; i < cells; i++) solid[i] = solid[i] === 2 ? 0 : 1;
    return solid;
}


export function buildField(positions, rotation, yOffset, metersPerUnit, referenceLength) {
    const solid = voxelize(positions, rotation, yOffset);
    const neighbors = new Uint8Array(cells);
    const invCount = new Float32Array(cells);
    const active = new Int32Array(cells);
    const walls = [];
    let fluidCount = 0, frontalCells = 0;
    for (let z = 0, i = 0; z < nz; z++) {
        for (let y = 0; y < ny; y++) {
            let obstructed = false;
            for (let x = 0; x < nx; x++, i++) {
                if (solid[i]) {
                    obstructed = true;
                    continue;
                }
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
                    // Only model faces contribute to drag. Tunnel walls are slip
                    // boundaries and the reference area is the projected silhouette.
                    if (mask !== 63) {
                        const faces = (x < nx - 1 && solid[i + 1] ? 1 : 0) | (x && solid[i - 1] ? 2 : 0)
                            | (y < ny - 1 && solid[i + nx] ? 4 : 0) | (y && solid[i - nx] ? 8 : 0)
                            | (z < nz - 1 && solid[i + plane] ? 16 : 0) | (z && solid[i - plane] ? 32 : 0);
                        if (faces) walls.push({ i, faces });
                    }
                }
            }
            if (obstructed) frontalCells++;
        }
    }
    return { solid, neighbors, invCount, active: active.subarray(0, fluidCount), walls, frontalCells,
        cellMeters: cell * metersPerUnit, referenceLength };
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

function incomingX(mask, u, i) {
    return mask & 2 ? u[i - 1] : mask & 128 ? 1 : 0;
}

function project(field, u, v, w, divergence, pressure, passes) {
    const { active, neighbors, invCount } = field;
    for (const i of active) {
        const mask = neighbors[i];
        divergence[i] = u[i] - incomingX(mask, u, i) + v[i] - (mask & 8 ? v[i - nx] : 0)
            + w[i] - (mask & 32 ? w[i - plane] : 0);
    }

    // Solve div(u) = Laplacian(p) for the pressure correction on the voxel cells.
    for (let pass = 0; pass < passes; pass++) {
        let residual = 0;
        for (let a = 0; a < active.length; a++) {
            const i = active[a];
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
            const correction = (sum - divergence[i]) * invCount[i] - pressure[i];
            pressure[i] += 1.76 * correction;
            residual += correction * correction;
        }
        if (residual < active.length * 1e-12) break;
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

// Velocity-based wall law. Solve y+ log(9.8 y+) = 0.41 U y / nu for
// friction velocity; use the linear viscous law below the log layer.
// The first cell center is half a cell from the solid boundary.
function wallFriction(speed, nu) {
    const re = .5 * speed / nu;
    if (re < 11.53 ** 2) return 2 * nu;
    let yPlus = .41 * re / Math.log(re);
    for (let n = 0; n < 5; n++) {
        const log = Math.log(9.8 * yPlus);
        yPlus -= (yPlus * log - .41 * re) / (1 + log);
    }
    return (2 * nu * yPlus) ** 2 / speed;
}

function wallStress(field, u, v, w, uNext, vNext, wNext, nu, dt) {
    let drag = 0;
    for (const { i, faces } of field.walls) {
        const mask = field.neighbors[i];
        const x = .5 * (u[i] + incomingX(mask, u, i));
        const y = .5 * (v[i] + (mask & 8 ? v[i - nx] : 0));
        const z = .5 * (w[i] + (mask & 32 ? w[i - plane] : 0));
        const sx = faces & 3 ? wallFriction(Math.hypot(y, z), nu) * ((faces & 3) === 3 ? 2 : 1) : 0;
        const sy = faces & 12 ? wallFriction(Math.hypot(x, z), nu) * ((faces & 12) === 12 ? 2 : 1) : 0;
        const sz = faces & 48 ? wallFriction(Math.hypot(x, y), nu) * ((faces & 48) === 48 ? 2 : 1) : 0;
        // Split the resisting shear between the two faces of each staggered component.
        const dx = .5 * dt * (sy + sz) * x;
        const dy = .5 * dt * (sx + sz) * y;
        const dz = .5 * dt * (sx + sy) * z;
        if (mask & 1) uNext[i] -= dx;
        if (mask & 2) uNext[i - 1] -= dx;
        if (mask & 4) vNext[i] -= dy;
        if (mask & 8) vNext[i - nx] -= dy;
        if (mask & 16) wNext[i] -= dz;
        if (mask & 32) wNext[i - plane] -= dz;
        drag += (sy + sz) * x;
    }
    return drag;
}

function laplacian(component, i, mask, inletValue) {
    const here = component[i];
    // Prescribed upstream values, zero normal gradients at the outer walls.
    // Wall shear on the body is handled separately by wallStress.
    return (mask & 1 ? component[i + 1] : here)
        + (mask & 2 ? component[i - 1] : mask & 128 ? inletValue : here)
        + (mask & 4 ? component[i + nx] : here)
        + (mask & 8 ? component[i - nx] : here)
        + (mask & 16 ? component[i + plane] : here)
        + (mask & 32 ? component[i - plane] : here)
        - 6 * here;
}

function solveFlow(field, progress) {
    const { active, neighbors, walls, cellMeters, referenceLength, frontalCells } = field;
    let u = new Float32Array(cells), v = new Float32Array(cells), w = new Float32Array(cells);
    let uNext = new Float32Array(cells), vNext = new Float32Array(cells), wNext = new Float32Array(cells);
    const pressure = new Float32Array(cells), divergence = new Float32Array(cells);
    const axial = new Float32Array(cells), vertical = new Float32Array(cells), lateral = new Float32Array(cells);
    const meanPressure = new Float32Array(cells);

    // Normalize speed by the freestream and distance by cell width. Initialize
    // a divergence-free flow with a uniform inlet and an open pressure outlet.
    for (const i of active) if (neighbors[i] & 65) u[i] = 1;
    project(field, u, v, w, divergence, pressure, 160);
    progress?.(10);
    pressure.fill(0);
    const nu = AIR.dynamicViscosity / (AIR.density * AIR.speed * cellMeters);
    const dt = Math.min(.95, .06 / nu);
    const diffusion = dt * nu;
    const steps = 52, averageSteps = 8;
    let shear = 0;
    for (let time = 0; time < steps; time++) {
        for (let a = 0; a < active.length; a++) {
            const i = active[a], mask = neighbors[i];
            const row = Math.floor(i / nx);
            const x = i - row * nx, y = row % ny, z = Math.floor(row / ny);
            // Reconstruct transport velocity at each face on the staggered
            // grid. Its normal component is already stored at that face.
            if (mask & 65) {
                const j = mask & 64 ? i : i + 1;
                const vy = .25 * (v[i] + v[j] + (y ? v[i - nx] + v[j - nx] : 0));
                const vz = .25 * (w[i] + w[j] + (z ? w[i - plane] + w[j - plane] : 0));
                const back = x - dt * u[i];
                const advected = back < 0 ? 1 : interpolate(u, back, y - dt * vy, z - dt * vz);
                uNext[i] = advected + diffusion * laplacian(u, i, mask, 1);
            }
            if (mask & 4) {
                const j = i + nx;
                const vx = .25 * (u[i] + u[j] + (x ? u[i - 1] + u[j - 1] : 2));
                const vz = .25 * (w[i] + w[j] + (z ? w[i - plane] + w[j - plane] : 0));
                const back = x - dt * vx;
                const advected = back < 0 ? 0 : interpolate(v, back, y - dt * v[i], z - dt * vz);
                vNext[i] = advected + diffusion * laplacian(v, i, mask, 0);
            }
            if (mask & 16) {
                const j = i + plane;
                const vx = .25 * (u[i] + u[j] + (x ? u[i - 1] + u[j - 1] : 2));
                const vy = .25 * (v[i] + v[j] + (y ? v[i - nx] + v[j - nx] : 0));
                const back = x - dt * vx;
                const advected = back < 0 ? 0 : interpolate(w, back, y - dt * vy, z - dt * w[i]);
                wNext[i] = advected + diffusion * laplacian(w, i, mask, 0);
            }
        }
        const friction = wallStress(field, u, v, w, uNext, vNext, wNext, nu, dt);
        const averaging = time >= steps - averageSteps;
        project(field, uNext, vNext, wNext, divergence, pressure, averaging ? 48 : 15);
        [u, uNext] = [uNext, u];
        [v, vNext] = [vNext, v];
        [w, wNext] = [wNext, w];
        if (time % 4 === 3) progress?.(10 + Math.round(85 * (time + 1) / steps));
        if (averaging) {
            shear += friction / averageSteps;
            for (const i of active) {
                const mask = neighbors[i];
                axial[i] += .5 * (u[i] + incomingX(mask, u, i)) / averageSteps;
                vertical[i] += .5 * (v[i] + (mask & 8 ? v[i - nx] : 0)) / averageSteps;
                lateral[i] += .5 * (w[i] + (mask & 32 ? w[i - plane] : 0)) / averageSteps;
                meanPressure[i] += pressure[i] / (dt * averageSteps);
            }
        }
    }

    // Integrate the unshifted pressure on the windward and leeward voxel
    // faces. Using the color field here would remove part of the drag.
    let normal = 0, peakSquared = 0;
    for (const { i, faces } of walls) {
        if (faces & 1) normal += meanPressure[i];
        if (faces & 2) normal -= meanPressure[i];
    }
    for (const i of active) {
        peakSquared = Math.max(peakSquared, axial[i] ** 2 + vertical[i] ** 2 + lateral[i] ** 2);
    }
    const dynamicPressure = .5 * AIR.density * AIR.speed ** 2;
    const area = frontalCells * cellMeters ** 2;
    const force = (normal + shear) * AIR.density * AIR.speed ** 2 * cellMeters ** 2;
    const results = {
        maxVelocity: AIR.speed * Math.sqrt(peakSquared),
        dragCoefficient: area > 0 ? force / (dynamicPressure * area) : null,
        reynoldsNumber: AIR.density * AIR.speed * referenceLength / AIR.dynamicViscosity,
        stagnationPressure: dynamicPressure, // inlet total pressure relative to inlet static
        referenceLength, area, dragForce: force
    };
    if (!Number.isFinite(peakSquared) || !Number.isFinite(force)) throw new Error('Unstable field');

    // Reference pressure to the mean at each station to isolate the local disturbance
    // from the tunnel's overall pressure drop.
    const reference = new Float64Array(nx);
    const planeFluid = new Uint32Array(nx);
    for (const i of active) {
        const x = i % nx;
        reference[x] += meanPressure[i];
        planeFluid[x]++;
    }
    for (let x = 0; x < nx; x++) if (planeFluid[x]) reference[x] /= planeFluid[x];
    for (const i of active) pressure[i] = 2 * (meanPressure[i] - reference[i % nx]);
    return { axial, vertical, lateral, pressure, results };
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

export function traceStreamlines(field, count = STREAMLINES.initial, progress) {
    // Streamline count only changes the visualization, never the solution.
    const solution = field.solution ??= solveFlow(field, progress);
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
    return { points: points.subarray(0, p), pressure: pressure.subarray(0, p / 4), ranges,
        inlets: Float32Array.from(seeds.flat()), results: solution.results };
}
