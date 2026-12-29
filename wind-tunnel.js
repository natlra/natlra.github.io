import { loadMesh } from './wind-tunnel-mesh.js?v=5';
import { STREAMLINES, TUNNEL, VISCOSITY, modelRotation } from './wind-tunnel-flow.js?v=4';
import { WindTunnelView } from './wind-tunnel-view.js?v=4';

const byId = id => document.getElementById(id);
const canvas = byId('tunnel-canvas');
const state = byId('flow-state');
const message = byId('viewport-message');
const fileInput = byId('model-file');
const speedInput = byId('wind-speed');
const viscosityInput = byId('viscosity');
const fluidButtons = [byId('water'), byId('air')];
const countInput = byId('streamline-count');
const rotationInputs = ['rotation-x', 'rotation-y', 'rotation-z'].map(byId);
const rotationSliders = ['rotation-x-slider', 'rotation-y-slider', 'rotation-z-slider'].map(byId);
const pauseButton = byId('pause-flow');
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const number = new Intl.NumberFormat();
const defaultCamera = { azimuth: .22, elevation: .29, zoom: 1 };
const camera = { ...defaultCamera };
const pointers = new Map();
const angles = [0, 0, 0];

let mesh;
let sampleMesh;
let tunnel = true;
let rotation = modelRotation(...angles);
let yOffset = 0;
let geometryRevision = 0;
let paused = motionPreference.matches;
let phase = 0;
let flow;
let view;
let frame = 0;
let finalFrame = false;
let lastTime = 0;
let stageVisible = true;
let loadId = 0;
let flowId = 0;
let busy = false;
let flowFrame = 0;
let pending;
let worker;
let workerMesh;
let flowError = '';

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function scheduleDraw() {
    finalFrame = false;
    if (!frame && view && stageVisible && !document.hidden) frame = requestAnimationFrame(draw);
}

function draw(time) {
    frame = 0;
    if (!view || !mesh || !stageVisible || document.hidden) return;
    const speed = speedInput.valueAsNumber;
    const moving = tunnel && flow && !paused && speed > 0;
    if (moving && lastTime) phase = (phase + Math.min(.15, (time - lastTime) / 1000) * speed * .17) % 2.35;
    lastTime = moving ? time : 0;
    view.render(camera, { tunnel, rotation, yOffset, phase, speed, moving });
    if (moving) scheduleDraw();
    else if (!finalFrame) {
        // WebKit can present the previous WebGL buffer when animation stops.
        // Present the settled view once more, including in reduced-motion mode.
        finalFrame = true;
        frame = requestAnimationFrame(draw);
    }
}

function updateState() {
    state.hidden = !tunnel || !view || !mesh;
    byId('flow-legend').hidden = !tunnel || !view || !flow;
    byId('pressure-legend').hidden = !tunnel || !view || !flow;
    if (flow) byId('stream-count').textContent = `${number.format(flow.ranges.length)} streamlines`;
    let text = '';
    if (flowError) text = flowError;
    else if (!speedInput.valueAsNumber) text = 'No flow';
    else if (!flow || pending || busy) text = 'Solving flow…';
    else if (paused) text = 'Paused';
    if (state.textContent !== text) state.textContent = text;
    pauseButton.textContent = paused ? 'Resume flow' : 'Pause flow';
    pauseButton.disabled = !view || !flow || Boolean(flowError);
}

function startView() {
    try {
        view = new WindTunnelView(canvas);
        if (mesh) view.setMesh(mesh);
        view.setFlow(flow);
        message.hidden = true;
    } catch {
        view = null;
        message.hidden = false;
        message.textContent = 'Enable WebGL in your browser to view the 3D model.';
    }
    for (const control of [byId('reset-view'), byId('reset-rotation'), speedInput, viscosityInput, ...fluidButtons, countInput, ...rotationInputs, ...rotationSliders]) control.disabled = !view;
    canvas.tabIndex = view ? 0 : -1;
    updateState();
    scheduleDraw();
}

function floorOffset() {
    if (!mesh || mesh !== sampleMesh) return 0;
    let bottom = Infinity;
    const xyz = mesh.positions;
    for (let i = 0; i < xyz.length; i += 3) {
        bottom = Math.min(bottom, rotation[1] * xyz[i] + rotation[4] * xyz[i + 1] + rotation[7] * xyz[i + 2]);
    }
    return -TUNNEL.radius + .02 - bottom;
}

function requestFlow(clear = false) {
    if (clear) {
        geometryRevision++;
        yOffset = floorOffset();
    }
    const speed = speedInput.valueAsNumber;
    if (clear || !speed) {
        flow = null;
        view?.setFlow(null);
        phase = 0;
        flowId++;
        pending = null;
    }
    flowError = '';
    if (tunnel && view && mesh && speed) {
        pending = {
            id: ++flowId,
            geometryRevision,
            rotation,
            yOffset,
            speed,
            viscosity: viscosityInput.valueAsNumber,
            count: countInput.valueAsNumber
        };
        queueFlow();
    }
    updateState();
    scheduleDraw();
}

