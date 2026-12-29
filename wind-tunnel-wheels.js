// The sample STL is a triangle soup. Recover its rigid parts by joining
// triangles with shared coordinates, without relying on file ordering.
function connectedParts(positions) {
    const parent = Int32Array.from({ length: positions.length / 9 }, (_, i) => i);
    const owner = new Map();
    function root(i) {
        while (parent[i] !== i) {
            parent[i] = parent[parent[i]];
            i = parent[i];
        }
        return i;
    }
    for (let i = 0; i < positions.length; i += 3) {
        const t = Math.floor(i / 9);
        const key = `${positions[i]},${positions[i + 1]},${positions[i + 2]}`;
        const previous = owner.get(key);
        if (previous === undefined) owner.set(key, t);
        else parent[root(t)] = root(previous);
    }

    const parts = new Map();
    for (let t = 0; t < parent.length; t++) {
        const id = root(t);
        if (!parts.has(id)) parts.set(id, {
            min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], triangles: []
        });
        const { min, max, triangles } = parts.get(id);
        triangles.push(t);
        for (let j = 9 * t; j < 9 * t + 9; j += 3) {
            for (let a = 0; a < 3; a++) {
                min[a] = Math.min(min[a], positions[j + a]);
                max[a] = Math.max(max[a], positions[j + a]);
            }
        }
    }
    return [...parts.values()];
}

// Detect the four road-contacting discs of an upright car with axles along Z.
// Use the loaded axle height as rolling radius even for faceted tire treads.
export function detectWheels(positions) {
    const parts = connectedParts(positions);
    const vertexWheel = new Float32Array(positions.length / 3);
    const floor = parts.reduce((y, part) => Math.min(y, part.min[1]), Infinity);
    const tires = [];
    for (const part of parts) {
        const { min, max, triangles } = part;
        const [x, y, z] = min.map((low, a) => (low + max[a]) / 2);
        const radius = y - min[1], halfWidth = max[2] - z;
        if (!radius || !halfWidth || halfWidth >= radius || min[1] - floor > .02 * radius) continue;
        if (Math.abs(max[0] - x - radius) > .1 * radius) continue;
        const round = triangles.every(t => {
            for (let i = t * 9; i < t * 9 + 9; i += 3) {
                if (Math.hypot(positions[i] - x, positions[i + 1] - y) > 1.1 * radius) return false;
            }
            return true;
        });
        if (round) tires.push({ part, wheel: { x, y, z, radius, halfWidth } });
    }
    // Leave ambiguous geometry stationary.
    if (tires.length !== 4) return { wheels: [], vertexWheel };
    tires.sort((a, b) => a.wheel.x - b.wheel.x || a.wheel.z - b.wheel.z);
    const wheels = tires.map(tire => tire.wheel);

    // Include disconnected hubs, lug nuts and valve stems as complete parts.
    for (const { part, wheel } of tires) {
        const { x, y, z, radius, halfWidth } = wheel;
        const index = wheels.indexOf(wheel) + 1;
        for (const component of parts) {
            if (component !== part) {
                const { min, max } = component;
                if (min[2] < z - halfWidth || max[2] > z + halfWidth) continue;
                const dx = Math.max(max[0] - x, x - min[0]);
                const dy = Math.max(max[1] - y, y - min[1]);
                if (Math.hypot(dx, dy) > radius) continue;
            }
            for (const t of component.triangles) vertexWheel.fill(index, 3 * t, 3 * t + 3);
        }
    }
    return { wheels, vertexWheel };
}
