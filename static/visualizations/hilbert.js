// @name Hilbert curve
// vim: noet ts=4 number
//
// JS port of hilbert.py: the sequence is laid out along a Hilbert curve,
// the rest of the curve is drawn with box-drawing characters.
//
// Visualization API (same for user scripts):
//   registerVisualization({ name, render(root, ctx) })
//   root: the element to draw in ; ctx: { sequence, birth_sequence, name, symbols, classes }
//   ctx.classes[i]: colour classes of base i in the main display (black-bold, white-bold,
//   green, cyan, bold, edited) ; the frame defines them, plus .editable (line background) and .dim
//   fitText(el): sets el's font size so it fills the box without overflow (kept on resize)
//   render() is called again each time the editable sequence changes.
//   "// @require NAME" (own line): the host inlines a library first, see LIBRARIES in ../visualizations.js

// Python's floor division (a // b), also for negative operands
function fdiv(a, b){
	return Math.floor(a / b);
}

function hilbertCurve(n){
	const coords = [];

	function hilbert(x, y, xi, xj, yi, yj, n){
		if(n <= 0){
			coords.push([x + fdiv(xi + yi, 2), y + fdiv(xj + yj, 2)]);
		} else {
			hilbert(x,                       y,                       fdiv(yi, 2),  fdiv(yj, 2),  fdiv(xi, 2),  fdiv(xj, 2),  n-1);
			hilbert(x+fdiv(xi, 2),           y+fdiv(xj, 2),           fdiv(xi, 2),  fdiv(xj, 2),  fdiv(yi, 2),  fdiv(yj, 2),  n-1);
			hilbert(x+fdiv(xi, 2)+fdiv(yi, 2), y+fdiv(xj, 2)+fdiv(yj, 2), fdiv(xi, 2), fdiv(xj, 2), fdiv(yi, 2), fdiv(yj, 2), n-1);
			// python: -yi//2 is (-yi)//2
			hilbert(x+fdiv(xi, 2)+yi,        y+fdiv(xj, 2)+yj,        fdiv(-yi, 2), fdiv(-yj, 2), fdiv(-xi, 2), fdiv(-xj, 2), n-1);
		}
	}

	const size = 2 ** n;
	hilbert(0, 0, size, 0, 0, size, n);
	return coords;
}

function calculateDepthForLength(length, minDepth=1){
	let depth = minDepth;
	while((2 ** (2*depth)) < length){
		depth += 1;
	}
	return depth;
}

function getDirection(a, b){
	return [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
}

function boxChar(prev, curr, next){
	if(prev === null){	// start
		const dir = getDirection(curr, next);
		return dir[1] === 0 ? '─' : '│';
	}
	if(next === null){	// end
		const dir = getDirection(prev, curr);
		return dir[1] === 0 ? '─' : '│';
	}

	const d = getDirection(prev, curr).join(',') + ' ' + getDirection(curr, next).join(',');
	const [d1, d2] = d.split(' ');

	// straight segment
	if(d1 === d2){
		return d1.endsWith(',0') ? '─' : '│';
	}

	// corners
	return {
		'0,-1 1,0': '┌', '-1,0 0,1': '┌',
		'0,-1 -1,0': '┐', '1,0 0,1': '┐',
		'0,1 1,0': '└', '-1,0 0,-1': '└',
		'0,1 -1,0': '┘', '1,0 0,-1': '┘',
	}[d] ?? ' ';	// fallback, shouldn't happen
}

/*
 * grid of cells: { char, index } where index is the sequence position (null on the path)
 */
function text2hilbertCells(text, depth=null){
	if(depth === null){
		depth = calculateDepthForLength(text.length);
	}
	const size = 2 ** depth;
	const grid = Array.from({ length: size }, () => Array.from({ length: size }, () => ({ char: ' ', index: null })));
	const coords = hilbertCurve(depth);

	// place text
	coords.forEach(([x, y], i) => {
		if(i < text.length){
			grid[y][x] = { char: text[i], index: i };
		}
	});

	// draw path in empty cells
	coords.forEach(([x, y], i) => {
		if(grid[y][x].char !== ' '){
			return;
		}
		const prev = i > 0 ? coords[i-1] : null;
		const next = i < coords.length-1 ? coords[i+1] : null;
		grid[y][x] = { char: boxChar(prev, coords[i], next), index: null };
	});

	return grid;
}

// same output as hilbert.py's text2hilbert(): a list of strings
function text2hilbert(text, depth=null){
	return text2hilbertCells(text, depth).map(row => row.map(cell => cell.char).join(''));
}

if(typeof registerVisualization === 'function'){
	registerVisualization({
		name: 'Hilbert curve',

		render(root, ctx){
			const seq = ctx.sequence || '';
			const birth = ctx.birth_sequence || '';
			const classes = ctx.classes || [];
			const depth = calculateDepthForLength(seq.length);
			const grid = text2hilbertCells(seq, depth);
			const curve = text2hilbertCells('', depth);	// the whole curve, drawn behind the letters

			// background: the box-drawn curve through every cell, at low alpha
			const bg = document.createElement('pre');
			bg.className = 'curve';
			bg.textContent = curve.map(row => row.map(cell => cell.char).join('')).join('\n');

			// foreground: the bases, same cell grid, each shrunk to leave a padding around it
			const fg = document.createElement('pre');
			fg.className = 'bases';
			for(const row of grid){
				for(const cell of row){
					const span = document.createElement('span');
					if(cell.index === null){
						span.textContent = ' ';
					} else {
						span.textContent = cell.char;
						span.className = 'base ' + (classes[cell.index] || '');	// same colours as the base in the matrix
						span.title = `#${cell.index}` + (cell.char === birth[cell.index] ? '' : ` (birth: ${birth[cell.index] ?? '-'})`);
					}
					fg.appendChild(span);
				}
				fg.appendChild(document.createTextNode('\n'));
			}

			const wrap = document.createElement('div');
			wrap.className = 'hilbert';
			wrap.append(bg, fg);

			const style = document.createElement('style');
			style.textContent = `
				#root { text-align: center; }
				.hilbert { position: relative; text-align: left; line-height: 1; }
				.hilbert pre { margin: 0; font-size: 1em; line-height: 1; }
				.hilbert .curve { color: #0f0; opacity: .15; }
				/* unchanged since birth and last step: faint green, as on the matrix's other lines (no tinted background here) */
				.hilbert .black-bold { color: rgba(0,128,0,0.2); }
				.hilbert .bases { position: absolute; top: 0; left: 0; }
				/* 12% padding on each side of a cell: the letter is drawn at 76% */
				.hilbert .base { display: inline-block; height: 1em; vertical-align: top; transform: scale(.76); }
			`;
			root.replaceChildren(style, wrap);

			// square cells: stretch the characters horizontally by cell height / cell width (monospace is ~0.6:1)
			wrap.style.display = 'inline-block';
			wrap.style.fontSize = '100px';
			const box = bg.getBoundingClientRect();
			if(box.width && box.height){
				const ratio = (box.height / curve.length) / (box.width / curve[0].length);
				wrap.style.transform = `scaleX(${ratio})`;	// around the centre, so the centred grid stays centred
			}
			fitText(wrap);	// largest font size without overflow (measures the stretched grid)
		},
	});
}

if(typeof module !== 'undefined'){
	module.exports = { hilbertCurve, text2hilbert, calculateDepthForLength };	// for testing under node
}
