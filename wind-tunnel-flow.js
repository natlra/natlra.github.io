import { inletSeeds } from './wind-tunnel-seeds.js?v=1';

export const STREAMLINES = { min: 10, max: 4096, initial: 4096 };
export const TUNNEL = { length: 4.48, radius: 1.96 };
// Relative wind in standard sea-level air at 15 °C. Keep full precision in SI.
export const AIR = { density: 1.225, dynamicViscosity: 1.789e-5 };
export const metersPerSecond = mph => mph * 0.44704;

// Extend the side and top boundaries beyond the visible test section to
// reduce confinement. The physical floor stays at the rendered road.
const grid = [97, 48, 64];
const [nx, ny, nz] = grid;
const cell = 2 * TUNNEL.length / (nx - 1);
const plane = nx * ny;
const cells = plane * nz;
const midpoint = grid.map(size => (size - 1) / 2);
midpoint[1] = TUNNEL.radius / cell - .5;
const samples = 145;
const firstX = -4.38;
const segment = .078;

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

function rasterize(vertices, axis, surface, changes, grid, stride) {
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
            if (crossing < grid[axis]) changes[3 * (row + crossing * stride[axis]) + axis] += det < 0 ? 1 : -1;
            hit = true;
        }
    }
    return hit;
}

function voxelize(positions, grid, cell, midpoint, rayScale = 1) {
    const [nx, ny, nz] = grid;
    const plane = nx * ny, cells = plane * nz;
    const stride = [1, nx, plane];
    const surface = new Uint8Array(cells);
    const changes = new Int8Array(3 * cells);
    const vertices = new Float64Array(9);
    for (let i = 0; i < positions.length; i += 9) {
        for (let corner = 0; corner < 9; corner += 3) {
            const x = positions[i + corner], y = positions[i + corner + 1], z = positions[i + corner + 2];
            // Shift sample rays slightly off grid-aligned triangle edges.
            vertices[corner] = x / cell + midpoint[0] + .00013 * rayScale;
            vertices[corner + 1] = y / cell + midpoint[1] + .00031 * rayScale;
            vertices[corner + 2] = z / cell + midpoint[2] + .00047 * rayScale;
        }
        const hitX = rasterize(vertices, 0, surface, changes, grid, stride);
        const hitY = rasterize(vertices, 1, surface, changes, grid, stride);
        const hitZ = rasterize(vertices, 2, surface, changes, grid, stride);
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
        const step = stride[axis];
        for (let j = 0; j < grid[u]; j++) for (let k = 0; k < grid[v]; k++) {
            const first = j * stride[u] + k * stride[v], end = first + grid[axis] * step;
            // Overlapping closed parts with consistent normals form a union.
            // Use parity on inconsistently wound rays, skip open rays.
            let net = 0;
            for (let i = first; i < end; i += step) net += changes[i * 3 + axis];
            if (net & 1) continue;
            let winding = 0;
            for (let i = first; i < end; i += step) {
                winding += changes[i * 3 + axis];
                if (net ? winding & 1 : winding) votes[i]++;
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


// Measure the silhouette independently from the fluid grid. Scanline spans
// form a union, so overlapping parts count only once in the reference area.
function projectedArea(points, min, max) {
    const n = 1024, spacing = Math.max(max[1] - min[1], max[2] - min[2]) / n;
    if (!(spacing > 0)) return { projected: 0 };
    const pixels = new Uint8Array(n * n);
    const y = new Float64Array(3), z = new Float64Array(3);
    for (let i = 0; i < points.length; i += 9) {
        for (let a = 0; a < 3; a++) {
            y[a] = (points[i + 3 * a + 1] - min[1]) / spacing - .5;
            z[a] = (points[i + 3 * a + 2] - min[2]) / spacing - .5;
        }
        const end = Math.max(y[0], y[1], y[2]);
        for (let row = Math.ceil(Math.min(y[0], y[1], y[2])); row < end; row++) {
            let left = n, right = 0;
            for (let a = 0, b = 2; a < 3; b = a++) {
                if ((y[a] > row) === (y[b] > row)) continue;
                const col = z[a] + (z[b] - z[a]) * (row - y[a]) / (y[b] - y[a]);
                left = Math.min(left, col);
                right = Math.max(right, col);
            }
            if (left < right) pixels.fill(1, row * n + Math.ceil(left), row * n + Math.ceil(right));
        }
    }
    let count = 0;
    for (const value of pixels) count += value;
    return { projected: count * spacing ** 2, silhouette: { pixels, n, spacing, y: min[1], z: min[2] } };
}

function geometry(positions, rotation, yOffset) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    const points = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i], y = positions[i + 1], z = positions[i + 2];
        for (let k = 0; k < 3; k++) {
            points[i + k] = rotation[k] * x + rotation[3 + k] * y + rotation[6 + k] * z + (k === 1 ? yOffset : 0);
            min[k] = Math.min(min[k], points[i + k]);
            max[k] = Math.max(max[k], points[i + k]);
        }
    }
    const ax = new Float32Array(cells).fill(1);
    const ay = new Float32Array(cells).fill(1);
    const az = new Float32Array(cells).fill(1);
    const solid = new Uint8Array(cells);
    if (!points.length) return { ax, ay, az, solid, projected: 0 };
    const { projected, silhouette } = projectedArea(points, min, max);
    // Refine only the model bounds. Cap scratch space for large rotated
    // objects on mobile, keeping an even sampling count for half cells.
    const first = min.map((v, a) => Math.floor(v / cell + midpoint[a] + .5) - 1);
    const span = max.map((v, a) => Math.floor(v / cell + midpoint[a] + .5) + 2 - first[a]);
    const volume = span[0] * span[1] * span[2];
    const subdivisions = [8, 6, 4].find(n => volume * n ** 3 <= 6_000_000) ?? 2;
    const size = span.map(length => length * subdivisions);
    const center = first.map((v, a) => (midpoint[a] - v + .5) * subdivisions - .5);
    const fine = voxelize(points, size, cell / subdivisions, center);
    const [sx, sy, sz] = size;
    const n = subdivisions, half = n / 2, divisor = n ** 3;
    const blocked = new Uint16Array(cells);
    // Each staggered velocity represents a box centered on a grid face.
    // Count obstructed subcells in that box, shared by the two pressure cells.
    const bx = new Uint16Array(cells), by = new Uint16Array(cells), bz = new Uint16Array(cells);
    for (let z = 0, j = 0; z < sz; z++) {
        const gz = first[2] + Math.floor(z / n);
        for (let y = 0; y < sy; y++) {
            const gy = first[1] + Math.floor(y / n);
            for (let x = 0; x < sx; x++, j++) {
                if (!fine[j] || gy < 0 || gy >= ny) continue;
                const i = first[0] + Math.floor(x / n) + gy * nx + gz * plane;
                blocked[i]++;
                bx[x % n < half ? i - 1 : i]++;
                if (gy > 0 || y % n >= half) by[y % n < half ? i - nx : i]++;
                bz[z % n < half ? i - plane : i]++;
            }
        }
    }
    for (let i = 0; i < cells; i++) {
        ax[i] = 1 - bx[i] / divisor;
        ay[i] = 1 - by[i] / divisor;
        az[i] = 1 - bz[i] / divisor;
        if (blocked[i] >= divisor / 2) solid[i] = 1;
    }
    // A sheet thinner than one cell can otherwise act like a porous screen.
    // Where there is no resolved interior nearby, retain one impermeable
    // layer using the same surface rasterizer at the flow resolution.
    let coarse;
    for (let i = 0; i < cells; i++) {
        if (!blocked[i] || solid[i]) continue;
        const y = Math.floor(i / nx) % ny;
        let resolved = false;
        for (let dz = -1; dz <= 1 && !resolved; dz++) {
            for (let dy = -1; dy <= 1 && !resolved; dy++) {
                if (y + dy < 0 || y + dy >= ny) continue;
                const j = i + dy * nx + dz * plane;
                resolved = blocked[j - 1] >= divisor / 2 || blocked[j] >= divisor / 2 || blocked[j + 1] >= divisor / 2;
            }
        }
        if (resolved) continue;
        coarse ??= voxelize(points, grid, cell, midpoint, 1 / subdivisions);
        if (!coarse[i]) continue;
        solid[i] = 1;
        ax[i] = ax[i - 1] = az[i] = az[i - plane] = ay[i] = 0;
        if (y) ay[i - nx] = 0;
    }
    return { ax, ay, az, solid, projected, silhouette };
}

export function buildField(positions, rotation, yOffset, metersPerUnit, referenceLength, options = {}) {
    const { ax, ay, az, solid, projected, silhouette } = geometry(positions, rotation, yOffset);
    const neighbors = new Uint16Array(cells);
    const invCount = new Float32Array(cells);
    const active = new Int32Array(cells);
    const walls = [];
    let fluidCount = 0;
    for (let z = 0, i = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++, i++) {
            const xp = ax[i], xm = x ? ax[i - 1] : 1;
            const yp = y < ny - 1 ? ay[i] : 0, ym = y ? ay[i - nx] : 0;
            const zp = z < nz - 1 ? az[i] : 0, zm = z ? az[i - plane] : 0;
            const weight = xp + (x ? xm : 0) + yp + ym + zp + zm;
            if (!weight) continue;
            let mask = (xp ? (x === nx - 1 ? 64 : 1) : 0) | (xm ? (x ? 2 : 128) : 0)
                | (yp ? 4 : 0) | (ym ? 8 : 0) | (zp ? 16 : 0) | (zm ? 32 : 0);
            const dx = xm - xp, dy = (y ? ym : 1) - (y < ny - 1 ? yp : 1);
            const dz = (z ? zm : 1) - (z < nz - 1 ? zp : 1);
            if (weight < 6 && (xp < 1 || xm < 1 || (yp < 1 && y < ny - 1) || (ym < 1 && y)
                || (zp < 1 && z < nz - 1) || (zm < 1 && z))) {
                mask |= 256;
                const area = Math.hypot(dx, dy, dz);
                if (area) walls.push({ i, ax: dx, ay: dy, az: dz, area, vx: 0, vy: 0 });
            }
            neighbors[i] = mask;
            invCount[i] = 1 / weight;
            active[fluidCount++] = i;
        }
    }
    const opening = new Float64Array(nx);
    for (let i = 0; i < cells; i++) opening[i % nx] += ax[i];
    const { rolling, road = false, turbulence = true } = options;
    if (rolling) wheelVelocities(walls, positions, yOffset, rolling);
    return { solid, ax, ay, az, opening, neighbors, invCount, active: active.subarray(0, fluidCount), walls,
        silhouette, road, turbulence, speed: options.speed ?? metersPerSecond(65),
        area: projected * metersPerUnit ** 2, cellMeters: cell * metersPerUnit, referenceLength };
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

// The inlet fixes the volume flow through every cross-section. Relaxation
// alone converges slowly for pressure errors spanning the tunnel length.
// Solve this 1D part of the pressure equation directly, from the outlet
// back to the inlet, using each section's total open area.
function balanceFlux({ ax, opening }, u, pressure) {
    const flux = new Float64Array(nx);
    for (let i = 0; i < cells; i += nx) {
        for (let x = 0; x < nx - 1; x++) {
            const j = i + x;
            flux[x] += ax[j] * (u[j] + pressure[j] - pressure[j + 1]);
        }
        flux[nx - 1] += u[i + nx - 1] + pressure[i + nx - 1];
    }
    let change = 0;
    for (let x = nx - 1; x >= 0; x--) {
        change += (ny * nz - flux[x]) / opening[x];
        flux[x] = change;
    }
    for (let i = 0; i < cells; i++) pressure[i] += flux[i % nx];
}

function project(field, u, v, w, divergence, pressure, passes) {
    const { active, neighbors, invCount, ax, ay, az } = field;
    for (const i of active) {
        const mask = neighbors[i];
        divergence[i] = ax[i] * u[i] - (mask & 2 ? ax[i - 1] * u[i - 1] : mask & 128 ? 1 : 0)
            + ay[i] * v[i] - (mask & 8 ? ay[i - nx] * v[i - nx] : 0)
            + az[i] * w[i] - (mask & 32 ? az[i - plane] * w[i - plane] : 0);
    }

    // Use the same fluid fractions in the divergence, pressure operator and force.
    for (let pass = 0; pass < passes; pass++) {
        if (pass % 15 === 0) balanceFlux(field, u, pressure);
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
                if (mask & 1) sum += ax[i] * pressure[i + 1];
                if (mask & 2) sum += ax[i - 1] * pressure[i - 1];
                if (mask & 4) sum += ay[i] * pressure[i + nx];
                if (mask & 8) sum += ay[i - nx] * pressure[i - nx];
                if (mask & 16) sum += az[i] * pressure[i + plane];
                if (mask & 32) sum += az[i - plane] * pressure[i - plane];
            }
            const correction = (sum - divergence[i]) * invCount[i] - pressure[i];
            pressure[i] += 1.76 * correction;
            residual += correction * correction;
        }
        if (residual < active.length * 1e-12) break;
    }

    balanceFlux(field, u, pressure);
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

