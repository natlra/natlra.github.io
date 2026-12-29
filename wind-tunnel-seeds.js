// Stratify height and step across width by the golden ratio. This gives
// repeatable, well-spaced points even when the count is not a square.
const step = (Math.sqrt(5) - 1) / 2;

function focus(seeds, count, firstX, radius, { pixels, n, spacing, y, z }) {
    if (!(spacing > 0)) return;
    // Keep complete pixels only, clear of the wall where the tracer stops.
    const limit = radius - .002;
    const rowMin = Math.max(0, Math.ceil((-limit - y) / spacing));
    const rowEnd = Math.min(n, Math.floor((limit - y) / spacing));
    const colMin = Math.max(0, Math.ceil((-limit - z) / spacing));
    const colEnd = Math.min(n, Math.floor((limit - z) / spacing));
    const widths = new Uint32Array(n);
    let area = 0;
    for (let row = rowMin; row < rowEnd; row++) {
        const offset = row * n;
        let width = 0;
        for (let col = colMin; col < colEnd; col++) width += pixels[offset + col];
        widths[row] = width;
        area += width;
    }
    if (!area) return;

    // Invert the cumulative occupied area, then the occupied width on
    // that row. Holes, spokes and separate parts receive no extra weight.
    let row = rowMin, before = 0;
    for (let i = 0; i < count; i++) {
        const target = (i + .5) * area / count;
        while (target >= before + widths[row]) before += widths[row++];
        const height = row + (target - before) / widths[row];
        const phase = .5 + (i - (count - 1) / 2) * step;
        let rank = (phase - Math.floor(phase)) * widths[row];
        for (let col = colMin; col < colEnd; col++) {
            if (!pixels[row * n + col]) continue;
            if (rank < 1) {
                seeds.push([firstX, y + height * spacing, z + (col + rank) * spacing, 0]);
                break;
            }
            rank--;
        }
    }
}

export function inletSeeds(count, firstX, radius, silhouette) {
    const seeds = [];
    // Only visualization samples are concentrated. The inlet flow remains uniform.
    if (silhouette) focus(seeds, Math.round(.68 * count), firstX, radius, silhouette);
    const remaining = count - seeds.length;
    for (let i = 0; i < remaining; i++) {
        const y = .96 * radius * (2 * (i + .5) / remaining - 1);
        const z = .96 * radius * (2 * ((.25 + i * step) % 1) - 1);
        seeds.push([firstX, y, z, 0]);
    }
    return seeds;
}
