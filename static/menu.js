// vim: noet ts=4 number
// header dropdown menus (all pages): the "Mythosis" player menu and the account menu

document.addEventListener("DOMContentLoaded", () => {
	const menus = Array.from(document.querySelectorAll('#header .menu'));

	menus.forEach(menu => {
		const btn = menu.querySelector('.menu-btn');
		if(!btn){
			return;
		}
		btn.onclick = (e) => {
			e.stopPropagation();
			const open = !menu.classList.contains('open');
			menus.forEach(m => m.classList.remove('open'));	// one menu open at a time
			menu.classList.toggle('open', open);
		};
	});

	document.addEventListener('click', (e) => {
		menus.forEach(menu => {
			if(!menu.contains(e.target)){
				menu.classList.remove('open');
			}
		});
	});
});
