
const	editor = {
	selection: [],
	scope: null,
	hover: null,
	alt: false,
	shift: false,
	ctrl: false,
	hold_timer: null,
	activated: false,
	drop_target: null,
	origin_world: null,
	origin_parents: null,
	rotate_value: 0,
	radius_value: 0,
	radius_grab: 0,
	radius_single: false,
	radius_hover: null,
	space: null,
	space_hover: null,
	media: null,
	media_wheel: null,
	media_keys: null,
	mode: "idle",
	pointer_id: null,
	start_client_x: 0,
	start_client_y: 0,
	start_world: null,
	start_local: null,
	handle: null,
	origin_frame: null,
	origin_geometry: null,
	origin_angle: 0,
	duplicated: null,
	clone_sources: null,
	move_base: null,
	move_alt: false,
	last_world: null,
	last_client_x: 0,
	last_client_y: 0,
	marquee: null,
	guides: [],
	editing_text: null,
	history: [],
	history_index: -1,
	listeners: []
};

function
	editor_sync_focus()
{
	const	doms = editor.selection
		.map(function (object) { return (object.dom || null); })
		.filter(function (dom) { return (dom !== null); });

	const	next = doms.length === 0 ? null :
		doms.length === 1 ? doms[0] : doms;

	const	same = next === focus_object ||
		(Array.isArray(next) && Array.isArray(focus_object) &&
			next.length === focus_object.length &&
			next.every(function (dom, i) { return (dom === focus_object[i]); }));

	if (same)
		return ;

	focus_object = next;
	on_object_focused();
}

const	HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const	HANDLE_PINS = ["nw", "ne", "se", "sw"];
const	HANDLE_CURSOR = {
	nw: "nwse-resize", n: "ns-resize", ne: "nesw-resize", e: "ew-resize",
	se: "nwse-resize", s: "ns-resize", sw: "nesw-resize", w: "ew-resize"
};

function
	editor_notify()
{
	editor_pages_freeze();

	for (const listener of editor.listeners)
		listener();
}

function
	editor_on_change(callback)
{
	editor.listeners.push(callback);

	return (function ()
	{
		const	index = editor.listeners.indexOf(callback);

		if (index >= 0)
			editor.listeners.splice(index, 1);
	});
}

function
	editor_rotate_point(x, y, cx, cy, degrees)
{
	if (!degrees)
		return ({x: x, y: y});

	const	radians = degrees * Math.PI / 180;
	const	cos = Math.cos(radians);
	const	sin = Math.sin(radians);
	const	dx = x - cx;
	const	dy = y - cy;

	return ({x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos});
}

function
	editor_chain(object)
{
	const	chain = [];

	let	node = object;

	while (node)
	{
		chain.unshift(node);
		node = node.parent;
	}

	return (chain);
}

function
	editor_page_scroll(page)
{
	if (!page || page.type !== "page" || typeof import_scroll !== "function")
		return ({x: 0, y: 0});

	let	doc = null;

	try
	{
		doc = page.dom.contentDocument;
	}
	catch (error)
	{
		doc = null;
	}

	if (!doc || !doc.documentElement)
		return ({x: 0, y: 0});

	const	scroll = import_scroll(doc);
	const	scale = workspace.baked_zoom || 1;

	return ({x: scroll.x / scale, y: scroll.y / scale});
}

function
	editor_to_world(parent, x, y)
{
	let	node = parent;

	while (node)
	{
		const	point = editor_rotate_point(
			x, y, node.width / 2, node.height / 2, node.rotation
		);

		x = point.x + node.x;
		y = point.y + node.y;

		if (node.type === "page")
		{
			const	scroll = editor_page_scroll(node);

			x -= scroll.x;
			y -= scroll.y;
		}

		node = node.parent;
	}

	return ({x: x, y: y});
}

function
	editor_to_local(parent, x, y)
{
	const	chain = parent ? editor_chain(parent) : [];

	for (const node of chain)
	{
		if (node.type === "page")
		{
			const	scroll = editor_page_scroll(node);

			x += scroll.x;
			y += scroll.y;
		}

		x -= node.x;
		y -= node.y;

		const	point = editor_rotate_point(
			x, y, node.width / 2, node.height / 2, -node.rotation
		);

		x = point.x;
		y = point.y;
	}

	return ({x: x, y: y});
}

function
	editor_world_angle(object)
{
	let	angle = 0;
	let	node = object.dom || object;

	while (node)
	{
		angle += el_rotation(node);
		node = el_parent(node);
	}

	return (angle);
}

/*
**	Margin, padding and gap bands all arrive in the element's own local
**	space, so they go through one projection path. Anything fixed for
**	nested parents or rotation is fixed for all three at once.
*/

function
	editor_band_screens(reader)
{
	const	read = typeof window !== "undefined" ? window[reader] : null;

	if (typeof read !== "function")
		return ([]);

	const	out = [];

	for (const object of editor.selection)
	{
		const	node = object.dom || object;

		let	bands = [];

		try
		{
			bands = read(node) || [];
		}
		catch (error)
		{
			bands = [];
		}

		const	angle = editor_world_angle(object);

		for (const band of bands)
		{
			if (!(band.width > 0) || !(band.height > 0))
				continue;

			const	quad = editor_project(object, [
				{x: band.x, y: band.y},
				{x: band.x + band.width, y: band.y},
				{x: band.x + band.width, y: band.y + band.height},
				{x: band.x, y: band.y + band.height}
			]);

			const	a = workspace_world_to_screen(quad[0].x, quad[0].y);
			const	b = workspace_world_to_screen(quad[1].x, quad[1].y);
			const	d = workspace_world_to_screen(quad[3].x, quad[3].y);

			out.push({
				x: a.x, y: a.y,
				width: Math.hypot(b.x - a.x, b.y - a.y),
				height: Math.hypot(d.x - a.x, d.y - a.y),
				angle: angle
			});
		}
	}

	return (out);
}

function
	editor_project(object, points)
{
	const	node = object.dom || object;
	const	box = el_local(node);

	const	spin = function (list, cx, cy, degrees)
	{
		if (!degrees)
			return (list);

		return (list.map(function (point)
		{
			return (editor_rotate_point(point.x, point.y, cx, cy, degrees));
		}));
	};

	let	out = spin(points, box.width / 2, box.height / 2,
		el_rotation(node));

	let	walker = node;

	while (walker)
	{
		const	parent = el_parent(walker);

		/*
		**	el_local() reports offsetLeft/offsetTop, which are measured from
		**	the offsetParent, while this walk climbs DOM parents. The two
		**	chains only agree when every ancestor is positioned, so ask for
		**	the box relative to the DOM parent we are actually about to step
		**	into. Without this, a static wrapper or a bordered ancestor
		**	shifts every band by the amount it contributes.
		*/

		const	local = parent && parent.tagName !== "IFRAME" &&
			typeof el_child_local === "function"
			? el_child_local(parent, walker)
			: el_local(walker);

		out = out.map(function (point)
		{
			return ({x: point.x + local.x, y: point.y + local.y});
		});

		if (!parent)
			break ;

		if (walker.ownerDocument !== document &&
			parent.tagName === "IFRAME")
		{
			const	view = walker.ownerDocument.defaultView;
			const	sx = view ? (view.pageXOffset || 0) : 0;
			const	sy = view ? (view.pageYOffset || 0) : 0;

			if (sx || sy)
				out = out.map(function (point)
				{
					return ({x: point.x - sx, y: point.y - sy});
				});
		}

		const	frame = el_local(parent);

		out = spin(out, frame.width / 2, frame.height / 2,
			el_rotation(parent));

		walker = parent;
	}

	return (out);
}

function
	editor_corners(object)
{
	const	box = el_local(object.dom || object);

	return (editor_project(object, [
		{x: 0, y: 0},
		{x: box.width, y: 0},
		{x: box.width, y: box.height},
		{x: 0, y: box.height}
	]));
}

function
	editor_quad_local(corners, wx, wy)
{
	const	ax = corners[1].x - corners[0].x;
	const	ay = corners[1].y - corners[0].y;
	const	bx = corners[3].x - corners[0].x;
	const	by = corners[3].y - corners[0].y;

	const	width = Math.hypot(ax, ay);
	const	height = Math.hypot(bx, by);

	if (!width || !height)
		return (null);

	const	dx = wx - corners[0].x;
	const	dy = wy - corners[0].y;

	return ({
		x: (dx * ax + dy * ay) / width,
		y: (dx * bx + dy * by) / height,
		width: width,
		height: height
	});
}

function
	editor_inside_object(object, wx, wy)
{
	const	local = editor_quad_local(editor_corners(object), wx, wy);

	if (!local)
		return (false);

	return (local.x >= 0 && local.y >= 0 &&
		local.x <= local.width && local.y <= local.height);
}

function
	editor_model_aabb(objects)
{
	let	min_x = Infinity, min_y = Infinity;
	let	max_x = -Infinity, max_y = -Infinity;

	for (const object of objects)
	{
		const	cx = object.x + object.width / 2;
		const	cy = object.y + object.height / 2;

		const	points = [
			{x: object.x, y: object.y},
			{x: object.x + object.width, y: object.y},
			{x: object.x + object.width, y: object.y + object.height},
			{x: object.x, y: object.y + object.height}
		];

		for (const point of points)
		{
			const	spun = editor_rotate_point(
				point.x, point.y, cx, cy, object.rotation || 0
			);

			const	world = editor_to_world(object.parent, spun.x, spun.y);

			min_x = Math.min(min_x, world.x);
			min_y = Math.min(min_y, world.y);
			max_x = Math.max(max_x, world.x);
			max_y = Math.max(max_y, world.y);
		}
	}

	if (!isFinite(min_x))
		return ({x: 0, y: 0, width: 0, height: 0});

	return ({
		x: min_x, y: min_y,
		width: max_x - min_x,
		height: max_y - min_y
	});
}

function
	editor_aabb(objects)
{
	let	min_x =  Infinity;
	let	min_y =  Infinity;
	let	max_x = -Infinity;
	let	max_y = -Infinity;

	for (const object of objects)
		for (const corner of editor_corners(object))
		{
			min_x = Math.min(min_x, corner.x);
			min_y = Math.min(min_y, corner.y);
			max_x = Math.max(max_x, corner.x);
			max_y = Math.max(max_y, corner.y);
		}

	return ({x: min_x, y: min_y, width: max_x - min_x, height: max_y - min_y});
}

function
	editor_frame()
{
	if (!editor.selection.length)
		return (null);

	if (editor.selection.length === 1)
	{
		const	object = editor.selection[0];
		const	corners = editor_corners(object);

		return ({
			single: true,
			object: object,
			angle: editor_world_angle(object),
			corners: corners,
			width: el_world(object.dom || object).width,
			height: el_world(object.dom || object).height,
			center: {
				x: (corners[0].x + corners[2].x) / 2,
				y: (corners[0].y + corners[2].y) / 2
			}
		});
	}

	const	box = editor_aabb(editor.selection);

	return ({
		single: false,
		object: null,
		angle: 0,
		corners: [
			{x: box.x, y: box.y},
			{x: box.x + box.width, y: box.y},
			{x: box.x + box.width, y: box.y + box.height},
			{x: box.x, y: box.y + box.height}
		],
		width: box.width,
		height: box.height,
		center: {x: box.x + box.width / 2, y: box.y + box.height / 2}
	});
}

function
	editor_frame_points(frame)
{
	const	c = frame.corners;

	const	mid = function (a, b)
	{
		return ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});
	};

	return ({
		nw: c[0], n: mid(c[0], c[1]), ne: c[1], e: mid(c[1], c[2]),
		se: c[2], s: mid(c[2], c[3]), sw: c[3], w: mid(c[3], c[0])
	});
}

function
	editor_rect(object)
{
	const	box = editor_aabb([object]);

	return (box);
}

function
	editor_scope_list()
{
	return (editor.scope ? editor.scope.children : workspace.objects);
}

function
	editor_page_scope(object)
{
	let	node = object ? object.parent : null;

	while (node)
	{
		if (node.type === "page")
			return (node);

		node = node.parent;
	}

	return (null);
}

function
	editor_page_chain(object)
{
	const	pages = [];

	let	node = object ? object.parent : null;

	while (node)
	{
		if (node.type === "page")
			pages.push(node);

		node = node.parent;
	}

	return (pages);
}

function
	editor_pages_awake()
{
	const	awake = [];

	const	climb = function (object)
	{
		while (object)
		{
			if (object.type === "page" && awake.indexOf(object) < 0)
				awake.push(object);

			object = object.parent;
		}
	};

	climb(editor.scope);

	for (const object of editor.selection)
		climb(object);

	if (typeof IMPORT !== "undefined" && IMPORT.page)
		climb(IMPORT.page);

	return (awake);
}

function
	editor_pages_freeze()
{
	if (typeof workspace_pages_freeze === "function")
		workspace_pages_freeze(editor_pages_awake());
}

function
	editor_pages_lock()
{
	workspace_walk(workspace.objects, function (object)
	{
		if (object.type !== "page")
			return ;

		object.dom.style.pointerEvents =
			object.live && editor.scope === object ? "auto" : "none";
	});
}

function
	editor_nearest_page(object)
{
	let	node = object;

	while (node)
	{
		if (node.type === "page")
			return (node);

		node = node.parent;
	}

	return (null);
}

function
	editor_spatial_ordered(list, wx, wy, pad)
{
	const	parent = list.length ? list[0].parent : null;
	const	page = parent ? editor_nearest_page(parent) : null;

	let	qx = wx;
	let	qy = wy;

	if (page)
	{
		const	local = editor_to_local(page, wx, wy);

		qx = local.x;
		qy = local.y;
	}

	const	candidates = spatial_query(
		parent, qx - pad, qy - pad, qx + pad, qy + pad
	);

	const	indices = new Map();

	for (let i = 0; i < list.length; i++)
		indices.set(list[i], i);

	const	found = new Set(candidates);

	for (const object of list)
		if (!object.spatial_cells && !found.has(object))
		{
			candidates.push(object);
			found.add(object);
		}

	const	ordered = candidates.filter(function (object)
	{
		return (indices.has(object));
	});

	ordered.sort(function (a, b)
	{
		return (indices.get(a) - indices.get(b));
	});

	return (ordered);
}

function
	editor_hit_list(list, wx, wy)
{
	const	ordered = editor_spatial_ordered(list, wx, wy, 4);

	for (let i = ordered.length - 1; i >= 0; i--)
	{
		const	object = ordered[i];

		if (object.locked)
			continue ;

		const	inside = editor_inside_object(object, wx, wy);

		if (object.children.length)
		{
			const	hit = editor_hit_list(object.children, wx, wy);

			if (hit)
				return (hit);
		}

		if (inside)
			return (object);
	}

	return (null);
}

function
	editor_hit(wx, wy)
{
	return (editor_hit_list(workspace.objects, wx, wy));
}

function
	editor_container_at(wx, wy, exclude)
{
	const	skip = [];

	for (const object of exclude)
		editor_subtree(object, skip);

	let	found = null;

	const	walk = function (list)
	{
		const	ordered = editor_spatial_ordered(list, wx, wy, 4);

		for (let i = ordered.length - 1; i >= 0; i--)
		{
			const	object = ordered[i];
			const	inside = editor_inside_object(object, wx, wy);

			if (!inside || object.locked || skip.indexOf(object) >= 0)
				continue ;

			if (object.type === "page" && object.src)
				continue ;

			if (object.type !== "page" && object.type !== "group")
				continue ;

			found = object;
			walk(object.children);
			return ;
		}
	};

	walk(workspace.objects);

	return (found);
}

function
	editor_page_snapshot(object)
{
	const	pages = [];

	const	visit = function (node)
	{
		if (node.type === "page" && !node.clone_pending)
		{
			let	scroll = {x: 0, y: 0};

			try
			{
				const	doc = node.dom.contentDocument;

				if (doc && doc.documentElement)
					scroll = import_scroll(doc);
			}
			catch (error)
			{
				scroll = {x: 0, y: 0};
			}

			let	body = null;

			if (!node.src && (node.html === undefined || node.html === null))
			{
				const	host = workspace_page_host(node);

				body = host ? host.innerHTML : null;
			}

			pages.push({
				object: node,
				src: node.src || node.dom.getAttribute("src"),
				html: node.html,
				base: node.base,
				body: body,
				scroll: scroll
			});
		}

		for (const child of node.children)
			visit(child);
	};

	visit(object);

	return (pages);
}

function
	editor_page_rebind(object, host)
{
	const	nodes = host ? host.children : [];

	for (let i = 0; i < object.children.length; i++)
	{
		const	child = object.children[i];
		const	node = nodes[i];

		if (!node)
		{
			child.dom = null;
			continue ;
		}

		child.dom = node;
		node.__obj = child;

		if (child.watcher)
		{
			child.watcher.disconnect();
			child.watcher = null;
		}

		if (child.sizer)
		{
			child.sizer.disconnect();
			child.sizer = null;
		}

		if (typeof layout_watch === "function")
			layout_watch(child);

		if (child.children.length)
			editor_page_rebind(child, node);
	}
}

function
	editor_page_restore(pages)
{
	for (const entry of pages)
	{
		const	page = entry.object;

		if (entry.src)
		{
			page.src = entry.src;
			page.dom.setAttribute("src", entry.src);
		}
		else if (entry.html !== undefined && entry.html !== null &&
			typeof import_set_html === "function")
			import_set_html(page, entry.html, entry.base);
		else if (entry.body !== null && entry.body !== undefined)
		{
			page.written = false;
			page.host = null;
			page.doc = null;

			const	host = workspace_page_host(page);

			if (host)
			{
				host.innerHTML = entry.body;

				editor_page_rebind(page, host);
			}
		}

		if (!entry.scroll.x && !entry.scroll.y)
			continue ;

		const	restore = function ()
		{
			try
			{
				const	view = page.dom.contentWindow;

				if (view)
					view.scrollTo(entry.scroll.x, entry.scroll.y);
			}
			catch (error)
			{
			}
		};

		page.dom.addEventListener("load", restore, {once: true});
	}
}

