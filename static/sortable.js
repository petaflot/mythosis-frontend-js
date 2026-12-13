// vim: noet ts=4 number
// sortable tables (admin page, discoveries, ...): see makeSortable

/*
 * sortable table: a click on a header sorts by that column, a second click reverses it.
 * The sort is stable, so rows with equal values keep the order of the previous sort:
 * sorting by B then by A gives A, then B within equal A's.
 * The chain of sorts is remembered for the session (under storageKey) and replayed on load ;
 * only the latest sort by a given column matters, earlier ones are dropped.
 * Returns {resort}: replays the chain, for tables whose rows or values change.
 */
function makeSortable(table, storageKey = `sort:${table.id}`){
	const headers = Array.from(table.tHead.rows[0].cells);
	const tbody = table.tBodies[0];
	let chain = [];
	try {
		chain = JSON.parse(sessionStorage.getItem(storageKey)) || [];
	} catch {}

	function key(row, col){
		const td = row.cells[col];
		return td?.dataset.sort ?? td?.textContent.trim() ?? '';
	}

	function compare(a, b){
		const na = Number(a), nb = Number(b);
		if(a !== '' && b !== '' && !isNaN(na) && !isNaN(nb)){
			return na - nb;
		}
		return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
	}

	function sortBy(col, desc){
		const rows = Array.from(tbody.rows).filter(row => !row.classList.contains('nosort'));
		rows.sort((a, b) => (desc ? -1 : 1) * compare(key(a, col), key(b, col)));	// Array.sort is stable
		tbody.append(...rows);
	}

	function showIndicator(){
		const last = chain[chain.length - 1];
		headers.forEach((th, col) => {
			th.classList.toggle('sorted-asc', !!last && last.col === col && !last.desc);
			th.classList.toggle('sorted-desc', !!last && last.col === col && last.desc);
		});
	}

	chain = chain.filter(({col}) => headers[col] && !headers[col].classList.contains('nosort'));
	chain.forEach(({col, desc}) => sortBy(col, desc));
	showIndicator();

	headers.forEach((th, col) => {
		if(th.classList.contains('nosort')){
			return;
		}
		th.classList.add('sort-header');
		th.title = 'Sort by this column (click again to reverse) ; equal values keep the previous order';
		th.onclick = () => {
			const last = chain[chain.length - 1];
			const desc = !!last && last.col === col && !last.desc;
			chain = chain.filter(s => s.col !== col);
			chain.push({ col, desc });
			sessionStorage.setItem(storageKey, JSON.stringify(chain));
			sortBy(col, desc);
			showIndicator();
		};
	});

	return {resort: () => chain.forEach(({col, desc}) => sortBy(col, desc))};
}
