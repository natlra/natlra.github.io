const wheel = document.getElementById("color-wheel");
const marker = document.getElementById("wheel-marker");
const swatch = document.getElementById("color-swatch");
const surfaceImage = document.getElementById("surface-image");
const hue = document.getElementById("hue");
const saturation = document.getElementById("saturation");
const shade = document.getElementById("shade");
const shadeValue = document.getElementById("shade-value");
const rgbCode = document.getElementById("rgb-code");
const hexCode = document.getElementById("hex-code");
const copyStatus = document.getElementById("copy-status");
let surfaceViewer = null;

function rgbChannels(angle, saturation, value) {
    const chroma = value * saturation;
    const secondary = chroma * (1 - Math.abs((angle / 60) % 2 - 1));
    const channels = [
        [chroma, secondary, 0],
        [secondary, chroma, 0],
        [0, chroma, secondary],
        [0, secondary, chroma],
        [secondary, 0, chroma],
        [chroma, 0, secondary]
    ][Math.floor(angle / 60)];
    return channels.map(channel => Math.round(255 * (channel + value - chroma)));
}

const rgbColor = channels => "rgb(" + channels.join(", ") + ")";

function renderColor() {
    const angle = hue.valueAsNumber;
    const radius = saturation.valueAsNumber / 100;
    const radians = angle * Math.PI / 180;

    marker.style.left = 50 + 50 * radius * Math.sin(radians) + "%";
    marker.style.top = 50 - 50 * radius * Math.cos(radians) + "%";

    const selected = rgbChannels(angle, radius, shade.valueAsNumber / 100);
    const rgb = rgbColor(selected);
    swatch.style.backgroundColor = rgb;
    surfaceImage.style.setProperty("--surface-color", rgb);
    surfaceViewer?.setColor(selected);
    shade.style.setProperty("--bright-color", rgbColor(rgbChannels(angle, radius, 1)));
    shadeValue.textContent = shade.value + "%";
    rgbCode.value = rgb;
    hexCode.value = "#" + selected.map(channel => channel.toString(16).padStart(2, "0")).join("").toUpperCase();
    copyStatus.textContent = "";
}

function pickFromWheel(event) {
    const bounds = wheel.getBoundingClientRect();
    const x = event.clientX - bounds.left - bounds.width / 2;
    const y = event.clientY - bounds.top - bounds.height / 2;
    const distance = Math.hypot(x, y) / (bounds.width / 2);

    saturation.value = Math.round(Math.min(1, distance) * 100);
    if (saturation.valueAsNumber > 0) {
        hue.value = (Math.round(Math.atan2(x, -y) * 180 / Math.PI) + 360) % 360;
    }
    renderColor();
}

wheel.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    wheel.setPointerCapture(event.pointerId);
    pickFromWheel(event);
});
wheel.addEventListener("pointermove", event => {
    if (wheel.hasPointerCapture(event.pointerId)) pickFromWheel(event);
});
[hue, saturation, shade].forEach(input => {
    input.value = input.defaultValue;
    input.addEventListener("input", renderColor);
});

async function copyColor(code, format) {
    const selected = code.value;
    try {
        await navigator.clipboard.writeText(selected);
        if (code.value === selected) copyStatus.textContent = format + " copied.";
    } catch {
        if (code.value !== selected) return;
        code.focus();
        code.select();
        copyStatus.textContent = "Copy the selected " + format + " code.";
    }
}

document.getElementById("copy-rgb").addEventListener("click", () => copyColor(rgbCode, "RGB"));
document.getElementById("copy-hex").addEventListener("click", () => copyColor(hexCode, "HEX"));

try {
    if (typeof createCubicSurfaceViewer === "function") surfaceViewer = createCubicSurfaceViewer();
} catch (error) {
    console.warn("Cubic surface preview:", error);
    document.getElementById("surface-unavailable").hidden = false;
}
renderColor();
