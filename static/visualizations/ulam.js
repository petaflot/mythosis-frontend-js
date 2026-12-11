// @name Ulam spiral
// vim: noet ts=4 number
//
// Ulam spiral: base i is number i+1, the numbers wound in a square spiral out from 1 in the centre
// (right, up, left, down, the sides growing by one every second turn). Prime numbers get a dim
// square behind them: on Ulam's spiral they line up along diagonals.
// A faint line follows the spiral from one base to the next.
// Drawn as SVG: crisp at any size. API notes: see hilbert.js.

// [[x, y], …] for numbers 1..n (y up) ; 1 at the origin, 2 on its right, then counterclockwise
function ulamSpiral(n){
	const points = [];
	const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]];
	let x = 0, y = 0, d = 0, side = 1;
	while(points.length < n){
		for(let turn = 0; turn < 2; turn++){	// two sides of each length
			for(let s = 0; s < side; s++){
				if(points.length >= n) return points;
				points.push([x, y]);
				x += directions[d][0];
				y += directions[d][1];
			}
			d = (d + 1) % 4;
		}
		side++;
	}
	return points;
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
		name: 'Ulam spiral',

		render(root, ctx){
			const seq = ctx.sequence || '';
			const birth = ctx.birth_sequence || '';
			const classes = ctx.classes || [];
			const n = seq.length;

			// y up, as in the maths (SVG's y points down)
			const points = ulamSpiral(n).map(([x, y]) => [x, -y]);
			const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
			const [x0, x1] = n ? [Math.min(...xs) - .5, Math.max(...xs) + .5] : [-.5, .5];
			const [y0, y1] = n ? [Math.min(...ys) - .5, Math.max(...ys) + .5] : [-.5, .5];

			const svg = svgElement('svg', {
				viewBox: `${x0 - .2} ${y0 - .2} ${x1 - x0 + .4} ${y1 - y0 + .4}`,
				preserveAspectRatio: 'xMidYMid meet',
				class: 'ulam',
			});

			const primes = svgElement('g', { class: 'primes' });
			points.forEach(([x, y], i) => {
				if(isPrime(i + 1)){
					primes.appendChild(svgElement('rect', { x: x - .45, y: y - .45, width: .9, height: .9, rx: .12 }));
				}
			});

			const path = svgElement('polyline', {
				class: 'path',
				points: points.map(([x, y]) => `${x},${y}`).join(' '),
			});

			const bases = svgElement('g', { class: 'bases' });
			points.forEach(([x, y], i) => {
				const text = svgElement('text', { x, y, class: 'base ' + (classes[i] || '') });
				text.textContent = seq[i];
				const title = svgElement('title');
				title.textContent = `#${i} · n = ${i + 1}${isPrime(i + 1) ? ' (prime)' : ''}`
					+ (seq[i] === birth[i] ? '' : ` (birth: ${birth[i] ?? '-'})`);
				text.appendChild(title);
				bases.appendChild(text);
			});

			svg.append(primes, path, bases);

			const style = document.createElement('style');
			style.textContent = `
				#root { padding: 0; }
				.ulam { display: block; width: 100%; height: 100%; }
				.ulam .primes rect { fill: #0f0; fill-opacity: .14; }
				.ulam .path { fill: none; stroke: #0f0; stroke-opacity: .2; stroke-width: .04; stroke-linejoin: round; }
				.ulam .bases { color: #0f0; }	/* inherited: the palette classes on each base override it */
				.ulam .base {
					font-size: .75px; text-anchor: middle; dominant-baseline: central;
					fill: currentColor;
					paint-order: stroke; stroke: #000; stroke-width: .18px;	/* halo over the path */
				}
				/* unchanged since birth and last step: faint green, as in the Hilbert curve */
				.ulam .black-bold { color: rgba(0,128,0,0.45); }
			`;
			root.replaceChildren(style, svg);
		},
	});
}

if(typeof module !== 'undefined'){
	module.exports = { ulamSpiral, isPrime };	// for testing under node
}
