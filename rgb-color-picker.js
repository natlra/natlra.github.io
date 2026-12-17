const wheel = document.getElementById("color-wheel");
const marker = document.getElementById("wheel-marker");
const swatch = document.getElementById("color-swatch");
const hue = document.getElementById("hue");
const saturation = document.getElementById("saturation");
const shade = document.getElementById("shade");
const shadeValue = document.getElementById("shade-value");
const code = document.getElementById("rgb-code");
const copyStatus = document.getElementById("copy-status");

function rgbColor(angle, saturation, value) {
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
    return "rgb(" + channels.map(channel => Math.round(255 * (channel + value - chroma))).join(", ") + ")";
}

function renderColor() {
    const angle = hue.valueAsNumber;
    const radius = saturation.valueAsNumber / 100;
    const radians = angle * Math.PI / 180;

    marker.style.left = 50 + 50 * radius * Math.sin(radians) + "%";
    marker.style.top = 50 - 50 * radius * Math.cos(radians) + "%";

    const selected = rgbColor(angle, radius, shade.valueAsNumber / 100);
    swatch.style.backgroundColor = selected;
    shade.style.setProperty("--bright-color", rgbColor(angle, radius, 1));
    shadeValue.textContent = shade.value + "%";
    code.value = selected;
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
[hue, saturation, shade].forEach(input => input.addEventListener("input", renderColor));

document.getElementById("copy-rgb").addEventListener("click", async () => {
    const selected = code.value;
    try {
        await navigator.clipboard.writeText(selected);
        if (code.value === selected) copyStatus.textContent = "RGB copied.";
    } catch {
        code.focus();
        code.select();
        copyStatus.textContent = "Copy the selected RGB code.";
    }
});

renderColor();
