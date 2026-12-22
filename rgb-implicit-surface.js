// Extract a triangle mesh from x^3 + y^3 + z^3 - x - y - z = 0.
function buildCubicSurface(radius, divisions) {
    const coordinates = Array.from({ length: divisions + 1 }, (_, index) =>
        radius * (2 * index / divisions - 1));
    const field = coordinates.map(value => value * value * value - value);
    const minDistanceSquared = coordinates.slice(0, -1).map((value, index) => {
        const next = coordinates[index + 1];
        return value <= 0 && next >= 0 ? 0 : Math.min(value * value, next * next);
    });
    const radiusSquared = radius * radius;
    // The six tetrahedra share a body diagonal, with matching diagonals on neighboring cells.
    const tetrahedra = [
        [0, 1, 3, 7], [0, 3, 2, 7], [0, 2, 6, 7],
        [0, 6, 4, 7], [0, 4, 5, 7], [0, 5, 1, 7]
    ];
    const triangles = [];

    function intersection(a, b) {
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const dz = b[2] - a[2];
        let t = a[3] / (a[3] - b[3]);
        // Refine the linear intersection on the actual cubic field.
        for (let iteration = 0; iteration < 2; iteration++) {
            const x = a[0] + t * dx;
            const y = a[1] + t * dy;
            const z = a[2] + t * dz;
            const value = x * x * x + y * y * y + z * z * z - x - y - z;
            const slope = (3 * x * x - 1) * dx + (3 * y * y - 1) * dy + (3 * z * z - 1) * dz;
            const next = t - value / slope;
            if (!Number.isFinite(next) || next < 0 || next > 1) break;
            t = next;
        }
        return [a[0] + t * dx, a[1] + t * dy, a[2] + t * dz];
    }

    function triangulate(points) {
        const inside = points.filter(point => point[3] <= 0);
        const outside = points.filter(point => point[3] > 0);
        if (inside.length === 1) {
            triangles.push(...intersection(inside[0], outside[0]),
                ...intersection(inside[0], outside[1]), ...intersection(inside[0], outside[2]));
        } else if (outside.length === 1) {
            triangles.push(...intersection(outside[0], inside[0]),
                ...intersection(outside[0], inside[1]), ...intersection(outside[0], inside[2]));
        } else if (inside.length === 2 && outside.length === 2) {
            const a = intersection(inside[0], outside[0]);
            const b = intersection(inside[0], outside[1]);
            const c = intersection(inside[1], outside[0]);
            const d = intersection(inside[1], outside[1]);
            triangles.push(...a, ...b, ...c, ...b, ...d, ...c);
        }
    }

    for (let z = 0; z < divisions; z++) {
        for (let y = 0; y < divisions; y++) {
            const minYZDistance = minDistanceSquared[y] + minDistanceSquared[z];
            if (minYZDistance > radiusSquared) continue;
            const yzMin = Math.min(field[y], field[y + 1]) + Math.min(field[z], field[z + 1]);
            const yzMax = Math.max(field[y], field[y + 1]) + Math.max(field[z], field[z + 1]);
            for (let x = 0; x < divisions; x++) {
                if (minYZDistance + minDistanceSquared[x] > radiusSquared ||
                    yzMin + Math.min(field[x], field[x + 1]) > 0 ||
                    yzMax + Math.max(field[x], field[x + 1]) <= 0) continue;

                const corners = Array.from({ length: 8 }, (_, index) => {
                    const i = x + (index & 1);
                    const j = y + ((index >> 1) & 1);
                    const k = z + (index >> 2);
                    return [coordinates[i], coordinates[j], coordinates[k], field[i] + field[j] + field[k]];
                });
                for (const tetrahedron of tetrahedra) {
                    triangulate(tetrahedron.map(index => corners[index]));
                }
            }
        }
    }
    return new Float32Array(triangles);
}

