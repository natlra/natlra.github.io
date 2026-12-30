import { TUNNEL } from './wind-tunnel-flow.js?v=9';

const markerPeriod = 2.35;
const flowStride = 5 * Float32Array.BYTES_PER_ELEMENT;
const displayScales = [1, .84, .72];
const roadSpacing = TUNNEL.length / 8;

const meshVertex = `
    attribute vec3 aPosition;
    attribute vec3 aNormal;
    attribute float aWheel;
    uniform mat4 uProjection;
    uniform mat3 uRotation;
    uniform float uHeightOffset;
    uniform vec4 uWheels[4];
    varying vec3 vNormal;
    void main() {
        vec3 position = aPosition;
        vec3 normal = aNormal;
        if (aWheel > 0.5) {
            // Keep constant uniform indices for WebGL 1 mobile drivers.
            vec4 hub = aWheel < 1.5 ? uWheels[0] : aWheel < 2.5 ? uWheels[1]
                : aWheel < 3.5 ? uWheels[2] : uWheels[3];
            mat2 spin = mat2(hub.z, hub.w, -hub.w, hub.z);
            position.xy = hub.xy + spin * (position.xy - hub.xy);
            normal.xy = spin * normal.xy;
        }
        position = uRotation * position + vec3(0.0, uHeightOffset, 0.0);
        gl_Position = uProjection * vec4(position, 1.0);
        vNormal = uRotation * normal;
    }
`;
const meshFragment = `
    precision mediump float;
    uniform vec3 uEye;
    uniform float uOpacity;
    varying vec3 vNormal;
    void main() {
        vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 key = normalize(vec3(-0.52, 0.89, 0.48));
        vec3 rim = normalize(vec3(0.65, 0.38, -0.82));
        float diffuse = max(0.0, dot(n, key));
        float edge = max(0.0, dot(n, rim));
        float spec = pow(max(0.0, dot(n, normalize(uEye + key))), 32.0);
        float gray = 0.25 + 0.47 * diffuse + 0.20 * edge + 0.18 * spec;
        gl_FragColor = vec4(vec3(gray), uOpacity);
    }
`;
const lineVertex = `
    attribute vec4 aPoint;
    attribute float aPressure;
    uniform mat4 uProjection;
    uniform float uSize;
    varying float vDistance;
    varying vec4 vIndicator;
    void main() {
        gl_Position = uProjection * vec4(aPoint.xyz, 1.0);
        gl_PointSize = uSize;
        vDistance = aPoint.w;
        // Keep the same signed scale for every camera position.
        float strength = abs(aPressure);
        vec3 average = vec3(1.0, 0.867, 0.251);
        vec3 middle = aPressure < 0.0 ? vec3(0.655, 0.937, 0.325) : vec3(1.0, 0.545, 0.149);
        vec3 extreme = aPressure < 0.0 ? vec3(0.075, 1.0, 0.565) : vec3(1.0, 0.204, 0.271);
        vec3 color = mix(average, middle, smoothstep(0.0, 0.05, strength));
        color = mix(color, extreme, smoothstep(0.05, 0.125, strength));
        vIndicator = vec4(color, smoothstep(0.04, 0.165, strength));
    }
`;
const lineFragment = `
    precision mediump float;
    uniform vec4 uColor;
    uniform float uPhase;
    uniform float uPulse;
    uniform float uPeak;
    uniform float uDot;
    varying float vDistance;
    varying vec4 vIndicator;
    void main() {
        if (uPulse == 0.0) {
            gl_FragColor = uColor;
            if (uDot > 0.5) gl_FragColor.a *= 1.0 - smoothstep(0.26, 0.5, length(gl_PointCoord - vec2(0.5)));
            return;
        }
        float phase = fract((vDistance - uPhase) / ${markerPeriod});
        float pulse = smoothstep(0.01, 0.09, phase) * (1.0 - smoothstep(0.105, 0.135, phase));
        // Leave a continuous colored trace in disturbed regions, even between pulses.
        float trail = mix(uColor.a, uPeak, vIndicator.a);
        float alpha = mix(trail, mix(uPulse, min(0.98, 2.4 * uPulse), vIndicator.a), pulse);
        float tint = mix(min(1.0, 3.0 * vIndicator.a), 1.0, pulse);
        gl_FragColor = vec4(mix(uColor.rgb, vIndicator.rgb, tint), alpha);
    }
`;

function createProgram(gl, vertex, fragment) {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    return program;
}

