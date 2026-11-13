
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
	pivot_drag: null,
	press_pick: null,
	flow_drop: null,
	pivot_group: null,
	rotate_pivot: null,
	pin_laid: null,
	text_drag: null,
	rotate_facing: null,
	text_sweep: null,
	space: null,
	space_point: null,
	space_ease: null,
	space_hold: null,
	gap_marks: [],
	space_frame: 0,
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
	move_laid: null,
	last_world: null,
	last_client_x: 0,
	last_client_y: 0,
	marquee: null,
	marquee_base: null,
	rect_cache: null,
	guides: [],
	editing_text: null,
	history: [],
	history_index: -1,
	nudge: null,
	tidy: null,
	tidy_hover: null,
	listeners: []
};

function
	editor_sync_focus()
{
	const	doms = (
		editor.selection
		.map(function(object){return (object.dom || null);})
		.filter(function(dom){return (dom !== null);})
	);
	const	next = doms.length === 0 ? null : doms.length === 1 ? doms[0] : doms;
	const	same = (
		next === focus_object || (Array.isArray(next) && Array.isArray(focus_object) &&
		next.length === focus_object.length && next.every(function(dom, i){return (dom === focus_object[i]);}))
	);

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
	/*
	**	Many changes in one task used to redraw the overlay once each. They
	**	now share a single redraw, still run before the frame is painted.
	*/

	if (editor.notify_queued)
		return ;

	editor.notify_queued = true;
	Promise.resolve().then(editor_notify_flush);
}

function
	editor_notify_flush()
{
	editor.notify_queued = false;

	if (typeof(workspace_shield_sync) === "function")
		workspace_shield_sync();

	editor_cull_wake_selection();
	editor_pages_freeze();

	for (const listener of editor.listeners)
		listener();
}

/*
**	Objects outside the camera are hidden and have no geometry. When the
**	selection changes (select all, layers panel, undo), the newly selected
**	objects are brought back before anything measures them.
*/

function
	editor_cull_wake_selection()
{
	if (typeof(workspace_cull_wake) !== "function")
		return ;

	if (
		editor.wake_seen === editor.selection &&
		editor.wake_length === editor.selection.length
	)
	{
		/*
		**	Only the hover changed. What is under the pointer is in view, so
		**	nothing else has to be looked at: it is brought back if it was
		**	still hidden, and that is all.
		*/

		if (editor.wake_hover !== editor.hover)
		{
			editor.wake_hover = editor.hover;

			for (let node = editor.hover; node; node = node.parent)
			{
				if (node.culled)
				{
					workspace_cull_wake(editor.hover);
					break ;
				}
			}
		}

		return ;
	}

	editor.wake_seen = editor.selection;
	editor.wake_length = editor.selection.length;
	editor.wake_hover = editor.hover;

	let	sleeping = false;

	for (const object of editor.selection)
	{
		for (let node = object; node; node = node.parent)
		{
			if (node.culled)
			{
				sleeping = true;
				break ;
			}
		}

		if (sleeping)
			break ;
	}

	if (sleeping)
		workspace_cull_wake_all(editor.selection);

	workspace.cull_dirty = true;
	workspace_cull_pump();
}

function
	editor_on_change(callback)
{
	editor.listeners.push(callback);

	return (
		function()
		{
			const	index = editor.listeners.indexOf(callback);

			if (index >= 0)
				editor.listeners.splice(index, 1);
		}
	);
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
	let		node = object;

	while (node)
	{
		chain.unshift(node);
		node = node.parent;
	}

	return (chain);
}

const	EDITOR_SCROLL_CACHE = {map: null};

function
	editor_page_scroll(page)
{
	if (!page || page.type !== "page" || typeof(import_scroll) !== "function")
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

	/*
	**	Reading the scroll offset forces a layout of the page when anything
	**	was written before it. It cannot change inside one task, so it is read
	**	once per page per task instead of once per coordinate conversion.
	*/

	let	cache = EDITOR_SCROLL_CACHE.map;

	if (!cache)
	{
		cache = EDITOR_SCROLL_CACHE.map = new Map();
		Promise.resolve().then(editor_page_scroll_forget);
	}

	const	held = cache.get(page);

	if (held)
		return (held);

	const	scroll = import_scroll(doc);
	const	scale = workspace.baked_zoom || 1;
	const	out = {x: scroll.x / scale, y: scroll.y / scale};

	cache.set(page, out);
	return (out);
}

function
	editor_page_scroll_forget()
{
	EDITOR_SCROLL_CACHE.map = null;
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

		const	point = editor_rotate_point(x, y, node.width / 2, node.height / 2, -node.rotation);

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

function
	editor_pointer_world()
{
	if (!editor.space_point)
		return (null);

	const	rect = workspace_viewport_rect();

	return (
		workspace_screen_to_world(
			rect.left + editor.space_point.x,
			rect.top + editor.space_point.y
		)
	);
}

function
	editor_inside_quad(quad, point)
{
	if (!point)
		return (false);

	const	local = editor_quad_local(quad, point.x, point.y);

	if (!local)
		return (false);

	return (local.x >= 0 && local.y >= 0 &&
		local.x <= local.width && local.y <= local.height);
}

function
	editor_ring_screens(reader)
{
	const	read = typeof(window) !== "undefined" ? window[reader] : null;

	if (typeof(read) !== "function")
		return ([]);

	const	zoom = workspace.camera.zoom;
	const	out = [];
	const	point = editor_pointer_world();

	if (editor.fast || editor.selection.length > OVERLAY.max_rects)
		return (out);

	for (const object of editor.selection)
	{
		const	node = object.dom || object;
		let		ring = null;

		try
		{
			ring = read(node);
		}
		catch (error)
		{
			ring = null;
		}

		if (!ring || !(ring.width > 0) || !(ring.height > 0))
			continue ;

		const	quad = editor_project(
			object,
			[
				{x: ring.x, y: ring.y},
				{x: ring.x + ring.width, y: ring.y},
				{x: ring.x + ring.width, y: ring.y + ring.height},
				{x: ring.x, y: ring.y + ring.height}
			]
		);

		const	a = workspace_world_to_screen(quad[0].x, quad[0].y);
		const	b = workspace_world_to_screen(quad[1].x, quad[1].y);
		const	d = workspace_world_to_screen(quad[3].x, quad[3].y);
		const	local = point ? editor_quad_local(quad, point.x, point.y) : null;
		const	hot = (
			!!local && local.x >= 0 && local.y >= 0 &&
			local.x <= local.width && local.y <= local.height &&
			!(
				local.x > ring.edge.left &&
				local.y > ring.edge.top &&
				local.x < local.width - ring.edge.right &&
				local.y < local.height - ring.edge.bottom
			)
		);

		out.push(
			{
				x: a.x, y: a.y,
				width: Math.hypot(b.x - a.x, b.y - a.y),
				height: Math.hypot(d.x - a.x, d.y - a.y),
				angle: editor_world_angle(object),
				hot: hot,
				edge: {
					top: ring.edge.top * zoom,
					right: ring.edge.right * zoom,
					bottom: ring.edge.bottom * zoom,
					left: ring.edge.left * zoom
				}
			}
		);
	}

	return (out);
}

/*
**	Whose margins are drawn: a margin only moves things inside a parent, so
**	on the canvas it is hidden unless Ctrl-hovered (Ctrl hovers the outer
**	object).
*/

function
	editor_margin_objects()
{
	const	list = editor.selection.filter(function(object){return (!!object.parent);});

	if (editor.ctrl && editor.mode === "idle" && editor.hover && list.indexOf(editor.hover) < 0)
		list.push(editor.hover);

	return (list);
}

function
	editor_band_screens(reader, objects)
{
	const	read = typeof(window) !== "undefined" ? window[reader] : null;

	if (typeof(read) !== "function")
		return ([]);

	const	out = [];
	const	point = editor_pointer_world();

	if (editor.fast || editor.selection.length > OVERLAY.max_rects)
		return (out);

	for (const object of objects || editor.selection)
	{
		const	node = object.dom || object;
		let		bands = [];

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
				continue ;

			const	quad = editor_project(
				object,
				[
					{x: band.x, y: band.y},
					{x: band.x + band.width, y: band.y},
					{x: band.x + band.width, y: band.y + band.height},
					{x: band.x, y: band.y + band.height}
				]
			);
			const	a = workspace_world_to_screen(quad[0].x, quad[0].y);
			const	b = workspace_world_to_screen(quad[1].x, quad[1].y);
			const	d = workspace_world_to_screen(quad[3].x, quad[3].y);

			out.push(
				{
					x: a.x, y: a.y,
					width: Math.hypot(b.x - a.x, b.y - a.y),
					height: Math.hypot(d.x - a.x, d.y - a.y),
					angle: angle,
					axis: band.axis || null,
					inset: !!band.inset,
					hot: !band.inset && editor_inside_quad(quad, point)
				}
			);
		}
	}

	return (out);
}

function
	editor_project(object, points)
{
	const	node = object.dom || object;
	const	box = el_local(node);
	const	spin = function(list, cx, cy, degrees)
	{
		if (!degrees)
			return (list);

		return (
			list.map(
				function(point)
				{
					return (editor_rotate_point(point.x, point.y, cx, cy, degrees));
				}
			)
		);
	};

	let	out = spin(points, box.width / 2, box.height / 2, el_rotation(node));
	let	walker = node;

	while (walker)
	{
		const	parent = el_parent(walker);
		const	local = (
			parent && parent.tagName !== "IFRAME" &&
			typeof(el_child_local) === "function"
			? el_child_local(parent, walker)
			: el_local(walker)
		);

		out = out.map(
			function(point)
			{
				return ({x: point.x + local.x, y: point.y + local.y});
			}
		);

		if (!parent)
			break ;

		if (walker.ownerDocument !== document && parent.tagName === "IFRAME")
		{
			const	view = walker.ownerDocument.defaultView;
			const	sx = view ? (view.pageXOffset || 0) : 0;
			const	sy = view ? (view.pageYOffset || 0) : 0;

			if (sx || sy)
			{
				out = out.map(
					function(point)
					{
						return ({x: point.x - sx, y: point.y - sy});
					}
				);
			}
		}

		const	frame = el_local(parent);

		out = spin(out, frame.width / 2, frame.height / 2, el_rotation(parent));
		walker = parent;
	}

	return (out);
}

const	GEOMETRY = {
	model: true
};

function
	editor_corners_dom(object)
{
	const	box = el_local(object.dom || object);

	return (
		editor_project(
			object,
			[
				{x: 0, y: 0},
				{x: box.width, y: 0},
				{x: box.width, y: box.height},
				{x: 0, y: box.height}
			]
		)
	);
}

function
	editor_corners_model(object)
{
	const	cx = object.x + object.width / 2;
	const	cy = object.y + object.height / 2;
	const	points = [
		{x: object.x, y: object.y},
		{x: object.x + object.width, y: object.y},
		{x: object.x + object.width, y: object.y + object.height},
		{x: object.x, y: object.y + object.height}
	];

	return (
		points.map(
			function(point)
			{
				const	spun = editor_rotate_point(
					point.x, point.y, cx, cy, object.rotation || 0
				);

				return (editor_to_world(object.parent, spun.x, spun.y));
			}
		)
	);
}

function
	editor_corners(object)
{
	if (!object || !object.dom || object.flow || !GEOMETRY.model)
		return (editor_corners_dom(object));

	return (editor_corners_model(object));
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

	return (
		{
			x: (dx * ax + dy * ay) / width,
			y: (dx * bx + dy * by) / height,
			width: width,
			height: height
		}
	);
}

function
	editor_inside_object(object, wx, wy)
{
	const	local = editor_quad_local(editor_corners(object), wx, wy);

	if (!local)
		return (false);

	return (local.x >= 0 && local.y >= 0 && local.x <= local.width && local.y <= local.height);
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
			const	spun = editor_rotate_point(point.x, point.y, cx, cy, object.rotation || 0);
			const	world = editor_to_world(object.parent, spun.x, spun.y);

			min_x = Math.min(min_x, world.x);
			min_y = Math.min(min_y, world.y);
			max_x = Math.max(max_x, world.x);
			max_y = Math.max(max_y, world.y);
		}
	}

	if (!isFinite(min_x))
		return ({x: 0, y: 0, width: 0, height: 0});

	return (
		{
			x: min_x, y: min_y,
			width: max_x - min_x,
			height: max_y - min_y
		}
	);
}

function
	editor_aabb(objects)
{
	let	min_x =  Infinity;
	let	min_y =  Infinity;
	let	max_x = -Infinity;
	let	max_y = -Infinity;

	for (const object of objects)
	{
		for (const corner of editor_corners(object))
		{
			min_x = Math.min(min_x, corner.x);
			min_y = Math.min(min_y, corner.y);
			max_x = Math.max(max_x, corner.x);
			max_y = Math.max(max_y, corner.y);
		}
	}

	return ({x: min_x, y: min_y, width: max_x - min_x, height: max_y - min_y});
}

function
	editor_frame()
{
	if (editor.fast)
	{
		const	box = editor_fast_box();

		return (
			{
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
			}
		);
	}

	if (!editor.selection.length)
		return (null);

	if (editor.selection.length === 1)
	{
		const	object = editor.selection[0];
		const	corners = editor_corners(object);

		return (
			{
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
			}
		);
	}

	const	turned = editor_frame_turned(editor.selection);

	if (turned)
		return (turned);

	const	box = editor_model_aabb(editor.selection);

	return (
		{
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
		}
	);
}

/*
**	The frame of a selection whose objects are all turned the same way
**	(give or take quarter turns, and not upright): turned with them, around
**	them as tightly as an upright frame is around upright objects. It also
**	carries bounds, the upright box around them, drawn dashed. Anything
**	else gets the upright frame.
*/

function
	editor_frame_turned(objects)
{
	if (objects.length < 2)
		return (null);

	const	first = editor_model_angle(objects[0]);
	const	turn = editor_snap_quarter(first);

	if (Math.abs(turn) <= SNAP_TURN.tolerance)
		return (null);

	for (const object of objects)
	{
		if (Math.abs(editor_snap_quarter(editor_model_angle(object) - turn)) > SNAP_TURN.tolerance)
			return (null);
	}

	let		angle = ((first % 360) + 360) % 360;

	if (angle > 180)
		angle -= 360;

	const	radians = angle * Math.PI / 180;
	const	c = Math.cos(radians);
	const	s = Math.sin(radians);
	let		min_u = Infinity, min_v = Infinity, max_u = -Infinity, max_v = -Infinity;

	for (const object of objects)
	{
		const	box = editor_frame_turned_box(object, angle, c, s);

		min_u = Math.min(min_u, box.x);
		min_v = Math.min(min_v, box.y);
		max_u = Math.max(max_u, box.x + box.width);
		max_v = Math.max(max_v, box.y + box.height);
	}

	const	world = function(u, v){return ({x: u * c - v * s, y: u * s + v * c});};
	const	corners = [world(min_u, min_v), world(max_u, min_v), world(max_u, max_v), world(min_u, max_v)];

	return (
		{
			single: false,
			object: null,
			angle: angle,
			corners: corners,
			width: max_u - min_u,
			height: max_v - min_v,
			center: world((min_u + max_u) / 2, (min_v + max_v) / 2),
			bounds: editor_model_aabb(objects)
		}
	);
}

/*
**	An object's box in a frame turned by angle (cos c, sin s): its centre
**	turned back, its own size, sideways when it is a quarter turn off.
*/

function
	editor_frame_turned_box(object, angle, c, s)
{
	const	centre = editor_to_world(
		object.parent, object.x + object.width / 2, object.y + object.height / 2
	);
	const	u = centre.x * c + centre.y * s;
	const	v = -centre.x * s + centre.y * c;
	const	odd = Math.abs(Math.round((editor_model_angle(object) - angle) / 90)) % 2 === 1;
	const	w = odd ? object.height : object.width;
	const	h = odd ? object.width : object.height;

	return ({x: u - w / 2, y: v - h / 2, width: w, height: h, odd: odd, cu: u, cv: v});
}

function
	editor_frame_points(frame)
{
	const	c = frame.corners;

	const	mid = function(a, b)
	{
		return ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});
	};

	return (
		{
			nw: c[0], n: mid(c[0], c[1]), ne: c[1], e: mid(c[1], c[2]),
			se: c[2], s: mid(c[2], c[3]), sw: c[3], w: mid(c[3], c[0])
		}
	);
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
	editor_region_list(region)
{
	const	list = editor_scope_list();

	if (!region || !list.length || typeof(spatial_query) !== "function")
		return (list);

	const	found = spatial_query(
		list[0].parent, region.min_x, region.min_y, region.max_x, region.max_y
	);
	const	set = new Set(found);

	return (
		list.filter(
			function(object)
			{
				return (set.has(object) || !object.spatial_cells);
			}
		)
	);
}

function
	editor_view_list()
{
	return (editor_region_list(workspace_visible_bounds(0)));
}

function
	editor_rect_cached(object)
{
	if (!editor.rect_cache)
		return (editor_rect(object));

	let	rect = editor.rect_cache.get(object);

	if (!rect)
	{
		rect = editor_rect(object);
		editor.rect_cache.set(object, rect);
	}

	return (rect);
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
	let		node = object ? object.parent : null;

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
	const	climb = function(object)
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

	if (typeof(IMPORT) !== "undefined" && IMPORT.page)
		climb(IMPORT.page);

	return (awake);
}

function
	editor_pages_freeze()
{
	if (typeof(workspace_pages_freeze) === "function")
		workspace_pages_freeze(editor_pages_awake());
}

