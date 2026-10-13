
/*
**	Pivot point.
**
**	The point an object turns around. It rests at the middle and is not
**	written anywhere while it is there; moved anywhere else it is kept on the
**	object as object.pivot = {x, y}, fractions of its width and height (so it
**	stays put on the object through moves, turns, flips and resizes), and is
**	written to the object's CSS as transform-origin (see workspace_pivot_css
**	in script.js).
**
**	The pivot always comes first: pressed before any other handle under it
**	(a resize handle when it is on a corner, a spacing button), and the
**	reorder circles and gap buttons of tidy.js step aside from it (see
**	pivot_clear and pivot_clear_dots).
**
**	A selection of several objects has a pivot of its own, for turning them
**	together: kept as fractions of the selection frame while that selection
**	lasts, not stored on the objects.
**
**	The handle (assets/pivot_point.svg) sits on the pivot. Dragging it moves
**	the pivot, snapping to the frame's corners, edge middles and middle;
**	double-clicking it puts it back in the middle.
*/

const	PIVOT = {
	size: 18,
	grab: 8,
	snap: 8,
	fine: 10000
};

/*
**	A point on an object, given as fractions of its box, in the world; and
**	back. The object's own turn and flips are taken into account.
*/

function
	pivot_object_world(object, fx, fy)
{
	const	w = object.width;
	const	h = object.height;
	let		dx = (fx - 0.5) * w;
	let		dy = (fy - 0.5) * h;

	if (object.flip_x)
		dx = -dx;

	if (object.flip_y)
		dy = -dy;

	const	radians = (object.rotation || 0) * Math.PI / 180;
	const	c = Math.cos(radians);
	const	s = Math.sin(radians);

	return (
		editor_to_world(
			object.parent,
			object.x + w / 2 + dx * c - dy * s,
			object.y + h / 2 + dx * s + dy * c
		)
	);
}

function
	pivot_object_fraction(object, wx, wy)
{
	const	w = object.width || 1;
	const	h = object.height || 1;
	const	local = editor_to_local(object.parent, wx, wy);
	const	ox = local.x - (object.x + object.width / 2);
	const	oy = local.y - (object.y + object.height / 2);
	const	radians = (object.rotation || 0) * Math.PI / 180;
	const	c = Math.cos(radians);
	const	s = Math.sin(radians);
	let		dx = ox * c + oy * s;
	let		dy = -ox * s + oy * c;

	if (object.flip_x)
		dx = -dx;

	if (object.flip_y)
		dy = -dy;

	return ({x: 0.5 + dx / w, y: 0.5 + dy / h});
}

/*
**	The same for the selection frame (its first corner, across and down).
*/

function
	pivot_frame_world(frame, fx, fy)
{
	const	c = frame.corners;

	return (
		{
			x: c[0].x + (c[1].x - c[0].x) * fx + (c[3].x - c[0].x) * fy,
			y: c[0].y + (c[1].y - c[0].y) * fx + (c[3].y - c[0].y) * fy
		}
	);
}

function
	pivot_frame_fraction(frame, wx, wy)
{
	const	c = frame.corners;
	const	ax = c[1].x - c[0].x;
	const	ay = c[1].y - c[0].y;
	const	bx = c[3].x - c[0].x;
	const	by = c[3].y - c[0].y;
	const	det = ax * by - ay * bx;

	if (!det)
		return ({x: 0.5, y: 0.5});

	const	px = wx - c[0].x;
	const	py = wy - c[0].y;

	return ({x: (px * by - py * bx) / det, y: (ax * py - ay * px) / det});
}

function
	pivot_same(list, other)
{
	if (!list || list.length !== other.length)
		return (false);

	for (const object of other)
	{
		if (list.indexOf(object) < 0)
			return (false);
	}

	return (true);
}

/*
**	The selection's pivot in the world. While turning, it is the point the
**	turn started around (a frame around mixed turns changes shape as it
**	goes, and the pivot must not wander with it).
*/

function
	pivot_world()
{
	const	selection = editor.selection;

	if (!selection.length)
		return (null);

	if (editor.mode === "rotate" && editor.rotate_pivot)
		return (editor.rotate_pivot);

	if (selection.length === 1)
	{
		const	object = selection[0];
		const	pivot = object.pivot;

		return (pivot_object_world(object, pivot ? pivot.x : 0.5, pivot ? pivot.y : 0.5));
	}

	const	frame = editor_frame();

	if (!frame)
		return (null);

	const	group = editor.pivot_group;

	if (group && pivot_same(group.objects, selection))
		return (pivot_frame_world(frame, group.x, group.y));

	return (frame.center);
}

