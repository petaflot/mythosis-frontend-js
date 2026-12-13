// vim: noet ts=4 number
// admin page: sortable accounts table, an account's creatures and their actions (see addAdminAction in creatures.js),
// creature creation regardless of quota

document.addEventListener("DOMContentLoaded", () => {
	const dialog = document.getElementById('userCreaturesDialog');
	const title = document.getElementById('userCreaturesTitle');
	const list = document.getElementById('userCreaturesList');
	const createSection = document.getElementById('adminCreateCreature');
	const acName = document.getElementById('acName');
	const acBirthplace = document.getElementById('acBirthplace');
	attachPlaceSuggestions(acBirthplace);	// see creatures.js
	const acGenomeLen = document.getElementById('acGenomeLen');
	const acError = document.getElementById('acError');

	let userId = null;
	let changed = false;	// reload the page tables when the dialog closes

	document.querySelectorAll('table.sortable').forEach(table => makeSortable(table, `admin-sort:${table.id}`));	// see sortable.js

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
