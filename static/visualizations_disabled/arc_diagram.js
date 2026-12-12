// @name Arc diagram
// vim: noet ts=4 number
//
// Arc diagram: stretches of the sequence that could pair with each other, read in opposite directions,
// like the two sides of a hairpin's stem (base i pairs with j, i+1 with j-1, …). In the roles of
// A, C, G, T (ctx.symbols), A pairs with T and C with G. Each stem of at least "stem" pairs is
// drawn as arcs joining its paired bases, brighter for longer stems ; a hairpin's loop is at least
// 3 bases. Stems are found independently: they may overlap or cross.
//
// "line": the bases left to right, arcs above ; "circle": the bases around a circle (a circular genome),
// chords inside. Bases are coloured by role, the stems' bases outlined. API notes: see hilbert.js.

const BASE_COLORS = ['#ff5555', '#55aaff', '#ffdd55', '#55ff55'];	// by role, as in the other base-aware visualizations
const MIN_LOOP = 3;

const rolesOf = (seq, symbols) => Array.from(seq, ch => symbols.indexOf(ch));
const pairs = (a, b) => a >= 0 && b >= 0 && a + b === 3;	// roles 0-3 and 1-2

// maximal stems [{i, j, length}]: i..i+length-1 pairs with j..j-length+1 ; at least minLength pairs
function findStems(roles, minLength){
	const n = roles.length;
	const stems = [];
	for(let i = 0; i < n; i++){
		for(let j = n - 1; j > i + MIN_LOOP; j--){
			if(!pairs(roles[i], roles[j])) continue;
			if(i > 0 && j < n - 1 && pairs(roles[i - 1], roles[j + 1])) continue;	// not the outermost pair of its stem
			let length = 0;
			while(i + length < j - length - MIN_LOOP && pairs(roles[i + length], roles[j - length])) length++;
			if(length >= minLength) stems.push({ i, j, length });
		}
	}
	return stems;
}

if(typeof registerVisualization === 'function'){
	const SVG = 'http://www.w3.org/2000/svg';
	function svgElement(name, attributes={}){
		const el = document.createElementNS(SVG, name);
		for(const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
		return el;
	}

	let layout = 'line';	// or 'circle'
	let minLength = 5;
	let lastCtx = null;

	function button(label, active, onclick){
		const b = document.createElement('button');
		b.textContent = label;
		b.className = active ? 'active' : '';
		b.onclick = onclick;
		return b;
	}

	registerVisualization({
		name: 'Arc diagram',

		render(root, ctx){
			lastCtx = ctx;
			const seq = ctx.sequence || '';
			const symbols = ctx.symbols || 'ACGT';
			const roles = rolesOf(seq, symbols);
			const n = roles.length;
			const stems = findStems(roles, minLength);
			const longest = Math.max(minLength, ...stems.map(s => s.length));

			// base positions: line (x = i, y = 0) or circle (radius R, starting at the top, clockwise)
			const R = Math.max(n, 12) / (2 * Math.PI) * 1.4;
			const pos = i => layout === 'line' ? [i, 0]
				: [R * Math.sin(2 * Math.PI * i / n), -R * Math.cos(2 * Math.PI * i / n)];
			const viewBox = layout === 'line'
				? `-1 ${-(n / 2) - 1} ${n + 1} ${n / 2 + 3}`
				: `${-R - 2} ${-R - 2} ${2 * R + 4} ${2 * R + 4}`;
			const svg = svgElement('svg', { viewBox, class: `arcs ${layout}`, preserveAspectRatio: 'xMidYMid meet' });

			if(layout === 'circle') svg.appendChild(svgElement('circle', { class: 'backbone', cx: 0, cy: 0, r: R }));
			else svg.appendChild(svgElement('line', { class: 'backbone', x1: 0, y1: 0, x2: Math.max(n - 1, 0), y2: 0 }));

			const inStem = new Set();
			const arcs = svgElement('g', { class: 'stems' });
			stems.sort((s, t) => s.length - t.length);	// longest on top
			for(const { i, j, length } of stems){
				const g = svgElement('g', { 'stroke-opacity': (.3 + .7 * (length - minLength + 1) / (longest - minLength + 1)).toFixed(2) });
				const title = svgElement('title');
				title.textContent = `${seq.slice(i, i + length)} #${i}–${i + length - 1} ↔ #${j - length + 1}–${j} ${seq.slice(j - length + 1, j + 1)} (${length} pairs)`;
				g.appendChild(title);
				for(let k = 0; k < length; k++){
					const [x1, y1] = pos(i + k), [x2, y2] = pos(j - k);
					inStem.add(i + k); inStem.add(j - k);
					const d = layout === 'line'
						? `M${x1},${y1} A${(x2 - x1) / 2},${(x2 - x1) / 2} 0 0 1 ${x2},${y2}`	// half circle above
						: `M${x1},${y1} Q${(x1 + x2) / 4},${(y1 + y2) / 4} ${x2},${y2}`;		// chord bent towards the centre
					g.appendChild(svgElement('path', { d }));
				}
				arcs.appendChild(g);
			}
			svg.appendChild(arcs);

			const bases = svgElement('g', { class: 'bases' });
			roles.forEach((r, i) => {
				const [x, y] = pos(i);
				const dot = svgElement('circle', { cx: x, cy: y, r: .38, fill: BASE_COLORS[r] ?? '#888', class: inStem.has(i) ? 'paired' : '' });
				const title = svgElement('title');
				title.textContent = `#${i} ${seq[i]}`;
				dot.appendChild(title);
				bases.appendChild(dot);
			});
			svg.appendChild(bases);

			const controls = document.createElement('div');
			controls.className = 'controls';
			const rerender = () => this.render(root, lastCtx);
			controls.append(
				button('line', layout === 'line', () => { layout = 'line'; rerender(); }),
				button('circle', layout === 'circle', () => { layout = 'circle'; rerender(); }),
				document.createTextNode(' stem '),
				...[3, 4, 5, 6, 8].map(l => button(`≥${l}`, minLength === l, () => { minLength = l; rerender(); })),
				document.createTextNode(` ${stems.length} stem${stems.length === 1 ? '' : 's'}`),
			);

			const style = document.createElement('style');
			style.textContent = `
				#root { padding: 0; display: flex; flex-direction: column; }
				.controls { padding: 2px 4px; font-size: 12px; }
				.controls button { background: #111; color: #0f0; border: 1px solid #0f0; font: inherit; padding: 0 5px; cursor: pointer; }
				.controls button.active { background: #0a0; color: #000; }
				.arcs { display: block; flex: 1; min-height: 0; width: 100%; }
				.arcs .backbone { fill: none; stroke: #0f0; stroke-opacity: .3; stroke-width: .1; }
				.arcs .stems path { fill: none; stroke: #0f0; stroke-width: .12; }
				.arcs .stems g:hover { stroke: #fff; stroke-opacity: 1; }
				.arcs .bases .paired { stroke: #fff; stroke-width: .1; }
			`;
			root.replaceChildren(style, controls, svg);
		},
	});
}

if(typeof module !== 'undefined'){
	module.exports = { findStems, pairs, rolesOf };	// for testing under node
}
