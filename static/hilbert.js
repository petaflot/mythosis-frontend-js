// Hilbert curve generator and text renderer in JS
// NOTE this was not tested, merely auto-translated by ChatGPT from my python code

function hilbertCurve(n) {
    const coords = [];

    function hilbert(x, y, xi, xj, yi, yj, n) {
        if (n <= 0) {
            const X = x + Math.floor((xi + yi) / 2);
            const Y = y + Math.floor((xj + yj) / 2);
            coords.push([X, Y]);
        } else {
            hilbert(x, y, Math.floor(yi/2), Math.floor(yj/2), Math.floor(xi/2), Math.floor(xj/2), n-1);
            hilbert(x + Math.floor(xi/2), y + Math.floor(xj/2), Math.floor(xi/2), Math.floor(xj/2), Math.floor(yi/2), Math.floor(yj/2), n-1);
            hilbert(x + Math.floor(xi/2) + Math.floor(yi/2), y + Math.floor(xj/2) + Math.floor(yj/2), Math.floor(xi/2), Math.floor(xj/2), Math.floor(yi/2), Math.floor(yj/2), n-1);
            hilbert(x + Math.floor(xi/2) + yi, y + Math.floor(xj/2) + yj, -Math.floor(yi/2), -Math.floor(yj/2), -Math.floor(xi/2), -Math.floor(xj/2), n-1);
        }
    }

    const size = 2 ** n;
    hilbert(0, 0, size, 0, 0, size, n);
    return coords;
}

function calculateDepthForLength(length, minDepth=1) {
    let depth = minDepth;
    while ((2 ** (2 * depth)) < length) {
        depth += 1;
    }
    return depth;
}

function getDirection(a, b) {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    if (dx !== 0) dx = dx / Math.abs(dx);
    if (dy !== 0) dy = dy / Math.abs(dy);
    return [dx, dy];
}

function boxChar(prev, curr, next) {
    if (!prev) {
        const dir = getDirection(curr, next);
        return dir[1] === 0 ? '─' : '│';
    }
    if (!next) {
        const dir = getDirection(prev, curr);
        return dir[1] === 0 ? '─' : '│';
    }

    const dir1 = getDirection(prev, curr);
    const dir2 = getDirection(curr, next);

    if (dir1[0] === dir2[0] && dir1[1] === dir2[1]) {
        return dir1[1] === 0 ? '─' : '│';
    }

    // corner detection
    if ((dir1[0] === 0 && dir1[1] === -1 && dir2[0] === 1 && dir2[1] === 0) ||
        (dir1[0] === -1 && dir1[1] === 0 && dir2[0] === 0 && dir2[1] === 1)) return '┌';
    if ((dir1[0] === 0 && dir1[1] === -1 && dir2[0] === -1 && dir2[1] === 0) ||
        (dir1[0] === 1 && dir1[1] === 0 && dir2[0] === 0 && dir2[1] === 1)) return '┐';
    if ((dir1[0] === 0 && dir1[1] === 1 && dir2[0] === 1 && dir2[1] === 0) ||
        (dir1[0] === -1 && dir1[1] === 0 && dir2[0] === 0 && dir2[1] === -1)) return '└';
    if ((dir1[0] === 0 && dir1[1] === 1 && dir2[0] === -1 && dir2[1] === 0) ||
        (dir1[0] === 1 && dir1[1] === 0 && dir2[0] === 0 && dir2[1] === -1)) return '┘';

    return ' ';
}

function text2Hilbert(text, depth=null) {
    if (depth === null) depth = calculateDepthForLength(text.length);
    const size = 2 ** depth;
    const grid = Array.from({length: size}, () => Array(size).fill(' '));
    const coords = hilbertCurve(depth);

    // Place text
    for (let i = 0; i < coords.length && i < text.length; i++) {
        const [x, y] = coords[i];
        grid[y][x] = text[i];
    }

    // Draw path in empty cells
    for (let i = 0; i < coords.length; i++) {
        const [x, y] = coords[i];
        if (grid[y][x] !== ' ') continue;
        const prev = i > 0 ? coords[i-1] : null;
        const curr = coords[i];
        const next = i < coords.length-1 ? coords[i+1] : null;
        grid[y][x] = boxChar(prev, curr, next);
    }

    return grid.map(row => row.join(''));
}

// Example usage
const text = "0123456789";
const depth = 6;
const repeatedText = text.repeat(Math.ceil((2**(2*depth)) / text.length));
const rows = text2Hilbert(repeatedText, depth);
rows.forEach(row => console.log(row));
