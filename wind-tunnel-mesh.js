const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_MODEL_BYTES = 96 * 1024 * 1024;
const MAX_TRIANGLES = 1_000_000;
const CORE = 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const PRODUCTION = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
const decoder = new TextDecoder();
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const units = new Map([['micron', .001], ['millimeter', 1], ['centimeter', 10], ['inch', 25.4], ['foot', 304.8], ['meter', 1000]]);

function checkTriangleCount(count) {
    if (!count) throw new Error('The file contains no triangles.');
    if (count > MAX_TRIANGLES) throw new Error('This viewer supports up to 1 million triangles per model.');
}

function readStl(buffer) {
    const view = new DataView(buffer);
    const count = view.byteLength >= 84 ? view.getUint32(80, true) : 0;
    const binaryLength = 84 + 50 * count;
    const asciiHeader = /^\s*solid\b/i.test(decoder.decode(buffer.slice(0, 80)));

    // Some binary STL writers put the word "solid" in the 80-byte header.
    if (binaryLength === view.byteLength || (!asciiHeader && count > 0 && binaryLength < view.byteLength)) {
        checkTriangleCount(count);
        const positions = new Float32Array(count * 9);
        for (let face = 0; face < count; face++) {
            const offset = 96 + face * 50;
            for (let axis = 0; axis < 9; axis++) positions[face * 9 + axis] = view.getFloat32(offset + axis * 4, true);
        }
        return positions;
    }
    if (!asciiHeader) throw new Error('The binary STL is incomplete or invalid.');

    const coordinate = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?';
    const vertex = `vertex\\s+(${coordinate})\\s+(${coordinate})\\s+(${coordinate})`;
    const facet = new RegExp(`facet\\s+normal\\s+${coordinate}\\s+${coordinate}\\s+${coordinate}\\s+outer\\s+loop\\s+${vertex}\\s+${vertex}\\s+${vertex}\\s+endloop\\s+endfacet\\b`, 'iy');
    const solid = /solid\b[^\r\n]*(?:\r\n?|\n|$)/iy;
    const end = /endsolid\b[^\r\n]*(?:\r\n?|\n|$)/iy;
    const whitespace = /\s*/y;
    const text = decoder.decode(buffer);
    let positions = new Float64Array(9 * 2048);
    let length = 0;
    let inside = false;
    for (let cursor = 0; cursor < text.length;) {
        whitespace.lastIndex = cursor;
        whitespace.exec(text);
        cursor = whitespace.lastIndex;
        if (cursor === text.length) break;
        if (!inside) {
            solid.lastIndex = cursor;
            if (!solid.test(text)) throw new Error('The ASCII STL has an invalid solid header.');
            cursor = solid.lastIndex;
            inside = true;
            continue;
        }
        end.lastIndex = cursor;
        if (end.test(text)) {
            cursor = end.lastIndex;
            inside = false;
            continue;
        }
        facet.lastIndex = cursor;
        const match = facet.exec(text);
        if (!match) throw new Error('The ASCII STL contains an incomplete facet.');
        cursor = facet.lastIndex;
        checkTriangleCount(length / 9 + 1);
        if (length === positions.length) {
            const bigger = new Float64Array(Math.min(positions.length * 2, MAX_TRIANGLES * 9));
            bigger.set(positions);
            positions = bigger;
        }
        for (let i = 1; i <= 9; i++) positions[length++] = Number(match[i]);
    }
    if (inside) throw new Error('The ASCII STL is missing the end of a solid.');
    return positions.subarray(0, length);
}

