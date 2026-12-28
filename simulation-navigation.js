const tools = [
    ['tracebench', 'TraceBench', 'simulation04.html', 'preview/tracebench/'],
    ['pdf', 'PDF Combiner', 'simulation05.html', 'preview/tracebench/simulation05.html'],
    ['calculator', 'Scientific Calculator', 'scientific-calculator.html'],
    ['rgb', 'RGB Color Picker', 'rgb-color-picker.html'],
    ['wind', '3D Viewer & Wind Tunnel', 'wind-tunnel.html']
];

const root = new URL('.', document.currentScript.src);
for (const nav of document.querySelectorAll('[data-simulation]')) {
    const details = document.createElement('details');
    const trigger = document.createElement('summary');
    trigger.textContent = 'Simulations';
    const list = document.createElement('ul');
    list.className = 'simulation-menu';
    for (const [key, label, page, preview] of tools) {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.textContent = label;
        link.href = new URL(nav.hasAttribute('data-preview') && preview ? preview : page, root).href;
        if (key === nav.dataset.simulation) link.setAttribute('aria-current', 'page');
        item.append(link);
        list.append(item);
    }
    details.append(trigger, list);
    nav.append(details);

    nav.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Escape' && details.open) {
            details.open = false;
            event.preventDefault();
            trigger.focus();
        }
    });
    // A Safari tap can move focus to the page before it activates a link.
    document.addEventListener('focusin', event => {
        if (!nav.contains(event.target)) details.open = false;
    });
    document.addEventListener('pointerdown', event => {
        if (!nav.contains(event.target)) details.open = false;
    });
}