function tunnelGeometry() {
    const { length: l, radius: r } = TUNNEL;
    const floor = [];
    const frame = [];
    // Only the crossbars translate. The rails and end frames stay fixed.
    for (let i = -8; i < 8; i++) {
        const x = i * roadSpacing;
        floor.push(x, -r, -r, 0, x, -r, r, 0);
    }
    const crossbars = floor.length / 4;
    for (let i = -4; i <= 4; i++) {
        const z = i * r / 4;
        floor.push(-l, -r, z, 0, l, -r, z, 0);
    }
    for (const x of [-l, l]) {
        frame.push(x, -r, -r, 0, x, -r, r, 0);
        frame.push(x, -r, -r, 0, x, r, -r, 0, x, r, -r, 0, x, r, r, 0, x, r, r, 0, x, -r, r, 0);
    }
    frame.push(-l, r, -r, 0, l, r, -r, 0, -l, r, r, 0, l, r, r, 0);
    return { crossbars, floor: new Float32Array(floor), frame: new Float32Array(frame) };
}

function cameraMatrix(camera, aspect, tunnel, modelRadius, yOffset, halfSize, rotation) {
    const { azimuth, elevation, zoom } = camera;
    const sinA = Math.sin(azimuth), cosA = Math.cos(azimuth);
    const sinE = Math.sin(elevation), cosE = Math.cos(elevation);
    const eye = [sinA * cosE, sinE, cosA * cosE];
    const modelFit = 1.18 * modelRadius;
    const overview = Math.max(2.84, 5.12 / aspect);
    let fit = tunnel ? overview : Math.max(modelFit, modelFit / aspect);
    if (tunnel && yOffset !== 0) {
        // Frame the grounded car without changing its size on the flow grid.
        // Project the rotated bounding box onto the camera's vertical axis
        // so the car still fits when tipped upright or seen from above.
        let height = 0;
        for (let i = 0; i < 3; i++) {
            const j = 3 * i;
            height += halfSize[i] * Math.abs(cosE * rotation[j + 1]
                - sinE * (sinA * rotation[j] + cosA * rotation[j + 2]));
        }
        fit = Math.max(.69, 1.57 / aspect, 1.20 * height);
    }
    const halfY = fit / zoom;
    const halfX = halfY * aspect;
    // Pull back toward the tunnel center as the full test section comes into view.
    const focusY = tunnel ? yOffset * Math.max(0, 1 - (halfY / overview) ** 2.5) : 0;
    const projection = new Float32Array([
        cosA / halfX, -sinA * sinE / halfY, -eye[0] / 12, 0,
        0, cosE / halfY, -eye[1] / 12, 0,
        -sinA / halfX, -cosA * sinE / halfY, -eye[2] / 12, 0,
        0, -focusY * cosE / halfY, 0, 1
    ]);
    return { projection, eye, halfY };
}

// Mean density seen by a seed, relative to a uniform inlet. Concentrated
// seeds put more foreground strands in each pixel around the vehicle.
function inletDensity(inlets, axis) {
    const count = inlets.length / 4;
    if (count < 128) return 1;
    const bins = new Uint16Array(16);
    for (let i = axis; i < inlets.length; i += 4) {
        const bin = Math.floor((1 + inlets[i] / TUNNEL.radius) * bins.length / 2);
        bins[Math.max(0, Math.min(bins.length - 1, bin))]++;
    }
    const pairs = bins.reduce((sum, n) => sum + n * n, 0);
    return Math.max(1, bins.length * pairs / (count * count));
}

function retainVertices(flow, range, kept, pending) {
    if (range.count < 1) return 0;
    const { points, pressure } = flow;
    const first = range.first, last = first + range.count - 1;
    kept[first] = kept[last] = 1;
    if (first === last) return 1;
    pending[0] = first;
    pending[1] = last;
    let write = 2, count = 2;
    while (write) {
        const end = pending[--write], start = pending[--write];
        if (end - start <= 1) continue;
        const a = start * 4, b = end * 4;
        const x = points[a], y = points[a + 1], z = points[a + 2], time = points[a + 3];
        const dx = points[b] - x, dy = points[b + 1] - y, dz = points[b + 2] - z;
        const dt = points[b + 3] - time, dp = pressure[end] - pressure[start];
        const lengthSquared = dx * dx + dy * dy + dz * dz;
        let worst = 1, split = -1;
        for (let i = start + 1; i < end; i++) {
            const p = i * 4;
            const ux = points[p] - x, uy = points[p + 1] - y, uz = points[p + 2] - z;
            const fraction = lengthSquared > 0 ? Math.max(0, Math.min(1, (ux * dx + uy * dy + uz * dz) / lengthSquared)) : 0;
            const ex = ux - fraction * dx, ey = uy - fraction * dy, ez = uz - fraction * dz;
            const error = Math.max(
                (ex * ex + ey * ey + ez * ez) / (.0035 * .0035),
                Math.abs(points[p + 3] - time - fraction * dt) / .05,
                Math.abs(pressure[i] - pressure[start] - fraction * dp) / .008
            );
            if (error > worst) {
                worst = error;
                split = i;
            }
        }
        if (split < 0) continue;
        kept[split] = 1;
        count++;
        pending[write++] = start;
        pending[write++] = split;
        pending[write++] = split;
        pending[write++] = end;
    }
    return count;
}

