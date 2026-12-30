import { loadMesh } from './wind-tunnel-mesh.js?v=7';
import { STREAMLINES, TUNNEL, metersPerSecond, modelRotation } from './wind-tunnel-flow.js?v=9';
import { WindTunnelView } from './wind-tunnel-view.js?v=9';
import { detectWheels } from './wind-tunnel-wheels.js?v=1';

const byId = id => document.getElementById(id);
const canvas = byId('tunnel-canvas');
const state = byId('flow-state');
const progress = byId('solve-progress');
const message = byId('viewport-message');
const fileInput = byId('model-file');
const speedInput = byId('wind-speed');
const countInput = byId('streamline-count');
const rotationInputs = ['rotation-x', 'rotation-y', 'rotation-z'].map(byId);
const rotationSliders = ['rotation-x-slider', 'rotation-y-slider', 'rotation-z-slider'].map(byId);
const pauseButton = byId('pause-flow');
const roadToggle = byId('rolling-road');
const turbulenceToggle = byId('turbulence');
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const stackedLayout = matchMedia('(max-width: 760px)');
const number = new Intl.NumberFormat();
const defaultCamera = { azimuth: .22, elevation: .29, zoom: 1 };
const camera = { ...defaultCamera };
const pointers = new Map();
const angles = [0, 0, 0];

let mesh;
let sampleMesh;
let tunnel = true;
let speed;
let rotation = modelRotation(...angles);
let yOffset = 0;
let geometryRevision = 0;
let paused = motionPreference.matches;
let phase = 0;
let roadTravel = 0;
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
let solveTimer = 0;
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
    const moving = tunnel && speed > 0 && flow && !paused;
    // Slow the animation to keep individual tracers visible at full density.
    if (moving && lastTime) {
        const distance = Math.min(.15, (time - lastTime) / 1000) * speed * .045;
        phase = (phase + distance) % 2.35;
        if (roadToggle.checked && !roadToggle.disabled) roadTravel += distance;
    }
    lastTime = moving ? time : 0;
    view.render(camera, { tunnel, rotation, yOffset, phase, speed, moving, roadTravel });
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
    progress.hidden = state.hidden || Boolean(flow?.results || flowError);
    const hasFlow = speed > 0 && !!flow;
    byId('flow-legend').hidden = !tunnel || !view || !hasFlow;
    byId('pressure-legend').hidden = !tunnel || !view || !hasFlow;
    if (hasFlow) byId('stream-count').textContent = `${speedInput.value} mph · ${number.format(flow.ranges.length)} streamlines`;
    let text = '';
    if (flowError) text = flowError;
    else if (speed === 0) text = 'Still air · 0 mph';
    else if (flow && !flow.results) text = 'Preview · Solving…';
    else if (!flow || pending || busy) text = 'Solving flow…';
    else if (paused) text = 'Paused';
    if (state.textContent !== text) state.textContent = text;
    pauseButton.textContent = paused ? 'Resume flow' : 'Pause flow';
    pauseButton.disabled = !view || !hasFlow || Boolean(flowError);
    countInput.disabled = !view || speed === 0;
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
    for (const control of [byId('reset-view'), byId('reset-rotation'), speedInput, ...rotationInputs, ...rotationSliders]) control.disabled = !view;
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
    return -TUNNEL.radius - bottom;
}

function updateRoad() {
    const available = mesh?.wheels?.length === 4;
    byId('road-options').hidden = !available;
    roadToggle.disabled = !available || !angles.every(angle => angle % 360 === 0);
    if (!available) return;
    const radius = mesh.wheels[0].radius * mesh.metersPerUnit;
    const rpm = Math.round(60 * speed / (2 * Math.PI * radius));
    byId('road-state').textContent = roadToggle.disabled ? 'Reset rotation to use the rolling road.'
        : roadToggle.checked ? `Belt ${speed.toFixed(1)} m/s · Wheels ${rpm} rpm` : 'Fixed wheels · Slip floor';
}

function requestFlow({ rebuild = false, speedChanged = false, debounce = false } = {}) {
    clearTimeout(solveTimer);
    flowError = '';
    if (rebuild) {
        geometryRevision++;
        yOffset = floorOffset();
        roadTravel = 0;
    }
    if (rebuild || speedChanged) {
        updateRoad();
        if (busy) {
            worker.terminate();
            worker = null;
            workerMesh = null;
            busy = false;
        }
        cancelAnimationFrame(flowFrame);
        flowFrame = 0;
        flow = null;
        progress.value = 0;
        showResults(null);
        view?.setFlow(null);
        phase = 0;
        lastTime = 0;
        flowId++;
        pending = null;
    }
    if (tunnel && view && mesh) {
        pending = {
            id: ++flowId,
            geometryRevision,
            speed,
            rotation,
            yOffset,
            unrotated: angles.every(angle => angle % 360 === 0),
            road: roadToggle.checked && !roadToggle.disabled,
            turbulence: turbulenceToggle.checked,
            metersPerUnit: mesh.metersPerUnit,
            referenceLength: mesh.referenceLength,
            count: countInput.valueAsNumber
        };
        if (debounce) solveTimer = setTimeout(queueFlow, 150);
        else queueFlow();
    }
    updateState();
    scheduleDraw();
}

function queueFlow() {
    if (!flowFrame && !busy && pending) flowFrame = requestAnimationFrame(sendFlow);
}

function workerFailed() {
    flow = null;
    view?.setFlow(null);
    scheduleDraw();
    worker?.terminate();
    worker = null;
    workerMesh = null;
    pending = null;
    busy = false;
    flowError = 'Flow unavailable';
    showResults(null);
    updateState();
}

