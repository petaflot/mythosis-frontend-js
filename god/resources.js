// vim: noet ts=4 number
/*
 * god mode: history of every resource's count (see timechart.js), and free resource edits
 * (see /api/god/resources in serve.py) ; served (see god_file in serve.py), and the data, to god mode accounts only
 *
 * resources are the elements of atomic number 1, 2, ... (named after mendeleiev.py, by number alone past it),
 * coloured by hue from red (the first one) to blue (the last one)
 */
(() => {
	const API = '/api/god/resources';
	const POLL_MS = 5000;	// the server samples every 5 s (broadcast tick) and after each edit
	const ADJUST_MAX = 1000;	// GOD_ADJUST_MAX in serve.py

	const $ = id => document.getElementById(id);
	const errorBox = $('godError');
	const table = $('godResources');
	const amountInput = $('godAmount');
	if(!$('godChart')) return;

	let resources = [];	// [{z, symbol, name}], in server order
	let labels = [];
	let colors = [];
	let current = [];	// latest counts (also right after an edit)
	let lastTs = null;
	let polling = null;
	let sorter = null;

	const chart = new TimeChart({
		container: $('godChart'), canvas: $('godCanvas'), tooltip: $('godTooltip'),
		linearBtn: $('godLinearBtn'), expBtn: $('godExpBtn'), resetBtn: $('godResetZoomBtn'),
		storageKey: 'god-ymode',
		emptyText: () => resources.length ? 'waiting for the first sample…' : 'no resources',
	});

	/* hue from red (0°) to blue (240°) */
	function makeColors(n){
		return Array.from({length: n}, (_, i) => `hsl(${n > 1 ? Math.round(240 * i / (n - 1)) : 0}, 95%, 60%)`);
	}

	const label = res => res.symbol ? `${res.symbol} ${res.name}` : `#${res.z}`;

	/*
	 * data
	 */
	async function poll(){
		let resp, data;
		try {
			resp = await fetch(lastTs === null ? API : `${API}?since=${lastTs}`, {credentials: 'same-origin'});
			data = await resp.json();
		} catch(e){
			errorBox.textContent = 'resource history unavailable (network error)';
			return;
		}
		if(!resp.ok){
			errorBox.textContent = data.error || `resource history unavailable (${resp.status})`;
			if([403, 404].includes(resp.status)) stopPolling();	// god mode was disabled for this account
			return;
		}
		errorBox.textContent = '';

		const d = chart.data;
		if(JSON.stringify(data.resources) !== JSON.stringify(resources)){	// first call, or the server restarted with other resources
			resources = data.resources;
			labels = resources.map(label);
			colors = makeColors(resources.length);
			d.times = [];
			d.series = resources.map((_, r) => ({name: labels[r], color: colors[r], values: []}));
			buildTable();
			if(lastTs !== null){ lastTs = null; return poll(); }	// fetch the whole history of the new resources
		}
		if(data.history.length && d.times.length && data.history[0][0] < d.times[d.times.length - 1]){
			d.times = [];	// the server restarted: history starts over
			d.series.forEach(s => s.values = []);
		}
		for(const [t, counts] of data.history){
			d.times.push(t);
			counts.forEach((v, r) => d.series[r].values.push(v));
		}
		if(d.times.length) lastTs = d.times[d.times.length - 1];
		current = data.now;
		updateTable();
		chart.update();
	}

	function startPolling(){
		poll();
		polling = setInterval(poll, POLL_MS);
	}
	function stopPolling(){
		clearInterval(polling);
		polling = null;
	}

	/*
	 * resource table: sortable (see sortable.js) ; add or remove, free of charge
	 */
	function buildTable(){
		table.innerHTML = '';
		const head = table.createTHead().insertRow();
		head.innerHTML = '<th class="nosort"></th><th title="Atomic number">Z</th><th title="Symbol">S</th>'
			+ '<th>Resource</th>'
			+ '<th>Count <small id="godTotal"></small></th><th class="nosort god-btn"></th><th class="nosort god-btn"></th>';
		const body = table.createTBody();
		resources.forEach((res, i) => {
			const row = body.insertRow();
			row.dataset.index = i;
			const swatch = row.insertCell();
			swatch.innerHTML = '<span class="chart-swatch"></span>';
			swatch.firstChild.style.background = colors[i];
			row.insertCell().textContent = res.z;
			// past the list of names: no symbol, the number for a name ; sorted after the named ones, by number
			const symbol = row.insertCell();
			symbol.className = 'god-symbol';
			symbol.textContent = res.symbol || '';
			symbol.dataset.sort = res.symbol || `~${res.z}`;
			const name = row.insertCell();
			name.textContent = res.name || `#${res.z}`;
			name.dataset.sort = res.name || `~${res.z}`;
			row.insertCell().className = 'god-count';
			for(const sign of [-1, 1]){
				const btn = document.createElement('button');
				btn.textContent = sign < 0 ? '−' : '+';
				btn.title = `${sign < 0 ? 'Remove' : 'Add'} ${labels[i]} (as many as "amount")`;
				btn.onclick = () => adjust(i, sign, btn);
				const cell = row.insertCell();
				cell.className = 'god-btn';
				cell.appendChild(btn);
			}
			row.onmouseenter = () => chart.highlight(i);
			row.onmouseleave = () => chart.highlight(null);
		});
		if(!resources.length){
			const row = body.insertRow();
			row.className = 'nosort';
			const cell = row.insertCell();
			cell.colSpan = 7;
			cell.textContent = 'This environment has no resources.';
		}
		sorter = makeSortable(table, 'god-sort2');
	}

	function updateTable(){
		table.querySelectorAll('tbody tr[data-index]').forEach(row => {
			row.querySelector('.god-count').textContent = current[row.dataset.index] ?? '';
		});
		const total = $('godTotal');
		if(total) total.textContent = `(${current.reduce((a, b) => a + b, 0)})`;
		sorter?.resort();	// sorted by count, the order may have changed
	}

	async function adjust(index, sign, btn){
		const amount = Number(amountInput.value);
		if(!Number.isInteger(amount) || amount < 1 || amount > ADJUST_MAX){
			errorBox.textContent = `amount must be a whole number between 1 and ${ADJUST_MAX}`;
			return;
		}
		btn.disabled = true;
		try {
			const resp = await fetch(API, {
				method: 'POST',
				credentials: 'same-origin',
				headers: {'Content-Type': 'application/json'},
				body: JSON.stringify({resource: index, delta: sign * amount}),
			});
			const result = await resp.json().catch(() => ({}));
			if(!resp.ok){
				errorBox.textContent = result.error || `failed (${resp.status})`;
				if([403, 404].includes(resp.status)) stopPolling();
				return;
			}
			errorBox.textContent = (result.applied !== sign * amount)
				? `only ${Math.abs(result.applied)} ${labels[index]} could be removed (counts never go below 0)` : '';
			await poll();	// the server recorded a sample right after the edit
		} catch(e){
			errorBox.textContent = 'network error';
		} finally {
			btn.disabled = false;
		}
	}

	startPolling();
})();