function packStreamlines(flow, uintIndices) {
    // Preserve geometry, tracer travel time and pressure while dropping redundant draw vertices.
    const kept = new Uint8Array(flow.pressure.length);
    const longest = flow.ranges.reduce((max, range) => Math.max(max, range.count), 0);
    const pending = new Uint32Array(longest * 2);
    const strandSizes = flow.ranges.map(range => retainVertices(flow, range, kept, pending));
    const vertexCount = strandSizes.reduce((total, count) => total + count, 0);
    const vertices = new Float32Array(vertexCount * 5);
    const segmentCount = strandSizes.reduce((total, count) => total + Math.max(0, count - 1), 0);
    const wide = uintIndices && vertexCount > 65536;
    const indices = wide ? new Uint32Array(segmentCount * 2) : new Uint16Array(segmentCount * 2);
    const batches = [];
    let base = 0, cursor = 0, start = 0, vertex = 0;
    for (const [strand, { first, count }] of flow.ranges.entries()) {
        // Vary tracer phase across inlet seeds while keeping each line's travel time intact.
        const offset = (strand * .61803398875 % 1) * markerPeriod;
        if (!wide && vertex + strandSizes[strand] - base > 65536) {
            batches.push({ base, start, count: cursor - start });
            base = vertex;
            start = cursor;
        }
        for (let i = first; i < first + count; i++) {
            if (!kept[i]) continue;
            const source = i * 4, destination = vertex * 5;
            vertices[destination] = flow.points[source];
            vertices[destination + 1] = flow.points[source + 1];
            vertices[destination + 2] = flow.points[source + 2];
            vertices[destination + 3] = flow.points[source + 3] - offset;
            vertices[destination + 4] = flow.pressure[i];
            if (i > first) {
                indices[cursor++] = vertex - base - 1;
                indices[cursor++] = vertex - base;
            }
            vertex++;
        }
    }
    if (cursor > start) batches.push({ base, start, count: cursor - start });
    return { vertices, indices, batches, wide };
}

export class WindTunnelView {
    constructor(canvas) {
        this.canvas = canvas;
        const gl = canvas.getContext('webgl', { alpha: true, antialias: false });
        if (!gl) throw new Error('WebGL is unavailable.');
        this.gl = gl;
        this.meshProgram = createProgram(gl, meshVertex, meshFragment);
        this.lineProgram = createProgram(gl, lineVertex, lineFragment);
        this.meshPosition = gl.getAttribLocation(this.meshProgram, 'aPosition');
        this.meshNormal = gl.getAttribLocation(this.meshProgram, 'aNormal');
        this.meshWheel = gl.getAttribLocation(this.meshProgram, 'aWheel');
        this.wheelUniform = gl.getUniformLocation(this.meshProgram, 'uWheels[0]');
        this.wheelTransforms = new Float32Array(16);
        this.linePoint = gl.getAttribLocation(this.lineProgram, 'aPoint');
        this.linePressure = gl.getAttribLocation(this.lineProgram, 'aPressure');
        this.mesh = this.uniforms(this.meshProgram, ['uProjection', 'uRotation', 'uEye', 'uHeightOffset', 'uOpacity']);
        this.line = this.uniforms(this.lineProgram, ['uProjection', 'uColor', 'uPhase', 'uPulse', 'uSize', 'uDot', 'uPeak']);
        this.uintIndices = Boolean(gl.getExtension('OES_element_index_uint'));
        this.positionBuffer = gl.createBuffer();
        this.normalBuffer = gl.createBuffer();
        this.wheelBuffer = gl.createBuffer();
        this.flowBuffer = gl.createBuffer();
        this.flowIndexBuffer = gl.createBuffer();
        this.inletBuffer = gl.createBuffer();
        this.floorBuffer = gl.createBuffer();
        this.frameBuffer = gl.createBuffer();
        this.meshVertices = 0;
        this.modelRadius = 1;
        this.flowBatches = [];
        this.inlets = 0;
        this.displayLevel = 0;
        this.frameCountForDetail = 0;
        this.frameTimeForDetail = 0;
        const { floor, frame, crossbars } = tunnelGeometry();
        this.crossbars = crossbars;
        this.floorCount = floor.length / 4;
        this.frameCount = frame.length / 4;
        this.upload(this.floorBuffer, floor);
        this.upload(this.frameBuffer, frame);
        gl.clearColor(0, 0, 0, 0);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    uniforms(program, names) {
        return Object.fromEntries(names.map(name => [name, this.gl.getUniformLocation(program, name)]));
    }

    upload(buffer, data) {
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    }

    setMesh(mesh) {
        this.upload(this.positionBuffer, mesh.positions);
        this.upload(this.normalBuffer, mesh.normals);
        this.wheels = mesh.vertexWheel && mesh.wheels?.length === 4 ? mesh.wheels : null;
        if (this.wheels) this.upload(this.wheelBuffer, mesh.vertexWheel);
        this.meshVertices = mesh.positions.length / 3;
        this.modelRadius = mesh.radius;
        this.halfSize = mesh.halfSize;
    }

    setFlow(flow) {
        this.flowBatches = [];
        this.inlets = flow ? flow.inlets.length / 4 : 0;
        if (!this.inlets) return;
        this.inletDensityY = inletDensity(flow.inlets, 1);
        this.inletDensityZ = inletDensity(flow.inlets, 2);
        const gl = this.gl;
        const { vertices, indices, batches, wide } = packStreamlines(flow, this.uintIndices);
        this.flowBatches = batches;
        this.flowIndexSize = indices.BYTES_PER_ELEMENT;
        this.flowIndexType = wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
        this.upload(this.flowBuffer, vertices);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.flowIndexBuffer);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
        this.upload(this.inletBuffer, flow.inlets);
    }