function sendFlow() {
    flowFrame = 0;
    if (!pending || !view) return;
    try {
        if (!worker) {
            worker = new Worker(new URL('./wind-tunnel-worker.js?v=9', import.meta.url), { type: 'module' });
            worker.addEventListener('error', workerFailed);
            worker.addEventListener('message', ({ data, target }) => {
                if (target !== worker) return;
                if (data.progress !== undefined) {
                    progress.value = data.progress;
                    return;
                }
                if (data.preview) {
                    if (data.id === flowId) {
                        flow = data.preview;
                        view?.setFlow(flow);
                        updateState();
                        scheduleDraw();
                    }
                    return;
                }
                busy = false;
                if (data.id === flowId) {
                    if (data.error) {
                        flow = null;
                        view?.setFlow(null);
                        flowError = 'Flow unavailable';
                        showResults(null);
                    } else {
                        flow = data.flow;
                        view?.setFlow(flow);
                        showResults(flow.results);
                    }
                    scheduleDraw();
                }
                updateState();
                queueFlow();
            });
        }
        const positions = mesh !== workerMesh ? mesh.positions : null;
        const wheelSet = positions && mesh.wheels ? { wheels: mesh.wheels, vertexWheel: mesh.vertexWheel } : null;
        worker.postMessage({ ...pending, positions, wheelSet });
        workerMesh = mesh;
        pending = null;
        busy = true;
    } catch {
        workerFailed();
    }
}

// On phones keep the speed control beside the visible result when the panels stack.
function placeSpeedControl() {
    const anchor = stackedLayout.matches ? byId('viewport') : document.querySelector('#flow-panel .tunnel-panel-heading');
    anchor.after(speedInput.parentElement);
}

function syncSpeed() {
    speed = metersPerSecond(speedInput.valueAsNumber);
    const label = `${speedInput.value} mph`;
    byId('wind-speed-value').value = label;
    speedInput.setAttribute('aria-valuetext', label);
    byId('inlet-speed').textContent = `${speed.toFixed(1)} m/s`;
}

function syncStreamlines() {
    const count = number.format(countInput.valueAsNumber);
    byId('streamline-value').value = count;
    countInput.setAttribute('aria-valuetext', `${count} streamlines`);
}

function showResults(results) {
    const panel = byId('flow-results');
    panel.setAttribute('aria-busy', 'true');
    byId('max-velocity').textContent = results?.maxVelocity.toFixed(1) ?? '—';
    byId('drag-coefficient').textContent = results?.dragCoefficient?.toFixed(3) ?? '—';
    byId('reynolds-number').textContent = results?.reynoldsNumber === 0 ? '0' : results?.reynoldsNumber.toExponential(1) ?? '—';
    const pressure = results?.stagnationPressure;
    byId('stagnation-pressure').textContent = pressure?.toFixed(pressure > 0 && pressure < 1 ? 2 : 0) ?? '—';
    byId('frontal-area').textContent = results
        ? `Frontal area ${results.area.toPrecision(3)} m² · Estimated drag ${Number(results.dragForce.toPrecision(3))} N` : '';
    byId('drag-components').textContent = results
        ? `Pressure drag ${Number(results.pressureDrag.toPrecision(3))} N · Skin friction ${Number(results.frictionDrag.toPrecision(3))} N` : '';
    panel.setAttribute('aria-busy', String(!results && !flowError));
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
    const scale = sample ? 'Full-size G35' : mesh.format === 'STL' ? 'STL units assumed to be mm' : '3MF file units';
    byId('model-scale').textContent = `${scale} · ${mesh.referenceLength.toPrecision(3)} m reference length`;
    byId('load-sample').hidden = sample;
    view?.setMesh(mesh);
    resetView();
    requestFlow({ rebuild: true });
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
            // Use the full-size coupe length instead of the miniature STL's print scale.
            const referenceLength = 4.63;
            sampleMesh = { ...model, ...detectWheels(model.positions), name: 'Infiniti G35', format: 'Built-in STL sample',
                metersPerUnit: model.metersPerUnit * referenceLength / model.referenceLength, referenceLength };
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
    speedInput.parentElement.hidden = !tunnel;
    byId('flow-results').hidden = !tunnel;
    byId('flow-disclosure').hidden = !tunnel;
    updateState();
    if (tunnel && (!flow || flowError)) requestFlow();
    scheduleDraw();
}

function zoom(factor) {
    camera.zoom = clamp(camera.zoom * factor, tunnel && mesh === sampleMesh ? .2 : .48, 6);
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
        requestFlow({ rebuild: true, debounce: true });
    }
    input.addEventListener('input', () => setAngle(input));
    slider.addEventListener('input', () => setAngle(slider));
    input.addEventListener('change', () => syncRotation(axis));
}
byId('reset-rotation').addEventListener('click', () => {
    resetRotation();
    requestFlow({ rebuild: true });
});
byId('reset-view').addEventListener('click', resetView);
byId('wind-mode').addEventListener('click', () => setMode(true));
byId('model-mode').addEventListener('click', () => setMode(false));
for (const control of [roadToggle, turbulenceToggle]) {
    control.addEventListener('change', () => requestFlow({ rebuild: true }));
}
speedInput.addEventListener('input', () => {
    syncSpeed();
    requestFlow({ speedChanged: true, debounce: speed > 0 });
});
countInput.addEventListener('input', () => {
    syncStreamlines();
    requestFlow();
});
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

stackedLayout.addEventListener('change', placeSpeedControl);
placeSpeedControl();
syncSpeed();
countInput.min = String(STREAMLINES.min);
countInput.max = String(STREAMLINES.max);
countInput.value = String(STREAMLINES.initial);
byId('streamline-min').textContent = number.format(STREAMLINES.min);
byId('streamline-max').textContent = number.format(STREAMLINES.max);
syncStreamlines();
startView();
void openSample();
