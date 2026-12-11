// @name Phyllotaxis (flat)
// vim: noet ts=4 number
//
// JS port of parastichy.py's flat_phyllotaxis: base i sits at radius r·√i and angle i·(golden angle),
// the first base in the centre, like the florets of a sunflower head (Vogel's model).
// Faint lines join each base to its nearest neighbours, which draws the parastichies
// (the spirals the eye picks out, in Fibonacci numbers).
// Drawn as SVG: crisp at any size. API notes: see hilbert.js.

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));	// ~2.39996 rad

// [[x, y], …] for n points ; same as flat_phyllotaxis(n, r)
function flatPhyllotaxis(n, r=1){
	return Array.from({ length: n }, (_, i) => {
		const radius = r * Math.sqrt(i);
		const theta = i * GOLDEN_ANGLE;
		return [radius * Math.cos(theta), radius * Math.sin(theta)];
	});
}

// unique [i, j] pairs (i < j) joining each point to its k nearest ones ; brute force, n is small
function nearestEdges(points, k){
	const edges = new Set();
	points.forEach((p, i) => {
		points
			.map((q, j) => [j, q.reduce((sum, qd, d) => sum + (qd - p[d]) ** 2, 0)])
			.filter(([j]) => j !== i)
			.sort((a, b) => a[1] - b[1])
			.slice(0, k)
			.forEach(([j]) => edges.add(i < j ? `${i},${j}` : `${j},${i}`));
	});
	return [...edges].map(e => e.split(',').map(Number));
}

if(typeof registerVisualization === 'function'){
	const SVG = 'http://www.w3.org/2000/svg';

	function svgElement(name, attributes={}){
		const el = document.createElementNS(SVG, name);
		for(const [key, value] of Object.entries(attributes)){
			el.setAttribute(key, value);
		}
		return el;
	}

	registerVisualization({
		name: 'Phyllotaxis (flat)',

		render(root, ctx){
			const seq = ctx.sequence || '';
			const birth = ctx.birth_sequence || '';
			const classes = ctx.classes || [];
			const n = seq.length;

			// y up, as in the maths (SVG's y points down)
			const points = flatPhyllotaxis(n).map(([x, y]) => [x, -y]);
			const extent = Math.sqrt(Math.max(n - 1, 0)) + 1;	// outermost radius, plus room for a letter

			const svg = svgElement('svg', {
				viewBox: `${-extent} ${-extent} ${2 * extent} ${2 * extent}`,
				preserveAspectRatio: 'xMidYMid meet',
				class: 'phyllotaxis',
			});

			const lines = svgElement('g', { class: 'parastichies' });
			for(const [i, j] of nearestEdges(points, 4)){
				lines.appendChild(svgElement('line', {
					x1: points[i][0], y1: points[i][1], x2: points[j][0], y2: points[j][1],
				}));
			}

			const bases = svgElement('g', { class: 'bases' });
			points.forEach(([x, y], i) => {
				const text = svgElement('text', { x, y, class: 'base ' + (classes[i] || '') });
				text.textContent = seq[i];
				const title = svgElement('title');
				title.textContent = `#${i}` + (seq[i] === birth[i] ? '' : ` (birth: ${birth[i] ?? '-'})`);
				text.appendChild(title);
				bases.appendChild(text);
			});

			svg.append(lines, bases);

			const style = document.createElement('style');
			style.textContent = `
				#root { padding: 0; }
				.phyllotaxis { display: block; width: 100%; height: 100%; }
				.phyllotaxis .parastichies line { stroke: #0f0; stroke-opacity: .15; stroke-width: .04; }
				.phyllotaxis .bases { color: #0f0; }	/* inherited: the palette classes on each base override it */
				.phyllotaxis .base {
					font-size: 1.1px; text-anchor: middle; dominant-baseline: central;
					fill: currentColor;
					paint-order: stroke; stroke: #000; stroke-width: .25px;	/* halo over the lines */
				}
				/* unchanged since birth and last step: faint green, as in the Hilbert curve */
				.phyllotaxis .black-bold { color: rgba(0,128,0,0.45); }
			`;
			root.replaceChildren(style, svg);
		},
	});
}

if(typeof module !== 'undefined'){
	module.exports = { flatPhyllotaxis, nearestEdges };	// for testing under node
}