function
	editor_reparent(object, parent)
{
	if (object.parent === parent)
		return ;

	const	pages = editor_page_snapshot(object);

	workspace_object_detach(object);
	workspace_object_attach(object, parent, undefined);

	layout_commit(object);

	if (pages.length)
		editor_page_restore(pages);
}

function
	editor_resolve(hit, deep)
{
	if (!hit)
		return (null);

	if (deep)
		return (hit);

	let	node = hit;

	while (node)
	{
		if (editor.selection.indexOf(node) >= 0)
			return (node);

		node = node.parent;
	}

	return (editor_in_scope(hit));
}

/*
**	Topmost already selected object under the point. Once something is
**	focused, a plain press inside it should keep hold of it: without this,
**	any object that happens to sit on top -- a sibling, an overlay, a child
**	of a neighbour -- becomes the hit, and editor_resolve() then climbs to
**	whatever sits directly in the current scope, which is usually the parent.
**	That is why ctrl-dragging worked while focus-then-drag did not.
*/

function
	editor_selected_at(wx, wy)
{
	for (let i = editor.selection.length - 1; i >= 0; i--)
	{
		const	object = editor.selection[i];

		if (!object || object.locked)
			continue ;

		if (editor_inside_object(object, wx, wy))
			return (object);
	}

	return (null);
}

function
	editor_in_scope(object)
{
	let	node = object;

	while (node)
	{
		if (node.parent === editor.scope)
			return (node);

		node = node.parent;
	}

	return (null);
}

function
	editor_capture(object)
{
	const	node = object.dom;
	const	live = node
		? el_local(node)
		: {x: object.x, y: object.y,
			width: object.width, height: object.height};

	const	snapshot = {
		x: live.x, y: live.y,
		width: live.width, height: live.height,
		rotation: node ? el_rotation(node) : object.rotation,
		radius: object.radius,
		radius_corners: object.radius_corners
			? Object.assign({}, object.radius_corners)
			: null,
		font_size: object.font_size,
		css: object.css ? Object.assign({}, object.css) : null,
		children: []
	};

	for (const child of object.children)
		snapshot.children.push(editor_capture(child));

	return (snapshot);
}

function
	editor_restore(object, snapshot)
{
	object.x = snapshot.x;
	object.y = snapshot.y;
	object.width = snapshot.width;
	object.height = snapshot.height;
	object.rotation = snapshot.rotation;
	object.radius = snapshot.radius;
	object.radius_corners = snapshot.radius_corners
		? Object.assign({}, snapshot.radius_corners)
		: null;

	if (snapshot.css)
		object.css = Object.assign({}, snapshot.css);

	if (snapshot.font_size !== undefined)
		object.font_size = snapshot.font_size;

	for (let i = 0; i < object.children.length; i++)
		editor_restore(object.children[i], snapshot.children[i]);
}

function
	editor_subtree(object, list)
{
	list = list || [];
	list.push(object);

	for (const child of object.children)
		editor_subtree(child, list);

	return (list);
}

function
	editor_history_discard(entries)
{
	for (const entry of entries)
		if (entry && typeof entry.discard === "function")
			entry.discard();
}

function
	editor_history_push(entry)
{
	editor_history_discard(
		editor.history.slice(editor.history_index + 1)
	);

	editor.history.length = editor.history_index + 1;
	editor.history.push(entry);

	const	limit = SETTINGS.history_limit;

	if (limit > 0 && editor.history.length > limit)
		editor_history_discard(
			editor.history.splice(0, editor.history.length - limit)
		);

	editor.history_index = editor.history.length - 1;
}

function
	editor_undo()
{
	if (editor.history_index < 0)
		return (false);

	editor.history[editor.history_index].undo();
	editor.history_index--;

	workspace_bake();
	editor_notify();

	return (true);
}

function
	editor_redo()
{
	if (editor.history_index >= editor.history.length - 1)
		return (false);

	editor.history_index++;
	editor.history[editor.history_index].redo();

	workspace_bake();
	editor_notify();

	return (true);
}

function
	editor_snap_child_mask(child, edges)
{
	const	mask = {x_min: false, x_max: false, y_min: false, y_max: false};

	if (!edges)
		return (mask);

	const	mode_x = typeof layout_mode === "function"
		? layout_mode(child, "left")
		: "start";
	const	mode_y = typeof layout_mode === "function"
		? layout_mode(child, "top")
		: "start";

	const	tracks = function (mode, edge)
	{
		if (mode === "stretch" || mode === "scale" || mode === "center")
			return (true);

		if (edge === "min")
			return (mode === "start");

		if (edge === "max")
			return (mode === "end");

		return (false);
	};

	if (edges.x === "min" && tracks(mode_x, "min"))
		mask.x_min = true;

	if (edges.x === "max" && tracks(mode_x, "max"))
		mask.x_max = true;

	if (edges.y === "min" && tracks(mode_y, "min"))
		mask.y_min = true;

	if (edges.y === "max" && tracks(mode_y, "max"))
		mask.y_max = true;

	return (mask);
}


function
	editor_snap_candidates(moving, include_children, edges, region)
{
	const	scope = editor.selection.length
		? editor_page_scope(editor.selection[0])
		: null;

	const	skip = [];

	if (include_children)
		for (const object of moving)
			skip.push(object);
	else
		for (const object of moving)
			editor_subtree(object, skip);

	const	list = [];
	const	root = scope ? scope.children : workspace.objects;

	const	nearby = function (items)
	{
		if (!region || !items.length)
			return (items);

		const	parent = items[0].parent;
		const	found = spatial_query(
			parent, region.min_x, region.min_y, region.max_x, region.max_y
		);
		const	set = new Set(found);

		for (const object of items)
			if (!object.spatial_cells)
				set.add(object);

		return (items.filter(function (object) { return (set.has(object)); }));
	};

	const	collect = function (items, mask)
	{
		for (const object of nearby(items))
		{
			if (skip.indexOf(object) >= 0)
				continue ;

			list.push({rect: editor_rect(object), mask: mask});

			if (object.type !== "page" && object.children.length)
				collect(object.children, mask);
		}
	};

	collect(root, null);

	if (include_children)
		for (const object of moving)
			for (const child of object.children)
				collect([child], editor_snap_child_mask(child, edges));

	if (scope)
		list.push({rect: editor_rect(scope), mask: null});

	return (list);
}


function
	editor_snap_axis(values, candidates, threshold)
{
	let	best = null;

	for (const value of values)
		for (const candidate of candidates)
		{
			const	diff = candidate.at - value.at;

			if (Math.abs(diff) > threshold)
				continue ;

			if (best === null || Math.abs(diff) < Math.abs(best.diff))
				best = {diff: diff, at: candidate.at, rect: candidate.rect};
		}

	return (best);
}

function
	editor_snap_rect(rect, moving, lock_x, lock_y, include_children, edges)
{
	const	threshold = SETTINGS.snap_distance / workspace.camera.zoom;
	const	region = workspace_visible_bounds(SETTINGS.snap_view_margin);
	const	candidates = editor_snap_candidates(
		moving, include_children, edges, region
	);

	const	xs = [];
	const	ys = [];

	for (const entry of candidates)
	{
		const	candidate = entry.rect;
		const	mask = entry.mask;

		if (!mask || !mask.x_min)
			xs.push({at: candidate.x, rect: candidate, kind: "min"});

		xs.push({at: candidate.x + candidate.width / 2, rect: candidate, kind: "mid"});

		if (!mask || !mask.x_max)
			xs.push({at: candidate.x + candidate.width, rect: candidate, kind: "max"});

		if (!mask || !mask.y_min)
			ys.push({at: candidate.y, rect: candidate, kind: "min"});

		ys.push({at: candidate.y + candidate.height / 2, rect: candidate, kind: "mid"});

		if (!mask || !mask.y_max)
			ys.push({at: candidate.y + candidate.height, rect: candidate, kind: "max"});
	}

	const	guides = [];

	let	dx = 0;
	let	dy = 0;

	const	pick_x = !edges
		? [{at: rect.x, kind: "min"}, {at: rect.x + rect.width / 2, kind: "mid"},
			{at: rect.x + rect.width, kind: "max"}]
		: (edges.x === "min"
			? [{at: rect.x, kind: "min"}]
			: (edges.x === "max" ? [{at: rect.x + rect.width, kind: "max"}] : []));

	const	pick_y = !edges
		? [{at: rect.y, kind: "min"}, {at: rect.y + rect.height / 2, kind: "mid"},
			{at: rect.y + rect.height, kind: "max"}]
		: (edges.y === "min"
			? [{at: rect.y, kind: "min"}]
			: (edges.y === "max" ? [{at: rect.y + rect.height, kind: "max"}] : []));

	const	span = function (a_min, a_max, b_min, b_max)
	{
		const	center_a = (a_min + a_max) / 2;
		const	far_b = center_a <= (b_min + b_max) / 2 ? b_max : b_min;

		return ({from: Math.min(center_a, far_b), to: Math.max(center_a, far_b)});
	};

	if (!lock_x && pick_x.length)
	{
		const	best = editor_snap_axis(pick_x, xs, threshold);

		if (best)
		{
			dx = best.diff;

			const	extent = span(
				rect.y, rect.y + rect.height,
				best.rect.y, best.rect.y + best.rect.height);

			const	crossings = [];

			for (const edge of [rect.y, rect.y + rect.height,
				best.rect.y, best.rect.y + best.rect.height])
				if (edge > Math.min(extent.from, extent.to) + 0.5 &&
					edge < Math.max(extent.from, extent.to) - 0.5)
					crossings.push(edge);

			guides.push({
				axis: "x",
				at: best.at,
				rect: best.rect,
				from: extent.from,
				to: extent.to,
				crossings: crossings
			});
		}
	}

	if (!lock_y && pick_y.length)
	{
		const	best = editor_snap_axis(pick_y, ys, threshold);

		if (best)
		{
			dy = best.diff;

			const	extent = span(
				rect.x, rect.x + rect.width,
				best.rect.x, best.rect.x + best.rect.width);

			const	crossings = [];

			for (const edge of [rect.x, rect.x + rect.width,
				best.rect.x, best.rect.x + best.rect.width])
				if (edge > Math.min(extent.from, extent.to) + 0.5 &&
					edge < Math.max(extent.from, extent.to) - 0.5)
					crossings.push(edge);

			guides.push({
				axis: "y",
				at: best.at,
				rect: best.rect,
				from: extent.from,
				to: extent.to,
				crossings: crossings
			});
		}
	}

	const	paired = [];

	for (const guide of guides)
	{
		const	rect_b = guide.rect;

		if (!rect_b)
			continue ;

		if (guide.axis === "x" && rect.width === rect_b.width &&
			rect.x + dx === rect_b.x)
		{
			paired.push({
				axis: "x",
				at: rect_b.x + rect_b.width,
				from: guide.from,
				to: guide.to
			});
		}

		if (guide.axis === "y" && rect.height === rect_b.height &&
			rect.y + dy === rect_b.y)
		{
			paired.push({
				axis: "y",
				at: rect_b.y + rect_b.height,
				from: guide.from,
				to: guide.to
			});
		}
	}

	for (const guide of paired)
		guides.push(guide);

	editor.guides = guides;

	return ({dx: dx, dy: dy});
}

const	PAGE_CLONE_QUEUE = {
	items: [],
	running: false,
	frame_budget_ms: 6
};

function
	editor_defer_page_clone(object, twin)
{
	twin.clone_pending = true;
	twin.is_twin = true;

	PAGE_CLONE_QUEUE.items.push({source: object, twin: twin});

	editor_page_clone_worker_start();
}

function
	editor_page_clone_worker_start()
{
	if (PAGE_CLONE_QUEUE.running)
		return ;

	PAGE_CLONE_QUEUE.running = true;

	requestAnimationFrame(editor_page_clone_worker_step);
}

function
	editor_page_clone_worker_step()
{
	const	deadline = (typeof performance !== "undefined" ? performance.now() : Date.now())
		+ PAGE_CLONE_QUEUE.frame_budget_ms;

	while (PAGE_CLONE_QUEUE.items.length)
	{
		const	now = typeof performance !== "undefined" ? performance.now() : Date.now();

		if (now >= deadline)
			break ;

		const	entry = PAGE_CLONE_QUEUE.items.shift();

		editor_page_clone_complete(entry.source, entry.twin);
	}

	if (PAGE_CLONE_QUEUE.items.length)
	{
		requestAnimationFrame(editor_page_clone_worker_step);
		return ;
	}

	PAGE_CLONE_QUEUE.running = false;
}

function
	editor_page_clone_complete(object, twin)
{
	if (twin.detached || !twin.dom || !twin.dom.parentNode)
		return ;

	const	placeholder = twin.dom;
	const	real_node = twin.src
		? document.createElement("iframe")
		: object.dom.cloneNode(true);

	if (twin.src)
		real_node.setAttribute("src", twin.src);

	placeholder.parentNode.replaceChild(real_node, placeholder);

	twin.dom = real_node;
	real_node.__obj = twin;

	if (twin.watcher)
	{
		twin.watcher.disconnect();
		twin.watcher = null;
	}

	if (typeof layout_watch === "function")
		layout_watch(twin);

	if (!twin.src)
	{
		const	twin_host = typeof workspace_page_host === "function"
			? workspace_page_host(twin)
			: null;

		const	source_host = typeof workspace_page_host === "function"
			? workspace_page_host(object)
			: null;

		if (twin_host && source_host)
		{
			for (const source_child of source_host.children)
				twin_host.appendChild(source_child.cloneNode(true));

			twin.written = true;
		}

		twin.children = [];
		editor_clone_page_children(object.children, twin_host, twin);
	}

	workspace_bake_subtree(twin);

	twin.clone_pending = false;

	if (typeof editor_notify === "function")
		editor_notify();
}

function
	editor_clone(object, parent, index)
{
	if (!object.dom || !object.dom.cloneNode)
		return (null);

	if (object.type === "page")
	{
		const	placeholder = editor_page_placeholder(object);

		return (editor_clone_node(object, placeholder, parent, index));
	}

	return (editor_clone_node(object, object.dom.cloneNode(true),
		parent, index));
}

function
	editor_page_placeholder(object)
{
	const	node = document.createElement("div");

	node.className = "obj_page_placeholder";

	return (node);
}

function
	editor_clone_node(object, node, parent, index)
{
	const	props = {
		x: object.x, y: object.y,
		width: object.width, height: object.height,
		rotation: object.rotation,
		color: object.color, src: object.src,
		font_size: object.font_size, radius: object.radius,
		flow: object.flow,
		imported: object.imported,
		live: object.live,
		html: object.html,
		base: object.base,
		radius_corners: object.radius_corners
			? Object.assign({}, object.radius_corners)
			: null
	};

	const	twin = workspace_object_wrap(
		node, object.type, props, parent, index
	);

	if (!twin)
		return (null);

	twin.is_twin = true;

	if (object.css)
		twin.css = Object.assign({}, object.css);

	if (object.type === "page")
	{
		twin.src = object.src;
		twin.live = object.live;
		twin.html = object.html;
		twin.base = object.base;
		twin.children = [];

		editor_defer_page_clone(object, twin);

		return (twin);
	}

	const	sources = object.dom.children;

	for (const child of object.children)
	{
		if (child === twin)
			continue ;

		const	at = Array.prototype.indexOf.call(sources, child.dom);
		const	twin_node = at >= 0 ? node.children[at] : null;

		if (twin_node)
			editor_clone_node(child, twin_node, twin, undefined);
		else
			editor_clone(child, twin, undefined);
	}

	return (twin);
}

function
	editor_clone_page_children(sources, host, parent)
{
	const	nodes = host ? Array.prototype.slice.call(host.children) : [];
	const	out = [];
	let	node_index = 0;

	for (let i = 0; i < sources.length; i++)
	{
		const	source = sources[i];

		if (source === parent)
		{
			const	stray = nodes[node_index];

			node_index++;

			if (stray && stray.parentNode === host)
				host.removeChild(stray);

			continue ;
		}

		const	node = nodes[node_index];

		node_index++;

		if (!node)
			continue ;

		const	twin = editor_rebind_clone(source, node, parent);

		if (twin)
			out.push(twin);
	}

	parent.children = out;
}

function
	editor_rebind_clone(source, node, parent)
{
	const	props = {
		x: source.x, y: source.y,
		width: source.width, height: source.height,
		rotation: source.rotation,
		color: source.color, src: source.src,
		font_size: source.font_size, radius: source.radius,
		flow: source.flow,
		imported: source.imported,
		live: source.live,
		html: source.html,
		base: source.base,
		radius_corners: source.radius_corners
			? Object.assign({}, source.radius_corners)
			: null
	};

	const	twin = workspace_object_wrap(node, source.type, props, parent, undefined);

	if (!twin)
		return (null);

	if (source.css)
		twin.css = Object.assign({}, source.css);

	if (source.type === "page")
	{
		if (source.src)
		{
			return (twin);
		}

		twin.html = source.html;
		twin.base = source.base;
		twin.children = [];

		editor_defer_page_clone(source, twin);

		return (twin);
	}

	const	child_nodes = source.dom.children;
	const	out = [];

	for (const child of source.children)
	{
		if (child === twin)
			continue ;

		const	at = Array.prototype.indexOf.call(child_nodes, child.dom);
		const	child_node = at >= 0 ? node.children[at] : null;

		const	child_twin = child_node
			? editor_rebind_clone(child, child_node, twin)
			: editor_clone(child, twin, undefined);

		if (child_twin)
			out.push(child_twin);
	}

	twin.children = out;

	return (twin);
}

