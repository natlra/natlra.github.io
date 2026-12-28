const halfSpan = 16.7;
const sampleCount = 1000;
const step = halfSpan / (sampleCount - 1);
const netDistributedForce = -452252;
const pointLoads = [
    { position: 2.4, force: 1610 * 4.44822 },
    { position: 5.1, force: 12000 * 4.44822 },
    { position: 7.3, force: 1610 * 4.44822 }
];

// Spar 7, Ti-6Al-4V, from the MECH 325 material selection workbook.
const section = { height: .2, capWidth: 1, webThickness: .075, capThickness: .05, yieldStrength: 880e6 };
const screenMoment = 3.44e6;
const handMoment = 3.501702e6;

export function calculateSparStudy() {
    const shear = new Float64Array(sampleCount);
    const moment = new Float64Array(sampleCount);
    // Reproduce the report's MATLAB integration from the free tip to the root.
    for (let i = sampleCount - 2; i >= 0; i--) {
        shear[i] = shear[i + 1] + netDistributedForce / halfSpan * step;
        for (const { position, force } of pointLoads) {
            if (i * step < position && (i + 1) * step >= position) shear[i] += force;
        }
        moment[i] = moment[i + 1] - shear[i] * step;
    }

    const { height, capWidth, webThickness, capThickness, yieldStrength } = section;
    const webArea = webThickness * height;
    const flangeWidth = capWidth - webThickness;
    const flangeArea = flangeWidth * capThickness;
    const sectionInertia = webThickness * height ** 3 / 12
        + 2 * (flangeWidth * capThickness ** 3 / 12 + flangeArea * ((height - capThickness) / 2) ** 2);
    const bendingStress = screenMoment * (height / 2) / sectionInertia;
    return {
        halfSpan, shear, moment, sectionInertia, bendingStress,
        webShear: Math.abs(shear[0]) / webArea,
        screeningFactor: yieldStrength / bendingStress,
        handCaseFactor: yieldStrength * sectionInertia / (handMoment * (height / 2))
    };
}

export function sparSamplePositions() {
    // Illustrative I-section proportions, independent of the MECH 325 section dimensions.
    const stations = [[0, .12], [.10, .12]];
    for (const stiffener of [.22, .39, .56, .72, .86]) {
        stations.push([stiffener - .013, .12], [stiffener - .007, .66],
            [stiffener + .007, .66], [stiffener + .013, .12]);
    }
    stations.push([1, .12]);

    const rings = stations.map(([span, webFraction]) => {
        const taper = Math.max(0, (span - .10) / .90);
        const halfHeight = .41 - .25 * taper;
        const halfWidth = .20 - .11 * taper;
        const capThickness = .070 - .031 * taper;
        const web = halfWidth * webFraction;
        const inner = halfHeight - capThickness;
        return [
            [-halfHeight, -halfWidth], [-halfHeight, halfWidth], [-inner, halfWidth], [-inner, web],
            [inner, web], [inner, halfWidth], [halfHeight, halfWidth], [halfHeight, -halfWidth],
            [inner, -halfWidth], [inner, -web], [-inner, -web], [-inner, -halfWidth]
        ].map(([y, z]) => [3 * (span - .5), y + .10 * taper, z + .18 * taper]);
    });

    const positions = [];
    for (let i = 1; i < rings.length; i++) {
        const start = rings[i - 1], end = rings[i];
        for (let edge = 0; edge < start.length; edge++) {
            const next = (edge + 1) % start.length;
            positions.push(...start[edge], ...end[edge], ...start[next], ...start[next], ...end[edge], ...end[next]);
        }
    }
    const root = rings[0], tip = rings.at(-1);
    // Close both ends by triangulating the lower cap, upper cap, and web faces.
    for (const [first, ...corners] of [[0, 1, 2, 3, 10, 11], [6, 7, 8, 9, 4, 5], [3, 4, 9, 10]]) {
        for (let i = 1; i < corners.length; i++) {
            const b = corners[i - 1], c = corners[i];
            positions.push(...root[first], ...root[b], ...root[c], ...tip[first], ...tip[c], ...tip[b]);
        }
    }
    return positions;
}

