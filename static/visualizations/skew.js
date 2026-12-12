// @name Cumulative skew
// vim: noet ts=4 number
//
// Cumulative skew along the sequence: a running count of one base minus its partner, for both pairs.
// In the roles of A, C, G, T (ctx.symbols): G − C and A − T. A balanced stretch keeps the line flat ;
// a stretch rich in one partner climbs or falls. In real genomes the minimum and maximum of the
// G − C skew mark where copying the chromosome starts and ends: here they are marked (▼ min, ▲ max)
// to see how mutations move them. Solid: now ; dashed: at birth. Below: the count of each base.
// API notes: see hilbert.js.

const BASE_COLORS = ['#ff5555', '#55aaff', '#ffdd55', '#55ff55'];	// by role, as in the other base-aware visualizations
const SKEWS = [	// [role counted +1, role counted -1, colour]
	[2, 1, '#ffdd55'],	// G − C
	[0, 3, '#ff5555'],	// A − T
];

const rolesOf = (seq, symbols) => Array.from(seq, ch => symbols.indexOf(ch));

// [0, s1, s2, …]: the skew after each base
function cumulativeSkew(roles, plus, minus){
	const out = [0];
	for(const r of roles) out.push(out[out.length - 1] + (r === plus) - (r === minus));
	return out;
}

if(typeof registerVisualization === 'function'){
	const SVG = 'http://www.w3.org/2000/svg';
	function svgElement(name, attributes={}){
		const el = document.createElementNS(SVG, name);
		for(const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
		return el;
	}

	registerVisualization({
		name: 'Cumulative skew',

		render(root, ctx){
			const seq = ctx.sequence || '';
			const birth = ctx.birth_sequence || '';
			const symbols = ctx.symbols || 'ACGT';
			const now = rolesOf(seq, symbols), then = rolesOf(birth, symbols);
			const lines = SKEWS.map(([plus, minus, color]) => ({
				plus, minus, color,
				now: cumulativeSkew(now, plus, minus),
				then: cumulativeSkew(then, plus, minus),
			}));

			const n = Math.max(seq.length, birth.length, 1);
			const all = lines.flatMap(l => [...l.now, ...l.then]);
			const lo = Math.min(-1, ...all), hi = Math.max(1, ...all);
			// plot in a W x H box ; y up
			const W = 100, H = 60, PADL = 7, PADB = 5, PADT = 3;
			const X = i => PADL + i / n * (W - PADL - 1);
			const Y = v => PADT + (hi - v) / (hi - lo) * (H - PADT - PADB);
			const svg = svgElement('svg', { viewBox: `0 0 ${W} ${H}`, class: 'skew' });

			// grid: zero line, y labels at lo / 0 / hi, a tick every 10 bases (every 50 past 100)
			svg.appendChild(svgElement('line', { class: 'zero', x1: PADL, y1: Y(0), x2: W - 1, y2: Y(0) }));
			for(const v of new Set([lo, 0, hi])){
				const t = svgElement('text', { x: PADL - 1, y: Y(v), class: 'ylabel' });
				t.textContent = v;
				svg.appendChild(t);
			}
			const tick = n > 100 ? 50 : 10;
			for(let i = 0; i <= n; i += tick){
				svg.appendChild(svgElement('line', { class: 'tick', x1: X(i), y1: PADT, x2: X(i), y2: H - PADB }));
				const t = svgElement('text', { x: X(i), y: H - PADB + 2.5, class: 'xlabel' });
				t.textContent = i;
				svg.appendChild(t);
			}

			for(const l of lines){
				const points = values => values.map((v, i) => `${X(i).toFixed(2)},${Y(v).toFixed(2)}`).join(' ');
				svg.appendChild(svgElement('polyline', { points: points(l.then), stroke: l.color, class: 'then' }));
				svg.appendChild(svgElement('polyline', { points: points(l.now), stroke: l.color, class: 'now' }));
			}

			// min / max of the first skew (G − C), now and at birth
			const gc = lines[0];
			for(const [values, cls] of [[gc.then, 'then'], [gc.now, 'now']]){
				if(values.length < 2) continue;
				for(const [v, mark, dy, what] of [[Math.min(...values), '▼', 2.2, 'minimum'], [Math.max(...values), '▲', -1.2, 'maximum']]){
					const i = values.indexOf(v);	// first one ; values[i] is the skew after base #i-1
					const t = svgElement('text', { x: X(i), y: Y(v) + dy, class: `mark ${cls}` });	// ▼ below the line, ▲ above
					t.textContent = mark;
					const title = svgElement('title');
					title.textContent = `${what} ${v} ${i ? `after base #${i - 1}` : 'at the start'}${cls === 'then' ? ' (at birth)' : ''}`;
					t.appendChild(title);
					svg.appendChild(t);
				}
			}

			// legend and composition
			const legend = document.createElement('div');
			legend.className = 'legend';
			const count = (roles, r) => roles.filter(x => x === r).length;
			legend.innerHTML = lines.map(l => `<span style="color:${l.color}">— ${symbols[l.plus]} − ${symbols[l.minus]}</span>`).join(' ')
				+ ' <span class="dimmed">(dashed: birth)</span><br>'
				+ [0, 1, 2, 3].map(r => {
					const c = count(now, r), b = count(then, r);
					return `<span style="color:${BASE_COLORS[r]}">${symbols[r]} ${c}</span>` + (c !== b ? `<span class="dimmed"> (${b})</span>` : '');
				}).join(' ') + (seq ? ` <span class="dimmed">of ${seq.length}</span>` : '');

			const style = document.createElement('style');
			style.textContent = `
				#root { padding: 0; display: flex; flex-direction: column; }
				.skew { display: block; flex: 1; min-height: 0; width: 100%; }
				.skew polyline { fill: none; vector-effect: non-scaling-stroke; }
				.skew .now { stroke-width: 1.5; }
				.skew .then { stroke-width: 1; stroke-dasharray: 3 3; stroke-opacity: .55; }
				.skew .zero { stroke: #0f0; stroke-opacity: .5; vector-effect: non-scaling-stroke; }
				.skew .tick { stroke: #0f0; stroke-opacity: .12; vector-effect: non-scaling-stroke; }
				.skew text { fill: #0a0; font-size: 2.4px; }
				.skew .ylabel { text-anchor: end; dominant-baseline: central; }
				.skew .xlabel { text-anchor: middle; }
				.skew .mark { fill: #ffdd55; text-anchor: middle; font-size: 2.6px; }
				.skew .mark.then { fill-opacity: .5; }
				.legend { font-size: 12px; padding: 2px 4px; }
				.legend .dimmed { color: rgba(0,128,0,0.8); }
			`;
			root.replaceChildren(style, svg, legend);
		},
	});
}

if(typeof module !== 'undefined'){
	module.exports = { cumulativeSkew, rolesOf };	// for testing under node
}
