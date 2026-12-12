// @name DNA walk
// vim: noet ts=4 number
//
// DNA walk: the sequence as a path, one unit step per base ; paired bases step in opposite
// directions (in the roles of A, C, G, T of ctx.symbols: A right, T left, C up, G down), so a
// stretch where partners balance out stays put, and a bias in composition drifts away.
//
// Bright path: the current sequence, mutated bases (since birth) marked ; dim path: the birth
// sequence, the two part ways at the first mutation ; fading paths: the last few sequences shown.
// API notes: see hilbert.js.

const STEPS = [[1, 0], [0, 1], [0, -1], [-1, 0]];	// by role: A right, C up, G down, T left (y up)
const BASE_COLORS = ['#ff5555', '#55aaff', '#ffdd55', '#55ff55'];	// by role, as in the other base-aware visualizations
const TRAIL = 5;	// earlier sequences kept

// [[x, y], …]: the start, then the position after each base (unknown bases: no step)
function dnaWalk(roles){
	let x = 0, y = 0;
	const points = [[0, 0]];
	for(const r of roles){
		if(r >= 0){ x += STEPS[r][0]; y += STEPS[r][1]; }
		points.push([x, y]);
	}
	return points;
}

const rolesOf = (seq, symbols) => Array.from(seq, ch => symbols.indexOf(ch));

if(typeof registerVisualization === 'function'){
	const SVG = 'http://www.w3.org/2000/svg';
	function svgElement(name, attributes={}){
		const el = document.createElementNS(SVG, name);
		for(const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
		return el;
	}
	const polyline = (points, cls, extra={}) => svgElement('polyline', { class: cls, points: points.map(([x, y]) => `${x},${-y}`).join(' '), ...extra });

	let trail = [], trailOf = null, shown = null;	// earlier sequences of this creature (see chaos_game.js)

	registerVisualization({
		name: 'DNA walk',

		render(root, ctx){
			const seq = ctx.sequence || '';
			const birth = ctx.birth_sequence || '';
			const symbols = ctx.symbols || 'ACGT';

			if(ctx.name !== trailOf){ trail = []; trailOf = ctx.name; shown = null; }
			if(shown !== null && shown !== seq){ trail.push(shown); trail = trail.slice(-TRAIL); }
			shown = seq;

			const walk = dnaWalk(rolesOf(seq, symbols));
			const birthWalk = dnaWalk(rolesOf(birth, symbols));
			const trailWalks = trail.map(old => dnaWalk(rolesOf(old, symbols)));

			// bounding box of everything, square cells (y up: drawn at -y)
			const all = [walk, birthWalk, ...trailWalks].flat();
			const xs = all.map(p => p[0]), ys = all.map(p => -p[1]);
			const pad = 1.5;
			const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
			const w = Math.max(...xs) + pad - x0, h = Math.max(...ys) + pad - y0;
			const unit = Math.max(w, h) / 60;	// stroke and marker sizes follow the zoom

			const svg = svgElement('svg', { viewBox: `${x0} ${y0} ${w} ${h}`, class: 'walk' });

			// axes through the start
			svg.append(
				svgElement('line', { class: 'axis', x1: x0, y1: 0, x2: x0 + w, y2: 0, 'stroke-width': unit * .15 }),
				svgElement('line', { class: 'axis', x1: 0, y1: y0, x2: 0, y2: y0 + h, 'stroke-width': unit * .15 }),
			);
			trailWalks.forEach((points, t) => svg.appendChild(polyline(points, 'trail',
				{ 'stroke-opacity': ((t + 1) / (trailWalks.length + 1) * .4).toFixed(2), 'stroke-width': unit * .25 })));
			svg.appendChild(polyline(birthWalk, 'birth', { 'stroke-width': unit * .5 }));
			svg.appendChild(polyline(walk, 'current', { 'stroke-width': unit * .3 }));

			// each step of the current walk, coloured by its base ; mutated ones ringed
			const roles = rolesOf(seq, symbols);
			const marks = svgElement('g');
			roles.forEach((r, i) => {
				if(r < 0) return;
				const [x, y] = walk[i + 1];
				const mutated = seq[i] !== birth[i];
				const dot = svgElement('circle', { cx: x, cy: -y, r: unit * (mutated ? .55 : .3), fill: BASE_COLORS[r], class: mutated ? 'mutated' : '' });
				if(mutated) dot.setAttribute('stroke-width', unit * .25);
				const title = svgElement('title');
				title.textContent = `#${i} ${seq[i]} → (${x}, ${y})` + (mutated ? ` (birth: ${birth[i] ?? '-'})` : '');
				dot.appendChild(title);
				marks.appendChild(dot);
			});
			svg.appendChild(marks);
			svg.appendChild(svgElement('circle', { class: 'start', cx: 0, cy: 0, r: unit * .7, 'stroke-width': unit * .2 }));

			// legend: which way each base steps
			const legend = document.createElement('div');
			legend.className = 'legend';
			legend.innerHTML = ['→', '↑', '↓', '←'].map((arrow, r) =>
				`<span style="color:${BASE_COLORS[r]}">${arrow} ${symbols[r] ?? '?'}</span>`).join(' ')
				+ ' <span class="dimmed">— birth ; ○ start ; ringed: mutated</span>';

			const style = document.createElement('style');
			style.textContent = `
				#root { padding: 0; display: flex; flex-direction: column; }
				.walk { display: block; flex: 1; min-height: 0; width: 100%; }
				.walk polyline { fill: none; stroke-linejoin: round; }
				.walk .axis { stroke: #0f0; stroke-opacity: .2; }
				.walk .trail { stroke: #0f0; }
				.walk .birth { stroke: #ddd; stroke-opacity: .35; }
				.walk .current { stroke: #0f0; }
				.walk .mutated { stroke: #ffaa00; }	/* as edited bases in the main display */
				.walk .start { fill: none; stroke: #ddd; }
				.legend { font-size: 12px; padding: 2px 4px; }
				.legend .dimmed { color: rgba(0,128,0,0.7); }
			`;
			root.replaceChildren(style, svg, legend);
		},
	});
}

if(typeof module !== 'undefined'){
	module.exports = { dnaWalk, rolesOf };	// for testing under node
}
