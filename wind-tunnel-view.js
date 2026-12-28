import { TUNNEL } from './wind-tunnel-flow.js?v=2';

const meshVertex = `
    attribute vec3 aPosition;
    attribute vec3 aNormal;
    uniform mat4 uProjection;
    uniform mat3 uRotation;
    varying vec3 vNormal;
    void main() {
        gl_Position = uProjection * vec4(uRotation * aPosition, 1.0);
        vNormal = uRotation * aNormal;
    }
`;
const meshFragment = `
    precision mediump float;
    uniform vec3 uEye;
    varying vec3 vNormal;
    void main() {
        vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 key = normalize(vec3(-0.52, 0.89, 0.48));
        vec3 rim = normalize(vec3(0.65, 0.38, -0.82));
        float diffuse = max(0.0, dot(n, key));
        float edge = max(0.0, dot(n, rim));
        float spec = pow(max(0.0, dot(n, normalize(uEye + key))), 32.0);
        float gray = 0.25 + 0.47 * diffuse + 0.20 * edge + 0.18 * spec;
        gl_FragColor = vec4(vec3(gray), 1.0);
    }
`;
const lineVertex = `
    attribute vec4 aPoint;
    attribute float aPressure;
    uniform mat4 uProjection;
    uniform float uSize;
    varying float vDistance;
    varying float vPressure;
    void main() {
        gl_Position = uProjection * vec4(aPoint.xyz, 1.0);
        gl_PointSize = uSize;
        vDistance = aPoint.w;
        vPressure = aPressure;
    }
`;
const lineFragment = `
    precision mediump float;
    uniform vec4 uColor;
    uniform float uPhase;
    uniform float uPulse;
    uniform float uDot;
    varying float vDistance;
    varying float vPressure;
    void main() {
        float phase = fract((vDistance - uPhase) / 2.35);
        float pulse = uPulse * smoothstep(0.02, 0.09, phase) * (1.0 - smoothstep(0.11, 0.16, phase));
        float alpha = uColor.a + (1.0 - uColor.a) * pulse;
        if (uDot > 0.5) {
            alpha *= 1.0 - smoothstep(0.26, 0.5, length(gl_PointCoord - vec2(0.5)));
        }
        vec3 green = vec3(0.32, 0.87, 0.57);
        vec3 yellow = vec3(1.0, 0.84, 0.30);
        vec3 red = vec3(1.0, 0.35, 0.31);
        vec3 indicator = mix(green, yellow, smoothstep(-0.50, 0.0, vPressure));
        indicator = mix(indicator, red, smoothstep(0.0, 0.60, vPressure));
        gl_FragColor = vec4(mix(uColor.rgb, indicator, pulse), alpha);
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
    for (let i = -8; i <= 8; i++) {
        const x = i * l / 8;
        floor.push(x, -r, -r, 0, x, -r, r, 0);
    }
    for (let i = -4; i <= 4; i++) {
        const z = i * r / 4;
        floor.push(-l, -r, z, 0, l, -r, z, 0);
    }
    for (const x of [-l, l]) {
        frame.push(x, -r, -r, 0, x, r, -r, 0, x, r, -r, 0, x, r, r, 0, x, r, r, 0, x, -r, r, 0);
    }
    frame.push(-l, r, -r, 0, l, r, -r, 0, -l, r, r, 0, l, r, r, 0);
    return { floor: new Float32Array(floor), frame: new Float32Array(frame) };
}

function cameraMatrix(camera, aspect, tunnel, modelRadius) {
    const { azimuth, elevation, zoom } = camera;
    const sinA = Math.sin(azimuth), cosA = Math.cos(azimuth);
    const sinE = Math.sin(elevation), cosE = Math.cos(elevation);
    const eye = [sinA * cosE, sinE, cosA * cosE];
    const modelFit = 1.18 * modelRadius;
    const halfY = (tunnel ? Math.max(2.84, 5.12 / aspect) : Math.max(modelFit, modelFit / aspect)) / zoom;
    const halfX = halfY * aspect;
    const projection = new Float32Array([
        cosA / halfX, -sinA * sinE / halfY, -eye[0] / 12, 0,
        0, cosE / halfY, -eye[1] / 12, 0,
        -sinA / halfX, -cosA * sinE / halfY, -eye[2] / 12, 0,
        0, 0, 0, 1
    ]);
    return { projection, eye };
}

export class WindTunnelView {
    constructor(canvas) {
        this.canvas = canvas;
        const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
        if (!gl) throw new Error('WebGL is unavailable.');
        this.gl = gl;
        this.meshProgram = createProgram(gl, meshVertex, meshFragment);
        this.lineProgram = createProgram(gl, lineVertex, lineFragment);
        this.meshPosition = gl.getAttribLocation(this.meshProgram, 'aPosition');
        this.meshNormal = gl.getAttribLocation(this.meshProgram, 'aNormal');
        this.linePoint = gl.getAttribLocation(this.lineProgram, 'aPoint');
        this.linePressure = gl.getAttribLocation(this.lineProgram, 'aPressure');
        this.mesh = this.uniforms(this.meshProgram, ['uProjection', 'uRotation', 'uEye']);
        this.line = this.uniforms(this.lineProgram, ['uProjection', 'uColor', 'uPhase', 'uPulse', 'uSize', 'uDot']);
        this.positionBuffer = gl.createBuffer();
        this.normalBuffer = gl.createBuffer();
        this.flowBuffer = gl.createBuffer();
        this.pressureBuffer = gl.createBuffer();
        this.inletBuffer = gl.createBuffer();
        this.floorBuffer = gl.createBuffer();
        this.frameBuffer = gl.createBuffer();
        this.meshVertices = 0;
        this.modelRadius = 1;
        this.ranges = [];
        this.inlets = 0;
        const { floor, frame } = tunnelGeometry();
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
        this.meshVertices = mesh.positions.length / 3;
        this.modelRadius = mesh.radius;
    }

    setFlow(flow) {
        this.ranges = flow?.ranges ?? [];
        this.inlets = flow ? flow.inlets.length / 4 : 0;
        if (!flow) return;
        this.upload(this.flowBuffer, flow.points);
        this.upload(this.pressureBuffer, flow.pressure);
        this.upload(this.inletBuffer, flow.inlets);
    }

    attribute(location, buffer, size) {
        const gl = this.gl;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    }

    render(camera, { tunnel, rotation, phase, speed }) {
        const { gl, canvas } = this;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
        const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        gl.viewport(0, 0, width, height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const { projection, eye } = cameraMatrix(camera, width / height, tunnel, this.modelRadius);

        gl.useProgram(this.meshProgram);
        gl.uniformMatrix4fv(this.mesh.uProjection, false, projection);
        gl.uniform3fv(this.mesh.uEye, eye);
        gl.uniformMatrix3fv(this.mesh.uRotation, false, rotation);
        this.attribute(this.meshPosition, this.positionBuffer, 3);
        this.attribute(this.meshNormal, this.normalBuffer, 3);
        gl.depthMask(true);
        gl.drawArrays(gl.TRIANGLES, 0, this.meshVertices);
        gl.disableVertexAttribArray(this.meshPosition);
        gl.disableVertexAttribArray(this.meshNormal);
        if (!tunnel) return;

        gl.useProgram(this.lineProgram);
        gl.depthMask(false);
        gl.uniformMatrix4fv(this.line.uProjection, false, projection);
        gl.uniform1f(this.line.uSize, 1);
        gl.uniform1f(this.line.uDot, 0);
        gl.uniform1f(this.line.uPulse, 0);
        gl.disableVertexAttribArray(this.linePressure);
        gl.vertexAttrib1f(this.linePressure, 0);
        gl.uniform4f(this.line.uColor, .54, .54, .54, .24);
        this.attribute(this.linePoint, this.floorBuffer, 4);
        gl.drawArrays(gl.LINES, 0, this.floorCount);
        gl.uniform4f(this.line.uColor, .59, .59, .59, .36);
        this.attribute(this.linePoint, this.frameBuffer, 4);
        gl.drawArrays(gl.LINES, 0, this.frameCount);

        if (this.ranges.length) {
            this.attribute(this.linePoint, this.flowBuffer, 4);
            this.attribute(this.linePressure, this.pressureBuffer, 1);
            gl.uniform1f(this.line.uPulse, speed > 0 ? 1 : 0);
            for (const [index, range] of this.ranges.entries()) {
                const shade = .67 + (index % 5) * .034;
                gl.uniform4f(this.line.uColor, shade, shade, shade, speed > 0 ? .63 : .28);
                gl.uniform1f(this.line.uPhase, phase + index * .29);
                gl.drawArrays(gl.LINE_STRIP, range.first, range.count);
            }
            gl.disableVertexAttribArray(this.linePressure);
            this.attribute(this.linePoint, this.inletBuffer, 4);
            gl.uniform1f(this.line.uPulse, 0);
            gl.uniform1f(this.line.uDot, 1);
            gl.uniform1f(this.line.uSize, 4.3 * ratio);
            gl.uniform4f(this.line.uColor, .89, .89, .89, speed > 0 ? .92 : .49);
            gl.drawArrays(gl.POINTS, 0, this.inlets);
        }
        gl.disableVertexAttribArray(this.linePoint);
        gl.depthMask(true);
    }
}
