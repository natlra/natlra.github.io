document.addEventListener("DOMContentLoaded", () => {
    const grid = document.getElementById("grid-container");
    const size = 4;
    const board = Array(size * size).fill(0);
    const cells = board.map(() => grid.appendChild(document.createElement("div")));
    let swipe = null;

    function spawnTile() {
        const empty = Array.from(board.keys()).filter(index => !board[index]);
        if (empty.length) board[empty[Math.floor(Math.random() * empty.length)]] = 2;
    }

    function render() {
        cells.forEach((cell, index) => {
            const value = board[index];
            cell.className = value ? `grid-cell tile-${value}` : "grid-cell";
            cell.textContent = value || "";
        });
    }

    function slide(direction) {
        const vertical = direction === "up" || direction === "down";
        const reverse = direction === "right" || direction === "down";
        let moved = false;

        for (let line = 0; line < size; line++) {
            // Read from the destination edge so each tile can merge only once.
            const indices = Array.from({ length: size }, (_, index) => {
                const position = reverse ? size - 1 - index : index;
                return vertical ? position * size + line : line * size + position;
            });
            const tiles = indices.map(index => board[index]).filter(Boolean);
            const merged = [];

            for (let index = 0; index < tiles.length; index++) {
                const value = tiles[index];
                if (value === tiles[index + 1]) {
                    merged.push(value * 2);
                    index++;
                } else {
                    merged.push(value);
                }
            }

            indices.forEach((index, position) => {
                const value = merged[position] ?? 0;
                if (board[index] !== value) moved = true;
                board[index] = value;
            });
        }

        if (moved) {
            spawnTile();
            render();
        }
    }

    const arrowDirections = new Map([
        ["ArrowLeft", "left"], ["ArrowRight", "right"],
        ["ArrowUp", "up"], ["ArrowDown", "down"]
    ]);
    document.addEventListener("keydown", event => {
        const direction = arrowDirections.get(event.key);
        if (!direction || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        if (!event.repeat) slide(direction);
    });

    grid.addEventListener("pointerdown", event => {
        if (!event.isPrimary || !["touch", "pen"].includes(event.pointerType)) return;
        swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
        grid.setPointerCapture(event.pointerId);
    });
    grid.addEventListener("pointerup", event => {
        if (swipe?.id !== event.pointerId) return;
        const dx = event.clientX - swipe.x;
        const dy = event.clientY - swipe.y;
        swipe = null;
        const horizontal = Math.abs(dx) >= Math.abs(dy);
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
        slide(horizontal ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up"));
    });
    grid.addEventListener("lostpointercapture", event => {
        if (swipe?.id === event.pointerId) swipe = null;
    });

    spawnTile();
    spawnTile();
    render();
});
