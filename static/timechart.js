// vim: noet ts=4 number
/*
 * time series chart on a canvas, shared by the environment statistics and god mode graphs
 *
 * y axis: linear or exponential (logarithmic: each gridline is 10x the one below ; plotted as
 * log10(1 + value) so that zero still shows, at the bottom) ;
 * x axis: wheel to zoom in time around the pointer, drag to pan, double-click (or the reset button)
 * to see the whole history again. Zoomed in at the right edge, the view follows new samples.
 *
 * markup (ids given in opts): a container (position: relative) holding the canvas and a tooltip div,
 * plus the linear / exponential / reset zoom buttons
 *
 * data, read at each draw (the owner appends to its arrays, then calls update()):
 *	times: [timestamp (s), ...]
 *	series: [{name, color, values: [...]}, ...]	lines, one value per sample
 *	bands: [{color, lo: [...], hi: [...]}, ...]	filled zones, drawn under the lines
 */
class TimeChart {
	static MIN_SPAN = 10;	// seconds: the most one can zoom in
	static PAD = {left: 46, right: 8, top: 8, bottom: 20};
	static OVERLAP_PX = 2;	// traces this close at a sample are drawn over each other: all listed in the tooltip
	static TIME_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 3*3600, 6*3600, 12*3600, 86400];

	/*
	 * opts: {container, canvas, tooltip, linearBtn, expBtn, resetBtn: elements ;
	 *	storageKey: remembers the y mode ; emptyText() ; tooltipLines(i, nearest, under): lines of the tooltip for sample i
	 *	(under: the series drawn at the pointer, overlapping the nearest one, nearest included)}
	 */
	constructor(opts){
		this.opts = opts;
		this.container = opts.container;
		this.canvas = opts.canvas;
		this.tooltip = opts.tooltip;
		this.ctx = this.canvas.getContext('2d');
		this.data = {times: [], series: [], bands: []};
		this.view = null;	// null: whole history ; {x0, x1, follow}: zoomed in (follow: keep the right edge on the latest sample)
		this.hover = null;	// pointer position over the canvas, in CSS pixels
		this.drag = null;
		this.highlighted = null;	// series index drawn on top, the others dimmed

		this.listen();
		opts.linearBtn.onclick = () => this.setYMode(false);
		opts.expBtn.onclick = () => this.setYMode(true);
		opts.resetBtn.onclick = () => { this.view = null; this.draw(); };
		new ResizeObserver(() => this.draw()).observe(this.container);
		this.setYMode(localStorage.getItem(opts.storageKey) === 'exp');
	}

	/* after the data changed */
	update(){
		if(this.view && this.view.follow){
			const span = this.view.x1 - this.view.x0;
			const f1 = this.fullRange()[1];
			this.setView(f1 - span, f1);
		}
		this.draw();
	}

	highlight(index){
		this.highlighted = index;
		this.draw();
	}

	setYMode(exp){
		this.logScale = exp;
		localStorage.setItem(this.opts.storageKey, exp ? 'exp' : 'linear');
		this.opts.linearBtn.classList.toggle('active', !exp);
		this.opts.expBtn.classList.toggle('active', exp);
		this.draw();
	}

	/*
	 * x range (zoom and pan)
	 */
	fullRange(){
		const times = this.data.times;
		if(!times.length) return [0, 1];
		const t0 = times[0], t1 = times[times.length - 1];
		return t1 > t0 ? [t0, t1] : [t0 - TimeChart.MIN_SPAN / 2, t0 + TimeChart.MIN_SPAN / 2];
	}

	xRange(){
		return this.view ? [this.view.x0, this.view.x1] : this.fullRange();
	}

	setView(x0, x1){
		const [f0, f1] = this.fullRange();
		const span = Math.max(TimeChart.MIN_SPAN, x1 - x0);
		if(span >= f1 - f0){ this.view = null; return; }	// zoomed out to everything
		if(x0 < f0) x0 = f0;
		if(x0 + span > f1) x0 = f1 - span;
		this.view = {x0, x1: x0 + span, follow: x0 + span >= f1 - 1e-6};
	}

	plotWidth(){ return this.container.clientWidth - TimeChart.PAD.left - TimeChart.PAD.right; }
	plotHeight(){ return this.container.clientHeight - TimeChart.PAD.top - TimeChart.PAD.bottom; }

	timeAt(px){	// CSS px from the canvas' left edge -> timestamp
		const [x0, x1] = this.xRange();
		return x0 + (px - TimeChart.PAD.left) / this.plotWidth() * (x1 - x0);
	}

	listen(){
		const c = this.container;
		c.addEventListener('wheel', e => {
			if(!this.data.times.length) return;
			e.preventDefault();
			const t = this.timeAt(Math.min(Math.max(e.offsetX, TimeChart.PAD.left), TimeChart.PAD.left + this.plotWidth()));
			const [x0, x1] = this.xRange();
			const factor = Math.exp((e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * 0.0015);	// > 1: zoom out
			this.setView(t - (t - x0) * factor, t + (x1 - t) * factor);
			this.draw();
		}, {passive: false});

		c.addEventListener('pointerdown', e => {
			if(!this.view || e.button !== 0) return;
			this.drag = {x: e.clientX, x0: this.view.x0, x1: this.view.x1};
			c.setPointerCapture(e.pointerId);
			c.classList.add('dragging');
		});
		c.addEventListener('pointermove', e => {
			this.hover = {x: e.offsetX, y: e.offsetY};
			if(this.drag){
				const d = this.drag;
				const dt = (e.clientX - d.x) / this.plotWidth() * (d.x1 - d.x0);
				this.setView(d.x0 - dt, d.x1 - dt);
			}
			this.draw();
		});
		const endDrag = () => { this.drag = null; c.classList.remove('dragging'); };
		c.addEventListener('pointerup', endDrag);
		c.addEventListener('pointercancel', endDrag);
		c.addEventListener('pointerleave', () => { this.hover = null; if(!this.drag) this.draw(); });
		c.addEventListener('dblclick', () => { this.view = null; this.draw(); });
	}

	/*
	 * y scale
	 */
	yValue(v){
		return this.logScale ? Math.log10(1 + Math.max(0, v)) : v;
	}

	static niceStep(raw){
		const p = 10 ** Math.floor(Math.log10(raw));
		const m = raw / p;
		return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
	}

	yTicks(maxValue){	// gridlines from 0 up to the first one at or above maxValue (the top of the graph)
		const top = Math.max(maxValue, 1);
		const ticks = [0];
		if(this.logScale){
			const mantissas = top < 100 ? [1, 2, 5] : [1];	// few decades: in-between gridlines too
			for(let d = 1; ticks[ticks.length - 1] < top; d *= 10)
				for(const m of mantissas) if(ticks[ticks.length - 1] < top) ticks.push(m * d);
		} else {
			const step = Math.max(1, TimeChart.niceStep(top / 5));	// counts are whole numbers
			while(ticks[ticks.length - 1] < top) ticks.push(ticks[ticks.length - 1] + step);
		}
		return ticks;
	}

	/*
	 * time axis
	 */
	static timeLabel(t, step){
		const pad2 = n => String(n).padStart(2, '0');
		const d = new Date(t * 1000);
		const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
		if(step >= 86400) return `${d.getMonth() + 1}/${d.getDate()}`;
		return step < 60 ? `${hm}:${pad2(d.getSeconds())}` : hm;
	}

	lowerBound(t){	// first sample index with times[i] >= t
		const times = this.data.times;
		let lo = 0, hi = times.length;
		while(lo < hi){
			const mid = (lo + hi) >> 1;
			if(times[mid] < t) lo = mid + 1; else hi = mid;
		}
		return lo;
	}

	/*
	 * drawing
	 */
	draw(){
		const {ctx, canvas, container} = this;
		const PAD = TimeChart.PAD;
		const {times, series, bands} = this.data;
		const dpr = window.devicePixelRatio || 1;
		const W = container.clientWidth, H = container.clientHeight;
		if(canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)){
			canvas.width = Math.round(W * dpr);
			canvas.height = Math.round(H * dpr);
		}
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, W, H);
		ctx.font = '11px monospace';
		const pw = this.plotWidth(), ph = this.plotHeight();
		if(pw <= 0 || ph <= 0) return;

		if(!times.length){
			ctx.fillStyle = '#090';
			ctx.textBaseline = 'alphabetic';
			ctx.textAlign = 'left';
			ctx.fillText(this.opts.emptyText ? this.opts.emptyText() : 'waiting for the first sample…', PAD.left, PAD.top + 14);
			this.tooltip.hidden = true;
			return;
		}

		const [x0, x1] = this.xRange();
		const i0 = Math.max(0, this.lowerBound(x0) - 1);	// one sample beyond each edge: lines reach the borders
		const i1 = Math.min(times.length, this.lowerBound(x1) + 1);

		let maxValue = 0;
		for(const s of series) for(let i = i0; i < i1; i++) if(s.values[i] > maxValue) maxValue = s.values[i];
		for(const b of bands) for(let i = i0; i < i1; i++) if(b.hi[i] > maxValue) maxValue = b.hi[i];
		const ticks = this.yTicks(maxValue);
		const yMax = this.yValue(ticks[ticks.length - 1]);

		const X = t => PAD.left + (t - x0) / (x1 - x0) * pw;
		const Y = v => PAD.top + ph - this.yValue(v) / yMax * ph;

		// grid and axes
		ctx.strokeStyle = '#0f02';
		ctx.fillStyle = '#090';
		ctx.lineWidth = 1;
		ctx.textAlign = 'right';
		ctx.textBaseline = 'middle';
		for(const t of ticks){
			const y = Math.round(Y(t)) + .5;
			ctx.beginPath(); ctx.moveTo(PAD.left, y); ctx.lineTo(PAD.left + pw, y); ctx.stroke();
			ctx.fillText(t >= 10000 ? t.toExponential(0).replace('+', '') : String(t), PAD.left - 4, y);
		}
		const step = TimeChart.TIME_STEPS.find(s => (x1 - x0) / s <= pw / 70) || 86400 * Math.ceil((x1 - x0) / 86400 / (pw / 70));
		ctx.textAlign = 'center';
		ctx.textBaseline = 'top';
		const tz = new Date().getTimezoneOffset() * 60;	// ticks on round local times
		for(let t = Math.ceil((x0 - tz) / step) * step + tz; t <= x1; t += step){	// local = UTC - tz
			const x = Math.round(X(t)) + .5;
			ctx.beginPath(); ctx.moveTo(x, PAD.top); ctx.lineTo(x, PAD.top + ph); ctx.stroke();
			ctx.fillText(TimeChart.timeLabel(t, step), x, PAD.top + ph + 4);
		}
		ctx.strokeStyle = '#0f0';
		ctx.strokeRect(PAD.left + .5, PAD.top + .5, pw, ph);

		// at most ~2 points per pixel column, always ending on the last visible sample
		const stride = Math.max(1, Math.floor((i1 - i0) / (pw * 2)));
		const indices = [];
		for(let i = i0; i < i1; i += stride) indices.push(i);
		if(indices[indices.length - 1] !== i1 - 1) indices.push(i1 - 1);

		ctx.save();
		ctx.beginPath(); ctx.rect(PAD.left, PAD.top, pw, ph); ctx.clip();
		for(const b of bands){
			ctx.fillStyle = b.color;
			ctx.beginPath();
			indices.forEach((i, k) => k ? ctx.lineTo(X(times[i]), Y(b.hi[i])) : ctx.moveTo(X(times[i]), Y(b.hi[i])));
			for(let k = indices.length - 1; k >= 0; k--) ctx.lineTo(X(times[indices[k]]), Y(b.lo[indices[k]]));
			ctx.closePath();
			ctx.fill();
		}
		const order = series.map((_, r) => r);
		const hl = this.highlighted;
		if(hl !== null && hl < series.length){ order.splice(hl, 1); order.push(hl); }	// on top
		for(const r of order){
			const s = series[r];
			ctx.strokeStyle = s.color;
			ctx.globalAlpha = hl === null || hl === r ? 1 : .25;
			ctx.lineWidth = hl === r ? 2.5 : (s.width || 1.25);
			ctx.beginPath();
			indices.forEach((i, k) => k ? ctx.lineTo(X(times[i]), Y(s.values[i])) : ctx.moveTo(X(times[i]), Y(s.values[i])));
			ctx.stroke();
		}
		ctx.restore();
		ctx.globalAlpha = 1;

		this.drawHover(X, Y, x0, x1);
	}

	drawHover(X, Y, x0, x1){
		const {ctx, hover, tooltip} = this;
		const {times, series} = this.data;
		const PAD = TimeChart.PAD;
		const inPlot = hover && hover.x >= PAD.left && hover.x <= PAD.left + this.plotWidth()
			&& hover.y >= PAD.top && hover.y <= PAD.top + this.plotHeight();
		if(!inPlot || this.drag || !series.length){ tooltip.hidden = true; return; }

		// nearest sample in time, then the series nearest to the pointer
		const t = this.timeAt(hover.x);
		let i = this.lowerBound(t);
		if(i >= times.length || (i > 0 && t - times[i - 1] < times[i] - t)) i--;
		if(times[i] < x0 || times[i] > x1){ tooltip.hidden = true; return; }
		let nearest = 0, best = Infinity;
		series.forEach((s, r) => {
			const d = Math.abs(Y(s.values[i]) - hover.y);
			if(d < best){ best = d; nearest = r; }
		});
		// every series whose trace overlaps the nearest one there (same pixels): all of them are under the pointer
		const yNearest = Y(series[nearest].values[i]);
		const under = series.map((s, r) => r).filter(r => Math.abs(Y(series[r].values[i]) - yNearest) <= TimeChart.OVERLAP_PX);

		const x = Math.round(X(times[i])) + .5;
		ctx.strokeStyle = '#0f08';
		ctx.lineWidth = 1;
		ctx.beginPath(); ctx.moveTo(x, PAD.top); ctx.lineTo(x, PAD.top + this.plotHeight()); ctx.stroke();
		ctx.fillStyle = series[nearest].color;
		ctx.beginPath(); ctx.arc(X(times[i]), yNearest, 3.5, 0, 2 * Math.PI); ctx.fill();

		const d = new Date(times[i] * 1000);
		tooltip.innerHTML = '';
		const when = document.createElement('div');
		when.textContent = `${d.toLocaleDateString()} ${d.toTimeString().slice(0, 8)}`;
		tooltip.append(when);
		const lines = this.opts.tooltipLines ? this.opts.tooltipLines(i, nearest, under)
			: under.map(r => ({color: series[r].color, text: `${series[r].name}: ${series[r].values[i]}`,
				strong: r === nearest && under.length > 1}));
		// many lines: in columns, as many rows each as the chart's height allows
		const body = document.createElement('div');
		tooltip.append(body);
		for(const line of lines){
			const div = document.createElement('div');
			if(line.color){
				const swatch = document.createElement('span');
				swatch.className = 'chart-swatch';
				swatch.style.background = line.color;
				div.append(swatch, ' ');
			}
			div.append(line.text);
			if(line.strong) div.className = 'strong';
			body.append(div);
		}
		body.className = '';
		body.style.gridTemplateRows = '';
		tooltip.hidden = false;
		const h = this.container.clientHeight;
		if(tooltip.offsetHeight > h && body.firstChild){
			const lineHeight = body.firstChild.offsetHeight || 12;
			const rows = Math.max(1, Math.floor((h - (tooltip.offsetHeight - body.offsetHeight)) / lineHeight));
			body.className = 'chart-tooltip-columns';
			body.style.gridTemplateRows = `repeat(${rows}, auto)`;
		}
		const w = this.container.clientWidth;
		const left = hover.x + 12 + tooltip.offsetWidth > w ? hover.x - 12 - tooltip.offsetWidth : hover.x + 12;
		tooltip.style.left = `${Math.max(0, left)}px`;
		tooltip.style.top = `${Math.max(0, Math.min(hover.y - tooltip.offsetHeight - 8, h - tooltip.offsetHeight))}px`;
	}
}