function packagePath(path, relativeTo = '') {
    const decoded = decodeURIComponent(path);
    if (/[\\:\0?#]/.test(decoded)) throw new Error('The 3MF contains an invalid part path.');
    const base = decoded.startsWith('/') ? [] : relativeTo.split('/').slice(0, -1);
    for (const part of decoded.split('/')) {
        if (part === '..') {
            if (!base.length) throw new Error('The 3MF contains an invalid part path.');
            base.pop();
        } else if (part && part !== '.') {
            base.push(part);
        }
    }
    return base.join('/');
}

function zip64Number(view, offset) {
    const value = Number(view.getBigUint64(offset, true));
    if (!Number.isSafeInteger(value)) throw new Error('The 3MF package exceeds the supported size.');
    return value;
}

function zip64Directory(view, end) {
    const locator = end - 20;
    if (locator < 0 || view.getUint32(locator, true) !== 0x07064b50 || view.getUint32(locator + 4, true) !== 0 || view.getUint32(locator + 16, true) !== 1) {
        throw new Error('The 3MF package has an invalid ZIP64 directory.');
    }
    const record = zip64Number(view, locator + 8);
    if (record + 56 > locator || view.getUint32(record, true) !== 0x06064b50 || view.getUint32(record + 16, true) !== 0 || view.getUint32(record + 20, true) !== 0) {
        throw new Error('The 3MF package has an invalid ZIP64 directory.');
    }
    const count = zip64Number(view, record + 32);
    if (zip64Number(view, record + 24) !== count) throw new Error('The 3MF package spans multiple ZIP volumes.');
    return { count, size: zip64Number(view, record + 40), start: zip64Number(view, record + 48) };
}

function zip64Entry(view, start, length, values) {
    const end = start + length;
    for (let offset = start; offset + 4 <= end;) {
        const type = view.getUint16(offset, true), dataSize = view.getUint16(offset + 2, true);
        const next = offset + 4 + dataSize;
        if (next > end) break;
        if (type === 1) {
            let data = offset + 4;
            return values.map(value => {
                if (value !== 0xffffffff) return value;
                if (data + 8 > next) throw new Error('The 3MF package has an invalid ZIP64 part.');
                const resolved = zip64Number(view, data);
                data += 8;
                return resolved;
            });
        }
        offset = next;
    }
    throw new Error('The 3MF is missing ZIP64 part sizes.');
}

function openArchive(buffer) {
    const view = new DataView(buffer);
    let end = buffer.byteLength - 22;
    const earliestEnd = Math.max(0, end - 65535);
    while (end >= earliestEnd && (view.getUint32(end, true) !== 0x06054b50 || end + 22 + view.getUint16(end + 20, true) !== buffer.byteLength)) end--;
    if (end < earliestEnd) throw new Error('The 3MF package is incomplete or invalid.');
    if (view.getUint32(end + 4, true) !== 0) throw new Error('The 3MF package spans multiple ZIP volumes.');
    let count = view.getUint16(end + 10, true);
    let size = view.getUint32(end + 12, true);
    let start = view.getUint32(end + 16, true);
    if (count === 65535 || size === 0xffffffff || start === 0xffffffff) ({ count, size, start } = zip64Directory(view, end));
    let offset = start;
    const directoryEnd = start + size;
    if (directoryEnd > end || count > size / 46) throw new Error('The 3MF package has an invalid ZIP directory.');
    const entries = new Map();
    for (let i = 0; i < count; i++) {
        if (offset + 46 > directoryEnd || view.getUint32(offset, true) !== 0x02014b50) throw new Error('The 3MF package has a damaged directory.');
        const nameLength = view.getUint16(offset + 28, true);
        const extra = offset + 46 + nameLength;
        const extraLength = view.getUint16(offset + 30, true);
        const next = extra + extraLength + view.getUint16(offset + 32, true);
        if (next > directoryEnd) throw new Error('The 3MF package has a damaged directory.');
        const name = decoder.decode(new Uint8Array(buffer, offset + 46, nameLength));
        if (/\.model$/i.test(name) || name.toLowerCase() === '_rels/.rels') {
            let values = [view.getUint32(offset + 24, true), view.getUint32(offset + 20, true), view.getUint32(offset + 42, true)];
            if (values.includes(0xffffffff)) values = zip64Entry(view, extra, extraLength, values);
            entries.set(packagePath(name).toLowerCase(), {
                flags: view.getUint16(offset + 8, true),
                method: view.getUint16(offset + 10, true),
                size: values[0],
                compressed: values[1],
                local: values[2]
            });
        }
        offset = next;
    }

    let totalSize = 0;
    async function readXml(path) {
        const entry = entries.get(path.toLowerCase());
        if (!entry) throw new Error(`The 3MF is missing ${path}.`);
        totalSize += entry.size;
        if (totalSize > MAX_MODEL_BYTES) throw new Error('The unpacked 3MF model is too large for the viewer.');
        const { flags, method, compressed, size, local } = entry;
        if (flags & 1 || (method !== 0 && method !== 8)) throw new Error('The 3MF uses unsupported encryption or compression.');
        if (local + 30 > buffer.byteLength || view.getUint32(local, true) !== 0x04034b50) throw new Error('The 3MF package has a damaged part.');
        const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
        if (start + compressed > buffer.byteLength) throw new Error('The 3MF package has a truncated part.');
        let bytes = new Uint8Array(buffer, start, compressed);
        if (method === 8) {
            let inflate;
            try {
                inflate = new DecompressionStream('deflate-raw');
            } catch {
                throw new Error('Compressed 3MF files require a current browser.');
            }
            const reader = new Blob([bytes]).stream().pipeThrough(inflate).getReader();
            bytes = new Uint8Array(size);
            let written = 0;
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                if (written + value.length > size) {
                    await reader.cancel();
                    throw new Error('The 3MF package has an invalid part size.');
                }
                bytes.set(value, written);
                written += value.length;
            }
            if (written !== size) throw new Error('The 3MF package has a truncated part.');
        } else if (bytes.length !== size) {
            throw new Error('The 3MF package has an invalid part size.');
        }
        const xml = decoder.decode(bytes);
        if (/<!DOCTYPE\b/i.test(xml)) throw new Error('The 3MF contains an unsupported XML document type.');
        const document = new DOMParser().parseFromString(xml, 'application/xml');
        if (document.getElementsByTagName('parsererror').length) throw new Error('The 3MF contains invalid XML.');
        return document.documentElement;
    }

    return { paths: [...entries.keys()], readXml };
}

function child(element, name) {
    return element?.getElementsByTagNameNS(CORE, name)[0];
}

function numberAttribute(element, name) {
    const attribute = element.getAttribute(name);
    const value = Number(attribute);
    if (!attribute?.trim() || !Number.isFinite(value)) throw new Error(`The 3MF contains an invalid ${name} attribute.`);
    return value;
}

function matrix(element, unit) {
    const text = element.getAttribute('transform');
    if (text === null) return identity;
    const values = text.trim().split(/\s+/).map(Number);
    if (values.length !== 12 || !values.every(Number.isFinite)) throw new Error('The 3MF contains an invalid model transform.');
    for (let i = 9; i < 12; i++) values[i] *= unit;
    return values;
}

function compose(parent, local) {
    const result = new Array(12);
    for (let col = 0; col < 12; col += 3) {
        for (let row = 0; row < 3; row++) {
            result[col + row] = parent[row] * local[col] + parent[row + 3] * local[col + 1] + parent[row + 6] * local[col + 2];
        }
    }
    for (let i = 9; i < 12; i++) result[i] += parent[i];
    return result;
}

function readMesh(mesh, unit) {
    const vertices = child(mesh, 'vertices')?.getElementsByTagNameNS(CORE, 'vertex') ?? [];
    const faces = child(mesh, 'triangles')?.getElementsByTagNameNS(CORE, 'triangle') ?? [];
    if (faces.length > MAX_TRIANGLES || vertices.length > MAX_TRIANGLES * 3) throw new Error('The 3MF mesh is too large for the viewer.');
    const xyz = new Float64Array(vertices.length * 3);
    for (let i = 0; i < vertices.length; i++) {
        xyz[i * 3] = numberAttribute(vertices[i], 'x') * unit;
        xyz[i * 3 + 1] = numberAttribute(vertices[i], 'y') * unit;
        xyz[i * 3 + 2] = numberAttribute(vertices[i], 'z') * unit;
    }
    const indices = new Uint32Array(faces.length * 3);
    for (let i = 0; i < faces.length; i++) {
        for (let corner = 0; corner < 3; corner++) {
            const index = numberAttribute(faces[i], `v${corner + 1}`);
            if (!Number.isInteger(index) || index < 0 || index >= vertices.length) throw new Error('The 3MF contains a triangle with a missing vertex.');
            indices[i * 3 + corner] = index;
        }
    }
    return { xyz, indices };
}

async function read3mf(buffer) {
    const archive = openArchive(buffer);
    let rootPath;
    if (archive.paths.includes('_rels/.rels')) {
        const relationships = await archive.readXml('_rels/.rels');
        for (const relationship of relationships.children) {
            const type = relationship.getAttribute('Type');
            if (type?.endsWith('/3dmodel') && relationship.getAttribute('TargetMode') !== 'External') {
                rootPath = packagePath(relationship.getAttribute('Target') ?? '');
                break;
            }
        }
    }
    if (!rootPath) rootPath = archive.paths.find(path => path === '3d/3dmodel.model') ?? archive.paths.find(path => path.endsWith('.model'));
    if (!rootPath) throw new Error('The 3MF package contains no 3D Model part.');

    const parts = new Map();
    async function partAt(path) {
        const key = path.toLowerCase();
        if (!parts.has(key)) {
            const model = await archive.readXml(path);
            if (model.localName !== 'model' || model.namespaceURI !== CORE) throw new Error('The 3MF Model part has an unsupported format.');
            const unit = units.get(model.getAttribute('unit') ?? 'millimeter');
            if (unit === undefined) throw new Error('The 3MF uses an unknown length unit.');
            const objects = new Map();
            for (const object of child(model, 'resources')?.children ?? []) {
                if (object.localName === 'object' && object.namespaceURI === CORE) objects.set(Number(object.getAttribute('id')), object);
            }
            parts.set(key, { path, model, unit, objects, meshes: new Map() });
        }
        return parts.get(key);
    }

    const instances = [];
    const ancestry = new Set();
    let triangles = 0;
    let references = 0;
    async function instantiate(owner, ref, parent) {
        const external = ref.getAttributeNS(PRODUCTION, 'path');
        const part = external ? await partAt(packagePath(external, owner.path)) : owner;
        const id = numberAttribute(ref, 'objectid');
        const key = `${part.path.toLowerCase()}#${id}`;
        const object = part.objects.get(id);
        if (!object) throw new Error('The 3MF references a missing model object.');
        if (++references > 100_000 || ancestry.size >= 64 || ancestry.has(key)) throw new Error('The 3MF assembly is too deeply nested or contains a cycle.');
        const placement = compose(parent, matrix(ref, owner.unit));
        const mesh = child(object, 'mesh');
        if (mesh) {
            if (!part.meshes.has(id)) part.meshes.set(id, readMesh(mesh, part.unit));
            const geometry = part.meshes.get(id);
            triangles += geometry.indices.length / 3;
            checkTriangleCount(triangles);
            instances.push({ geometry, placement });
        } else {
            const components = child(object, 'components');
            if (!components) throw new Error('A 3MF object contains no triangle mesh or components.');
            ancestry.add(key);
            for (const component of components.getElementsByTagNameNS(CORE, 'component')) await instantiate(part, component, placement);
            ancestry.delete(key);
        }
    }

    const root = await partAt(rootPath);
    for (const item of child(root.model, 'build')?.getElementsByTagNameNS(CORE, 'item') ?? []) await instantiate(root, item, identity);
    checkTriangleCount(triangles);
    const positions = new Float64Array(triangles * 9);
    let next = 0;
    for (const { geometry: { xyz, indices }, placement: m } of instances) {
        const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[3] * (m[1] * m[8] - m[2] * m[7]) + m[6] * (m[1] * m[5] - m[2] * m[4]);
        const flip = det < 0;
        for (let i = 0; i < indices.length; i += 3) {
            for (let corner = 0; corner < 3; corner++) {
                const vertex = 3 * indices[i + (flip && corner ? 3 - corner : corner)];
                const x = xyz[vertex], y = xyz[vertex + 1], z = xyz[vertex + 2];
                positions[next++] = m[0] * x + m[3] * y + m[6] * z + m[9];
                positions[next++] = m[1] * x + m[4] * y + m[7] * z + m[10];
                positions[next++] = m[2] * x + m[5] * y + m[8] * z + m[11];
            }
        }
    }
    return positions;
}

function normalizeMesh(raw, zUp) {
    checkTriangleCount(raw.length / 9);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < raw.length; i += 3) {
        for (let axis = 0; axis < 3; axis++) {
            const value = raw[i + axis];
            if (!Number.isFinite(value)) throw new Error('The mesh contains an invalid coordinate.');
            min[axis] = Math.min(value, min[axis]);
            max[axis] = Math.max(value, max[axis]);
        }
    }
    const size = max.map((value, axis) => value - min[axis]);
    const span = Math.max(...size);
    if (!(span > 0) || !Number.isFinite(span)) throw new Error('The mesh has no usable dimensions.');
    const center = min.map((value, axis) => value + size[axis] * .5);
    const positions = new Float32Array(raw.length);
    let radiusSquared = 0;
    for (let i = 0; i < raw.length; i += 3) {
        const x = (raw[i] - center[0]) / span;
        const y = (raw[i + 1] - center[1]) / span;
        const z = (raw[i + 2] - center[2]) / span;
        radiusSquared = Math.max(radiusSquared, x * x + y * y + z * z);
        positions[i] = x;
        positions[i + 1] = zUp ? z : y;
        positions[i + 2] = zUp ? -y : z;
    }
    // Keep the model centered and inside the tunnel through any rotation.
    const scale = Math.min(2.55, 1.45 / Math.sqrt(radiusSquared));
    for (let i = 0; i < positions.length; i++) positions[i] *= scale;

    const normals = new Float32Array(raw.length);
    let surface = false;
    for (let i = 0; i < positions.length; i += 9) {
        const ax = positions[i + 3] - positions[i], ay = positions[i + 4] - positions[i + 1], az = positions[i + 5] - positions[i + 2];
        const bx = positions[i + 6] - positions[i], by = positions[i + 7] - positions[i + 1], bz = positions[i + 8] - positions[i + 2];
        const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
        const length = Math.hypot(nx, ny, nz);
        if (length > 0) surface = true;
        for (let corner = i; corner < i + 9; corner += 3) {
            normals[corner] = length ? nx / length : 0;
            normals[corner + 1] = length ? ny / length : 1;
            normals[corner + 2] = length ? nz / length : 0;
        }
    }
    if (!surface) throw new Error('The mesh contains no triangles with surface area.');
    return { positions, normals, triangles: raw.length / 9, radius: scale * Math.sqrt(radiusSquared) };
}

