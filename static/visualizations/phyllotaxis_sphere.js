// @name Phyllotaxis (sphere)
// @require three
// vim: noet ts=4 number
//
// JS port of parastichy.py's spherical_phyllotaxis: n bases spread almost evenly on a sphere,
// z going linearly from the north pole (first base) to the south pole (last base), the angle
// turning by the golden angle at each base ; with wrap > 1, `wrap` bases share a turn and the
// golden angle steps between turns.
// Faint arcs join each base to its nearest neighbours (the parastichies).
// Drag to turn the sphere, wheel to zoom, double-click to spin again. API notes: see hilbert.js.
//
// Uses three.js (global THREE, inlined by the host page: see "@require" in static/visualizations.js).

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));	// ~2.39996 rad

// [[x, y, z], …] for n points ; same as spherical_phyllotaxis(n, r, rz, wrap, delta_theta)
function sphericalPhyllotaxis(n, r=1, rz=1, wrap=1, deltaTheta=0){
	return Array.from({ length: n }, (_, i) => {
		const z = (n > 1 ? 1 - 2 * i / (n - 1) : 0) * rz;	// the Python version divides by 0 when n == 1
		const wrapStep = i % wrap;
		const layerStep = Math.floor(i / wrap);
		const theta = wrapStep * (2 * Math.PI / wrap) + layerStep * GOLDEN_ANGLE + deltaTheta;
		const rxy = r * Math.sqrt(Math.max(0, 1 - (z / rz) ** 2));	// max: rounding below 0 at the poles
		return [rxy * Math.cos(theta), rxy * Math.sin(theta), z];
	});
}

// unique [i, j] pairs (i < j) joining each point to its k nearest ones ; brute force, n is small
function nearestEdges(points, k){
	const edges = new Set();
	points.forEach((p, i) => {
		points
			.map((q, j) => [j, q.reduce((sum, qd, d) => sum + (qd - p[d]) ** 2, 0)])
			.filter(([j]) => j !== i)
			.sort((a, b) => a[1] - b[1])
			.slice(0, k)
			.forEach(([j]) => edges.add(i < j ? `${i},${j}` : `${j},${i}`));
	});
	return [...edges].map(e => e.split(',').map(Number));
}

