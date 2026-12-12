// @name Chaos game
// vim: noet ts=4 number
//
// Chaos game representation (CGR): each of the 4 bases owns a corner of the square ; starting
// from the centre, every base moves the point halfway towards its corner. Point i thus encodes the
// bases up to i, most recent first: the quadrant is base i, the sub-quadrant base i-1, and so on.
// So every short run of bases owns a sub-square (the faint grid shows those of 1, 2 and 3 bases):
// runs that repeat show up as clusters, runs that never occur as empty squares.
//
// Bright points: the current sequence, coloured by the base that placed them ; hollow points:
// the birth sequence ; fading points: the last few sequences shown (kept while the frame lives).
// Corners, in the roles of A, C, G, T (ctx.symbols): A bottom left, C top left, G top right, T bottom right.
// API notes: see hilbert.js.

const CORNERS = [[0, 0], [0, 1], [1, 1], [1, 0]];	// by role (index in ctx.symbols), y up
const BASE_COLORS = ['#ff5555', '#55aaff', '#ffdd55', '#55ff55'];	// by role, as in the other base-aware visualizations
const TRAIL = 5;	// earlier sequences kept

// [[x, y], …] in [0, 1]² (y up) ; roles: index of each base in the 4 symbols (-1: unknown base, skipped in place)
function chaosGame(roles){
	let x = .5, y = .5;
	return roles.map(r => {
		if(r >= 0){
			x = (x + CORNERS[r][0]) / 2;
			y = (y + CORNERS[r][1]) / 2;
		}
		return [x, y];
	});
}

const rolesOf = (seq, symbols) => Array.from(seq, ch => symbols.indexOf(ch));

if(typeof registerVisualization === 'function'){
	const SVG = 'http://www.w3.org/2000/svg';
	function svgElement(name, attributes={}){
		const el = document.createElementNS(SVG, name);
		for(const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
		return el;
	}

	let trail = [];		// earlier sequences of this creature, oldest first
	let trailOf = null;	// creature name
	let shown = null;	// sequence currently shown

	registerVisualization({
		name: 'Chaos game',

		render(root, ctx){
			const seq = ctx.sequence || '';
			const birth = ctx.birth_sequence || '';
			const symbols = ctx.symbols || 'ACGT';

			if(ctx.name !== trailOf){ trail = []; trailOf = ctx.name; shown = null; }
			if(shown !== null && shown !== seq){
				trail.push(shown);
				trail = trail.slice(-TRAIL);
			}
			shown = seq;

			const M = .06;	// margin for the corner labels
			const svg = svgElement('svg', { viewBox: `${-M} ${-M} ${1 + 2 * M} ${1 + 2 * M}`, class: 'cgr' });
			const flip = svgElement('g', { transform: 'translate(0,1) scale(1,-1)' });	// y up

			const grid = svgElement('g', { class: 'grid' });
			for(let level = 1; level <= 3; level++){
				const cells = 2 ** level;
				for(let k = 1; k < cells; k++){
					if(level > 1 && k % 2 === 0) continue;	// drawn by a coarser level
					const v = k / cells;
					const attrs = { 'stroke-width': .006 / level };
					grid.append(svgElement('line', { x1: v, y1: 0, x2: v, y2: 1, ...attrs }), svgElement('line', { x1: 0, y1: v, x2: 1, y2: v, ...attrs }));
				}
			}
			grid.appendChild(svgElement('rect', { x: 0, y: 0, width: 1, height: 1, 'stroke-width': .006, fill: 'none' }));
			flip.appendChild(grid);

			trail.forEach((old, t) => {
				const g = svgElement('g', { class: 'trail', 'fill-opacity': ((t + 1) / (trail.length + 1) * .35).toFixed(2) });
				for(const [x, y] of chaosGame(rolesOf(old, symbols))) g.appendChild(svgElement('circle', { cx: x, cy: y, r: .006 }));
				flip.appendChild(g);
			});

			const birthPoints = svgElement('g', { class: 'birth' });
			for(const [x, y] of chaosGame(rolesOf(birth, symbols))) birthPoints.appendChild(svgElement('circle', { cx: x, cy: y, r: .009 }));
			flip.appendChild(birthPoints);

			const roles = rolesOf(seq, symbols);
			const current = svgElement('g', { class: 'current' });
			chaosGame(roles).forEach(([x, y], i) => {
				if(roles[i] < 0) return;
				const dot = svgElement('circle', { cx: x, cy: y, r: .008, fill: BASE_COLORS[roles[i]] });
				const title = svgElement('title');
				title.textContent = `#${i} · last bases: …${seq.slice(Math.max(0, i - 5), i + 1)}`
					+ (seq[i] === birth[i] ? '' : ` (birth: ${birth[i] ?? '-'})`);
				dot.appendChild(title);
				current.appendChild(dot);
			});
			flip.appendChild(current);
			svg.appendChild(flip);

			// corner labels (y down here)
			CORNERS.forEach(([cx, cy], r) => {
				const label = svgElement('text', {
					x: cx ? 1 + M / 2 : -M / 2, y: cy ? -M / 2 : 1 + M / 2,
					fill: BASE_COLORS[r], class: 'corner',
				});
				label.textContent = symbols[r];
				svg.appendChild(label);
			});

			const style = document.createElement('style');
			style.textContent = `
				#root { padding: 0; }
				.cgr { display: block; width: 100%; height: 100%; }
				.cgr .grid line, .cgr .grid rect { stroke: #0f0; stroke-opacity: .25; }
				.cgr .trail { fill: #0f0; }
				.cgr .birth circle { fill: none; stroke: #ddd; stroke-opacity: .5; stroke-width: .002; }
				.cgr .corner { font-size: .05px; text-anchor: middle; dominant-baseline: central; font-weight: 700; }
			`;
			root.replaceChildren(style, svg);
		},
	});
}

if(typeof module !== 'undefined'){
	module.exports = { chaosGame, rolesOf, CORNERS };	// for testing under node
}
