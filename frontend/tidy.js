
/*
**	Tidy selections.
**
**	When the selected objects are the same size, share a parent and stand
**	evenly spaced in a row, a column or a grid (every row full but the last,
**	which fills from the left), they can be handled as one arrangement, the
**	way Figma does:
**
**	  a spacing pill sits in every gap between neighbours (a long one between
**	  rows); dragging one respaces the whole arrangement in that direction,
**	  the first object staying put;
**
**	  a circle sits in the middle of every object; dragging one moves that
**	  object to another place in the arrangement, the others closing up
**	  behind it and making room in front of it.
**
**	A flex or grid container gets the same circles on its children: dragging
**	one reorders the children in the document, and the layout does the rest.
**	(Its gaps are set by the gap buttons of the spacing system.)
**
**	Coordinates are the parent's own (model x / y), turned to the screen
**	only to draw and to hit-test.
*/

const	TIDY = {
	tolerance: 0.5,
	dot: 5,
	dot_grab: 10,
	row_reach: 0.8
};

/*
**	The distinct values of a list, close ones taken as one (the smallest).
*/

function
	tidy_levels(values)
{
	const	sorted = values.slice().sort(function(a, b){return (a - b);});
	const	out = [];

	for (const value of sorted)
	{
		if (!out.length || value - out[out.length - 1] > TIDY.tolerance)
			out.push(value);
	}

	return (out);
}

function
	tidy_level_of(levels, value)
{
	for (let i = 0; i < levels.length; i++)
	{
		if (Math.abs(levels[i] - value) <= TIDY.tolerance)
			return (i);
	}

	return (-1);
}

/*
**	The even spacing between levels of objects of one size, or null when the
**	steps differ. It is negative when the objects overlap (each one still
**	starting after the one before it). One level has no spacing (0).
*/

function
	tidy_step(levels, size)
{
	if (levels.length < 2)
		return (0);

	const	gap = levels[1] - levels[0] - size;

	for (let i = 2; i < levels.length; i++)
	{
		if (Math.abs((levels[i] - levels[i - 1] - size) - gap) > TIDY.tolerance)
			return (null);
	}

	return (Math.abs(gap) <= TIDY.tolerance ? 0 : gap);
}

/*
**	The arrangement a selection forms, or null:
**	{parent, order (row by row), rows, cols, w, h, x0, y0, gap_x, gap_y}.
*/

function
	tidy_grid(objects)
{
	if (!objects || objects.length < 2)
		return (null);

	const	parent = objects[0].parent || null;
	const	w = objects[0].width;
	const	h = objects[0].height;

	for (const object of objects)
	{
		if (
			(object.parent || null) !== parent || object.flow ||
			object.locked || object.rotation || !object.dom || object.detached
		)
			return (null);

		if (
			Math.abs(object.width - w) > TIDY.tolerance ||
			Math.abs(object.height - h) > TIDY.tolerance
		)
			return (null);
	}

	const	lefts = tidy_levels(objects.map(function(object){return (object.x);}));
	const	tops = tidy_levels(objects.map(function(object){return (object.y);}));
	const	gap_x = tidy_step(lefts, w);
	const	gap_y = tidy_step(tops, h);

	if (gap_x === null || gap_y === null)
		return (null);

	const	cols = lefts.length;
	const	rows = tops.length;
	const	cells = new Array(rows * cols).fill(null);

	for (const object of objects)
	{
		const	c = tidy_level_of(lefts, object.x);
		const	r = tidy_level_of(tops, object.y);

		if (c < 0 || r < 0 || cells[r * cols + c])
			return (null);

		cells[r * cols + c] = object;
	}

	/*
	**	Every row full but the last, and the last filled from the left, so
	**	the arrangement reads in order and has a place for every index.
	*/

	for (let i = 0; i < objects.length; i++)
	{
		if (!cells[i])
			return (null);
	}

	return (
		{
			parent: parent,
			order: cells.slice(0, objects.length),
			rows: rows,
			cols: cols,
			w: w,
			h: h,
			x0: lefts[0],
			y0: tops[0],
			gap_x: gap_x,
			gap_y: gap_y
		}
	);
}

function
	tidy_slot(grid, index)
{
	const	c = index % grid.cols;
	const	r = Math.floor(index / grid.cols);

	return (
		{
			x: grid.x0 + c * (grid.w + grid.gap_x),
			y: grid.y0 + r * (grid.h + grid.gap_y)
		}
	);
}