function
	editor_create(type, props, parent)
{
	const	target = parent !== undefined ? parent : editor.scope;
	const	object = workspace_object_create(type, props || {}, target, undefined);

	const	list = target ? target.children : workspace.objects;
	const	index = list.indexOf(object);

	editor_history_push({
		undo: function () { workspace_object_detach(object); },
		redo: function () { workspace_object_attach(object, target, index); }
	});

	workspace_bake();
	editor_select([object], false);

	return (object);
}

function
	editor_select(objects, add)
{
	if (!objects)
		objects = [];

	if (!Array.isArray(objects))
		objects = [objects];

	if (!add)
		editor.selection = objects.slice();
	else
		for (const object of objects)
			if (editor.selection.indexOf(object) < 0)
				editor.selection.push(object);

	editor_sync_focus();
	editor_notify();
}

function
	editor_clear_selection()
{
	editor.selection = [];
	editor_notify();
}

function
	editor_select_all()
{
	editor_select(editor_scope_list().filter(function (object)
	{
		return (!object.locked);
	}), false);
}

function
	editor_enter(object)
{
	if (!object || !object.children)
		return ;

	editor_hold_cancel();

	editor.scope = object;
	editor.selection = [];
	editor_notify();
}

function
	editor_exit()
{
	if (!editor.scope)
	{
		editor_clear_selection();
		return ;
	}

	const	previous = editor.scope;

	editor.scope = previous.parent;
	editor.selection = [previous];

	editor_notify();
}

function
	editor_delete(objects)
{
	const	targets = (objects || editor.selection).slice();

	if (!targets.length)
		return ;

	const	records = [];

	for (const object of targets)
	{
		const	parent = object.parent;
		const	list = parent ? parent.children : workspace.objects;

		records.push({object: object, parent: parent, index: list.indexOf(object)});
	}

	records.sort(function (a, b) { return (a.index - b.index); });

	const	remove = function ()
	{
		for (let i = records.length - 1; i >= 0; i--)
			workspace_object_detach(records[i].object);
	};

	const	restore = function ()
	{
		for (const record of records)
			workspace_object_attach(
				record.object, record.parent, record.index
			);
	};

	if (editor.hover && targets.indexOf(editor.hover) >= 0)
		editor.hover = null;

	if (editor.hold_timer !== null)
		editor_hold_cancel();

	editor_history_push({
		undo: restore,
		redo: remove,
		discard: function ()
		{
			for (const record of records)
				workspace_object_release(record.object);
		}
	});

	remove();

	editor.selection = [];

	workspace_bake();
	editor_notify();
}

function
	editor_duplicate(dx, dy)
{
	if (!editor.selection.length)
		return ([]);

	dx = dx === undefined ? 10 : dx;
	dy = dy === undefined ? 10 : dy;

	const	copies = [];

	workspace_batch_start();

	for (const object of editor.selection)
	{
		const	copy = editor_clone(object, object.parent, undefined);

		copy.x += dx;
		copy.y += dy;

		copies.push(copy);
	}

	workspace_batch_flush();

	const	records = [];

	for (const copy of copies)
	{
		const	list = copy.parent ? copy.parent.children : workspace.objects;

		records.push({object: copy, parent: copy.parent, index: list.indexOf(copy)});
	}

	editor_history_push({
		undo: function ()
		{
			for (const record of records)
				workspace_object_detach(record.object);
		},
		redo: function ()
		{
			for (const record of records)
				workspace_object_attach(record.object, record.parent, record.index);
		}
	});

	for (const copy of copies)
		layout_commit(copy);

	workspace_bake();
	editor_select(copies, false);

	return (copies);
}

function
	editor_group()
{
	if (editor.selection.length < 2)
		return (null);

	const	bbox = editor_aabb(editor.selection);
	const	parent = editor.selection[0].parent;
	const	moved = editor.selection.slice();
	const	records = [];

	for (const object of moved)
	{
		const	list = object.parent ? object.parent.children : workspace.objects;

		records.push({
			object: object, parent: object.parent,
			index: list.indexOf(object), x: object.x, y: object.y
		});
	}

	const	origin = parent
		? editor_to_world(parent, 0, 0)
		: {x: 0, y: 0};

	const	group = workspace_object_create(
		"group",
		{
			x: bbox.x - origin.x, y: bbox.y - origin.y,
			width: bbox.width, height: bbox.height
		},
		parent,
		undefined
	);

	const	apply = function ()
	{
		for (const record of records)
		{
			const	world = editor_to_world(record.object.parent, record.object.x, record.object.y);

			workspace_object_detach(record.object);
			workspace_object_attach(record.object, group, undefined);

			record.object.x = world.x - bbox.x;
			record.object.y = world.y - bbox.y;
		}
	};

	apply();

	editor_history_push({
		undo: function ()
		{
			for (const record of records)
			{
				workspace_object_detach(record.object);
				workspace_object_attach(record.object, record.parent, record.index);
				record.object.x = record.x;
				record.object.y = record.y;
			}

			workspace_object_detach(group);
		},
		redo: function ()
		{
			workspace_object_attach(group, parent, undefined);
			apply();
		}
	});

	layout_commit_tree(group);

	workspace_bake();
	editor_select([group], false);

	return (group);
}

function
	editor_ungroup()
{
	const	groups = editor.selection.filter(
		function (object) { return (object.type === "group"); }
	);

	if (!groups.length)
		return ;

	const	records = [];
	const	freed = [];

	for (const group of groups)
	{
		const	parent = group.parent;
		const	list = parent ? parent.children : workspace.objects;
		const	index = list.indexOf(group);
		const	children = group.children.slice();

		records.push({
			group: group, parent: parent, index: index, children: children,
			positions: children.map(function (c) { return ({x: c.x, y: c.y}); })
		});

		const	origin = parent ? editor_to_world(parent, 0, 0) : {x: 0, y: 0};

		for (const child of children)
		{
			const	world = editor_to_world(child.parent, child.x, child.y);

			workspace_object_detach(child);
			workspace_object_attach(child, parent, undefined);

			child.x = world.x - origin.x;
			child.y = world.y - origin.y;

			freed.push(child);
		}

		workspace_object_detach(group);
	}

	editor_history_push({
		undo: function ()
		{
			for (const record of records)
			{
				workspace_object_attach(record.group, record.parent, record.index);

				for (let i = 0; i < record.children.length; i++)
				{
					workspace_object_detach(record.children[i]);
					workspace_object_attach(record.children[i], record.group, undefined);
					record.children[i].x = record.positions[i].x;
					record.children[i].y = record.positions[i].y;
				}
			}
		},
		redo: function ()
		{
			for (const record of records)
			{
				const	origin = record.parent
					? editor_to_world(record.parent, 0, 0)
					: {x: 0, y: 0};

				for (const child of record.children)
				{
					const	world = editor_to_world(child.parent, child.x, child.y);

					workspace_object_detach(child);
					workspace_object_attach(child, record.parent, undefined);

					child.x = world.x - origin.x;
					child.y = world.y - origin.y;
				}

				workspace_object_detach(record.group);
			}
		}
	});

	for (const child of freed)
		layout_commit(child);

	workspace_bake();
	editor_select(freed, false);
}

function
	editor_order(direction)
{
	if (!editor.selection.length)
		return ;

	const	records = [];

	for (const object of editor.selection)
	{
		const	list = object.parent ? object.parent.children : workspace.objects;

		records.push({object: object, list: list, index: list.indexOf(object)});
	}

	const	apply = function (dir)
	{
		for (const record of records)
		{
			const	list = record.list;
			const	from = list.indexOf(record.object);

			let	to = from;

			if (dir === "front")
				to = list.length - 1;
			else if (dir === "back")
				to = 0;
			else if (dir === "forward")
				to = Math.min(list.length - 1, from + 1);
			else if (dir === "backward")
				to = Math.max(0, from - 1);

			list.splice(from, 1);
			list.splice(to, 0, record.object);
		}
	};

	apply(direction);

	editor_history_push({
		undo: function ()
		{
			for (const record of records)
			{
				const	from = record.list.indexOf(record.object);

				record.list.splice(from, 1);
				record.list.splice(record.index, 0, record.object);
			}
		},
		redo: function () { apply(direction); }
	});

	workspace_bake();
}

function
	editor_set_rotation(object, degrees)
{
	if (!object)
		return ;

	const	before = object.rotation;

	object.rotation = degrees;

	editor_history_push({
		undo: function () { object.rotation = before; },
		redo: function () { object.rotation = degrees; }
	});

	workspace_bake();
	editor_notify();
}

function
	editor_set_text(object, html)
{
	if (!object || object.type !== "text")
		return ;

	const	before = object.dom.innerHTML;

	object.dom.innerHTML = html;

	editor_history_push({
		undo: function () { object.dom.innerHTML = before; },
		redo: function () { object.dom.innerHTML = html; }
	});

	editor_notify();
}

function
	editor_text_point(object, client_x, client_y)
{
	const	doc = object.dom.ownerDocument;

	if (doc === document)
		return ({x: client_x, y: client_y});

	const	frame = doc.defaultView ? doc.defaultView.frameElement : null;

	if (!frame)
		return (null);

	const	rect = frame.getBoundingClientRect();
	const	scale = frame.offsetWidth ? rect.width / frame.offsetWidth : 1;

	return ({
		x: (client_x - rect.left) / (scale || 1),
		y: (client_y - rect.top) / (scale || 1)
	});
}

function
	editor_text_under(object, client_x, client_y)
{
	const	doc = object.dom.ownerDocument;
	const	point = editor_text_point(object, client_x, client_y);

	if (!point || !doc.elementFromPoint)
		return (null);

	return (doc.elementFromPoint(point.x, point.y));
}

function
	editor_text_caret(object, client_x, client_y, keep)
{
	const	doc = object.dom.ownerDocument;
	const	point = editor_text_point(object, client_x, client_y);

	if (!point)
		return ;

	const	x = point.x;
	const	y = point.y;

	let	range = null;

	if (doc.caretRangeFromPoint)
		range = doc.caretRangeFromPoint(x, y);
	else if (doc.caretPositionFromPoint)
	{
		const	position = doc.caretPositionFromPoint(x, y);

		if (position)
		{
			range = doc.createRange();
			range.setStart(position.offsetNode, position.offset);
			range.collapse(true);
		}
	}

	const	selection = doc.getSelection();

	if (!selection)
		return ;

	if (range && !object.dom.contains(
		range.startContainer.nodeType === 1
			? range.startContainer
			: range.startContainer.parentNode))
		range = null;

	if (!range)
	{
		const	anchor = selection.anchorNode;

		if (keep && anchor && object.dom.contains(
			anchor.nodeType === 1 ? anchor : anchor.parentNode))
			return ;

		range = doc.createRange();
		range.selectNodeContents(object.dom);
		range.collapse(false);
	}

	selection.removeAllRanges();
	selection.addRange(range);
}

function
	editor_text_focus(object, client_x, client_y, keep)
{
	const	doc = object.dom.ownerDocument;

	if (doc !== document)
	{
		const	frame = doc.defaultView ? doc.defaultView.frameElement : null;

		if (frame && document.activeElement !== frame)
		{
			try
			{
				frame.focus({preventScroll: true});
			}
			catch (error)
			{
				frame.focus();
			}
		}
	}

	if (doc.activeElement !== object.dom)
	{
		try
		{
			object.dom.focus({preventScroll: true});
		}
		catch (error)
		{
			object.dom.focus();
		}
	}

	editor_text_caret(object, client_x, client_y, keep);
}

function
	editor_toggle_lock(objects)
{
	const	targets = (objects || editor.selection).slice();

	if (!targets.length)
		return (false);

	const	locking = !targets.every(function (object)
	{
		return (object.locked);
	});

	const	apply = function (state)
	{
		for (const object of targets)
		{
			object.locked = state;

			if (state)
				object.dom.classList.add("is_locked");
			else
				object.dom.classList.remove("is_locked");
		}
	};

	apply(locking);

	editor_history_push({
		undo: function () { apply(!locking); },
		redo: function () { apply(locking); }
	});

	if (locking)
		editor.selection = [];

	editor_notify();

	return (locking);
}

function
	editor_media_doc(object)
{
	if (object.type !== "page" && object.type !== "pdf")
		return (null);

	try
	{
		const	doc = object.dom.contentDocument;

		return (doc && doc.documentElement ? doc : null);
	}
	catch (error)
	{
		return (null);
	}
}

function
	editor_media_shield(on)
{
	const	object = editor.media;

	if (!object || (object.type !== "page" && object.type !== "pdf"))
		return (false);

	if (editor_media_doc(object))
		return (false);

	object.dom.style.pointerEvents = on ? "none" : "auto";

	return (true);
}

function
	editor_media_wheel_bind(object)
{
	const	doc = editor_media_doc(object);

	if (!doc)
		return (false);

	editor.media_wheel = function (event)
	{
		if (!event.ctrlKey && !event.metaKey)
			return ;

		event.preventDefault();

		const	rect = object.dom.getBoundingClientRect();
		const	width = object.dom.offsetWidth || 1;
		const	ratio = (rect.width / width) || 1;

		workspace_zoom_at(
			rect.left + event.clientX * ratio,
			rect.top + event.clientY * ratio,
			Math.exp(-event.deltaY * SETTINGS.zoom_speed)
		);
	};

	doc.addEventListener("wheel", editor.media_wheel,
		{capture: true, passive: false});

	return (true);
}

function
	editor_media_keys_bind(object)
{
	const	doc = editor_media_doc(object);

	if (!doc)
		return (false);

	editor.media_keys = function (event)
	{
		editor_alt_track(event);

		if (event.code === "Space")
		{
			event.preventDefault();
			event.stopPropagation();

			if (event.type === "keydown")
				workspace_space_down(event);
			else
				workspace_space_up(event);

			return ;
		}

		if (event.type !== "keydown")
			return ;

		const	command = event.ctrlKey || event.metaKey;

		if (event.key === "Escape" ||
			(command && event.key.toLowerCase() === "z") ||
			(command && event.key.toLowerCase() === "y"))
		{
			event.preventDefault();
			event.stopPropagation();

			editor_key_down(event);
		}
	};

	doc.addEventListener("keydown", editor.media_keys, true);
	doc.addEventListener("keyup", editor.media_keys, true);

	return (true);
}

function
	editor_media_keys_free(object)
{
	const	doc = editor_media_doc(object);

	if (doc && editor.media_keys)
	{
		doc.removeEventListener("keydown", editor.media_keys, true);
		doc.removeEventListener("keyup", editor.media_keys, true);
	}

	editor.media_keys = null;
}

function
	editor_media_release_focus(object)
{
	try
	{
		if (object.dom.blur)
			object.dom.blur();
	}
	catch (error)
	{
	}

	try
	{
		window.focus();

		if (document.activeElement && document.activeElement.blur &&
			document.activeElement !== document.body)
			document.activeElement.blur();
	}
	catch (error)
	{
	}
}

function
	editor_media_wheel_free(object)
{
	const	doc = editor_media_doc(object);

	if (doc && editor.media_wheel)
		doc.removeEventListener("wheel", editor.media_wheel, true);

	editor.media_wheel = null;
}

function
	editor_sync_media_focus()
{
	const	next = editor.media && editor.media.dom ? editor.media.dom : null;

	if (next === media_focused_object)
		return ;

	media_focused_object = next;
	on_object_media_focused();
}

function
	editor_media_start(object)
{
	if (!object || MEDIA_USABLE.indexOf(object.type) < 0)
		return (false);

	editor_media_end();

	editor.media = object;

	for (const page of editor_page_chain(object))
		page.dom.style.pointerEvents = "auto";

	object.dom.style.pointerEvents = "auto";

	if (object.type === "video")
		object.dom.controls = true;

	object.dom.classList.add("is_media");

	editor_media_wheel_bind(object);
	editor_media_keys_bind(object);

	editor_sync_media_focus();
	editor_notify();

	return (true);
}

function
	editor_media_end()
{
	if (!editor.media)
		return ;

	const	object = editor.media;

	editor_media_wheel_free(object);
	editor_media_keys_free(object);
	editor_media_shield(false);
	editor_media_release_focus(object);

	if (object.type === "video")
		object.dom.controls = false;

	object.dom.style.pointerEvents = "";
	object.dom.classList.remove("is_media");

	editor.media = null;

	editor_pages_lock();
	editor_notify();
}

function
	editor_text_fit(object)
{
	if (!object || object.type !== "text" || !object.dom)
		return (false);

	const	node = object.dom;
	const	scale = workspace.baked_zoom || 1;
	const	held = node.style.height;

	workspace.painting = true;
	node.style.height = "auto";

	const	natural = node.scrollHeight;
	const	widest = node.scrollWidth;

	node.style.height = held;

	if (object.watcher)
		object.watcher.takeRecords();

	workspace.painting = false;

	const	height = Math.max(1, Math.ceil(natural / scale));
	const	width = Math.max(1, Math.ceil(widest / scale));

	let	changed = false;

	if (height !== object.height)
	{
		object.height = height;
		changed = true;
	}

	if (width > object.width)
	{
		object.width = width;
		changed = true;
	}

	if (!changed)
		return (false);

	layout_commit(object);
	workspace_bake_subtree(object);
	workspace_update();

	return (true);
}

