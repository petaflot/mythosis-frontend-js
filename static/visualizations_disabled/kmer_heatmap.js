// @name k-mer heatmap
// vim: noet ts=4 number
//
// k-mer heatmap: how often each run of k bases (k-mer, overlapping) occurs in the sequence, as a
// 2^k × 2^k grid in the chaos game's order (see chaos_game.js): the last base of the run picks the
// quadrant, the one before it the sub-quadrant, and so on, so this is the chaos game's point cloud counted.
// "now" and "birth": counts, brighter for more ; "change": now minus birth (orange: more, blue: fewer).
// In the roles of A, C, G, T (ctx.symbols): A bottom left, C top left, G top right, T bottom right.
// API notes: see hilbert.js.

const CORNERS = [[0, 0], [0, 1], [1, 1], [1, 0]];	// by role, y up ; as in chaos_game.js

const rolesOf = (seq, symbols) => Array.from(seq, ch => symbols.indexOf(ch));

// cell [x, y] (y up, 0..2^k-1) of a k-mer given by its roles, oldest base first
function kmerCell(kmer){
	let x = 0, y = 0;
	kmer.forEach((r, depth) => {	// base `depth` sets bit `depth`: the last base the most significant one
		x |= CORNERS[r][0] << depth;
		y |= CORNERS[r][1] << depth;
	});
	return [x, y];
}

// Map "x,y" -> count of the k-mers of roles (runs with an unknown base are skipped)
function kmerCounts(roles, k){
	const counts = new Map();
	for(let i = 0; i + k <= roles.length; i++){
		const kmer = roles.slice(i, i + k);
		if(kmer.some(r => r < 0)) continue;
		const key = kmerCell(kmer).join(',');
		counts.set(key, (counts.get(key) || 0) + 1);
	}
	return counts;
}

if(typeof registerVisualization === 'function'){
	const SVG = 'http://www.w3.org/2000/svg';
	function svgElement(name, attributes={}){
		const el = document.createElementNS(SVG, name);
		for(const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
		return el;
	}

	let k = 3;
	let mode = 'now';	// 'birth', 'change'
	let lastCtx = null;

	function button(label, active, onclick){
		const b = document.createElement('button');
		b.textContent = label;
		b.className = active ? 'active' : '';
		b.onclick = onclick;
		return b;
	}

	// the k-mer of cell [x, y], in the player's symbols (inverse of kmerCell)
	function kmerAt(x, y, k, symbols){
		let out = '';
		for(let depth = 0; depth < k; depth++){
			const r = CORNERS.findIndex(([cx, cy]) => cx === ((x >> depth) & 1) && cy === ((y >> depth) & 1));
			out += symbols[r];
		}
		return out;
	}

	registerVisualization({
		name: 'k-mer heatmap',

		render(root, ctx){
			lastCtx = ctx;
			const seq = ctx.sequence || '';
			const birth = ctx.birth_sequence || '';
			const symbols = ctx.symbols || 'ACGT';
			const now = kmerCounts(rolesOf(seq, symbols), k);
			const then = kmerCounts(rolesOf(birth, symbols), k);
			const size = 2 ** k;

			const value = key => mode === 'now' ? (now.get(key) || 0) : mode === 'birth' ? (then.get(key) || 0)
				: (now.get(key) || 0) - (then.get(key) || 0);
			let scale = 1;
			for(let x = 0; x < size; x++) for(let y = 0; y < size; y++) scale = Math.max(scale, Math.abs(value(`${x},${y}`)));

			const svg = svgElement('svg', { viewBox: `-.04 -.04 ${size + .08} ${size + .08}`, class: 'kmers' });
			for(let x = 0; x < size; x++){
				for(let y = 0; y < size; y++){
					const key = `${x},${y}`;
					const v = value(key);
					const t = Math.sqrt(Math.abs(v) / scale);	// square root: the rare ones stay visible
					const fill = !v ? '#000' : mode !== 'change' ? `rgba(0,255,0,${(.12 + .88 * t).toFixed(3)})`
						: v > 0 ? `rgba(255,170,0,${(.15 + .85 * t).toFixed(3)})` : `rgba(80,140,255,${(.15 + .85 * t).toFixed(3)})`;
					const rect = svgElement('rect', { x, y: size - 1 - y, width: 1, height: 1, fill });
					const kmer = kmerAt(x, y, k, symbols);
					const title = svgElement('title');
					title.textContent = `${kmer}: ${now.get(key) || 0} now, ${then.get(key) || 0} at birth`;
					rect.appendChild(title);
					svg.appendChild(rect);
					if(k <= 2){
						const label = svgElement('text', { x: x + .5, y: size - .5 - y, class: 'label' });
						label.textContent = `${kmer} ${mode === 'change' && v > 0 ? '+' : ''}${v}`;
						svg.appendChild(label);
					}
				}
			}
			// quadrant lines
			for(let level = 1; level < k; level++){
				const step = size / 2 ** level;
				for(let v = step; v < size; v += step){
					if(level > 1 && (v / step) % 2 === 0) continue;
					svg.append(
						svgElement('line', { x1: v, y1: 0, x2: v, y2: size, 'stroke-width': .06 / level }),
						svgElement('line', { x1: 0, y1: v, x2: size, y2: v, 'stroke-width': .06 / level }),
					);
				}
			}
			svg.appendChild(svgElement('rect', { x: 0, y: 0, width: size, height: size, fill: 'none', 'stroke-width': .06 }));

			const controls = document.createElement('div');
			controls.className = 'controls';
			const rerender = () => this.render(root, lastCtx);
			controls.append(
				...[1, 2, 3, 4].map(kk => button(`k=${kk}`, k === kk, () => { k = kk; rerender(); })),
				document.createTextNode(' '),
				...[['now', 'now'], ['birth', 'birth'], ['change', 'change']].map(([m, label]) => button(label, mode === m, () => { mode = m; rerender(); })),
			);
			const info = document.createElement('div');
			info.className = 'info';
			const present = [...now.values()].length;
			info.textContent = `${present} of ${4 ** k} ${k}-mers occur now ; quadrants by last base: `
				+ CORNERS.map(([cx, cy], r) => `${symbols[r]} ${cy ? 'top' : 'bottom'} ${cx ? 'right' : 'left'}`).join(', ');

			const style = document.createElement('style');
			style.textContent = `
				#root { padding: 0; display: flex; flex-direction: column; }
				.controls { padding: 2px 4px; font-size: 12px; }
				.controls button { background: #111; color: #0f0; border: 1px solid #0f0; font: inherit; padding: 0 5px; cursor: pointer; }
				.controls button.active { background: #0a0; color: #000; }
				.info { padding: 0 4px 2px; font-size: 11px; color: rgba(0,200,0,.8); }
				.kmers { display: block; flex: 1; min-height: 0; width: 100%; }
				.kmers line, .kmers > rect:last-child { stroke: #0f0; stroke-opacity: .5; }
				.kmers rect:hover { stroke: #fff; stroke-width: .05; }
				.kmers .label { font-size: ${k === 1 ? .22 : .2}px; fill: #fff; text-anchor: middle; dominant-baseline: central;
					paint-order: stroke; stroke: #000; stroke-width: .04px; pointer-events: none; }
			`;
			root.replaceChildren(style, controls, info, svg);
		},
	});
}

if(typeof module !== 'undefined'){
	module.exports = { kmerCell, kmerCounts, rolesOf };	// for testing under node
}