function createCubicSurfaceViewer() {
    const canvas = document.getElementById("surface-canvas");
    const fallback = document.getElementById("surface-fallback");
    const frame = document.getElementById("surface-image");
    const controls = document.getElementById("surface-controls");
    const unavailable = document.getElementById("surface-unavailable");
    const yawInput = document.getElementById("surface-yaw");
    const pitchInput = document.getElementById("surface-pitch");
    const yawValue = document.getElementById("surface-yaw-value");
    const pitchValue = document.getElementById("surface-pitch-value");
    const reset = document.getElementById("surface-reset");
    const radius = 1.65;
    const initialYaw = Number(yawInput.defaultValue);
    const initialPitch = Number(pitchInput.defaultValue);
    let yaw = initialYaw;
    let pitch = initialPitch;
    let color = [0.35, 1, 0.56];
    let drag = null;
    let drawRequest = null;

    const gl = canvas.getContext("webgl", { alpha: true, antialias: true, depth: true });

    function setAvailable(available) {
        frame.classList.toggle("is-interactive", available);
        canvas.hidden = !available;
        fallback.hidden = available;
        controls.hidden = !available;
        unavailable.hidden = available;
    }

    if (!gl) {
        setAvailable(false);
        return null;
    }

    const vertices = buildCubicSurface(radius, 64);
    const vertexShaderSource = `
        attribute vec3 aPosition;
        uniform mediump mat3 uRotation;
        uniform vec2 uScale;
        uniform mediump float uRadius;
        varying mediump vec3 vPosition;
        void main() {
            vPosition = aPosition;
            vec3 rotated = uRotation * aPosition;
            gl_Position = vec4(rotated.xy * uScale, -rotated.z / (2.0 * uRadius), 1.0);
        }
    `;
    const fragmentShaderSource = `
        #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
        #else
        precision mediump float;
        #endif
        uniform mediump mat3 uRotation;
        uniform vec3 uColor;
        uniform mediump float uRadius;
        varying mediump vec3 vPosition;
        void main() {
            // The cubic is unbounded. Clip the view to a finite sphere without capping it.
            if (dot(vPosition, vPosition) > uRadius * uRadius) discard;
            vec3 gradient = 3.0 * vPosition * vPosition - vec3(1.0);
            vec3 normal = normalize(uRotation * gradient);
            if (normal.z < 0.0) normal = -normal;

            vec3 light = normalize(vec3(-0.45, 0.7, 1.0));
            vec3 fill = normalize(vec3(0.8, -0.4, 0.65));
            float diffuse = 0.25 + 0.67 * max(dot(normal, light), 0.0)
                                 + 0.10 * max(dot(normal, fill), 0.0);
            vec3 halfway = normalize(light + vec3(0.0, 0.0, 1.0));
            float shine = pow(max(dot(normal, halfway), 0.0), 28.0);
            float rim = pow(1.0 - max(normal.z, 0.0), 2.0);
            float depth = 0.90 + 0.10 * (uRotation * vPosition).z / uRadius;
            vec3 tint = max(uColor, vec3(0.055));
            gl_FragColor = vec4(tint * diffuse * depth + vec3(0.15 * shine + 0.055 * rim), 1.0);
        }
    `;
    let program;
    let uniforms;

    function compileShader(type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            const message = gl.getShaderInfoLog(shader);
            gl.deleteShader(shader);
            throw new Error(message);
        }
        return shader;
    }

    function initializeGraphics() {
        const vertexShader = compileShader(gl.VERTEX_SHADER, vertexShaderSource);
        const fragmentShader = compileShader(gl.FRAGMENT_SHADER, fragmentShaderSource);
        program = gl.createProgram();
        gl.attachShader(program, vertexShader);
        gl.attachShader(program, fragmentShader);
        gl.linkProgram(program);
        gl.deleteShader(vertexShader);
        gl.deleteShader(fragmentShader);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(program));
        }

        gl.useProgram(program);
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
        const position = gl.getAttribLocation(program, "aPosition");
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0);
        uniforms = {
            rotation: gl.getUniformLocation(program, "uRotation"),
            scale: gl.getUniformLocation(program, "uScale"),
            color: gl.getUniformLocation(program, "uColor"),
            radius: gl.getUniformLocation(program, "uRadius")
        };
        gl.enable(gl.DEPTH_TEST);
        gl.clearColor(0, 0, 0, 0);
        setAvailable(true);
    }

    function draw() {
        drawRequest = null;
        if (canvas.hidden || gl.isContextLost()) return;
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
        const width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
        const height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        const y = yaw * Math.PI / 180;
        const p = pitch * Math.PI / 180;
        const cy = Math.cos(y), sy = Math.sin(y);
        const cp = Math.cos(p), sp = Math.sin(p);
        // Apply the horizontal rotation, followed by the screen-space tilt.
        const rotation = [cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy];
        const scale = 0.89 / radius;
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(program);
        gl.uniformMatrix3fv(uniforms.rotation, false, rotation);
        gl.uniform2f(uniforms.scale, scale * Math.min(1, height / width), scale * Math.min(1, width / height));
        gl.uniform1f(uniforms.radius, radius);
        gl.uniform3fv(uniforms.color, color);
        gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 3);
    }

    function requestDraw() {
        if (drawRequest === null) drawRequest = requestAnimationFrame(draw);
    }

    function setAngles(nextYaw, nextPitch) {
        yaw = nextYaw > 180 || nextYaw < -180 ? ((nextYaw + 180) % 360 + 360) % 360 - 180 : nextYaw;
        pitch = Math.max(-90, Math.min(90, nextPitch));
        yawInput.value = Math.round(yaw);
        pitchInput.value = Math.round(pitch);
        yawValue.textContent = yawInput.value + "°";
        pitchValue.textContent = pitchInput.value + "°";
        requestDraw();
    }

    function resetAngles() {
        setAngles(initialYaw, initialPitch);
    }

    try {
        initializeGraphics();
    } catch (error) {
        console.warn("Cubic surface preview:", error);
        setAvailable(false);
        return null;
    }

    canvas.addEventListener("pointerdown", event => {
        if (!event.isPrimary || event.button !== 0) return;
        canvas.setPointerCapture(event.pointerId);
        canvas.focus({ preventScroll: true });
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
        canvas.classList.add("dragging");
    });
    canvas.addEventListener("pointermove", event => {
        if (!drag || drag.id !== event.pointerId) return;
        const degreesPerPixel = 180 / Math.max(240, canvas.clientWidth);
        setAngles(yaw + (event.clientX - drag.x) * degreesPerPixel,
            pitch + (event.clientY - drag.y) * degreesPerPixel);
        drag.x = event.clientX;
        drag.y = event.clientY;
    });
    function endDrag(event) {
        if (!drag || drag.id !== event.pointerId) return;
        drag = null;
        canvas.classList.remove("dragging");
    }
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
    canvas.addEventListener("lostpointercapture", endDrag);
    canvas.addEventListener("keydown", event => {
        const directions = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, -5], ArrowDown: [0, 5] };
        if (event.key === "Home") {
            event.preventDefault();
            resetAngles();
        } else if (directions[event.key]) {
            event.preventDefault();
            const [dyaw, dpitch] = directions[event.key];
            setAngles(yaw + dyaw, pitch + dpitch);
        }
    });
    yawInput.addEventListener("input", () => setAngles(yawInput.valueAsNumber, pitch));
    pitchInput.addEventListener("input", () => setAngles(yaw, pitchInput.valueAsNumber));
    reset.addEventListener("click", resetAngles);
    canvas.addEventListener("webglcontextlost", event => {
        event.preventDefault();
        setAvailable(false);
    });
    canvas.addEventListener("webglcontextrestored", () => {
        try {
            initializeGraphics();
            requestDraw();
        } catch (error) {
            console.warn("Cubic surface preview:", error);
            setAvailable(false);
        }
    });
    if (typeof ResizeObserver === "function") new ResizeObserver(requestDraw).observe(frame);
    window.addEventListener("resize", requestDraw);
    resetAngles();

    return {
        setColor(channels) {
            color = channels.map(channel => channel / 255);
            requestDraw();
        }
    };
}