/*
**	After turning a selection of several objects around its pivot, the pivot
**	is pinned again where it was in the world, against the frame as it is now.
*/

function
	pivot_reanchor(world)
{
	const	selection = editor.selection;

	if (selection.length < 2 || !world)
		return ;

	const	group = editor.pivot_group;

	if (!group || !pivot_same(group.objects, selection))
		return ;

	const	frame = editor_frame();

	if (!frame)
		return ;

	const	at = pivot_frame_fraction(frame, world.x, world.y);

	group.x = at.x;
	group.y = at.y;
}

/*
**	Whether the handle shows: a selection on the screen big enough for
**	handles, not while text or media is being edited, and only while nothing
**	else is being dragged.
*/

function
	pivot_shown()
{
	if (
		!editor.selection.length || editor.fast || editor.editing_text || editor.media ||
		(editor.mode !== "idle" && editor.mode !== "rotate" && editor.mode !== "pivot")
	)
		return (false);

	const	frame = editor_frame();

	if (!frame || (typeof(editor_space_roomy) === "function" && !editor_space_roomy(frame)))
		return (false);

	return (true);
}

function
	pivot_screen()
{
	const	world = pivot_world();

	return (world ? workspace_world_to_screen(world.x, world.y) : null);
}

function
	pivot_at(client_x, client_y)
{
	if (!pivot_shown())
		return (false);

	const	point = pivot_screen();
	const	rect = workspace_viewport_rect();

	return (
		!!point &&
		Math.hypot(client_x - rect.left - point.x, client_y - rect.top - point.y) <= PIVOT.grab
	);
}

/*
**	Moving the pivot.
*/

function
	pivot_copy(value)
{
	return (value ? Object.assign({}, value) : null);
}

function
	pivot_press(event)
{
	if (!pivot_at(event.clientX, event.clientY))
		return (false);

	const	single = editor.selection.length === 1 ? editor.selection[0] : null;

	editor.pivot_drag = {
		object: single,
		before: single ? pivot_copy(single.pivot) : pivot_copy(editor.pivot_group),
		moved: false
	};
	editor.mode = "pivot";
	workspace.viewport.style.cursor = "grabbing";
	editor_notify();
	return (true);
}

function
	pivot_round(value)
{
	return (Math.round(value * PIVOT.fine) / PIVOT.fine);
}

function
	pivot_set(fraction)
{
	const	state = editor.pivot_drag;
	const	middle = Math.abs(fraction.x - 0.5) < 1 / PIVOT.fine && Math.abs(fraction.y - 0.5) < 1 / PIVOT.fine;
	const	at = {x: pivot_round(fraction.x), y: pivot_round(fraction.y)};

	if (state && state.object)
	{
		state.object.pivot = middle ? null : at;
		workspace_bake_objects([state.object]);
	}
	else
		editor.pivot_group = middle ? null : {objects: editor.selection.slice(), x: at.x, y: at.y};
}

function
	pivot_drag(event)
{
	const	state = editor.pivot_drag;

	if (!state)
		return ;

	const	frame = editor_frame();

	if (!frame)
		return ;

	const	rect = workspace_viewport_rect();
	const	mouse = {x: event.clientX - rect.left, y: event.clientY - rect.top};
	let		world = workspace_screen_to_world(event.clientX, event.clientY);

	/*
	**	Snaps to the frame's corners, edge middles and middle, unless Ctrl
	**	is held (Alt is what reaches a pivot covered by a reorder circle).
	*/

	if (!(event.ctrlKey || event.metaKey))
	{
		const	points = editor_frame_points(frame);
		let		best = null;
		let		near = PIVOT.snap;

		points.center = frame.center;

		for (const name in points)
		{
			const	screen = workspace_world_to_screen(points[name].x, points[name].y);
			const	gap = Math.hypot(screen.x - mouse.x, screen.y - mouse.y);

			if (gap <= near)
			{
				near = gap;
				best = points[name];
			}
		}

		if (best)
			world = {x: best.x, y: best.y};
	}

	state.moved = true;
	pivot_set(
		state.object
		? pivot_object_fraction(state.object, world.x, world.y)
		: pivot_frame_fraction(frame, world.x, world.y)
	);
	editor_notify();
}