// Area-weight the actual mesh triangles onto the solver's wall samples.
// In the car frame +X is downstream. With omega = U/R about the Z axle,
// the lower tread moves with the road, the upper tread moves against it.
// Speeds here are divided by inlet speed. Only the tangential component
// acts through wall stress, as the wheel envelope stays fixed in the solve.
function wheelVelocities(walls, points, yOffset, { wheels, vertexWheel }) {
    const samples = new Map(walls.map(wall => [wall.i, { wall, weight: 0 }]));
    for (let i = 0; i < points.length; i += 9) {
        const wheel = wheels[vertexWheel[i / 3] - 1];
        const ax = points[i + 3] - points[i], ay = points[i + 4] - points[i + 1], az = points[i + 5] - points[i + 2];
        const bx = points[i + 6] - points[i], by = points[i + 7] - points[i + 1], bz = points[i + 8] - points[i + 2];
        const area = .5 * Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
        // Three symmetric quadrature points, including stationary body
        // triangles where the wheel and wheel arch share one cell.
        for (let corner = 0; corner < 3; corner++) {
            const a = corner === 1 ? 2 / 3 : 1 / 6, b = corner === 2 ? 2 / 3 : 1 / 6;
            const x = points[i] + a * ax + b * bx;
            const y = points[i + 1] + a * ay + b * by;
            const z = points[i + 2] + a * az + b * bz;
            const gx = x / cell + midpoint[0], gy = (y + yOffset) / cell + midpoint[1], gz = z / cell + midpoint[2];
            for (let dz = 0; dz <= 1; dz++) for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) {
                const ix = Math.floor(gx) + dx, iy = Math.floor(gy) + dy, iz = Math.floor(gz) + dz;
                if (iy < 0 || iy >= ny) continue;
                const sample = samples.get(ix + iy * nx + iz * plane);
                if (!sample) continue;
                const weight = area * (1 - Math.abs(gx - ix)) * (1 - Math.abs(gy - iy)) * (1 - Math.abs(gz - iz));
                sample.weight += weight;
                if (wheel) {
                    sample.wall.vx -= weight * (y - wheel.y) / wheel.radius;
                    sample.wall.vy += weight * (x - wheel.x) / wheel.radius;
                }
            }
        }
    }
    for (const { wall, weight } of samples.values()) {
        if (!weight) continue;
        wall.vx /= weight;
        wall.vy /= weight;
    }
}