    attribute(location, buffer, size, stride = 0, offset = 0) {
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
    }

    drawingRatio(tunnel, moving, zoom) {
        const ratio = Math.min(2, Math.max(window.devicePixelRatio || 1, !tunnel || this.inlets <= 128 ? 1.35 : 1));
        const dense = tunnel && this.inlets >= 512;
        const now = performance.now();
        const frameTime = now - this.previousDraw;
        if (!dense || !moving) {
            this.displayLevel = 0;
            this.frameCountForDetail = 0;
            this.frameTimeForDetail = 0;
        } else if (frameTime < 450) {
            this.frameCountForDetail++;
            this.frameTimeForDetail += frameTime;
            if (this.frameCountForDetail === 6) {
                const average = this.frameTimeForDetail / this.frameCountForDetail;
                if (average > 44) this.displayLevel = Math.min(displayScales.length - 1, this.displayLevel + 1);
                else if (average < 21) this.displayLevel = Math.max(0, this.displayLevel - 1);
                this.frameCountForDetail = 0;
                this.frameTimeForDetail = 0;
            }
        }
        this.previousDraw = now;
        // Give distant and paused views the full drawing resolution.
        return ratio * Math.max(displayScales[this.displayLevel], Math.min(1, .68 / zoom));
    }

    drawMesh(projection, eye, rotation, yOffset, opacity, roadTravel) {
        const gl = this.gl;
        gl.useProgram(this.meshProgram);
        gl.uniformMatrix4fv(this.mesh.uProjection, false, projection);
        gl.uniform3fv(this.mesh.uEye, eye);
        gl.uniformMatrix3fv(this.mesh.uRotation, false, rotation);
        gl.uniform1f(this.mesh.uHeightOffset, yOffset);
        gl.uniform1f(this.mesh.uOpacity, opacity);
        this.attribute(this.meshPosition, this.positionBuffer, 3);
        this.attribute(this.meshNormal, this.normalBuffer, 3);
        if (this.wheels && roadTravel) {
            for (let i = 0; i < this.wheels.length; i++) {
                const { x, y, radius } = this.wheels[i];
                // Positive rotation about +Z moves the tire contact along +X.
                const angle = roadTravel / radius;
                this.wheelTransforms[4 * i] = x;
                this.wheelTransforms[4 * i + 1] = y;
                this.wheelTransforms[4 * i + 2] = Math.cos(angle);
                this.wheelTransforms[4 * i + 3] = Math.sin(angle);
            }
            gl.uniform4fv(this.wheelUniform, this.wheelTransforms);
            this.attribute(this.meshWheel, this.wheelBuffer, 1);
        } else {
            gl.disableVertexAttribArray(this.meshWheel);
            gl.vertexAttrib1f(this.meshWheel, 0);
        }
        gl.drawArrays(gl.TRIANGLES, 0, this.meshVertices);
        gl.disableVertexAttribArray(this.meshPosition);
        gl.disableVertexAttribArray(this.meshNormal);
        gl.disableVertexAttribArray(this.meshWheel);
    }