function
	editor_text_edit_start(object, client_x, client_y)
{
	if (editor.editing_text)
		editor_text_edit_end();

	const	doc = object.dom.ownerDocument;

	editor.editing_text = {
		object: object,
		before: object.dom.innerHTML,
		doc: doc,
		on_down: null,
		on_input: null
	};
	editor.editing_text.on_input = function ()
	{
		editor_text_fit(object);
		editor_notify();
	};

	object.dom.addEventListener("input", editor.editing_text.on_input);

	for (const page of editor_page_chain(object))
		page.dom.style.pointerEvents = "auto";

	object.dom.contentEditable = "true";
	object.dom.classList.add("is_editing");
	editor_text_focus(object, client_x, client_y, false);

	if (typeof requestAnimationFrame === "function")
		requestAnimationFrame(function ()
		{
			if (editor.editing_text && editor.editing_text.object === object)
				editor_text_focus(object, client_x, client_y, false);
		});

	if (doc !== document)
	{
		editor.editing_text.on_down = function (event)
		{
			if (!object.dom.contains(event.target))
				editor_text_edit_end();
		};

		doc.addEventListener("pointerdown", editor.editing_text.on_down, true);
		doc.addEventListener("keydown", editor_key_down, true);
	}

	editor_notify();
}

function
	editor_text_edit_end()
{
	if (!editor.editing_text)
		return ;

	const	info = editor.editing_text;
	const	object = info.object;
	const	after = object.dom.innerHTML;

	if (info.on_input)
		object.dom.removeEventListener("input", info.on_input);

	object.dom.contentEditable = "false";
	object.dom.classList.remove("is_editing");

	editor_text_fit(object);

	if (info.doc.getSelection())
		info.doc.getSelection().removeAllRanges();

	if (window.getSelection)
		window.getSelection().removeAllRanges();

	if (info.on_down)
	{
		info.doc.removeEventListener("pointerdown", info.on_down, true);
		info.doc.removeEventListener("keydown", editor_key_down, true);
	}

	if (info.doc.defaultView && info.doc.defaultView.frameElement)
		info.doc.defaultView.frameElement.blur();

	editor.editing_text = null;

	editor_pages_lock();

	if (after !== info.before)
		editor_history_push({
			undo: function () { object.dom.innerHTML = info.before; },
			redo: function () { object.dom.innerHTML = after; }
		});

	editor_notify();
}

function
	editor_needs_flat_highlight(object)
{
	if (Math.abs(editor_world_angle(object)) > 0.001)
		return (true);

	const	corners = object.radius_corners || editor_radius_read(object);

	if (corners)
		for (const name in corners)
			if (corners[name] > 0)
				return (true);

	return (!!object.radius && object.radius > 0);
}

function
	editor_measure_target()
{
	if (!editor.selection.length)
		return (null);

	if (editor.mode === "move" && editor.clone_sources &&
		editor.clone_sources.length)
		return (editor.clone_sources);

	if (editor.alt && editor.hover &&
		editor.selection.indexOf(editor.hover) < 0)
		return ([editor.hover]);

	return (null);
}

function
	editor_measures()
{
	const	target = editor_measure_target();

	if (!target)
		return ([]);

	const	a = editor_aabb(editor.selection);
	const	b = editor_aabb(target);

	const	a2x = a.x + a.width;
	const	a2y = a.y + a.height;
	const	b2x = b.x + b.width;
	const	b2y = b.y + b.height;

	const	overlap_x = a.x < b2x && b.x < a2x;
	const	overlap_y = a.y < b2y && b.y < a2y;

	const	out = [];

	const	push = function (x1, y1, x2, y2)
	{
		const	value = Math.round(Math.hypot(x2 - x1, y2 - y1));

		if (value <= 0)
			return ;

		out.push({x1: x1, y1: y1, x2: x2, y2: y2, value: value});
	};

	const	guide = function (x1, y1, x2, y2)
	{
		if (Math.abs(x2 - x1) < 0.5 && Math.abs(y2 - y1) < 0.5)
			return ;

		out.push({x1: x1, y1: y1, x2: x2, y2: y2, dashed: true});
	};

	if (overlap_x && overlap_y)
	{
		const	mid_y = (Math.max(a.y, b.y) + Math.min(a2y, b2y)) / 2;
		const	mid_x = (Math.max(a.x, b.x) + Math.min(a2x, b2x)) / 2;

		push(b.x, mid_y, a.x, mid_y);
		push(a2x, mid_y, b2x, mid_y);
		push(mid_x, b.y, mid_x, a.y);
		push(mid_x, a2y, mid_x, b2y);

		return (out);
	}

	/*
	**	Anchored on the selection, the way a ruler is: the horizontal
	**	measure sits at the selection's own middle and the vertical one
	**	at its centre line, so the two meet the selection instead of
	**	crossing each other somewhere in between.
	*/
	const	anchor_x = a.x + a.width / 2;
	const	anchor_y = a.y + a.height / 2;

	const	edge_x = b.x >= a2x ? b.x : (b2x <= a.x ? b2x : null);
	const	edge_y = b.y >= a2y ? b.y : (b2y <= a.y ? b2y : null);

	if (!overlap_x)
	{
		const	y = overlap_y
			? (Math.max(a.y, b.y) + Math.min(a2y, b2y)) / 2
			: anchor_y;

		if (b.x >= a2x)
			push(a2x, y, b.x, y);
		else
			push(b2x, y, a.x, y);

		if (!overlap_y && edge_x !== null && edge_y !== null)
			guide(edge_x, edge_y, edge_x, y);
	}

	if (!overlap_y)
	{
		const	x = overlap_x
			? (Math.max(a.x, b.x) + Math.min(a2x, b2x)) / 2
			: anchor_x;

		if (b.y >= a2y)
			push(x, a2y, x, b.y);
		else
			push(x, b2y, x, a.y);

		if (!overlap_x && edge_x !== null && edge_y !== null)
			guide(edge_x, edge_y, x, edge_y);
	}

	return (out);
}

function
	editor_screen_points(frame)
{
	const	points = editor_frame_points(frame);
	const	out = {};

	for (const name in points)
		out[name] = workspace_world_to_screen(points[name].x, points[name].y);

	return (out);
}

function
	editor_handle_rects(frame)
{
	if (!frame)
		return ([]);

	const	points = editor_screen_points(frame);
	const	size = SETTINGS.handle_size;
	const	rects = [];

	for (const name of HANDLE_PINS)
		rects.push({
			name: name,
			x: points[name].x - size / 2,
			y: points[name].y - size / 2,
			width: size,
			height: size,
			cx: points[name].x,
			cy: points[name].y
		});

	return (rects);
}

function
	editor_frame_axes(frame)
{
	const	origin = workspace_world_to_screen(
		frame.corners[0].x, frame.corners[0].y
	);

	const	across = workspace_world_to_screen(
		frame.corners[1].x, frame.corners[1].y
	);

	const	down = workspace_world_to_screen(
		frame.corners[3].x, frame.corners[3].y
	);

	const	width = Math.hypot(across.x - origin.x, across.y - origin.y);
	const	height = Math.hypot(down.x - origin.x, down.y - origin.y);

	return ({
		origin: origin,
		width: width,
		height: height,
		ux: width
			? {x: (across.x - origin.x) / width, y: (across.y - origin.y) / width}
			: {x: 1, y: 0},
		uy: height
			? {x: (down.x - origin.x) / height, y: (down.y - origin.y) / height}
			: {x: 0, y: 1}
	});
}


function
	editor_frame_local(frame, client_x, client_y)
{
	const	rect = workspace.viewport.getBoundingClientRect();
	const	axes = editor_frame_axes(frame);

	const	dx = (client_x - rect.left) - axes.origin.x;
	const	dy = (client_y - rect.top) - axes.origin.y;

	return (
		{
			x: dx * axes.ux.x + dy * axes.ux.y,
			y: dx * axes.uy.x + dy * axes.uy.y,
			width: axes.width,
			height: axes.height
		}
	);
}

/*
**	The pin never sits exactly at `value * zoom`: it is floored so it stays
**	grabbable at radius 0 and capped so it never collides with the resize
**	handles. Both bounds are screen constants, so in world units they move
**	with the zoom. Drag code must go through the very same mapping, otherwise
**	the pin and the cursor disagree by an amount that changes with the zoom.
*/

function
	editor_radius_step_limit(axes)
{
	return (Math.min(axes.width, axes.height) / 2 - SETTINGS.handle_size);
}

function
	editor_radius_step(value, axes, zoom)
{
	return (Math.min(
		Math.max(SETTINGS.radius_inset, value * zoom),
		editor_radius_step_limit(axes)
	));
}

function
	editor_radius_zones(frame)
{
	if (!frame)
		return ([]);

	const	axes = editor_frame_axes(frame);
	const	zoom = workspace.camera.zoom;

	const	corners = frame.single
		? (frame.object.radius_corners || editor_radius_read(frame.object))
		: null;

	const	radius = frame.single && frame.object.radius
		? frame.object.radius
		: 0;

	const	limit = editor_radius_step_limit(axes);

	if (limit < SETTINGS.radius_inset)
		return ([]);

	const	out = [];

	for (const name of HANDLE_PINS)
	{
		const	value = corners ? (corners[name] || 0) : radius;

		const	step = editor_radius_step(value, axes, zoom);

		const	sx = name.indexOf("w") >= 0 ? step : axes.width - step;
		const	sy = name.indexOf("n") >= 0 ? step : axes.height - step;

		const	flip_x = name.indexOf("w") >= 0 ? 1 : -1;

		out.push({
			name: name,
			cx: axes.origin.x + axes.ux.x * sx + axes.uy.x * sy,
			cy: axes.origin.y + axes.ux.y * sx + axes.uy.y * sy,
			radius: SETTINGS.radius_size,
			value: value,
			step: step,
			label_dx: axes.ux.x * flip_x - axes.uy.x,
			label_dy: axes.ux.y * flip_x - axes.uy.y
		});
	}

	return (out);
}

/*
**	Margin and padding setter buttons.
**
**	One pair per side, both lying flat along the edge and sliding along its
**	outward normal: the padding pill inward, the margin pill outward. The
**	pair shares a fixed slot the length of a whole pill, centred on the edge;
**	padding hangs from the head of that slot and margin from the tail, so as
**	the two close in along the normal they shorten and step aside for each
**	other along the edge instead of colliding. Neither one blocks the other,
**	so a margin dragged past the padding simply passes through it.
**
**	The texture is picked from how far the two pills overlap across the
**	normal, counted in the four units of a pill's width:
**
**	    clear of each other .... default.svg
**	    edges touching ......... 0.svg
**	    1, 2, 3 units in ....... 1.svg, 2.svg, 3.svg
**	    4, same coordinate ..... 4.svg
**
**	A side worth zero, or one that was never set, uses unset.svg laid against
**	the edge instead.
*/

/*
**	The button artwork, inlined from assets/space-setter-buttons/*.svg.
**	Those files stay the source of the shapes, but the editor draws from
**	these paths instead of loading them: a mask or a fetch is blocked by
**	the origin rules when index.html is opened straight off disk, and the
**	buttons would silently vanish. Inline geometry has no origin at all.
*/

const	SPACE_ART = {
	"default": {
		view: "0 0 4 10",
		path: "M0 2C0 0.895431 0.895431 0 2 0C3.10457 0 4 0.895431 4 2L4 8C4 9.10457 3.10457 10 2 10C0.895431 10 0 9.10457 0 8L0 2Z"
	},
	"unset": {
		view: "0 0 3 10",
		path: "M3 8C3 9.10457 2.10457 10 1 10V10C0.447715 10 -3.91405e-08 9.55228 -8.74228e-08 9L-7.86805e-07 1C-8.35087e-07 0.447716 0.447714 2.23128e-07 0.999999 1.74846e-07V1.74846e-07C2.10457 7.8281e-08 3 0.895431 3 2L3 8Z"
	},
	"0": {
		view: "0 0 4 8",
		path: "M4 5.69897C4 6.80354 3.10457 7.69897 2 7.69897C0.895431 7.69897 7.11389e-09 6.80354 1.58893e-08 5.69897L5.32071e-08 1.00175C6.10676e-08 0.0123426 1.28323 -0.376187 1.83205 0.44705L3.6641 3.19513C3.88312 3.52366 4 3.90968 4 4.30453L4 5.69897Z"
	},
	"1": {
		view: "0 0 4 6",
		path: "M4 4.00171C4 5.10628 3.10457 6.00171 2 6.00171C0.895431 6.00171 -7.8281e-08 5.10628 -1.74846e-07 4.00171L-4.37114e-07 1.00171C-5.09154e-07 0.177664 0.940763 -0.292718 1.6 0.201709L3.2 1.40171C3.70361 1.77942 4 2.37219 4 3.00171L4 4.00171Z"
	},
	"2": {
		view: "0 0 4 6",
		path: "M4 3.3833C4 4.48787 3.10457 5.3833 2 5.3833C0.89543 5.3833 -4.12793e-07 4.48787 -3.33791e-07 3.3833L-1.63426e-07 1.00133C-1.10257e-07 0.257953 0.782312 -0.225543 1.44721 0.106907L2.89443 0.830515C3.572 1.1693 4 1.86182 4 2.61937L4 3.3833Z"
	},
	"3": {
		view: "0 0 4 5",
		path: "M4 2.86743C4 3.972 3.10457 4.86743 2 4.86743C0.89543 4.86743 -4.69723e-07 3.972 -4.60948e-07 2.86743L-4.46113e-07 1.00021C-4.41335e-07 0.398716 0.527181 -0.0666708 1.12403 0.00793588L2.24807 0.14844C3.24893 0.273547 4 1.12435 4 2.133L4 2.86743Z"
	},
	"4": {
		view: "0 0 4 5",
		path: "M3.13936e-07 2.5C2.43724e-07 3.60457 0.895431 4.5 2 4.5C3.10457 4.5 4 3.60457 4 2.5L4 1C4 0.447715 3.55228 -1.66287e-07 3 -2.14569e-07L1 -3.89414e-07C0.447716 -4.37697e-07 4.44391e-07 0.447715 4.09285e-07 1L3.13936e-07 2.5Z"
	}
};


const	SPACE_STEPS = [
	{name: "0", height: 8},
	{name: "1", height: 6},
	{name: "2", height: 5.383},
	{name: "3", height: 4.867},
	{name: "4", height: 4.5}
];

const	SPACE_DEFAULT = {name: "default", height: 10};
const	SPACE_UNSET = {name: "unset", height: 10, width: 3};
const	SPACE_WIDTH = 4;

const	SPACE_SIDES = ["top", "right", "bottom", "left"];
const	SPACE_KINDS = ["padding", "margin"];

/*
**	Overlap of the two pills across the normal, in pill-width units. Zero is
**	edge to edge and four is dead on top of one another.
*/

function
	editor_space_level(separation)
{
	const	overlap = SPACE_WIDTH - separation;

	if (overlap < -0.5)
		return (null);

	return (Math.max(0, Math.min(SPACE_STEPS.length - 1,
		Math.round(overlap))));
}

function
	editor_space_values(object)
{
	const	node = object.dom || object;

	const	margin = typeof el_margins === "function"
		? el_margins(node)
		: {top: 0, right: 0, bottom: 0, left: 0};

	const	padding = typeof el_padding === "function"
		? el_padding(node)
		: {top: 0, right: 0, bottom: 0, left: 0};

	return ({margin: margin, padding: padding});
}

/*
**	Outward normal and edge tangent of one side, in screen space, plus the
**	midpoint of that edge. Everything else is expressed in these two vectors,
**	so rotation and zoom need no special handling anywhere below.
*/

function
	editor_space_axis(axes, side)
{
	const	vertical = side === "left" || side === "right";

	const	tangent = vertical ? axes.uy : axes.ux;

	const	sign = (side === "right" || side === "bottom") ? 1 : -1;
	const	normal = vertical
		? {x: axes.ux.x * sign, y: axes.ux.y * sign}
		: {x: axes.uy.x * sign, y: axes.uy.y * sign};

	/*
	**	Which way round the tangent and the normal sit. Taking both straight
	**	from the frame axes pairs top and right one way and bottom and left
	**	the other, so a pill's local x points out of the element on two sides
	**	and into it on the other two. Rotating the artwork to compensate would
	**	also swing it along the edge, so the difference is carried by the
	**	mirror instead, which only touches the axis that is actually wrong.
	*/

	const	hand = Math.sign(
		tangent.x * normal.y - tangent.y * normal.x
	) || 1;

	const	corner_x = axes.origin.x +
		(side === "right" ? axes.ux.x * axes.width : 0) +
		(side === "bottom" ? axes.uy.x * axes.height : 0);

	const	corner_y = axes.origin.y +
		(side === "right" ? axes.ux.y * axes.width : 0) +
		(side === "bottom" ? axes.uy.y * axes.height : 0);

	const	span = vertical ? axes.height : axes.width;

	return ({
		normal: normal,
		tangent: tangent,
		hand: hand,
		mid: {
			x: corner_x + tangent.x * span / 2,
			y: corner_y + tangent.y * span / 2
		}
	});
}