if(typeof registerVisualization === 'function'){
	if(typeof THREE === 'undefined'){
		throw new Error('three.js is not loaded (see "@require" in static/visualizations.js)');
	}

	const ARC_STEPS = 12;	// segments per arc: chords would dive under the sphere between distant bases
	let view = null;		// scene, renderer… kept between renders: a browser only allows a few WebGL contexts
	let last = null;		// last ctx, to redraw when the wrap changes
	const textures = new Map();	// "char|colour|weight" -> texture

	/*
	 * colour and weight of a base, from the frame's palette classes (see visualizations.js)
	 */
	function baseStyle(classes){
		const probe = document.createElement('span');
		probe.className = classes;
		document.body.appendChild(probe);
		const cs = getComputedStyle(probe);
		let color = cs.color;
		const weight = cs.fontWeight;
		probe.remove();
		if(!classes || color === 'rgb(0, 0, 0)'){	// unchanged since birth and last step (black-bold): faint green
			color = classes ? 'rgba(0, 160, 0, 0.55)' : '#0f0';
		}
		return { color, weight };
	}

	function letterTexture(char, { color, weight }){
		const key = `${char}|${color}|${weight}`;
		if(!textures.has(key)){
			const size = 128;
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = size;
			const g = canvas.getContext('2d');
			g.font = `${weight} ${size * 0.8}px monospace`;
			g.textAlign = 'center';
			g.textBaseline = 'middle';
			g.lineWidth = size * 0.12;
			g.strokeStyle = '#000';	// halo over the arcs
			g.strokeText(char, size / 2, size / 2);
			g.fillStyle = color;
			g.fillText(char, size / 2, size / 2);
			const texture = new THREE.CanvasTexture(canvas);
			texture.colorSpace = THREE.SRGBColorSpace;
			textures.set(key, texture);
		}
		return textures.get(key);
	}

	function setUp(root){
		const renderer = new THREE.WebGLRenderer({ antialias: true });
		renderer.setPixelRatio(window.devicePixelRatio);
		renderer.setClearColor(0x000000);

		const scene = new THREE.Scene();
		const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
		camera.position.set(0, 0, 3.6);

		// opaque, just inside the bases: hides the far side
		const globe = new THREE.Mesh(
			new THREE.SphereGeometry(0.985, 48, 32),
			new THREE.MeshBasicMaterial({ color: 0x000000 }),
		);
		const group = new THREE.Group();	// globe + bases + arcs, turned together
		group.add(globe);
		group.rotation.x = 0.35;	// tilted towards the viewer: the north pole (first base) shows
		scene.add(group);

		// controls overlay
		const controls = document.createElement('label');
		controls.className = 'phyllo-controls';
		controls.title = 'bases per turn around the sphere (wrap)';
		controls.append('wrap ');
		const wrapInput = document.createElement('input');
		wrapInput.type = 'number';
		wrapInput.min = 1;
		wrapInput.value = 1;
		controls.appendChild(wrapInput);

		const style = document.createElement('style');
		style.textContent = `
			#root { padding: 0; position: relative; }
			#root canvas { display: block; cursor: grab; }
			.phyllo-controls { position: absolute; top: .3em; right: .4em; font-size: 12px; opacity: .6; }
			.phyllo-controls:hover { opacity: 1; }
			.phyllo-controls input { width: 4em; background: #000; color: #0f0; border: 1px solid #0f0; font: inherit; }
		`;

		const v = { root, renderer, scene, camera, group, globe, bases: null, wrapInput, spin: true };

		// hover: the base's index (and birth base if it changed) as the canvas' tooltip ;
		// the globe is hit first for bases on the far side
		const raycaster = new THREE.Raycaster();
		const pointer = new THREE.Vector2();
		function hover(e){
			const box = renderer.domElement.getBoundingClientRect();
			pointer.set((e.clientX - box.left) / box.width * 2 - 1, -(e.clientY - box.top) / box.height * 2 + 1);
			raycaster.setFromCamera(pointer, camera);
			const sprites = v.bases ? v.bases.children.filter(obj => obj.isSprite) : [];
			const hit = raycaster.intersectObjects([globe, ...sprites], false)[0];
			renderer.domElement.title = hit?.object.userData.title ?? '';
		}

		// drag to turn, wheel to zoom, double-click to spin again
		let drag = null;
		renderer.domElement.addEventListener('pointerdown', (e) => {
			drag = { x: e.clientX, y: e.clientY };
			v.spin = false;
			renderer.domElement.setPointerCapture(e.pointerId);
		});
		renderer.domElement.addEventListener('pointermove', (e) => {
			if(!drag){
				hover(e);
				return;
			}
			group.rotation.y += (e.clientX - drag.x) * 0.01;
			group.rotation.x = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, group.rotation.x + (e.clientY - drag.y) * 0.01));
			drag = { x: e.clientX, y: e.clientY };
		});
		renderer.domElement.addEventListener('pointerup', () => { drag = null; });
		renderer.domElement.addEventListener('dblclick', () => { v.spin = true; });
		renderer.domElement.addEventListener('wheel', (e) => {
			e.preventDefault();
			camera.position.z = Math.max(1.6, Math.min(10, camera.position.z * Math.exp(e.deltaY * 0.001)));
		}, { passive: false });

		wrapInput.addEventListener('change', () => {
			if(last){
				draw(last);
			}
		});

		new ResizeObserver(() => {
			const w = root.clientWidth, h = root.clientHeight;
			if(w && h){
				renderer.setSize(w, h, false);
				renderer.domElement.style.width = w + 'px';
				renderer.domElement.style.height = h + 'px';
				camera.aspect = w / h;
				camera.updateProjectionMatrix();
			}
		}).observe(root);

		renderer.setAnimationLoop(() => {
			if(v.spin){
				group.rotation.y += 0.003;
			}
			renderer.render(scene, camera);
		});

		root.replaceChildren(style, renderer.domElement, controls);
		return v;
	}

	function draw(ctx){
		const seq = ctx.sequence || '';
		const birth = ctx.birth_sequence || '';
		const classes = ctx.classes || [];
		const n = seq.length;
		const wrap = Math.max(1, Math.min(n || 1, Math.floor(Number(view.wrapInput.value)) || 1));
		view.wrapInput.value = wrap;
		view.wrapInput.max = Math.max(n, 1);

		// maths' z is the axis through the poles: three.js' y (up) ; (x, y, z) -> (x, z, -y) is a rotation
		const points = sphericalPhyllotaxis(n, 1, 1, wrap).map(([x, y, z]) => new THREE.Vector3(x, z, -y));

		if(view.bases){
			view.group.remove(view.bases);
			view.bases.traverse(obj => {
				obj.geometry?.dispose();
				obj.material?.dispose();	// textures are cached, not disposed
			});
		}
		const bases = new THREE.Group();

		// arcs between nearest neighbours, along the sphere
		const positions = [];
		for(const [i, j] of nearestEdges(points.map(p => p.toArray()), 4)){
			let prev = points[i];
			for(let s = 1; s <= ARC_STEPS; s++){
				const next = points[i].clone().lerp(points[j], s / ARC_STEPS).normalize();
				positions.push(...prev.toArray(), ...next.toArray());
				prev = next;
			}
		}
		const arcs = new THREE.BufferGeometry();
		arcs.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		bases.add(new THREE.LineSegments(arcs, new THREE.LineBasicMaterial({ color: 0x00ff00, transparent: true, opacity: 0.18 })));

		// one sprite per base, sized from the spacing between bases (sphere area 4π shared by n)
		const size = Math.min(0.3, 0.75 * Math.sqrt(4 * Math.PI / Math.max(n, 1)));
		const styles = new Map();
		points.forEach((p, i) => {
			const cls = classes[i] || '';
			if(!styles.has(cls)){
				styles.set(cls, baseStyle(cls));
			}
			const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
				map: letterTexture(seq[i], styles.get(cls)),
				transparent: true,
				depthWrite: false,
			}));
			sprite.position.copy(p).multiplyScalar(1.005);	// just over the globe
			sprite.scale.set(size, size, 1);
			sprite.userData.title = `#${i}` + (seq[i] === birth[i] ? '' : ` (birth: ${birth[i] ?? '-'})`);
			bases.add(sprite);
		});

		view.group.add(bases);
		view.bases = bases;
	}

	registerVisualization({
		name: 'Phyllotaxis (sphere)',

		render(root, ctx){
			if(!view || !root.contains(view.renderer.domElement)){
				view = setUp(root);
			}
			last = ctx;
			draw(ctx);
		},
	});
}

if(typeof module !== 'undefined'){
	module.exports = { sphericalPhyllotaxis, nearestEdges };	// for testing under node
}