/*
**	Children laid out by a flex or grid container, in document order.
*/

function
	tidy_flow_children(box)
{
	if (!box || !box.dom || box.type === "page" || !box.dom.ownerDocument)
		return ([]);

	const	view = box.dom.ownerDocument.defaultView;
	const	style = view ? view.getComputedStyle(box.dom) : null;

	if (!style || !/flex|grid/.test(style.display))
		return ([]);

	return (
		box.children.filter(
			function(child)
			{
				return (child.flow && child.dom && child.dom.offsetParent !== null);
			}
		)
	);
}

/*
**	What the current selection offers: a tidy arrangement, a container whose
**	children can be reordered, or nothing.
*/

function
	tidy_context()
{
	if (editor.tidy)
		return (editor.tidy.context);

	if (editor.fast || editor.mode !== "idle")
		return (null);

	if (editor.selection.length >= 2)
	{
		const	grid = tidy_grid(editor.selection);

		return (grid ? {kind: "grid", grid: grid} : null);
	}

	if (editor.selection.length === 1)
	{
		const	kids = tidy_flow_children(editor.selection[0]);

		if (kids.length >= 2)
			return ({kind: "flow", box: editor.selection[0], kids: kids});
	}

	return (null);
}

/*
**	Screen geometry.
*/

function
	tidy_screen(parent, x, y)
{
	const	world = parent ? editor_to_world(parent, x, y) : {x: x, y: y};

	return (workspace_world_to_screen(world.x, world.y));
}

function
	tidy_angle(parent)
{
	return (parent ? editor_world_angle(parent) : 0);
}

function
	tidy_rect(parent, x, y, width, height)
{
	const	a = tidy_screen(parent, x, y);
	const	b = tidy_screen(parent, x + width, y);
	const	d = tidy_screen(parent, x, y + height);

	return (
		{
			x: a.x,
			y: a.y,
			width: Math.hypot(b.x - a.x, b.y - a.y),
			height: Math.hypot(d.x - a.x, d.y - a.y),
			angle: tidy_angle(parent)
		}
	);
}

/*
**	The pills, gap bands and circles of an arrangement, on the screen.
**	A pill is upright in its own frame: width is its thickness, height its
**	length, turned by angle.
*/

function
	tidy_zones(context)
{
	const	out = {pills: [], bands: [], dots: []};

	if (!context)
		return (out);

	const	unit = SETTINGS.space_unit;
	const	art = SPACE_ART.normal["default"];
	const	thick = art.width * unit;
	const	long = art.height * unit;

	if (context.kind === "flow")
	{
		for (let i = 0; i < context.kids.length; i++)
		{
			const	kid = context.kids[i];
			const	box = el_local(kid.dom);
			const	middle = editor_project(kid, [{x: box.width / 2, y: box.height / 2}])[0];
			const	screen = workspace_world_to_screen(middle.x, middle.y);

			out.dots.push({name: "tidy:dot:" + i, kind: "dot", index: i, cx: screen.x, cy: screen.y});
		}

		return (out);
	}

	const	grid = context.grid;
	const	parent = grid.parent;
	const	turn = tidy_angle(parent);
	const	n = grid.order.length;
	const	span_x = grid.cols * grid.w + (grid.cols - 1) * grid.gap_x;

	for (let i = 0; i < n; i++)
	{
		const	slot = tidy_slot(grid, i);
		const	c = i % grid.cols;
		const	r = Math.floor(i / grid.cols);

		if (c + 1 < grid.cols && i + 1 < n)
		{
			const	x = slot.x + grid.w;
			const	middle = tidy_screen(parent, x + grid.gap_x / 2, slot.y + grid.h / 2);
			const	band = tidy_rect(
				parent, x + Math.min(0, grid.gap_x), slot.y, Math.abs(grid.gap_x), grid.h
			);

			band.axis = "column";
			band.at = i;
			out.bands.push(band);
			out.pills.push(
				{
					name: "tidy:column:" + i,
					kind: "gap",
					axis: "column",
					at: i,
					value: grid.gap_x,
					cx: middle.x,
					cy: middle.y,
					width: thick,
					height: long,
					angle: turn
				}
			);
		}

		if (c === 0 && r + 1 < grid.rows)
		{
			const	y = slot.y + grid.h;
			const	middle = tidy_screen(parent, grid.x0 + span_x / 2, y + grid.gap_y / 2);
			const	band = tidy_rect(
				parent, grid.x0, y + Math.min(0, grid.gap_y), span_x, Math.abs(grid.gap_y)
			);
			const	zoom = workspace.camera.zoom || 1;

			band.axis = "row";
			band.at = i;
			out.bands.push(band);
			out.pills.push(
				{
					name: "tidy:row:" + i,
					kind: "gap",
					axis: "row",
					at: i,
					value: grid.gap_y,
					cx: middle.x,
					cy: middle.y,
					width: thick,
					height: Math.max(long, span_x * zoom * TIDY.row_reach),
					angle: turn + 90
				}
			);
		}

		const	centre = tidy_screen(parent, slot.x + grid.w / 2, slot.y + grid.h / 2);

		out.dots.push({name: "tidy:dot:" + i, kind: "dot", index: i, cx: centre.x, cy: centre.y});
	}

	return (out);
}