function
	editor_space_zones(frame)
{
	if (!frame || !frame.single || !frame.object || !frame.object.dom)
		return ([]);

	if (editor.selection.length !== 1)
		return ([]);

	const	object = frame.object;
	const	values = editor_space_values(object);
	const	unit = SETTINGS.space_unit;
	const	zoom = workspace.camera.zoom;
	const	axes = editor_frame_axes(frame);
	const	slot = SPACE_DEFAULT.height * unit;

	if (axes.width < slot || axes.height < slot)
		return ([]);

	/*
	**	Room left between the two padding pills once both have taken their
	**	stand off and their own thickness. Zoom out far enough and they close
	**	on each other from opposite walls, which reads as clutter long before
	**	they actually meet, so the whole set is dropped while it is tight.
	*/

	const	thick = SPACE_WIDTH * unit + SETTINGS.space_offset * 2;

	const	room_x = axes.width - thick -
		((values.padding.left || 0) + (values.padding.right || 0)) * zoom;

	const	room_y = axes.height - thick -
		((values.padding.top || 0) + (values.padding.bottom || 0)) * zoom;

	if (room_x < SETTINGS.space_room || room_y < SETTINGS.space_room)
		return ([]);

	const	out = [];

	for (const side of SPACE_SIDES)
	{
		const	axis = editor_space_axis(axes, side);

		/*
		**	Screen bearing of the tangent. The artwork is drawn tip up, so a
		**	turn of (bearing - 90) lays its length along the edge and puts
		**	that tip at the head of the slot.
		*/

		const	bearing = Math.atan2(axis.tangent.y, axis.tangent.x) *
			180 / Math.PI;

		const	pad = values.padding[side] || 0;
		const	mar = values.margin[side] || 0;

		/*
		**	Each pill is stood off the surface on its own side rather than the
		**	pair being pushed out together, so neither one sits on the border
		**	of the element when its side reads zero.
		*/

		const	reach = {
			padding: -(pad * zoom + SETTINGS.space_offset),
			margin: mar * zoom + SETTINGS.space_offset
		};

		/*
		**	Once the margin has crossed to the inner side of the padding the
		**	partner is over the other shoulder, so both tapers have to lean
		**	the other way. The pills keep their ends of the slot and are just
		**	reflected across it, which is a plain scaleX on the artwork.
		*/

		const	crossed = reach.margin < reach.padding;

		const	level = editor_space_level(
			Math.abs(reach.margin - reach.padding) / unit
		);

		const	step = level === null
			? SPACE_DEFAULT
			: SPACE_STEPS[level];

		for (const kind of SPACE_KINDS)
		{
			const	value = kind === "margin" ? mar : pad;
			const	blank = !value;
			const	art = blank ? SPACE_UNSET : step;

			const	length = art.height * unit;
			const	thick = (art.width || SPACE_WIDTH) * unit;

			/*
			**	Padding takes the head of the slot and margin the tail, each
			**	tapering toward the other. An unset pill keeps the full slot
			**	and is turned to lay its cut side on the edge instead.
			*/

			const	head = kind === "padding" ? -1 : 1;

			const	slide = blank
				? 0
				: head * (slot - length) / 2;

			/*
			**	Both branches have to land on the same bearing, or a pill
			**	visibly flips the moment its side leaves zero. An unset pill
			**	lays its cut side on the edge with the round side over its own
			**	half, which is the same facing the tapered textures use.
			*/

			const	spin = blank
				? bearing + 90 + (kind === "padding" ? 0 : 180)
				: bearing - 90 + (kind === "padding" ? 180 : 0);

			/*
			**	unset.svg carries its bulk on the far side of local x while a
			**	tapered one leans its tip that way, so the two want opposite
			**	reflections to end up facing the same thing: unset turns its
			**	round back on the edge, a taper points its tip at its partner.
			*/

			const	mirror = blank
				? axis.hand > 0
				: ((axis.hand < 0) !== crossed);

			const	push = reach[kind] + (blank
				? thick / 2 * (kind === "margin" ? 1 : -1)
				: 0);

			out.push({
				name: side + ":" + kind,
				side: side,
				kind: kind,
				value: value,
				art: SPACE_ART[art.name],
				width: blank ? thick : SPACE_WIDTH * unit,
				height: length,
				cx: axis.mid.x + axis.tangent.x * slide +
					axis.normal.x * push,
				cy: axis.mid.y + axis.tangent.y * slide +
					axis.normal.y * push,
				/*
				**	bearing is taken from the frame axes, which are already
				**	the rotated corners in screen space, so the object's own
				**	turn is in there once. Adding it again spun the buttons
				**	at twice the rate of the thing they sit on.
				*/

				angle: (spin % 360 + 360) % 360,
				mirror: mirror,
				grab: Math.max(SETTINGS.space_grab, SPACE_WIDTH * unit)
			});
		}
	}

	return (out);
}

function
	editor_space_at(client_x, client_y)
{
	const	frame = editor_frame();

	if (!frame)
		return (null);

	const	rect = workspace.viewport.getBoundingClientRect();
	const	x = client_x - rect.left;
	const	y = client_y - rect.top;

	let	best = null;
	let	near = Infinity;

	for (const zone of editor_space_zones(frame))
	{
		const	gap = Math.hypot(x - zone.cx, y - zone.cy);

		if (gap <= zone.grab && gap < near)
		{
			near = gap;
			best = zone;
		}
	}

	return (best);
}

const	SPACE_PROPERTY = {
	margin: {
		top: "marginTop", right: "marginRight",
		bottom: "marginBottom", left: "marginLeft"
	},
	padding: {
		top: "paddingTop", right: "paddingRight",
		bottom: "paddingBottom", left: "paddingLeft"
	}
};

/*
**	Written straight to the element's own style. Nothing is stashed on the
**	object: el_margins() and el_padding() read it back from the DOM, which is
**	also what the band overlay and the bake already use.
*/

function
	editor_space_write(object, kind, side, value)
{
	if (!object.dom || !object.dom.style)
		return ;

	const	name = SPACE_PROPERTY[kind] && SPACE_PROPERTY[kind][side];

	if (!name)
		return ;

	const	scale = typeof el_scale === "function" ? el_scale(object.dom) : 1;

	object.dom.style[name] = (value * (scale || 1)) + "px";
	object.margin_cached = false;

	/*
	**	top/left place the margin box, so changing a margin would otherwise
	**	drag the whole element with it. Re-committing rewrites css from the
	**	unchanged object.x/y and leaves the border box exactly where it was:
	**	the button sets spacing, not position.
	*/

	if (typeof layout_commit === "function")
		layout_commit(object);
}

/*
**	All four sides of one kind, so a ctrl drag can move each from its own
**	starting value.
*/

function
	editor_space_start(object, kind)
{
	const	values = editor_space_values(object);
	const	out = {};

	for (const side of SPACE_SIDES)
		out[side] = values[kind][side] || 0;

	return (out);
}

function
	editor_space_read(object, kind, side)
{
	const	values = editor_space_values(object);

	return (values[kind][side] || 0);
}

function
	editor_space_drag(event)
{
	const	object = editor.selection[0];

	if (!object || !editor.space)
		return ;

	const	rect = workspace.viewport.getBoundingClientRect();
	const	zoom = workspace.camera.zoom || 1;

	const	dx = (event.clientX - rect.left) - editor.space.origin.x;
	const	dy = (event.clientY - rect.top) - editor.space.origin.y;

	/*
	**	Only the component along the side's outward normal counts, so the
	**	drag behaves the same however the object is turned.
	*/

	const	along = (dx * editor.space.out.x + dy * editor.space.out.y) / zoom;

	const	sign = editor.space.kind === "margin" ? 1 : -1;

	const	shift = along * sign;

	/*
	**	Ctrl spreads the drag over all four sides. Each one moves by the same
	**	amount from where it started rather than being set to one shared
	**	number, so sides that began uneven stay uneven.
	*/

	const	every = event.ctrlKey || event.metaKey;

	editor.space.every = every;

	const	sides = every ? SPACE_SIDES : [editor.space.side];

	for (const side of sides)
	{
		let	next = editor.space.start[side] + shift;

		if (editor.space.kind === "padding")
			next = Math.max(0, next);

		if (event.shiftKey)
			next = Math.round(next / 10) * 10;

		next = Math.round(next);

		editor_space_write(object, editor.space.kind, side, next);

		if (side === editor.space.side)
			editor.space.value = next;
	}

	/*
	**	Sides let go of by releasing ctrl mid drag are put back where they
	**	were, otherwise they would keep whatever they last happened to hold.
	*/

	if (!every)
		for (const side of SPACE_SIDES)
		{
			if (side === editor.space.side)
				continue ;

			if (editor_space_read(object, editor.space.kind, side) !==
				editor.space.start[side])
				editor_space_write(object, editor.space.kind, side,
					editor.space.start[side]);
		}

	workspace_bake_objects([object]);
	editor_notify();
}

const	RADIUS_CORNERS = {
	nw: "borderTopLeftRadius",
	ne: "borderTopRightRadius",
	se: "borderBottomRightRadius",
	sw: "borderBottomLeftRadius"
};

function
	editor_radius_read(object)
{
	if (!object.dom)
		return (null);

	const	view = object.dom.ownerDocument.defaultView;

	if (!view)
		return (null);

	const	style = view.getComputedStyle(object.dom);
	const	scale = workspace.baked_zoom || 1;

	const	out = {
		nw: (parseFloat(style.borderTopLeftRadius) || 0) / scale,
		ne: (parseFloat(style.borderTopRightRadius) || 0) / scale,
		se: (parseFloat(style.borderBottomRightRadius) || 0) / scale,
		sw: (parseFloat(style.borderBottomLeftRadius) || 0) / scale
	};

	if (out.nw || out.ne || out.se || out.sw)
		return (out);

	const	parts = String(object.dom.style.borderRadius || "")
		.split("/")[0].trim().split(/\s+/).filter(Boolean)
		.map(function (value) { return ((parseFloat(value) || 0) / scale); });

	if (!parts.length)
		return (out);

	if (parts.length === 1)
		parts.push(parts[0], parts[0], parts[0]);
	else if (parts.length === 2)
		parts.push(parts[0], parts[1]);
	else if (parts.length === 3)
		parts.push(parts[1]);

	return ({nw: parts[0], ne: parts[1], se: parts[2], sw: parts[3]});
}

function
	editor_radius_start(object, corner)
{
	if (editor.radius_single)
	{
		const	corners = object.radius_corners || editor_radius_read(object);

		if (corners)
			return (corners[corner] || 0);
	}

	return (object.radius || 0);
}

function
	editor_radius_mixed(object)
{
	const	corners = object.radius_corners || editor_radius_read(object);

	if (!corners)
		return (false);

	const	first = Math.round(corners.nw || 0);

	return (Math.round(corners.ne || 0) !== first ||
		Math.round(corners.se || 0) !== first ||
		Math.round(corners.sw || 0) !== first);
}

function
	editor_radius_split(objects)
{
	for (const object of objects)
		if (editor_radius_mixed(object))
			return (true);

	return (false);
}

function
	editor_radius_write(object, value)
{
	const	limit = Math.min(object.width, object.height) / 2;
	const	amount = Math.min(value, limit);

	if (!editor.radius_single)
	{
		object.radius = amount;
		object.radius_corners = null;

		return ;
	}

	if (!object.radius_corners)
	{
		const	live = editor_radius_read(object);

		if (live && editor_radius_mixed(object))
			object.radius_corners = live;
		else
		{
			const	base = object.radius !== undefined
				? object.radius
				: (live ? live.nw : 0);

			object.radius_corners = {nw: base, ne: base, se: base, sw: base};
		}
	}

	const	corner = RADIUS_CORNERS[editor.handle] ? editor.handle : "nw";

	object.radius_corners[corner] = amount;
}

function
	editor_radius_at(client_x, client_y)
{
	const	frame = editor_frame();

	if (!frame)
		return (null);

	const	rect = workspace.viewport.getBoundingClientRect();
	const	x = client_x - rect.left;
	const	y = client_y - rect.top;

	for (const zone of editor_radius_zones(frame))
		if (Math.hypot(x - zone.cx, y - zone.cy) <= zone.radius + 2)
			return (zone);

	return (null);
}


function
	editor_rotate_zones(frame)
{
	if (!frame)
		return ([]);

	const	points = editor_screen_points(frame);
	const	center = workspace_world_to_screen(frame.center.x, frame.center.y);
	const	out = [];
	const	names = ["nw", "ne", "se", "sw"];

	for (const name of names)
	{
		const	point = points[name];
		const	dx = point.x - center.x;
		const	dy = point.y - center.y;
		const	length = Math.hypot(dx, dy) || 1;
		const	offset = SETTINGS.handle_size * 1.6;

		out.push({
			name: name,
			cx: point.x + dx / length * offset,
			cy: point.y + dy / length * offset,
			radius: SETTINGS.handle_size * 1.4
		});
	}

	return (out);
}

function
	editor_overlay()
{
	const	frame = editor_frame();
	const	rects = [];

	for (const object of editor.selection)
	{
		const	corners = editor_corners(object);
		const	screen = corners.map(function (c)
		{
			return (workspace_world_to_screen(c.x, c.y));
		});

		rects.push({
			object: object,
			corners: screen,
			angle: editor_world_angle(object),
			x: screen[0].x, y: screen[0].y,
			width: Math.hypot(screen[1].x - screen[0].x, screen[1].y - screen[0].y),
			height: Math.hypot(screen[3].x - screen[0].x, screen[3].y - screen[0].y)
		});
	}

	const	flats = [];
	const	compare_target = editor_measure_target();

	if (compare_target)
	{
		const	flat_objects = editor.selection.concat(compare_target);

		for (const object of flat_objects)
		{
			if (!editor_needs_flat_highlight(object))
				continue ;

			const	box = editor_aabb([object]);
			const	a = workspace_world_to_screen(box.x, box.y);
			const	b = workspace_world_to_screen(box.x + box.width, box.y + box.height);

			flats.push({
				x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
				width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y)
			});
		}
	}

	let	screen_frame = null;

	if (frame)
	{
		const	origin = workspace_world_to_screen(frame.corners[0].x, frame.corners[0].y);
		const	center = workspace_world_to_screen(frame.center.x, frame.center.y);

		let	bottom = -Infinity;

		for (const point of frame.corners)
			bottom = Math.max(bottom, workspace_world_to_screen(point.x, point.y).y);

		const	across = workspace_world_to_screen(
			frame.corners[1].x, frame.corners[1].y
		);

		const	down = workspace_world_to_screen(
			frame.corners[3].x, frame.corners[3].y
		);

		screen_frame = {
			x: origin.x, y: origin.y,
			cx: center.x, cy: center.y,
			bottom: bottom,
			width: Math.hypot(across.x - origin.x, across.y - origin.y),
			height: Math.hypot(down.x - origin.x, down.y - origin.y),
			angle: frame.angle,
			world_width: frame.width,
			world_height: frame.height,
			single: frame.single
		};
	}

	const	guides = [];

	for (const guide of editor.guides)
	{
		if (guide.axis === "x")
		{
			const	a = workspace_world_to_screen(guide.at, guide.from);
			const	b = workspace_world_to_screen(guide.at, guide.to);
			const	crossings = (guide.crossings || []).map(function (value)
			{
				return (workspace_world_to_screen(guide.at, value).y);
			});

			guides.push({axis: "x", at: a.x, from: a.y, to: b.y, crossings: crossings});
		}
		else
		{
			const	a = workspace_world_to_screen(guide.from, guide.at);
			const	b = workspace_world_to_screen(guide.to, guide.at);
			const	crossings = (guide.crossings || []).map(function (value)
			{
				return (workspace_world_to_screen(value, guide.at).x);
			});

			guides.push({axis: "y", at: a.y, from: a.x, to: b.x, crossings: crossings});
		}
	}

	let	marquee = null;

	if (editor.marquee)
	{
		const	a = workspace_world_to_screen(editor.marquee.x, editor.marquee.y);
		const	b = workspace_world_to_screen(
			editor.marquee.x + editor.marquee.width,
			editor.marquee.y + editor.marquee.height
		);

		marquee = {x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y};
	}

	const	margins = editor_band_screens("el_margin_bands_local");
	const	paddings = editor_band_screens("el_padding_bands_local");
	const	gaps = editor_band_screens("el_gap_bands_local");

	let	hover = null;

	if (editor.hover && editor.selection.indexOf(editor.hover) < 0)
	{
		const	corners = editor_corners(editor.hover);
		const	screen = corners.map(function (c)
		{
			return (workspace_world_to_screen(c.x, c.y));
		});

		hover = {
			object: editor.hover,
			corners: screen,
			angle: editor_world_angle(editor.hover),
			x: screen[0].x, y: screen[0].y,
			width: Math.hypot(screen[1].x - screen[0].x, screen[1].y - screen[0].y),
			height: Math.hypot(screen[3].x - screen[0].x, screen[3].y - screen[0].y)
		};
	}

	const	measures = [];

	for (const measure of editor_measures())
	{
		const	a = workspace_world_to_screen(measure.x1, measure.y1);
		const	b = workspace_world_to_screen(measure.x2, measure.y2);

		measures.push({
			x1: a.x, y1: a.y, x2: b.x, y2: b.y,
			value: measure.value, dashed: measure.dashed
		});
	}

	let	drop = null;

	if (editor.drop_target)
	{
		const	box = editor_aabb([editor.drop_target]);
		const	a = workspace_world_to_screen(box.x, box.y);
		const	b = workspace_world_to_screen(box.x + box.width, box.y + box.height);

		drop = {
			object: editor.drop_target,
			x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y
		};
	}

	let	pick = null;

	if (typeof import_can === "function" && IMPORT.rect)
	{
		const	a = workspace_world_to_screen(IMPORT.rect.x, IMPORT.rect.y);
		const	b = workspace_world_to_screen(
			IMPORT.rect.x + IMPORT.rect.width,
			IMPORT.rect.y + IMPORT.rect.height
		);

		pick = {x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y};
	}

	let	scope = null;

	if (editor.scope)
	{
		const	box = editor_aabb([editor.scope]);
		const	a = workspace_world_to_screen(box.x, box.y);
		const	b = workspace_world_to_screen(box.x + box.width, box.y + box.height);

		scope = {x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y};
	}

	const	radii = frame ? editor_radius_zones(frame) : [];

	const	label_point = function (zone)
	{
		const	len = Math.hypot(zone.label_dx, zone.label_dy) || 1;
		const	clear = zone.radius + SETTINGS.radius_label_gap;

		return ({
			x: zone.cx + (zone.label_dx / len) * clear,
			y: zone.cy + (zone.label_dy / len) * clear,
			dir_x: zone.label_dx / len,
			dir_y: zone.label_dy / len
		});
	};

	let	radius_hover = null;

	if (editor.mode === "radius")
	{
		for (const zone of radii)
			if (zone.name === editor.handle)
			{
				const	point = label_point(zone);

				radius_hover = {
					x: point.x, y: point.y,
					dir_x: point.dir_x, dir_y: point.dir_y,
					value: editor.radius_value
				};
			}
	}
	else if (editor.radius_hover)
	{
		for (const zone of radii)
			if (zone.name === editor.radius_hover.name)
			{
				const	point = label_point(zone);

				radius_hover = {
					x: point.x, y: point.y,
					dir_x: point.dir_x, dir_y: point.dir_y,
					value: zone.value
				};
			}
	}

	return ({
		frame: screen_frame,
		rects: rects,
		flats: flats,
		handles: frame ? editor_handle_rects(frame) : [],
		rotates: frame ? editor_rotate_zones(frame) : [],
		radii: radii,
		spaces: frame ? editor_space_zones(frame) : [],
		margins: margins,
		paddings: paddings,
		gaps: gaps,
		guides: guides,
		measures: measures,
		marquee: marquee,
		pick: pick,
		drop: drop,
		hover: hover,
		scope: scope,
		mode: editor.mode,
		rotation: editor.selection.length === 1
			? editor.selection[0].rotation
			: editor.rotate_value,
		radius: editor.radius_value,
		radius_hover: radius_hover,
		editing: editor.editing_text ? editor.editing_text.object : null,
		using: editor.media ? true : false
	});
}

