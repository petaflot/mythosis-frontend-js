// @name Sacks spiral
// vim: noet ts=4 number
//
// Sacks spiral: base i is number i, at polar coordinates r = √i, θ = 2π·√i, on an Archimedean
// spiral (one turn per unit of radius): 0 in the centre, the perfect squares on the positive x axis.
// Prime numbers get a dim disc behind them: they gather along curves (polynomials such as
// Euler's n² + n + 41 trace them). A faint line draws the spiral itself.
// Drawn as SVG: crisp at any size. API notes: see hilbert.js.

// [[x, y], …] for numbers 0..n-1 (y up)
function sacksSpiral(n){
	return Array.from({ length: n }, (_, k) => {
		const r = Math.sqrt(k);
		const theta = 2 * Math.PI * r;
		return [r * Math.cos(theta), r * Math.sin(theta)];
	});
}

// the continuous spiral r = θ / 2π up to radius rMax, as an SVG path (y up)
function spiralPath(rMax, stepsPerTurn=96){
	const steps = Math.max(1, Math.ceil(rMax * stepsPerTurn));
	const parts = [];
	for(let s = 0; s <= steps; s++){
		const r = rMax * s / steps;
		const theta = 2 * Math.PI * r;
		parts.push(`${s ? 'L' : 'M'}${(r * Math.cos(theta)).toFixed(3)},${(r * Math.sin(theta)).toFixed(3)}`);
	}
	return parts.join('');
}

function isPrime(k){
	if(k < 2) return false;
	if(k % 2 === 0) return k === 2;
	for(let f = 3; f * f <= k; f += 2){
		if(k % f === 0) return false;
	}
	return true;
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
		name: 'Sacks spiral',

		render(root, ctx){
			const seq = ctx.sequence || '';
			const birth = ctx.birth_sequence || '';
			const classes = ctx.classes || [];
			const n = seq.length;

			// y up, as in the maths (SVG's y points down)
			const points = sacksSpiral(n).map(([x, y]) => [x, -y]);
			const rMax = Math.sqrt(Math.max(n - 1, 0));
			const extent = rMax + .8;	// outermost radius, plus room for a letter

			const svg = svgElement('svg', {
				viewBox: `${-extent} ${-extent} ${2 * extent} ${2 * extent}`,
				preserveAspectRatio: 'xMidYMid meet',
				class: 'sacks',
			});

			// the spiral, mirrored like the points (y up)
			const curve = svgElement('path', { class: 'curve', d: spiralPath(rMax), transform: 'scale(1,-1)' });

			const primes = svgElement('g', { class: 'primes' });
			points.forEach(([x, y], k) => {
				if(isPrime(k)){
					primes.appendChild(svgElement('circle', { cx: x, cy: y, r: .42 }));
				}
			});

			const bases = svgElement('g', { class: 'bases' });
			points.forEach(([x, y], k) => {
				const text = svgElement('text', { x, y, class: 'base ' + (classes[k] || '') });
				text.textContent = seq[k];
				const title = svgElement('title');
				const square = Number.isInteger(Math.sqrt(k)) ? ' (square)' : '';
				title.textContent = `#${k} · n = ${k}${isPrime(k) ? ' (prime)' : square}`
					+ (seq[k] === birth[k] ? '' : ` (birth: ${birth[k] ?? '-'})`);
				text.appendChild(title);
				bases.appendChild(text);
			});

			svg.append(curve, primes, bases);

			const style = document.createElement('style');
			style.textContent = `
				#root { padding: 0; }
				.sacks { display: block; width: 100%; height: 100%; }
				.sacks .curve { fill: none; stroke: #0f0; stroke-opacity: .18; stroke-width: .035; }
				.sacks .primes circle { fill: #0f0; fill-opacity: .16; }
				.sacks .bases { color: #0f0; }	/* inherited: the palette classes on each base override it */
				.sacks .base {
					font-size: .7px; text-anchor: middle; dominant-baseline: central;
					fill: currentColor;
					paint-order: stroke; stroke: #000; stroke-width: .16px;	/* halo over the spiral */
				}
				/* unchanged since birth and last step: faint green, as in the Hilbert curve */
				.sacks .black-bold { color: rgba(0,128,0,0.45); }
			`;
			root.replaceChildren(style, svg);
		},
	});
}

if(typeof module !== 'undefined'){
	module.exports = { sacksSpiral, spiralPath, isPrime };	// for testing under node
}