/*
**	Whether the pointer is on or near the selection, where the handles show.
*/

function
	tidy_near()
{
	const	frame = editor_frame();

	return (!!frame && editor_space_near(frame, editor.space_point));
}

/*
**	How far a point is from a pill (0 on it), measured to its centre line.
*/

function
	tidy_pill_reach(pill, x, y)
{
	const	radians = pill.angle * Math.PI / 180;
	const	dx = x - pill.cx;
	const	dy = y - pill.cy;
	const	along = Math.abs(-dx * Math.sin(radians) + dy * Math.cos(radians));
	const	across = Math.abs(dx * Math.cos(radians) + dy * Math.sin(radians));

	return (Math.hypot(Math.max(0, along - pill.height / 2), across));
}

function
	tidy_on_pill(pill, x, y)
{
	const	radians = pill.angle * Math.PI / 180;
	const	dx = x - pill.cx;
	const	dy = y - pill.cy;
	const	along = -dx * Math.sin(radians) + dy * Math.cos(radians);
	const	across = dx * Math.cos(radians) + dy * Math.sin(radians);

	return (
		Math.abs(along) <= pill.height / 2 + 3 &&
		Math.abs(across) <= Math.max(SETTINGS.space_grab, pill.width / 2 + 3)
	);
}

/*
**	The handle under a point (client coordinates), or null.
*/

function
	tidy_at(client_x, client_y)
{
	const	context = tidy_context();

	if (!context || editor.tidy || !tidy_near())
		return (null);

	const	rect = workspace_viewport_rect();
	const	x = client_x - rect.left;
	const	y = client_y - rect.top;
	const	zones = tidy_zones(context);

	for (const dot of zones.dots)
	{
		if (Math.hypot(x - dot.cx, y - dot.cy) <= TIDY.dot_grab)
			return (dot);
	}

	for (const pill of zones.pills)
	{
		if (tidy_on_pill(pill, x, y))
			return (pill);
	}

	return (null);
}

/*
**	The pointer in the parent's own coordinates.
*/

function
	tidy_local(parent, client_x, client_y)
{
	const	world = workspace_screen_to_world(client_x, client_y);

	return (parent ? editor_to_local(parent, world.x, world.y) : world);
}

/*
**	Press on a handle. Returns true when the press was taken.
*/

function
	tidy_press(event)
{
	const	zone = tidy_at(event.clientX, event.clientY);

	if (!zone)
		return (false);

	const	context = tidy_context();
	const	rect = workspace_viewport_rect();

	if (context.kind === "grid")
	{
		const	grid = Object.assign({}, context.grid, {order: context.grid.order.slice()});
		const	state = {
			context: {kind: "grid", grid: grid},
			kind: zone.kind === "gap" ? "gap" : "swap",
			owners: grid.order.slice(),
			before: grid.order.map(editor_capture_model)
		};

		if (state.kind === "gap")
		{
			const	axes = editor_frame_axes(editor_frame());

			state.axis = zone.axis;
			state.at = zone.at;
			state.start = zone.value;
			state.starts = {column: grid.gap_x, row: grid.gap_y};
			state.value = zone.value;
			state.origin = {x: event.clientX - rect.left, y: event.clientY - rect.top};
			state.out = zone.axis === "column" ? axes.ux : axes.uy;
		}
		else
		{
			const	object = grid.order[zone.index];
			const	point = tidy_local(grid.parent, event.clientX, event.clientY);

			state.object = object;
			state.from = zone.index;
			state.index = zone.index;
			state.grab = {x: point.x - object.x, y: point.y - object.y};
		}

		editor.tidy = state;
	}
	else
	{
		const	kid = context.kids[zone.index];
		const	point = tidy_local(context.box, event.clientX, event.clientY);
		const	box = el_child_local(context.box.dom, kid.dom);

		editor.tidy = {
			context: context,
			kind: "flow",
			object: kid,
			from: context.box.children.indexOf(kid),
			grab: {x: point.x - box.x, y: point.y - box.y}
		};
	}

	editor.mode = "tidy";
	editor.tidy_hover = null;
	workspace.viewport.style.cursor = editor.tidy.kind === "gap" ? "" : "grabbing";
	editor_notify();
	return (true);
}

