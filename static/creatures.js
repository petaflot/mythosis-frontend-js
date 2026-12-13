// vim: noet ts=4 number
// creature rendering shared by the play page and the admin page

/*
 * creature details (shared by the infobox, the "My Creatures" list and the admin page)
 */
function escapeHtml(v){
	return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
}

function creatureAge(birthdate){
	const [by, bm, bd] = String(birthdate).split('-').map(Number);	// YYYY-MM-DD, local time
	if(!by || !bm || !bd){
		return 'n/c';
	}
	const now = new Date();
	let years = now.getFullYear() - by;
	let months = now.getMonth() + 1 - bm;
	let days = now.getDate() - bd;
	if(days < 0){
		months--;
		days += new Date(now.getFullYear(), now.getMonth(), 0).getDate();	// length of previous month
	}
	if(months < 0){
		years--;
		months += 12;
	}
	if(years < 0){
		return 'not born yet';
	}
	const weeks = Math.floor(days / 7);
	days %= 7;
	const parts = [[years, 'year'], [months, 'month'], [weeks, 'week'], [days, 'day']]
		.filter(([n]) => n > 0)
		.map(([n, unit]) => `${n} ${unit}${n > 1 ? 's' : ''}`);
	return parts.length ? parts.join(', ') : 'born today';
}

/*
 * UTC ISO timestamp (as stored by the server) -> local "YYYY-MM-DD HH:MM"
 */
function formatTimestamp(iso){
	const d = new Date(iso);
	if(isNaN(d)){
		return escapeHtml(iso ?? 'n/c');
	}
	const pad = n => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function creatureStatus(creature){
	return creature.dead ? 'deceased' : 'alive';
}

function creatureInfoTable(creature){
	const len = creature.genome_len ?? creature.current_sequence?.length ?? creature.birth_sequence?.length ?? 'n/c';
	const death = creature.dead ?
			"<tr class='death'><td>Deceased</td><td>"+formatTimestamp(creature.died_at)+
				(creature.death_cause ? " ("+escapeHtml(creature.death_cause)+")" : "")+"</td></tr>"
		: "";
	return "<table class='infobox'>"+
			death+
			"<tr><td>Genome length</td><td>"+escapeHtml(creature.chromosomes ?? 1)+" x "+escapeHtml(len)+"</td></tr>"+
			"<tr><td>Birthplace</td><td>"+escapeHtml(creature.birthplace)+"</td></tr>"+
			"<tr><td>Creature age</td><td>"+creatureAge(creature.birthdate)+"</td></tr>"+
			"<tr><td>Birthdate</td><td>"+escapeHtml(creature.birthdate)+"</td></tr>"+
			"<tr><td>Lifetime step count</td><td>"+escapeHtml(creature.steps ?? 'n/c')+"</td></tr>"+
			"<tr><td>Total mutation count</td><td>"+escapeHtml(creature.mutations ?? 'n/c')+"</td></tr>"+
			"<tr><td>Forced mutation count</td><td>"+escapeHtml(creature.forced_mutations ?? 'n/c')+"</td></tr>"+
		"</table>";
}

/*
 * identicon: 7x7 horizontally mirrored grid, seeded by the creature's birth parameters ;
 * one hue per avatar, saturation and lightness drawn per pixel
 */
function seededRandom(str){
	let h = 1779033703 ^ str.length;
	for(let i = 0; i < str.length; i++){
		h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
		h = (h << 13) | (h >>> 19);
	}
	return () => {	// mulberry32
		h = (h + 0x6D2B79F5) | 0;
		let t = Math.imul(h ^ (h >>> 15), 1 | h);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function creatureIcon(creature){
	const rand = seededRandom(
		[creature.name, creature.birthdate, creature.birthplace, creature.birth_sequence].join('|')
	);
	const size = 7;
	const half = Math.ceil(size / 2);	// columns drawn, the rest is mirrored
	const hue = Math.floor(rand()*360);
	let cells = '';
	for(let y = 0; y < size; y++){
		for(let x = 0; x < half; x++){
			if(rand() < 0.5){
				continue;
			}
			// mirrored pixels share their colour so the avatar stays symmetric
			const fill = `hsl(${hue}, ${35 + Math.floor(rand()*45)}%, ${35 + Math.floor(rand()*35)}%)`;
			cells += `<rect x="${x + 0.5}" y="${y + 0.5}" width="1" height="1" fill="${fill}"/>`;
			if(x < size - 1 - x){
				cells += `<rect x="${size - 1 - x + 0.5}" y="${y + 0.5}" width="1" height="1" fill="${fill}"/>`;
			}
		}
	}
	return `<svg class="creature-icon" viewBox="0 0 ${size + 1} ${size + 1}" shape-rendering="crispEdges">`+
		`<rect width="${size + 1}" height="${size + 1}" fill="#f0f0f0"/>${cells}</svg>`;
}

/*
 * one creature as a list entry: avatar, name (with a "† deceased" badge), details table
 */
function creatureNameHtml(creature){
	const status = creatureStatus(creature);
	return escapeHtml(creature.name) +
		(status === 'alive' ? '' : ` <span class="creature-badge ${status}">&dagger; ${status}</span>`);
}

function creatureEntry(creature){
	const div = document.createElement('div');
	div.className = 'creature-entry';
	div.classList.toggle('dead', !!creature.dead);
	div.innerHTML = creatureIcon(creature) +
		`<div class="creature-details"><h3>${creatureNameHtml(creature)}</h3>` +
		creatureInfoTable(creature) + `</div>`;
	return div;
}

/*
 * fill elements carrying data-birthdate with the creature's age
 */
function fillAges(root=document){
	root.querySelectorAll('[data-birthdate]').forEach(el => {
		el.textContent = creatureAge(el.dataset.birthdate);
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

/*
 * a birthplace field: must name a place on Earth (see geo.py) ; with the bundled list of places, suggestions
 * as one types (a datalist filled from /api/places)
 */
function attachPlaceSuggestions(input){
	if(typeof PLACE_SUGGESTIONS === 'undefined' || !PLACE_SUGGESTIONS){
		return;
	}
	const list = document.createElement('datalist');
	list.id = `${input.id}Places`;
	input.after(list);
	input.setAttribute('list', list.id);
	input.autocomplete = 'off';
	let timer = null, asked = '';
	input.addEventListener('input', () => {
		clearTimeout(timer);
		timer = setTimeout(async () => {
			const q = input.value.trim();
			if(q.length < 2 || q === asked){
				return;
			}
			asked = q;
			try {
				const resp = await fetch(`/api/places?q=${encodeURIComponent(q)}`);
				if(resp.ok && input.value.trim() === q){
					list.replaceChildren(...(await resp.json()).map(label => Object.assign(document.createElement('option'), {value: label})));
				}
			} catch {}	// offline: no suggestions
		}, 200);
	});
}