    render(camera, { tunnel, rotation, phase, speed, moving, yOffset = 0, roadTravel = 0 }) {
        const { gl, canvas } = this;
        const ratio = this.drawingRatio(tunnel, moving, camera.zoom);
        const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
        const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        gl.viewport(0, 0, width, height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const { projection, eye, halfY } = cameraMatrix(camera, width / height, tunnel,
            this.modelRadius, yOffset, this.halfSize, rotation);
        const travel = tunnel && this.wheels ? roadTravel : 0;
        this.drawMesh(projection, eye, rotation, tunnel ? yOffset : 0, 1, travel);
        if (!tunnel) return;

        gl.useProgram(this.lineProgram);
        gl.depthMask(false);
        gl.uniform1f(this.line.uSize, 1);
        gl.uniform1f(this.line.uDot, 0);
        gl.uniform1f(this.line.uPulse, 0);
        gl.disableVertexAttribArray(this.linePressure);
        gl.vertexAttrib1f(this.linePressure, 0);
        gl.uniform4f(this.line.uColor, .54, .54, .54, .24);
        this.attribute(this.linePoint, this.floorBuffer, 4);
        const roadProjection = projection.slice();
        const shift = travel % roadSpacing;
        for (let i = 0; i < 3; i++) roadProjection[12 + i] += projection[i] * shift;
        gl.uniformMatrix4fv(this.line.uProjection, false, roadProjection);
        gl.drawArrays(gl.LINES, 0, this.crossbars);
        gl.uniformMatrix4fv(this.line.uProjection, false, projection);
        gl.drawArrays(gl.LINES, this.crossbars, this.floorCount - this.crossbars);
        gl.uniform4f(this.line.uColor, .59, .59, .59, .36);
        this.attribute(this.linePoint, this.frameBuffer, 4);
        gl.drawArrays(gl.LINES, 0, this.frameCount);

        if (this.flowBatches.length) {
            const density = Math.max(1, this.inlets / 28);
            // Use the projected tunnel height in drawing-buffer pixels. Pull back
            // the neutral layers as more paths share a pixel, preserving the peaks.
            const concentration = this.inletDensityY * (1 - eye[1] ** 2) + this.inletDensityZ * eye[1] ** 2;
            const overlap = Math.max(1, concentration * this.inlets * halfY / (height * TUNNEL.radius));
            const lineAlpha = Math.min(.48 / density ** .48, .14 / overlap ** .95 + .32 / density);
            const tracerAlpha = .96 / overlap ** .76;
            gl.uniform4f(this.line.uColor, .72, .72, .72, lineAlpha * (speed > 0 ? 1 : .45));
            gl.uniform1f(this.line.uPhase, phase);
            gl.uniform1f(this.line.uPulse, speed > 0 ? tracerAlpha : 0);
            gl.uniform1f(this.line.uPeak, .48 / overlap ** .84);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.flowIndexBuffer);
            for (const { base, start, count } of this.flowBatches) {
                this.attribute(this.linePoint, this.flowBuffer, 4, flowStride, base * flowStride);
                this.attribute(this.linePressure, this.flowBuffer, 1, flowStride, base * flowStride + 16);
                gl.drawElements(gl.LINES, count, this.flowIndexType, start * this.flowIndexSize);
            }
            gl.disableVertexAttribArray(this.linePressure);
            this.attribute(this.linePoint, this.inletBuffer, 4);
            gl.uniform1f(this.line.uPulse, 0);
            gl.uniform1f(this.line.uDot, 1);
            gl.uniform1f(this.line.uSize, Math.max(1.6, 4.3 / density ** .25) * ratio);
            gl.uniform4f(this.line.uColor, .89, .89, .89, (speed > 0 ? .92 : .49) / (density ** .45 * concentration));
            gl.drawArrays(gl.POINTS, 0, this.inlets);
            // Blend back just the visible mesh surface so foreground traces
            // cannot obscure the model as they pile up in the same pixels.
            if (overlap > 1) {
                gl.depthFunc(gl.EQUAL);
                this.drawMesh(projection, eye, rotation, yOffset, Math.min(.86, 1 - 1 / Math.sqrt(overlap)), travel);
                gl.depthFunc(gl.LESS);
            }
        }
        gl.disableVertexAttribArray(this.linePoint);
        gl.depthMask(true);
    }
}