function
	pivot_history(object, before, after)
{
	if (!object)
		return ;

	const	same = (
		(!before && !after) ||
		(before && after && before.x === after.x && before.y === after.y)
	);

	if (same)
		return ;

	editor_history_push(
		{
			undo: function()
			{
				object.pivot = pivot_copy(before);
				workspace_bake_objects([object]);
			},
			redo: function()
			{
				object.pivot = pivot_copy(after);
				workspace_bake_objects([object]);
			}
		}
	);
}

function
	pivot_end()
{
	const	state = editor.pivot_drag;

	editor.pivot_drag = null;
	editor.mode = "idle";
	workspace.viewport.style.cursor = "";

	if (state && state.object)
		pivot_history(state.object, state.before, pivot_copy(state.object.pivot));

	editor_notify();
}

function
	pivot_cancel()
{
	const	state = editor.pivot_drag;

	if (!state)
		return (false);

	if (state.object)
	{
		state.object.pivot = pivot_copy(state.before);
		workspace_bake_objects([state.object]);
	}
	else
		editor.pivot_group = pivot_copy(state.before);

	editor.pivot_drag = null;
	editor.mode = "idle";
	workspace.viewport.style.cursor = "";
	editor_notify();
	return (true);
}

/*
**	Back to the middle (double-click on the handle).
*/

function
	pivot_reset()
{
	const	selection = editor.selection;

	if (selection.length === 1)
	{
		const	object = selection[0];
		const	before = pivot_copy(object.pivot);

		object.pivot = null;
		workspace_bake_objects([object]);
		pivot_history(object, before, null);
	}
	else
		editor.pivot_group = null;

	editor_notify();
}

/*
**	Gap buttons (canvas and container alike) that would sit on the pivot
**	handle slide along their gap, the shorter way, until they clear it. A
**	button is upright in its own frame (width across, height along) and
**	turned by angle, in screen pixels.
*/

function
	pivot_clear(pills)
{
	if (!pills || !pills.length || !pivot_shown())
		return (pills);

	const	world = pivot_world();

	if (!world)
		return (pills);

	const	point = workspace_world_to_screen(world.x, world.y);
	const	room = PIVOT.size / 2 + 3;

	for (const pill of pills)
	{
		const	radians = (pill.angle || 0) * Math.PI / 180;
		const	ax = -Math.sin(radians);
		const	ay = Math.cos(radians);
		const	dx = point.x - pill.cx;
		const	dy = point.y - pill.cy;
		const	along = dx * ax + dy * ay;
		const	across = Math.abs(dx * ay - dy * ax);
		const	reach = pill.height / 2 + room;

		if (across > pill.width / 2 + room || Math.abs(along) >= reach)
			continue ;

		/*
		**	A long button (one running along a whole row) keeps the longer
		**	of its two halves either side of the pivot; a short one slides
		**	clear whole.
		*/

		const	least = (
			typeof(SPACE_ART) !== "undefined"
			? SPACE_ART.normal["default"].height * SETTINGS.space_unit
			: 20
		);
		const	low = (along - room) - (-pill.height / 2);
		const	high = pill.height / 2 - (along + room);
		let		shift = along >= 0 ? along - reach : along + reach;

		if (Math.max(low, high) >= least)
		{
			const	from = low >= high ? -pill.height / 2 : along + room;
			const	length = Math.max(low, high);

			shift = from + length / 2;
			pill.height = length;
		}

		pill.cx += ax * shift;
		pill.cy += ay * shift;
	}

	return (pills);
}

/*
**	Reorder circles on the pivot step down just below it, so both can be
**	reached (the middle circle of a row of three sits on the pivot of the
**	row).
*/

function
	pivot_clear_dots(dots)
{
	if (!dots || !dots.length || !pivot_shown())
		return (dots);

	const	point = pivot_screen();

	if (!point)
		return (dots);

	const	reach = PIVOT.size / 2 + (typeof(TIDY) !== "undefined" ? TIDY.dot : 5) + 3;

	for (const dot of dots)
	{
		if (Math.hypot(dot.cx - point.x, dot.cy - point.y) < reach)
		{
			dot.cx = point.x;
			dot.cy = point.y + reach;
		}
	}

	return (dots);
}

/*
**	What to draw: the handle, on the screen.
*/

function
	pivot_overlay()
{
	if (!pivot_shown())
		return (null);

	const	point = pivot_screen();

	return (point ? {x: point.x, y: point.y, size: PIVOT.size, held: editor.mode === "pivot"} : null);
}