function
	editor_handle_at(client_x, client_y)
{
	const	frame = editor_frame();

	if (!frame)
		return (null);

	const	point = editor_frame_local(frame, client_x, client_y);
	const	pin = SETTINGS.handle_size / 2 + 2;
	const	edge = SETTINGS.edge_grab;
	const	w = point.width;
	const	h = point.height;
	const	near_l = Math.abs(point.x) <= pin;
	const	near_r = Math.abs(point.x - w) <= pin;
	const	near_t = Math.abs(point.y) <= pin;
	const	near_b = Math.abs(point.y - h) <= pin;

	if (near_l && near_t)
		return ("nw");

	if (near_r && near_t)
		return ("ne");

	if (near_r && near_b)
		return ("se");

	if (near_l && near_b)
		return ("sw");

	const	span_x = point.x >= -edge && point.x <= w + edge;
	const	span_y = point.y >= -edge && point.y <= h + edge;

	if (Math.abs(point.x) <= edge && span_y)
		return ("w");

	if (Math.abs(point.x - w) <= edge && span_y)
		return ("e");

	if (Math.abs(point.y) <= edge && span_x)
		return ("n");

	if (Math.abs(point.y - h) <= edge && span_x)
		return ("s");

	return (null);
}

function
	editor_radius_reach(frame, name, wx, wy)
{
	const	point = editor_rotate_point(
		wx, wy, frame.center.x, frame.center.y, -frame.angle
	);

	const	cx = (name.indexOf("w") >= 0 ? -1 : 1) * frame.width / 2;
	const	cy = (name.indexOf("n") >= 0 ? -1 : 1) * frame.height / 2;

	const	dx = -Math.sign(cx) || 1;
	const	dy = -Math.sign(cy) || 1;

	const	along_x = ((point.x - frame.center.x) - cx) * dx;
	const	along_y = ((point.y - frame.center.y) - cy) * dy;

	/*
	**	The pin is locked to the corner diagonal, so it can only follow the
	**	foot of the perpendicular from the cursor onto that diagonal. For a
	**	unit direction of (1, 1)/sqrt(2) the projected length is
	**	(along_x + along_y) / sqrt(2), and the offset along each axis is that
	**	length divided by sqrt(2) again -- i.e. (along_x + along_y) / 2.
	**	Dividing only once made the pin travel sqrt(2) times the cursor.
	**
	**	Reported in screen pixels so it can be compared against the drawn pin.
	*/

	return ((along_x + along_y) / 2 * workspace.camera.zoom);
}

function
	editor_rotate_at(client_x, client_y)
{
	const	frame = editor_frame();

	if (!frame)
		return (null);

	const	rect = workspace.viewport.getBoundingClientRect();
	const	x = client_x - rect.left;
	const	y = client_y - rect.top;

	for (const zone of editor_rotate_zones(frame))
		if (Math.hypot(x - zone.cx, y - zone.cy) <= zone.radius)
			return (zone.name);

	return (null);
}

function
	editor_resize_children(object, base, sx, sy)
{
	const	width = Math.abs(base.width * sx);
	const	height = Math.abs(base.height * sy);

	for (let i = 0; i < object.children.length; i++)
	{
		const	child = object.children[i];
		const	snapshot = base.children[i];

		const	cw = Math.abs(snapshot.width * sx);
		const	ch = Math.abs(snapshot.height * sy);

		child.width = Math.max(1, Math.round(cw));
		child.height = Math.max(1, Math.round(ch));

		child.x = Math.round(sx >= 0
			? snapshot.x * sx
			: width - (snapshot.x + snapshot.width) * -sx);

		child.y = Math.round(sy >= 0
			? snapshot.y * sy
			: height - (snapshot.y + snapshot.height) * -sy);

		if (snapshot.font_size !== undefined)
			child.font_size = snapshot.font_size *
				Math.min(Math.abs(sx), Math.abs(sy));

		layout_commit(child);

		editor_resize_children(child, snapshot, sx, sy);
	}
}

function
	editor_resize_aspect(box, handle, width, height, from_center)
{
	const	has_x = handle.indexOf("w") >= 0 || handle.indexOf("e") >= 0;
	const	has_y = handle.indexOf("n") >= 0 || handle.indexOf("s") >= 0;
	const	dx = box.right - box.left;
	const	dy = box.bottom - box.top;

	let	scale;

	if (has_x && has_y)
		scale = (dx * width + dy * height) /
			(width * width + height * height);
	else if (has_x)
		scale = dx / width;
	else
		scale = dy / height;

	const	fw = width * scale;
	const	fh = height * scale;
	const	cx = (box.base_left + box.base_right) / 2;
	const	cy = (box.base_top + box.base_bottom) / 2;

	if (from_center)
		return ({
			left: cx - fw / 2, right: cx + fw / 2,
			top: cy - fh / 2, bottom: cy + fh / 2
		});

	const	out = {};

	if (handle.indexOf("w") >= 0)
	{
		out.right = box.base_right;
		out.left = box.base_right - fw;
	}
	else if (handle.indexOf("e") >= 0)
	{
		out.left = box.base_left;
		out.right = box.base_left + fw;
	}
	else
	{
		out.left = cx - fw / 2;
		out.right = cx + fw / 2;
	}

	if (handle.indexOf("n") >= 0)
	{
		out.bottom = box.base_bottom;
		out.top = box.base_bottom - fh;
	}
	else if (handle.indexOf("s") >= 0)
	{
		out.top = box.base_top;
		out.bottom = box.base_top + fh;
	}
	else
	{
		out.top = cy - fh / 2;
		out.bottom = cy + fh / 2;
	}

	return (out);
}


function
	editor_resize_single(object, base, world, handle, event)
{
	const	local = editor_to_local(object.parent, world.x, world.y);
	const	cx = base.x + base.width / 2;
	const	cy = base.y + base.height / 2;
	const	point = editor_rotate_point(local.x, local.y, cx, cy, -base.rotation);

	const	box = {
		base_left: base.x,
		base_top: base.y,
		base_right: base.x + base.width,
		base_bottom: base.y + base.height,
		left: base.x,
		top: base.y,
		right: base.x + base.width,
		bottom: base.y + base.height
	};

	if (handle.indexOf("w") >= 0)
		box.left = point.x;

	if (handle.indexOf("e") >= 0)
		box.right = point.x;

	if (handle.indexOf("n") >= 0)
		box.top = point.y;

	if (handle.indexOf("s") >= 0)
		box.bottom = point.y;

	if (event.altKey)
	{
		if (handle.indexOf("w") >= 0)
			box.right = cx + (cx - box.left);

		if (handle.indexOf("e") >= 0)
			box.left = cx - (box.right - cx);

		if (handle.indexOf("n") >= 0)
			box.bottom = cy + (cy - box.top);

		if (handle.indexOf("s") >= 0)
			box.top = cy - (box.bottom - cy);
	}

	if (event.shiftKey && base.width > 0 && base.height > 0)
	{
		const	fit = editor_resize_aspect(
			box, handle, base.width, base.height, event.altKey
		);

		box.left = fit.left;
		box.right = fit.right;
		box.top = fit.top;
		box.bottom = fit.bottom;
	}

	const	sx = base.width  > 0 ? (box.right - box.left) / base.width  : 1;
	const	sy = base.height > 0 ? (box.bottom - box.top) / base.height : 1;

	let	left = box.left;
	let	right = box.right;
	let	top = box.top;
	let	bottom = box.bottom;

	if (right < left)
	{
		const	swap = left;

		left = right;
		right = swap;
	}

	if (bottom < top)
	{
		const	swap = top;

		top = bottom;
		bottom = swap;
	}

	const	width = Math.max(1, Math.round(right - left));
	const	height = Math.max(1, Math.round(bottom - top));

	const	offset = editor_rotate_point(
		(left + right) / 2 - cx, (top + bottom) / 2 - cy, 0, 0, base.rotation
	);

	object.width = width;
	object.height = height;
	object.x = Math.round(cx + offset.x - width / 2);
	object.y = Math.round(cy + offset.y - height / 2);

	if (event.ctrlKey)
	{
		if (base.font_size !== undefined)
			object.font_size = base.font_size *
				Math.min(Math.abs(sx), Math.abs(sy));

		editor_resize_children(object, base, sx, sy);
		return ;
	}

	if (base.font_size !== undefined)
		object.font_size = base.font_size;

	for (let i = 0; i < object.children.length; i++)
		editor_restore(object.children[i], base.children[i]);
}


function
	editor_commit_selection()
{
	for (const object of editor.selection)
		layout_commit(object);
}

function
	editor_set_resize_mode(object, name, mode)
{
	if (!object || !object.css)
		return ;

	const	before = Object.assign({}, object.css);

	layout_set_mode(object, name, mode);

	const	after = Object.assign({}, object.css);

	editor_history_push({
		undo: function () { object.css = Object.assign({}, before); },
		redo: function () { object.css = Object.assign({}, after); }
	});

	workspace_bake();
	editor_notify();
}

function
	editor_get_resize_mode(object, name)
{
	return (object ? layout_mode(object, name) : null);
}

function
	editor_set_css(object, css)
{
	if (!object)
		return ;

	const	before = Object.assign({}, object.css);
	const	after = Object.assign({}, css);

	object.css = after;

	editor_history_push({
		undo: function () { object.css = Object.assign({}, before); },
		redo: function () { object.css = Object.assign({}, after); }
	});

	workspace_bake();
	editor_notify();
}

function
	editor_pin_selection()
{
	if (typeof import_pin !== "function")
		return ;

	for (const object of editor.selection)
		if (object.flow)
			import_pin(object);
}


function
	editor_capture_origin()
{
	editor.origin_geometry = editor.selection.map(editor_capture);
	editor.origin_world = editor.selection.map(
		function (object)
		{
			return (editor_to_world(object.parent, object.x, object.y));
		}
	);

	editor.origin_parents = editor.selection.map(
		function (object)
		{
			if (object.parent)
				return ({parent: object.parent, index: object.parent.children.indexOf(object)});

			return ({parent: object.parent, index: workspace.objects.indexOf(object)});
		}
	);
}

function
	editor_cancel()
{
	if (editor.mode === "idle")
		return (false);

	if (editor.mode === "space")
	{
		editor.space = null;
		editor.mode = "idle";
		workspace_bake();
		editor_notify();
		return ;
	}

	if (editor.mode === "move" || editor.mode === "resize" ||
		editor.mode === "rotate" || editor.mode === "radius")
	{
		const	objects = editor.selection.slice();

		for (let i = 0; i < objects.length; i++)
		{
			const	origin = editor.origin_parents[i];

			if (objects[i].parent !== origin.parent)
			{
				workspace_object_detach(objects[i]);
				workspace_object_attach(objects[i], origin.parent, origin.index);
			}

			editor_restore(objects[i], editor.origin_geometry[i]);
		}

		if (editor.duplicated)
		{
			for (const copy of editor.duplicated)
				workspace_object_detach(copy);

			editor.selection = editor.clone_sources
				? editor.clone_sources.slice()
				: objects.filter(function (object)
					{
						return (editor.duplicated.indexOf(object) < 0);
					});
		}
	}

	if (editor.pointer_id !== null &&
		workspace.viewport.releasePointerCapture &&
		workspace.viewport.hasPointerCapture(editor.pointer_id))
		workspace.viewport.releasePointerCapture(editor.pointer_id);

	editor.pointer_id = null;
	editor.duplicated = null;
	editor.clone_sources = null;
	editor.move_base = null;
	editor.marquee = null;
	editor.drop_target = null;
	editor.guides = [];
	editor.mode = "idle";
	editor.handle = null;
	workspace_bake();
	workspace_space_sync();
	editor_notify();
	return (true);
}

function
	editor_hold_cancel()
{
	if (editor.hold_timer === null || editor.hold_timer === undefined)
		return (false);

	clearTimeout(editor.hold_timer);

	editor.hold_timer = null;

	return (true);
}


function
	editor_hold_start(world)
{
	editor_hold_cancel();

	if (!SETTINGS.hold_to_activate)
		return (false);

	const	awake = editor_pages_awake();

	let	found = false;

	for (const page of awake)
		if (editor_inside(page, world.x, world.y))
			found = true;

	if (!found)
		return (false);

	const	point = {x: world.x, y: world.y};

	editor.hold_timer = setTimeout(function ()
	{
		editor.hold_timer = null;

		if (editor.mode !== "press")
			return ;

		if (editor_activate(point))
		{
			editor.activated = true;
			editor_notify();
		}
	}, SETTINGS.hold_to_activate);

	return (true);
}


function
	editor_pointer_down(event)
{
	if (event.button !== 0 || workspace.is_panning || workspace.space)
		return ;

	if (editor.editing_text)
	{
		const	editing = editor.editing_text.object;
		const	point = workspace_screen_to_world(event.clientX, event.clientY);

		if (editor_inside(editing, point.x, point.y))
			return ;

		const	next = editor_hit(point.x, point.y);

		editor_text_edit_end();

		if (next && next !== editing && next.type === "text")
		{
			event.preventDefault();
			editor_select([next], false);
			editor_text_edit_start(next, event.clientX, event.clientY);
			return ;
		}
	}

	if (editor.media)
	{
		const	point = workspace_screen_to_world(event.clientX, event.clientY);

		if (editor_inside(editor.media, point.x, point.y))
			return ;

		editor_media_end();
		editor_sync_media_focus();
	}

	event.preventDefault();
	editor.pointer_id = event.pointerId;
	editor.start_client_x = event.clientX;
	editor.start_client_y = event.clientY;
	editor.start_world = workspace_screen_to_world(event.clientX, event.clientY);
	editor.guides = [];

	try
	{
		if (workspace.viewport.setPointerCapture)
			workspace.viewport.setPointerCapture(event.pointerId);
	}
	catch (error)
	{}

	/*
	**	Asked for before the resize handles: "w" and friends cover a whole
	**	edge, not a point, so a pill parked near the border would otherwise
	**	never be reachable.
	*/

	const	space = editor_space_at(event.clientX, event.clientY);

	if (space)
	{
		const	object = editor.selection[0];
		const	rect = workspace.viewport.getBoundingClientRect();

		const	axis = editor_space_axis(
			editor_frame_axes(editor_frame()), space.side
		);

		editor.mode = "space";
		editor.space = {
			side: space.side,
			kind: space.kind,
			start: editor_space_start(object, space.kind),
			value: space.value,
			origin: {
				x: event.clientX - rect.left,
				y: event.clientY - rect.top
			},
			out: axis.normal
		};

		editor_capture_origin();
		editor_notify();
		return ;
	}

	const	handle = editor_handle_at(event.clientX, event.clientY);

	if (handle)
	{
		editor.mode = "resize";
		editor.handle = handle;
		editor_pin_selection();
		editor.origin_frame = editor_frame();
		editor_capture_origin();
		editor_notify();
		return ;
	}

	const	corner = editor_radius_at(event.clientX, event.clientY);

	if (corner)
	{
		editor.mode = "radius";
		editor.radius_single = editor_radius_split(editor.selection);
		editor.handle = corner.name;
		editor_pin_selection();
		editor.origin_frame = editor_frame();
		/*
		**	Offset between where the cursor grabbed and where the pin is
		**	actually drawn. Taken against the drawn position (corner.step)
		**	rather than the raw radius, so a pin sitting on one of the two
		**	clamps does not smuggle a permanent gap into the drag.
		*/

		editor.radius_grab = editor_radius_reach(
			editor.origin_frame, corner.name,
			editor.start_world.x, editor.start_world.y
		) - corner.step;

		editor_capture_origin();
		editor_notify();
		return ;
	}

	const	rotate = editor_rotate_at(event.clientX, event.clientY);

	if (rotate)
	{
		editor_pin_selection();

		const	frame = editor_frame();
		const	center = workspace_world_to_screen(frame.center.x, frame.center.y);
		const	rect = workspace.viewport.getBoundingClientRect();

		editor.mode = "rotate";
		editor.origin_frame = frame;
		editor_capture_origin();
		editor.origin_angle = Math.atan2(
			(event.clientY - rect.top) - center.y,
			(event.clientX - rect.left) - center.x
		) * 180 / Math.PI;

		editor_notify();
		return ;
	}

	const	deep = event.ctrlKey || event.metaKey;
	const	hit = editor_hit(editor.start_world.x, editor.start_world.y);
	let		target = editor_resolve(hit, deep);

	/*
	**	Keep the focused object when the press lands inside it. Skipped for
	**	ctrl, which is an explicit request for the deepest thing under the
	**	cursor, and for shift, which is an explicit request to toggle whatever
	**	was actually hit.
	*/

	if (!deep && !event.shiftKey &&
		(!target || editor.selection.indexOf(target) < 0))
	{
		const	held = editor_selected_at(
			editor.start_world.x, editor.start_world.y
		);

		if (held)
			target = held;
	}

	if (deep && typeof import_take_at === "function" &&
		hit && hit.type === "page")
	{
		const	lifted = import_take_at(
			hit, editor.start_world.x, editor.start_world.y
		);

		if (lifted)
		{
			target = lifted;
			editor.selection = [lifted];
			editor.mode = "press";
			editor_capture_origin();
			editor_hold_start(editor.start_world);
			editor_sync_focus();
			editor_notify();
			return ;
		}
	}

	if (!target)
	{
		editor.mode = "marquee";

		if (!event.shiftKey)
			editor.selection = [];

		editor.marquee = {
			x: editor.start_world.x, y: editor.start_world.y, width: 0, height: 0
		};

		editor_sync_focus();
		editor_notify();
		return ;
	}

	if (event.shiftKey)
	{
		const	index = editor.selection.indexOf(target);

		if (index >= 0)
			editor.selection.splice(index, 1);
		else
			editor.selection.push(target);
	}
	else if (editor.selection.indexOf(target) < 0)
		editor.selection = [target];

	editor.mode = "press";
	editor_capture_origin();
	editor_hold_start(editor.start_world);
	editor_sync_focus();
	editor_notify();
}