function displayNumber(value, decimals) {
    return value.toFixed(decimals).replace('-', '−');
}

function drawSpan(canvas, values, sample, unitScale, ticks) {
    const graphic = canvas.getContext('2d');
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!graphic || !width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    graphic.scale(ratio, ratio);
    const left = 39, right = width - 13, top = 10, bottom = height - 24;
    const min = ticks[0], max = ticks.at(-1);
    const xAt = position => left + (right - left) * position / halfSpan;
    const yAt = value => bottom - (bottom - top) * (value - min) / (max - min);

    graphic.font = `12px ${getComputedStyle(canvas).fontFamily}`;
    graphic.lineWidth = 1;
    graphic.textAlign = 'right';
    graphic.textBaseline = 'middle';
    graphic.strokeStyle = '#424242';
    graphic.fillStyle = '#c0c0c0';
    for (const tick of ticks) {
        const y = yAt(tick);
        graphic.beginPath();
        graphic.moveTo(left, y);
        graphic.lineTo(right, y);
        graphic.stroke();
        graphic.fillText(String(tick).replace('-', '−'), left - 6, y);
    }

    graphic.strokeStyle = '#565656';
    graphic.beginPath();
    graphic.moveTo(left, top);
    graphic.lineTo(left, bottom);
    graphic.stroke();
    graphic.textAlign = 'center';
    for (const tick of [0, 4, 8, 12, halfSpan]) graphic.fillText(String(tick), xAt(tick), bottom + 13);

    graphic.beginPath();
    graphic.moveTo(left, yAt(values[0] / unitScale));
    for (let i = 1; i < values.length; i++) graphic.lineTo(xAt(i * step), yAt(values[i] / unitScale));
    graphic.strokeStyle = '#e7e7e7';
    graphic.lineWidth = 1.7;
    graphic.stroke();

    const markerX = xAt(sample * step);
    graphic.beginPath();
    graphic.moveTo(markerX, top);
    graphic.lineTo(markerX, bottom);
    graphic.lineWidth = 1;
    graphic.strokeStyle = '#969696';
    graphic.setLineDash([3, 4]);
    graphic.stroke();
    graphic.setLineDash([]);
    graphic.beginPath();
    graphic.arc(markerX, yAt(values[sample] / unitScale), 3.3, 0, Math.PI * 2);
    graphic.fillStyle = '#fff';
    graphic.fill();
}

export function mountSparStudy(root) {
    const study = calculateSparStudy();
    const station = root.querySelector('#spar-station');
    const shearCanvas = root.querySelector('#spar-shear-plot');
    const momentCanvas = root.querySelector('#spar-moment-plot');
    const stationValue = root.querySelector('#spar-station-value');
    const shearValue = root.querySelector('#spar-shear-value');
    const momentValue = root.querySelector('#spar-moment-value');
    const write = (selector, value) => { root.querySelector(selector).textContent = value; };

    write('#spar-factor', displayNumber(study.screeningFactor, 2));
    write('#spar-alt-factor', displayNumber(study.handCaseFactor, 2));
    write('#spar-bending-stress', displayNumber(study.bendingStress / 1e6, 0));
    write('#spar-web-shear', displayNumber(study.webShear / 1e6, 1));
    write('#spar-matlab-root', displayNumber(study.moment[0] / 1e6, 3));
    write('#spar-hand-root', displayNumber(handMoment / 1e6, 3));

    function render() {
        const position = station.valueAsNumber;
        const index = Math.round(position / step);
        stationValue.value = `${displayNumber(position, 1)} m`;
        shearValue.value = `${displayNumber(study.shear[index] / 1000, 2)} kN`;
        momentValue.value = `${displayNumber(study.moment[index] / 1e6, 3)} MN·m`;
        station.setAttribute('aria-valuetext', `${displayNumber(position, 1)} meters from the root`);
        drawSpan(shearCanvas, study.shear, index, 1000, [-400, -300, -200, -100, 0]);
        drawSpan(momentCanvas, study.moment, index, 1e6, [0, 1, 2, 3, 4]);
    }

    station.addEventListener('input', render);
    const resize = new ResizeObserver(render);
    resize.observe(shearCanvas);
    resize.observe(momentCanvas);
    render();
}