/*
**	Spacing: every object to its place with the new gap, the first staying.
*/

function
	tidy_space(grid, axis, value)
{
	if (axis === "column")
		grid.gap_x = value;
	else
		grid.gap_y = value;

	for (let i = 0; i < grid.order.length; i++)
	{
		const	object = grid.order[i];
		const	slot = tidy_slot(grid, i);

		object.x = slot.x;
		object.y = slot.y;
		layout_commit(object);
	}
}

/*
**	A child of a flex or grid container to another place among its
**	siblings, in the model and in the document alike.
*/

function
	tidy_flow_move(box, kid, index)
{
	const	list = box.children;
	const	from = list.indexOf(kid);

	if (from < 0 || from === index)
		return (false);

	list.splice(from, 1);
	list.splice(index, 0, kid);

	const	host = kid.dom.parentNode;
	const	next = list[index + 1];
	const	prev = list[index - 1];

	if (next && next.dom && next.dom.parentNode === host)
		host.insertBefore(kid.dom, next.dom);
	else if (prev && prev.dom && prev.dom.parentNode === host)
		host.insertBefore(kid.dom, prev.dom.nextSibling);
	else
		host.appendChild(kid.dom);

	workspace_tree_changed();
	return (true);
}

function
	tidy_drag(event)
{
	const	state = editor.tidy;

	if (!state)
		return ;

	if (state.kind === "gap")
	{
		const	rect = workspace_viewport_rect();
		const	zoom = workspace.camera.zoom || 1;
		const	dx = (event.clientX - rect.left) - state.origin.x;
		const	dy = (event.clientY - rect.top) - state.origin.y;
		const	grid = state.context.grid;
		const	both = (event.ctrlKey || event.metaKey) && grid.rows > 1 && grid.cols > 1;
		const	size = both ? Math.min(grid.w, grid.h) : (state.axis === "column" ? grid.w : grid.h);

		/*
		**	On the canvas a spacing may be negative (the objects overlap),
		**	down to just short of them landing on one another, where the
		**	arrangement would no longer have an order.
		*/

		let		next = Math.max(
			-(size - 1), state.start + (dx * state.out.x + dy * state.out.y) / zoom
		);

		if (event.shiftKey)
		{
			const	step = editor_space_step_size();

			next = Math.round(next / step) * step;
		}

		next = editor_round(next);
		state.value = next;
		/*
		**	Ctrl sets both directions to the value; letting go of it puts the
		**	other direction back where it started.
		*/

		const	other = state.axis === "column" ? "row" : "column";

		state.both = both;
		tidy_space(grid, other, both ? next : state.starts[other]);
		tidy_space(grid, state.axis, next);
		workspace_bake_objects(state.context.grid.order);
		editor_notify();
		return ;
	}

	if (state.kind === "swap")
	{
		/*
		**	The object follows the pointer; the place it is nearest to becomes
		**	its index, and the others take the remaining places in order.
		*/

		const	grid = state.context.grid;
		const	object = state.object;
		const	point = tidy_local(grid.parent, event.clientX, event.clientY);
		const	x = point.x - state.grab.x;
		const	y = point.y - state.grab.y;
		let		best = state.index;
		let		near = Infinity;

		for (let i = 0; i < grid.order.length; i++)
		{
			const	slot = tidy_slot(grid, i);
			const	gap = Math.hypot(slot.x - x, slot.y - y);

			if (gap < near)
			{
				near = gap;
				best = i;
			}
		}

		if (best !== state.index)
		{
			grid.order.splice(grid.order.indexOf(object), 1);
			grid.order.splice(best, 0, object);
			state.index = best;
		}

		for (let i = 0; i < grid.order.length; i++)
		{
			const	other = grid.order[i];

			if (other === object)
				continue ;

			const	slot = tidy_slot(grid, i);

			other.x = slot.x;
			other.y = slot.y;
			layout_commit(other);
		}

		object.x = x;
		object.y = y;
		layout_commit(object);
		workspace_bake_objects(grid.order);
		editor_notify();
		return ;
	}

	/*
	**	A container's child: it moves to the sibling place whose middle is
	**	nearest the pointer, the layout closes up around it, and a translate
	**	keeps it under the pointer meanwhile.
	*/

	const	box = state.context.box;
	const	kid = state.object;
	const	point = tidy_local(box, event.clientX, event.clientY);

	kid.dom.style.translate = "";

	const	kids = tidy_flow_children(box);
	let		best = null;
	let		near = Infinity;

	for (const other of kids)
	{
		const	place = el_child_local(box.dom, other.dom);
		const	gap = Math.hypot(
			place.x + place.width / 2 - point.x,
			place.y + place.height / 2 - point.y
		);

		if (gap < near)
		{
			near = gap;
			best = other;
		}
	}

	if (best && best !== kid)
		tidy_flow_move(box, kid, box.children.indexOf(best));

	const	place = el_child_local(box.dom, kid.dom);

	state.shift = {
		x: point.x - state.grab.x - place.x,
		y: point.y - state.grab.y - place.y
	};
	kid.dom.style.translate = state.shift.x + "px " + state.shift.y + "px";

	workspace_bake_objects([box]);
	editor_notify();
}