function queueFlow() {
    if (!flowFrame && !busy && pending) flowFrame = requestAnimationFrame(sendFlow);
}

function workerFailed() {
    worker?.terminate();
    worker = null;
    workerMesh = null;
    pending = null;
    busy = false;
    flowError = 'Flow unavailable';
    updateState();
}

function sendFlow() {
    flowFrame = 0;
    if (!pending || !view) return;
    try {
        if (!worker) {
            worker = new Worker(new URL('./wind-tunnel-worker.js?v=4', import.meta.url), { type: 'module' });
            worker.addEventListener('error', workerFailed);
            worker.addEventListener('message', ({ data }) => {
                busy = false;
                if (data.id === flowId) {
                    if (data.error) {
                        flowError = 'Flow unavailable';
                    } else {
                        flow = data.flow;
                        view?.setFlow(flow);
                    }
                    scheduleDraw();
                }
                updateState();
                queueFlow();
            });
        }
        const positions = mesh !== workerMesh ? mesh.positions : null;
        worker.postMessage({ ...pending, positions });
        workerMesh = mesh;
        pending = null;
        busy = true;
    } catch {
        workerFailed();
    }
}

function syncSliders() {
    const speed = speedInput.valueAsNumber;
    const viscosity = viscosityInput.valueAsNumber;
    const fluid = viscosity === VISCOSITY.air ? 'Air' : viscosity === VISCOSITY.water ? 'Water' : '';
    for (const button of fluidButtons) button.setAttribute('aria-pressed', String(viscosity === VISCOSITY[button.id]));
    byId('speed-value').value = `${speed} m/s`;
    byId('viscosity-value').value = `${fluid ? fluid + ' · ' : ''}${viscosity} mm²/s`;
    byId('streamline-value').value = number.format(countInput.valueAsNumber);
    countInput.setAttribute('aria-valuetext', `${number.format(countInput.valueAsNumber)} streamlines`);
    speedInput.setAttribute('aria-valuetext', `${speed} meters per second`);
    viscosityInput.setAttribute('aria-valuetext', `${fluid ? fluid + ', ' : ''}${viscosity} square millimeters per second`);
    byId('fluid-flow').textContent = fluid === 'Air' ? 'airflow' : 'flow';
}

function resetView() {
    Object.assign(camera, defaultCamera);
    scheduleDraw();
}

function syncRotation(axis, preserveNumber = false) {
    const value = String(angles[axis]);
    if (!preserveNumber) rotationInputs[axis].value = value;
    rotationSliders[axis].value = value;
    rotationSliders[axis].setAttribute('aria-valuetext', `${value} degrees`);
}

function resetRotation() {
    angles.fill(0);
    for (const [axis] of rotationInputs.entries()) syncRotation(axis);
    rotation = modelRotation(...angles);
}

function setMesh(next, sample) {
    mesh = next;
    resetRotation();
    byId('model-name').textContent = mesh.name;
    byId('model-details').textContent = `${mesh.format} · ${number.format(mesh.triangles)} triangles`;
    byId('load-sample').hidden = sample;
    view?.setMesh(mesh);
    resetView();
    requestFlow(true);
}

function fileStatus(text = '') {
    const status = byId('file-status');
    status.hidden = !text;
    status.textContent = text;
}

async function openModel(name, readModel, sample = false) {
    const id = ++loadId;
    fileStatus(`Opening ${name}…`);
    try {
        const next = await readModel();
        if (id !== loadId) return;
        setMesh(next, sample);
        fileStatus();
    } catch (error) {
        if (id !== loadId) return;
        if (sample) byId('load-sample').hidden = false;
        fileStatus(error.message || 'The model could not be opened.');
    }
}

function openFile(file) {
    if (file) void openModel(file.name, () => loadMesh(file));
}

function openSample() {
    return openModel('Infiniti G35', async () => {
        if (!sampleMesh) {
            const response = await fetch(new URL('./infiniti-g35.stl', import.meta.url));
            if (!response.ok) throw new Error('The Infiniti G35 sample could not be loaded.');
            const model = await loadMesh(new File([await response.blob()], 'Infiniti G35.stl'));
            sampleMesh = { ...model, name: 'Infiniti G35', format: 'Built-in STL sample' };
        }
        return sampleMesh;
    }, true);
}

function setMode(next) {
    if (next === tunnel) return;
    tunnel = next;
    byId('wind-mode').setAttribute('aria-pressed', String(tunnel));
    byId('model-mode').setAttribute('aria-pressed', String(!tunnel));
    byId('flow-panel').hidden = !tunnel;
    byId('flow-disclosure').hidden = !tunnel;
    updateState();
    if (tunnel && (!flow || flowError)) requestFlow();
    scheduleDraw();
}

function zoom(factor) {
    camera.zoom = clamp(camera.zoom * factor, .48, 6);
    scheduleDraw();
}

function orbit(dx, dy) {
    camera.azimuth = (camera.azimuth - dx) % (Math.PI * 2);
    camera.elevation = clamp(camera.elevation + dy, -1.45, 1.45);
    scheduleDraw();
}