// The impermeable floor moves with the freestream in the car frame.
// Use the same wall law as the body. Never add belt shear to vehicle drag.
function roadStress(field, u, w, uNext, wNext, nu, dt) {
    for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
        const i = z * plane + x, mask = field.neighbors[i];
        if (!mask || field.solid[i]) continue;
        const dx = .5 * (u[i] + incomingX(mask, u, i)) - 1;
        const dz = .5 * (w[i] + (z ? w[i - plane] : 0));
        const stress = .5 * dt * wallFriction(Math.hypot(dx, dz), nu);
        if (mask & 1) uNext[i] -= stress * dx;
        if (mask & 2) uNext[i - 1] -= stress * dx;
        if (mask & 16) wNext[i] -= stress * dz;
        if (mask & 32) wNext[i - plane] -= stress * dz;
    }
}

function wallStress(field, u, v, w, uNext, vNext, wNext, nu, dt) {
    let drag = 0;
    for (const { i, ax, ay, az, area, vx, vy } of field.walls) {
        const mask = field.neighbors[i];
        const x = .5 * (u[i] + incomingX(mask, u, i)) - vx;
        const y = .5 * (v[i] + (mask & 8 ? v[i - nx] : 0)) - vy;
        const z = .5 * (w[i] + (mask & 32 ? w[i - plane] : 0));
        const dot = (ax * x + ay * y + az * z) / (area * area);
        const tx = x - dot * ax, ty = y - dot * ay, tz = z - dot * az;
        const scale = wallFriction(Math.hypot(tx, ty, tz), nu) * area;
        const dx = .5 * dt * scale * tx;
        const dy = .5 * dt * scale * ty;
        const dz = .5 * dt * scale * tz;
        if (mask & 1) uNext[i] -= dx;
        if (mask & 2) uNext[i - 1] -= dx;
        if (mask & 4) vNext[i] -= dy;
        if (mask & 8) vNext[i - nx] -= dy;
        if (mask & 16) wNext[i] -= dz;
        if (mask & 32) wNext[i - plane] -= dz;
        drag += scale * tx;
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

// Vreman (2004), isotropic filter of one cell in solver units. The sum
// of the squares of the 2x2 minors gives B_beta without cancellation.
// Uniform flow and pure parallel shear generate no eddy viscosity.
function eddyViscosity(neighbors, active, u, v, w, eddy, dt) {
    for (let a = 0; a < active.length; a++) {
        const i = active[a];
        if (neighbors[i] !== 63) continue; // wall shear is modeled separately
        const ux = u[i] - u[i - 1], vy = v[i] - v[i - nx], wz = w[i] - w[i - plane];
        const uy = .25 * (u[i + nx] + u[i + nx - 1] - u[i - nx] - u[i - nx - 1]);
        const uz = .25 * (u[i + plane] + u[i + plane - 1] - u[i - plane] - u[i - plane - 1]);
        const vx = .25 * (v[i + 1] + v[i + 1 - nx] - v[i - 1] - v[i - 1 - nx]);
        const vz = .25 * (v[i + plane] + v[i + plane - nx] - v[i - plane] - v[i - plane - nx]);
        const wx = .25 * (w[i + 1] + w[i + 1 - plane] - w[i - 1] - w[i - 1 - plane]);
        const wy = .25 * (w[i + nx] + w[i + nx - plane] - w[i - nx] - w[i - nx - plane]);
        const norm = ux*ux + uy*uy + uz*uz + vx*vx + vy*vy + vz*vz + wx*wx + wy*wy + wz*wz;
        const minors = (ux*vy - uy*vx)**2 + (ux*vz - uz*vx)**2 + (uy*vz - uz*vy)**2
            + (ux*wy - uy*wx)**2 + (ux*wz - uz*wx)**2 + (uy*wz - uz*wy)**2
            + (vx*wy - vy*wx)**2 + (vx*wz - vz*wx)**2 + (vy*wz - vz*wy)**2;
        // The conventional coefficient 0.072 multiplies a local gradient,
        // independent of the vehicle. Limit explicit diffusion for stability.
        eddy[i] = norm > 0 ? Math.min(.06, dt * .072 * Math.sqrt(minors / norm)) : 0;
    }
}

// Apply the divergence of the symmetric turbulent stress on the staggered
// grid. Each transfer adds and removes equal momentum at adjoining faces.
function mixMomentum(field, u, v, w, un, vn, wn, eddy, dt, refresh) {
    const { neighbors, active } = field;
    if (refresh) eddyViscosity(neighbors, active, u, v, w, eddy, dt);
    for (let a = 0; a < active.length; a++) {
        const i = active[a];
        const mask = neighbors[i];
        const d = 2 * eddy[i];
        if (d) {
            const xx = d * (u[i] - u[i - 1]);
            const yy = d * (v[i] - v[i - nx]);
            const zz = d * (w[i] - w[i - plane]);
            un[i] -= xx; un[i - 1] += xx;
            vn[i] -= yy; vn[i - nx] += yy;
            wn[i] -= zz; wn[i - plane] += zz;
        }
        const x = i + 1, y = i + nx, z = i + plane;
        if ((mask & 5) === 5 && (neighbors[x] & 4) && (neighbors[y] & 1)) {
            const xy = .25 * (eddy[i] + eddy[x] + eddy[y] + eddy[y + 1]) * (u[y] - u[i] + v[x] - v[i]);
            un[i] += xy; un[y] -= xy;
            vn[i] += xy; vn[x] -= xy;
        }
        if ((mask & 17) === 17 && (neighbors[x] & 16) && (neighbors[z] & 1)) {
            const xz = .25 * (eddy[i] + eddy[x] + eddy[z] + eddy[z + 1]) * (u[z] - u[i] + w[x] - w[i]);
            un[i] += xz; un[z] -= xz;
            wn[i] += xz; wn[x] -= xz;
        }
        if ((mask & 20) === 20 && (neighbors[y] & 16) && (neighbors[z] & 4)) {
            const yz = .25 * (eddy[i] + eddy[y] + eddy[z] + eddy[z + nx]) * (v[z] - v[i] + w[y] - w[i]);
            vn[i] += yz; vn[z] -= yz;
            wn[i] += yz; wn[y] -= yz;
        }
    }
}

function solveFlow(field, progress, preview) {
    const { active, neighbors, walls, cellMeters, referenceLength, area, speed } = field;
    let u = new Float32Array(cells), v = new Float32Array(cells), w = new Float32Array(cells);
    let uNext = new Float32Array(cells), vNext = new Float32Array(cells), wNext = new Float32Array(cells);
    const pressure = new Float32Array(cells), divergence = new Float32Array(cells);
    const axial = new Float32Array(cells), vertical = new Float32Array(cells), lateral = new Float32Array(cells);
    const meanPressure = new Float32Array(cells);
    const eddy = field.turbulence ? new Float32Array(cells) : null;

    // Normalize speed by the freestream and distance by cell width. Initialize
    // a divergence-free flow with a uniform inlet and an open pressure outlet.
    for (const i of active) if (neighbors[i] & 65) u[i] = 1;
    project(field, u, v, w, divergence, pressure, 160);
    progress?.(10);
    pressure.fill(0);
    const nu = AIR.dynamicViscosity / (AIR.density * speed * cellMeters);
    const dt = Math.min(.95, .06 / nu);
    const diffusion = dt * nu;
    const steps = 112, averageSteps = 16;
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
        // Reuse the local viscosity for a second step, but always recompute
        // the stress with the latest velocities.
        if (eddy) mixMomentum(field, u, v, w, uNext, vNext, wNext, eddy, dt, time % 2 === 0);
        if (field.road) roadStress(field, u, w, uNext, wNext, nu, dt);
        const friction = wallStress(field, u, v, w, uNext, vNext, wNext, nu, dt);
        const averaging = time >= steps - averageSteps;
        project(field, uNext, vNext, wNext, divergence, pressure, averaging ? 16 : 6);
        [u, uNext] = [uNext, u];
        [v, vNext] = [vNext, v];
        [w, wNext] = [wNext, w];
        if (time % 4 === 3) progress?.(10 + Math.round(85 * (time + 1) / steps));
        // Render an early snapshot while the wake develops. It never enters
        // the final averaging interval or supplies numerical readouts.
        const snapshot = time === 11 && preview;
        if (averaging || snapshot) {
            const divisor = averaging ? averageSteps : 1;
            if (averaging) shear += friction / averageSteps;
            for (const i of active) {
                const mask = neighbors[i];
                axial[i] += .5 * (u[i] + incomingX(mask, u, i)) / divisor;
                vertical[i] += .5 * (v[i] + (mask & 8 ? v[i - nx] : 0)) / divisor;
                lateral[i] += .5 * (w[i] + (mask & 32 ? w[i - plane] : 0)) / divisor;
                meanPressure[i] += pressure[i] / (dt * divisor);
            }
            if (snapshot) {
                relativePressure(field, meanPressure, meanPressure);
                preview({ axial, vertical, lateral, pressure: meanPressure });
                for (const buffer of [axial, vertical, lateral, meanPressure]) buffer.fill(0);
            }
        }
    }

    // Differences of the open fractions give the signed projected wall
    // area in cell units. Integrate pressure before any color normalization.
    let normal = 0, peakSquared = 0;
    for (const { i, ax } of walls) normal += meanPressure[i] * ax;
    for (const i of active) {
        // Report the peak only in the air region available to the tracers.
        if (field.solid[i]) continue;
        peakSquared = Math.max(peakSquared, axial[i] ** 2 + vertical[i] ** 2 + lateral[i] ** 2);
    }
    const dynamicPressure = .5 * AIR.density * speed ** 2;
    const forceScale = 2 * dynamicPressure * cellMeters ** 2;
    const pressureDrag = normal * forceScale, frictionDrag = shear * forceScale;
    const force = pressureDrag + frictionDrag;
    const results = {
        maxVelocity: speed * Math.sqrt(peakSquared),
        dragCoefficient: area > 0 ? force / (dynamicPressure * area) : null,
        reynoldsNumber: AIR.density * speed * referenceLength / AIR.dynamicViscosity,
        stagnationPressure: dynamicPressure, // inlet total pressure relative to inlet static
        referenceLength, area, dragForce: force, pressureDrag, frictionDrag
    };
    if (!Number.isFinite(peakSquared) || !Number.isFinite(force)) throw new Error('Unstable field');

    relativePressure(field, meanPressure, pressure);
    return { axial, vertical, lateral, pressure, results };
}

function relativePressure(field, meanPressure, pressure) {
    const { active } = field;
    // Reference pressure to the mean at each station to isolate the local disturbance
    // from the tunnel's overall pressure drop.
    const reference = new Float64Array(nx);
    const planeFluid = new Uint32Array(nx);
    for (const i of active) {
        if (field.solid[i]) continue;
        const x = i % nx;
        reference[x] += meanPressure[i];
        planeFluid[x]++;
    }
    for (let x = 0; x < nx; x++) if (planeFluid[x]) reference[x] /= planeFluid[x];
    for (const i of active) pressure[i] = 2 * (meanPressure[i] - reference[i % nx]);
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

export function traceStreamlines(field, count = STREAMLINES.initial, progress, preview) {
    // At rest, neither the normalized solver nor Cd = drag / (q A) is defined.
    if (field.speed === 0) {
        return {
            ranges: [], points: new Float32Array(), pressure: new Float32Array(), inlets: new Float32Array(),
            results: { maxVelocity: 0, dragCoefficient: null, reynoldsNumber: 0, stagnationPressure: 0,
                referenceLength: field.referenceLength, area: field.area, dragForce: 0, pressureDrag: 0, frictionDrag: 0 }
        };
    }
    // Streamline count only changes the visualization, never the solution.
    field.solution ??= solveFlow(field, progress, preview && (initial => preview(tracePaths(field, initial, count))));
    return tracePaths(field, field.solution, count);
}

function tracePaths(field, solution, count) {
    const seeds = inletSeeds(clamp(Math.round(count), STREAMLINES.min, STREAMLINES.max),
        firstX, TUNNEL.radius, field.silhouette);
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
