// vim: noet ts=4 number
// admin page: sortable tables, a creature's details and actions (slaughter, destroy),
// an account's creatures and creature creation regardless of quota

document.addEventListener("DOMContentLoaded", () => {
	const dialog = document.getElementById('userCreaturesDialog');
	const title = document.getElementById('userCreaturesTitle');
	const list = document.getElementById('userCreaturesList');
	const createSection = document.getElementById('adminCreateCreature');
	const acName = document.getElementById('acName');
	const acBirthplace = document.getElementById('acBirthplace');
	const acGenomeLen = document.getElementById('acGenomeLen');
	const acError = document.getElementById('acError');

	let userId = null;
	let changed = false;	// reload the page tables when the dialog closes

	fillAges();
	// age column: sorted by age, i.e. by birthdate, the youngest first
	document.querySelectorAll('#creaturesTable [data-birthdate]').forEach(td => {
		td.dataset.sort = -Date.parse(td.dataset.birthdate) || 0;
	});
	document.querySelectorAll('table.sortable').forEach(makeSortable);

	/*
	 * sortable table: a click on a header sorts by that column, a second click reverses it.
	 * The sort is stable, so rows with equal values keep the order of the previous sort:
	 * sorting by B then by A gives A, then B within equal A's.
	 * The chain of sorts is remembered for the session and replayed on load (the page reloads after each change);
	 * only the latest sort by a given column matters, earlier ones are dropped.
	 */
	function makeSortable(table){
		const headers = Array.from(table.tHead.rows[0].cells);
		const tbody = table.tBodies[0];
		const storageKey = `admin-sort:${table.id}`;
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
	}

	/*
	 * creatures table: a creature's name opens its details and actions
	 */
	const creatureDialog = document.getElementById('creatureDialog');
	const creatureDialogTitle = document.getElementById('creatureDialogTitle');
	const creatureDialogBody = document.getElementById('creatureDialogBody');

	document.querySelectorAll('.creature-link').forEach(link => {
		link.onclick = (e) => {
			e.preventDefault();
			const creature = CREATURES[Number(link.dataset.index)];
			creatureDialogTitle.textContent = `${creature.name} (${creature.owner})`;
			const div = creatureEntry(creature);
			addAdminAction(div, creature, creature.user_id, () => window.location.reload());
			creatureDialogBody.replaceChildren(div);
			creatureDialog.classList.remove('hidden');
		};
	});

	document.getElementById('closeCreatureDialogBtn').onclick = () => {
		creatureDialog.classList.add('hidden');
	};

	async function showCreatures(){
		const resp = await fetch(`/api/admin/users/${userId}/creatures`);
		const data = await resp.json().catch(() => ({}));
		if(!resp.ok){
			list.textContent = data.error || `failed to load creatures (${resp.status})`;
			return;
		}

		title.textContent = `Creatures of ${data.username} (${data.creature_count} living / ${data.max_creatures})`;
		list.replaceChildren();
		if(data.creatures.length === 0){
			list.innerHTML = '<p>No creatures yet.</p>';
		}
		data.creatures.forEach(creature => {
			const div = creatureEntry(creature);
			addAdminAction(div, creature, userId, async () => {
				changed = true;
				await showCreatures();
			});
			list.appendChild(div);
		});
	}

	/*
	 * admins may always slaughter the living and destroy the deceased, whatever their own account's settings
	 */
	function addAdminAction(div, creature, ownerId, onDone){
		const [label, action, question] = creature.dead ?
			['Destroy', 'destroy', `Destroy ${creature.name} for good? This cannot be undone.`] :
			['Slaughter', 'slaughter', `Slaughter ${creature.name}? It will go to the Pet Sematary.`];
		const actions = document.createElement('div');
		actions.className = 'corpse-actions';
		const btn = document.createElement('button');
		btn.textContent = label;
		const error = document.createElement('span');
		error.className = 'form-error';

		btn.onclick = async () => {
			if(!confirm(question)){
				return;
			}
			error.textContent = '';
			const resp = await fetch(`/api/admin/users/${ownerId}/creatures/${action}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: creature.name }),
			});
			const result = await resp.json().catch(() => ({}));
			if(!resp.ok){
				error.textContent = result.error || `${action} failed (${resp.status})`;
				return;
			}
			await onDone();
		};

		actions.append(btn, error);
		div.querySelector('.creature-details').appendChild(actions);
	}

	document.querySelectorAll('.viewCreaturesBtn').forEach(btn => {
		btn.onclick = async () => {
			userId = btn.dataset.userId;
			acError.textContent = '';
			createSection.open = false;
			list.textContent = 'Loading…';
			dialog.classList.remove('hidden');
			await showCreatures();
		};
	});

	document.getElementById('acCreateBtn').onclick = async () => {
		acError.textContent = '';
		const resp = await fetch(`/api/admin/users/${userId}/creatures`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				name: acName.value,
				birthplace: acBirthplace.value,
				genome_len: Number(acGenomeLen.value),
			}),
		});
		const data = await resp.json().catch(() => ({}));
		if(!resp.ok){
			acError.textContent = data.error || `creation failed (${resp.status})`;
			return;
		}
		acName.value = acBirthplace.value = '';
		changed = true;
		await showCreatures();
	};

	document.getElementById('closeUserCreaturesBtn').onclick = () => {
		dialog.classList.add('hidden');
		if(changed){
			window.location.reload();
		}
	};
});