function
	editor_move_toggle_alt(alt_key)
{
	if (editor.mode !== "move" || alt_key === editor.move_alt)
		return (false);

	if (!alt_key)
	{
		const	originals = editor.clone_sources;

		for (const copy of editor.duplicated)
			workspace_object_detach(copy);

		editor.selection = originals;
		editor.duplicated = null;
		editor.clone_sources = null;
		editor_capture_origin();
	}
	else
	{
		for (let i = 0; i < editor.selection.length; i++)
			editor_restore(editor.selection[i], editor.move_base[i]);

		workspace_bake_objects(editor.selection);

		const	sources = editor.selection.slice();
		const	copies = [];

		workspace_batch_start();

		for (const object of sources)
			copies.push(editor_clone(object, object.parent, undefined));

		workspace_batch_flush();

		editor.duplicated = copies;
		editor.clone_sources = sources;
		editor.selection = copies;
		editor_capture_origin();
	}

	editor.move_alt = alt_key;

	const	dx = Math.round(editor.last_world.x - editor.start_world.x);
	const	dy = Math.round(editor.last_world.y - editor.start_world.y);

	for (let i = 0; i < editor.selection.length; i++)
	{
		const	object = editor.selection[i];
		const	start = editor.origin_world[i];
		const	local = editor_to_local(object.parent, start.x + dx, start.y + dy);

		object.x = Math.round(local.x);
		object.y = Math.round(local.y);
	}

	editor_commit_selection();
	workspace_bake_objects(editor.selection);
	editor_notify();

	return (true);
}

function
	editor_replay_pointer()
{
	if (editor.pointer_id === null)
		return (false);

	if (editor.mode !== "move" && editor.mode !== "resize" &&
		editor.mode !== "rotate")
		return (false);

	editor_pointer_move({
		pointerId: editor.pointer_id,
		clientX: editor.last_client_x,
		clientY: editor.last_client_y,
		altKey: editor.alt,
		shiftKey: editor.shift,
		ctrlKey: editor.ctrl,
		metaKey: editor.ctrl,
		preventDefault: function () {}
	});

	return (true);
}

function
	editor_pointer_move(event)
{
	if (editor.pointer_id === null || event.pointerId !== editor.pointer_id)
	{
		if (workspace.is_panning || workspace.space)
		{
			workspace.viewport.style.cursor = "";
			return ;
		}

		if (editor.editing_text)
		{
			const	point = workspace_screen_to_world(
				event.clientX, event.clientY
			);
			const	over = editor_hit(point.x, point.y);
			const	on_text =
				editor_inside(editor.editing_text.object, point.x, point.y) ||
				(over && over.type === "text");

			workspace.viewport.style.cursor = on_text ? "text" : "default";

			return ;
		}

		if (editor.mode !== "idle")
			return ;

		let	dirty = false;

		if (event.altKey !== editor.alt)
		{
			editor.alt = event.altKey;
			dirty = true;
		}

		const	deep = event.ctrlKey || event.metaKey;

		if (deep !== editor.ctrl)
		{
			editor.ctrl = deep;
			dirty = true;
		}

		const	space = editor_space_at(event.clientX, event.clientY);
		const	handle = space
			? null
			: editor_handle_at(event.clientX, event.clientY);
		const	corner = (handle || space)
			? null
			: editor_radius_at(event.clientX, event.clientY);
		const	rotate = (handle || space || corner)
			? null
			: editor_rotate_at(event.clientX, event.clientY);

		const	hover_name = corner ? corner.name : null;
		const	was_hover_name = editor.radius_hover ? editor.radius_hover.name : null;

		if (hover_name !== was_hover_name)
		{
			editor.radius_hover = corner;
			dirty = true;
		}
		else if (corner)
		{
			editor.radius_hover = corner;
		}

		const	space_name = space ? space.name : null;

		if (space_name !== (editor.space_hover ? editor.space_hover.name : null))
		{
			editor.space_hover = space;
			dirty = true;
		}
		else if (space)
		{
			editor.space_hover = space;
		}

		workspace.viewport.style.cursor = handle
			? HANDLE_CURSOR[handle]
			: (space
				? (space.side === "left" || space.side === "right"
					? "ew-resize" : "ns-resize")
				: (corner ? "pointer" : (rotate ? "crosshair" : "default")));

		const	world = workspace_screen_to_world(event.clientX, event.clientY);
		const	hit = editor_hit(world.x, world.y);
		const	target = editor_resolve(hit, deep);
		let		probe = null;

		if (deep && typeof import_probe === "function" &&
			hit && hit.type === "page")
			probe = import_probe(hit, world.x, world.y);

		const	rect = probe ? probe.rect : null;
		const	was = IMPORT.rect;

		if (!rect !== !was || (rect && was &&
			(rect.x !== was.x || rect.y !== was.y ||
			rect.width !== was.width || rect.height !== was.height)))
		{
			IMPORT.rect = rect;
			dirty = true;
		}

		if (target !== editor.hover)
		{
			editor.hover = target;
			dirty = true;
		}

		if (dirty)
			editor_notify();

		return ;
	}

	workspace_interact(true);

	const	world = workspace_screen_to_world(event.clientX, event.clientY);

	editor.last_world = world;
	editor.last_client_x = event.clientX;
	editor.last_client_y = event.clientY;

	const	dist = Math.abs(event.clientX - editor.start_client_x) +
		Math.abs(event.clientY - editor.start_client_y);

	if (editor.mode === "marquee")
	{
		editor.marquee = {
			x: Math.min(editor.start_world.x, world.x),
			y: Math.min(editor.start_world.y, world.y),
			width: Math.abs(world.x - editor.start_world.x),
			height: Math.abs(world.y - editor.start_world.y)
		};

		const	found = [];

		for (const object of editor_scope_list())
		{
			if (object.locked)
				continue ;

			const	rect = editor_rect(object);

			if (rect.x < editor.marquee.x + editor.marquee.width &&
				rect.x + rect.width > editor.marquee.x &&
				rect.y < editor.marquee.y + editor.marquee.height &&
				rect.y + rect.height > editor.marquee.y)
				found.push(object);
		}

		editor.selection = found;
		editor_notify();
		return ;
	}

	if (editor.mode === "space")
	{
		editor_space_drag(event);
		return ;
	}

	if (editor.mode === "radius")
	{
		const	frame = editor.origin_frame;

		const	zoom = workspace.camera.zoom || 1;

		const	step = editor_radius_reach(
			frame, editor.handle, world.x, world.y
		) - (editor.radius_grab || 0);

		const	limit = Math.min(frame.width, frame.height) / 2;

		editor.radius_value = Math.max(
			0, Math.min(Math.round(step / zoom), limit)
		);

		for (const object of editor.selection)
			editor_radius_write(object, editor.radius_value);

		workspace_bake_objects(editor.selection);
		return ;
	}

	if (editor.mode === "rotate")
	{
		const	frame = editor.origin_frame;
		const	center = workspace_world_to_screen(frame.center.x, frame.center.y);
		const	rect = workspace.viewport.getBoundingClientRect();

		const	now = Math.atan2(
			(event.clientY - rect.top) - center.y,
			(event.clientX - rect.left) - center.x
		) * 180 / Math.PI;

		let	delta = now - editor.origin_angle;

		const	step = event.shiftKey
			? ((event.ctrlKey || event.metaKey) ? 10 : 15)
			: 1;

		delta = Math.round(delta / step) * step;

		editor.rotate_value = delta;

		for (let i = 0; i < editor.selection.length; i++)
		{
			const	object = editor.selection[i];
			const	base = editor.origin_geometry[i];

			const	value = base.rotation + delta;

			object.rotation = ((value % 360) + 360) % 360;

			if (editor.selection.length === 1)
				continue ;

			const	start = editor.origin_world[i];

			const	middle = editor_to_world(
				object.parent,
				base.x + base.width / 2,
				base.y + base.height / 2
			);

			const	spun = editor_rotate_point(
				middle.x, middle.y, frame.center.x, frame.center.y, delta
			);

			const	local = editor_to_local(object.parent, spun.x, spun.y);

			object.x = Math.round(local.x - base.width / 2);
			object.y = Math.round(local.y - base.height / 2);
		}

		editor_commit_selection();
		workspace_bake_objects(editor.selection);
		return ;
	}

	if (editor.mode === "press")
	{
		if (dist < SETTINGS.drag_threshold)
			return ;

		editor_hold_cancel();
		editor.mode = "move";
		editor_pin_selection();
		editor_capture_origin();

		editor.move_base = editor.selection.map(editor_capture);
		editor.move_alt = event.altKey;

		if (event.altKey)
		{
			const	copies = [];

			workspace_batch_start();

			for (const object of editor.selection)
				copies.push(editor_clone(object, object.parent, undefined));

			workspace_batch_flush();

			editor.duplicated = copies;
			editor.clone_sources = editor.selection.slice();
			editor.selection = copies;
			editor_capture_origin();
		}
	}

	if (editor.mode === "move")
	{
		editor_move_toggle_alt(event.altKey);

		let	dx = world.x - editor.start_world.x;
		let	dy = world.y - editor.start_world.y;

		if (event.shiftKey)
		{
			if (Math.abs(dx) > Math.abs(dy))
				dy = 0;
			else
				dx = 0;
		}

		dx = Math.round(dx);
		dy = Math.round(dy);

		const	exclude = editor.clone_sources
			? editor.selection.concat(editor.clone_sources)
			: editor.selection;

		const	container = editor_container_at(
			world.x, world.y, exclude
		);

		const	place = function (extra_x, extra_y)
		{
			for (let i = 0; i < editor.selection.length; i++)
			{
				const	object = editor.selection[i];
				const	start = editor.origin_world[i];

				const	local = editor_to_local(
					object.parent,
					start.x + dx + extra_x,
					start.y + dy + extra_y
				);

				object.x = Math.round(local.x);
				object.y = Math.round(local.y);
			}
		};

		for (const object of editor.selection)
			editor_reparent(object, container);

		editor.drop_target = container;

		place(0, 0);

		const	box = editor_model_aabb(editor.selection);
		const	snap = editor_snap_rect(
			box, editor.selection,
			event.shiftKey && dx === 0, event.shiftKey && dy === 0, false
		);

		if (snap.dx || snap.dy)
		{
			place(snap.dx, snap.dy);

			const	settled = editor_model_aabb(editor.selection);

			editor_snap_rect(
				settled, editor.selection,
				event.shiftKey && dx === 0, event.shiftKey && dy === 0, false
			);
		}

		editor_commit_selection();
		workspace_bake_objects(editor.selection);
		return ;
	}

	if (editor.mode === "resize")
	{
		if (editor.selection.length === 1)
		{
			editor_resize_single(
				editor.selection[0], editor.origin_geometry[0],
				world, editor.handle, event
			);

			const	object = editor.selection[0];

			if (!event.shiftKey && editor_world_angle(object) === 0)
			{
				const	edges = {
					x: editor.handle.indexOf("w") >= 0
						? "min"
						: (editor.handle.indexOf("e") >= 0 ? "max" : null),
					y: editor.handle.indexOf("n") >= 0
						? "min"
						: (editor.handle.indexOf("s") >= 0 ? "max" : null)
				};

				const	box = editor_model_aabb(editor.selection);
				const	snap = editor_snap_rect(
					box, editor.selection,
					edges.x === null, edges.y === null, true, edges
				);

				if (snap.dx)
				{
					if (edges.x === "max")
					{
						object.width += event.altKey ? snap.dx * 2 : snap.dx;

						if (event.altKey)
							object.x -= snap.dx;
					}
					else if (edges.x === "min")
					{
						object.x += snap.dx;
						object.width -= event.altKey ? snap.dx * 2 : snap.dx;
					}
				}

				if (snap.dy)
				{
					if (edges.y === "max")
					{
						object.height += event.altKey ? snap.dy * 2 : snap.dy;

						if (event.altKey)
							object.y -= snap.dy;
					}
					else if (edges.y === "min")
					{
						object.y += snap.dy;
						object.height -= event.altKey ? snap.dy * 2 : snap.dy;
					}
				}

				object.x = Math.round(object.x);
				object.y = Math.round(object.y);
				object.width = Math.max(1, Math.round(object.width));
				object.height = Math.max(1, Math.round(object.height));

				if (snap.dx || snap.dy)
				{
					const	settled = editor_model_aabb(editor.selection);

					editor_snap_rect(
						settled, editor.selection,
						edges.x === null, edges.y === null, true, edges
					);
				}
			}
			else
			{
				editor.guides = [];
			}

			editor_commit_selection();
			workspace_bake_objects(editor.selection);
			return ;
		}

		const	frame = editor.origin_frame;
		const	handle = editor.handle;

		const	box = {
			base_left: frame.corners[0].x,
			base_top: frame.corners[0].y,
			base_right: frame.corners[2].x,
			base_bottom: frame.corners[2].y,
			left: frame.corners[0].x,
			top: frame.corners[0].y,
			right: frame.corners[2].x,
			bottom: frame.corners[2].y
		};

		const	cx = box.base_left + frame.width / 2;
		const	cy = box.base_top + frame.height / 2;

		if (handle.indexOf("w") >= 0)
			box.left = world.x;

		if (handle.indexOf("e") >= 0)
			box.right = world.x;

		if (handle.indexOf("n") >= 0)
			box.top = world.y;

		if (handle.indexOf("s") >= 0)
			box.bottom = world.y;

		if (event.altKey)
		{
			if (handle.indexOf("w") >= 0)
				box.right = cx + (cx - box.left);

			if (handle.indexOf("e") >= 0)
				box.left = cx - (box.right - cx);

			if (handle.indexOf("n") >= 0)
				box.bottom = cy + (cy - box.top);

			if (handle.indexOf("s") >= 0)
				box.top = cy - (box.bottom - cy);
		}

		if (event.shiftKey && frame.width > 0 && frame.height > 0)
		{
			const	fit = editor_resize_aspect(
				box, handle, frame.width, frame.height, event.altKey
			);

			box.left = fit.left;
			box.right = fit.right;
			box.top = fit.top;
			box.bottom = fit.bottom;
		}

		const	sx = frame.width  > 0 ? (box.right - box.left) / frame.width  : 1;
		const	sy = frame.height > 0 ? (box.bottom - box.top) / frame.height : 1;

		const	anchor_x = event.altKey
			? cx
			: (handle.indexOf("w") >= 0
				? box.base_right
				: (handle.indexOf("e") >= 0 ? box.base_left : cx));

		const	anchor_y = event.altKey
			? cy
			: (handle.indexOf("n") >= 0
				? box.base_bottom
				: (handle.indexOf("s") >= 0 ? box.base_top : cy));

		for (let i = 0; i < editor.selection.length; i++)
		{
			const	object = editor.selection[i];
			const	base = editor.origin_geometry[i];
			const	origin = editor_to_world(object.parent, 0, 0);
			const	w0 = origin.x + base.x;
			const	w1 = origin.x + base.x + base.width;
			const	h0 = origin.y + base.y;
			const	h1 = origin.y + base.y + base.height;
			const	nx0 = anchor_x + (w0 - anchor_x) * sx;
			const	nx1 = anchor_x + (w1 - anchor_x) * sx;
			const	ny0 = anchor_y + (h0 - anchor_y) * sy;
			const	ny1 = anchor_y + (h1 - anchor_y) * sy;

			object.x = Math.round(Math.min(nx0, nx1) - origin.x);
			object.y = Math.round(Math.min(ny0, ny1) - origin.y);
			object.width = Math.max(1, Math.round(Math.abs(nx1 - nx0)));
			object.height = Math.max(1, Math.round(Math.abs(ny1 - ny0)));

			if (event.ctrlKey)
				editor_resize_children(object, base, sx, sy);
			else
				for (let c = 0; c < object.children.length; c++)
					editor_restore(object.children[c], base.children[c]);
		}

		editor_commit_selection();
		workspace_bake_objects(editor.selection);
		return ;
	}
}