export async function loadMesh(file) {
    const type = /\.(stl|3mf)$/i.exec(file.name)?.[1].toLowerCase();
    if (!type) throw new Error('Choose an STL or 3MF file.');
    if (!file.size) throw new Error('The selected file is empty.');
    if (file.size > MAX_FILE_BYTES) throw new Error('This viewer supports files up to 64 MB.');
    const buffer = await file.arrayBuffer();
    const raw = type === 'stl' ? readStl(buffer) : await read3mf(buffer);
    return { ...normalizeMesh(raw, true), name: file.name, format: type.toUpperCase() };
}

export function sampleMesh() {
    const profile = [
        // x, vertical radius, width radius, center height
        [-1.35, 0, 0, .03], [-1.33, .20, .25, .03], [-1.28, .38, .42, .03],
        [-1.19, .55, .60, .04], [-1.03, .69, .75, .04], [-.83, .78, .84, .045],
        [-.58, .82, .89, .06], [-.30, .83, .91, .07], [-.02, .80, .90, .075],
        [.27, .72, .85, .08], [.53, .61, .77, .09], [.78, .48, .65, .10],
        [1.00, .38, .54, .11], [1.17, .31, .45, .12], [1.31, .26, .38, .13],
        [1.39, .22, .33, .135], [1.40, .17, .28, .135], [1.40, 0, 0, .135]
    ];
    const sides = 48;
    const vertex = ([x, ry, rz, y], i) => {
        const a = (i % sides) / sides * Math.PI * 2;
        return [x, y + ry * Math.cos(a), rz * Math.sin(a)];
    };
    const raw = [];
    for (let ring = 1; ring < profile.length; ring++) {
        for (let side = 0; side < sides; side++) {
            const a = vertex(profile[ring - 1], side), b = vertex(profile[ring - 1], side + 1);
            const c = vertex(profile[ring], side), d = vertex(profile[ring], side + 1);
            if (ring > 1) raw.push(...a, ...b, ...c);
            if (ring < profile.length - 1) raw.push(...b, ...d, ...c);
        }
    }
    return { ...normalizeMesh(raw, false), name: 'Sample body', format: 'Built-in model' };
}