/*
**	Release: the dragged object settles into its place and the change is one
**	step in the history.
*/

function
	tidy_end()
{
	const	state = editor.tidy;

	editor.tidy = null;
	editor.mode = "idle";
	workspace.viewport.style.cursor = "";

	if (!state)
		return ;

	if (state.kind === "flow")
	{
		const	box = state.context.box;
		const	kid = state.object;
		const	from = state.from;
		const	to = box.children.indexOf(kid);

		kid.dom.style.translate = "";
		workspace_bake_objects([box]);

		if (from !== to)
		{
			editor_history_push(
				{
					undo: function(){tidy_flow_move(box, kid, from);},
					redo: function(){tidy_flow_move(box, kid, to);}
				}
			);
		}

		editor_notify();
		return ;
	}

	const	grid = state.context.grid;

	if (state.kind === "swap")
	{
		const	slot = tidy_slot(grid, state.index);

		state.object.x = slot.x;
		state.object.y = slot.y;
		layout_commit(state.object);
	}

	workspace_bake_objects(grid.order);

	/*
	**	owners and before are in the arrangement's order at the press, so
	**	each shape stays paired with its object whatever the new order.
	*/

	const	moved = state.owners;
	const	before = state.before;
	const	after = moved.map(editor_capture_model);
	let		changed = false;

	for (let i = 0; i < moved.length; i++)
	{
		if (before[i].x !== after[i].x || before[i].y !== after[i].y)
			changed = true;
	}

	if (changed)
	{
		editor_history_push(
			{
				undo: function()
				{
					for (let i = 0; i < moved.length; i++)
						editor_restore(moved[i], before[i]);
				},
				redo: function()
				{
					for (let i = 0; i < moved.length; i++)
						editor_restore(moved[i], after[i]);
				}
			}
		);
	}

	editor_notify();
}

/*
**	Escape while dragging: everything back where it was.
*/

function
	tidy_cancel()
{
	const	state = editor.tidy;

	if (!state)
		return (false);

	editor.tidy = null;
	editor.mode = "idle";
	workspace.viewport.style.cursor = "";

	if (state.kind === "flow")
	{
		state.object.dom.style.translate = "";
		tidy_flow_move(state.context.box, state.object, state.from);
		workspace_bake_objects([state.context.box]);
	}
	else
	{
		for (let i = 0; i < state.owners.length; i++)
		{
			editor_restore(state.owners[i], state.before[i]);
			layout_commit(state.owners[i]);
		}

		workspace_bake_objects(state.owners);
	}

	editor_notify();
	return (true);
}

