document.addEventListener("DOMContentLoaded", () => {
    const grid = document.getElementById("grid-container");
    const cells = document.getElementById("board-cells");
    const tileLayer = document.getElementById("board-tiles");
    const scoreDisplay = document.getElementById("score");
    const finalScore = document.getElementById("final-score");
    const gameOver = document.getElementById("game-over");
    const retry = document.getElementById("retry");
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    const size = 4;
    let board = Array(size * size).fill(0);
    let tileElements = [];
    let score = 0;
    let sliding = false;
    let pendingDirection = null;
    let swipe = null;

    board.forEach(() => cells.appendChild(document.createElement("div")));

    function spawnTile() {
        const empty = Array.from(board.keys()).filter(index => !board[index]);
        if (empty.length) board[empty[Math.floor(Math.random() * empty.length)]] = 2;
    }

    function tilePosition(index) {
        const column = index % size;
        const row = Math.floor(index / size);
        return `translate(calc(var(--cell-step) * ${column}), calc(var(--cell-step) * ${row}))`;
    }

    function render() {
        const tiles = document.createDocumentFragment();
        tileElements = board.map((value, index) => {
            if (!value) return null;
            const tile = document.createElement("div");
            tile.className = `tile tile-${value}`;
            tile.textContent = value;
            tile.style.transform = tilePosition(index);
            tiles.appendChild(tile);
            return tile;
        });
        tileLayer.replaceChildren(tiles);

        const rows = [];
        for (let row = 0; row < size; row++) {
            const values = board.slice(row * size, (row + 1) * size);
            rows.push(`Row ${row + 1}, ${values.map(value => value || "empty").join(", ")}`);
        }
        grid.setAttribute("aria-label", `2048 board. ${rows.join(". ")}`);
    }

    function startGame() {
        board.fill(0);
        score = 0;
        scoreDisplay.value = "0";
        spawnTile();
        spawnTile();
        render();
    }

    function hasMoves() {
        return board.some((value, index) => value === 0
            || (index % size !== size - 1 && value === board[index + 1])
            || value === board[index + size]);
    }

    async function slide(direction) {
        if (gameOver.open) return;
        if (sliding) {
            pendingDirection = direction;
            return;
        }

        const vertical = direction === "up" || direction === "down";
        const reverse = direction === "right" || direction === "down";
        const nextBoard = Array(board.length).fill(0);
        const moves = [];
        let points = 0;

        for (let line = 0; line < size; line++) {
            // Read from the destination edge so each tile can merge only once.
            const indices = Array.from({ length: size }, (_, index) => {
                const position = reverse ? size - 1 - index : index;
                return vertical ? position * size + line : line * size + position;
            });
            const occupied = indices.filter(index => board[index]);

            for (let source = 0, target = 0; source < occupied.length; source++, target++) {
                const from = occupied[source];
                const to = indices[target];
                const value = board[from];
                nextBoard[to] = value;
                if (from !== to) moves.push({ from, to });

                const next = occupied[source + 1];
                if (value === board[next]) {
                    nextBoard[to] = value * 2;
                    points += nextBoard[to];
                    moves.push({ from: next, to });
                    source++;
                }
            }
        }

        if (!moves.length) return;

        sliding = true;
        if (!reducedMotion.matches) {
            const animations = moves.map(({ from, to }) => tileElements[from].animate(
                [{ transform: tilePosition(from) }, { transform: tilePosition(to) }],
                { duration: 150, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)", fill: "forwards" }
            ));
            await Promise.allSettled(animations.map(animation => animation.finished));
        }

        board = nextBoard;
        score += points;
        if (points) scoreDisplay.value = score.toLocaleString();
        spawnTile();
        render();

        sliding = false;
        const queuedDirection = pendingDirection;
        pendingDirection = null;
        if (!hasMoves()) {
            finalScore.textContent = scoreDisplay.value;
            gameOver.showModal();
        } else if (queuedDirection) {
            slide(queuedDirection);
        }
    }

    const arrowDirections = new Map([
        ["ArrowLeft", "left"], ["ArrowRight", "right"],
        ["ArrowUp", "up"], ["ArrowDown", "down"]
    ]);
    document.addEventListener("keydown", event => {
        const direction = arrowDirections.get(event.key);
        if (!direction || gameOver.open || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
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

    gameOver.addEventListener("cancel", event => event.preventDefault());
    retry.addEventListener("click", () => {
        startGame();
        gameOver.close();
        grid.focus();
    });

    startGame();
});