canvas.addEventListener('pointerdown', event => {
    if (!view || (event.pointerType === 'mouse' && event.button !== 0) || pointers.size >= 2) return;
    canvas.focus({ preventScroll: true });
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add('is-orbiting');
});
canvas.addEventListener('pointermove', event => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const after = [event.clientX, event.clientY];
    pointers.set(event.pointerId, after);
    if (pointers.size === 2) {
        const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)[1];
        const previousGap = Math.hypot(before[0] - other[0], before[1] - other[1]);
        const gap = Math.hypot(after[0] - other[0], after[1] - other[1]);
        if (previousGap > 6) zoom(gap / previousGap);
    } else {
        orbit((after[0] - before[0]) * .009, (after[1] - before[1]) * .009);
    }
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => {
        pointers.delete(event.pointerId);
        if (!pointers.size) canvas.classList.remove('is-orbiting');
    });
}
canvas.addEventListener('wheel', event => {
    if (!view) return;
    event.preventDefault();
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
    zoom(Math.exp(clamp(-event.deltaY * units * .0015, -.55, .55)));
}, { passive: false });
canvas.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
    case 'ArrowLeft': orbit(-.13, 0); break;
    case 'ArrowRight': orbit(.13, 0); break;
    case 'ArrowUp': orbit(0, -.13); break;
    case 'ArrowDown': orbit(0, .13); break;
    case '+': case '=': zoom(1.13); break;
    case '-': case '−': zoom(1 / 1.13); break;
    case 'Home': resetView(); break;
    default: return;
    }
    event.preventDefault();
});
canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    view = null;
    message.hidden = false;
    message.textContent = 'The 3D viewport paused while WebGL reconnects.';
    updateState();
});
canvas.addEventListener('webglcontextrestored', () => {
    startView();
    if (!flow) requestFlow();
});

byId('open-model').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
    openFile(fileInput.files[0]);
    fileInput.value = '';
});
const dropTargets = [byId('model-drop'), byId('viewport')];
for (const target of dropTargets) {
    target.addEventListener('dragover', event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        target.classList.add('is-drop-target');
    });
    target.addEventListener('dragleave', event => {
        if (!target.contains(event.relatedTarget)) target.classList.remove('is-drop-target');
    });
    target.addEventListener('drop', event => {
        event.preventDefault();
        target.classList.remove('is-drop-target');
        openFile(event.dataTransfer.files[0]);
    });
}
// Prevent the browser from navigating away if a file misses the drop targets.
for (const type of ['dragover', 'drop']) {
    window.addEventListener(type, event => {
        if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    });
}
byId('load-sample').addEventListener('click', openSample);
for (const [axis, input] of rotationInputs.entries()) {
    const slider = rotationSliders[axis];
    function setAngle(control) {
        const value = control.valueAsNumber;
        if (!Number.isFinite(value) || control.validity.rangeOverflow || control.validity.rangeUnderflow || angles[axis] === value) return;
        angles[axis] = value;
        syncRotation(axis, control === input);
        rotation = modelRotation(...angles);
        requestFlow(true);
    }
    input.addEventListener('input', () => setAngle(input));
    slider.addEventListener('input', () => setAngle(slider));
    input.addEventListener('change', () => syncRotation(axis));
}
byId('reset-rotation').addEventListener('click', () => {
    resetRotation();
    requestFlow(true);
});
byId('reset-view').addEventListener('click', resetView);
byId('wind-mode').addEventListener('click', () => setMode(true));
byId('model-mode').addEventListener('click', () => setMode(false));
for (const button of fluidButtons) {
    button.addEventListener('click', () => {
        if (viscosityInput.valueAsNumber === VISCOSITY[button.id]) return;
        viscosityInput.valueAsNumber = VISCOSITY[button.id];
        syncSliders();
        requestFlow();
    });
}
for (const slider of [speedInput, viscosityInput, countInput]) {
    slider.addEventListener('input', () => {
        syncSliders();
        requestFlow();
    });
}
pauseButton.addEventListener('click', () => {
    paused = !paused;
    lastTime = 0;
    updateState();
    scheduleDraw();
});
motionPreference.addEventListener('change', event => {
    paused = event.matches;
    updateState();
    scheduleDraw();
});
document.addEventListener('visibilitychange', () => {
    lastTime = 0;
    scheduleDraw();
});
new ResizeObserver(scheduleDraw).observe(canvas);
new IntersectionObserver(([entry]) => {
    stageVisible = entry.isIntersecting;
    lastTime = 0;
    scheduleDraw();
}).observe(canvas);

viscosityInput.min = String(VISCOSITY.water);
viscosityInput.max = String(VISCOSITY.air);
viscosityInput.value = String(VISCOSITY.air);
countInput.min = String(STREAMLINES.min);
countInput.max = String(STREAMLINES.max);
countInput.value = String(STREAMLINES.initial);
byId('streamline-min').textContent = number.format(STREAMLINES.min);
byId('streamline-max').textContent = number.format(STREAMLINES.max);
syncSliders();
startView();
void openSample();