function
	editor_pages_lock()
{
	workspace_walk(
		workspace.objects,
		function(object)
		{
			if (object.type !== "page")
				return ;

			object.dom.style.pointerEvents = object.live && editor.scope === object ? "auto" : "none";
		}
	);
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
	let		qx = wx;
	let		qy = wy;

	if (page)
	{
		const	local = editor_to_local(page, wx, wy);

		qx = local.x;
		qy = local.y;
	}

	const	candidates = spatial_query(parent, qx - pad, qy - pad, qx + pad, qy + pad);
	const	stamp = SPATIAL.seen;

	/* Objects that are not in the index (not placed yet) are always tried. */

	for (let i = 0; i < list.length; i++)
	{
		const	object = list[i];

		if (!object.spatial_cells && object.spatial_seen !== stamp)
			candidates.push(object);
	}

	/*
	**	A handful of candidates are looked up one by one; a map of the whole
	**	level (ten thousand entries for every move of the pointer) is only
	**	made when there are many.
	*/

	const	rows = [];

	if (candidates.length <= 24)
	{
		for (const object of candidates)
		{
			/* Where the last bake counted it, when that still holds. */

			const	index = list[object.bake_index] === object ? object.bake_index : list.indexOf(object);

			if (index >= 0)
				rows.push({index: index, object: object});
		}
	}
	else
	{
		const	indices = new Map();

		for (let i = 0; i < list.length; i++)
			indices.set(list[i], i);

		for (const object of candidates)
		{
			if (indices.has(object))
				rows.push({index: indices.get(object), object: object});
		}
	}

	rows.sort(function(a, b){return (a.index - b.index);});
	return (rows.map(function(row){return (row.object);}));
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

	const	skipped = new Set(skip);
	let		found = null;
	const	walk = function(list)
	{
		const	ordered = editor_spatial_ordered(list, wx, wy, 4);

		for (let i = ordered.length - 1; i >= 0; i--)
		{
			const	object = ordered[i];

			if (object.locked || skipped.has(object))
				continue ;

			if (!editor_inside_object(object, wx, wy))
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
	const	visit = function(node)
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

			pages.push(
				{
					object: node,
					src: node.src || node.dom.getAttribute("src"),
					html: node.html,
					base: node.base,
					body: body,
					scroll: scroll
				}
			);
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

		if (typeof(layout_watch) === "function")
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
		else if (
			entry.html !== undefined && entry.html !== null &&
			typeof(import_set_html) === "function"
		)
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

		const	restore = function()
		{
			try
			{
				const	view = page.dom.contentWindow;

				if (view)
					view.scrollTo(entry.scroll.x, entry.scroll.y);
					editor_page_scroll_forget();
			}
			catch (error) {}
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

	/*
	**	The object on the canvas it belongs to, however deep it is.
	*/

	let	node = hit;

	while (node.parent)
		node = node.parent;

	return (node);
}

/*
**	Which object a press or hover means: the deepest one under the pointer,
**	or with Ctrl (Cmd) held the one on the canvas it belongs to.
*/

function
	editor_deep(event)
{
	return (!(event.ctrlKey || event.metaKey));
}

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
	if (object.culled || (object.parent && object.parent.culled))
		workspace_cull_wake(object);

	const	node = object.dom;
	const	live = (
		node ? el_local(node) : {
			x: object.x,
			y: object.y,
			width: object.width,
			height: object.height
		}
	);
	const	exact = function(measured, held)
	{
		return (
			typeof(held) === "number" && Math.abs(measured - held) <= 0.5 ? held : measured
		);
	};
	const	snapshot = {
		x: exact(live.x, object.x),
		y: exact(live.y, object.y),
		width: exact(live.width, object.width),
		height: exact(live.height, object.height),
		rotation: node ? el_rotation(node) : object.rotation,
		flip_x: !!object.flip_x,
		flip_y: !!object.flip_y,
		radius: object.radius,
		radius_corners: object.radius_corners ? Object.assign({}, object.radius_corners) : null,
		font_size: object.font_size,
		css: object.css ? Object.assign({}, object.css) : null,
		pivot: object.pivot ? Object.assign({}, object.pivot) : null,
		flow: !!object.flow,
		flow_style: object.flow && node ? (node.getAttribute("style") || "") : object.flow_style,
		children: []
	};

	for (const child of object.children)
		snapshot.children.push(editor_capture(child));

	return (snapshot);
}

function
	editor_restore(object, snapshot)
{
	/*
	**	In or out of the parent's layout as it was then.
	*/

	if (snapshot.flow === true && !object.flow)
		editor_reflow(object, snapshot.flow_style, snapshot.css);
	else if (snapshot.flow === false && object.flow)
	{
		object.flow_style = object.dom ? (object.dom.getAttribute("style") || "") : "";
		object.flow = false;
	}

	object.x = snapshot.x;
	object.y = snapshot.y;
	object.width = snapshot.width;
	object.height = snapshot.height;
	object.rotation = snapshot.rotation;
	object.flip_x = !!snapshot.flip_x;
	object.flip_y = !!snapshot.flip_y;
	object.radius = snapshot.radius;
	object.radius_corners = snapshot.radius_corners ? Object.assign({}, snapshot.radius_corners) : null;

	if (snapshot.pivot !== undefined)
		object.pivot = snapshot.pivot ? Object.assign({}, snapshot.pivot) : null;

	if (snapshot.css)
		object.css = Object.assign({}, snapshot.css);

	if (snapshot.font_size !== undefined)
		object.font_size = snapshot.font_size;

	/*
	**	A copied page builds its children in the background, so it can have
	**	more of them than a snapshot taken before; those are left alone.
	*/

	const	kids = snapshot.children || [];

	for (let i = 0; i < object.children.length && i < kids.length; i++)
		editor_restore(object.children[i], kids[i]);
}

/*
**	Whether an object is in the scene: neither it nor any parent taken out
**	(deleted, undone), and its top parent on the canvas.
*/

function
	editor_attached(object)
{
	let	node = object;
	let	top = object;

	for (; node; node = node.parent)
	{
		if (node.detached || node.released || !node.dom)
			return (false);

		top = node;
	}

	return (workspace.objects.indexOf(top) >= 0);
}

/*
**	After an undo or redo: whatever it took out of the scene is let go of,
**	so it cannot stay selected, hovered or entered (it was still held and
**	the next drag put it back).
*/

function
	editor_history_settle()
{
	const	kept = editor.selection.filter(editor_attached);

	if (kept.length !== editor.selection.length)
		editor.selection = kept;

	if (editor.hover && !editor_attached(editor.hover))
		editor.hover = null;

	while (editor.scope && !editor_attached(editor.scope))
		editor.scope = editor.scope.parent || null;

	editor.space_hover = null;
	editor.tidy_hover = null;
	editor.guides = [];
	editor.gap_marks = [];
	editor_sync_focus();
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
	{
		if (entry && typeof(entry.discard) === "function")
			entry.discard();
	}
}

function
	editor_history_push(entry)
{
	editor_history_discard(editor.history.slice(editor.history_index + 1));
	editor.history.length = editor.history_index + 1;
	editor.history.push(entry);

	const	limit = SETTINGS.history_limit;

	if (limit > 0 && editor.history.length > limit)
		editor_history_discard(editor.history.splice(0, editor.history.length - limit));

	editor.history_index = editor.history.length - 1;
}

function
	editor_undo()
{
	editor_nudge_commit();

	if (editor.clone_job && editor.clone_job.dropped)
	{
		editor_clone_job_discard(editor.clone_job);
		return (true);
	}

	if (editor.clone_job)
		editor_clone_job_run_all();

	if (editor.history_index < 0)
		return (false);

	editor.history[editor.history_index].undo();
	editor.history_index--;
	workspace_bake();
	editor_history_settle();
	editor_notify();
	return (true);
}

function
	editor_redo()
{
	editor_nudge_commit();

	if (editor.clone_job && editor.clone_job.dropped)
		return (false);

	if (editor.clone_job)
		editor_clone_job_run_all();

	if (editor.history_index >= editor.history.length - 1)
		return (false);

	editor.history_index++;
	editor.history[editor.history_index].redo();
	workspace_bake();
	editor_history_settle();
	editor_notify();
	return (true);
}

function
	editor_snap_child_mask(child, edges)
{
	const	mask = {x_min: false, x_max: false, y_min: false, y_max: false};

	if (!edges)
		return (mask);

	const	mode_x = typeof(layout_mode) === "function" ? layout_mode(child, "x") : "start";
	const	mode_y = typeof(layout_mode) === "function" ? layout_mode(child, "y") : "start";
	const	tracks = function(mode, edge)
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

/*
**	Nothing but the selection moves during a drag, so every other object's
**	rectangle is collected once per drag (the pool) and only filtered per
**	frame. A fast drag collects them all; any other one what is within a
**	view of the view, and again when the view leaves that. Kept as long as
**	the drag's own rectangle cache, the selection and the tree stay the
**	same.
*/

function
	editor_snap_pool(moving, edges)
{
	const	view = workspace_visible_bounds(SETTINGS.snap_view_margin);
	const	pool = editor.snap_pool;
	const	fast = !!editor.fast;

	if (
		pool && pool.cache === editor.rect_cache && pool.lead === moving[0] &&
		pool.count === moving.length && pool.tree === workspace.tree_version &&
		pool.fast === fast && pool.scope === editor.scope && (
			!pool.cover || (
				pool.cover.min_x <= view.min_x && pool.cover.min_y <= view.min_y &&
				pool.cover.max_x >= view.max_x && pool.cover.max_y >= view.max_y
			)
		)
	)
		return (pool);

	const	width = view.max_x - view.min_x;
	const	height = view.max_y - view.min_y;
	const	cover = fast ? null : {
		min_x: view.min_x - width, min_y: view.min_y - height,
		max_x: view.max_x + width, max_y: view.max_y + height
	};

	editor.snap_pool = {
		cache: editor.rect_cache, lead: moving[0], count: moving.length,
		tree: workspace.tree_version, fast: fast, scope: editor.scope, cover: cover,
		list: editor_snap_candidates_all(moving, edges, false, cover || undefined),
		xs: null, ys: null
	};

	return (editor.snap_pool);
}

function
	editor_snap_in(entry, region)
{
	const	rect = entry.rect;

	return (
		entry.always || !region ||
		(
			rect.x <= region.max_x && rect.x + rect.width >= region.min_x &&
			rect.y <= region.max_y && rect.y + rect.height >= region.min_y
		)
	);
}

/*
**	Whether the drag can use the pool: within a pointer drag (the rectangle
**	cache is its mark), and with nothing inside the moved objects to snap
**	to (their children are read live, as they move with them).
*/

function
	editor_snap_pooled(moving, include_children)
{
	if (!editor.rect_cache || !moving.length)
		return (false);

	if (!include_children)
		return (true);

	for (const object of moving)
	{
		if (object.children.length)
			return (false);
	}

	return (true);
}

function
	editor_snap_candidates(moving, include_children, edges, region)
{
	if (editor_snap_pooled(moving, include_children))
	{
		const	list = editor_snap_pool(moving, edges).list;

		if (!region)
			return (list.slice());

		return (list.filter(function(entry){return (editor_snap_in(entry, region));}));
	}

	return (editor_snap_candidates_all(moving, edges, include_children, region));
}

/*
**	The pool's edges and middles, sorted along each axis, each with its
**	place in the order they were collected in (seq): the ones near a value
**	are found by halving instead of trying all of them, and the order
**	decides between equals as before.
*/

function
	editor_snap_edges(pool)
{
	if (pool.xs)
		return ;

	const	xs = [];
	const	ys = [];
	let		seq = 0;

	for (const entry of pool.list)
	{
		const	rect = entry.rect;

		xs.push(
			{at: rect.x, rect: rect, kind: "min", entry: entry, seq: seq},
			{at: rect.x + rect.width / 2, rect: rect, kind: "mid", entry: entry, seq: seq + 1},
			{at: rect.x + rect.width, rect: rect, kind: "max", entry: entry, seq: seq + 2}
		);
		ys.push(
			{at: rect.y, rect: rect, kind: "min", entry: entry, seq: seq},
			{at: rect.y + rect.height / 2, rect: rect, kind: "mid", entry: entry, seq: seq + 1},
			{at: rect.y + rect.height, rect: rect, kind: "max", entry: entry, seq: seq + 2}
		);
		seq += 3;
	}

	const	by_place = function(a, b){return (a.at - b.at || a.seq - b.seq);};

	xs.sort(by_place);
	ys.sort(by_place);
	pool.xs = xs;
	pool.ys = ys;
}

/* The entries of a sorted list within reach of a value, in collected order. */

function
	editor_snap_near(sorted, value, reach, region)
{
	let	low = 0;
	let	high = sorted.length;

	while (low < high)
	{
		const	mid = (low + high) >> 1;

		if (sorted[mid].at < value - reach)
			low = mid + 1;
		else
			high = mid;
	}

	const	out = [];

	for (let i = low; i < sorted.length && sorted[i].at <= value + reach; i++)
	{
		if (editor_snap_in(sorted[i].entry, region))
			out.push(sorted[i]);
	}

	out.sort(function(a, b){return (a.seq - b.seq);});
	return (out);
}

function
	editor_snap_candidates_all(moving, edges, include_children, region)
{
	const	lead = editor.selection[0] || (editor.clone_sources ? editor.clone_sources[0] : null);
	const	scope = lead ? editor_page_scope(lead) : null;
	const	skip = [];

	if (include_children)
	{
		for (const object of moving)
			skip.push(object);
	}
	else
	{
		for (const object of moving)
			editor_subtree(object, skip);
	}

	const	skipped = new Set(skip);
	const	list = [];
	const	root = scope ? scope.children : workspace.objects;
	const	nearby = function(items)
	{
		if (!region || !items.length)
			return (items);

		const	parent = items[0].parent;
		const	found = spatial_query(parent, region.min_x, region.min_y, region.max_x, region.max_y);
		const	set = new Set(found);

		for (const object of items)
		{
			if (!object.spatial_cells)
				set.add(object);
		}

		return (items.filter(function(object){return (set.has(object));}));
	};

	const	collect = function(items, mask, live)
	{
		for (const object of nearby(items))
		{
			if (skipped.has(object))
				continue ;

			list.push(
				{
					rect: live ? editor_rect(object) : editor_rect_cached(object),
					mask: mask,
					object: object
				}
			);

			if (object.type !== "page" && object.children.length)
				collect(object.children, mask, live);
		}
	};

	collect(root, null, false);

	if (include_children)
	{
		for (const object of moving)
		{
			for (const child of object.children)
				collect([child], editor_snap_child_mask(child, edges), true);
		}
	}

	if (scope)
		list.push({rect: editor_rect(scope), mask: null, always: true});

	return (list);
}

/*
**	Snapping turned objects. When everything moved is turned by the same
**	angle (give or take quarter turns, and not upright), its edges and
**	middles snap to those of the other objects turned the same way, along
**	their shared tilt, and the guides are drawn along it. When nothing turned
**	that way is near, the usual upright snapping takes over.
**
**	Boxes here are in the tilted frame: the world turned back by the angle.
*/

const	SNAP_TURN = {
	tolerance: 0.05,
	match: 1,
	cache: new WeakMap()
};

function
	editor_snap_quarter(degrees)
{
	let		rest = (((degrees || 0) % 90) + 90) % 90;

	if (rest > 90 - SNAP_TURN.tolerance)
		rest -= 90;

	return (rest);
}

function
	editor_model_angle(object)
{
	let		angle = 0;

	for (let node = object; node; node = node.parent)
		angle += node.rotation || 0;

	return (angle);
}

function
	editor_snap_turned_box(object, turn, c, s)
{
	const	known = SNAP_TURN.cache.get(object);

	if (
		known && known.turn === turn && known.x === object.x && known.y === object.y &&
		known.width === object.width && known.height === object.height &&
		known.rotation === object.rotation
	)
		return (known.box);

	const	centre = editor_to_world(
		object.parent, object.x + object.width / 2, object.y + object.height / 2
	);
	const	u = centre.x * c + centre.y * s;
	const	v = -centre.x * s + centre.y * c;
	const	odd = Math.abs(Math.round((editor_model_angle(object) - turn) / 90)) % 2 === 1;
	const	w = odd ? object.height : object.width;
	const	h = odd ? object.width : object.height;
	const	box = {x: u - w / 2, y: v - h / 2, width: w, height: h};

	SNAP_TURN.cache.set(
		object,
		{
			turn: turn, x: object.x, y: object.y,
			width: object.width, height: object.height,
			rotation: object.rotation, box: box
		}
	);

	return (box);
}

function
	editor_snap_turned(rect, moving, lock_x, lock_y, candidates, threshold)
{
	if (lock_x || lock_y || !moving.length)
		return (null);

	const	turn = editor_snap_quarter(editor_model_angle(moving[0]));

	if (Math.abs(turn) <= SNAP_TURN.tolerance)
		return (null);

	const	same = function(object)
	{
		return (
			Math.abs(editor_snap_quarter(editor_model_angle(object) - turn)) <= SNAP_TURN.tolerance
		);
	};

	for (const object of moving)
	{
		if (!same(object))
			return (null);
	}

	const	radians = turn * Math.PI / 180;
	const	c = Math.cos(radians);
	const	s = Math.sin(radians);
	const	us = [];
	const	vs = [];

	for (const entry of candidates)
	{
		const	object = entry.object;

		if (!object || object.type === "page" || !same(object))
			continue ;

		const	box = editor_snap_turned_box(object, turn, c, s);

		us.push({at: box.x, rect: box}, {at: box.x + box.width / 2, rect: box}, {at: box.x + box.width, rect: box});
		vs.push({at: box.y, rect: box}, {at: box.y + box.height / 2, rect: box}, {at: box.y + box.height, rect: box});
	}

	if (!us.length)
		return (null);

	/*
	**	The moved box where rect says it is (rect may be ahead of the
	**	objects' own places, as in a fast move).
	*/

	const	aabb = editor_model_aabb(moving);
	const	ox = rect.x - aabb.x;
	const	oy = rect.y - aabb.y;
	let		min_u = Infinity, min_v = Infinity, max_u = -Infinity, max_v = -Infinity;

	for (const object of moving)
	{
		const	box = editor_snap_turned_box(object, turn, c, s);

		min_u = Math.min(min_u, box.x);
		min_v = Math.min(min_v, box.y);
		max_u = Math.max(max_u, box.x + box.width);
		max_v = Math.max(max_v, box.y + box.height);
	}

	min_u += ox * c + oy * s;
	max_u += ox * c + oy * s;
	min_v += -ox * s + oy * c;
	max_v += -ox * s + oy * c;

	const	picks_u = [{at: min_u}, {at: (min_u + max_u) / 2}, {at: max_u}];
	const	picks_v = [{at: min_v}, {at: (min_v + max_v) / 2}, {at: max_v}];
	const	best_u = editor_snap_axis(picks_u, function(){return (us);}, threshold);
	const	best_v = editor_snap_axis(picks_v, function(){return (vs);}, threshold);

	if (!best_u && !best_v)
		return (null);

	const	du = best_u ? best_u.diff : 0;
	const	dv = best_v ? best_v.diff : 0;
	const	guides = [];
	const	lay = function(axis, picks, entries, shift, near_min, near_max)
	{
		const	seen = {};

		for (const pick of picks)
		{
			for (const entry of entries)
			{
				if (Math.abs(pick.at + shift - entry.at) > SNAP_TURN.match)
					continue ;

				const	other = entry.rect;
				const	other_min = axis === "x" ? other.y : other.x;
				const	other_max = axis === "x" ? other.y + other.height : other.x + other.width;
				const	centre = (near_min + near_max) / 2;
				const	far = centre <= (other_min + other_max) / 2 ? other_max : other_min;
				const	from = Math.min(centre, far);
				const	to = Math.max(centre, far);
				const	crossings = [near_min, near_max, other_min, other_max].filter(
					function(edge){return (edge > from + 0.5 && edge < to - 0.5);}
				);
				const	key = entry.at.toFixed(1);
				const	had = seen[key];

				if (had)
				{
					had.from = Math.min(had.from, from);
					had.to = Math.max(had.to, to);

					for (const edge of crossings)
					{
						if (had.crossings.indexOf(edge) < 0)
							had.crossings.push(edge);
					}

					continue ;
				}

				seen[key] = {
					axis: axis, at: entry.at, from: from, to: to,
					crossings: crossings, turn: turn, cos: c, sin: s
				};
				guides.push(seen[key]);
			}
		}
	};

	if (best_u)
		lay("x", picks_u, us, du, min_v + dv, max_v + dv);

	if (best_v)
		lay("y", picks_v, vs, dv, min_u + du, max_u + du);

	return (
		{
			dx: du * c - dv * s,
			dy: du * s + dv * c,
			guides: guides
		}
	);
}

/*
**	near(value, reach) gives the candidates to try for a value, in the order
**	they were collected in: all of them, or only the ones within reach.
*/

function
	editor_snap_axis(values, near, threshold)
{
	let	best = null;

	for (const value of values)
	{
		for (const candidate of near(value.at, threshold))
		{
			const	diff = candidate.at - value.at;

			if (Math.abs(diff) > threshold)
				continue ;

			if (best === null || Math.abs(diff) < Math.abs(best.diff))
				best = {diff: diff, at: candidate.at, rect: candidate.rect};
		}
	}

	return (best);
}

function
	editor_snap_rect(rect, moving, lock_x, lock_y, include_children, edges)
{
	if (workspace.space_held)
	{
		editor.guides = [];
		editor.gap_marks = [];
		return ({dx: 0, dy: 0, guides: []});
	}

	const	threshold = SETTINGS.snap_distance / workspace.camera.zoom;
	const	region = workspace_visible_bounds(SETTINGS.snap_view_margin);
	const	pooled = editor_snap_pooled(moving, include_children);
	const	pool = pooled ? editor_snap_pool(moving, edges) : null;
	const	xs = [];
	const	ys = [];

	/*
	**	Turned objects snap along their tilt, among every candidate; that
	**	list is only made for them (see editor_snap_turned).
	*/

	const	tilted = !edges && !lock_x && !lock_y && moving.length > 0 &&
		Math.abs(editor_snap_quarter(editor_model_angle(moving[0]))) > SNAP_TURN.tolerance;
	const	candidates = (
		pool && !tilted
		? []
		: editor_snap_candidates(moving, include_children, edges, region)
	);

	if (!edges && tilted)
	{
		const	turned = editor_snap_turned(rect, moving, lock_x, lock_y, candidates, threshold);

		if (turned)
		{
			editor.guides = turned.guides;
			return ({dx: turned.dx, dy: turned.dy});
		}
	}

	if (pool)
		editor_snap_edges(pool);

	/*
	**	From the pool the entries near a value are looked up in its sorted
	**	edges; otherwise every candidate's edges are listed and tried.
	*/

	const	near_x = function(value, reach)
	{
		return (pool ? editor_snap_near(pool.xs, value, reach, region) : xs);
	};
	const	near_y = function(value, reach)
	{
		return (pool ? editor_snap_near(pool.ys, value, reach, region) : ys);
	};

	for (const entry of pool ? [] : candidates)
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
	let		dx = 0;
	let		dy = 0;
	const	pick_x = (
		!edges
		? [{at: rect.x, kind: "min"}, {at: rect.x + rect.width / 2, kind: "mid"},
		{at: rect.x + rect.width, kind: "max"}]
		: (edges.x === "min"
		? [{at: rect.x, kind: "min"}]
		: (edges.x === "max" ? [{at: rect.x + rect.width, kind: "max"}] : []))
	);
	const	pick_y = (
		!edges
		? [{at: rect.y, kind: "min"}, {at: rect.y + rect.height / 2, kind: "mid"},
		{at: rect.y + rect.height, kind: "max"}]
		: (edges.y === "min"
		? [{at: rect.y, kind: "min"}]
		: (edges.y === "max" ? [{at: rect.y + rect.height, kind: "max"}] : []))
	);
	const	span = function(a_min, a_max, b_min, b_max)
	{
		const	center_a = (a_min + a_max) / 2;
		const	far_b = center_a <= (b_min + b_max) / 2 ? b_max : b_min;

		return ({from: Math.min(center_a, far_b), to: Math.max(center_a, far_b)});
	};

	const	lay = function(axis, picks, near, shift, near_min, near_max)
	{
		const	seen = {};

		for (const pick of picks)
		{
			for (const entry of near(pick.at + shift, 0.5))
			{
				if (Math.abs(pick.at + shift - entry.at) > 0.5)
					continue ;

				const	other = entry.rect;
				const	key = entry.at.toFixed(2);
				const	extent = span(
					near_min, near_max,
					axis === "x" ? other.y : other.x,
					axis === "x" ? other.y + other.height : other.x + other.width
				);
				const	crossings = [];
				const	edges = [
					near_min,
					near_max,
					axis === "x" ? other.y : other.x,
					axis === "x" ? other.y + other.height : other.x + other.width
				];

				for (const edge of edges)
				{
					if (
						edge > Math.min(extent.from, extent.to) + 0.5 &&
						edge < Math.max(extent.from, extent.to) - 0.5
					)
						crossings.push(edge);
				}

				const	had = seen[key];

				if (had)
				{
					had.from = Math.min(had.from, extent.from);
					had.to = Math.max(had.to, extent.to);

					for (const edge of crossings)
					{
						if (had.crossings.indexOf(edge) < 0)
							had.crossings.push(edge);
					}

					continue ;
				}

				seen[key] = {
					axis: axis,
					at: entry.at,
					rect: other,
					from: extent.from,
					to: extent.to,
					crossings: crossings
				};

				guides.push(seen[key]);
			}
		}
	};

	if (!lock_x && pick_x.length)
	{
		const	best = editor_snap_axis(pick_x, near_x, threshold);

		if (best)
		{
			dx = best.diff;
			lay("x", pick_x, near_x, dx, rect.y, rect.y + rect.height);
		}
	}

	if (!lock_y && pick_y.length)
	{
		const	best = editor_snap_axis(pick_y, near_y, threshold);

		if (best)
		{
			dy = best.diff;
			lay("y", pick_y, near_y, dy, rect.x, rect.x + rect.width);
		}
	}

	const	paired = [];
	const	drawn = function(axis, at)
	{
		for (const guide of guides)
		{
			if (guide.axis === axis && Math.abs(guide.at - at) < 0.5)
				return (true);
		}

		for (const guide of paired)
		{
			if (guide.axis === axis && Math.abs(guide.at - at) < 0.5)
				return (true);
		}

		return (false);
	};

	for (const guide of guides)
	{
		const	rect_b = guide.rect;

		if (!rect_b)
			continue ;

		if (
			guide.axis === "x" && rect.width === rect_b.width &&
			rect.x + dx === rect_b.x &&
			!drawn("x", rect_b.x + rect_b.width)
		)
		{
			paired.push(
				{
					axis: "x",
					at: rect_b.x + rect_b.width,
					from: guide.from,
					to: guide.to
				}
			);
		}

		if (
			guide.axis === "y" && rect.height === rect_b.height &&
			rect.y + dy === rect_b.y &&
			!drawn("y", rect_b.y + rect_b.height)
		)
		{
			paired.push(
				{
					axis: "y",
					at: rect_b.y + rect_b.height,
					from: guide.from,
					to: guide.to
				}
			);
		}
	}

	for (const guide of paired)
		guides.push(guide);

	editor.guides = guides;
	return ({dx: dx, dy: dy});
}

function
	editor_gap_run(rect, moving, axis)
{
	const	near = axis === "x" ? "y" : "x";
	const	size = axis === "x" ? "width" : "height";
	const	across = axis === "x" ? "height" : "width";
	const	view = workspace_visible_bounds(SETTINGS.snap_view_margin);
	const	region = (
		axis === "x"
		? {
			min_x: view.min_x, max_x: view.max_x,
			min_y: rect.y, max_y: rect.y + rect.height
		}
		: {
			min_x: rect.x, max_x: rect.x + rect.width,
			min_y: view.min_y, max_y: view.max_y
		}
	);
	const	entries = editor_snap_candidates(moving, false, null, region);
	const	out = [];

	for (const entry of entries)
	{
		const	other = entry.rect;

		if (
			other[near] >= rect[near] + rect[across] ||
			rect[near] >= other[near] + other[across]
		)
			continue ;

		out.push(
			{
				from: other[axis],
				to: other[axis] + other[size],
				near: other[near],
				near_end: other[near] + other[across]
			}
		);
	}

	out.sort(function(a, b){return (a.from - b.from);});
	return (out);
}

function
	editor_gap_mid(a, b)
{
	if (!a || !b)
		return (null);

	const	min = Math.max(a.near, b.near);
	const	max = Math.min(a.near_end, b.near_end);

	return ((min + max) / 2);
}

function
	editor_gap_axis(rect, moving, axis)
{
	const	size = axis === "x" ? "width" : "height";
	const	near = axis === "x" ? "y" : "x";
	const	across = axis === "x" ? "height" : "width";
	const	run = editor_gap_run(rect, moving, axis);

	if (run.length < 2)
		return (null);

	const	self = {near: rect[near], near_end: rect[near] + rect[across]};
	const	threshold = SETTINGS.snap_distance / workspace.camera.zoom;
	const	start = rect[axis];
	const	end = start + rect[size];
	let		best = null;
	const	offer = function(raw, make)
	{
		const	place = editor_quantize(raw);
		const	shift = place - start;

		if (Math.abs(shift) > threshold)
			return ;

		if (best && Math.abs(best.shift) <= Math.abs(shift))
			return ;

		best = {shift: shift, spans: make(place)};
	};

	for (let i = 1; i < run.length; i++)
	{
		const	left = run[i - 1];
		const	right = run[i];
		const	gap = right.from - left.to;

		if (gap <= 0.5)
			continue ;

		offer(
			right.to + gap,
			function(place)
			{
				return (
					[
						{from: left.to, to: right.from, a: left, b: right},
						{from: right.to, to: place, a: right, b: self}
					]
				);
			}
		);
		offer(
			left.from - gap - rect[size],
			function(place)
			{
				return (
					[
						{from: place + rect[size], to: left.from, a: self, b: left},
						{from: left.to, to: right.from, a: left, b: right}
					]
				);
			}
		);
	}

	for (let i = 1; i < run.length; i++)
	{
		const	left = run[i - 1];
		const	right = run[i];
		const	room = right.from - left.to;

		if (room <= rect[size] + 1)
			continue ;

		const	each = (room - rect[size]) / 2;

		if (start > right.from || end < left.to)
			continue ;

		offer(
			left.to + each,
			function(place)
			{
				return (
					[
						{from: left.to, to: place, a: left, b: self},
						{from: place + rect[size], to: right.from, a: self, b: right}
					]
				);
			}
		);
	}

	if (!best)
		return (null);

	const	gap = best.spans[0].to - best.spans[0].from;
	const	has = function(from, to)
	{
		for (const span of best.spans)
		{
			if (Math.abs(span.from - from) < 0.5 && Math.abs(span.to - to) < 0.5)
				return (true);
		}

		return (false);
	};

	for (let i = 1; i < run.length; i++)
	{
		const	left = run[i - 1];
		const	right = run[i];
		const	span = right.from - left.to;

		if (span <= 0.5 || Math.abs(span - gap) > 0.5)
			continue ;

		if (has(left.to, right.from))
			continue ;

		best.spans.push({from: left.to, to: right.from, a: left, b: right});
	}

	return (best);
}

function
	editor_gap_snap(rect, moving, lock_x, lock_y)
{
	editor.gap_marks = [];

	if (workspace.space_held)
		return ({dx: 0, dy: 0});

	const	found = {
		x: lock_x ? null : editor_gap_axis(rect, moving, "x"),
		y: lock_y ? null : editor_gap_axis(rect, moving, "y")
	};

	const	marks = [];

	for (const axis of ["x", "y"])
	{
		if (!found[axis])
			continue ;

		const	fallback = axis === "x" ? rect.y + rect.height / 2 : rect.x + rect.width / 2;

		for (const span of found[axis].spans)
		{
			const	found_mid = editor_gap_mid(span.a, span.b);
			const	mid = found_mid === null ? fallback : found_mid;

			marks.push(
				axis === "x" ?
				{x1: span.from, y1: mid, x2: span.to, y2: mid} :
				{x1: mid, y1: span.from, x2: mid, y2: span.to}
			);
		}
	}

	editor.gap_marks = marks;

	return (
		{
			dx: found.x ? found.x.shift : 0,
			dy: found.y ? found.y.shift : 0
		}
	);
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
	const	deadline = (
		(typeof(performance) !== "undefined" ? performance.now() : Date.now()) +
		PAGE_CLONE_QUEUE.frame_budget_ms
	);

	while (PAGE_CLONE_QUEUE.items.length)
	{
		const	now = typeof(performance) !== "undefined" ? performance.now() : Date.now();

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
	const	real_node = twin.src ? document.createElement("iframe") : object.dom.cloneNode(true);

	if (twin.src)
		real_node.setAttribute("src", twin.src);

	/*
	**	A copy still riding a drag keeps following it. One whose job was
	**	already dropped has its final place in the model, so it is baked
	**	there without the drag offset on top.
	*/

	const	job = typeof(editor) !== "undefined" ? editor.clone_job : null;
	const	placed = job && job.dropped && job.copies.indexOf(twin) >= 0;

	for (const name of ["teo_drag", "off_view"])
	{
		if (name === "teo_drag" && placed)
			continue ;

		if (placeholder.classList && placeholder.classList.contains(name))
			real_node.classList.add(name);
	}

	placeholder.parentNode.replaceChild(real_node, placeholder);
	twin.dom = real_node;
	real_node.__obj = twin;

	if (twin.watcher)
	{
		twin.watcher.disconnect();
		twin.watcher = null;
	}

	if (typeof(layout_watch) === "function")
		layout_watch(twin);

	if (!twin.src)
	{
		const	twin_host = typeof(workspace_page_host) === "function" ? workspace_page_host(twin) : null;
		const	source_host = typeof(workspace_page_host) === "function" ? workspace_page_host(object) : null;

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

	if (typeof(editor_notify) === "function")
		editor_notify();
}

/*
**	A clone has the same computed margins and box shell as its source, so the
**	cache is carried over instead of being read back from the DOM.
*/

function
	editor_clone_carry(source, twin)
{
	if (!source.margin_cached || !source.margin_cache || source.margin_cache_key !== source.css)
		return ;

	twin.margin_cache = Object.assign({}, source.margin_cache);
	twin.shell_cache = source.shell_cache ? Object.assign({}, source.shell_cache) : {x: 0, y: 0};
	twin.margin_cache_key = twin.css;
	twin.margin_cache_font = source.margin_cache_font;
	twin.margin_cache_zoom = source.margin_cache_zoom;
	twin.margin_cached = true;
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

	return (editor_clone_node(object, object.dom.cloneNode(true), parent, index));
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
		flip_x: object.flip_x, flip_y: object.flip_y,
		color: object.color, src: object.src,
		font_size: object.font_size, radius: object.radius,
		fixed_size: object.fixed_size,
		flow: object.flow,
		imported: object.imported,
		live: object.live,
		html: object.html,
		base: object.base,
		radius_corners: object.radius_corners ? Object.assign({}, object.radius_corners) : null,
		pivot: object.pivot ? Object.assign({}, object.pivot) : null,
		css: object.css ? Object.assign({}, object.css) : undefined
	};

	const	twin = workspace_object_wrap(node, object.type, props, parent, index);

	if (!twin)
		return (null);

	twin.is_twin = true;

	editor_clone_carry(object, twin);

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
	let		node_index = 0;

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
		flip_x: source.flip_x, flip_y: source.flip_y,
		color: source.color, src: source.src,
		font_size: source.font_size, radius: source.radius,
		fixed_size: source.fixed_size,
		flow: source.flow,
		imported: source.imported,
		live: source.live,
		html: source.html,
		base: source.base,
		radius_corners: source.radius_corners ? Object.assign({}, source.radius_corners) : null,
		css: source.css ? Object.assign({}, source.css) : undefined
	};

	const	twin = workspace_object_wrap(node, source.type, props, parent, undefined);

	if (!twin)
		return (null);

	editor_clone_carry(source, twin);

	if (source.type === "page")
	{
		if (source.src)
			return (twin);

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
		const	child_twin = (
			child_node
			? editor_rebind_clone(child, child_node, twin)
			: editor_clone(child, twin, undefined)
		);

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

	editor_history_push(
		{
			undo: function(){workspace_object_detach(object);},
			redo: function(){workspace_object_attach(object, target, index);}
		}
	);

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
	{
		for (const object of objects)
		{
			if (editor.selection.indexOf(object) < 0)
				editor.selection.push(object);
		}
	}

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
	if (editor.clone_job)
		editor_clone_job_run_all();

	editor_select(
		editor_view_list().filter(
			function(object)
			{
				return (!object.locked);
			}
		),
		false
	);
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

	records.sort(function(a, b){return (a.index - b.index);});

	const	remove = function()
	{
		for (let i = records.length - 1; i >= 0; i--)
			workspace_object_detach(records[i].object);
	};
	const	restore = function()
	{
		for (const record of records)
			workspace_object_attach(record.object, record.parent, record.index);
	};

	if (editor.hover && targets.indexOf(editor.hover) >= 0)
		editor.hover = null;

	if (editor.hold_timer !== null)
		editor_hold_cancel();

	editor_history_push(
		{
			undo: restore,
			redo: remove,
			discard: function()
			{
				for (const record of records)
					workspace_object_release(record.object);
			}
		}
	);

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
		/*
		**	A laid-out child's copy goes right after it in the layout.
		*/

		const	list = object.parent ? object.parent.children : workspace.objects;
		const	copy = editor_clone(object, object.parent, object.flow ? list.indexOf(object) + 1 : undefined);

		if (!copy)
			continue ;

		copy.x += dx;
		copy.y += dy;
		copies.push(copy);
	}

	workspace_batch_flush();

	for (const copy of copies)
	{
		if (copy.flow)
			editor_settle(copy.parent);
	}

	const	records = [];

	for (const copy of copies)
	{
		const	list = copy.parent ? copy.parent.children : workspace.objects;

		records.push({object: copy, parent: copy.parent, index: list.indexOf(copy)});
	}

	editor_history_push(
		{
			undo: function()
			{
				for (const record of records)
					workspace_object_detach(record.object);
			},
			redo: function()
			{
				for (const record of records)
					workspace_object_attach(record.object, record.parent, record.index);
			}
		}
	);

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

		records.push(
			{
				object: object, parent: object.parent,
				index: list.indexOf(object), x: object.x, y: object.y
			}
		);
	}

	const	origin = parent ? editor_to_world(parent, 0, 0) : {x: 0, y: 0};
	const	group = workspace_object_create(
		"group",
		{
			x: bbox.x - origin.x,
			y: bbox.y - origin.y,
			width: bbox.width,
			height: bbox.height
		},
		parent,
		undefined
	);
	const	apply = function()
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
	editor_history_push(
		{
			undo: function()
			{
				for (const record of records)
				{
					workspace_object_detach(record.object);
					workspace_object_attach(record.object, record.parent, record.index);
					record.object.x = record.x;
					record.object.y = record.y;
					layout_commit(record.object);
				}

				workspace_object_detach(group);
				workspace_bake();
			},
			redo: function()
			{
				workspace_object_attach(group, parent, undefined);
				apply();
				layout_commit_tree(group);
				workspace_bake();
			}
		}
	);

	layout_commit_tree(group);
	workspace_bake();
	editor_select([group], false);
	return (group);
}

/*
**	Ungroup (Ctrl + Backspace, Ctrl + Shift + G): each selected group's
**	children are put where the group was, in its parent and at its place in
**	the stacking order, looking exactly as they did (the group's turn is
**	handed to them); children the group laid out (flex, grid) leave the
**	layout where they stand. The group itself is removed. One step in the
**	history.
*/

function
	editor_ungroup_one(record)
{
	const	group = record.group;
	const	parent = record.parent;
	let		at = record.index;

	/*
	**	Laid-out children are measured all together first: one leaving the
	**	layout lets the others close up behind it.
	*/

	const	stood = new Map();

	for (const child of record.children)
	{
		if (!child.flow)
			continue ;

		workspace_measure(child);
		stood.set(child, {x: child.x, y: child.y, width: child.width, height: child.height});
	}

	for (const child of record.children)
	{
		const	held = stood.get(child);

		if (held)
		{
			editor_unflow(child);
			child.x = held.x;
			child.y = held.y;
			child.width = Math.max(1, Math.round(held.width));
			child.height = Math.max(1, Math.round(held.height));
		}

		const	centre = editor_to_world(group, child.x + child.width / 2, child.y + child.height / 2);
		const	turn = ((child.rotation || 0) + (group.rotation || 0)) % 360;

		workspace_object_detach(child);
		workspace_object_attach(child, parent, at++);

		const	local = editor_to_local(parent, centre.x, centre.y);

		child.x = local.x - child.width / 2;
		child.y = local.y - child.height / 2;
		child.rotation = (turn + 360) % 360;
		layout_commit(child);
	}

	workspace_object_detach(group);
}

function
	editor_ungroup()
{
	const	groups = editor.selection.filter(
		function(object){return (object.type === "group" && object.children.length && !object.locked);}
	);

	if (!groups.length)
		return ;

	const	records = [];
	const	freed = [];

	for (const group of groups)
	{
		const	parent = group.parent || null;
		const	list = parent ? parent.children : workspace.objects;
		const	children = group.children.filter(function(child){return (!child.detached);});

		records.push(
			{
				group: group,
				parent: parent,
				index: list.indexOf(group),
				children: children,
				shapes: children.map(editor_capture)
			}
		);
	}

	for (const record of records)
	{
		editor_ungroup_one(record);

		for (const child of record.children)
			freed.push(child);
	}

	editor_history_push(
		{
			undo: function()
			{
				for (let r = records.length - 1; r >= 0; r--)
				{
					const	record = records[r];

					workspace_object_attach(record.group, record.parent, record.index);

					for (let i = 0; i < record.children.length; i++)
					{
						const	child = record.children[i];

						workspace_object_detach(child);
						workspace_object_attach(child, record.group, i);
						editor_restore(child, record.shapes[i]);
					}
				}

				workspace_bake();
			},
			redo: function()
			{
				for (const record of records)
					editor_ungroup_one(record);

				workspace_bake();
			}
		}
	);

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

	const	apply = function(dir)
	{
		for (const record of records)
		{
			const	list = record.list;
			const	from = list.indexOf(record.object);
			let		to = from;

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
	editor_history_push(
		{
			undo: function()
			{
				for (const record of records)
				{
					const	from = record.list.indexOf(record.object);

					record.list.splice(from, 1);
					record.list.splice(record.index, 0, record.object);
				}
			},
			redo: function(){apply(direction);}
		}
	);

	workspace_bake();
}

function
	editor_set_rotation(object, degrees)
{
	if (!object)
		return ;

	const	before = object.rotation;

	object.rotation = degrees;
	editor_history_push(
		{
			undo: function(){object.rotation = before;},
			redo: function(){object.rotation = degrees;}
		}
	);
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
	editor_history_push(
		{
			undo: function(){object.dom.innerHTML = before;},
			redo: function(){object.dom.innerHTML = html;}
		}
	);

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

	return (
		{
			x: (client_x - rect.left) / (scale || 1),
			y: (client_y - rect.top) / (scale || 1)
		}
	);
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
	editor_text_range_at(object, client_x, client_y)
{
	const	doc = object.dom.ownerDocument;
	const	point = editor_text_point(object, client_x, client_y);

	if (!point)
		return (null);

	const	x = point.x;
	const	y = point.y;
	let		range = null;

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

	if (
		range && !object.dom.contains(
		range.startContainer.nodeType === 1
		? range.startContainer
		: range.startContainer.parentNode)
	)
		range = null;

	return (range);
}

/*
**	A press on another text while one is edited starts editing that one
**	(its own press never reached it), so dragging on from there is done
**	here: the selection runs from where it was pressed to the pointer.
*/

function
	editor_text_sweep(event)
{
	const	sweep = editor.text_sweep;

	if (!sweep || !editor.editing_text || editor.editing_text.object !== sweep.object)
		return (false);

	if (!(event.buttons & 1))
	{
		editor.text_sweep = null;
		return (false);
	}

	const	range = editor_text_range_at(sweep.object, event.clientX, event.clientY);
	const	selection = sweep.object.dom.ownerDocument.getSelection();

	if (range && selection && selection.setBaseAndExtent)
		selection.setBaseAndExtent(sweep.node, sweep.offset, range.startContainer, range.startOffset);

	return (true);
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
	let		range = null;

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

	if (
		range && !object.dom.contains(
		range.startContainer.nodeType === 1
		? range.startContainer
		: range.startContainer.parentNode)
	)
		range = null;

	if (!range)
	{
		const	anchor = selection.anchorNode;

		if (
			keep && anchor && object.dom.contains(
			anchor.nodeType === 1 ? anchor : anchor.parentNode)
		)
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

	const	locking = !targets.every(
		function(object)
		{
			return (object.locked);
		}
	);

	const	apply = function(state)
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

	editor_history_push(
		{
			undo: function(){apply(!locking);},
			redo: function(){apply(locking);}
		}
	);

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

	editor.media_wheel = function(event)
	{
		if (!event.ctrlKey && !event.metaKey)
			return ;

		event.preventDefault();

		const	rect = object.dom.getBoundingClientRect();
		const	width = object.dom.offsetWidth || 1;
		const	ratio = (rect.width / width) || 1;

		/*
		**	The same gliding zoom as the canvas wheel (workspace_wheel).
		*/

		workspace_zoom_glide(
			rect.left + event.clientX * ratio,
			rect.top + event.clientY * ratio,
			Math.exp(-event.deltaY * SETTINGS.zoom_speed)
		);
	};

	doc.addEventListener(
		"wheel",
		editor.media_wheel,
		{capture: true, passive: false}
	);
	return (true);
}

function
	editor_media_keys_bind(object)
{
	const	doc = editor_media_doc(object);

	if (!doc)
		return (false);

	editor.media_keys = function(event)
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
		{
			if (event.key === "Escape")
				editor_media_escape_up();

			return ;
		}

		const	command = event.ctrlKey || event.metaKey;

		if (event.key === "Escape")
		{
			editor_media_escape_down(event);
			return ;
		}

		if (
			(command && event.key.toLowerCase() === "z") ||
			(command && event.key.toLowerCase() === "y")
		)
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

/*
**	Leaving a focused page with the keyboard.
**
**	Inside the page, Escape belongs to the page: a tap goes through to it,
**	and only holding it for media_escape_hold ms leaves focus (like leaving
**	full screen), with a readout counting it down. Pressed with the focus on
**	the editor itself, Escape leaves at once (editor_key_down).
**
**	A PDF or another site's page takes every key for itself once clicked
**	into, so for those there is also the edge of the canvas: clicking it
**	always leaves focus (editor_media_edges).
*/

const	MEDIA_EXIT = {timer: null, hint: null, edges: null};

function
	editor_media_hint()
{
	if (!MEDIA_EXIT.hint)
	{
		const	hint = document.createElement("div");

		hint.className = "media_exit_hint";
		hint.innerHTML = "<span>Hold Esc to leave focus</span><i></i>";
		workspace.viewport.appendChild(hint);
		MEDIA_EXIT.hint = hint;
	}

	return (MEDIA_EXIT.hint);
}

function
	editor_media_escape_down(event)
{
	if (!editor.media || event.repeat || MEDIA_EXIT.timer !== null)
		return ;

	const	hint = editor_media_hint();

	hint.style.setProperty("--hold", SETTINGS.media_escape_hold + "ms");
	hint.classList.remove("is_holding");
	void(hint.offsetWidth);
	hint.classList.add("is_shown", "is_holding");

	MEDIA_EXIT.timer = setTimeout(
		function()
		{
			MEDIA_EXIT.timer = null;
			hint.classList.remove("is_shown", "is_holding");
			editor_media_end();
			editor_sync_media_focus();
		},
		SETTINGS.media_escape_hold
	);
}

function
	editor_media_escape_up()
{
	if (MEDIA_EXIT.timer !== null)
	{
		clearTimeout(MEDIA_EXIT.timer);
		MEDIA_EXIT.timer = null;
	}

	if (MEDIA_EXIT.hint)
		MEDIA_EXIT.hint.classList.remove("is_shown", "is_holding");
}

/*
**	The edge of the canvas while a page or PDF is focused: four thin strips
**	above everything, unseen until the pointer is on one; a press there
**	leaves focus.
*/

function
	editor_media_edges(on)
{
	if (!MEDIA_EXIT.edges)
	{
		MEDIA_EXIT.edges = [];

		for (const side of ["top", "right", "bottom", "left"])
		{
			const	edge = document.createElement("div");

			edge.className = "media_edge media_edge_" + side;
			edge.addEventListener(
				"pointerdown",
				function(event)
				{
					event.preventDefault();
					event.stopPropagation();
					editor_media_end();
					editor_sync_media_focus();
				}
			);
			workspace.viewport.appendChild(edge);

			if (typeof(workspace_wheel_bind) === "function")
				workspace_wheel_bind(edge);

			MEDIA_EXIT.edges.push(edge);
		}
	}

	for (const edge of MEDIA_EXIT.edges)
		edge.classList.toggle("is_on", !!on);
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
	catch (error) {}

	try
	{
		window.focus();

		if (
			document.activeElement && document.activeElement.blur &&
			document.activeElement !== document.body
		)
			document.activeElement.blur();
	}
	catch (error) {}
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

	if (typeof(workspace_shield_sync) === "function")
	{
		workspace_shield_sync();

		if (object.dom.ownerDocument === document)
			workspace_wheel_bind(object.dom);
	}

	editor_media_wheel_bind(object);
	editor_media_keys_bind(object);
	editor_media_edges(object.type === "page" || object.type === "pdf");
	editor_sync_media_focus();
	editor_notify();
	return (true);
}

function
	editor_media_end()
{
	/*
	**	The drawn cursor comes back (it gives way to the system one over
	**	the media object while it is in use, cursors.js).
	*/

	if (typeof(cursor_suspend) === "function")
		cursor_suspend(false);

	if (!editor.media)
		return ;

	const	object = editor.media;

	editor_media_wheel_free(object);
	editor_media_keys_free(object);
	editor_media_escape_up();
	editor_media_edges(false);
	editor_media_shield(false);
	editor_media_release_focus(object);

	if (object.type === "video")
		object.dom.controls = false;

	object.dom.style.pointerEvents = "";
	object.dom.classList.remove("is_media");
	editor.media = null;
	editor_pages_lock();

	if (typeof(workspace_shield_sync) === "function")
	{
		workspace_wheel_bind(object.dom, false);
		workspace_shield_sync();
	}

	editor_notify();
}

function
	editor_text_fit(object)
{
	if (!object || object.type !== "text" || !object.dom || object.fixed_size)
		return (false);

	const	node = object.dom;
	const	scale = workspace.baked_zoom || 1;
	const	held = node.style.height;
	const	was_width = object.width;
	const	was_height = object.height;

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
	let		changed = false;

	if (height !== object.height)
	{
		object.height = height;
		changed = true;
	}

	/*
	**	One that hugs its text (editor_text_hug) follows it both ways.
	*/

	const	hugging = !!object.css && typeof(object.css.width) === "string" && /content/.test(object.css.width);
	const	hugged = node.offsetWidth / scale;

	if (hugging && hugged > 0 && Math.abs(hugged - object.width) > 0.5)
	{
		object.width = hugged;
		changed = true;
	}
	else if (!hugging && width > object.width)
	{
		object.width = width;
		changed = true;
	}

	if (!changed)
		return (false);

	if (!object.flow && (object.rotation || object.flip_x || object.flip_y))
		editor_keep_corner(object, was_width, was_height);

	layout_commit(object);
	workspace_bake_subtree(object);
	workspace_update();
	return (true);
}

/*
**	An object turned (or flipped) that grows on its own (a text taking more
**	lines) keeps its own top left corner where it was. Objects turn about
**	their middle, which moves as they grow, so without this a turned text
**	slid along with every new line.
*/

function
	editor_keep_corner(object, width, height)
{
	const	radians = (object.rotation || 0) * Math.PI / 180;
	const	c = Math.cos(radians);
	const	s = Math.sin(radians);
	const	fx = object.flip_x ? -1 : 1;
	const	fy = object.flip_y ? -1 : 1;
	const	corner = function(w, h)
	{
		const	vx = -w / 2 * fx;
		const	vy = -h / 2 * fy;

		return ({x: w / 2 + vx * c - vy * s, y: h / 2 + vx * s + vy * c});
	};
	const	before = corner(width, height);
	const	after = corner(object.width, object.height);

	object.x += before.x - after.x;
	object.y += before.y - after.y;
}

/*
**	The caret of the text being edited, in world units: {left, top, right,
**	bottom}, or null. It is where the selection's focus is (the end that
**	moves), read from the text itself; an empty line has no box of its own,
**	so the element it sits in stands in for it.
**
**	Inside a page the box is in the page's own pixels and is carried to the
**	world through the page's model (its place and scroll), not through the
**	screen, which can lag a frame behind a moving camera.
*/

function
	editor_text_caret_world()
{
	const	info = editor.editing_text;

	if (!info)
		return (null);

	const	doc = info.doc;
	const	selection = doc.getSelection ? doc.getSelection() : null;

	if (!selection || !selection.rangeCount || !selection.focusNode)
		return (null);

	if (!info.object.dom.contains(selection.focusNode))
		return (null);

	let		box = null;

	try
	{
		const	range = doc.createRange();

		range.setStart(selection.focusNode, selection.focusOffset);
		range.collapse(true);

		const	rects = range.getClientRects();

		box = rects.length ? rects[0] : range.getBoundingClientRect();
	}
	catch (error)
	{
		box = null;
	}

	if (!box || (!box.width && !box.height && !box.left && !box.top))
	{
		let		node = selection.focusNode;

		if (node.nodeType === 1 && node.childNodes[selection.focusOffset])
			node = node.childNodes[selection.focusOffset];

		while (node && node.nodeType !== 1)
			node = node.parentNode;

		if (!node || !node.getBoundingClientRect)
			return (null);

		const	whole = node.getBoundingClientRect();

		box = {left: whole.left, top: whole.top, right: whole.left + 1, bottom: whole.top + (whole.height || 16)};
	}

	return (editor_text_box_world(info, box));
}

/*
**	A box read from the edited text's document (client coordinates there)
**	in world units. Inside a page it is carried through the page's model,
**	not the screen, which can lag a frame behind a moving camera.
*/

function
	editor_text_box_world(info, box)
{
	const	doc = info.doc;
	const	right = Math.max(box.right, box.left + 1);
	const	bottom = Math.max(box.bottom, box.top + 1);

	if (doc === document)
	{
		const	a = workspace_screen_to_world(box.left, box.top);
		const	b = workspace_screen_to_world(right, bottom);

		return (
			{
				left: Math.min(a.x, b.x), top: Math.min(a.y, b.y),
				right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y)
			}
		);
	}

	const	page = editor_page_chain(info.object)[0];

	if (!page)
		return (null);

	const	scroll = editor_page_scroll(page);
	const	a = editor_to_world(page, box.left + scroll.x, box.top + scroll.y);
	const	b = editor_to_world(page, right + scroll.x, bottom + scroll.y);

	return (
		{
			left: Math.min(a.x, b.x), top: Math.min(a.y, b.y),
			right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y)
		}
	);
}

/*
**	The selected characters' box in world units, or null when nothing is
**	selected (just a caret).
*/

function
	editor_text_selection_world()
{
	const	info = editor.editing_text;
	const	selection = info && info.doc.getSelection ? info.doc.getSelection() : null;

	if (!selection || !selection.rangeCount || selection.isCollapsed)
		return (null);

	const	box = selection.getRangeAt(0).getBoundingClientRect();

	if (!box || (!box.width && !box.height))
		return (null);

	return (editor_text_box_world(info, box));
}

/*
**	Zooms by factor (glided) so that a world point ends up in the middle of
**	the view: zooming about the screen point p moves a point at s to
**	p + (s - p) * factor, so p is chosen to land it in the middle.
*/

function
	editor_camera_zoom_on(world_x, world_y, factor)
{
	const	rect = workspace_viewport_rect();
	const	s = workspace_world_to_screen(world_x, world_y);
	const	mx = rect.width / 2;
	const	my = rect.height / 2;

	if (Math.abs(1 - factor) < 1e-3)
		return ;

	const	px = (mx - factor * s.x) / (1 - factor);
	const	py = (my - factor * s.y) / (1 - factor);

	workspace_zoom_glide(rect.left + px, rect.top + py, factor);
}

/*
**	Too close to read: when fewer than text_view_lines lines of the edited
**	text's own font would fit on the screen, the camera glides out until
**	they do, the caret in the middle. Never zooms in.
*/

function
	editor_text_fit_lines()
{
	const	info = editor.editing_text;

	if (!info || typeof(workspace_zoom_glide) !== "function")
		return (false);

	const	view = info.doc.defaultView;
	const	style = view ? view.getComputedStyle(info.object.dom) : null;

	if (!style)
		return (false);

	let		line = parseFloat(style.lineHeight);

	if (!(line > 0))
		line = (parseFloat(style.fontSize) || 16) * 1.2;

	const	zoom = workspace.camera.zoom || 1;
	const	room = workspace_viewport_rect().height * 0.8;
	const	need = line * SETTINGS.text_view_lines * zoom;

	if (need <= room)
		return (false);

	const	caret = editor_text_caret_world();
	const	box = editor_rect(info.object);
	const	cx = caret ? (caret.left + caret.right) / 2 : box.x + box.width / 2;
	const	cy = caret ? (caret.top + caret.bottom) / 2 : box.y + box.height / 2;

	editor_camera_zoom_on(cx, cy, room / need);
	return (true);
}

/*
**	A selection too big for the screen (Ctrl + A from up close): the camera
**	glides out until it fits, centred on it. Never zooms in.
*/

function
	editor_text_fit_selection()
{
	const	world = editor_text_selection_world();

	if (!world || typeof(workspace_zoom_glide) !== "function")
		return (false);

	const	zoom = workspace.camera.zoom || 1;
	const	rect = workspace_viewport_rect();
	const	w = (world.right - world.left) * zoom;
	const	h = (world.bottom - world.top) * zoom;
	const	factor = Math.min(1, rect.width * 0.85 / Math.max(1, w), rect.height * 0.85 / Math.max(1, h));

	if (factor >= 0.999)
		return (false);

	editor_camera_zoom_on((world.left + world.right) / 2, (world.top + world.bottom) / 2, factor);
	return (true);
}

/*
**	The same on the screen, inside the viewport (0, 0 at its corner), for
**	the camera as it is now.
*/

function
	editor_text_caret_screen()
{
	const	world = editor_text_caret_world();

	if (!world)
		return (null);

	const	a = workspace_world_to_screen(world.left, world.top);
	const	b = workspace_world_to_screen(world.right, world.bottom);

	return (
		{
			left: Math.min(a.x, b.x), top: Math.min(a.y, b.y),
			right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y)
		}
	);
}

/*
**	Keeps the caret on the screen while typing: when it is past an edge
**	(or within text_follow_margin of it), the camera glides just enough to
**	bring it back in; when it is far off (the view was moved away), the
**	camera glides to centre it. Typing always follows; a caret moved by the
**	keys or a drag follows too, but merely moving the view does not move
**	the caret, so the view stays where it was put until the next keystroke.
*/

function
	editor_text_follow(now)
{
	const	info = editor.editing_text;

	if (!info || typeof(workspace_pan_to) !== "function")
		return ;

	if (info.follow)
		return ;

	const	run = function()
	{
		info.follow = 0;

		if (editor.editing_text !== info)
			return ;

		/*
		**	A zoom glide (to fit the lines or a selection) puts things in
		**	view itself; a selection too big for the screen starts one.
		*/

		if (
			workspace.zoom_goal || editor_text_fit_selection() ||
			(typeof(textedit_fit_carets) === "function" && textedit_fit_carets())
		)
			return ;

		const	caret = (
			(typeof(textedit_follow_box) === "function" && textedit_follow_box()) ||
			editor_text_caret_screen()
		);

		if (!caret)
			return ;

		const	rect = workspace_viewport_rect();
		const	view = {left: 0, top: 0, right: rect.width, bottom: rect.height, width: rect.width, height: rect.height};
		const	margin_x = Math.min(SETTINGS.text_follow_margin, view.width / 4);
		const	margin_y = Math.min(SETTINGS.text_follow_margin, view.height / 4);
		let		dx = 0;
		let		dy = 0;

		if (caret.left < view.left + margin_x)
			dx = caret.left - (view.left + margin_x);
		else if (caret.right > view.right - margin_x)
			dx = caret.right - (view.right - margin_x);

		if (caret.top < view.top + margin_y)
			dy = caret.top - (view.top + margin_y);
		else if (caret.bottom > view.bottom - margin_y)
			dy = caret.bottom - (view.bottom - margin_y);

		if (!dx && !dy)
			return ;

		if (Math.abs(dx) > view.width / 2 || Math.abs(dy) > view.height / 2)
		{
			dx = (caret.left + caret.right) / 2 - (view.left + view.width / 2);
			dy = (caret.top + caret.bottom) / 2 - (view.top + view.height / 2);
		}

		/*
		**	Measured against where the camera is now (mid-glide too), so a
		**	quick run of keystrokes keeps retargeting the same place.
		*/

		const	zoom = workspace.camera.zoom || 1;

		workspace_pan_to(workspace.camera.x + dx / zoom, workspace.camera.y + dy / zoom);
	};

	/*
	**	After typing, the text is laid out already; a caret move is read on
	**	the next frame, once the selection has settled (one read per frame).
	*/

	if (now)
		run();
	else if (typeof(requestAnimationFrame) === "function")
		info.follow = requestAnimationFrame(run);
	else
		run();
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
		on_input: null,
		on_caret: null,
		follow: 0,
		caret_node: null,
		caret_offset: -1,
		anchor_node: null,
		anchor_offset: -1
	};
	editor.editing_text.on_input = function()
	{
		editor_text_fit(object);
		editor_notify();
		editor_text_follow(true);
	};
	editor.editing_text.on_caret = function()
	{
		/*
		**	Only a caret that really moved in the text counts: inside a page
		**	the browser also reports a selection change when the view moves.
		*/

		const	info = editor.editing_text;
		const	selection = info && info.doc.getSelection ? info.doc.getSelection() : null;

		if (!info || !selection)
			return ;

		if (
			selection.focusNode === info.caret_node &&
			selection.focusOffset === info.caret_offset &&
			selection.anchorNode === info.anchor_node &&
			selection.anchorOffset === info.anchor_offset
		)
			return ;

		info.caret_node = selection.focusNode;
		info.caret_offset = selection.focusOffset;
		info.anchor_node = selection.anchorNode;
		info.anchor_offset = selection.anchorOffset;
		editor_text_follow(false);
	};

	/*
	**	Selected text dragged out of the edit is dropped as a copy of this
	**	text object (its styles kept), holding what was dragged, formatting
	**	and all (see editor_drop).
	*/

	editor.editing_text.on_drag = function()
	{
		const	selection = doc.getSelection ? doc.getSelection() : null;
		let		html = "";

		if (selection && selection.rangeCount && !selection.isCollapsed)
		{
			const	holder = doc.createElement("div");

			holder.appendChild(selection.getRangeAt(0).cloneContents());
			html = holder.innerHTML;
		}

		editor.text_drag = html ? {object: object, html: html, text: selection.toString()} : null;
	};
	editor.editing_text.on_drag_end = function()
	{
		setTimeout(function(){editor.text_drag = null;}, 0);
	};

	object.dom.addEventListener("dragstart", editor.editing_text.on_drag);
	object.dom.addEventListener("dragend", editor.editing_text.on_drag_end);
	object.dom.addEventListener("input", editor.editing_text.on_input);
	doc.addEventListener("selectionchange", editor.editing_text.on_caret);

	/*
	**	The text takes the pointer itself from here on (the shield goes
	**	behind, script.js), so the wheel is heard on it too.
	*/

	if (typeof(workspace_shield_sync) === "function")
	{
		workspace_shield_sync();

		if (doc === document)
			workspace_wheel_bind(object.dom);
	}

	for (const page of editor_page_chain(object))
		page.dom.style.pointerEvents = "auto";

	/*
	**	The I-beam over the text being edited stands with it (style.css
	**	reads it from --vu_text_cursor).
	*/

	if (typeof(cursor_css) === "function")
		workspace.viewport.style.setProperty("--vu_text_cursor", cursor_css("text", editor_world_angle(object) + 90, "text"));

	/*
	**	Inside a page the editor's own rules for the text being edited (no
	**	focus ring, the blue caret) are not there: they are added once.
	*/

	if (doc !== document && doc.head && !doc.getElementById("vu_edit_style"))
	{
		const	style = doc.createElement("style");

		style.id = "vu_edit_style";
		style.textContent = (
			".is_editing{outline:none !important;caret-color:#089BF7;cursor:text;" +
			"user-select:text;-webkit-user-select:text;pointer-events:auto}" +
			".is_editing::selection,.is_editing ::selection{background:#089BF747}" +
			"[data-vu-carets]{caret-color:transparent !important}::highlight(vu_multi){background-color:#089BF747}"
		);
		doc.head.appendChild(style);
	}

	if (typeof(textedit_start) === "function")
		textedit_start(editor.editing_text);

	object.dom.contentEditable = "true";
	object.dom.classList.add("is_editing");
	editor_text_focus(object, client_x, client_y, false);

	if (typeof(requestAnimationFrame) === "function")
	{
		requestAnimationFrame(
			function()
			{
				/*
				**	Not after a press of its own in the meantime (the second
				**	click of a double click), which this would undo.
				*/

				if (editor.editing_text && editor.editing_text.object === object)
				{
					if (!(editor.editing_text.te && editor.editing_text.te.pressed))
						editor_text_focus(object, client_x, client_y, false);

					editor_text_fit_lines();
				}
			}
		);
	}
	else
		editor_text_fit_lines();

	if (doc !== document)
	{
		editor.editing_text.on_down = function(event)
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
	const	mark = editor.history_index;

	if (typeof(textedit_end) === "function")
		textedit_end(info);

	const	after = object.dom.innerHTML;

	if (info.on_input)
		object.dom.removeEventListener("input", info.on_input);

	if (info.on_drag)
	{
		object.dom.removeEventListener("dragstart", info.on_drag);
		object.dom.removeEventListener("dragend", info.on_drag_end);
	}

	if (typeof(workspace_wheel_bind) === "function")
		workspace_wheel_bind(object.dom, false);

	if (info.on_caret)
		info.doc.removeEventListener("selectionchange", info.on_caret);

	if (info.follow && typeof(cancelAnimationFrame) === "function")
		cancelAnimationFrame(info.follow);

	object.dom.contentEditable = "false";
	object.dom.classList.remove("is_editing");
	workspace.viewport.style.removeProperty("--vu_text_cursor");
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

	if (typeof(workspace_shield_sync) === "function")
		workspace_shield_sync();

	if (after !== info.before)
	{
		editor_history_push(
			{
				undo: function(){object.dom.innerHTML = info.before;},
				redo: function(){object.dom.innerHTML = after;}
			}
		);
	}

	if (typeof(tools_text_done) === "function")
		tools_text_done(object);

	/*
	**	A text left with nothing in it is taken away, the emptying and the
	**	removal one step back.
	*/

	if (!object.detached && editor_attached(object) && !object.dom.textContent.length)
	{
		editor_delete([object]);

		const	steps = editor.history.splice(mark + 1, editor.history_index - mark);

		editor.history_index = mark;
		editor_history_push(
			{
				undo: function(){for (let i = steps.length - 1; i >= 0; i--) steps[i].undo();},
				redo: function(){for (const step of steps) step.redo();},
				discard: function(){for (const step of steps) if (step.discard) step.discard();}
			}
		);
	}

	editor_notify();
}

function
	editor_needs_flat_highlight(object)
{
	if (Math.abs(editor_world_angle(object)) > 0.001)
		return (true);

	const	corners = object.radius_corners || editor_radius_read(object);

	if (corners)
	{
		for (const name in corners)
		{
			if (corners[name] > 0)
				return (true);
		}
	}

	return (!!object.radius && object.radius > 0);
}

function
	editor_measure_target()
{
	if (!editor.selection.length)
		return (null);

	if (
		editor.mode === "move" && editor.clone_sources &&
		editor.clone_sources.length
	)
		return (editor.clone_sources);

	if (
		editor.alt && editor.hover &&
		editor.selection.indexOf(editor.hover) < 0
	)
		return ([editor.hover]);

	return (null);
}

function
	editor_measures()
{
	const	target = editor_measure_target();

	if (!target)
		return ([]);

	const	a = editor.fast ? editor_fast_box() : editor_aabb(editor.selection);
	const	b = (
		editor.fast
		? (editor.fast.target_box || (editor.fast.target_box = editor_aabb(target)))
		: editor_aabb(target)
	);
	const	a2x = a.x + a.width;
	const	a2y = a.y + a.height;
	const	b2x = b.x + b.width;
	const	b2y = b.y + b.height;
	const	overlap_x = a.x < b2x && b.x < a2x;
	const	overlap_y = a.y < b2y && b.y < a2y;
	const	out = [];
	const	push = function(x1, y1, x2, y2)
	{
		const	value = Math.round(Math.hypot(x2 - x1, y2 - y1));

		if (value <= 0)
			return ;

		out.push({x1: x1, y1: y1, x2: x2, y2: y2, value: value});
	};

	const	guide = function(x1, y1, x2, y2)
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

	const	anchor_x = a.x + a.width / 2;
	const	anchor_y = a.y + a.height / 2;
	const	edge_x = b.x >= a2x ? b.x : (b2x <= a.x ? b2x : null);
	const	edge_y = b.y >= a2y ? b.y : (b2y <= a.y ? b2y : null);

	if (!overlap_x)
	{
		const	y = overlap_y ? (Math.max(a.y, b.y) + Math.min(a2y, b2y)) / 2 : anchor_y;

		if (b.x >= a2x)
			push(a2x, y, b.x, y);
		else
			push(b2x, y, a.x, y);

		if (!overlap_y && edge_x !== null && edge_y !== null)
			guide(edge_x, edge_y, edge_x, y);
	}

	if (!overlap_y)
	{
		const	x = overlap_x ? (Math.max(a.x, b.x) + Math.min(a2x, b2x)) / 2 : anchor_x;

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
	{
		rects.push(
			{
				name: name,
				x: points[name].x - size / 2,
				y: points[name].y - size / 2,
				width: size,
				height: size,
				cx: points[name].x,
				cy: points[name].y
			}
		);
	}

	return (rects);
}

function
	editor_frame_axes(frame)
{
	const	origin = workspace_world_to_screen(frame.corners[0].x, frame.corners[0].y);
	const	across = workspace_world_to_screen(frame.corners[1].x, frame.corners[1].y);
	const	down = workspace_world_to_screen(frame.corners[3].x, frame.corners[3].y);
	const	width = Math.hypot(across.x - origin.x, across.y - origin.y);
	const	height = Math.hypot(down.x - origin.x, down.y - origin.y);

	return (
		{
			origin: origin,
			width: width,
			height: height,
			ux: width
			? {x: (across.x - origin.x) / width, y: (across.y - origin.y) / width}
			: {x: 1, y: 0},
			uy: height
			? {x: (down.x - origin.x) / height, y: (down.y - origin.y) / height}
			: {x: 0, y: 1}
		}
	);
}

function
	editor_frame_local(frame, client_x, client_y)
{
	const	rect = workspace_viewport_rect();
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

function
	editor_radius_step_limit(axes)
{
	return (Math.min(axes.width, axes.height) / 2 - SETTINGS.handle_size);
}

function
	editor_radius_step(value, axes, zoom)
{
	return (
		Math.min(
			Math.max(SETTINGS.radius_inset, value * zoom),
			editor_radius_step_limit(axes)
		)
	);
}

function
	editor_radius_zones(frame)
{
	if (!frame)
		return ([]);

	const	axes = editor_frame_axes(frame);
	const	zoom = workspace.camera.zoom;
	const	corners = frame.single ? (frame.object.radius_corners || editor_radius_read(frame.object)) : null;
	const	radius = frame.single && frame.object.radius ? frame.object.radius : 0;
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

		out.push(
			{
				name: name,
				cx: axes.origin.x + axes.ux.x * sx + axes.uy.x * sy,
				cy: axes.origin.y + axes.ux.y * sx + axes.uy.y * sy,
				radius: SETTINGS.radius_size,
				value: value,
				step: step,
				label_dx: axes.ux.x * flip_x - axes.uy.x,
				label_dy: axes.ux.y * flip_x - axes.uy.y
			}
		);
	}

	/*
	**	A dot that would sit on the pivot point moves off it, inwards (from
	**	the pivot towards the middle of the frame, away from the corner the
	**	pivot was taken to); the pivot is pressed first, so a dot under it
	**	would be out of reach.
	*/

	if (typeof(pivot_shown) === "function" && pivot_shown())
	{
		const	pivot = pivot_screen();
		const	reach = (pivot ? PIVOT.size / 2 + SETTINGS.radius_size + 3 : 0);

		for (const zone of out)
		{
			if (!pivot || Math.hypot(zone.cx - pivot.x, zone.cy - pivot.y) >= reach)
				continue ;

			const	mx = axes.origin.x + axes.ux.x * axes.width / 2 + axes.uy.x * axes.height / 2;
			const	my = axes.origin.y + axes.ux.y * axes.width / 2 + axes.uy.y * axes.height / 2;
			let		dx = mx - pivot.x;
			let		dy = my - pivot.y;

			/*
			**	A pivot in the very middle: out of the way from the dot's
			**	side instead.
			*/

			if (Math.hypot(dx, dy) < 0.5)
			{
				dx = zone.cx - pivot.x;
				dy = zone.cy - pivot.y;
			}

			const	length = Math.hypot(dx, dy) || 1;

			zone.cx = pivot.x + dx / length * reach;
			zone.cy = pivot.y + dy / length * reach;
		}
	}

	return (out);
}

const	SPACE_ART = {
	normal: {
		"default": {width: 4, height: 10, view: "0 0 4 10",
			path: "M0 2.0C0 0.8954 0.8954 0 2.0 0L2.0 0C3.1046 0 4.0 0.8954 4.0 2.0L4.0 8.0C4.0 9.1046 3.1046 10.0 2.0 10.0L2.0 10.0C0.8954 10.0 0 9.1046 0 8.0Z"},
		"0": {width: 4, height: 11, view: "0 0 4 11",
			path: "M4 8.12451C4 9.22908 3.10456 10.1245 2 10.1245C0.895425 10.1245 -5.23915e-06 9.22908 -5.23167e-06 8.12451L-5.18734e-06 1.57846C-5.18143e-06 0.706701 0.706695 3.459e-08 1.57845 -4.16216e-08C2.1204 -8.89997e-08 2.59314 0.367999 2.72611 0.893376L3.69431 4.71878C3.89732 5.52085 4 6.34502 4 7.17239L4 8.12451Z"},
		"1": {width: 4, height: 10, view: "0 0 4 10",
			path: "M4 8C4 9.10457 3.10457 10 2 10C0.895431 10 1.66022e-08 9.10457 3.70821e-08 8L1.38769e-07 2.51556C1.57782e-07 1.4901 1.35947 1.12908 1.86824 2.01943L3.73649 5.28885C3.90917 5.59105 4 5.93308 4 6.28113L4 8Z"},
		"2": {width: 4, height: 10, view: "0 0 4 10",
			path: "M4 8.00206C4 9.10663 3.10457 10.0021 2 10.0021C0.895431 10.0021 6.36984e-07 9.10663 5.4042e-07 8.00206L1.83125e-07 3.91509C1.05229e-07 3.02406 1.0774 2.57795 1.70729 3.20817L3.41458 4.91634C3.78943 5.29138 4 5.79993 4 6.33019L4 8.00206Z"},
		"3": {width: 4, height: 10, view: "0 0 4 10",
			path: "M4 8C4 9.10457 3.10457 10 2 10C0.895431 10 -7.8281e-08 9.10457 -1.74846e-07 8L-5.06723e-07 4.20377C-5.81833e-07 3.34461 1.01192 2.88543 1.6585 3.45119L3.31701 4.90238C3.75104 5.28216 4 5.83081 4 6.40754L4 8Z"},
		"4": {width: 4, height: 10, view: "0 0 4 10",
			path: "M4 7.99922C4 9.10379 3.10457 9.99922 2 9.99922C0.89543 9.99922 -4.12761e-07 9.10379 -3.33741e-07 7.99922L-6.93833e-08 4.30395C-1.31981e-08 3.51858 0.863827 3.03972 1.52988 3.45588L3.05976 4.41175C3.64466 4.7772 4 5.41822 4 6.1079L4 7.99922Z"},
		"5": {width: 4, height: 10, view: "0 0 4 10",
			path: "M4 8C4 9.10457 3.10457 10 2 10C0.89543 10 4.37117e-08 9.10457 9.76328e-08 8L2.62728e-07 4.61803C2.99017e-07 3.87465 0.782313 3.39116 1.44721 3.72361L2.89443 4.44721C3.572 4.786 4 5.47852 4 6.23607L4 8Z"},
		"6": {width: 4, height: 10, view: "0 0 4 10",
			path: "M4 8C4 9.10457 3.10457 10 2 10C0.895431 10 -4.599e-08 9.10457 -1.02721e-07 8L-2.66463e-07 4.81193C-3.02042e-07 4.1192 0.687289 3.63631 1.339 3.87115L2.678 4.35364C3.47122 4.63946 4 5.39206 4 6.23521L4 8Z"},
		"7": {width: 4, height: 10, view: "0 0 4 10",
			path: "M4 8C4 9.10457 3.10457 10 2 10C0.895431 10 -9.9651e-09 9.10457 -2.22577e-08 8L-5.69487e-08 4.88278C-6.36427e-08 4.28128 0.527181 3.8159 1.12403 3.8905L2.68605 4.08576C3.43669 4.17959 4 4.81769 4 5.57417L4 8Z"},
		"8": {width: 4, height: 10, view: "0 0 4 10",
			path: "M4 8C4 9.10457 3.10457 10 2 10C0.895431 10 -8.39156e-09 9.10457 -1.87431e-08 8L-4.73787e-08 4.9444C-5.27468e-08 4.37159 0.480221 3.91584 1.05225 3.94577L2.81531 4.03802C3.47938 4.07276 4 4.62133 4 5.28631L4 8Z"},
		"9": {width: 4, height: 10, view: "0 0 4 10",
			path: "M1.27148e-07 8C5.6926e-08 9.10457 0.89543 10 2 10C3.10457 10 4 9.10457 4 8L4 5C4 4.44772 3.55228 4 3 4L1 4C0.447715 4 3.5298e-07 4.44771 3.17869e-07 5L1.27148e-07 8Z"}
	},
	half: {
		"default": {width: 3, height: 10, view: "0 0 3 10",
			path: "M3 1C3 0.447716 2.55228 -3.91405e-08 2 -8.74228e-08V-8.74228e-08C0.895431 -1.83987e-07 -7.8281e-08 0.89543 -1.74846e-07 2L-6.99382e-07 8C-7.95947e-07 9.10457 0.89543 10 2 10V10C2.55228 10 3 9.55228 3 9L3 1Z"},
		"L0": {width: 3, height: 10, view: "0 0 3 10",
			path: "M3 1.00271C3 0.448959 2.55109 5.35645e-05 1.99734 5.35656e-05C1.70215 5.35662e-05 1.44191 0.193679 1.35709 0.476419L0.0843468 4.71889C0.0284147 4.90533 -6.74751e-07 5.09894 -6.73205e-07 5.29359L-6.51703e-07 8.00005C-6.42928e-07 9.10462 0.89543 10.0001 2 10.0001C2.55228 10.0001 3 9.55234 3 9.00005L3 6.00005L3 1.00271Z"},
		"L1": {width: 3, height: 10, view: "0 0 3 10",
			path: "M0.167107 4.74872C0.058132 4.91272 -4.03884e-07 5.10524 -4.21098e-07 5.30215L-6.56959e-07 8.00009C-7.53524e-07 9.10466 0.89543 10.0001 2 10.0001C2.55228 10.0001 3 9.55237 3 9.00009L3 3.7972C3 2.80701 1.71511 2.41904 1.16711 3.24377L0.167107 4.74872Z"},
		"L2": {width: 3, height: 10, view: "0 0 3 10",
			path: "M0.357579 4.70045C0.130922 4.89045 -2.34791e-07 5.17104 -2.60647e-07 5.4668L-4.82114e-07 8.00009C-5.78678e-07 9.10466 0.89543 10.0001 2 10.0001C2.55228 10.0001 3 9.55237 3 9.00009L3 4.62852C3 3.77932 2.00837 3.31662 1.35758 3.86217L0.357579 4.70045Z"},
		"L3": {width: 3, height: 10, view: "0 0 3 10",
			path: "M0.357579 4.70045C0.130922 4.89045 -2.34791e-07 5.17104 -2.60647e-07 5.4668L-4.82114e-07 8.00009C-5.78678e-07 9.10466 0.89543 10.0001 2 10.0001C2.55228 10.0001 3 9.55237 3 9.00009L3 4.62852C3 3.77932 2.00837 3.31662 1.35758 3.86217L0.357579 4.70045Z"},
		"L4": {width: 3, height: 10, view: "0 0 3 10",
			path: "M0.398279 4.70029C0.147485 4.88923 -2.13728e-07 5.185 -2.41179e-07 5.499L-4.59843e-07 8.00022C-5.56407e-07 9.10479 0.89543 10.0002 2 10.0002C2.55228 10.0002 3 9.55251 3 9.00023L3 4.74563C3 3.92059 2.05724 3.45048 1.39828 3.94692L0.398279 4.70029Z"},
		"L5": {width: 3, height: 10, view: "0 0 3 10",
			path: "M0.493962 4.53171C0.187968 4.71123 -1.72916e-07 5.03945 -2.03931e-07 5.39422L-4.3174e-07 8.00005C-5.28305e-07 9.10462 0.89543 10.0001 2 10.0001C2.55228 10.0001 3 9.55234 3 9.00005L3 4.80752C3 4.03461 2.1606 3.55388 1.49396 3.945L0.493962 4.53171Z"},
		"L6": {width: 3, height: 10, view: "0 0 3 10",
			path: "M0.717055 4.2887C0.291862 4.41414 -1.03972e-07 4.80453 -1.42727e-07 5.24784L-3.83339e-07 8.00012C-4.79903e-07 9.10469 0.89543 10.0001 2 10.0001C2.55228 10.0001 3 9.5524 3 9.00012L3 4.95284C3 4.28489 2.35771 3.80471 1.71705 3.9937L0.717055 4.2887Z"},
		"L7": {width: 3, height: 10, view: "0 0 3 10",
			path: "M0.874058 4.09753C0.374477 4.16096 -6.62964e-08 4.58598 -1.10322e-07 5.08957L-3.64768e-07 8.00009C-4.61332e-07 9.10466 0.89543 10.0001 2 10.0001C2.55228 10.0001 3 9.55238 3 9.00009L3 4.96262C3 4.36035 2.47153 3.89473 1.87406 3.97058L0.874058 4.09753Z"},
		"L8": {width: 3, height: 10, view: "0 0 3 10",
			path: "M0.95837 4.02997C0.422743 4.05229 -4.79242e-08 4.49301 -9.47908e-08 5.0291L-3.54521e-07 8.00008C-4.51086e-07 9.10465 0.89543 10.0001 2 10.0001C2.55228 10.0001 3 9.55201 3 8.99973C3 7.54345 3 6.43703 3 4.98746C3 4.41884 2.52649 3.96463 1.95837 3.9883L0.95837 4.02997Z"},
		"R0": {width: 3, height: 10, view: "0 0 3 10",
			path: "M2.0822 0.493223C2.03477 0.208608 1.78851 5.60411e-06 1.49997 1.3429e-05C0.671547 1.33566e-05 -2.58079e-05 0.671586 -2.58803e-05 1.50001L-2.64486e-05 8.00001C-2.65452e-05 9.10458 0.895404 10 1.99997 10C2.55226 10 2.99997 9.5523 2.99997 9.00001L2.99997 6.16553C2.99997 6.05537 2.99087 5.9454 2.97276 5.83674L2.0822 0.493223Z"},
		"R1": {width: 3, height: 10, view: "0 0 3 10",
			path: "M1.85749 3.1261C1.33568 2.25641 -2.26958e-07 2.62637 -3.15624e-07 3.64059L-6.96745e-07 8.0001C-7.93309e-07 9.10467 0.89543 10.0001 2 10.0001C2.55228 10.0001 3 9.55239 3 9.0001L3 5.58424C3 5.22175 2.90148 4.86608 2.71499 4.55525L1.85749 3.1261Z"},
		"R2": {width: 3, height: 10, view: "0 0 3 10",
			path: "M1.70711 3.70711C1.07714 3.07714 -1.33172e-07 3.52331 -2.11057e-07 4.41421L-5.24537e-07 8C-6.21101e-07 9.10457 0.89543 10 2 10C2.55228 10 3 9.55229 3 9L3 5.82843C3 5.29799 2.78929 4.78929 2.41421 4.41421L1.70711 3.70711Z"},
		"R3": {width: 3, height: 10, view: "0 0 3 10",
			path: "M1.64055 3.90555C0.989307 3.36232 -1.12626e-07 3.82541 -1.86766e-07 4.67346L-4.77573e-07 7.99991C-5.74138e-07 9.10448 0.89543 9.99991 2 9.99991C2.55228 9.99991 3 9.5522 3 8.99991L3 5.97569C3 5.38246 2.73665 4.81984 2.28109 4.43985L1.64055 3.90555Z"},
		"R4": {width: 3, height: 10, view: "0 0 3 10",
			path: "M1.44721 3.91746C0.782312 3.58501 -7.64654e-08 4.06851 -1.41454e-07 4.81189L-4.20158e-07 7.9999C-5.16723e-07 9.10447 0.89543 9.9999 2 9.9999C2.55228 9.9999 3 9.55218 3 8.9999L3 5.92992C3 5.17238 2.57199 4.47985 1.89443 4.14107L1.44721 3.91746Z"},
		"R5": {width: 3, height: 10, view: "0 0 3 10",
			path: "M1.31622 3.96802C0.668689 3.75218 -6.16204e-08 4.23415 -1.21291e-07 4.91671L-3.90864e-07 8.00026C-4.87428e-07 9.10483 0.89543 10.0003 2 10.0003C2.55228 10.0003 3 9.55254 3 9.00026L3 5.9708C3 5.10993 2.44913 4.34564 1.63243 4.07342L1.31622 3.96802Z"},
		"R6": {width: 3, height: 10, view: "0 0 3 10",
			path: "M1.24163 3.98358C0.61071 3.82648 -5.50279e-08 4.30376 -1.11869e-07 4.95395L-3.7816e-07 7.99997C-4.74725e-07 9.10454 0.89543 9.99997 2 9.99997C2.55228 9.99997 3 9.55225 3 8.99997L3 5.59372C3 4.9049 2.53086 4.30461 1.86244 4.13817L1.24163 3.98358Z"},
		"R7": {width: 3, height: 10, view: "0 0 3 10",
			path: "M1.16432 3.95567C0.554809 3.85414 -4.91712e-08 4.32417 -1.0319e-07 4.94208L-3.70533e-07 8.00012C-4.67098e-07 9.10469 0.89543 10.0001 2 10.0001C2.55228 10.0001 3 9.55241 3 9.00013L3 5.10865C3 4.61978 2.64654 4.20258 2.16431 4.12225L1.16432 3.95567Z"},
		"R8": {width: 3, height: 10, view: "0 0 3 10",
			path: "M1.08343 3.97646C0.50028 3.92763 -4.38889e-08 4.38777 -9.50483e-08 4.97297L-3.59696e-07 8.00018C-4.5626e-07 9.10475 0.89543 10.0002 2 10.0002C2.55228 10.0002 3 9.55247 3 9.00018L3 5.05669C3 4.53676 2.60156 4.10356 2.08344 4.06018L1.08343 3.97646Z"},
		"LR": {width: 3, height: 10, view: "0 0 3 10",
			path: "M1 3.99756C0.447715 3.99756 -3.91405e-08 4.44527 -8.74228e-08 4.99756L-3.49894e-07 7.99988C-4.46459e-07 9.10445 0.89543 9.99988 2 9.99988C2.55228 9.99988 3 9.55217 3 8.99988L3 4.99756C3 4.44527 2.55228 3.99756 2 3.99756L1 3.99756Z"}
	}
};

const	SPACE_LEVELS = 10;
const	SPACE_SEAM = [0.125, 0.25, 0.5, 0.75, 1, 1.15, 1.3, 1.4, 1.5, 1.5];
const	SPACE_SIDES = ["top", "right", "bottom", "left"];
const	SPACE_FACING = {top: "bottom", bottom: "top", left: "right", right: "left"};
const	SPACE_ARROW_TILE = 8;
const	SPACE_ARROW_LEAST = 0.5;

function
	editor_space_step_size()
{
	const	zoom = workspace.camera.zoom || 1;
	let		step = SETTINGS.space_snap;

	while (step * zoom < SETTINGS.space_snap_screen)
		step *= 10;

	return (step);
}

const	SPACE_KINDS = ["padding", "margin"];

/*
**	The values each kind of spacing button sets. Padding and margin have one
**	per side; a gap has one per direction (column-gap between items side by
**	side, row-gap between lines).
*/

const	SPACE_SIDES_OF = {
	padding: ["top", "right", "bottom", "left"],
	margin: ["top", "right", "bottom", "left"],
	gap: ["column", "row"]
};
const	SPACE_TIP_AT_PARTNER = false;
const	SPACE_JOIN = false;

const	SUBPIXEL = {
	enabled: true,
	min_zoom: 40,
	step: 0.5,
	magnet: 2.5,
	magnet_max: 0.3
};

function
	editor_subpixel()
{
	if (typeof(workspace) === "undefined" || !SUBPIXEL.enabled)
		return (false);

	const	grid = (
		typeof(SETTINGS) !== "undefined" && SETTINGS.pixel_grid
		? SETTINGS.pixel_grid_min_cell
		: 0
	);

	return ((workspace.camera.zoom || 1) >= Math.max(grid, SUBPIXEL.min_zoom));
}

function
	editor_grain()
{
	return (editor_subpixel() ? 0 : 1);
}

function
	editor_quantize(value)
{
	const	grain = editor_grain();

	if (!grain)
		return (value);

	return (grain === 1 ? Math.round(value) : Math.round(value / grain) * grain);
}

function
	editor_pixel_magnet(value)
{
	const	zoom = (typeof(workspace) === "undefined" ? 1 : workspace.camera.zoom) || 1;
	const	step = SUBPIXEL.step;
	const	near = Math.round(value / step) * step;
	const	reach = Math.min(SUBPIXEL.magnet / zoom, step * SUBPIXEL.magnet_max);

	return (Math.abs(value - near) <= reach ? near : value);
}

function
	editor_round(value)
{
	const	grain = editor_grain();

	if (!grain)
		return (editor_pixel_magnet(value));

	return (grain === 1 ? Math.round(value) : Math.round(value / grain) * grain);
}

function
	editor_space_level(separation, touch)
{
	if (!(touch > 0) || separation > touch)
		return (null);

	return (
		Math.max(0, Math.min(SPACE_LEVELS - 1,
		Math.round((1 - separation / touch) * (SPACE_LEVELS - 1))))
	);
}

function
	editor_space_art(blank, level, crossed)
{
	const	family = blank ? SPACE_ART.half : SPACE_ART.normal;

	if (level === null)
		return (family["default"]);

	if (!blank)
		return (family[String(level)]);

	if (level === SPACE_LEVELS - 1)
		return (family["LR"]);

	const	lean = SPACE_TIP_AT_PARTNER ? !crossed : crossed;

	return (family[(lean ? "L" : "R") + level]);
}

function
	editor_space_values(object)
{
	const	node = object.dom || object;
	const	margin = typeof(el_margins) === "function" ? el_margins(node) : {top: 0, right: 0, bottom: 0, left: 0};
	const	padding = typeof(el_padding) === "function" ? el_padding(node) : {top: 0, right: 0, bottom: 0, left: 0};
	const	gap = typeof(el_gaps) === "function" ? el_gaps(node) : {column: 0, row: 0};

	return ({margin: margin, padding: padding, gap: gap});
}

function
	editor_space_axis(axes, side)
{
	const	vertical = side === "left" || side === "right";
	const	tangent = vertical ? axes.uy : axes.ux;
	const	sign = (side === "right" || side === "bottom") ? 1 : -1;
	const	normal = (
		vertical
		? {x: axes.ux.x * sign, y: axes.ux.y * sign}
		: {x: axes.uy.x * sign, y: axes.uy.y * sign}
	);
	const	hand = Math.sign(tangent.x * normal.y - tangent.y * normal.x) || 1;
	const	corner_x = (
		axes.origin.x +
		(side === "right" ? axes.ux.x * axes.width : 0) +
		(side === "bottom" ? axes.uy.x * axes.height : 0)
	);
	const	corner_y = (
		axes.origin.y +
		(side === "right" ? axes.ux.y * axes.width : 0) +
		(side === "bottom" ? axes.uy.y * axes.height : 0)
	);
	const	span = vertical ? axes.height : axes.width;

	return (
		{
			normal: normal,
			tangent: tangent,
			hand: hand,
			mid: {
				x: corner_x + tangent.x * span / 2,
				y: corner_y + tangent.y * span / 2
			}
		}
	);
}

/*
**	Every margin, padding and gap button of the selected element, placed,
**	with which of them are shown at full size:
**
**	  while one is being dragged, only that one;
**	  otherwise only the ones the pointer comes close to, whatever their
**	  value. The rest are hinted by thin lines (editor_space_ghosts).
*/

function
	editor_space_zones(frame, every)
{
	if (!frame || !frame.single || !frame.object || !frame.object.dom)
		return ([]);

	if (editor.selection.length !== 1)
		return ([]);

	const	held = (
		editor.mode === "space" && editor.space
		? editor.space.side
		: null
	);

	const	solo = held ? editor.space_hold : null;

	if (!held && editor.mode !== "idle")
		return ([]);

	const	point = editor.space_point;

	if (!held && !point)
		return ([]);

	if (!held && !editor_space_roomy(frame))
		return ([]);

	const	offered = editor_space_offered(frame.object);
	const	zones = editor_space_place(frame).filter(function(zone){return (offered[zone.kind]);}).concat(editor_gap_zones(frame));
	const	reach = function(zone)
	{
		return (point ? Math.hypot(point.x - zone.cx, point.y - zone.cy) : Infinity);
	};

	if (solo)
	{
		for (const zone of zones)
			zone.shown = zone.name === solo;
	}
	else
	{
		for (const zone of zones)
			zone.shown = reach(zone) <= zone.room;
	}

	return (every ? zones : zones.filter(function(zone){return (zone.shown);}));
}

/*
**	Whether the pointer is on the element or within space_show_reach of it.
*/

function
	editor_space_near(frame, point)
{
	if (!point)
		return (false);

	const	axes = editor_frame_axes(frame);
	const	dx = point.x - axes.origin.x;
	const	dy = point.y - axes.origin.y;
	const	u = dx * axes.ux.x + dy * axes.ux.y;
	const	v = dx * axes.uy.x + dy * axes.uy.y;
	const	near = SETTINGS.space_show_reach;

	return (u >= -near && v >= -near && u <= axes.width + near && v <= axes.height + near);
}

/*
**	Where the hidden buttons are. Every margin, padding or gap button that
**	is not shown is hinted by a thin line in its colour along where the pill
**	would lie, while the pointer is on or near the element, so it can still
**	be found.
*/

function
	editor_space_ghosts(frame, zones)
{
	if (!zones.length || !editor_space_near(frame, editor.space_point))
		return ([]);

	return (zones.filter(function(zone){return (!zone.shown);}));
}

/*
**	Whether a frame is big enough on the screen for handles on it: too
**	small (zoomed far out), the spacing buttons, gap buttons and reorder
**	circles all stay hidden, since they would cover the object.
*/

function
	editor_space_roomy(frame)
{
	if (!frame)
		return (false);

	const	unit = SETTINGS.space_unit;
	const	axes = editor_frame_axes(frame);
	const	full = SPACE_ART.normal["default"];
	const	slot = full.height * unit;
	const	thick = full.width * unit + SETTINGS.space_offset * 2;

	return (
		axes.width >= slot && axes.height >= slot &&
		axes.width - thick >= SETTINGS.space_room &&
		axes.height - thick >= SETTINGS.space_room
	);
}

/*
**	Where the eight margin and padding buttons go.
*/

/*
**	Which spacing handles an object gets (the designer's rule): margins
**	only inside a parent (on the canvas they move nothing), paddings only on
**	what holds a child in its flow (not absolutely placed, which padding
**	does not move) or lays children out (flex, grid). Padding is still
**	offered while it is not 0, so it can be taken back off.
*/

function
	editor_in_flow(object)
{
	if (object.flow)
		return (true);

	const	node = object.dom;
	const	view = node && node.nodeType === 1 && node.ownerDocument ? node.ownerDocument.defaultView : null;

	return (!!view && !/^(absolute|fixed)$/.test(view.getComputedStyle(node).position));
}

function
	editor_space_offered(object)
{
	const	values = editor_space_values(object);
	const	set = function(sides){return (SPACE_SIDES.some(function(side){return ((sides[side] || 0) !== 0);}));};
	let		layout = false;

	if (object.dom && object.dom.ownerDocument && object.dom.ownerDocument.defaultView && object.dom.nodeType === 1)
		layout = /flex|grid/.test(object.dom.ownerDocument.defaultView.getComputedStyle(object.dom).display);

	return (
		{
			margin: !!object.parent,
			padding: layout || object.children.some(editor_in_flow) || set(values.padding)
		}
	);
}

function
	editor_space_place(frame)
{
	const	object = frame.object;
	const	values = editor_space_values(object);
	const	unit = SETTINGS.space_unit;
	const	zoom = workspace.camera.zoom;
	const	axes = editor_frame_axes(frame);
	const	full = SPACE_ART.normal["default"];

	if (!editor_space_roomy(frame))
		return ([]);

	const	walls = {};

	for (const side of SPACE_SIDES)
	{
		const	axis = editor_space_axis(axes, side);
		const	pad = values.padding[side] || 0;
		const	mar = values.margin[side] || 0;

		walls[side] = {
			axis: axis,
			bearing: Math.atan2(axis.tangent.y, axis.tangent.x) * 180 / Math.PI,
			pad: pad,
			mar: mar,
			reach: {
				padding: -(pad * zoom + SETTINGS.space_offset),
				margin: mar * zoom + SETTINGS.space_offset
			},
			blank: {padding: !pad, margin: !mar}
		};
	}

	editor_space_keep(walls, axes, zoom);

	const	pair_of = function(margin_side, padding_side)
	{
		const	home = walls[margin_side];
		const	away = walls[padding_side];
		const	vertical = margin_side === "left" || margin_side === "right";
		const	across = vertical ? axes.width : axes.height;
		const	r_margin = home.reach.margin;
		const	r_padding = (
			margin_side === padding_side
			? away.reach.padding
			: -across - away.reach.padding
		);
		const	crossed = r_margin < r_padding;
		const	touch = (
			(away.blank.padding ? SPACE_ART.half : SPACE_ART.normal)["default"]
				.width +
			(home.blank.margin ? SPACE_ART.half : SPACE_ART.normal)["default"]
				.width
		) / 2 + SETTINGS.space_slack;
		const	level = editor_space_level(
			Math.abs(r_margin - r_padding) / unit, touch
		);

		/*
		**	The buttons used to be drawn joining up (notched shapes, shifted
		**	sideways) as a margin and a padding button met. They are kept
		**	apart by editor_space_settle now, so each stays a whole pill.
		*/

		return (
			{
				frame: margin_side,
				margin: margin_side + ":margin",
				padding: padding_side + ":padding",
				crossed: crossed,
				level: SPACE_JOIN ? level : null,
				shift: (!SPACE_JOIN || level === null ? 0 : SPACE_SEAM[level]) * unit
			}
		);
	};
	const	state = {};
	const	own = {};

	for (const side of SPACE_SIDES)
	{
		own[side] = pair_of(side, side);
		state[side + ":margin"] = own[side];
		state[side + ":padding"] = own[side];
	}

	const	facing = [];

	for (const side of SPACE_SIDES)
	{
		const	pair = pair_of(side, SPACE_FACING[side]);

		if (pair.level !== null)
			facing.push(pair);
	}

	facing.sort(function(a, b){return (b.level - a.level);});

	for (const pair of facing)
	{
		const	m = state[pair.margin];
		const	p = state[pair.padding];

		if ((m.level !== null && m.level >= pair.level) ||
			(p.level !== null && p.level >= pair.level))
			continue ;

		for (const name of [m.margin, m.padding, p.margin, p.padding])
		{
			if (state[name] === m || state[name] === p)
				state[name] = Object.assign({}, own[name.split(":")[0]], {level: null, shift: 0});
		}

		state[pair.margin] = pair;
		state[pair.padding] = pair;
	}

	/*
	**	Padding buttons sit at the middle of the content box along their edge
	**	rather than the middle of the frame, so with uneven padding they still
	**	line up around the box they are setting.
	*/

	const	across_x = (walls.left.pad - walls.right.pad) * zoom / 2;
	const	across_y = (walls.top.pad - walls.bottom.pad) * zoom / 2;
	const	centre = {top: across_x, bottom: across_x, left: across_y, right: across_y};
	const	out = [];

	for (const side of SPACE_SIDES)
	{
		const	wall = walls[side];
		const	axis = wall.axis;

		for (const kind of SPACE_KINDS)
		{
			const	pair = state[side + ":" + kind];
			const	frame = walls[pair.frame];
			const	foreign = pair.frame !== side;
			const	blank = wall.blank[kind];
			const	level = pair.level;
			const	art = editor_space_art(
				blank, level, foreign && blank ? !pair.crossed : pair.crossed
			);
			const	box = (blank ? SPACE_ART.half : SPACE_ART.normal)["default"];
			const	head = kind === "padding" ? -1 : 1;
			const	slide = head * pair.shift;
			const	spin = wall.bearing - 90 + (kind === "padding" ? 180 : 0);
			const	side_sign = kind === "padding" ? 1 : -1;
			const	want = (blank ? side_sign : -side_sign * (pair.crossed ? -1 : 1) * (SPACE_TIP_AT_PARTNER ? 1 : -1));
			const	rest = (blank ? axis : frame.axis).hand * side_sign;
			const	view = [
				(art.width - box.width) / 2, 0,
				box.width, box.height
			].join(" ");
			const	along = slide + (kind === "padding" ? centre[side] : 0);
			const	cx = axis.mid.x + axis.tangent.x * along + axis.normal.x * wall.reach[kind];
			const	cy = axis.mid.y + axis.tangent.y * along + axis.normal.y * wall.reach[kind];
			const	value = kind === "margin" ? wall.mar : wall.pad;
			const	room = value ? SETTINGS.space_reveal : SETTINGS.space_reveal_bare;

			out.push(
				{
					name: side + ":" + kind,
					side: side,
					kind: kind,
					value: value,
					art: art,
					view: view,
					width: box.width * unit,
					height: box.height * unit,
					cx: cx,
					cy: cy,
					angle: (spin % 360 + 360) % 360,
					mirror: want !== rest,
					tangent: axis.tangent,
					head: head,
					room: room,
					grab: Math.max(SETTINGS.space_grab, box.width * unit)
				}
			);
		}
	}

	/*
	**	All eight are placed first, so a button's place never depends on
	**	which of the others happen to be shown.
	*/

	return (editor_space_settle(out, axes));
}

/*
**	Gap buttons: one pill in the middle of every gap between the children of
**	a flex or grid container, lying along the gap (upright between items
**	side by side, flat between lines). Every pill of a direction sets the
**	same value. A gap of 0 still gets its pills, on the seam between the two
**	children, so it can be opened.
*/

function
	editor_gap_zones(frame)
{
	const	object = frame.object;
	let		bands = [];

	try
	{
		bands = el_gap_bands_local(object.dom, true) || [];
	}
	catch (error)
	{
		bands = [];
	}

	if (!bands.length)
		return ([]);

	const	values = editor_space_values(object).gap;
	const	unit = SETTINGS.space_unit;
	const	art = SPACE_ART.normal["default"];
	const	turn = editor_world_angle(object);
	const	out = [];

	for (let i = 0; i < bands.length; i++)
	{
		const	band = bands[i];
		const	middle = editor_project(
			object,
			[{x: band.x + band.width / 2, y: band.y + band.height / 2}]
		)[0];
		const	screen = workspace_world_to_screen(middle.x, middle.y);
		const	value = values[band.axis] || 0;
		const	spin = turn + (band.axis === "column" ? 0 : 90);

		out.push(
			{
				name: "gap:" + band.axis + ":" + i,
				side: band.axis,
				kind: "gap",
				value: value,
				width: art.width * unit,
				height: art.height * unit,
				cx: screen.x,
				cy: screen.y,
				angle: (spin % 360 + 360) % 360,
				room: value ? SETTINGS.space_reveal : SETTINGS.space_reveal_bare,
				grab: Math.max(SETTINGS.space_grab, art.width * unit)
			}
		);
	}

	if (typeof(pivot_clear) === "function")
		pivot_clear(out);

	return (out);
}

/*
**	A button rides on the edge it sets, so when two opposite edges come close
**	(a large padding leaving a tiny content box, or a large negative margin)
**	the buttons of all four sides meet in the middle and pile up. Each button
**	is held back from the midpoint between its edge and the opposite one by
**	space_keep pixels (twice that for margins, so they ring the padding
**	ones), which keeps them apart in a plus shape around the middle instead
**	of on top of each other.
*/

function
	editor_space_keep(walls, axes, zoom)
{
	const	pairs = [
		["top", "bottom", axes.height],
		["left", "right", axes.width]
	];

	for (const kind of SPACE_KINDS)
	{
		const	keep = SETTINGS.space_keep * (kind === "margin" ? 2 : 1);
		const	edge = function(wall)
		{
			return (kind === "padding" ? wall.pad * zoom : -wall.mar * zoom);
		};
		const	hold = function(wall, limit)
		{
			const	depth = -wall.reach[kind];

			if (depth > limit)
				wall.reach[kind] = -limit;
		};

		for (const pair of pairs)
		{
			const	a = walls[pair[0]];
			const	b = walls[pair[1]];
			const	across = pair[2];
			const	middle = (edge(a) + (across - edge(b))) / 2;

			/*
			**	Once one edge has passed the other, the buttons already stand
			**	in the order of their edges, so neither is pulled towards the
			**	middle (that dragged the one that never moved inside the
			**	element). They are only eased apart, half each, if they come
			**	within space_keep of each other.
			*/

			if (edge(a) + edge(b) > across)
			{
				const	pa = -a.reach[kind];
				const	pb = across + b.reach[kind];
				const	short = SETTINGS.space_keep - (pa - pb);

				if (short > 0)
				{
					a.reach[kind] -= short / 2;
					b.reach[kind] -= short / 2;
				}

				continue ;
			}

			hold(a, Math.max(0, middle - keep));
			hold(b, Math.max(0, (across - middle) - keep));
		}
	}
}

/*
**	Keeps the buttons from touching. Each button is a pill lying along its
**	edge, so in the element's own frame (u along the top edge, v down the
**	left one) it is an axis-aligned box. Overlapping pairs are pushed apart
**	until every pair is at least space_gap apart:
**
**	  facing sides (top/bottom, left/right) slide along their edges, each
**	  half the way, turning one way round the element:
**	    top -> right, right -> down, bottom -> left, left -> up
**
**	  neighbouring sides (top/right, ...) step outwards along their own
**	  edge normal, whichever of the two needs the shorter step.
**
**	  the margin and padding buttons of one side step apart across their
**	  edge, half each, the outer one (the margin, on a tie) outwards.
**
**	Positions ease towards the result.
*/

const	SPACE_TURN = {
	top: {u: 1, v: 0},
	right: {u: 0, v: 1},
	bottom: {u: -1, v: 0},
	left: {u: 0, v: -1}
};

const	SPACE_OUT = {
	top: {u: 0, v: -1},
	right: {u: 1, v: 0},
	bottom: {u: 0, v: 1},
	left: {u: -1, v: 0}
};

function
	editor_space_settle(zones, axes)
{
	if (!editor.space_ease)
		editor.space_ease = {};

	const	ease = editor.space_ease;
	const	gap = SETTINGS.space_gap;
	const	boxes = zones.map(
		function(zone)
		{
			const	dx = zone.cx - axes.origin.x;
			const	dy = zone.cy - axes.origin.y;
			const	along = zone.side === "top" || zone.side === "bottom";
			const	long = Math.max(zone.width, zone.height) / 2;
			const	thin = Math.min(zone.width, zone.height) / 2;

			return (
				{
					zone: zone,
					u: dx * axes.ux.x + dy * axes.ux.y,
					v: dx * axes.uy.x + dy * axes.uy.y,
					hu: along ? long : thin,
					hv: along ? thin : long,
					du: 0,
					dv: 0
				}
			);
		}
	);
	const	nudge = function(box, vector, amount)
	{
		box.du += vector.u * amount;
		box.dv += vector.v * amount;
	};

	for (let pass = 0; pass < 16; pass++)
	{
		let	moved = false;

		for (let i = 0; i < boxes.length; i++)
		{
			for (let j = i + 1; j < boxes.length; j++)
			{
				const	a = boxes[i];
				const	b = boxes[j];
				const	au = a.u + a.du;
				const	av = a.v + a.dv;
				const	bu = b.u + b.du;
				const	bv = b.v + b.dv;
				const	reach_u = a.hu + b.hu + gap;
				const	reach_v = a.hv + b.hv + gap;

				if (Math.abs(au - bu) >= reach_u - 0.01 || Math.abs(av - bv) >= reach_v - 0.01)
					continue ;

				moved = true;

				if (a.zone.side === b.zone.side)
				{
					const	o = SPACE_OUT[a.zone.side];
					const	pa = au * o.u + av * o.v;
					const	pb = bu * o.u + bv * o.v;
					const	reach = o.u ? reach_u : reach_v;
					const	a_out = pa > pb || (pa === pb && a.zone.kind === "margin");
					const	short = reach - Math.abs(pa - pb);

					nudge(a, o, (a_out ? 1 : -1) * short / 2);
					nudge(b, o, (a_out ? -1 : 1) * short / 2);
					continue ;
				}

				if (SPACE_FACING[a.zone.side] === b.zone.side)
				{
					const	ta = SPACE_TURN[a.zone.side];
					const	reach = ta.u ? reach_u : reach_v;
					const	apart = ta.u ? (au - bu) * ta.u : (av - bv) * ta.v;
					const	short = reach - apart;

					nudge(a, ta, short / 2);
					nudge(b, SPACE_TURN[b.zone.side], short / 2);
					continue ;
				}

				const	oa = SPACE_OUT[a.zone.side];
				const	ob = SPACE_OUT[b.zone.side];
				const	need_a = oa.u ? reach_u - (au - bu) * oa.u : reach_v - (av - bv) * oa.v;
				const	need_b = ob.u ? reach_u - (bu - au) * ob.u : reach_v - (bv - av) * ob.v;

				if (need_a <= need_b)
					nudge(a, oa, need_a);
				else
					nudge(b, ob, need_b);
			}
		}

		if (!moved)
			break ;
	}

	let	moving = false;

	for (const box of boxes)
	{
		const	zone = box.zone;
		const	was = ease[zone.name] || {u: 0, v: 0};
		const	step = function(from, to)
		{
			const	now = from + (to - from) * SETTINGS.space_ease;

			return (Math.abs(now - to) < 0.05 ? to : now);
		};
		const	now = {u: step(was.u || 0, box.du), v: step(was.v || 0, box.dv)};

		ease[zone.name] = now;

		if (now.u !== box.du || now.v !== box.dv)
			moving = true;

		zone.cx += axes.ux.x * now.u + axes.uy.x * now.v;
		zone.cy += axes.ux.y * now.u + axes.uy.y * now.v;
	}

	if (moving)
		editor_notify_soon();

	return (zones);
}

function
	editor_notify_soon()
{
	if (editor.space_frame)
		return ;

	editor.space_frame = requestAnimationFrame(
		function()
		{
			editor.space_frame = 0;
			editor_notify();
		}
	);
}

function
	editor_space_at(client_x, client_y)
{
	if (editor.fast)
		return (null);

	const	frame = editor_frame();

	if (!frame)
		return (null);

	const	rect = workspace_viewport_rect();
	const	x = client_x - rect.left;
	const	y = client_y - rect.top;
	let		best = null;
	let		near = Infinity;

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
	},
	gap: {
		column: "columnGap", row: "rowGap"
	}
};

function
	editor_space_write(object, kind, side, value)
{
	if (!object.dom || !object.dom.style)
		return ;

	const	name = SPACE_PROPERTY[kind] && SPACE_PROPERTY[kind][side];

	if (!name)
		return ;

	const	scale = typeof(el_scale) === "function" ? el_scale(object.dom) : 1;

	object.dom.style[name] = (value * (scale || 1)) + "px";
	object.margin_cached = false;

	if (typeof(layout_commit) === "function")
		layout_commit(object);
}

function
	editor_space_start(object, kind)
{
	const	values = editor_space_values(object);
	const	out = {};

	for (const side of SPACE_SIDES_OF[kind])
		out[side] = values[kind][side] || 0;

	return (out);
}

function
	editor_space_show(value)
{
	const	round = Math.round(value * 100) / 100;

	return (String(round));
}

function
	editor_space_read(object, kind, side)
{
	const	values = editor_space_values(object);

	return (values[kind][side] || 0);
}

/*
**	What is drawn while a margin or padding is dragged: the edges being set
**	as full-strength dashed lines (padding) or the margin box (margin), and a
**	column of arrows in the band of the side under the pointer, always
**	flowing from the element's edge into the space being set, whichever way
**	the pointer is dragged.
**
**	The same view, without the edges and bands, shows the arrows while the
**	pointer rests on a margin or padding button (spec is the hovered zone).
*/

function
	editor_space_drag_view(frame, spec)
{
	const	object = editor.selection[0];

	spec = spec || editor.space;

	if (!object || !spec)
		return (null);

	/*
	**	A gap: arrows only while it is being dragged (resting on its button
	**	lights the bands instead, see the gaps in editor_overlay).
	*/

	if (spec.kind === "gap")
	{
		return (
			{
				kind: "gap",
				lines: [],
				bands: [],
				arrows: spec === editor.space ? editor_gap_arrows(object) : null
			}
		);
	}

	const	axes = editor_frame_axes(frame);
	const	zoom = workspace.camera.zoom || 1;
	const	values = editor_space_values(object);
	const	kind = spec.kind;
	const	sides = spec.sides || [spec.side];
	const	at = function(x, y)
	{
		return (
			{
				x: axes.origin.x + axes.ux.x * x + axes.uy.x * y,
				y: axes.origin.y + axes.ux.y * x + axes.uy.y * y
			}
		);
	};
	const	lines = [];
	const	bands = [];

	if (kind === "padding")
	{
		const	pad = values.padding;
		const	w = axes.width;
		const	h = axes.height;

		for (const side of sides)
		{
			const	d = (pad[side] || 0) * zoom;

			if (side === "top")
				lines.push({a: at(0, d), b: at(w, d)});
			else if (side === "bottom")
				lines.push({a: at(0, h - d), b: at(w, h - d)});
			else if (side === "left")
				lines.push({a: at(d, 0), b: at(d, h)});
			else
				lines.push({a: at(w - d, 0), b: at(w - d, h)});
		}
	}
	else
	{
		/*
		**	The same bands as the resting view (el_margin_bands_local): a
		**	positive margin outside the edge, a negative one laid over the
		**	element from the edge to where the margin ends, even when that is
		**	past the opposite side. Only the sides being set are drawn.
		*/

		const	mar = values.margin;
		const	w = axes.width;
		const	h = axes.height;

		for (const side of sides)
		{
			const	m = (mar[side] || 0) * zoom;
			let		r = null;

			if (!m)
				continue ;

			if (side === "top")
				r = m > 0 ? [0, -m, w, m] : [0, 0, w, -m];
			else if (side === "bottom")
				r = m > 0 ? [0, h, w, m] : [0, h + m, w, -m];
			else if (side === "left")
				r = m > 0 ? [-m, 0, m, h] : [0, 0, -m, h];
			else
				r = m > 0 ? [w, 0, m, h] : [w + m, 0, -m, h];

			const	corner = at(r[0], r[1]);

			bands.push(
				{
					x: corner.x, y: corner.y,
					width: r[2], height: r[3],
					angle: frame.angle || 0
				}
			);
		}
	}

	const	side = spec.side;
	const	axis = editor_space_axis(axes, side);
	const	depth = ((kind === "padding" ? values.padding : values.margin)[side] || 0) * zoom;
	const	grow = kind === "margin" ? 1 : -1;
	const	band = {x: axis.normal.x * grow, y: axis.normal.y * grow};
	const	lead = depth < 0 ? -1 : 1;
	const	reach = Math.abs(depth);

	/*
	**	An arrow tile is about SPACE_ARROW_TILE tall, stretched or shrunk a
	**	little so a whole number of arrows fills the band. A band thinner
	**	than one tile gets one smaller arrow, so none is ever cut in half.
	**	A lone arrow stands still: sliding it would only show it being cut
	**	at the ends of the band.
	*/

	const	count = Math.max(1, Math.round(reach / SPACE_ARROW_TILE));
	const	tile = reach / count;

	/*
	**	The arrows always point from the element's edge to the far side of
	**	the band: outwards for a margin, inwards for a padding, and inwards
	**	for a negative margin (whose band lies over the element). They do not
	**	follow the drag direction.
	*/

	const	flow = {x: band.x * lead, y: band.y * lead};

	/*
	**	The arrows fill exactly the band, from the element's edge to the
	**	margin or padding surface, and never reach outside it. An empty side
	**	(a value of 0) has no band and shows no arrows.
	*/

	const	middle = reach / 2;
	const	arrows = (
		reach >= SPACE_ARROW_LEAST
		? {
			x: axis.mid.x + band.x * lead * middle,
			y: axis.mid.y + band.y * lead * middle,
			length: reach,
			tile: tile,
			still: count === 1,
			angle: Math.atan2(flow.y, flow.x) * 180 / Math.PI - 90
		}
		: null
	);

	return (
		{
			kind: kind,
			lines: lines,
			bands: bands,
			arrows: arrows
		}
	);
}

/*
**	The arrows of a gap being dragged, in the one gap whose button was
**	pressed: a small diamond in its middle and a column of arrows on each
**	side of it, running out towards the two children the gap pushes apart.
**	Like the padding and margin arrows they fill the gap exactly, are sized
**	so whole arrows fit, stand still when there is room for only one, and
**	are not drawn at 0.
*/

const	SPACE_GAP_DIAMOND = 6;

function
	editor_gap_arrows(object)
{
	const	name = String(editor.space_hold || "").split(":");
	let		bands = [];

	try
	{
		bands = el_gap_bands_local(object.dom, true) || [];
	}
	catch (error)
	{
		bands = [];
	}

	const	band = bands[Number(name[2])];

	if (!band || band.axis !== editor.space.side)
		return (null);

	const	column = band.axis === "column";
	const	zoom = workspace.camera.zoom || 1;
	const	length = (column ? band.width : band.height) * zoom;

	if (length < SPACE_ARROW_LEAST)
		return (null);

	const	middle = editor_project(
		object,
		[{x: band.x + band.width / 2, y: band.y + band.height / 2}]
	)[0];
	const	screen = workspace_world_to_screen(middle.x, middle.y);

	return (
		editor_split_arrows(
			screen.x, screen.y, length,
			editor_world_angle(object) + (column ? 0 : 90)
		)
	);
}

/*
**	Arrows running out both ways from a diamond at (x, y), filling length
**	screen pixels along the direction degrees. Shared by the gaps of a
**	container and the spacing of a tidy selection (tidy.js).
**
**	inward (a negative spacing, where the objects overlap): the arrows run
**	in from both ends towards a dotted mark in the middle instead.
*/

function
	editor_split_arrows(x, y, length, degrees, inward)
{
	if (!(length >= SPACE_ARROW_LEAST))
		return (null);

	const	turn = degrees * Math.PI / 180;
	const	diamond = length >= SPACE_GAP_DIAMOND * 2.5 ? SPACE_GAP_DIAMOND : 0;
	const	room = diamond ? diamond + 4 : 0;
	const	half = (length - room) / 2;
	const	count = Math.max(1, Math.round(half / SPACE_ARROW_TILE));
	const	out = {x: Math.cos(turn), y: Math.sin(turn)};
	const	angle = Math.atan2(out.y, out.x) * 180 / Math.PI - 90;

	return (
		{
			split: true,
			x: x,
			y: y,
			out: out,
			reach: room / 2 + half / 2,
			length: half >= SPACE_ARROW_LEAST ? half : 0,
			tile: half / count,
			still: count === 1,
			angle: inward ? angle + 180 : angle,
			back: inward ? angle : angle + 180,
			diamond: diamond,
			mark: inward ? "join" : "diamond",
			spin: turn * 180 / Math.PI + (inward ? 0 : 45)
		}
	);
}

/*
**	The band a hovered margin or padding button sets: the strip between the
**	edge and where that side's padding ends (inside) or margin ends (outside,
**	or over the element for a negative margin).
*/

function
	editor_space_focus_view(frame, zone)
{
	const	object = editor.selection[0];

	if (!object || !zone || zone.kind === "gap")
		return (null);

	const	axes = editor_frame_axes(frame);
	const	zoom = workspace.camera.zoom || 1;
	const	values = editor_space_values(object);
	const	w = axes.width;
	const	h = axes.height;
	const	side = zone.side;
	const	d = ((zone.kind === "padding" ? values.padding : values.margin)[side] || 0) * zoom;
	let		r = null;

	if (!d)
		return (null);

	if (zone.kind === "padding")
	{
		if (side === "top")
			r = [0, 0, w, d];
		else if (side === "bottom")
			r = [0, h - d, w, d];
		else if (side === "left")
			r = [0, 0, d, h];
		else
			r = [w - d, 0, d, h];
	}
	else if (side === "top")
		r = d > 0 ? [0, -d, w, d] : [0, 0, w, -d];
	else if (side === "bottom")
		r = d > 0 ? [0, h, w, d] : [0, h + d, w, -d];
	else if (side === "left")
		r = d > 0 ? [-d, 0, d, h] : [0, 0, -d, h];
	else
		r = d > 0 ? [w, 0, d, h] : [w + d, 0, -d, h];

	return (
		{
			kind: zone.kind,
			x: axes.origin.x + axes.ux.x * r[0] + axes.uy.x * r[1],
			y: axes.origin.y + axes.ux.y * r[0] + axes.uy.y * r[1],
			width: r[2],
			height: r[3],
			angle: frame.angle || 0
		}
	);
}

/*
**	Margin / padding history. A drag is one step: the four values of the
**	kind that was dragged, and the element's shape (its size can change when
**	the paddings stop fitting), before and after.
*/

function
	editor_space_apply(object, kind, values, shape)
{
	if (shape)
		editor_restore(object, shape);

	for (const side of SPACE_SIDES_OF[kind])
		editor_space_write(object, kind, side, values[side] || 0);

	if (shape)
		editor_restore(object, shape);

	workspace_bake_objects([object]);
}

function
	editor_space_record(object, space)
{
	const	kind = space.kind;
	const	before = Object.assign({}, space.start);
	const	shape_before = space.shape;
	const	after = editor_space_start(object, kind);
	const	shape_after = editor_capture_model(object);
	let		changed = (
		shape_before.width !== shape_after.width ||
		shape_before.height !== shape_after.height ||
		shape_before.x !== shape_after.x ||
		shape_before.y !== shape_after.y
	);

	for (const side of SPACE_SIDES_OF[kind])
	{
		if (Math.abs((before[side] || 0) - (after[side] || 0)) > 1E-6)
			changed = true;
	}

	if (!changed)
		return ;

	editor_history_push(
		{
			undo: function(){editor_space_apply(object, kind, before, shape_before);},
			redo: function(){editor_space_apply(object, kind, after, shape_after);}
		}
	);
}

function
	editor_space_drag(event)
{
	const	object = editor.selection[0];

	if (!object || !editor.space)
		return ;

	const	rect = workspace_viewport_rect();
	const	zoom = workspace.camera.zoom || 1;
	const	dx = (event.clientX - rect.left) - editor.space.origin.x;
	const	dy = (event.clientY - rect.top) - editor.space.origin.y;
	const	along = (dx * editor.space.out.x + dy * editor.space.out.y) / zoom;
	const	kind = editor.space.kind;
	const	sign = kind === "padding" ? -1 : 1;
	let		next = editor.space.start[editor.space.side] + along * sign;

	/*
	**	Padding and gap cannot go below 0 (CSS ignores a negative gap).
	*/

	if (kind === "padding" || kind === "gap")
		next = Math.max(0, next);

	if (event.shiftKey)
	{
		const	step = editor_space_step_size();

		next = Math.round(next / step) * step;
	}

	next = editor_round(next);

	const	every = event.ctrlKey || event.metaKey;
	const	facing = event.altKey && kind !== "gap";
	const	sides = (
		every ? SPACE_SIDES_OF[kind] : (
			facing ? [editor.space.side, SPACE_FACING[editor.space.side]] : [editor.space.side]
		)
	);

	editor.space.value = next;
	editor.space.sides = sides;

	for (const side of SPACE_SIDES_OF[kind])
	{
		const	want = sides.indexOf(side) >= 0 ? next : editor.space.start[side];

		if (editor_space_read(object, editor.space.kind, side) !== want)
			editor_space_write(object, editor.space.kind, side, want);
	}

	workspace_bake_objects([object]);
	editor_space_follow(object);
	editor_notify();
}

/*
**	When the paddings no longer fit, the element grows past the size its
**	styles ask for. The frame, handles and guides are drawn from the model,
**	so the model's size follows the element while the drag lasts (the
**	styles are left alone; the element is synced as usual on release).
*/

function
	editor_space_follow(object)
{
	const	node = object.dom;

	if (!node || object.flow || typeof(el_local) !== "function")
		return ;

	const	live = el_local(node);

	if (live.width > 0 && Math.abs(live.width - object.width) >= 0.5)
		object.width = live.width;

	if (live.height > 0 && Math.abs(live.height - object.height) >= 0.5)
		object.height = live.height;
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

	const	parts = (
		String(object.dom.style.borderRadius || "")
		.split("/")[0].trim().split(/\s+/).filter(Boolean)
		.map(function(value){return ((parseFloat(value) || 0) / scale);})
	);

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

	return (
		Math.round(corners.ne || 0) !== first ||
		Math.round(corners.se || 0) !== first ||
		Math.round(corners.sw || 0) !== first
	);
}

function
	editor_radius_split(objects)
{
	for (const object of objects)
	{
		if (editor_radius_mixed(object))
			return (true);
	}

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
			const	base = object.radius !== undefined ? object.radius : (live ? live.nw : 0);

			object.radius_corners = {nw: base, ne: base, se: base, sw: base};
		}
	}

	const	corner = RADIUS_CORNERS[editor.handle] ? editor.handle : "nw";

	object.radius_corners[corner] = amount;
}

function
	editor_radius_at(client_x, client_y)
{
	if (editor.fast)
		return (null);

	const	frame = editor_frame();

	if (!frame)
		return (null);

	const	rect = workspace_viewport_rect();
	const	x = client_x - rect.left;
	const	y = client_y - rect.top;

	for (const zone of editor_radius_zones(frame))
	{
		if (Math.hypot(x - zone.cx, y - zone.cy) <= zone.radius + 2)
			return (zone);
	}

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

		out.push(
			{
				name: name,
				cx: point.x + dx / length * offset,
				cy: point.y + dy / length * offset,
				radius: SETTINGS.handle_size * 1.4
			}
		);
	}

	return (out);
}

const	OVERLAY = {
	max_rects: 120,
	cull_margin: 64
};

function
	editor_overlay_visible(objects)
{
	if (typeof(workspace_visible_bounds) !== "function")
		return (objects);

	const	region = workspace_visible_bounds(OVERLAY.cull_margin);
	const	out = [];

	for (const object of objects)
	{
		const	box = object.spatial_box;

		if (
			box && (
				box.max_x < region.min_x || box.min_x > region.max_x ||
				box.max_y < region.min_y || box.min_y > region.max_y
			)
		)
			continue ;

		out.push(object);
	}

	return (out);
}

function
	editor_overlay()
{
	const	frame = editor_frame();
	const	rects = [];
	const	outlines = (
		editor.fast || editor.selection.length > OVERLAY.max_rects
		? []
		: editor_overlay_visible(editor.selection)
	);

	for (const object of outlines)
	{
		const	corners = editor_corners(object);
		const	screen = corners.map(
			function(c)
			{
				return (workspace_world_to_screen(c.x, c.y));
			}
		);

		rects.push(
			{
				object: object,
				corners: screen,
				angle: editor_world_angle(object),
				x: screen[0].x, y: screen[0].y,
				width: Math.hypot(screen[1].x - screen[0].x, screen[1].y - screen[0].y),
				height: Math.hypot(screen[3].x - screen[0].x, screen[3].y - screen[0].y)
			}
		);
	}

	const	flats = [];
	const	compare_target = editor_measure_target();

	if (compare_target && editor.selection.length + compare_target.length <= OVERLAY.max_rects)
	{
		const	flat_objects = editor.selection.concat(compare_target);

		for (const object of flat_objects)
		{
			if (!editor_needs_flat_highlight(object))
				continue ;

			const	box = editor_aabb([object]);
			const	a = workspace_world_to_screen(box.x, box.y);
			const	b = workspace_world_to_screen(box.x + box.width, box.y + box.height);

			flats.push(
				{
					x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
					width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y)
				}
			);
		}
	}

	let	screen_frame = null;

	if (frame)
	{
		const	origin = workspace_world_to_screen(frame.corners[0].x, frame.corners[0].y);
		const	center = workspace_world_to_screen(frame.center.x, frame.center.y);
		let		bottom = -Infinity;

		for (const point of frame.corners)
			bottom = Math.max(bottom, workspace_world_to_screen(point.x, point.y).y);

		const	across = workspace_world_to_screen(frame.corners[1].x, frame.corners[1].y);
		const	down = workspace_world_to_screen(frame.corners[3].x, frame.corners[3].y);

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

		if (frame.bounds)
		{
			const	a = workspace_world_to_screen(frame.bounds.x, frame.bounds.y);
			const	b = workspace_world_to_screen(
				frame.bounds.x + frame.bounds.width, frame.bounds.y + frame.bounds.height
			);

			screen_frame.bounds = {
				x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
				width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y)
			};
		}
	}

	const	guides = [];

	for (const guide of editor.guides)
	{
		if (guide.turn !== undefined)
		{
			/*
			**	A guide along a tilt: its ends and marks turned back to the
			**	world, then to the screen.
			*/

			const	screen = function(u, v)
			{
				const	along = guide.axis === "x" ? {x: guide.at, y: u} : {x: u, y: guide.at};

				return (
					workspace_world_to_screen(
						along.x * guide.cos - along.y * guide.sin,
						along.x * guide.sin + along.y * guide.cos
					)
				);
			};
			const	a = screen(guide.from);
			const	b = screen(guide.to);

			guides.push(
				{
					axis: "line",
					x1: a.x, y1: a.y, x2: b.x, y2: b.y,
					marks: (guide.crossings || []).map(function(value){return (screen(value));})
				}
			);
			continue ;
		}

		if (guide.axis === "x")
		{
			const	a = workspace_world_to_screen(guide.at, guide.from);
			const	b = workspace_world_to_screen(guide.at, guide.to);
			const	crossings = (guide.crossings || []).map(
				function(value)
				{
					return (workspace_world_to_screen(guide.at, value).y);
				}
			);

			guides.push({axis: "x", at: a.x, from: a.y, to: b.y, crossings: crossings});
		}
		else
		{
			const	a = workspace_world_to_screen(guide.from, guide.at);
			const	b = workspace_world_to_screen(guide.to, guide.at);
			const	crossings = (guide.crossings || []).map(
				function(value)
				{
					return (workspace_world_to_screen(value, guide.at).x);
				}
			);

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

	const	tuning = (editor.mode === "space" && editor.space ? editor.space.kind : null);
	const	shown = (
		tuning ? {kind: editor.space.kind, side: editor.space.side, value: editor.space.value}
		: (
			editor.mode === "idle" && editor.space_hover
			? {
				kind: editor.space_hover.kind,
				side: editor.space_hover.side,
				value: editor.space_hover.value
			} : (typeof(tidy_label) === "function" ? tidy_label() : null)
		)
	);
	const	space_label = (
		shown && editor.space_point
		? {
			kind: shown.kind,
			side: shown.side,
			value: editor_space_show(shown.value),
			x: editor.space_point.x,
			y: editor.space_point.y
		}
		: null
	);
	const	margins = tuning ? [] : editor_band_screens("el_margin_bands_local", editor_margin_objects());
	const	paddings = tuning ? [] : editor_ring_screens("el_padding_ring_local");
	let		space_drag = tuning && frame && frame.single ? editor_space_drag_view(frame) : null;
	const	space_focus = (
		!tuning && editor.mode === "idle" && editor.space_hover && frame && frame.single
		? editor_space_focus_view(frame, editor.space_hover)
		: null
	);

	/*
	**	Resting on a button shows the same arrows a drag of it would, so the
	**	direction is visible before pressing. Only the arrows: the band is
	**	already lit by space_focus.
	*/

	if (
		!space_drag && !tuning && editor.mode === "idle" &&
		editor.space_hover && frame && frame.single
	)
	{
		space_drag = editor_space_drag_view(frame, editor.space_hover);

		if (space_drag)
		{
			space_drag.lines = [];
			space_drag.bands = [];
		}
	}

	/*
	**	While the pointer is on a margin or padding button, only that one
	**	band is lit; the bands that merely lie under the pointer stay quiet.
	*/

	/*
	**	Gaps are lit by direction: every band of the gap being dragged, or of
	**	the gap whose button is under the pointer, or of the gap whose band
	**	is under the pointer. Margin and padding stay quiet meanwhile.
	*/

	const	gaps = editor_band_screens("el_gap_bands_local");
	const	gap_held = (
		tuning === "gap" ? editor.space.side : (
			!tuning && editor.mode === "idle" && editor.space_hover &&
			editor.space_hover.kind === "gap" ? editor.space_hover.side : null
		)
	);
	const	gap_lit = {};

	if (gap_held)
		gap_lit[gap_held] = true;
	else if (!space_focus)
		for (const band of gaps)
			if (band.hot)
				gap_lit[band.axis] = true;

	for (const band of gaps)
	{
		band.held = (
			tuning === "gap" &&
			(editor.space.sides || [editor.space.side]).indexOf(band.axis) >= 0
		);
		band.hot = !band.held && !!gap_lit[band.axis];
	}

	if (space_focus || gap_held)
	{
		for (const band of margins)
			band.hot = false;

		for (const ring of paddings)
			ring.hot = false;
	}

	/*
	**	While a child is dragged to another place (or its circle is under
	**	the pointer), the spacing bands stay quiet.
	*/

	/*
	**	So do they while the pivot point or a corner radius dot is moved, or
	**	is under the pointer.
	*/

	const	on_pivot = (
		!!editor.pivot_drag || (
			editor.mode === "idle" && editor.space_point && typeof(pivot_at) === "function" &&
			pivot_at(
				workspace_viewport_rect().left + editor.space_point.x,
				workspace_viewport_rect().top + editor.space_point.y
			)
		)
	);

	if (
		on_pivot || editor.radius_hover || editor.mode === "radius" ||
		editor.tidy || (editor.tidy_hover && editor.tidy_hover.kind === "dot")
	)
	{
		for (const band of margins)
			band.hot = false;

		for (const ring of paddings)
			ring.hot = false;

		for (const band of gaps)
			band.hot = false;
	}

	let		hover = null;

	if (editor.hover && editor.selection.indexOf(editor.hover) < 0)
	{
		const	corners = editor_corners(editor.hover);
		const	screen = corners.map(
			function(c)
			{
				return (workspace_world_to_screen(c.x, c.y));
			}
		);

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

	for (const mark of editor.gap_marks || [])
	{
		const	a = workspace_world_to_screen(mark.x1, mark.y1);
		const	b = workspace_world_to_screen(mark.x2, mark.y2);

		measures.push(
			{
				x1: a.x, y1: a.y, x2: b.x, y2: b.y,
				value: Math.round(Math.hypot(mark.x2 - mark.x1, mark.y2 - mark.y1)),
				gap: true
			}
		);
	}

	for (const measure of editor_measures())
	{
		const	a = workspace_world_to_screen(measure.x1, measure.y1);
		const	b = workspace_world_to_screen(measure.x2, measure.y2);

		measures.push(
			{
				x1: a.x,
				y1: a.y,
				x2: b.x,
				y2: b.y,
				value: measure.value,
				dashed: measure.dashed
			}
		);
	}

	let	drop = null;

	if (editor.drop_target)
	{
		/*
		**	Drawn along the target itself, turned with it.
		*/

		const	screen = editor_corners(editor.drop_target).map(
			function(c){return (workspace_world_to_screen(c.x, c.y));}
		);

		drop = {
			object: editor.drop_target,
			angle: editor_world_angle(editor.drop_target),
			x: screen[0].x,
			y: screen[0].y,
			width: Math.hypot(screen[1].x - screen[0].x, screen[1].y - screen[0].y),
			height: Math.hypot(screen[3].x - screen[0].x, screen[3].y - screen[0].y)
		};
	}

	let	pick = null;

	if (typeof(import_can) === "function" && IMPORT.rect)
	{
		const	a = workspace_world_to_screen(IMPORT.rect.x, IMPORT.rect.y);
		const	b = workspace_world_to_screen(IMPORT.rect.x + IMPORT.rect.width,IMPORT.rect.y + IMPORT.rect.height);

		pick = {x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y};
	}

	let	scope = null;

	if (editor.scope)
	{
		const	screen = editor_corners(editor.scope).map(
			function(c){return (workspace_world_to_screen(c.x, c.y));}
		);

		scope = {
			angle: editor_world_angle(editor.scope),
			x: screen[0].x,
			y: screen[0].y,
			width: Math.hypot(screen[1].x - screen[0].x, screen[1].y - screen[0].y),
			height: Math.hypot(screen[3].x - screen[0].x, screen[3].y - screen[0].y)
		};
	}

	const	radii = frame && !editor.fast && editor.mode !== "space" ? editor_radius_zones(frame) : [];
	const	every_space = frame && !editor.fast && !tuning ? editor_space_zones(frame, true) : [];
	const	label_point = function(zone)
	{
		const	len = Math.hypot(zone.label_dx, zone.label_dy) || 1;
		const	clear = zone.radius + SETTINGS.radius_label_gap;

		return (
			{
				x: zone.cx + (zone.label_dx / len) * clear,
				y: zone.cy + (zone.label_dy / len) * clear,
				dir_x: zone.label_dx / len,
				dir_y: zone.label_dy / len
			}
		);
	};

	let	radius_hover = null;

	if (editor.mode === "radius")
	{
		for (const zone of radii)
			if (zone.name === editor.handle)
			{
				const	point = label_point(zone);

				radius_hover = {
					x: point.x,
					y: point.y,
					dir_x: point.dir_x,
					dir_y: point.dir_y,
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

	return (
		{
			frame: screen_frame,
			rects: rects,
			flats: flats,
			loading: editor_pages_loading(),
			handles: frame && !editor.fast ? editor_handle_rects(frame) : [],
			rotates: frame && !editor.fast ? editor_rotate_zones(frame) : [],
			radii: radii,
			spaces: every_space.filter(function(zone){return (zone.shown);}),
			space_ghosts: frame ? editor_space_ghosts(frame, every_space) : [],
			tidy: typeof(tidy_overlay) === "function" ? tidy_overlay() : null,
			pivot: typeof(pivot_overlay) === "function" ? pivot_overlay() : null,
			insert: typeof(autolayout_drop_line) === "function" ? autolayout_drop_line() : null,
			space_drag: space_drag,
			space_focus: space_focus,
			margins: margins,
			paddings: paddings,
			space_label: space_label,
			gaps: gaps,
			guides: guides,
			measures: measures,
			marquee: marquee,
			pick: pick,
			drop: drop,
			hover: hover,
			scope: scope,
			mode: editor.mode,
			busy: editor_clone_job_busy(frame ? screen_frame : null),
			rotation: editor.selection.length === 1 ? editor.selection[0].rotation : editor.rotate_value,
			radius: editor.radius_value,
			radius_hover: radius_hover,
			editing: editor.editing_text ? editor.editing_text.object : null,
			using: editor.media ? true : false
		}
	);
}

function
	editor_handle_at(client_x, client_y)
{
	if (editor.fast)
		return (null);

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
	const	point = editor_rotate_point(wx, wy, frame.center.x, frame.center.y, -frame.angle);
	const	cx = (name.indexOf("w") >= 0 ? -1 : 1) * frame.width / 2;
	const	cy = (name.indexOf("n") >= 0 ? -1 : 1) * frame.height / 2;
	const	dx = -Math.sign(cx) || 1;
	const	dy = -Math.sign(cy) || 1;
	const	along_x = ((point.x - frame.center.x) - cx) * dx;
	const	along_y = ((point.y - frame.center.y) - cy) * dy;

	return ((along_x + along_y) / 2 * workspace.camera.zoom);
}

function
	editor_rotate_at(client_x, client_y)
{
	if (editor.fast)
		return (null);

	const	frame = editor_frame();

	if (!frame)
		return (null);

	const	rect = workspace_viewport_rect();
	const	x = client_x - rect.left;
	const	y = client_y - rect.top;

	for (const zone of editor_rotate_zones(frame))
	{
		if (Math.hypot(x - zone.cx, y - zone.cy) <= zone.radius)
			return (zone.name);
	}

	return (null);
}

/*
**	Resizing a turned selection: the same as an upright one, but along the
**	frame's own axes. Each object (turned with the frame, give or take
**	quarter turns) has its middle moved and its sides scaled along them;
**	turned over on an axis, it flips on its own matching axis.
*/

function
	editor_resize_turned(frame, handle, world, event)
{
	const	radians = frame.angle * Math.PI / 180;
	const	c = Math.cos(radians);
	const	s = Math.sin(radians);
	const	to_u = function(x, y){return (x * c + y * s);};
	const	to_v = function(x, y){return (-x * s + y * c);};
	const	base_left = to_u(frame.corners[0].x, frame.corners[0].y);
	const	base_top = to_v(frame.corners[0].x, frame.corners[0].y);
	const	base_right = base_left + frame.width;
	const	base_bottom = base_top + frame.height;
	const	pu = to_u(world.x, world.y);
	const	pv = to_v(world.x, world.y);
	const	box = {left: base_left, top: base_top, right: base_right, bottom: base_bottom};
	const	cu = base_left + frame.width / 2;
	const	cv = base_top + frame.height / 2;

	if (handle.indexOf("w") >= 0)
		box.left = pu;

	if (handle.indexOf("e") >= 0)
		box.right = pu;

	if (handle.indexOf("n") >= 0)
		box.top = pv;

	if (handle.indexOf("s") >= 0)
		box.bottom = pv;

	if (event.altKey)
	{
		if (handle.indexOf("w") >= 0)
			box.right = cu + (cu - box.left);

		if (handle.indexOf("e") >= 0)
			box.left = cu - (box.right - cu);

		if (handle.indexOf("n") >= 0)
			box.bottom = cv + (cv - box.top);

		if (handle.indexOf("s") >= 0)
			box.top = cv - (box.bottom - cv);
	}

	if (event.shiftKey && frame.width > 0 && frame.height > 0)
	{
		const	fit = editor_resize_aspect(box, handle, frame.width, frame.height, event.altKey);

		box.left = fit.left;
		box.right = fit.right;
		box.top = fit.top;
		box.bottom = fit.bottom;
	}

	const	sx = frame.width > 0 ? (box.right - box.left) / frame.width : 1;
	const	sy = frame.height > 0 ? (box.bottom - box.top) / frame.height : 1;
	const	anchor_u = (
		event.altKey ? cu
		: (handle.indexOf("w") >= 0 ? base_right : (handle.indexOf("e") >= 0 ? base_left : cu))
	);
	const	anchor_v = (
		event.altKey ? cv
		: (handle.indexOf("n") >= 0 ? base_bottom : (handle.indexOf("s") >= 0 ? base_top : cv))
	);

	for (let i = 0; i < editor.selection.length; i++)
	{
		const	object = editor.selection[i];
		const	base = editor.origin_geometry[i];
		const	was = editor_frame_turned_box(
			Object.assign({}, base, {parent: object.parent}), frame.angle, c, s
		);
		const	nu = anchor_u + (was.cu - anchor_u) * sx;
		const	nv = anchor_v + (was.cv - anchor_v) * sy;
		const	own_x = was.odd ? Math.abs(sy) : Math.abs(sx);
		const	own_y = was.odd ? Math.abs(sx) : Math.abs(sy);
		const	width = Math.max(1, base.width * own_x);
		const	height = Math.max(1, base.height * own_y);
		const	centre = editor_to_local(object.parent, nu * c - nv * s, nu * s + nv * c);

		object.width = width;
		object.height = height;
		object.x = centre.x - width / 2;
		object.y = centre.y - height / 2;
		object.rotation = base.rotation || 0;
		object.flip_x = ((was.odd ? sy : sx) < 0) !== !!base.flip_x;
		object.flip_y = ((was.odd ? sx : sy) < 0) !== !!base.flip_y;

		if (event.ctrlKey)
			editor_resize_children(object, base, own_x, own_y);
		else
			for (let k = 0; k < object.children.length; k++)
				editor_restore(object.children[k], base.children[k]);
	}

	editor_commit_selection();
	workspace_bake_objects(editor.selection);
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
		const	keep_x = editor_same(sx, 1);
		const	keep_y = editor_same(sy, 1);

		child.width = keep_x ? snapshot.width : Math.max(1, editor_round(cw));
		child.height = keep_y ? snapshot.height : Math.max(1, editor_round(ch));
		child.x = (
			keep_x ? snapshot.x : editor_round(sx >= 0
			? snapshot.x * sx
			: width - (snapshot.x + snapshot.width) * -sx)
		);
		child.y = (
			keep_y ? snapshot.y : editor_round(sy >= 0
			? snapshot.y * sy
			: height - (snapshot.y + snapshot.height) * -sy)
		);

		if (snapshot.font_size !== undefined)
			child.font_size = snapshot.font_size * Math.min(Math.abs(sx), Math.abs(sy));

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
	{
		return (
			{
				left: cx - fw / 2, right: cx + fw / 2,
				top: cy - fh / 2, bottom: cy + fh / 2
			}
		);
	}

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
	editor_same(a, b)
{
	return (Math.abs(a - b) < 1e-9);
}

function
	editor_resize_span(a, b, base_a, base_b)
{
	const	fixed_a = editor_same(a, base_a);
	const	fixed_b = editor_same(b, base_b);

	if (fixed_a && fixed_b)
		return ({low: Math.min(base_a, base_b), high: Math.max(base_a, base_b)});

	if (fixed_a || fixed_b)
	{
		const	anchor = fixed_a ? base_a : base_b;
		const	moving = fixed_a ? b : a;
		const	side = moving > anchor ? 1 : (moving < anchor ? -1 : (fixed_a ? 1 : -1));
		let		edge = editor_round(moving);

		if ((edge - anchor) * side < 1)
			edge = anchor + side;

		return ({low: Math.min(anchor, edge), high: Math.max(anchor, edge)});
	}

	const	mid = (a + b) / 2;
	const	was = Math.abs(base_b - base_a) / 2;
	const	half = Math.max(0.5, was + editor_round(Math.abs(b - a) / 2 - was));

	return ({low: mid - half, high: mid + half});
}

function
	editor_scale_span(a, b, base_a, base_b)
{
	if (editor_same(a, base_a) && editor_same(b, base_b))
		return ({low: base_a, high: base_b});

	const	low = Math.min(a, b);
	const	high = Math.max(a, b);
	const	size = Math.max(1, editor_round(high - low));

	if (editor_same(low, base_a))
		return ({low: base_a, high: base_a + size});

	if (editor_same(high, base_b))
		return ({low: base_b - size, high: base_b});

	const	start = editor_round(low);

	return ({low: start, high: start + size});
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
		const	fit = editor_resize_aspect(box, handle, base.width, base.height, event.altKey);

		box.left = fit.left;
		box.right = fit.right;
		box.top = fit.top;
		box.bottom = fit.bottom;
	}

	const	sx = base.width  > 0 ? (box.right - box.left) / base.width  : 1;
	const	sy = base.height > 0 ? (box.bottom - box.top) / base.height : 1;
	let		left = box.left;
	let		right = box.right;
	let		top = box.top;
	let		bottom = box.bottom;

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

	const	span_x = editor_resize_span(box.left, box.right, box.base_left, box.base_right);
	const	span_y = editor_resize_span(box.top, box.bottom, box.base_top, box.base_bottom);
	const	width = span_x.high - span_x.low;
	const	height = span_y.high - span_y.low;

	object.width = width;
	object.height = height;

	if (!base.rotation)
	{
		object.x = span_x.low;
		object.y = span_y.low;
	}
	else
	{
		const	offset = editor_rotate_point(
			(span_x.low + span_x.high) / 2 - cx,
			(span_y.low + span_y.high) / 2 - cy,
			0, 0, base.rotation
		);

		object.x = cx + offset.x - width / 2;
		object.y = cy + offset.y - height / 2;
	}

	/*
	**	A handle dragged past the opposite edge turns the object over on
	**	that axis (the box itself is already mirrored by the spans above).
	*/

	object.flip_x = (sx < 0) !== !!base.flip_x;
	object.flip_y = (sy < 0) !== !!base.flip_y;

	if (event.ctrlKey)
	{
		if (base.font_size !== undefined)
			object.font_size = base.font_size * Math.min(Math.abs(sx), Math.abs(sy));

		editor_resize_children(object, base, Math.abs(sx), Math.abs(sy));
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

	editor_history_push(
		{
			undo: function(){object.css = Object.assign({}, before);},
			redo: function(){object.css = Object.assign({}, after);}
		}
	);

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
	editor_history_push(
		{
			undo: function(){object.css = Object.assign({}, before);},
			redo: function(){object.css = Object.assign({}, after);}
		}
	);
	workspace_bake();
	editor_notify();
}

/*
**	Taking an object out of its parent's layout (flex, grid, text flow) so
**	it can be placed freely, where it stands. Its own style attribute is
**	kept with it, so that putting it back in the layout (undo) gives back
**	exactly what laid it out.
*/

function
	editor_unflow(object)
{
	if (!object || !object.flow || !object.dom)
		return (false);

	workspace_measure(object);
	object.flow_style = object.dom.getAttribute("style") || "";
	object.flow = false;
	object.x = Math.round(object.x);
	object.y = Math.round(object.y);
	object.width = Math.max(1, Math.round(object.width));
	object.height = Math.max(1, Math.round(object.height));
	object.css = layout_default_object(object);
	workspace_bake_subtree(object);
	editor_settle(object.parent);
	workspace_update();
	return (true);
}

/*
**	A box whose size follows its content (a hugging layout) grows or shrinks
**	when a child leaves or joins it. The model takes the new size, and a
**	turned box keeps its turned top left corner where it was (CSS turns it
**	about its middle, so it would otherwise slide along with every change).
**	A laid-out box passes it on to the first placed box above it.
*/

function
	editor_settle(box)
{
	while (box && box.flow)
		box = box.parent;

	if (!box || !box.dom || box.type === "page" || box.type === "pdf" || !box.dom.isConnected)
		return (false);

	const	live = el_local(box.dom);

	if (!live.width && !live.height)
		return (false);

	if (Math.abs(live.width - box.width) < 0.5 && Math.abs(live.height - box.height) < 0.5)
		return (false);

	if (box.rotation)
	{
		const	corner = editor_rotate_point(
			box.x, box.y, box.x + box.width / 2, box.y + box.height / 2, box.rotation
		);
		const	turned = editor_rotate_point(-live.width / 2, -live.height / 2, 0, 0, box.rotation);

		box.x = corner.x - live.width / 2 - turned.x;
		box.y = corner.y - live.height / 2 - turned.y;
	}

	box.width = live.width;
	box.height = live.height;
	layout_commit(box);
	workspace_bake_subtree(box);
	return (true);
}

/*
**	The other way: back into the layout, with the style it had there.
*/

function
	editor_reflow(object, style, css)
{
	if (!object || object.flow || !object.dom)
		return ;

	object.flow = true;
	object.css = css ? Object.assign({}, css) : null;

	if (style)
		object.dom.setAttribute("style", style);
	else
		object.dom.removeAttribute("style");

	object.dom.classList.remove("obj_placed");
	editor_settle(object.parent);
}

/*
**	The start of moving the selection (past the drag threshold, or a child
**	dragged out of its parent's layout).
*/

function
	editor_move_begin(event)
{
	/*
	**	A child laid out by its parent is taken out of the layout first;
	**	where it started is kept as it was in the layout, so cancel and undo
	**	put it back there.
	*/

	const	laid = editor.selection.map(
		function(object){return (object.flow ? editor_capture(object) : null);}
	);

	editor.mode = "move";
	editor_pin_selection();
	editor_capture_origin();

	for (let i = 0; i < laid.length; i++)
	{
		if (laid[i])
			editor.origin_geometry[i] = laid[i];
	}

	editor.move_base = (
		editor_weight(editor.selection) >= FAST_MOVE.min
		? editor.selection.map(editor_capture_model)
		: editor.selection.map(editor_capture)
	);
	editor.move_laid = laid.some(function(state){return (!!state);}) ? laid : null;
	editor.move_alt = event.altKey;
	editor.move_axis = null;

	const	fast_ok = editor_fast_eligible(editor.selection);
	const	fast_box = fast_ok ? editor_model_aabb(editor.selection) : null;

	if (event.altKey && fast_ok && editor_clone_job_wanted(editor.selection))
		editor_clone_job_start(editor.selection.slice());
	else if (event.altKey)
	{
		const	copies = [];

		workspace_batch_start();

		for (const object of editor.selection)
			copies.push(editor_clone(object, object.parent, undefined));

		workspace_batch_flush();
		editor.duplicated = copies;
		editor.clone_sources = editor.selection.slice();
		editor_move_relay(editor.clone_sources);
		editor.selection = copies;
		editor_capture_origin();
	}

	if (fast_ok)
		editor_fast_begin(fast_box);
}

/*
**	Alt + drag on a laid-out child: the copy is what moves, so the original
**	goes straight back into its layout, as it was (editor.move_laid holds
**	how each object of the drag stood there, null for placed ones).
*/

function
	editor_move_relay(sources)
{
	const	laid = editor.move_laid;

	if (!laid || laid.length !== sources.length)
		return ;

	const	back = [];

	for (let i = 0; i < sources.length; i++)
	{
		if (laid[i] && !sources[i].flow)
		{
			editor_restore(sources[i], laid[i]);
			back.push(sources[i]);
		}
	}

	if (back.length)
	{
		workspace_bake_objects(back);
		workspace_update();
	}
}

function
	editor_pin_selection()
{
	/*
	**	How each laid-out object stood in its layout is kept first, so that
	**	cancel and undo (editor_capture_origin, the nudge) put it back there.
	*/

	editor.pin_laid = {
		objects: editor.selection.slice(),
		captures: editor.selection.map(
			function(object){return (object.flow ? editor_capture(object) : null);}
		)
	};

	for (const object of editor.selection)
	{
		if (object.flow)
			editor_unflow(object);
	}
}

function
	editor_pin_restore(captures)
{
	const	pin = editor.pin_laid;

	editor.pin_laid = null;

	if (!pin || pin.objects.length !== captures.length)
		return (captures);

	for (let i = 0; i < pin.objects.length; i++)
	{
		if (pin.objects[i] !== editor.selection[i])
			return (captures);
	}

	for (let i = 0; i < pin.captures.length; i++)
	{
		if (pin.captures[i])
			captures[i] = pin.captures[i];
	}

	return (captures);
}

function
	editor_capture_origin()
{
	editor.origin_geometry = editor_pin_restore(
		editor.selection.map(
			editor_weight(editor.selection) >= FAST_MOVE.min
			? editor_capture_model
			: editor_capture
		)
	);
	editor.origin_world = editor.selection.map(
		function(object)
		{
			return (editor_to_world(object.parent, object.x, object.y));
		}
	);

	editor.origin_parents = editor.selection.map(
		function(object)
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

	if (editor.mode === "tidy")
		return (typeof(tidy_cancel) === "function" ? tidy_cancel() : false);

	if (editor.mode === "pivot")
		return (typeof(pivot_cancel) === "function" ? pivot_cancel() : false);

	editor.rotate_pivot = null;

	if (editor.mode === "space")
	{
		const	space = editor.space;

		if (space && space.object)
			editor_space_apply(space.object, space.kind, space.start, space.shape);

		editor.space = null;
		editor.mode = "idle";
		workspace_bake();
		editor_notify();
		return (true);
	}

	if (
		editor.mode === "move" || editor.mode === "resize" ||
		editor.mode === "rotate" || editor.mode === "radius"
	)
	{
		editor_clone_job_cancel();
		editor_fast_end(null);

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

			editor.selection = (
				editor.clone_sources ? editor.clone_sources.slice()
				: objects.filter(
					function(object)
					{
						return (editor.duplicated.indexOf(object) < 0);
					}
				)
			);
		}
	}

	if (
		editor.pointer_id !== null &&
		workspace.shield.releasePointerCapture &&
		workspace.shield.hasPointerCapture(editor.pointer_id)
	)
		workspace.shield.releasePointerCapture(editor.pointer_id);

	editor.pointer_id = null;
	editor.duplicated = null;
	editor.clone_sources = null;
	editor.move_base = null;
	editor.move_laid = null;
	editor.marquee = null;
	editor.rect_cache = null;
	editor.drop_target = null;
	editor.flow_drop = null;
	editor.guides = [];
	editor.gap_marks = [];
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
	let		found = false;

	for (const page of awake)
	{
		if (editor_inside(page, world.x, world.y))
			found = true;
	}

	if (!found)
		return (false);

	const	point = {x: world.x, y: world.y};

	editor.hold_timer = setTimeout(
		function()
		{
			editor.hold_timer = null;

			if (editor.mode !== "press")
				return ;

			if (editor_activate(point))
			{
				editor.activated = true;
				editor_notify();
			}
		},
		SETTINGS.hold_to_activate
	);
	return (true);
}

function
	editor_pointer_down(event)
{
	editor_nudge_commit();
	editor_pointer_move_flush();

	/*
	**	Clicking while dropped copies are still being made (deselecting,
	**	picking something else) lets them carry on in the background. Only a
	**	press on one of those copies needs them finished first.
	*/

	if (editor.clone_job)
	{
		const	job = editor.clone_job;

		if (!job.dropped)
			editor_clone_job_run_all();
		else
		{
			job.touched = true;

			if (editor_clone_job_under(job, event))
				editor_clone_job_run_all();
		}
	}

	if (workspace.is_panning || workspace.space)
		editor.panned_at = Date.now();

	if (event.button !== 0 || workspace.is_panning || workspace.space)
		return ;

	if (typeof(tools_press) === "function" && tools_press(event))
		return ;

	editor.rect_cache = new Map();

	if (editor.editing_text)
	{
		const	editing = editor.editing_text.object;
		const	point = workspace_screen_to_world(event.clientX, event.clientY);

		/*
		**	Turned with the text (not its upright box), so a click anywhere
		**	on a turned text moves the caret there.
		*/

		if (editor_inside_object(editing, point.x, point.y))
			return ;

		const	next = editor_hit(point.x, point.y);

		editor_text_edit_end();

		if (next && next !== editing && next.type === "text")
		{
			event.preventDefault();

			/*
			**	This press is the first click of the new edit: a second one
			**	makes a double click there (textedit_down counts it).
			*/

			editor.text_press = {time: Date.now(), x: event.clientX, y: event.clientY};
			editor_select([next], false);
			editor_text_edit_start(next, event.clientX, event.clientY);

			const	selection = next.dom.ownerDocument.getSelection();

			if (selection && selection.anchorNode)
			{
				editor.text_sweep = {object: next, node: selection.anchorNode, offset: selection.anchorOffset};

				try
				{
					workspace.shield.setPointerCapture(event.pointerId);
				}
				catch (error)
				{}
			}

			return ;
		}
	}

	if (editor.media)
	{
		const	point = workspace_screen_to_world(event.clientX, event.clientY);

		if (editor_inside_object(editor.media, point.x, point.y))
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
	editor.gap_marks = [];

	try
	{
		if (workspace.shield.setPointerCapture)
			workspace.shield.setPointerCapture(event.pointerId);
	}
	catch (error)
	{}

	const	press_rect = workspace_viewport_rect();

	editor.space_point = {
		x: event.clientX - press_rect.left,
		y: event.clientY - press_rect.top
	};

	/*
	**	The pivot comes before anything under it.
	*/

	if (typeof(pivot_press) === "function" && pivot_press(event))
		return ;

	const	space = editor_space_at(event.clientX, event.clientY);

	if (space)
	{
		const	object = editor.selection[0];
		const	rect = workspace_viewport_rect();
		const	axes = editor_frame_axes(editor_frame());

		/*
		**	A margin or padding follows its edge's normal; a gap follows the
		**	element's own x (column gap) or y (row gap) axis, so dragging
		**	right or down opens it.
		*/

		const	out = (
			space.kind === "gap"
			? (space.side === "column" ? axes.ux : axes.uy)
			: editor_space_axis(axes, space.side).normal
		);

		editor.mode = "space";
		editor.space_hold = space.name;
		editor.space = {
			side: space.side,
			kind: space.kind,
			start: editor_space_start(object, space.kind),
			shape: editor_capture_model(object),
			object: object,
			value: space.value,
			origin: {
				x: event.clientX - rect.left,
				y: event.clientY - rect.top
			},
			out: out
		};

		editor_capture_origin();
		editor_notify();
		return ;
	}

	if (typeof(tidy_press) === "function" && tidy_press(event))
		return ;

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
		/*
		**	One laid-out object turning about its own middle stays in its
		**	layout (a turn does not move its box); anything else that turns
		**	moves, so it is taken out first.
		*/

		const	only = editor.selection.length === 1 ? editor.selection[0] : null;
		const	still = (
			only && only.flow &&
			(!only.pivot || (only.pivot.x === 0.5 && only.pivot.y === 0.5))
		);

		if (!still)
			editor_pin_selection();

		const	frame = editor_frame();
		const	pivot = typeof(pivot_world) === "function" ? (pivot_world() || frame.center) : frame.center;
		const	center = workspace_world_to_screen(pivot.x, pivot.y);
		const	rect = workspace_viewport_rect();

		editor.rotate_pivot = {x: pivot.x, y: pivot.y};
		editor.rotate_facing = cursor_facing_safe(frame, rotate);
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

	const	deep = editor_deep(event);
	const	hit = editor_hit(editor.start_world.x, editor.start_world.y);
	let		target = editor_resolve(hit, deep);

	/*
	**	A press inside the selection keeps it, so a drag moves it; a plain
	**	click there picks what was under the pointer (on release).
	*/

	editor.press_pick = null;

	if (!event.shiftKey && (!target || editor.selection.indexOf(target) < 0))
	{
		const	held = editor_selected_at(editor.start_world.x, editor.start_world.y);

		if (held)
		{
			if (target && target !== held)
				editor.press_pick = target;

			target = held;
		}
	}

	if (deep && typeof(import_take_at) === "function" &&
		hit && hit.type === "page")
	{
		const	lifted = import_take_at(hit, editor.start_world.x, editor.start_world.y);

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
		/*
		**	A press outside the object entered (Enter, double click) leaves
		**	it, up to the one around the press (the canvas at the top), so
		**	the box selects there.
		*/

		while (
			editor.scope &&
			!editor_inside_object(editor.scope, editor.start_world.x, editor.start_world.y)
		)
			editor.scope = editor.scope.parent || null;

		editor.mode = "marquee";

		if (!event.shiftKey)
			editor.selection = [];

		/*
		**	With Shift, the box toggles what it touches (see the drag).
		*/

		editor.marquee_base = editor.selection.slice();
		editor.marquee = {x: editor.start_world.x, y: editor.start_world.y, width: 0, height: 0};
		editor.rect_cache = new Map();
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

/*
**	Moving a large selection.
**
**	Baking every selected object on every pointer event rewrites thousands of
**	inline styles and lays the document out again each frame. While a large
**	selection is dragged, top level nodes are lifted into one composited
**	layer that is translated as a whole, so a frame costs no style, layout or
**	paint work. Nodes that cannot be lifted (inside a group or a page, or
**	holding a frame or media that a DOM move would reload) get the teo_drag
**	class and follow a single stylesheet rule, which only restyles the nodes
**	it matches. The model is written and baked once, on release.
*/

const	FAST_MOVE = {
	min: 30,
	page_weight: 25,
	style_id: "teo_drag_style",
	rule: ".teo_drag{translate:0px 0px !important;}"
};

/*
**	Alt + drag on a selection at least this large clones in the background,
**	a slice per frame, while a loading box stands in for the copies.
*/

const	CLONE_JOB = {
	min: 150,
	budget_ms: 8
};

const	FAST_STILL = {dx: 0, dy: 0, extra_x: 0, extra_y: 0, lock_x: false, lock_y: false};

function
	editor_now()
{
	return (typeof(performance) !== "undefined" ? performance.now() : Date.now());
}

function
	editor_fast_doc(object)
{
	if (!object || !object.dom || !object.dom.classList || object.flow)
		return (null);

	for (let node = object.parent; node; node = node.parent)
	{
		if (node.rotation)
			return (null);

		if (
			node.type !== "page" && node.bake_k &&
			(node.bake_k.x !== 1 || node.bake_k.y !== 1)
		)
			return (null);
	}

	return (object.dom.ownerDocument || null);
}

/*
**	How heavy a selection is to move or clone: every object in it, with
**	everything inside it. A page counts as a heavy object on its own (an
**	iframe to make), so a handful of full pages goes the same way as a few
**	hundred plain objects.
*/

function
	editor_weight(objects)
{
	let	total = 0;
	const	count = function(object)
	{
		total += object.type === "page" ? FAST_MOVE.page_weight : 1;

		for (const child of object.children)
			count(child);
	};

	for (const object of objects)
		count(object);

	return (total);
}

/*
**	A snapshot taken from the model alone. Measuring the DOM of every object
**	inside a large selection at press time was a stall of its own; the model
**	holds the same values once the objects are baked.
*/

function
	editor_capture_model(object)
{
	return (
		{
			x: object.x,
			y: object.y,
			width: object.width,
			height: object.height,
			rotation: object.rotation || 0,
			flip_x: !!object.flip_x,
			flip_y: !!object.flip_y,
			radius: object.radius,
			radius_corners: object.radius_corners ? Object.assign({}, object.radius_corners) : null,
			font_size: object.font_size,
			css: object.css ? Object.assign({}, object.css) : null,
			pivot: object.pivot ? Object.assign({}, object.pivot) : null,
			flow: !!object.flow,
			flow_style: object.flow && object.dom ? (object.dom.getAttribute("style") || "") : object.flow_style,
			children: object.children.map(editor_capture_model)
		}
	);
}

function
	editor_fast_eligible(objects)
{
	if (editor_weight(objects) < FAST_MOVE.min)
		return (false);

	for (const object of objects)
	{
		if (!editor_fast_doc(object))
			return (false);
	}

	return (true);
}

function
	editor_fast_vars(doc)
{
	const	offset = editor.fast.offset;
	const	rule = editor.fast.rules.get(doc);

	if (rule)
		rule.style.setProperty("translate", offset.x + "px " + offset.y + "px", "important");
}

function
	editor_fast_prepare(doc)
{
	const	fast = editor.fast;

	if (!fast || fast.docs.has(doc))
		return ;

	fast.docs.add(doc);

	try
	{
		let	style = doc.getElementById(FAST_MOVE.style_id);

		if (!style)
		{
			style = doc.createElement("style");
			style.id = FAST_MOVE.style_id;
			style.textContent = FAST_MOVE.rule;
			(doc.head || doc.documentElement).appendChild(style);
		}

		if (style.sheet && style.sheet.cssRules.length)
			fast.rules.set(doc, style.sheet.cssRules[0]);

		editor_fast_vars(doc);
	}
	catch (error) {}
}

function
	editor_fast_liftable(object)
{
	const	node = object.dom;

	if (object.parent || !node || !workspace_tile_is(node.parentNode))
		return (false);

	if (/^(IFRAME|VIDEO|AUDIO|OBJECT|EMBED)$/.test(node.tagName))
		return (false);

	/*
	**	A page copy starts as a placeholder div and becomes an iframe a few
	**	frames later; lifting it and putting it back would then move an
	**	iframe, which reloads it empty. So anything that is or holds a page
	**	(or media) stays where it is and follows the drag by the rule.
	*/

	if (editor_fast_holds_frame(object))
		return (false);

	return (!node.querySelector || !node.querySelector("iframe,video,audio,object,embed"));
}

function
	editor_fast_holds_frame(object)
{
	if (/^(page|pdf|video|audio)$/.test(object.type) || object.clone_pending)
		return (true);

	for (const child of object.children)
	{
		if (editor_fast_holds_frame(child))
			return (true);
	}

	return (false);
}

function
	editor_fast_layer()
{
	const	fast = editor.fast;

	if (!fast.layer)
	{
		fast.layer = document.createElement("div");
		fast.layer.className = "teo_drag_layer";
		fast.layer.style.transform = "translate(" + fast.offset.x + "px, " + fast.offset.y + "px)";
		workspace.content.appendChild(fast.layer);
	}

	return (fast.layer);
}

/*
**	Puts lifted nodes back where they were. Each one goes back in front of
**	the node that followed it; walking them from last to first (after the
**	ones that were last in line) means that node is always back already.
**	Nodes that followed each other go back together, in order, as one
**	fragment: putting thousands back one by one, each in front of the one
**	just put back, takes Chrome time growing with the square of the count.
*/

function
	editor_fast_drop_lifted(objects)
{
	const	fast = editor.fast;
	const	order = new Map();

	workspace.objects.forEach(function(object, index){order.set(object, index);});

	const	entries = objects
		.filter(function(object){return (fast.lifted.has(object));})
		.sort(function(a, b){return ((order.get(a) || 0) - (order.get(b) || 0));});

	/*
	**	Each node goes back into the tile it was lifted from (script.js),
	**	in front of the node that followed it there. A tile that is gone in
	**	the meantime (emptied and taken away) is left to workspace_tile_put.
	*/

	const	runs = [];
	const	strays = [];
	let		run = [];

	for (let i = 0; i < entries.length; i++)
	{
		const	place = fast.lifted.get(entries[i]);

		if (!place.tile.parentNode)
		{
			strays.push(entries[i]);
			continue ;
		}

		run.push(entries[i].dom);

		const	after = entries[i + 1];
		const	after_place = after ? fast.lifted.get(after) : null;

		if (
			!after || !after_place || after_place.tile !== place.tile ||
			place.next !== after.dom
		)
		{
			runs.push({nodes: run, next: place.next, tile: place.tile});
			run = [];
		}
	}

	for (let i = runs.length - 1; i >= 0; i--)
	{
		const	next = runs[i].next;
		const	tile = runs[i].tile;
		const	batch = document.createDocumentFragment();

		for (const node of runs[i].nodes)
			batch.appendChild(node);

		tile.insertBefore(batch, next && next.parentNode === tile ? next : null);
		workspace_tile_dirty(tile);
	}

	for (const object of strays)
	{
		const	index = order.get(object);

		if (index !== undefined)
			workspace_tile_put(object, index);
	}

	for (const object of entries)
		fast.lifted.delete(object);
}

function
	editor_fast_mark(object, on, discard)
{
	const	fast = editor.fast;
	const	node = object ? object.dom : null;

	if (!fast || !node || !node.classList)
		return ;

	if (!on)
	{
		fast.marked.delete(object);

		if (fast.lifted.has(object))
		{
			if (discard)
				fast.lifted.delete(object);
			else
				editor_fast_drop_lifted([object]);

			return ;
		}
	}
	else if (editor_fast_liftable(object))
	{
		fast.marked.add(object);
		fast.lifted.set(object, {tile: node.parentNode, next: node.nextSibling});
		editor_fast_layer().appendChild(node);
		return ;
	}
	else
	{
		editor_fast_prepare(node.ownerDocument);
		fast.marked.add(object);
	}

	workspace.painting = true;
	node.classList.toggle("teo_drag", on);

	if (object.watcher)
		object.watcher.takeRecords();

	workspace.painting = false;
}

function
	editor_fast_unmark_all(objects)
{
	const	fast = editor.fast;

	if (!fast)
		return ;

	editor_fast_drop_lifted(objects);

	for (const object of objects)
	{
		if (fast.marked.has(object))
			editor_fast_mark(object, false);
	}
}

function
	editor_fast_begin(box)
{
	editor.fast = {
		docs: new Set(),
		rules: new Map(),
		marked: new Set(),
		lifted: new Map(),
		layer: null,
		box: box,
		offset: {x: 0, y: 0},
		last: null,
		target_box: null
	};

	for (const object of editor.selection)
		editor_fast_mark(object, true);
}

function
	editor_fast_box()
{
	const	fast = editor.fast;

	return (
		{
			x: fast.box.x + fast.offset.x,
			y: fast.box.y + fast.offset.y,
			width: fast.box.width,
			height: fast.box.height
		}
	);
}

function
	editor_fast_apply(x, y)
{
	const	fast = editor.fast;

	if (fast.offset.x === x && fast.offset.y === y)
		return ;

	fast.offset = {x: x, y: y};

	if (fast.layer)
		fast.layer.style.transform = "translate(" + x + "px, " + y + "px)";

	for (const doc of fast.docs)
		editor_fast_vars(doc);
}

function
	editor_move_place(state)
{
	for (let i = 0; i < editor.selection.length; i++)
		editor_move_place_one(i, state);
}

function
	editor_move_place_one(i, state)
{
	{
		const	object = editor.selection[i];
		const	start = editor.origin_world[i];
		const	held = editor.origin_geometry[i];
		const	home = (
			held &&
			editor.origin_parents &&
			editor.origin_parents[i] &&
			object.parent === editor.origin_parents[i].parent
		);
		const	local = editor_to_local(
			object.parent,
			start.x + state.dx + state.extra_x,
			start.y + state.dy + state.extra_y
		);

		object.x = home && state.lock_x && !state.extra_x ? held.x : editor_round(local.x);
		object.y = home && state.lock_y && !state.extra_y ? held.y : editor_round(local.y);
	}
}

/*
**	Leaves the fast mode. With a state, the selection is placed where it was
**	shown and baked; without one, it goes back to where the model still is.
*/

function
	editor_fast_end(state)
{
	const	fast = editor.fast;

	if (!fast)
		return ;

	if (state)
		editor_move_place(state);

	editor_fast_unmark_all(Array.from(fast.marked));

	if (fast.layer && fast.layer.parentNode)
		fast.layer.parentNode.removeChild(fast.layer);

	editor.fast = null;

	for (const doc of fast.docs)
	{
		try
		{
			const	style = doc.getElementById(FAST_MOVE.style_id);

			if (style && style.parentNode)
				style.parentNode.removeChild(style);
		}
		catch (error) {}
	}

	if (state)
	{
		editor_commit_selection();
		workspace_bake_objects(editor.selection);
	}
}

/*
**	Dropping into another container moves the nodes to a new parent, which
**	the shared offset cannot show, so the drag goes back to the normal path.
*/

function
	editor_fast_strays(container)
{
	for (const object of editor.selection)
	{
		if (object.parent !== container)
			return (true);
	}

	const	job = editor.clone_job;

	if (job)
	{
		for (let i = job.next; i < job.sources.length; i++)
		{
			if (job.sources[i].parent !== container)
				return (true);
		}
	}

	return (false);
}

function
	editor_fast_exit()
{
	if (editor.clone_job)
		editor_clone_job_run_all();

	if (editor.fast)
		editor_fast_end(editor.fast.last || FAST_STILL);
}

/*
**	Shift + drag holds a move to the nearest of across, down and (with
**	SETTINGS.shift_diagonal) the diagonals. On a diagonal nothing snaps, or
**	it would pull the move off it.
*/

function
	editor_shift_hold(event, dx, dy)
{
	if (!event.shiftKey)
		return ({x: dx, y: dy, diagonal: false});

	const	ax = Math.abs(dx);
	const	ay = Math.abs(dy);

	if (SETTINGS.shift_diagonal && Math.min(ax, ay) > Math.max(ax, ay) * Math.tan(Math.PI / 8))
	{
		const	side = (ax + ay) / 2;

		return ({x: Math.sign(dx) * side, y: Math.sign(dy) * side, diagonal: true});
	}

	return (ax > ay ? {x: dx, y: 0, diagonal: false} : {x: 0, y: dy, diagonal: false});
}

function
	editor_fast_move(event, world)
{
	editor_move_toggle_alt(event.altKey);

	if (!editor.fast)
		return (false);

	let	dx = world.x - editor.start_world.x;
	let	dy = world.y - editor.start_world.y;

	const	held = editor_shift_hold(event, dx, dy);

	dx = held.x;
	dy = held.y;

	dx = editor_round(dx);
	dy = editor_round(dy);
	editor_move_cursor(event, dx, dy);

	const	exclude = editor.clone_sources ? editor.selection.concat(editor.clone_sources) : editor.selection;
	const	container = editor_container_at(world.x, world.y, exclude);

	editor.drop_target = container;

	if (editor_fast_strays(container))
	{
		editor_fast_exit();
		return (false);
	}

	const	hold_x = event.shiftKey && dx === 0;
	const	hold_y = event.shiftKey && dy === 0;
	const	lock_x = hold_x || held.diagonal;
	const	lock_y = hold_y || held.diagonal;
	const	base = editor.fast.box;
	const	moving = editor.selection;
	const	box = {x: base.x + dx, y: base.y + dy, width: base.width, height: base.height};
	const	even = editor_gap_snap(box, moving, lock_x, lock_y);
	const	snap = editor_snap_rect(box, moving, !!even.dx || lock_x, !!even.dy || lock_y, false);

	snap.dx += even.dx;
	snap.dy += even.dy;

	const	settled = {x: box.x + snap.dx, y: box.y + snap.dy, width: box.width, height: box.height};

	editor_snap_rect(settled, moving, !!even.dx || lock_x, !!even.dy || lock_y, false);
	editor_gap_snap(settled, moving, lock_x, lock_y);

	editor.fast.last = {
		dx: dx, dy: dy,
		extra_x: snap.dx, extra_y: snap.dy,
		lock_x: hold_x, lock_y: hold_y
	};
	editor_fast_apply(dx + snap.dx, dy + snap.dy);
	editor_notify();
	return (true);
}

/*
**	Background cloning. The copies are made a slice per frame, inside the
**	frame budget, and join the selection as they are made; the dragged box
**	stays full size with a loading animation until the last one exists.
*/

function
	editor_clone_job_wanted(sources)
{
	return (editor_weight(sources) >= CLONE_JOB.min);
}

function
	editor_clone_job_start(sources)
{
	const	job = {
		sources: sources,
		bases: (
			editor.move_base && editor.move_base.length === sources.length
			? editor.move_base.slice()
			: sources.map(editor_capture)
		),
		next: 0,
		copies: [],
		origin_geometry: [],
		origin_world: [],
		origin_parents: [],
		dropped: false,
		final: null,
		frame: null
	};

	editor.clone_job = job;
	editor.clone_sources = sources;
	editor.duplicated = job.copies;
	editor.selection = job.copies;
	editor.origin_geometry = job.origin_geometry;
	editor.origin_world = job.origin_world;
	editor.origin_parents = job.origin_parents;
	job.frame = requestAnimationFrame(editor_clone_job_step);
}

function
	editor_clone_job_chunk(deadline)
{
	const	job = editor.clone_job;
	const	made = [];

	workspace_batch_start();

	while (job.next < job.sources.length)
	{
		if (deadline !== null && made.length && editor_now() >= deadline)
			break ;

		const	source = job.sources[job.next];
		const	base = job.bases[job.next];

		job.next++;

		const	copy = editor_clone(source, source.parent, undefined);

		if (copy)
			made.push({copy: copy, source: source, base: base});
	}

	workspace_batch_flush();

	editor_clone_job_as(
		job,
		function()
		{
			for (const entry of made)
			{
				const	copy = entry.copy;
				const	list = copy.parent ? copy.parent.children : workspace.objects;

				job.copies.push(copy);
				job.origin_geometry.push(entry.base);
				job.origin_world.push(editor_to_world(entry.source.parent, entry.source.x, entry.source.y));
				job.origin_parents.push({parent: copy.parent, index: list.lastIndexOf(copy)});

				if (editor.fast)
					editor_fast_mark(copy, true);

				if (job.dropped)
					editor_move_place_one(job.copies.length - 1, job.final || FAST_STILL);
			}
		}
	);

	return (made.length);
}

function
	editor_clone_job_step()
{
	const	job = editor.clone_job;

	if (!job)
		return ;

	job.frame = null;
	editor_clone_job_chunk(editor_now() + CLONE_JOB.budget_ms);

	if (job.next < job.sources.length)
	{
		job.frame = requestAnimationFrame(editor_clone_job_step);
		editor_notify();
		return ;
	}

	editor_clone_job_done();
}

function
	editor_clone_job_run_all()
{
	const	job = editor.clone_job;

	if (!job)
		return ;

	if (job.frame !== null)
	{
		cancelAnimationFrame(job.frame);
		job.frame = null;
	}

	editor_clone_job_chunk(null);
	editor_clone_job_done();
}

function
	editor_clone_job_cancel()
{
	const	job = editor.clone_job;

	if (!job)
		return ;

	if (job.frame !== null)
		cancelAnimationFrame(job.frame);

	job.frame = null;
	editor.clone_job = null;
}

function
	editor_clone_job_done()
{
	const	job = editor.clone_job;

	if (!job)
		return ;

	if (job.frame !== null)
		cancelAnimationFrame(job.frame);

	job.frame = null;

	if (!job.dropped)
	{
		editor.clone_job = null;
		editor_notify();
		return ;
	}

	job.done = true;
	editor_clone_job_settle(job);
}

/*
**	The finished copies are committed once nothing else is being dragged,
**	so a drop never lands in the middle of another move or resize.
*/

function
	editor_clone_job_settle(job)
{
	if (editor.clone_job !== job)
		return ;

	if (editor.mode !== "idle")
	{
		requestAnimationFrame(function(){editor_clone_job_settle(job);});
		return ;
	}

	editor.clone_job = null;
	editor_clone_job_commit(job);
	editor_notify();
}

/*
**	Runs fn with the job's copies standing in as the selection (and the fast
**	drag state they are drawn with), then puts back whatever was there.
*/

function
	editor_clone_job_as(job, fn)
{
	if (!job.dropped)
	{
		fn();
		return ;
	}

	const	saved = {
		fast: editor.fast,
		selection: editor.selection,
		geometry: editor.origin_geometry,
		world: editor.origin_world,
		parents: editor.origin_parents
	};

	editor.fast = job.fast;
	editor.selection = job.copies;
	editor.origin_geometry = job.origin_geometry;
	editor.origin_world = job.origin_world;
	editor.origin_parents = job.origin_parents;

	try
	{
		fn();
	}
	finally
	{
		job.fast = editor.fast;
		editor.fast = saved.fast;
		editor.selection = saved.selection;
		editor.origin_geometry = saved.geometry;
		editor.origin_world = saved.world;
		editor.origin_parents = saved.parents;
	}
}

function
	editor_clone_job_under(job, event)
{
	if (!job.copies.length)
		return (false);

	const	world = workspace_screen_to_world(event.clientX, event.clientY);
	const	hit = typeof(editor_hit) === "function" ? editor_hit(world.x, world.y) : null;

	if (!hit)
		return (false);

	const	copies = new Set(job.copies);

	for (let node = hit; node; node = node.parent)
	{
		if (copies.has(node))
			return (true);
	}

	return (false);
}

/*
**	Page copies whose contents are still being filled in (PAGE_CLONE_QUEUE)
**	get the same loading box, over where each page is drawn right now.
*/

function
	editor_pages_loading()
{
	if (typeof(PAGE_CLONE_QUEUE) === "undefined" || !PAGE_CLONE_QUEUE.items.length)
		return ([]);

	const	out = [];
	const	view = workspace_visible_bounds(0);
	const	job = editor.clone_job;
	const	fasts = [editor.fast, job ? job.fast : null];

	for (const entry of PAGE_CLONE_QUEUE.items)
	{
		const	page = entry.twin;

		if (!page || page.detached || !page.dom || !page.dom.isConnected)
			continue ;

		const	box = editor_aabb([page]);
		let		dx = 0;
		let		dy = 0;

		for (const fast of fasts)
		{
			if (fast && fast.marked.has(page))
			{
				dx = fast.offset.x;
				dy = fast.offset.y;
			}
		}

		const	x0 = box.x + dx;
		const	y0 = box.y + dy;

		if (x0 > view.max_x || y0 > view.max_y || x0 + box.width < view.min_x || y0 + box.height < view.min_y)
			continue ;

		const	a = workspace_world_to_screen(x0, y0);
		const	b = workspace_world_to_screen(x0 + box.width, y0 + box.height);

		out.push({x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y});
	}

	return (out);
}

function
	editor_clone_job_busy(frame)
{
	const	job = editor.clone_job;

	if (!job)
		return (null);

	if (!job.dropped)
		return (frame);

	const	fast = job.fast;

	if (!fast)
		return (null);

	const	a = workspace_world_to_screen(fast.box.x + fast.offset.x, fast.box.y + fast.offset.y);
	const	b = workspace_world_to_screen(
		fast.box.x + fast.offset.x + fast.box.width,
		fast.box.y + fast.offset.y + fast.box.height
	);

	return ({x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y});
}

/*
**	Undo while dropped copies are still being made takes the whole clone
**	back: the job stops and every copy made so far is removed.
*/

function
	editor_clone_job_discard(job)
{
	if (job.frame !== null)
		cancelAnimationFrame(job.frame);

	job.frame = null;
	editor.clone_job = null;

	editor_clone_job_as(
		job,
		function()
		{
			for (const copy of job.copies)
				editor_fast_mark(copy, false, true);

			editor_fast_end(null);
		}
	);

	for (let i = job.copies.length - 1; i >= 0; i--)
		workspace_object_detach(job.copies[i]);

	workspace_update();
	editor_notify();
}

/*
**	The pointer was released before every copy existed: the copies are placed
**	where they were dropped, selected, and recorded as one step in history.
*/

function
	editor_clone_job_commit(job)
{
	const	objects = job.copies.slice();

	editor_clone_job_as(
		job,
		function()
		{
			if (editor.fast)
				editor_fast_end(job.final || FAST_STILL);
			else
			{
				editor_move_place(job.final || FAST_STILL);
				editor_commit_selection();
				workspace_bake_objects(objects);
			}
		}
	);

	/*
	**	The copies end up selected, unless the selection was changed while
	**	they were being made; then it is left as it was.
	*/

	if (!job.touched)
	{
		editor.selection = objects;
		editor.origin_geometry = job.origin_geometry;
		editor.origin_world = job.origin_world;
		editor.origin_parents = job.origin_parents;
	}

	const	after = objects.map(editor_capture);
	const	records = objects.map(
		function(object)
		{
			const	list = object.parent ? object.parent.children : workspace.objects;

			return ({object: object, parent: object.parent, index: list.indexOf(object)});
		}
	);

	editor_history_push(
		{
			undo: function()
			{
				for (let i = records.length - 1; i >= 0; i--)
					workspace_object_detach(records[i].object);
			},
			redo: function()
			{
				for (let i = 0; i < records.length; i++)
				{
					workspace_object_attach(records[i].object, records[i].parent, records[i].index);
					editor_restore(records[i].object, after[i]);
				}
			}
		}
	);

	editor_sync_focus();
}

/*
**	Whether an object stands somewhere else than place ({parent, index}):
**	another parent, or another spot among its siblings (a layout's order).
*/

function
	editor_moved_place(object, place)
{
	if (object.parent !== place.parent)
		return (true);

	const	list = object.parent ? object.parent.children : workspace.objects;

	return (list.indexOf(object) !== place.index);
}

/*
**	Moving shows the move arrow: with the duplicate mark while copying
**	(Alt), otherwise the one for the axis the move is held to (Shift).
**	Without an event (Alt pressed or let go) the last axis is kept.
*/

const	EDITOR_MOVE_CURSOR = {
	x: "move_horizontal", y: "move_vertical",
	ltrb: "move_cross_ltrb", lbrt: "move_cross_lbrt"	// the \ and / diagonals
};

function
	editor_move_cursor(event, dx, dy)
{
	if (event)
	{
		editor.move_axis = (
			!event.shiftKey ? null
			: (dx === 0) !== (dy === 0) ? (dx === 0 ? "y" : "x")
			: dx && Math.abs(dx) === Math.abs(dy) ? (dx * dy > 0 ? "ltrb" : "lbrt")
			: null
		);
	}

	if (typeof(cursor_css) !== "function")
		return ;

	workspace.shield.style.cursor = (
		editor.move_alt ? cursor_css("move_duplicate", null, "copy")
		: editor.move_axis ? cursor_css(EDITOR_MOVE_CURSOR[editor.move_axis], null, "move")
		: "move"
	);
}

function
	editor_move_toggle_alt(alt_key)
{
	if (editor.mode !== "move" || alt_key === editor.move_alt)
		return (false);

	const	fast = !!editor.fast;

	if (!alt_key)
	{
		const	originals = editor.clone_sources;

		editor_clone_job_cancel();

		for (const copy of editor.duplicated)
		{
			editor_fast_mark(copy, false, true);
			workspace_object_detach(copy);
		}

		editor.selection = originals;
		editor.duplicated = null;
		editor.clone_sources = null;

		/*
		**	Without Alt the originals move again: out of their layout, as
		**	at the start of the drag.
		*/

		if (editor.move_laid)
		{
			editor_pin_selection();
			workspace_update();
		}

		editor_capture_origin();

		if (fast)
		{
			for (const object of editor.selection)
				editor_fast_mark(object, true);
		}
	}
	else
	{
		/*
		**	Back where they started, under the parent they started in (the
		**	drag may have carried them into another one): the copies are made
		**	there, and the originals stay.
		*/

		const	homes = editor.origin_parents || [];

		for (let i = 0; i < editor.selection.length; i++)
		{
			const	object = editor.selection[i];
			const	home = homes[i];

			if (home && object.parent !== home.parent)
			{
				const	pages = editor_page_snapshot(object);

				workspace_object_detach(object);
				workspace_object_attach(object, home.parent, home.index);

				if (pages.length)
					editor_page_restore(pages);
			}

			editor_restore(object, editor.move_base[i]);
		}

		editor.drop_target = null;

		if (fast)
			editor_fast_unmark_all(editor.selection);
		else
			workspace_bake_objects(editor.selection);

		const	sources = editor.selection.slice();

		if (fast && editor_clone_job_wanted(sources))
			editor_clone_job_start(sources);
		else
		{
			const	copies = [];

			workspace_batch_start();

			for (const object of sources)
				copies.push(editor_clone(object, object.parent, undefined));

			workspace_batch_flush();
			editor.duplicated = copies;
			editor.clone_sources = sources;
			editor_move_relay(sources);
			editor.selection = copies;
			editor_capture_origin();

			if (fast)
			{
				for (const object of copies)
					editor_fast_mark(object, true);
			}
		}
	}

	editor.move_alt = alt_key;
	editor_move_cursor();

	if (fast)
	{
		editor_notify();
		return (true);
	}

	const	dx = editor_round(editor.last_world.x - editor.start_world.x);
	const	dy = editor_round(editor.last_world.y - editor.start_world.y);

	for (let i = 0; i < editor.selection.length; i++)
	{
		const	object = editor.selection[i];
		const	start = editor.origin_world[i];
		const	local = editor_to_local(object.parent, start.x + dx, start.y + dy);

		object.x = editor_round(local.x);
		object.y = editor_round(local.y);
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

	if (
		editor.mode !== "move" && editor.mode !== "resize" &&
		editor.mode !== "rotate" && editor.mode !== "space"
	)
		return (false);

	editor_pointer_move(
		{
			pointerId: editor.pointer_id,
			clientX: editor.last_client_x,
			clientY: editor.last_client_y,
			altKey: editor.alt,
			shiftKey: editor.shift,
			ctrlKey: editor.ctrl,
			metaKey: editor.ctrl,
			preventDefault: function() {}
		}
	);
	return (true);
}

/*
**	The cursor for what the pointer rests on while nothing is pressed, the
**	turning ones (resize, turn, corner radius, spacing) facing the way the
**	selection frame is turned (cursors.js).
*/

/*
**	Which way the turning cursor faces: out of its corner, turned with the
**	frame (the same while hovering and turning, so it does not jump on the
**	press; while turning it goes round by as much as the selection does).
*/

function
	cursor_facing_safe(frame, corner)
{
	return (typeof(cursor_facing) === "function" ? cursor_facing(frame, corner) : 0);
}

function
	editor_hover_cursor(on)
{
	const	art = typeof(cursor_css) === "function";
	const	frame = (on.handle || on.corner || on.rotate || on.space || on.tidy) ? editor_frame() : null;
	const	turn = frame && frame.angle ? frame.angle : 0;

	if (on.tidy)
	{
		if (on.tidy === "grab" || !art)
			return (on.tidy);

		return (cursor_css("gap", turn + (on.tidy === "ew-resize" ? 0 : 90), on.tidy));
	}

	if (on.pivot)
		return ("grab");

	if (on.handle)
		return (art ? cursor_css("resize", cursor_facing(frame, on.handle), HANDLE_CURSOR[on.handle]) : HANDLE_CURSOR[on.handle]);

	/*
	**	Padding: the arrow points in, from the side towards the middle;
	**	margin: out, away from it. Gaps (between columns or rows) get the
	**	double one.
	*/

	if (on.space)
	{
		const	side = on.space.side;
		const	across = side === "left" || side === "right" || side === "column";
		const	keyword = across ? "ew-resize" : "ns-resize";

		if (!art)
			return (keyword);

		if (side === "column" || side === "row")
			return (cursor_css("gap", turn + (across ? 0 : 90), keyword));

		const	inward = {left: 0, right: 180, top: 90, bottom: -90}[side] || 0;

		return (cursor_css("spacer", turn + inward + (on.space.kind === "margin" ? 180 : 0), keyword));
	}

	if (on.corner)
		return (art ? cursor_css("corner_radius", cursor_facing(frame, on.corner.name), "pointer") : "pointer");

	if (on.rotate)
		return (art ? cursor_css("rotate", cursor_facing(frame, on.rotate), "crosshair") : "crosshair");

	if (on.copy)
		return ("copy");

	return ("default");
}

function
	editor_pointer_move(event)
{
	if (typeof(event.clientX) === "number")
	{
		const	view = workspace_viewport_rect();

		editor.space_point = {
			x: event.clientX - view.left,
			y: event.clientY - view.top
		};
	}

	if (editor.pointer_id === null || event.pointerId !== editor.pointer_id)
	{
		if (workspace.is_panning || workspace.space)
		{
			workspace.shield.style.cursor = "";
			return ;
		}

		if (editor.editing_text)
		{
			if (editor_text_sweep(event))
				return ;

			const	point = workspace_screen_to_world(event.clientX, event.clientY);
			const	over = editor_hit(point.x, point.y);
			const	on_text = (
				editor_inside_object(editor.editing_text.object, point.x, point.y) ||
				(over && over.type === "text")
			);

			/*
			**	The I-beam stands with the text it is over.
			*/

			const	under = editor_inside_object(editor.editing_text.object, point.x, point.y) ? editor.editing_text.object : over;

			workspace.shield.style.cursor = (
				!on_text ? "default"
				: (typeof(cursor_css) === "function" && under ? cursor_css("text", editor_world_angle(under) + 90, "text") : "text")
			);
			return ;
		}

		if (typeof(tools_hover) === "function" && tools_hover(event))
			return ;

		if (editor.mode !== "idle")
			return ;

		let	dirty = false;

		if (event.altKey !== editor.alt)
		{
			editor.alt = event.altKey;
			dirty = true;
		}

		const	ctrl = event.ctrlKey || event.metaKey;
		const	deep = !ctrl;

		if (ctrl !== editor.ctrl)
		{
			editor.ctrl = ctrl;
			dirty = true;
		}

		dirty = true;

		const	pivot = typeof(pivot_at) === "function" && pivot_at(event.clientX, event.clientY);
		const	space = pivot ? null : editor_space_at(event.clientX, event.clientY);
		let		tidy = null;

		if (space || pivot)
			editor.tidy_hover = null;
		else if (typeof(tidy_hover) === "function")
			tidy = tidy_hover(event.clientX, event.clientY);

		const	handle = (space || tidy || pivot) ? null : editor_handle_at(event.clientX, event.clientY);
		const	corner = (handle || space) ? null : editor_radius_at(event.clientX, event.clientY);
		const	rotate = (handle || space || corner) ? null : editor_rotate_at(event.clientX, event.clientY);
		const	hover_name = corner ? corner.name : null;
		const	was_hover_name = editor.radius_hover ? editor.radius_hover.name : null;

		if (hover_name !== was_hover_name)
		{
			editor.radius_hover = corner;
			dirty = true;
		}
		else if (corner)
			editor.radius_hover = corner;

		const	space_name = space ? space.name : null;

		if (space_name !== (editor.space_hover ? editor.space_hover.name : null))
		{
			editor.space_hover = space;
			dirty = true;
		}
		else if (space)
			editor.space_hover = space;

		const	world = workspace_screen_to_world(event.clientX, event.clientY);
		const	hit = editor_hit(world.x, world.y);
		const	target = editor_resolve(hit, deep);

		workspace.shield.style.cursor = editor_hover_cursor(
			{
				tidy: tidy, pivot: pivot, handle: handle, space: space,
				corner: corner, rotate: rotate, ctrl: ctrl,
				copy: event.altKey && !!target && editor.selection.indexOf(target) >= 0
			}
		);
		let		probe = null;

		if (
			deep && typeof(import_probe) === "function" &&
			hit && hit.type === "page"
		)
			probe = import_probe(hit, world.x, world.y);

		const	rect = probe ? probe.rect : null;
		const	was = IMPORT.rect;

		if (
			!rect !== !was || (rect && was &&
			(rect.x !== was.x || rect.y !== was.y ||
			rect.width !== was.width || rect.height !== was.height))
		)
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

	const	dist = Math.abs(event.clientX - editor.start_client_x) + Math.abs(event.clientY - editor.start_client_y);

	if (editor.mode === "marquee")
	{
		editor.marquee = {
			x: Math.min(editor.start_world.x, world.x),
			y: Math.min(editor.start_world.y, world.y),
			width: Math.abs(world.x - editor.start_world.x),
			height: Math.abs(world.y - editor.start_world.y)
		};

		const	base = editor.marquee_base || [];
		const	touched = [];
		const	region = {
			min_x: editor.marquee.x,
			min_y: editor.marquee.y,
			max_x: editor.marquee.x + editor.marquee.width,
			max_y: editor.marquee.y + editor.marquee.height
		};

		for (const object of editor_region_list(region))
		{
			if (object.locked)
				continue ;

			const	rect = editor_rect_cached(object);

			if (
				rect.x < editor.marquee.x + editor.marquee.width &&
				rect.x + rect.width > editor.marquee.x &&
				rect.y < editor.marquee.y + editor.marquee.height &&
				rect.y + rect.height > editor.marquee.y
			)
				touched.push(object);
		}

		/*
		**	With Shift the box toggles: what it touches that was selected
		**	is let go, the rest is added. Letting go of the box's touch
		**	(shrinking it back) restores them.
		*/

		const	hit = new Set(touched);
		const	had = new Set(base);
		const	found = base.filter(function(object){return (!hit.has(object));});

		for (const object of touched)
		{
			if (!had.has(object))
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

	if (editor.mode === "tidy")
	{
		tidy_drag(event);
		return ;
	}

	if (editor.mode === "pivot")
	{
		pivot_drag(event);
		return ;
	}

	if (editor.mode === "radius")
	{
		const	frame = editor.origin_frame;
		const	zoom = workspace.camera.zoom || 1;
		const	step = editor_radius_reach(frame, editor.handle, world.x, world.y) - (editor.radius_grab || 0);
		const	limit = Math.min(frame.width, frame.height) / 2;

		editor.radius_value = Math.max(0, Math.min(editor_round(step / zoom), limit));

		for (const object of editor.selection)
			editor_radius_write(object, editor.radius_value);

		workspace_bake_objects(editor.selection);
		return ;
	}

	if (editor.mode === "rotate")
	{
		const	frame = editor.origin_frame;
		const	pivot = editor.rotate_pivot || frame.center;
		const	center = workspace_world_to_screen(pivot.x, pivot.y);
		const	rect = workspace_viewport_rect();
		const	now = Math.atan2(
			(event.clientY - rect.top) - center.y,
			(event.clientX - rect.left) - center.x
		) * 180 / Math.PI;
		let		delta = now - editor.origin_angle;
		const	step = event.shiftKey ? ((event.ctrlKey || event.metaKey) ? 10 : 15) : (workspace.space_held ? 0 : 1);

		/*
		**	The turning cursor goes round with the pointer.
		*/

		if (typeof(cursor_css) === "function")
		{
			const	facing = (editor.rotate_facing === null ? now : editor.rotate_facing + (now - editor.origin_angle));

			workspace.shield.style.cursor = cursor_css("rotate", facing, "crosshair");
		}

		delta = step ? Math.round(delta / step) * step : delta;
		editor.rotate_value = delta;

		for (let i = 0; i < editor.selection.length; i++)
		{
			const	object = editor.selection[i];
			const	base = editor.origin_geometry[i];
			const	value = base.rotation + delta;

			object.rotation = ((value % 360) + 360) % 360;

			/*
			**	Turned around the pivot: the object's middle goes round it.
			**	A lone object whose pivot is its middle only turns.
			*/

			const	single = editor.selection.length === 1;

			if (single && !object.pivot)
				continue ;

			const	middle = editor_to_world(
				object.parent,
				base.x + base.width / 2,
				base.y + base.height / 2
			);
			const	spun = editor_rotate_point(middle.x, middle.y, pivot.x, pivot.y, delta);
			const	local = editor_to_local(object.parent, spun.x, spun.y);

			object.x = single ? local.x - base.width / 2 : editor_round(local.x - base.width / 2);
			object.y = single ? local.y - base.height / 2 : editor_round(local.y - base.height / 2);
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

		if (
			editor.selection.length === 1 && !event.altKey &&
			typeof(tidy_flow_drag_start) === "function" &&
			tidy_flow_drag_start(editor.selection[0], event)
		)
			return ;

		editor_move_begin(event);
	}

	if (editor.mode === "move")
	{
		if (editor.fast && editor_fast_move(event, world))
			return ;

		editor_move_toggle_alt(event.altKey);

		let	dx = world.x - editor.start_world.x;
		let	dy = world.y - editor.start_world.y;

		const	held = editor_shift_hold(event, dx, dy);

		dx = held.x;
		dy = held.y;

		dx = editor_round(dx);
		dy = editor_round(dy);

		editor_move_cursor(event, dx, dy);

		const	exclude = editor.clone_sources ? editor.selection.concat(editor.clone_sources) : editor.selection;
		let		container = editor_container_at(world.x, world.y, exclude);

		/*
		**	Over a flex or grid container: it is where the selection goes,
		**	joining its layout on release (autolayout.js).
		*/

		editor.flow_drop = null;

		if (typeof(autolayout_drop_target) === "function")
		{
			const	box = autolayout_drop_target(container, world.x, world.y);
			const	pages = editor.selection.some(function(object){return (object.type === "page");});

			if (box && !pages)
			{
				container = box;
				editor.flow_drop = {box: box, x: world.x, y: world.y};
			}
		}
		const	lock_x = event.shiftKey && dx === 0;
		const	lock_y = event.shiftKey && dy === 0;
		const	snap_x = lock_x || held.diagonal;
		const	snap_y = lock_y || held.diagonal;
		const	place = function(extra_x, extra_y)
		{
			for (let i = 0; i < editor.selection.length; i++)
			{
				const	object = editor.selection[i];
				const	start = editor.origin_world[i];
				const	held = editor.origin_geometry[i];
				const	home = (
					held &&
					editor.origin_parents &&
					editor.origin_parents[i] &&
					object.parent === editor.origin_parents[i].parent
				);
				const	local = editor_to_local(
					object.parent,
					start.x + dx + extra_x,
					start.y + dy + extra_y
				);

				object.x = home && lock_x && !extra_x ? held.x : editor_round(local.x);
				object.y = home && lock_y && !extra_y ? held.y : editor_round(local.y);
			}
		};

		for (const object of editor.selection)
			editor_reparent(object, container);

		editor.drop_target = container;

		place(0, 0);

		/*
		**	Over a layout the layout decides where it goes: no snapping.
		*/

		if (editor.flow_drop)
		{
			editor.guides = [];
			editor.gap_marks = [];
			editor_commit_selection();
			workspace_bake_objects(editor.selection);
			return ;
		}

		const	box = editor_model_aabb(editor.selection);
		const	even = editor_gap_snap(box, editor.selection, snap_x, snap_y);
		const	snap = editor_snap_rect(
			box, editor.selection, !!even.dx || snap_x, !!even.dy || snap_y, false
		);

		snap.dx += even.dx;
		snap.dy += even.dy;

		if (snap.dx || snap.dy)
			place(snap.dx, snap.dy);

		{
			const	settled = editor_model_aabb(editor.selection);

			editor_snap_rect(
				settled, editor.selection, !!even.dx || snap_x, !!even.dy || snap_y, false
			);
			editor_gap_snap(settled, editor.selection, snap_x, snap_y);
		}

		editor_commit_selection();
		workspace_bake_objects(editor.selection);
		return ;
	}

	if (editor.mode === "resize")
	{
		editor_resize_move(world, event);
		editor_resize_cursor();
	}
}

function
	editor_resize_move(world, event)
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
				x: editor.handle.indexOf("w") >= 0 ? "min" : (editor.handle.indexOf("e") >= 0 ? "max" : null),
				y: editor.handle.indexOf("n") >= 0 ? "min" : (editor.handle.indexOf("s") >= 0 ? "max" : null)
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

			object.width = Math.max(1, object.width);
			object.height = Math.max(1, object.height);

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
		editor.gap_marks = [];
		}

		editor_commit_selection();
		workspace_bake_objects(editor.selection);
		return ;
	}

	const	frame = editor.origin_frame;
	const	handle = editor.handle;

	if (frame.angle)
	{
		editor_resize_turned(frame, handle, world, event);
		return ;
	}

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
	const	anchor_x = (
		event.altKey
		? cx
		: (handle.indexOf("w") >= 0
			? box.base_right
			: (handle.indexOf("e") >= 0 ? box.base_left : cx))
	);
	const	anchor_y = (
		event.altKey
		? cy
		: (handle.indexOf("n") >= 0
			? box.base_bottom
			: (handle.indexOf("s") >= 0 ? box.base_top : cy))
	);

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
		const	fit_x = editor_scale_span(
			nx0 - origin.x, nx1 - origin.x, base.x, base.x + base.width
		);
		const	fit_y = editor_scale_span(
			ny0 - origin.y, ny1 - origin.y, base.y, base.y + base.height
		);

		object.x = fit_x.low;
		object.y = fit_y.low;
		object.width = fit_x.high - fit_x.low;
		object.height = fit_y.high - fit_y.low;

		/*
		**	The selection turned over on an axis turns each object over
		**	too; mirroring a turned object also reverses its turn.
		*/

		object.flip_x = (sx < 0) !== !!base.flip_x;
		object.flip_y = (sy < 0) !== !!base.flip_y;
		object.rotation = ((sx < 0) !== (sy < 0)) ? -(base.rotation || 0) : (base.rotation || 0);

		if (event.ctrlKey)
			editor_resize_children(object, base, Math.abs(sx), Math.abs(sy));
		else
			for (let c = 0; c < object.children.length; c++)
				editor_restore(object.children[c], base.children[c]);
	}

	editor_commit_selection();
	workspace_bake_objects(editor.selection);
	return ;
}

/*
**	Dragged past the opposite side, the object turns over and the handle
**	being dragged is now the mirrored one: the cursor follows.
*/

function
	editor_resize_cursor()
{
	const	object = editor.selection[0];
	const	base = editor.origin_geometry ? editor.origin_geometry[0] : null;
	let		handle = editor.handle;

	if (!object || !base || !handle || typeof(cursor_css) !== "function")
		return ;

	if (!!object.flip_x !== !!base.flip_x)
		handle = handle.replace(/[ew]/, function(side){return (side === "e" ? "w" : "e");});

	if (!!object.flip_y !== !!base.flip_y)
		handle = handle.replace(/[ns]/, function(side){return (side === "n" ? "s" : "n");});

	const	cursor = cursor_css("resize", cursor_facing(editor_frame(), handle), HANDLE_CURSOR[handle]);

	if (cursor !== editor.resize_cursor)
	{
		editor.resize_cursor = cursor;
		workspace.shield.style.cursor = cursor;
	}
}

function
	editor_pointer_up(event)
{
	editor.text_sweep = null;

	if (editor.pointer_id === null || event.pointerId !== editor.pointer_id)
		return ;

	editor_pointer_move_flush();

	if (editor.pointer_id === null)
		return ;

	/*
	**	Once the release is through, the cursor is set for what the pointer
	**	now rests on, without waiting for it to move.
	*/

	if (typeof(requestAnimationFrame) === "function")
		requestAnimationFrame(editor_hover_replay);

	const	spaced = editor.mode === "space" ? editor.selection[0] : null;
	const	spacing = spaced ? editor.space : null;

	if (workspace.shield.releasePointerCapture &&
		workspace.shield.hasPointerCapture(editor.pointer_id))
		workspace.shield.releasePointerCapture(editor.pointer_id);

	editor.pointer_id = null;

	if (editor.mode === "tidy")
	{
		tidy_end();
		workspace_space_sync();
		editor_sync_focus();
		editor_notify();
		return ;
	}

	if (editor.mode === "pivot")
	{
		pivot_end();
		return ;
	}

	/*
	**	A click (no drag) inside the selection on something else under the
	**	pointer: that is picked.
	*/

	if (editor.mode === "press" && editor.press_pick)
	{
		const	pick = editor.press_pick;

		editor.press_pick = null;

		if (!pick.detached && !pick.locked)
			editor.selection = [pick];
	}

	editor.press_pick = null;

	if (editor.mode === "rotate" && editor.rotate_pivot)
	{
		const	held = editor.rotate_pivot;

		editor.rotate_pivot = null;

		if (typeof(pivot_reanchor) === "function")
			pivot_reanchor(held);
	}

	if (editor.mode === "move" && editor.clone_job)
	{
		const	job = editor.clone_job;

		job.dropped = true;
		job.final = editor.fast ? editor.fast.last : null;
		job.fast = editor.fast;
		editor.fast = null;
		editor_clone_job_as(
			job,
			function(){editor_move_place(job.final || FAST_STILL);}
		);
		editor.selection = [];
		editor_hold_cancel();
		editor.activated = false;
		editor.duplicated = null;
		editor.clone_sources = null;
		editor.move_base = null;
		editor.move_laid = null;
		editor.marquee = null;
		editor.rect_cache = null;
		editor.drop_target = null;
		editor.guides = [];
		editor.gap_marks = [];
		editor.mode = "idle";
		editor.handle = null;
		workspace_space_sync();
		editor_notify();
		return ;
	}

	/*
	**	Dropped on a layout: the selection joins it where the line showed.
	*/

	if (editor.mode === "move" && editor.flow_drop && !editor.fast && typeof(autolayout_join) === "function")
	{
		const	drop = editor.flow_drop;
		const	slot = autolayout_drop_slot(drop.box, editor.selection, drop.x, drop.y);

		autolayout_join(
			drop.box,
			editor.selection.filter(function(object){return (object.parent === drop.box);}),
			slot.index,
			slot.cell
		);
	}

	editor.flow_drop = null;

	const	fast_used = !!editor.fast && editor.mode === "move";

	if (fast_used)
		editor_fast_end(editor.fast.last || FAST_STILL);
	else if (editor.fast)
		editor_fast_end(null);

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
			editor.move_laid = null;
			editor.marquee = null;
			editor.rect_cache = null;
			editor.drop_target = null;
			editor.guides = [];
			editor.gap_marks = [];
			editor.mode = "idle";
			editor.handle = null;
			workspace_bake();
			editor_notify();
			return ;
		}

		const	after = objects.map(editor_capture);
		const	created = editor.duplicated ? editor.duplicated.slice() : null;
		const	records = [];
		const	to = objects.map(
			function(object)
			{
				const	list = object.parent ? object.parent.children : workspace.objects;

				return ({parent: object.parent, index: list.indexOf(object)});
			}
		);

		if (created)
		{
			for (const object of created)
			{
				const	list = object.parent ? object.parent.children : workspace.objects;

				records.push(
					{
						object: object, parent: object.parent,
						index: list.indexOf(object)
					}
				);
			}
		}

		editor_history_push(
			{
				undo: function()
				{
					for (let i = 0; i < objects.length; i++)
					{
						if (editor_moved_place(objects[i], from[i]))
						{
							workspace_object_detach(objects[i]);
							workspace_object_attach(objects[i], from[i].parent, from[i].index);
						}

						editor_restore(objects[i], before[i]);
					}

					for (const record of records)
						workspace_object_detach(record.object);
				},
				redo: function()
				{
					for (const record of records)
						workspace_object_attach(record.object, record.parent, record.index);

					for (let i = 0; i < objects.length; i++)
					{
						if (editor_moved_place(objects[i], to[i]))
						{
							workspace_object_detach(objects[i]);
							workspace_object_attach(objects[i], to[i].parent, to[i].index);
						}

						editor_restore(objects[i], after[i]);
					}
				}
			}
		);
	}

	const	changed = (
		editor.mode === "move" || editor.mode === "resize" ||
		editor.mode === "rotate" || editor.mode === "radius"
	);

	editor_hold_cancel();
	editor.activated = false;
	editor.duplicated = null;
	editor.clone_sources = null;
	editor.move_base = null;
	editor.move_laid = null;
	editor.marquee = null;
	editor.rect_cache = null;
	editor.drop_target = null;
	editor.guides = [];
	editor.gap_marks = [];
	editor.mode = "idle";
	editor.handle = null;

	if (changed)
	{
		editor_commit_selection();

		if (fast_used)
			workspace_update();
		else
			workspace_bake();
	}

	/*
	**	A padding drag can leave the element larger than its styles say (the
	**	paddings no longer fit). The resize watcher ignores changes made
	**	during a drag, so the size is taken in here, as it would be for any
	**	other change to the element's size while idle.
	*/

	if (spaced && typeof(layout_sync) === "function" && layout_sync(spaced))
		workspace_update();

	if (spaced && spacing)
		editor_space_record(spaced, spacing);

	workspace_space_sync();
	editor_sync_focus();
	editor_notify();
}

function
	editor_double_click(event)
{
	/*
	**	Clicks that moved the view (Space held, a pan) only move the view: no
	**	text editing or media focus from them.
	*/

	if (
		workspace.space || workspace.space_held || workspace.is_panning ||
		Date.now() - (editor.panned_at || 0) < 700
	)
		return ;

	/*
	**	Inside the text being edited a double click is the browser's own
	**	(selecting a word): editing is not started over, which would put the
	**	caret back where the click was and drop the selection.
	*/

	if (editor.editing_text)
	{
		const	editing = editor.editing_text.object;
		const	world = workspace_screen_to_world(event.clientX, event.clientY);

		if (
			(editing.dom && editing.dom.contains(event.target)) ||
			editor_inside_object(editing, world.x, world.y)
		)
			return ;
	}

	if (typeof(pivot_at) === "function" && pivot_at(event.clientX, event.clientY))
	{
		pivot_reset();
		return ;
	}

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
	if (
		editor.nudge && NUDGE_KEYS.indexOf(event.key) < 0 &&
		NUDGE_QUIET.indexOf(event.key) < 0
	)
		editor_nudge_commit();

	if (editor.editing_text)
	{
		if (typeof(textedit_key) === "function" && textedit_key(event))
			return ;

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

	if (
		command && !event.shiftKey && !event.altKey &&
		(event.key.toLowerCase() === "c" || event.key.toLowerCase() === "x")
	)
	{
		if (editor.selection.length)
		{
			event.preventDefault();
			editor_copy(event.key.toLowerCase() === "x");
		}

		return ;
	}

	if (editor_zoom_keys(event))
		return ;

	/*
	**	Shift + A: add auto layout (autolayout.js).
	*/

	if (
		event.code === "KeyA" && event.shiftKey && !command && !event.altKey &&
		typeof(autolayout_add) === "function"
	)
	{
		if (autolayout_add())
			event.preventDefault();

		return ;
	}

	if (event.key === "Tab" && !command && !event.altKey)
	{
		event.preventDefault();
		editor_select_sibling(event.shiftKey ? -1 : 1);
		return ;
	}

	if (event.key === "Enter" && !event.altKey)
	{
		event.preventDefault();

		if (event.shiftKey && command)
			editor_select_root();
		else if (event.shiftKey)
			editor_select_parent();
		else if (command)
			editor_select_children();
		else
			editor_select_first_child();

		return ;
	}

	if (event.key === "Backspace" && command && !event.altKey)
	{
		event.preventDefault();
		editor_ungroup();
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

		if (typeof(import_can) === "function" && IMPORT.page)
		{
			import_cancel();
			return ;
		}

		/*
		**	Esc cancels: what is under way first, the selection next, and
		**	with nothing selected, the object entered.
		*/

		if (editor_cancel())
			return ;

		if (editor.selection.length)
			editor_clear_selection();
		else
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
		editor_nudge_step(event.key, nudge, event.shiftKey ? 10 : 1);
	}
}

/*
**	Arrow nudging.
**
**	Holding arrow keys moves the selection on every key repeat, but the
**	whole hold is one step in the history: the state before the first press
**	is kept, and a single entry is saved once every arrow key is released
**	(or anything else happens first: another key, a click, undo, losing
**	focus).
*/

const	NUDGE_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
const	NUDGE_QUIET = ["Shift", "Control", "Alt", "Meta", "CapsLock"];

function
	editor_nudge_same(objects)
{
	if (objects.length !== editor.selection.length)
		return (false);

	for (let i = 0; i < objects.length; i++)
	{
		if (objects[i] !== editor.selection[i])
			return (false);
	}

	return (true);
}

/*
**	Arrow keys on a laid-out child (flex or grid) move it through the
**	layout instead of by pixels: it trades places with the neighbour on that
**	side (one in the same row for left and right, the same column for up and
**	down).
*/

function
	editor_flow_neighbour(kid, vector)
{
	const	box = kid.parent;
	const	ax = vector[0] ? 0 : 1;
	const	along = ax ? "y" : "x";
	const	across = ax ? "x" : "y";
	const	size_along = ax ? "height" : "width";
	const	size_across = ax ? "width" : "height";
	const	sign = vector[0] || vector[1];
	const	mid = kid[along] + kid[size_along] / 2;
	let		best = null;
	let		near = Infinity;

	for (const other of box.children)
	{
		if (other === kid || !other.flow || other.locked)
			continue ;

		const	step = (other[along] + other[size_along] / 2 - mid) * sign;

		if (step < 0.5)
			continue ;

		/*
		**	Same row (or column): the two overlap across the direction.
		*/

		const	overlap = (
			Math.min(kid[across] + kid[size_across], other[across] + other[size_across]) -
			Math.max(kid[across], other[across])
		);

		if (overlap <= 0)
			continue ;

		const	off = Math.abs(
			(other[across] + other[size_across] / 2) - (kid[across] + kid[size_across] / 2)
		);
		const	score = step + off * 2;

		if (score < near)
		{
			near = score;
			best = other;
		}
	}

	return (best);
}

/*
**	A child placed in a grid cell of its own (grid-column / grid-row set,
**	as a loose grid from Shift + A does): where it sits, by cell.
*/

function
	editor_grid_cell(object)
{
	const	style = object.dom ? object.dom.style : null;
	const	column = style ? parseInt(style.gridColumnStart, 10) : NaN;
	const	row = style ? parseInt(style.gridRowStart, 10) : NaN;

	if (!(column > 0) || !(row > 0))
		return (null);

	return ({column: column, row: row});
}

function
	editor_grid_size(box)
{
	const	view = box.dom.ownerDocument.defaultView;
	const	style = view ? view.getComputedStyle(box.dom) : null;
	const	count = function(tracks)
	{
		return (tracks && tracks !== "none" ? tracks.trim().split(/\s+/).length : 0);
	};

	return ({
		columns: style ? count(style.gridTemplateColumns) : 0,
		rows: style ? count(style.gridTemplateRows) : 0
	});
}

/*
**	Cancels the glides still running on a layout's children (a key held
**	down steps again before the last one ends), so that they are measured
**	where the layout puts them, not where the animation has them.
*/

function
	editor_flow_settle_glides(box)
{
	for (const child of box.children)
	{
		if (child.dom && child.dom.__tidy_glide)
			child.dom.__tidy_glide.cancel();
	}
}

function
	editor_flow_step(vector)
{
	if (editor.selection.length !== 1 || typeof(tidy_flow_move) !== "function")
		return ;

	const	kid = editor.selection[0];
	const	box = kid.parent;

	if (!box || !kid.dom)
		return ;

	/*
	**	The keys go the way they look on the screen: in a turned layout
	**	the arrow is turned back into its frame, to the nearest axis (past
	**	45 degrees, Right becomes Down, and so on).
	*/

	const	turn = editor_world_angle(box);

	if (turn)
	{
		const	r = -turn * Math.PI / 180;
		const	x = vector[0] * Math.cos(r) - vector[1] * Math.sin(r);
		const	y = vector[0] * Math.sin(r) + vector[1] * Math.cos(r);

		vector = Math.abs(x) >= Math.abs(y) ? [Math.sign(x), 0] : [0, Math.sign(y)];
	}

	const	cell = editor_grid_cell(kid);
	let		other = null;
	let		target = null;

	if (cell)
	{
		/*
		**	By cell: the one in the next cell trades cells with it, or it
		**	moves into that cell if it is empty (inside the grid).
		*/

		target = {column: cell.column + vector[0], row: cell.row + vector[1]};

		const	size = editor_grid_size(box);

		if (
			target.column < 1 || target.row < 1 ||
			(size.columns && target.column > size.columns) ||
			(size.rows && target.row > size.rows)
		)
			return ;

		for (const child of box.children)
		{
			const	at = child !== kid && child.flow ? editor_grid_cell(child) : null;

			if (at && at.column === target.column && at.row === target.row)
				other = child;
		}
	}
	else
		other = editor_flow_neighbour(kid, vector);

	/*
	**	Rows (or columns) of their own (the nested lines Shift + A makes):
	**	past the end of its line it trades places with the nearest child of
	**	the next line over.
	*/

	if (!other && !cell && box.flow && box.parent)
	{
		const	line = editor_flow_neighbour(box, vector);

		if (line)
		{
			const	ax = vector[0] ? "y" : "x";
			const	size = vector[0] ? "height" : "width";
			const	mid = box[ax] + kid[ax] + kid[size] / 2;
			let		near = Infinity;

			for (const child of line.children)
			{
				if (!child.flow || child.locked)
					continue ;

				const	gap = Math.abs(line[ax] + child[ax] + child[size] / 2 - mid);

				if (gap < near)
				{
					near = gap;
					other = child;
				}
			}

			if (other)
				return (editor_flow_trade(kid, other));
		}
	}

	if (!other && !cell)
		return ;

	const	place = function(object, at)
	{
		object.dom.style.gridColumn = String(at.column);
		object.dom.style.gridRow = String(at.row);
	};

	/*
	**	The two trade places; the rest stay where they are (in a grid, one
	**	row down does not shift the row in between). Run again, it undoes
	**	itself.
	*/

	const	swap = function()
	{
		if (other)
		{
			const	a = box.children.indexOf(kid);
			const	b = box.children.indexOf(other);
			const	kid_at = editor_grid_cell(kid);
			const	other_at = editor_grid_cell(other);

			tidy_flow_move(box, kid, b);
			tidy_flow_move(box, other, a);

			if (kid_at && other_at)
			{
				place(kid, other_at);
				place(other, kid_at);
			}
		}

		workspace_bake_objects([box]);
		editor_notify();
	};
	const	before = tidy_rects([kid.dom].concat(other ? [other.dom] : []));

	editor_flow_settle_glides(box);

	if (other)
	{
		swap();
		editor_history_push({undo: swap, redo: swap});
	}
	else
	{
		const	from = cell;
		const	to = target;
		const	go = function(at)
		{
			return (
				function()
				{
					place(kid, at);
					workspace_bake_objects([box]);
					editor_notify();
				}
			);
		};

		go(to)();
		editor_history_push({undo: go(from), redo: go(to)});
	}

	tidy_glide(before);
}

/*
**	Two laid-out children in different layouts trade places (parent and
**	spot among siblings alike).
*/

function
	editor_flow_trade(a, b)
{
	const	pa = a.parent;
	const	pb = b.parent;
	const	trade = function()
	{
		const	at_a = {parent: a.parent, index: a.parent.children.indexOf(a)};
		const	at_b = {parent: b.parent, index: b.parent.children.indexOf(b)};

		workspace_object_detach(a);
		workspace_object_detach(b);

		if (at_a.parent === at_b.parent && at_a.index < at_b.index)
		{
			workspace_object_attach(b, at_a.parent, at_a.index);
			workspace_object_attach(a, at_b.parent, at_b.index);
		}
		else
		{
			workspace_object_attach(a, at_b.parent, at_b.index);
			workspace_object_attach(b, at_a.parent, at_a.index);
		}

		workspace_bake_objects([pa, pb]);
		editor_notify();
	};
	const	before = tidy_rects([a.dom, b.dom]);

	editor_flow_settle_glides(pa);
	editor_flow_settle_glides(pb);
	trade();
	editor_history_push({undo: trade, redo: trade});
	tidy_glide(before);
}

function
	editor_nudge_step(key, vector, amount)
{
	if (editor.nudge && !editor_nudge_same(editor.nudge.objects))
		editor_nudge_commit();

	if (!editor.nudge && editor.selection.some(function(object){return (object.flow);}))
	{
		editor_flow_step(vector);
		return ;
	}

	if (!editor.nudge)
	{
		editor_pin_selection();

		const	objects = editor.selection.slice();

		editor.nudge = {
			objects: objects,
			before: editor_pin_restore(objects.map(editor_capture)),
			keys: new Set()
		};
	}

	const	objects = editor.nudge.objects;

	editor.nudge.keys.add(key);

	for (const object of objects)
	{
		object.x += vector[0] * amount;
		object.y += vector[1] * amount;
	}

	editor_commit_selection();
	workspace_bake_objects(objects);
}

function
	editor_nudge_commit()
{
	const	session = editor.nudge;

	if (!session)
		return (false);

	editor.nudge = null;

	const	objects = session.objects;
	const	before = session.before;

	/*
	**	Read from the model: it is what was written on every step, and it
	**	does not depend on the DOM having been baked yet.
	*/

	const	after = objects.map(editor_capture_model);
	let		moved = false;

	for (let i = 0; i < objects.length; i++)
	{
		if (before[i].x !== after[i].x || before[i].y !== after[i].y)
		{
			moved = true;
			break ;
		}
	}

	if (!moved)
		return (false);

	editor_history_push(
		{
			undo: function()
			{
				for (let i = 0; i < objects.length; i++)
					editor_restore(objects[i], before[i]);
			},
			redo: function()
			{
				for (let i = 0; i < objects.length; i++)
					editor_restore(objects[i], after[i]);
			}
		}
	);

	return (true);
}

function
	editor_key_up(event)
{
	if (!editor.nudge || NUDGE_KEYS.indexOf(event.key) < 0)
		return ;

	editor.nudge.keys.delete(event.key);

	if (!editor.nudge.keys.size)
		editor_nudge_commit();
}

/*
**	Zoom keys.
**
**	  + / -          zoom in / out around the middle of the view (with or
**	                 without Ctrl, which would otherwise zoom the browser)
**	  Shift + 0      100%
**	  Shift + 1      everything in view
**	  Shift + 2      the selection in view
*/

function
	editor_zoom_keys(event)
{
	if (event.altKey)
		return (false);

	const	rect = workspace_viewport_rect();
	const	cx = rect.left + rect.width / 2;
	const	cy = rect.top + rect.height / 2;

	/*
	**	Shift + a digit goes by the key's place, not what it types, and is
	**	looked at first: on some layouts (Turkish Q) Shift + 0 types "=",
	**	which would zoom in.
	*/

	const	digit = event.shiftKey && !event.ctrlKey && !event.metaKey && /^(Digit|Numpad)[012]$/.test(event.code);
	const	plus = !digit && (event.key === "+" || event.key === "=" || event.code === "NumpadAdd");
	const	minus = !digit && (event.key === "-" || event.key === "_" || event.code === "NumpadSubtract");

	if (plus || minus)
	{
		event.preventDefault();
		workspace_zoom_glide(cx, cy, plus ? 2 : 0.5);
		return (true);
	}

	if (!digit)
		return (false);

	if (event.code === "Digit0" || event.code === "Numpad0")
	{
		event.preventDefault();

		/*
		**	100% as the zoom readout counts it (workspace_zoom_percent):
		**	one device pixel per unit.
		*/

		workspace_zoom_glide(cx, cy, (1 / (workspace.dpr || 1)) / workspace.camera.zoom);
		return (true);
	}

	if (event.code === "Digit1" || event.code === "Numpad1")
	{
		event.preventDefault();
		workspace.zoom_goal = null;
		workspace.pan_goal = null;
		workspace_fit();
		return (true);
	}

	if (event.code === "Digit2" || event.code === "Numpad2")
	{
		event.preventDefault();
		editor_zoom_selection();
		return (true);
	}

	return (false);
}

function
	editor_zoom_selection()
{
	if (!editor.selection.length)
		return (false);

	const	box = editor_model_aabb(editor.selection);
	const	view_w = workspace.viewport.clientWidth;
	const	view_h = workspace.viewport.clientHeight;
	const	pad = SETTINGS.fit_padding;
	const	zoom = workspace_zoom_set(
		Math.min(
			Math.max(1, view_w - pad * 2) / Math.max(1, box.width),
			Math.max(1, view_h - pad * 2) / Math.max(1, box.height)
		)
	);

	workspace.zoom_goal = null;
	workspace.pan_goal = null;
	workspace.camera.x = box.x + box.width / 2 - view_w / 2 / zoom;
	workspace.camera.y = box.y + box.height / 2 - view_h / 2 / zoom;
	workspace_bake(zoom);
	editor_notify();
	return (true);
}

/*
**	Enter keys, going through the tree:
**	  Enter                 into the selection, its first child
**	  Ctrl + Enter          into the selection, all its children
**	  Shift + Enter         out to the parent
**	  Ctrl + Shift + Enter  out to the object on the canvas holding it
**	On a lone text object, Enter and Ctrl + Enter edit its text instead
**	(caret at the end).
*/

function
	editor_enter_text()
{
	if (editor.selection.length !== 1)
		return (false);

	const	object = editor.selection[0];

	if (object.type !== "text" || object.locked)
		return (false);

	const	corner = editor_corners(object)[2];
	const	screen = workspace_world_to_screen(corner.x, corner.y);
	const	rect = workspace_viewport_rect();

	editor_text_edit_start(object, rect.left + screen.x - 2, rect.top + screen.y - 2);
	return (true);
}

/*
**	Selects a list reached by walking the tree; the scope follows it, being
**	the parent they share (none if they are on the canvas or apart).
*/

function
	editor_select_walk(objects)
{
	const	unique = [];

	for (const object of objects)
	{
		if (object && unique.indexOf(object) < 0)
			unique.push(object);
	}

	if (!unique.length)
		return (false);

	const	parent = unique[0].parent || null;
	const	shared = unique.every(function(object){return ((object.parent || null) === parent);});

	editor_hold_cancel();
	editor.scope = shared ? parent : null;
	editor_select(unique, false);
	return (true);
}

function
	editor_children_of(object)
{
	return ((object.children || []).filter(function(child){return (!child.locked);}));
}

function
	editor_select_first_child()
{
	if (editor_enter_text())
		return ;

	editor_select_walk(
		editor.selection.map(function(object){return (editor_children_of(object)[0]);})
	);
}

function
	editor_select_children()
{
	if (editor_enter_text())
		return ;

	const	kids = [];

	for (const object of editor.selection)
		kids.push.apply(kids, editor_children_of(object));

	editor_select_walk(kids);
}

function
	editor_select_parent()
{
	if (!editor.selection.length)
	{
		if (editor.scope)
			editor_select_walk([editor.scope]);

		return ;
	}

	editor_select_walk(
		editor.selection.map(function(object){return (object.parent);})
	);
}

/*
**	Tab / Shift + Tab: the next / previous object beside the selection,
**	among its parent's children, round at the ends. Objects lying on the
**	canvas itself have no neighbours here: nothing happens.
*/

function
	editor_select_sibling(step)
{
	const	from = editor.selection[step > 0 ? editor.selection.length - 1 : 0];

	if (!from || !from.parent)
		return ;

	const	list = from.parent.children.filter(
		function(object){return (!object.locked || object === from);}
	);

	if (list.length < 2)
		return ;

	const	at = list.indexOf(from);
	let		next = list[(at + step + list.length) % list.length];

	if (next.locked)
		return ;

	editor_select_walk([next]);
}

function
	editor_select_root()
{
	const	from = editor.selection.length ? editor.selection : (editor.scope ? [editor.scope] : []);

	editor_select_walk(
		from.map(
			function(object)
			{
				while (object.parent)
					object = object.parent;

				return (object);
			}
		)
	);
}

/*
**	Copy and cut.
**
**	The copied objects are kept here, and the clipboard gets a marker that
**	points back to them (data-vu-clip), so pasting in the editor brings back
**	exact copies (size, styles, turn, children), where they were if that is
**	in view, in the middle of the view otherwise.
**
**	Other programs get what they can use: an image as a PNG, an SVG as its
**	markup, a text object as its text.
*/

const	EDITOR_CLIP = {stamp: "", sources: [], copying: null};

function
	editor_svg_markup(object)
{
	const	clone = object.dom.cloneNode(true);

	clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
	clone.setAttribute("width", String(Math.round(object.width)));
	clone.setAttribute("height", String(Math.round(object.height)));
	clone.removeAttribute("style");
	clone.removeAttribute("class");
	return (clone.outerHTML);
}

function
	editor_html_escape(text)
{
	return (
		String(text)
		.replace(/&/g, "&amp;").replace(/"/g, "&quot;")
		.replace(/</g, "&lt;").replace(/>/g, "&gt;")
	);
}

function
	editor_copy(cut)
{
	const	sources = editor.selection.filter(function(object){return (!!object.dom);});

	if (!sources.length)
		return ;

	const	stamp = String(Date.now()) + "-" + Math.round(Math.random() * 1E6);
	const	single = sources.length === 1 ? sources[0] : null;
	const	mark = 'data-vu-clip="' + stamp + '"';
	let		plain = "";
	let		html = "<span " + mark + "></span>";

	if (single && single.type === "svg")
	{
		plain = editor_svg_markup(single);
		html += plain;
	}
	else if (single && single.type === "text")
		plain = single.dom.textContent || "";
	else if (single && single.type === "image" && single.src)
		html = '<img ' + mark + ' src="' + editor_html_escape(single.src) + '">';

	EDITOR_CLIP.stamp = stamp;
	EDITOR_CLIP.sources = sources.slice();
	EDITOR_CLIP.copying = {plain: plain, html: html};

	/*
	**	The copy event is the sure way to put text on the clipboard; an
	**	image's pixels can only go through the asynchronous clipboard,
	**	which replaces it once it is ready (and leaves it be if refused).
	*/

	try
	{
		document.execCommand("copy");
	}
	catch (error)
	{}

	EDITOR_CLIP.copying = null;

	if (single && single.type === "image")
		editor_copy_image(single, html);

	if (cut)
		editor_delete(sources);
}

document.addEventListener(
	"copy",
	function(event)
	{
		const	data = EDITOR_CLIP.copying;

		if (!data || !event.clipboardData)
			return ;

		event.clipboardData.setData("text/html", data.html);

		if (data.plain)
			event.clipboardData.setData("text/plain", data.plain);

		event.preventDefault();
	}
);

function
	editor_copy_image(object, html)
{
	if (
		!navigator.clipboard || !navigator.clipboard.write ||
		typeof(ClipboardItem) === "undefined"
	)
		return ;

	const	image = object.dom;
	const	pixels = new Promise(
		function(resolve, reject)
		{
			const	canvas = document.createElement("canvas");

			canvas.width = image.naturalWidth || Math.max(1, Math.round(object.width));
			canvas.height = image.naturalHeight || Math.max(1, Math.round(object.height));

			try
			{
				canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
				canvas.toBlob(
					function(blob){if (blob) resolve(blob); else reject(new Error("no image"));},
					"image/png"
				);
			}
			catch (error)
			{
				reject(error);
			}
		}
	);

	try
	{
		navigator.clipboard.write(
			[
				new ClipboardItem(
					{
						"image/png": pixels,
						"text/html": new Blob([html], {type: "text/html"})
					}
				)
			]
		).catch(function(){});
	}
	catch (error)
	{}
}

/*
**	Paste of the editor's own copy. Returns false when the clipboard holds
**	something else (or the copied objects are gone).
*/

function
	editor_clip_paste(html)
{
	if (!html || !EDITOR_CLIP.stamp || html.indexOf('data-vu-clip="' + EDITOR_CLIP.stamp + '"') < 0)
		return (false);

	const	sources = EDITOR_CLIP.sources.filter(function(object){return (!!object.dom);});

	if (!sources.length)
		return (false);

	const	copies = [];
	const	alive = function(parent)
	{
		return (!parent || (!parent.detached && !parent.released && !!parent.dom));
	};

	workspace_batch_start();

	for (const source of sources)
	{
		const	parent = alive(source.parent) ? (source.parent || null) : (editor.scope || null);
		const	copy = editor_clone(source, parent, undefined);

		if (copy)
			copies.push(copy);
	}

	workspace_batch_flush();

	if (!copies.length)
		return (false);

	/*
	**	Where they were, if any of that is in view; otherwise moved as one
	**	to the middle of the view.
	*/

	const	box = editor_model_aabb(copies);
	const	view = workspace_visible_bounds(0);

	if (
		box.x > view.max_x || box.x + box.width < view.min_x ||
		box.y > view.max_y || box.y + box.height < view.min_y
	)
	{
		const	centre = editor_view_center();

		for (const copy of copies)
		{
			const	from = editor_to_local(copy.parent, box.x + box.width / 2, box.y + box.height / 2);
			const	to = editor_to_local(copy.parent, centre.x, centre.y);

			copy.x += to.x - from.x;
			copy.y += to.y - from.y;
		}
	}

	const	records = copies.map(
		function(copy)
		{
			const	list = copy.parent ? copy.parent.children : workspace.objects;

			return ({object: copy, parent: copy.parent, index: list.indexOf(copy)});
		}
	);

	editor_history_push(
		{
			undo: function()
			{
				for (const record of records)
					workspace_object_detach(record.object);
			},
			redo: function()
			{
				for (const record of records)
					workspace_object_attach(record.object, record.parent, record.index);
			}
		}
	);

	for (const copy of copies)
		layout_commit(copy);

	workspace_bake();
	editor_select(copies, false);
	return (true);
}

/*
**	What a link points at, by its ending: an image, a video, a sound, or
**	null (a page).
*/

function
	editor_media_url_kind(url)
{
	const	text = String(url || "");
	const	path = text.split(/[?#]/)[0].toLowerCase();

	if (/^data:image\//i.test(text) || /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)$/.test(path))
		return ("image");

	if (/^data:video\//i.test(text) || /\.(mp4|webm|mov|m4v|ogv)$/.test(path))
		return ("video");

	if (/^data:audio\//i.test(text) || /\.(mp3|wav|ogg|oga|m4a|flac|aac)$/.test(path))
		return ("audio");

	return (null);
}

function
	editor_html_image(html)
{
	const	found = /<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/i.exec(html || "");

	return (found ? found[1].replace(/&amp;/g, "&") : null);
}

function
	editor_place_media_url(kind, url, parent, local)
{
	const	size = MEDIA_SIZE[kind];
	const	object = editor_create(
		kind,
		{
			x: Math.round(local.x), y: Math.round(local.y),
			width: size.width, height: size.height, src: url
		},
		parent
	);

	editor_media_fit(object, kind, url);
	return (object);
}

const	MEDIA_USABLE = ["video", "audio", "page", "pdf", "svg"];
const	PASTE_LEAF = ["page", "text", "image", "svg", "video", "audio", "pdf"];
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
	/*
	**	Resolves once the object has its natural size (or could not get one),
	**	so several placed at once can be laid out after.
	*/

	return (
		new Promise(
			function(resolve)
			{
				const	done = function(width, height)
				{
					if (width > 0 && height > 0)
					{
						object.width = width;
						object.height = height;
						layout_commit(object);
						workspace_bake();
						editor_notify();
					}

					resolve(object);
				};

				if (kind === "image")
				{
					const	probe = new Image();

					probe.onload = function(){done(probe.naturalWidth, probe.naturalHeight);};
					probe.onerror = function(){done(0, 0);};
					probe.src = url;
					return ;
				}

				if (kind !== "video")
				{
					resolve(object);
					return ;
				}

				object.dom.addEventListener(
					"loadedmetadata",
					function(){done(object.dom.videoWidth, object.dom.videoHeight);},
					{once: true}
				);
				object.dom.addEventListener("error", function(){done(0, 0);}, {once: true});
			}
		)
	);
}

/*
**	Several files placed at once (dropped together or pasted together):
**	once they have their natural sizes they are laid out like Figma does, in
**	their order, left to right in rows that wrap, place_gap apart, rows top
**	aligned. A row may be about one and a half times as wide as the square
**	their areas would make (never narrower than the widest of them).
**
**	origin is in the parent's coordinates: the top left of the layout, or
**	its middle when centred. They end up selected, and adding them is one
**	step in the history.
*/

function
	editor_place_files(files, parent, origin, centred)
{
	const	objects = [];
	const	waits = [];

	parent = parent || null;

	for (const file of files)
	{
		const	kind = editor_file_kind(file);

		if (!kind)
			continue ;

		const	url = URL.createObjectURL(file);
		const	size = MEDIA_SIZE[kind];
		const	object = workspace_object_create(
			kind,
			{
				x: Math.round(origin.x), y: Math.round(origin.y),
				width: size.width, height: size.height, src: url
			},
			parent, undefined
		);

		objects.push(object);
		waits.push(editor_media_fit(object, kind, url));
	}

	if (!objects.length)
		return (objects);

	const	records = objects.map(
		function(object)
		{
			const	list = object.parent ? object.parent.children : workspace.objects;

			return ({object: object, parent: object.parent, index: list.indexOf(object)});
		}
	);

	editor_history_push(
		{
			undo: function()
			{
				for (let i = records.length - 1; i >= 0; i--)
					workspace_object_detach(records[i].object);
			},
			redo: function()
			{
				for (const record of records)
					workspace_object_attach(record.object, record.parent, record.index);
			}
		}
	);

	editor_arrange(objects, origin, centred);
	workspace_bake();
	editor_select(objects, false);

	Promise.all(waits).then(
		function()
		{
			if (!objects.every(editor_attached))
				return ;

			editor_arrange(objects, origin, centred);
			workspace_bake();
			editor_notify();
		}
	);

	return (objects);
}

function
	editor_arrange(objects, origin, centred)
{
	const	gap = SETTINGS.place_gap;
	let		area = 0;
	let		widest = 0;

	for (const object of objects)
	{
		area += object.width * object.height;
		widest = Math.max(widest, object.width);
	}

	const	limit = Math.max(widest, Math.sqrt(area) * 1.5);
	let		x = 0;
	let		y = 0;
	let		row = 0;
	let		right = 0;

	for (const object of objects)
	{
		if (x > 0 && x + object.width > limit)
		{
			x = 0;
			y += row + gap;
			row = 0;
		}

		object.x = x;
		object.y = y;
		x += object.width + gap;
		row = Math.max(row, object.height);
		right = Math.max(right, object.x + object.width);
	}

	const	bottom = y + row;
	const	dx = Math.round(centred ? origin.x - right / 2 : origin.x);
	const	dy = Math.round(centred ? origin.y - bottom / 2 : origin.y);

	for (const object of objects)
	{
		object.x += dx;
		object.y += dy;
		layout_commit(object);
	}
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

	if (!live && typeof(import_load_url) === "function")
		import_load_url(object, url).catch(function() {});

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
	const	parent = hit && hit.children && !(hit.type === "page" && (hit.src || hit.live)) ? hit : editor.scope;
	const	local = editor_to_local(parent, world.x, world.y);
	const	files = data.files;

	if (files && files.length)
	{
		if (editor_place_files(Array.prototype.slice.call(files), parent, local, false).length)
			return ;
	}

	/*
	**	A picture dragged off a web page brings its <img> along (and often a
	**	link to the page around it): the picture wins. A link to an image,
	**	video or sound becomes that object; SVG markup an SVG; other links a
	**	page; any other text a text object. All where they are dropped.
	*/

	const	plain = data.getData("text/plain") || "";

	if (editor_drop_text_copy(plain, parent, world))
		return ;

	const	picture = editor_html_image(data.getData("text/html"));
	const	url = editor_url_of(data.getData("text/uri-list")) || editor_url_of(plain);
	const	media = picture ? "image" : (url ? editor_media_url_kind(url) : null);

	if (media)
	{
		editor_place_media_url(media, picture || url, parent, local);
		return ;
	}

	const	svg = editor_svg_of(plain);

	if (svg)
	{
		editor_place_svg(svg, parent, world);
		return ;
	}

	if (url)
	{
		editor_place_page(url, parent, local, !event.shiftKey);
		return ;
	}

	if (plain.trim())
	{
		const	lines = plain.split("\n");
		const	object = editor_place_centred(
			"text", {text: plain, font_size: 16},
			Math.max(80, Math.min(600, 8 * plain.length)), Math.max(24, lines.length * 22),
			parent, world
		);

		const	middle = object.x + object.width / 2;

		editor_text_hug(object);
		object.x = Math.round(middle - object.width / 2);
		layout_commit(object);
		workspace_bake_objects([object]);
		editor_select([object], false);
	}
}

/*
**	A text object as wide as its text (max-content), growing and shrinking
**	with it while it is typed in, until it is resized by hand (which gives
**	it a width in pixels, layout_commit_axis).
*/

function
	editor_text_hug(object)
{
	if (!object || object.type !== "text" || !object.dom)
		return ;

	object.css = object.css || {};
	object.css.width = "max-content";
	workspace_bake_objects([object]);

	const	scale = workspace.baked_zoom || 1;
	const	width = object.dom.offsetWidth / scale;

	if (width > 0)
		object.width = width;

	editor_text_fit(object);
	layout_commit(object);
	workspace_bake_objects([object]);
}

/*
**	Text dragged out of a text object being edited: a copy of that object
**	(font, colour, every style) holding the dragged part, its middle where it
**	was dropped. False when the drop did not come from there.
*/

function
	editor_drop_text_copy(plain, parent, world)
{
	const	drag = editor.text_drag;

	editor.text_drag = null;

	if (!drag || !drag.object || !drag.object.dom || drag.object.flow)
		return (false);

	if (plain && drag.text && plain.replace(/\s+/g, "") !== drag.text.replace(/\s+/g, ""))
		return (false);

	const	source = drag.object;
	const	copy = editor_clone(source, parent, undefined);

	if (!copy)
		return (false);

	const	node = copy.dom;

	node.removeAttribute("contenteditable");
	node.classList.remove("is_editing");
	node.innerHTML = drag.html;

	const	local = editor_to_local(parent, world.x, world.y);

	editor_text_hug(copy);
	copy.x = Math.round(local.x - copy.width / 2);
	copy.y = Math.round(local.y - copy.height / 2);
	layout_commit(copy);
	workspace_bake_objects([copy]);

	const	list = copy.parent ? copy.parent.children : workspace.objects;
	const	record = {object: copy, parent: copy.parent, index: list.indexOf(copy)};

	editor_history_push(
		{
			undo: function(){workspace_object_detach(record.object);},
			redo: function(){workspace_object_attach(record.object, record.parent, record.index);}
		}
	);

	if (editor.editing_text)
		editor_text_edit_end();

	editor_select([copy], false);
	return (true);
}

workspace.viewport.addEventListener("pointerdown", editor_pointer_down);
/*
**	Pointer events can arrive several times per frame. Only the latest one is
**	handled, once per frame; press and release flush it first.
*/

const	EDITOR_MOVE_QUEUE = {event: null, frame: null};

function
	editor_pointer_move_queue(event)
{
	EDITOR_MOVE_QUEUE.event = event;

	if (EDITOR_MOVE_QUEUE.frame === null)
		EDITOR_MOVE_QUEUE.frame = requestAnimationFrame(editor_pointer_move_flush);
}

function
	editor_pointer_move_flush()
{
	if (EDITOR_MOVE_QUEUE.frame !== null)
	{
		cancelAnimationFrame(EDITOR_MOVE_QUEUE.frame);
		EDITOR_MOVE_QUEUE.frame = null;
	}

	const	event = EDITOR_MOVE_QUEUE.event;

	EDITOR_MOVE_QUEUE.event = null;

	if (event)
		editor_pointer_move(event);
}

workspace.viewport.addEventListener("pointermove", editor_pointer_move_queue);
workspace.viewport.addEventListener("pointerup", editor_pointer_up);
workspace.viewport.addEventListener("pointercancel", editor_pointer_up);
workspace.viewport.addEventListener("dblclick", editor_double_click);
workspace.viewport.addEventListener(
	"dragover",
	function(e)
	{
		e.preventDefault();

		/*
		**	Text dragged out of an edit is copied, never moved out of it.
		*/

		if (editor.text_drag && e.dataTransfer)
			e.dataTransfer.dropEffect = "copy";
	}
);
workspace.viewport.addEventListener("drop", editor_drop);

/*
**	The hover cursor worked out again where the pointer rests, for changes
**	that come without a pointer move (a modifier key, a drag just ended).
*/

function
	editor_hover_replay()
{
	if (editor.pointer_id !== null || !editor.space_point || editor.mode !== "idle")
		return ;

	const	rect = workspace_viewport_rect();

	editor_pointer_move(
		{
			pointerId: -1,
			clientX: rect.left + editor.space_point.x,
			clientY: rect.top + editor.space_point.y,
			altKey: editor.alt,
			shiftKey: editor.shift,
			ctrlKey: editor.ctrl,
			metaKey: false,
			preventDefault: function() {}
		}
	);
}

function
	editor_alt_track(event)
{
	const	down = event.type === "keydown";

	if (["Control", "Meta", "Shift", "Alt"].indexOf(event.key) >= 0 && typeof(requestAnimationFrame) === "function")
		requestAnimationFrame(editor_hover_replay);

	if (event.key === "Control" || event.key === "Meta")
	{
		if (editor.ctrl === down)
			return ;

		editor.ctrl = down;
		editor_media_shield(down);

		if (editor.mode === "idle")
			editor.hover = null;

		if (!down && typeof(import_probe) === "function")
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
	{
		editor_replay_pointer();
		return ;
	}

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
window.addEventListener("keydown", editor_paste_keys, true);
window.addEventListener("keyup", editor_alt_track);
window.addEventListener("keyup", editor_key_up);

/*
**	A press that never gets its release: the window lost focus (Alt + Tab,
**	another app) or the pointer capture was taken away. The drag is finished
**	as if released where the pointer last was, and a pan is let go of.
*/

function
	editor_pointer_lost()
{
	if (editor.pointer_id !== null)
	{
		editor_pointer_up(
			{
				pointerId: editor.pointer_id,
				clientX: editor.last_client_x,
				clientY: editor.last_client_y,
				button: 0,
				altKey: false, shiftKey: false, ctrlKey: false, metaKey: false,
				preventDefault: function(){}
			}
		);
	}

	if (workspace.is_panning)
		workspace_pan_end({pointerId: workspace.pan_pointer_id});
}

window.addEventListener("blur", editor_pointer_lost);
workspace.viewport.addEventListener(
	"lostpointercapture",
	function(event)
	{
		if (editor.pointer_id !== null && event.pointerId === editor.pointer_id)
			editor_pointer_lost();
	}
);
window.addEventListener("blur", function(){editor_nudge_commit();});
window.addEventListener(
	"blur",
	function()
	{
		editor_move_toggle_alt(false);

		editor.alt = false;
		editor.ctrl = false;
		editor.shift = false;
		editor_notify();
	}
);

workspace_fit();

function
	editor_view_center()
{
	const	rect = workspace_viewport_rect();

	return (
		workspace_screen_to_world(
			rect.left + rect.width / 2,
			rect.top + rect.height / 2
		)
	);
}

function
	editor_svg_natural_size(source)
{
	const	width = parseFloat(source.getAttribute("width"));
	const	height = parseFloat(source.getAttribute("height"));

	if (width > 0 && height > 0)
		return ({width: width, height: height});

	const	view_box = source.getAttribute("viewBox") || source.getAttribute("viewbox");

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
	editor_place_svg(markup, inside, at)
{
	let	source = null;

	try
	{
		const	parsed = new DOMParser().parseFromString(markup, "image/svg+xml");

		source = parsed.documentElement;

		if (!source || source.nodeName !== "svg" || source.getElementsByTagName("parsererror").length)
			return (null);
	}
	catch (error)
	{
		return (null);
	}

	const	natural = editor_svg_natural_size(source);
	const	object = editor_place_centred("svg", {}, natural.width, natural.height, inside, at);
	const	node = object.dom;

	for (const attr of Array.prototype.slice.call(source.attributes))
	{
		if (attr.name === "width" || attr.name === "height")
			continue ;

		node.setAttribute(attr.name, attr.value);
	}

	if (!node.getAttribute("viewBox"))
		node.setAttribute("viewBox", "0 0 " + natural.width + " " + natural.height);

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
	editor_place_centred(type, props, width, height, inside, at)
{
	const	world = at || editor_view_center();
	const	parent = inside || editor.scope;
	const	local = editor_to_local(parent, world.x, world.y);

	props.x = Math.round(local.x - width / 2);
	props.y = Math.round(local.y - height / 2);

	if (inside)
	{
		props.x = Math.max(0, Math.min(props.x, Math.round(inside.width - width)));
		props.y = Math.max(0, Math.min(props.y, Math.round(inside.height - height)));
	}

	props.width = width;
	props.height = height;
	return (editor_create(type, props, parent));
}

function
	editor_paste_parent()
{
	if (editor.selection.length !== 1)
		return (null);

	const	object = editor.selection[0];

	if (object.locked || PASTE_LEAF.indexOf(object.type) >= 0)
		return (null);

	return (object);
}

function
	editor_replace_src(object, url)
{
	const	before = object.src;
	const	swap = function(value)
	{
		object.src = value;

		if (object.dom)
			object.dom.src = value;
	};

	swap(url);
	editor_history_push(
		{
			undo: function(){swap(before);},
			redo: function(){swap(url);}
		}
	);
	workspace_bake_objects([object]);
	editor_notify();
}

function
	editor_replace_text(object, text)
{
	const	before = object.text;
	const	swap = function(value)
	{
		object.text = value;

		if (object.dom)
			object.dom.textContent = value;
	};

	swap(text);
	editor_history_push(
		{
			undo: function(){swap(before);},
			redo: function(){swap(text);}
		}
	);

	if (typeof(editor_text_fit) === "function")
		editor_text_fit(object);

	workspace_bake_objects([object]);
	editor_notify();
}

function
	editor_paste_replace(payload)
{
	if (editor.selection.length !== 1)
		return (false);

	const	object = editor.selection[0];

	if (object.locked)
		return (false);

	if (object.type === "image")
	{
		for (const file of payload.files)
		{
			if (editor_file_kind(file) !== "image")
				continue ;

			editor_replace_src(object, URL.createObjectURL(file));
			return (true);
		}

		return (false);
	}

	if (object.type === "text" && payload.plain)
	{
		editor_replace_text(object, payload.plain);
		return (true);
	}

	return (false);
}

function
	editor_paste_apply(payload)
{
	const	plain = payload.plain || "";
	const	raw = !!payload.raw && !!plain;

	if (payload.replace && editor_paste_replace(payload))
		return (true);

	if (!raw && !payload.replace && editor_clip_paste(payload.html || ""))
		return (true);

	if (!raw && payload.files.length)
	{
		const	world = editor_view_center();
		const	parent = editor_paste_parent() || editor.scope;
		const	placed = editor_place_files(
			payload.files, parent, editor_to_local(parent, world.x, world.y), true
		);

		if (placed.length)
			return (true);
	}

	const	svg = raw ? null : editor_svg_of(plain);

	if (svg)
	{
		editor_place_svg(svg, editor_paste_parent());
		return (true);
	}

	const	link = raw ? null : editor_url_of(plain);

	const	media = link ? editor_media_url_kind(link) : null;

	if (media)
	{
		const	size = MEDIA_SIZE[media];
		const	object = editor_place_centred(
			media, {src: link}, size.width, size.height, editor_paste_parent()
		);

		editor_media_fit(object, media, link);
		editor_select([object], false);
		return (true);
	}

	if (link)
	{
		const	world = editor_view_center();
		const	parent = editor_paste_parent() || editor.scope;

		editor_place_page(link, parent, editor_to_local(parent, world.x, world.y), true);
		return (true);
	}

	const	html = payload.html || "";

	if (!raw && SETTINGS.paste_html_as_page && html && /<[a-z][\s\S]*>/i.test(html))
	{
		const	page = editor_place_centred("page", {}, 800, 600, editor_paste_parent());

		if (typeof(import_set_html) === "function")
			import_set_html(page, html, null);

		workspace_bake();
		editor_select([page], false);
		return (true);
	}

	if (!plain)
		return (false);

	const	lines = plain.split("\n");
	const	width = Math.max(80, Math.min(600, 8 * plain.length));
	const	height = Math.max(24, lines.length * 22);
	const	object = editor_place_centred(
		"text", {text: plain, font_size: 16}, width, height, editor_paste_parent()
	);

	editor_text_fit(object);
	editor_select([object], false);
	return (true);
}

function
	editor_paste(event)
{
	if (editor.editing_text)
		return ;

	const	data = event.clipboardData;

	if (!data)
		return ;

	const	files = [];
	const	items = data.items ? Array.prototype.slice.call(data.items) : [];

	for (const item of items)
	{
		if (item.kind !== "file")
			continue ;

		const	file = item.getAsFile();

		if (file)
			files.push(file);
	}

	const	done = editor_paste_apply(
		{
			files: files,
			plain: data.getData ? data.getData("text/plain") : "",
			html: data.getData ? data.getData("text/html") : "",
			raw: !!editor.shift,
			replace: !!editor.alt
		}
	);

	if (done)
		event.preventDefault();
}

function
	editor_paste_async(replace, raw)
{
	if (!navigator.clipboard || !navigator.clipboard.read)
		return ;

	navigator.clipboard.read().then(
		function(entries)
		{
			const	files = [];
			const	jobs = [];
			let		plain = "";
			let		html = "";

			for (const entry of entries)
			{
				for (const type of entry.types)
				{
					jobs.push(
						entry.getType(type).then(
							function(blob)
							{
								if (type === "text/plain")
									return (blob.text().then(function(text){plain = text;}));

								if (type === "text/html")
									return (blob.text().then(function(text){html = text;}));

								files.push(new File([blob], "clipboard", {type: type}));
								return (null);
							}
						)
					);
				}
			}

			return (
				Promise.all(jobs).then(
					function()
					{
						editor_paste_apply(
							{files: files, plain: plain, html: html, raw: raw, replace: replace}
						);
					}
				)
			);
		}
	).catch(function(){});
}

function
	editor_paste_keys(event)
{
	if (!event.altKey || !(event.ctrlKey || event.metaKey))
		return ;

	if (String(event.key).toLowerCase() !== "v")
		return ;

	if (editor.editing_text)
		return ;

	event.preventDefault();
	editor_paste_async(true, !!event.shiftKey);
}

function
	editor_scroll_at(client_x, client_y, dx, dy)
{
	const	world = workspace_screen_to_world(client_x, client_y);
	const	awake = editor_pages_awake();
	let		page = null;

	for (const candidate of awake)
	{
		if (editor_inside(candidate, world.x, world.y) &&
			(!page || candidate.parent === page))
			page = candidate;
	}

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
		const	active = object === editor.scope || editor.selection.indexOf(object) >= 0;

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

	return (
		wx >= origin.x && wx <= origin.x + object.width &&
		wy >= origin.y && wy <= origin.y + object.height
	);
}

function
	editor_activate(world)
{
	const	awake = editor_pages_awake();
	let		page = null;

	for (const candidate of awake)
	{
		if (editor_inside(candidate, world.x, world.y))
			page = candidate;
	}

	if (!page)
		return (false);

	let	node = null;

	if (typeof(import_probe) === "function")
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

	node.dispatchEvent(
		new view.MouseEvent(
			"click",
			{
				bubbles: true, cancelable: true, view: view
			}
		)
	);
	return (true);
}

document.addEventListener("paste", editor_paste);