function
	editor_pointer_up(event)
{
	if (editor.pointer_id === null || event.pointerId !== editor.pointer_id)
		return ;

	if (workspace.viewport.releasePointerCapture &&
		workspace.viewport.hasPointerCapture(editor.pointer_id))
		workspace.viewport.releasePointerCapture(editor.pointer_id);

	editor.pointer_id = null;

	if (editor.mode === "move" || editor.mode === "resize" ||
		editor.mode === "rotate" || editor.mode === "radius")
	{
		const	objects = editor.selection.slice();
		const	before = editor.origin_geometry;
		const	from = editor.origin_parents;

		if (!before || objects.length !== before.length)
		{
			editor.duplicated = null;
			editor.clone_sources = null;
			editor.move_base = null;
			editor.marquee = null;
			editor.drop_target = null;
			editor.guides = [];
			editor.mode = "idle";
			editor.handle = null;

			workspace_bake();
			editor_notify();
			return ;
		}

		const	after = objects.map(editor_capture);
		const	created = editor.duplicated ? editor.duplicated.slice() : null;
		const	records = [];

		const	to = objects.map(function (object)
		{
			const	list = object.parent
				? object.parent.children
				: workspace.objects;

			return ({parent: object.parent, index: list.indexOf(object)});
		});

		if (created)
			for (const object of created)
			{
				const	list = object.parent
					? object.parent.children
					: workspace.objects;

				records.push({
					object: object, parent: object.parent,
					index: list.indexOf(object)
				});
			}

		editor_history_push({
			undo: function ()
			{
				for (let i = 0; i < objects.length; i++)
				{
					if (objects[i].parent !== from[i].parent)
					{
						workspace_object_detach(objects[i]);
						workspace_object_attach(
							objects[i], from[i].parent, from[i].index
						);
					}

					editor_restore(objects[i], before[i]);
				}

				for (const record of records)
					workspace_object_detach(record.object);
			},
			redo: function ()
			{
				for (const record of records)
					workspace_object_attach(
						record.object, record.parent, record.index
					);

				for (let i = 0; i < objects.length; i++)
				{
					if (objects[i].parent !== to[i].parent)
					{
						workspace_object_detach(objects[i]);
						workspace_object_attach(
							objects[i], to[i].parent, to[i].index
						);
					}

					editor_restore(objects[i], after[i]);
				}
			}
		});
	}

	const	changed = editor.mode === "move" || editor.mode === "resize" ||
		editor.mode === "rotate" || editor.mode === "radius";

	editor_hold_cancel();
	editor.activated = false;
	editor.duplicated = null;
	editor.clone_sources = null;
	editor.move_base = null;
	editor.marquee = null;
	editor.drop_target = null;
	editor.guides = [];
	editor.mode = "idle";
	editor.handle = null;

	if (changed)
	{
		editor_commit_selection();
		workspace_bake();
	}

	workspace_space_sync();
	editor_sync_focus();
	editor_notify();
}


function
	editor_double_click(event)
{
	const	world = workspace_screen_to_world(event.clientX, event.clientY);
	const	hit = editor_hit(world.x, world.y);

	if (!hit)
		return ;

	if (hit.type === "text")
	{
		editor_select([hit], false);
		editor_text_edit_start(hit, event.clientX, event.clientY);
		return ;
	}

	if (MEDIA_USABLE.indexOf(hit.type) >= 0)
	{
		editor_select([hit], false);
		editor_media_start(hit);
	}
}


function
	editor_key_down(event)
{
	if (editor.editing_text)
	{
		if (event.key === "Escape")
		{
			event.preventDefault();
			editor_text_edit_end();
		}

		return ;
	}

	const	command = event.ctrlKey || event.metaKey;

	if (command && event.shiftKey && event.key.toLowerCase() === "l")
	{
		event.preventDefault();
		editor_toggle_lock();
		return ;
	}

	if (command && event.key.toLowerCase() === "z")
	{
		event.preventDefault();

		if (event.shiftKey)
			editor_redo();
		else
			editor_undo();

		return ;
	}

	if (command && event.key.toLowerCase() === "y")
	{
		event.preventDefault();
		editor_redo();
		return ;
	}

	if (command && event.key.toLowerCase() === "a")
	{
		event.preventDefault();
		editor_select_all();
		return ;
	}

	if (command && event.key.toLowerCase() === "d")
	{
		event.preventDefault();
		editor_duplicate();
		return ;
	}

	if (command && event.key.toLowerCase() === "g")
	{
		event.preventDefault();

		if (event.shiftKey)
			editor_ungroup();
		else
			editor_group();

		return ;
	}

	if (event.key === "Delete" || event.key === "Backspace")
	{
		event.preventDefault();
		editor_delete();
		return ;
	}

	if (event.key === "Escape")
	{
		if (editor.media)
		{
			editor_media_end();
			editor_sync_media_focus();
			return ;
		}

		if (typeof import_can === "function" && IMPORT.page)
		{
			import_cancel();
			return ;
		}

		if (editor_cancel())
			return ;

		editor_exit();
		return ;
	}

	const	nudge = {
		ArrowLeft: [-1, 0], ArrowRight: [1, 0],
		ArrowUp: [0, -1], ArrowDown: [0, 1]
	}[event.key];

	if (nudge && !editor.selection.length)
	{
		event.preventDefault();

		const	step = (event.shiftKey ? 100 : 20) / workspace.camera.zoom;

		workspace.camera.x += nudge[0] * step;
		workspace.camera.y += nudge[1] * step;

		workspace_update();
		return ;
	}

	if (nudge && editor.selection.length)
	{
		event.preventDefault();

		const	amount = event.shiftKey ? 10 : 1;

		editor_pin_selection();

		const	objects = editor.selection.slice();
		const	before = objects.map(editor_capture);

		for (const object of objects)
		{
			object.x += nudge[0] * amount;
			object.y += nudge[1] * amount;
		}

		const	after = objects.map(editor_capture);

		editor_history_push({
			undo: function ()
			{
				for (let i = 0; i < objects.length; i++)
					editor_restore(objects[i], before[i]);
			},
			redo: function ()
			{
				for (let i = 0; i < objects.length; i++)
					editor_restore(objects[i], after[i]);
			}
		});

		editor_commit_selection();
		workspace_bake_objects(objects);
	}
}

const	MEDIA_USABLE = ["video", "audio", "page", "pdf", "svg"];

const	MEDIA_SIZE = {
	image: {width: 200, height: 200},
	video: {width: 320, height: 180},
	audio: {width: 320, height: 54},
	pdf: {width: 480, height: 620},
	page: {width: 1280, height: 800},
	svg: {width: 200, height: 200}
};

function
	editor_svg_of(text)
{
	if (!text)
		return (null);

	const	trimmed = String(text).trim();

	if (!/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(trimmed))
		return (null);

	if (!/<\/svg\s*>\s*$/i.test(trimmed))
		return (null);

	return (trimmed);
}

function
	editor_url_of(text)
{
	if (!text)
		return (null);

	const	trimmed = String(text).trim();

	if (/^file:\/\//i.test(trimmed))
		return (trimmed);

	if (/\s/.test(trimmed))
		return (null);

	if (/^https?:\/\//i.test(trimmed))
		return (trimmed);

	if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(trimmed))
		return ("https://" + trimmed);

	return (null);
}

function
	editor_file_kind(file)
{
	const	type = file.type || "";

	if (type.indexOf("image") === 0)
		return ("image");

	if (type.indexOf("video") === 0)
		return ("video");

	if (type.indexOf("audio") === 0)
		return ("audio");

	if (type === "application/pdf" || /\.pdf$/i.test(file.name || ""))
		return ("pdf");

	return (null);
}

function
	editor_media_fit(object, kind, url)
{
	if (kind === "image")
	{
		const	probe = new Image();

		probe.onload = function ()
		{
			object.width = probe.naturalWidth;
			object.height = probe.naturalHeight;
			layout_commit(object);
			workspace_bake();
			editor_notify();
		};

		probe.src = url;

		return ;
	}

	if (kind !== "video")
		return ;

	object.dom.addEventListener("loadedmetadata", function ()
	{
		object.width = object.dom.videoWidth;
		object.height = object.dom.videoHeight;
		layout_commit(object);
		workspace_bake();
		editor_notify();
	}, {once: true});
}

function
	editor_place_file(file, parent, local, offset)
{
	const	kind = editor_file_kind(file);

	if (!kind)
		return (null);

	const	url = URL.createObjectURL(file);
	const	size = MEDIA_SIZE[kind];

	const	object = editor_create(kind, {
		x: Math.round(local.x + offset),
		y: Math.round(local.y + offset),
		width: size.width, height: size.height, src: url
	}, parent);

	editor_media_fit(object, kind, url);

	return (object);
}

function
	editor_place_page(url, parent, local, live)
{
	const	size = MEDIA_SIZE.page;

	const	props = {
		x: Math.round(local.x),
		y: Math.round(local.y),
		width: size.width,
		height: size.height
	};

	if (live)
	{
		props.src = url;
		props.live = true;
	}

	const	object = editor_create("page", props, parent);

	if (!live && typeof import_load_url === "function")
		import_load_url(object, url).catch(function () {});

	workspace_bake();
	editor_select([object], false);

	return (object);
}

function
	editor_drop(event)
{
	event.preventDefault();

	const	data = event.dataTransfer;

	if (!data)
		return ;

	const	world = workspace_screen_to_world(event.clientX, event.clientY);
	const	hit = editor_hit(world.x, world.y);

	const	parent = hit && hit.children &&
		!(hit.type === "page" && (hit.src || hit.live))
		? hit : editor.scope;

	const	local = editor_to_local(parent, world.x, world.y);

	const	files = data.files;

	if (files && files.length)
	{
		let	offset = 0;

		for (const file of files)
			if (editor_place_file(file, parent, local, offset))
				offset += 20;

		if (offset)
			return ;
	}

	const	url = editor_url_of(data.getData("text/uri-list")) ||
		editor_url_of(data.getData("text/plain"));

	if (url)
		editor_place_page(url, parent, local, !event.shiftKey);
}

workspace.viewport.addEventListener("pointerdown", editor_pointer_down);
workspace.viewport.addEventListener("pointermove", editor_pointer_move);
workspace.viewport.addEventListener("pointerup", editor_pointer_up);
workspace.viewport.addEventListener("pointercancel", editor_pointer_up);
workspace.viewport.addEventListener("dblclick", editor_double_click);
workspace.viewport.addEventListener("dragover", function (e) { e.preventDefault(); });
workspace.viewport.addEventListener("drop", editor_drop);
function
	editor_alt_track(event)
{
	const	down = event.type === "keydown";

	if (event.key === "Control" || event.key === "Meta")
	{
		if (editor.ctrl === down)
			return ;

		editor.ctrl = down;

		editor_media_shield(down);

		if (editor.mode === "idle")
			editor.hover = null;

		if (!down && typeof import_probe === "function")
			IMPORT.rect = null;

		editor_replay_pointer();
		editor_notify();
		return ;
	}

	if (event.key === "Shift")
	{
		if (editor.shift === down)
			return ;

		editor.shift = down;

		editor_replay_pointer();
		return ;
	}

	if (event.key !== "Alt")
		return ;

	event.preventDefault();

	if (editor.alt === down)
		return ;

	editor.alt = down;

	if (editor_move_toggle_alt(down))
		return ;

	if (down && editor.mode === "radius")
	{
		editor.radius_single = !editor.radius_single;

		for (const object of editor.selection)
			editor_radius_write(object, editor.radius_value);

		workspace_bake_objects(editor.selection);
	}

	editor_replay_pointer();
	editor_notify();
}


window.addEventListener("keydown", editor_key_down);
window.addEventListener("keydown", editor_alt_track);
window.addEventListener("keyup", editor_alt_track);
window.addEventListener("blur", function ()
{
	editor_move_toggle_alt(false);

	editor.alt = false;
	editor.ctrl = false;
	editor.shift = false;
	editor_notify();
});

workspace_fit();

function
	editor_view_center()
{
	const	rect = workspace.viewport.getBoundingClientRect();

	return (workspace_screen_to_world(
		rect.left + rect.width / 2,
		rect.top + rect.height / 2
	));
}

function
	editor_svg_natural_size(source)
{
	const	width = parseFloat(source.getAttribute("width"));
	const	height = parseFloat(source.getAttribute("height"));

	if (width > 0 && height > 0)
		return ({width: width, height: height});

	const	view_box = source.getAttribute("viewBox") ||
		source.getAttribute("viewbox");

	if (view_box)
	{
		const	parts = view_box.trim().split(/[\s,]+/).map(parseFloat);

		if (parts.length === 4 && parts[2] > 0 && parts[3] > 0)
			return ({width: parts[2], height: parts[3]});
	}

	const	size = MEDIA_SIZE.svg;

	return ({width: size.width, height: size.height});
}

function
	editor_place_svg(markup)
{
	let	source = null;

	try
	{
		const	parsed = new DOMParser().parseFromString(markup, "image/svg+xml");

		source = parsed.documentElement;

		if (!source || source.nodeName !== "svg" ||
			source.getElementsByTagName("parsererror").length)
			return (null);
	}
	catch (error)
	{
		return (null);
	}

	const	natural = editor_svg_natural_size(source);

	const	object = editor_place_centred(
		"svg", {}, natural.width, natural.height
	);

	const	node = object.dom;

	for (const attr of Array.prototype.slice.call(source.attributes))
	{
		if (attr.name === "width" || attr.name === "height")
			continue ;

		node.setAttribute(attr.name, attr.value);
	}

	if (!node.getAttribute("viewBox"))
		node.setAttribute(
			"viewBox", "0 0 " + natural.width + " " + natural.height
		);

	while (source.firstChild)
		node.appendChild(source.firstChild);

	node.setAttribute("width", "100%");
	node.setAttribute("height", "100%");
	node.setAttribute("preserveAspectRatio", "none");

	workspace_bake();
	editor_select([object], false);

	return (object);
}


function
	editor_place_centred(type, props, width, height)
{
	const	world = editor_view_center();
	const	parent = editor.scope;
	const	local = editor_to_local(parent, world.x, world.y);

	props.x = Math.round(local.x - width / 2);
	props.y = Math.round(local.y - height / 2);
	props.width = width;
	props.height = height;

	return (editor_create(type, props, parent));
}


function
	editor_paste(event)
{
	if (editor.editing_text)
		return ;

	const	data = event.clipboardData;

	if (!data)
		return ;

	const	items = data.items ? Array.prototype.slice.call(data.items) : [];

	for (const item of items)
	{
		if (item.kind !== "file")
			continue ;

		const	file = item.getAsFile();
		const	kind = file ? editor_file_kind(file) : null;

		if (!kind)
			continue ;

		event.preventDefault();

		const	url = URL.createObjectURL(file);
		const	size = MEDIA_SIZE[kind];

		const	object = editor_place_centred(
			kind, {src: url}, size.width, size.height
		);

		editor_media_fit(object, kind, url);
		editor_select([object], false);

		return ;
	}

	const	plain = data.getData ? data.getData("text/plain") : "";
	const	svg = editor_svg_of(plain);

	if (svg)
	{
		event.preventDefault();

		editor_place_svg(svg);

		return ;
	}

	const	link = editor_url_of(plain);

	if (link && !editor.shift)
	{
		event.preventDefault();

		const	world = editor_view_center();
		const	parent = editor.scope;

		editor_place_page(
			link, parent, editor_to_local(parent, world.x, world.y), true
		);

		return ;
	}

	const	html = data.getData ? data.getData("text/html") : "";
	const	text = plain;

	if (SETTINGS.paste_html_as_page && html && /<[a-z][\s\S]*>/i.test(html))
	{
		event.preventDefault();

		const	page = editor_place_centred("page", {}, 800, 600);

		if (typeof import_set_html === "function")
			import_set_html(page, html, null);

		workspace_bake();
		editor_select([page], false);

		return ;
	}

	if (!text)
		return ;

	event.preventDefault();

	const	lines = text.split("\n");
	const	width = Math.max(80, Math.min(600, 8 * text.length));
	const	height = Math.max(24, lines.length * 22);

	const	object = editor_place_centred(
		"text", {text: text, font_size: 16}, width, height
	);

	editor_text_fit(object);
	editor_select([object], false);
}

function
	editor_scroll_at(client_x, client_y, dx, dy)
{
	const	world = workspace_screen_to_world(client_x, client_y);

	const	awake = editor_pages_awake();

	let	page = null;

	for (const candidate of awake)
		if (editor_inside(candidate, world.x, world.y) &&
			(!page || candidate.parent === page))
			page = candidate;

	if (page)
	{
		let	doc = null;

		try
		{
			doc = page.dom.contentDocument;
		}
		catch (error)
		{
			doc = null;
		}

		const	view = doc ? doc.defaultView : null;

		if (view)
		{
			view.scrollBy(dx, dy);
			editor_notify();

			return (true);
		}
	}

	let	object = editor_hit(world.x, world.y);

	while (object)
	{
		const	node = object.dom;
		const	active = object === editor.scope ||
			editor.selection.indexOf(object) >= 0;

		if (active && node && node.scrollHeight > node.clientHeight + 1)
		{
			node.scrollTop += dy;

			if (node.scrollWidth > node.clientWidth + 1)
				node.scrollLeft += dx;

			return (true);
		}

		object = object.parent;
	}

	return (false);
}

function
	editor_inside(object, wx, wy)
{
	const	origin = editor_to_world(object, 0, 0);

	return (wx >= origin.x && wx <= origin.x + object.width &&
		wy >= origin.y && wy <= origin.y + object.height);
}

function
	editor_activate(world)
{
	const	awake = editor_pages_awake();

	let	page = null;

	for (const candidate of awake)
		if (editor_inside(candidate, world.x, world.y))
			page = candidate;

	if (!page)
		return (false);

	let	node = null;

	if (typeof import_probe === "function")
	{
		const	found = import_probe(page, world.x, world.y);

		if (found)
			node = found.node;
	}

	if (!node)
	{
		const	hit = editor_hit(world.x, world.y);

		if (hit && hit.dom && hit !== page)
			node = hit.dom;
	}

	if (!node || !node.ownerDocument)
		return (false);

	const	view = node.ownerDocument.defaultView;

	if (!view)
		return (false);

	node.dispatchEvent(new view.MouseEvent("click", {
		bubbles: true, cancelable: true, view: view
	}));

	return (true);
}

document.addEventListener("paste", editor_paste);
