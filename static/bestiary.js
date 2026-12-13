// vim: noet ts=4 number
// Bestiary: every creature, sortable ; a name opens its details (and, for an admin, slaughter or destroy)

document.addEventListener("DOMContentLoaded", () => {
	fillAges();
	// age column: sorted by age, i.e. by birthdate, the youngest first
	document.querySelectorAll('#creaturesTable [data-birthdate]').forEach(td => {
		td.dataset.sort = -Date.parse(td.dataset.birthdate) || 0;
	});
	document.querySelectorAll('table.sortable').forEach(table => makeSortable(table, `bestiary-sort:${table.id}`));	// see sortable.js

	const dialog = document.getElementById('creatureDialog');
	const dialogTitle = document.getElementById('creatureDialogTitle');
	const dialogBody = document.getElementById('creatureDialogBody');

	document.querySelectorAll('.creature-link').forEach(link => {
		link.onclick = (e) => {
			e.preventDefault();
			const creature = CREATURES[Number(link.dataset.index)];
			dialogTitle.textContent = `${creature.name} (${creature.owner})`;
			const div = creatureEntry(creature);
			if(IS_ADMIN){
				addAdminAction(div, creature, creature.user_id, () => window.location.reload());
			}
			dialogBody.replaceChildren(div);
			dialog.classList.remove('hidden');
		};
	});

	document.getElementById('closeCreatureDialogBtn').onclick = () => {
		dialog.classList.add('hidden');
	};
});
