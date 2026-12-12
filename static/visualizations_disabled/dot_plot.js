// @name Dot plot
// vim: noet ts=4 number
//
// Dot plot: base i of one sequence (rows, top to bottom) against base j of another (columns, left to right).
//
// "self": the sequence against itself. Green: same bases ; diagonals other than the main one are repeats.
// Magenta: paired bases running the other way (i+k pairs with j-k), the stretches that could pair
// with themselves backwards, like the stem of a hairpin ; they draw lines across the diagonal.
// "birth × now": rows the birth sequence, columns the current one ; mutations break the main
// diagonal (orange), shifted diagonals would show bases moved along the genome.
//
// With only 4 bases a quarter of all cells match by chance: "window" keeps only the dots that are
// part of a run of at least that many along their line. In the roles of A, C, G, T (ctx.symbols),
// A pairs with T and C with G. API notes: see hilbert.js.

const rolesOf = (seq, symbols) => Array.from(seq, ch => symbols.indexOf(ch));
const pairs = (a, b) => a >= 0 && b >= 0 && a + b === 3;	// roles 0-3 and 1-2

// Uint8Array(n*m) of the cells (row i, column j) on runs of >= w matches, each run along (di, dj) steps
function runs(n, m, match, w, dj){
	const out = new Uint8Array(n * m);
	const starts = [];	// first cell of every line: top row, then left (dj = 1) or right (dj = -1) column
	for(let j = 0; j < m; j++) starts.push([0, j]);
	for(let i = 1; i < n; i++) starts.push([i, dj > 0 ? 0 : m - 1]);
	for(const [si, sj] of starts){
		let run = 0;
		for(let i = si, j = sj; ; i++, j += dj){
			const inside = i < n && j >= 0 && j < m;
			if(inside && match(i, j)){ run++; continue; }
			if(run >= w) for(let k = 1; k <= run; k++) out[(i - k) * m + (j - k * dj)] = 1;
			run = 0;
			if(!inside) break;
		}
	}
	return out;
}

if(typeof registerVisualization === 'function'){
	let mode = 'self';	// or 'birth'
	let windowSize = 3;
	let lastCtx = null;

	function button(label, active, onclick){
		const b = document.createElement('button');
		b.textContent = label;
		b.className = active ? 'active' : '';
		b.onclick = onclick;
		return b;
	}

	registerVisualization({
		name: 'Dot plot',

		render(root, ctx){
			lastCtx = ctx;
			const seq = ctx.sequence || '';
			const birth = ctx.birth_sequence || '';
			const symbols = ctx.symbols || 'ACGT';
			const rowsSeq = mode === 'self' ? seq : birth;
			const a = rolesOf(rowsSeq, symbols), b = rolesOf(seq, symbols);
			const n = a.length, m = b.length;

			const same = runs(n, m, (i, j) => a[i] >= 0 && a[i] === b[j], windowSize, 1);
			const paired = mode === 'self' ? runs(n, m, (i, j) => pairs(a[i], b[j]), windowSize, -1) : null;

			const controls = document.createElement('div');
			controls.className = 'controls';
			const rerender = () => this.render(root, lastCtx);
			controls.append(
				button('self', mode === 'self', () => { mode = 'self'; rerender(); }),
				button('birth × now', mode === 'birth', () => { mode = 'birth'; rerender(); }),
				document.createTextNode(' window '),
				...[1, 2, 3, 4, 5].map(w => button(String(w), windowSize === w, () => { windowSize = w; rerender(); })),
			);
			const info = document.createElement('div');
			info.className = 'info';
			info.textContent = mode === 'self' ? 'green: same ; magenta: paired, backwards' : 'rows: birth ; columns: now ; orange: mutated';

			const holder = document.createElement('div');
			holder.className = 'holder';
			const canvas = document.createElement('canvas');
			holder.appendChild(canvas);

			function draw(){
				const dpr = window.devicePixelRatio || 1;
				const size = Math.max(1, Math.min(holder.clientWidth, holder.clientHeight));
				canvas.style.width = canvas.style.height = `${size}px`;
				canvas.width = canvas.height = Math.round(size * dpr);
				const g = canvas.getContext('2d');
				g.setTransform(dpr, 0, 0, dpr, 0, 0);
				g.fillStyle = '#000';
				g.fillRect(0, 0, size, size);
				if(!n || !m) return;
				const cw = size / m, ch = size / n;
				const cell = (i, j, color) => { g.fillStyle = color; g.fillRect(j * cw, i * ch, Math.max(cw, 1), Math.max(ch, 1)); };
				for(let i = 0; i < n; i++) for(let j = 0; j < m; j++){
					if(paired && paired[i * m + j]) cell(i, j, same[i * m + j] ? '#fff' : '#f0f');
					else if(same[i * m + j]) cell(i, j, '#0f0');
				}
				if(mode === 'birth') for(let i = 0; i < Math.min(n, m); i++) if(a[i] !== b[i]) cell(i, i, '#ffaa00');
				g.strokeStyle = '#0f04';
				g.strokeRect(.5, .5, size - 1, size - 1);
			}

			canvas.onmousemove = e => {
				const rect = canvas.getBoundingClientRect();
				const i = Math.floor((e.clientY - rect.top) / rect.height * n), j = Math.floor((e.clientX - rect.left) / rect.width * m);
				if(i < 0 || j < 0 || i >= n || j >= m) return;
				const what = paired && paired[i * m + j] ? 'paired' : same[i * m + j] ? 'same' : '';
				info.textContent = `row #${i} ${rowsSeq[i]} × column #${j} ${seq[j]}${what ? ` (${what})` : ''}`;
			};

			const style = document.createElement('style');
			style.textContent = `
				#root { padding: 0; display: flex; flex-direction: column; }
				.controls { padding: 2px 4px; font-size: 12px; }
				.controls button { background: #111; color: #0f0; border: 1px solid #0f0; font: inherit; padding: 0 5px; cursor: pointer; }
				.controls button.active { background: #0a0; color: #000; }
				.info { padding: 0 4px 2px; font-size: 12px; color: rgba(0,200,0,.8); }
				.holder { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; }
				.holder canvas { image-rendering: pixelated; }
			`;
			root.replaceChildren(style, controls, info, holder);
			draw();
			new ResizeObserver(draw).observe(holder);
		},
	});
}

if(typeof module !== 'undefined'){
	module.exports = { runs, pairs, rolesOf };	// for testing under node
}