/*
**	Hover: which handle the pointer rests on. Returns the cursor to use, or
**	null when the pointer is on none.
*/

function
	tidy_hover(client_x, client_y)
{
	const	zone = tidy_at(client_x, client_y);
	const	was = editor.tidy_hover ? editor.tidy_hover.name : null;

	editor.tidy_hover = zone;

	if ((zone ? zone.name : null) !== was)
		editor_notify();

	if (!zone)
		return (null);

	if (zone.kind === "dot")
		return ("grab");

	return (zone.axis === "column" ? "ew-resize" : "ns-resize");
}

/*
**	The value readout while a spacing pill is hovered or dragged.
*/

function
	tidy_label()
{
	if (editor.tidy && editor.tidy.kind === "gap")
		return ({kind: "gap", side: editor.tidy.axis, value: editor.tidy.value});

	if (editor.mode === "idle" && editor.tidy_hover && editor.tidy_hover.kind === "gap")
		return ({kind: "gap", side: editor.tidy_hover.axis, value: editor.tidy_hover.value});

	return (null);
}

/*
**	What to draw: the pills, circles and gap bands while the pointer is near
**	the selection; while a pill is dragged, its direction's bands outlined
**	and arrows in the gap it was grabbed by; while an object is dragged,
**	only its circle.
*/

function
	tidy_overlay()
{
	const	state = editor.tidy;
	const	context = tidy_context();

	if (!context)
		return (null);

	if (!state && !tidy_near())
		return (null);

	const	zones = tidy_zones(context);
	const	hover = editor.tidy_hover;
	const	out = {pills: [], dots: [], bands: [], ghosts: [], arrows: null};

	if (!state)
	{
		const	lit = hover && hover.kind === "gap" ? hover.axis : null;
		const	point = editor.space_point;

		/*
		**	The same rule as the spacing buttons: a pill is a thin line until
		**	the pointer comes close to it, whatever its value. A long pill
		**	(between rows) counts as close anywhere along its length.
		*/

		for (const pill of zones.pills)
		{
			const	room = pill.value ? SETTINGS.space_reveal : SETTINGS.space_reveal_bare;

			if (point && tidy_pill_reach(pill, point.x, point.y) <= room)
				out.pills.push(pill);
			else
				out.ghosts.push(pill);
		}

		out.dots = zones.dots.map(
			function(dot)
			{
				return (Object.assign({}, dot, {hot: !!hover && hover.name === dot.name}));
			}
		);
		out.bands = zones.bands.map(
			function(band)
			{
				return (Object.assign({}, band, {hot: band.axis === lit}));
			}
		);

		return (out);
	}

	if (state.kind === "gap")
	{
		out.bands = zones.bands
			.filter(function(band){return (band.axis === state.axis || state.both);})
			.map(function(band){return (Object.assign({}, band, {held: true}));});

		for (const band of zones.bands)
		{
			if (band.axis !== state.axis || band.at !== state.at)
				continue ;

			const	column = band.axis === "column";
			const	turn = band.angle * Math.PI / 180;
			const	ux = {x: Math.cos(turn), y: Math.sin(turn)};
			const	uy = {x: -Math.sin(turn), y: Math.cos(turn)};
			const	cx = band.x + ux.x * band.width / 2 + uy.x * band.height / 2;
			const	cy = band.y + ux.y * band.width / 2 + uy.y * band.height / 2;

			out.arrows = editor_split_arrows(
				cx, cy, column ? band.width : band.height,
				band.angle + (column ? 0 : 90), state.value < 0
			);
		}

		return (out);
	}

	/*
	**	The dragged object's circle rides with it (the translate of a
	**	container's child is not part of its layout box, so it is added).
	*/

	const	object = state.object;
	let		centre = null;

	if (state.kind === "flow")
	{
		const	place = el_child_local(context.box.dom, object.dom);
		const	shift = state.shift || {x: 0, y: 0};

		centre = tidy_screen(
			context.box,
			place.x + shift.x + place.width / 2,
			place.y + shift.y + place.height / 2
		);
	}
	else
	{
		centre = tidy_screen(
			context.grid.parent,
			object.x + context.grid.w / 2,
			object.y + context.grid.h / 2
		);
	}

	out.dots.push({name: "tidy:dot:held", kind: "dot", cx: centre.x, cy: centre.y, hot: true});
	return (out);
}
