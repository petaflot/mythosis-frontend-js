// vim: noet ts=4 number
/*
 * environment statistics graph (any player): min, max and average of the resource counts over time,
 * with a dim zone between average - stdev and average + stdev (see timechart.js and /api/environment/history)
 */
(() => {
	const API = '/api/environment/history';
	const POLL_MS = 5000;	// the server samples every 5 s (broadcast tick)

	const $ = id => document.getElementById(id);
	if(!$('envChart')) return;
	const errorBox = $('envChartError');

	const MAX = {name: 'max', color: '#f55', values: []};
	const AVG = {name: 'avg', color: '#ff5', values: [], width: 2};
	const MIN = {name: 'min', color: '#59f', values: []};
	const BAND = {color: '#ff52', lo: [], hi: []};	// avg ± stdev
	const stdev = [];

	const chart = new TimeChart({
		container: $('envChart'), canvas: $('envCanvas'), tooltip: $('envTooltip'),
		linearBtn: $('envLinearBtn'), expBtn: $('envExpBtn'), resetBtn: $('envResetZoomBtn'),
		storageKey: 'env-ymode',
		tooltipLines: (i, nearest) => [
			...[MAX, AVG, MIN].map(s => ({color: s.color, text: `${s.name}: ${s.values[i]}`, strong: chart.data.series[nearest] === s})),
			{color: BAND.color, text: `stdev: ${stdev[i]}`},
		],
	});
	chart.data.series = [MAX, AVG, MIN];
	chart.data.bands = [BAND];

	function clear(){
		chart.data.times = [];
		for(const a of [MAX.values, AVG.values, MIN.values, BAND.lo, BAND.hi, stdev]) a.length = 0;
	}

	let lastTs = null;
	let polling = null;

	async function poll(){
		let resp, data;
		try {
			resp = await fetch(lastTs === null ? API : `${API}?since=${lastTs}`, {credentials: 'same-origin'});
			data = await resp.json();
		} catch(e){
			errorBox.textContent = 'history unavailable (network error)';
			return;
		}
		if(!resp.ok){
			errorBox.textContent = data.error || `history unavailable (${resp.status})`;
			if(resp.status === 403){ clearInterval(polling); }	// logged out
			return;
		}
		errorBox.textContent = '';

		const times = chart.data.times;
		if(data.history.length && times.length && data.history[0][0] < times[times.length - 1]){
			clear();	// the server restarted: history starts over
		}
		for(const [t, min, max, avg, sd] of data.history){
			chart.data.times.push(t);
			MIN.values.push(min);
			MAX.values.push(max);
			AVG.values.push(avg);
			stdev.push(sd);
			BAND.lo.push(avg - sd);
			BAND.hi.push(avg + sd);
		}
		if(chart.data.times.length) lastTs = chart.data.times[chart.data.times.length - 1];
		chart.update();
	}

	poll();
	polling = setInterval(poll, POLL_MS);
})();
