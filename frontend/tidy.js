
/*
**	Tidy selections.
**
**	When the selected objects share a parent and stand evenly spaced, they
**	can be handled as one arrangement, the way Figma does. Two kinds:
**
**	  uniform: all the same size, in a row, a column or a grid (every row
**	  full but the last, which fills from the left);
**
**	  lines: any sizes, in columns (each a stack, left aligned, all starting
**	  at the same top) or in rows (each a line, top aligned, all starting at
**	  the same left), with one spacing between the lines and one inside
**	  them. A tall object beside two rows of small ones is a column of its
**	  own.
**
**	  spread: any sizes and spacings, one after another in a row or a
**	  column (none overlapping that way), standing anywhere across, as
**	  Figma offers for any such selection. Dragging a pill spaces them all
**	  evenly by it.
**
**	Either way:
**
**	  a spacing pill sits in every gap between neighbours (a long one between
**	  rows); dragging one respaces the whole arrangement in that direction,
**	  the first object staying put;
**
**	  a circle sits in the middle of every object; dragging one moves that
**	  object to another place in the arrangement (uniform: the others close
**	  up behind it and make room in front of it; lines: it trades places
**	  with the object it is dropped on, and the lines are laid out again so
**	  the spacing stays even).
**
**	A flex or grid container gets the same circles on its children: dragging
**	one reorders the children in the document, and the layout does the rest.
**	(Its gaps are set by the gap buttons of the spacing system.)
**
**	Rotated objects take part too: an arrangement is measured in a frame of
**	its own, turned with its objects (see tidy_frames_of).
**
**	Coordinates are that frame's (the parent's own when nothing is turned),
**	turned to the screen only to draw and to hit-test.
*/

const	TIDY = {
	tolerance: 0.5,
	turned_tolerance: 2,
	dot: 5,
	dot_grab: 10,
	row_reach: 0.8,
	glide: 180,
	leave: 8,
	most: 400			// largest selection the circles and spacing pills are offered for
};

/*
**	Moving into place smoothly: where each node was on the screen before a
**	change is taken first; once the change is laid out, each is started off
**	at its old place (a translate animation, which costs no layout) and
**	slides to the new one. A slide already running is picked up from where
**	it is. done runs when the last one ends.
*/

function
	tidy_rects(nodes)
{
	const	out = new Map();

	for (const node of nodes)
	{
		if (node && node.getBoundingClientRect)
			out.set(node, node.getBoundingClientRect());
	}

	return (out);
}

function
	tidy_glide(before, done)
{
	let		running = 0;

	for (const entry of before)
	{
		const	node = entry[0];
		const	old = entry[1];

		if (!node.isConnected)
			continue ;

		if (node.__tidy_glide)
			node.__tidy_glide.cancel();

		const	now = node.getBoundingClientRect();
		const	size = node.offsetWidth || (node.getBBox ? node.getBBox().width : 0);
		/*
		**	translate moves it in its parent's frame: inside a turned parent
		**	the screen offset is turned back into that frame, or the glide
		**	would come in sideways (rolling round instead of sliding).
		*/

		const	parent = node.parentNode;
		const	turn = (
			parent && parent.nodeType === 1 && typeof(editor_world_angle) === "function"
			? editor_world_angle(parent)
			: 0
		);
		const	turned = turn || (node.style && /rotate|scale/.test(node.style.transform || ""));
		const	scale = (
			(!turned && size ? now.width / size : 0) || (workspace.content_scale || 1)
		);
		let		dx = (old.left - now.left) / scale;
		let		dy = (old.top - now.top) / scale;

		if (turn)
		{
			const	r = -turn * Math.PI / 180;
			const	c = Math.cos(r);
			const	s = Math.sin(r);
			const	x = dx * c - dy * s;

			dy = dx * s + dy * c;
			dx = x;
		}

		if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)
			continue ;

		const	glide = node.animate(
			[
				{translate: dx + "px " + dy + "px"},
				{translate: "0px 0px"}
			],
			{duration: TIDY.glide, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)"}
		);

		running++;
		node.__tidy_glide = glide;
		glide.onfinish = glide.oncancel = function()
		{
			if (node.__tidy_glide === glide)
				node.__tidy_glide = null;

			if (--running === 0 && done)
				done();
		};
	}

	if (!running && done)
		done();
}

/*
**	Dragging a child of a flex or grid container (not by its circle, by the
**	child itself) reorders it within the layout too, like Figma does, rather
**	than taking it out of the layout. Returns true when the drag was taken.
*/

function
	tidy_flow_drag_start(kid, event)
{
	const	box = kid ? kid.parent : null;
	const	kids = tidy_flow_children(box);

	if (!box || kids.indexOf(kid) < 0 || kids.length < 2)
		return (false);

	editor.tidy = tidy_flow_state(
		{kind: "flow", box: box, kids: kids}, kid, editor.start_client_x, editor.start_client_y
	);
	editor.mode = "tidy";
	editor.tidy_hover = null;
	workspace.viewport.style.cursor = "grabbing";
	tidy_drag(event);
	return (true);
}

/*
**	The drag of a laid-out child, by the child or by its circle alike: where
**	every child stood (for undo and cancel) and whether the grid places them
**	in cells (then the child swaps cells; reordering alone would move none).
*/

function
	tidy_flow_state(context, kid, client_x, client_y)
{
	const	box = context.box;
	const	press = tidy_local(box, client_x, client_y);
	const	place = el_child_local(box.dom, kid.dom);

	return (
		{
			context: context,
			kind: "flow",
			object: kid,
			from: box.children.indexOf(kid),
			snapshot: tidy_flow_snapshot(box),
			cells: !!tidy_grid_cell_of(kid),
			grab: {x: press.x - place.x, y: press.y - place.y}
		}
	);
}

/*
**	How close positions must be to count as equal while an arrangement is
**	read. Rotating a group rounds every object's new place to a whole pixel,
**	which along a turned frame is off by up to about one pixel per object,
**	so a turned arrangement is read more loosely.
*/

let		tidy_tol = TIDY.tolerance;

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
		if (!out.length || value - out[out.length - 1] > tidy_tol)
			out.push(value);
	}

	return (out);
}

function
	tidy_level_of(levels, value)
{
	for (let i = 0; i < levels.length; i++)
	{
		if (Math.abs(levels[i] - value) <= tidy_tol)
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
		if (Math.abs((levels[i] - levels[i - 1] - size) - gap) > tidy_tol)
			return (null);
	}

	return (Math.abs(gap) <= tidy_tol ? 0 : gap);
}

/*
**	The arrangement a selection forms, or null. Both kinds carry parent,
**	order (every object), gap_x and gap_y (the spacing across and down) and
**	has_x / has_y (whether there is any spacing that way).
*/

function
	tidy_grid(objects)
{
	if (!objects || objects.length < 2)
		return (null);

	const	parent = objects[0].parent || null;

	for (const object of objects)
	{
		if (
			(object.parent || null) !== parent || object.flow ||
			object.locked || !object.dom || object.detached
		)
			return (null);
	}

	/*
	**	Detection runs on stand-ins: each object's box in the arrangement's
	**	frame. The results are turned back to the objects themselves.
	*/

	let		frame = null;
	let		grid = null;

	for (const each of tidy_frames_of(objects))
	{
		const	probe = {frame: each};
		const	stand = objects.map(
			function(object)
			{
				return (Object.assign({object: object}, tidy_box(probe, object)));
			}
		);

		tidy_tol = each.turn || each.bounds ? TIDY.turned_tolerance : TIDY.tolerance;
		grid = (
			tidy_uniform(stand, parent) ||
			tidy_lines(stand, parent, "row", false) ||
			tidy_lines(stand, parent, "column", false) ||
			tidy_lines(stand, parent, "row", true) ||
			tidy_lines(stand, parent, "column", true) ||
			tidy_spread(stand, parent, "row") ||
			tidy_spread(stand, parent, "column")
		);
		tidy_tol = TIDY.tolerance;

		if (grid)
		{
			frame = each;
			break ;
		}
	}

	if (!grid)
		return (null);

	const	real = function(list){return (list.map(function(item){return (item.object);}));};

	/*
	**	Turned back and forth, positions pick up specks of rounding; the
	**	spacings are kept to a hundredth, or to whole pixels in a turned
	**	frame, where the rounding is coarser.
	*/

	const	fine = function(value)
	{
		return (
			frame.turn || frame.bounds
			? Math.round(value)
			: Math.round(value * 100) / 100
		);
	};

	grid.frame = frame;
	grid.gap_x = fine(grid.gap_x);
	grid.gap_y = fine(grid.gap_y);
	grid.order = real(grid.order);

	if (grid.lines)
		grid.lines = grid.lines.map(real);

	return (grid);
}

/*
**	Rotated objects. An arrangement is measured in a frame of its own:
**
**	  when every object is turned by the same angle, give or take quarter
**	  turns, the frame is turned by that angle, and each object is its own
**	  size there, sideways if it is a quarter turn off. So a tidy row that
**	  is rotated as a whole is still a tidy row, at any angle;
**
**	  otherwise the frame is the parent's, and each object counts as the
**	  upright box around it.
**
**	frame: {turn (degrees), cos, sin, bounds (true for the second case)}.
*/

const	TIDY_TURN_TOLERANCE = 0.05;

function
	tidy_quarter(degrees)
{
	let		rest = (((degrees || 0) % 90) + 90) % 90;

	if (rest > 90 - TIDY_TURN_TOLERANCE)
		rest -= 90;

	return (rest);
}

function
	tidy_frame(angle, bounds)
{
	const	radians = angle * Math.PI / 180;
	const	quarter = Math.abs(angle / 90 - Math.round(angle / 90)) < 1e-9;

	return (
		{
			turn: angle,
			cos: quarter ? Math.round(Math.cos(radians)) : Math.cos(radians),
			sin: quarter ? Math.round(Math.sin(radians)) : Math.sin(radians),
			bounds: bounds
		}
	);
}

/*
**	The frames to read a selection in, best first: turned by the angle all
**	share (so a group turned upside down still reads in its own order),
**	then by the angle they share give or take quarter turns, then upright
**	boxes.
*/

function
	tidy_frames_of(objects)
{
	const	out = [];
	const	whole = function(degrees)
	{
		const	rest = (((degrees || 0) % 360) + 360) % 360;

		return (rest > 360 - TIDY_TURN_TOLERANCE ? rest - 360 : rest);
	};
	const	full = whole(objects[0].rotation);
	const	quarter = tidy_quarter(objects[0].rotation);
	let		same_full = true;
	let		same_quarter = true;

	for (const object of objects)
	{
		if (Math.abs(whole((object.rotation || 0) - full)) > TIDY_TURN_TOLERANCE)
			same_full = false;

		if (Math.abs(tidy_quarter((object.rotation || 0) - quarter)) > TIDY_TURN_TOLERANCE)
			same_quarter = false;
	}

	const	clean = function(angle){return (Math.abs(angle) <= TIDY_TURN_TOLERANCE ? 0 : angle);};

	if (same_full)
		out.push(tidy_frame(clean(full), false));

	if (same_quarter && (!same_full || clean(quarter) !== clean(full)))
		out.push(tidy_frame(clean(quarter), false));

	if (!same_quarter || clean(quarter) !== 0)
		out.push(tidy_frame(0, true));

	return (out);
}

/*
**	An object's box in the arrangement's frame: {x, y, width, height}.
*/

function
	tidy_box(grid, object)
{
	const	frame = grid.frame;
	const	w = object.width;
	const	h = object.height;
	const	cx = object.x + w / 2;
	const	cy = object.y + h / 2;
	const	x = cx * frame.cos + cy * frame.sin;
	const	y = -cx * frame.sin + cy * frame.cos;
	let		width = w;
	let		height = h;

	if (frame.bounds)
	{
		const	radians = (object.rotation || 0) * Math.PI / 180;
		const	c = Math.abs(Math.cos(radians));
		const	s = Math.abs(Math.sin(radians));

		width = w * c + h * s;
		height = w * s + h * c;
	}
	else if (Math.abs(Math.round(((object.rotation || 0) - frame.turn) / 90)) % 2 === 1)
	{
		width = h;
		height = w;
	}

	return ({x: x - width / 2, y: y - height / 2, width: width, height: height});
}

/*
**	Moves an object so that its box in the frame starts at x, y.
*/

function
	tidy_put(grid, object, x, y)
{
	const	frame = grid.frame;
	const	box = tidy_box(grid, object);
	const	fx = x + box.width / 2;
	const	fy = y + box.height / 2;

	object.x = fx * frame.cos - fy * frame.sin - object.width / 2;
	object.y = fx * frame.sin + fy * frame.cos - object.height / 2;
	layout_commit(object);
}

function
	tidy_centre(grid, object)
{
	const	box = tidy_box(grid, object);

	return (tidy_fscreen(grid, box.x + box.width / 2, box.y + box.height / 2));
}

/*
**	Same size, evenly spaced: {mode "uniform", rows, cols, w, h, x0, y0, ...}
**	with order row by row.
*/

function
	tidy_uniform(objects, parent)
{
	const	w = objects[0].width;
	const	h = objects[0].height;

	for (const object of objects)
	{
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
			mode: "uniform",
			parent: parent,
			order: cells.slice(0, objects.length),
			rows: rows,
			cols: cols,
			w: w,
			h: h,
			x0: lefts[0],
			y0: tops[0],
			gap_x: gap_x,
			gap_y: gap_y,
			has_x: cols > 1,
			has_y: rows > 1
		}
	);
}

/*
**	Any sizes, in lines: major "column" for columns (lines side by side,
**	each a stack), "row" for rows (lines one under another, each running
**	across). Along a line is "minor". {mode "lines", major, lines (each in
**	order), a0 / b0 (where the first line starts, across / along)}.
**
**	Spacing may be negative (the lines, or the objects in a line, overlap)
**	as long as each still starts and ends after the one before it. Such a
**	reading is only tried (overlap true) when none without it fits, so a
**	layout that reads both ways reads the plain way.
*/

function
	tidy_lines(objects, parent, major, overlap)
{
	const	tol = tidy_tol;
	const	across = major === "column";
	const	at_a = function(o){return (across ? o.x : o.y);};
	const	size_a = function(o){return (across ? o.width : o.height);};
	const	at_b = function(o){return (across ? o.y : o.x);};
	const	size_b = function(o){return (across ? o.height : o.width);};
	const	sorted = objects.slice().sort(function(p, q){return (at_a(p) - at_a(q));});
	const	lines = [];
	let		end = -Infinity;

	/*
	**	Objects overlapping across belong to one line; when lines may
	**	overlap, objects starting at the same place do.
	*/

	for (const object of sorted)
	{
		const	same = lines.length && (
			overlap
			? Math.abs(at_a(object) - at_a(lines[lines.length - 1][0])) <= tol
			: at_a(object) < end - tol
		);

		if (same)
		{
			lines[lines.length - 1].push(object);
			end = Math.max(end, at_a(object) + size_a(object));
		}
		else
		{
			lines.push([object]);
			end = at_a(object) + size_a(object);
		}
	}

	let		minor = null;
	let		b0 = null;
	const	starts = [];
	const	ends = [];

	for (const line of lines)
	{
		const	start = at_a(line[0]);
		let		thick = 0;

		for (const object of line)
		{
			if (Math.abs(at_a(object) - start) > tol)
				return (null);

			thick = Math.max(thick, size_a(object));
		}

		line.sort(function(p, q){return (at_b(p) - at_b(q));});

		if (b0 === null)
			b0 = at_b(line[0]);
		else if (Math.abs(at_b(line[0]) - b0) > tol)
			return (null);

		for (let i = 1; i < line.length; i++)
		{
			const	gap = at_b(line[i]) - (at_b(line[i - 1]) + size_b(line[i - 1]));
			const	least = overlap ? -Math.min(size_b(line[i - 1]), size_b(line[i])) : 0;

			if (gap < least + (overlap ? tol : -tol))
				return (null);

			if (minor === null)
				minor = gap;
			else if (Math.abs(gap - minor) > tol)
				return (null);
		}

		starts.push(start);
		ends.push(start + thick);
	}

	let		gap_major = null;

	for (let k = 1; k < lines.length; k++)
	{
		const	gap = starts[k] - ends[k - 1];
		const	least = overlap ? -Math.min(ends[k - 1] - starts[k - 1], ends[k] - starts[k]) : 0;

		if (gap < least + (overlap ? tol : -tol))
			return (null);

		if (gap_major === null)
			gap_major = gap;
		else if (Math.abs(gap - gap_major) > tol)
			return (null);
	}

	const	clean = function(value)
	{
		return (value === null || Math.abs(value) <= tol ? 0 : value);
	};

	return (
		{
			mode: "lines",
			parent: parent,
			major: major,
			lines: lines,
			order: [].concat.apply([], lines),
			a0: starts[0],
			b0: b0,
			gap_x: clean(across ? gap_major : minor),
			gap_y: clean(across ? minor : gap_major),
			has_x: across ? lines.length > 1 : minor !== null,
			has_y: across ? minor !== null : lines.length > 1
		}
	);
}

/*
**	Any sizes, one after another along a row ("row") or a column
**	("column"), each starting where the one before it ends or later, and
**	anywhere across: a lines arrangement of one line, loose (each object
**	keeps its own place across, and the spacings may differ until a pill
**	is dragged; gap is then their average, used when objects trade places).
*/

function
	tidy_spread(objects, parent, major)
{
	const	tol = tidy_tol;
	const	row = major === "row";
	const	at = function(o){return (row ? o.x : o.y);};
	const	size = function(o){return (row ? o.width : o.height);};
	const	line = objects.slice().sort(function(p, q){return (at(p) - at(q));});
	let		total = 0;

	for (let i = 1; i < line.length; i++)
	{
		const	gap = at(line[i]) - (at(line[i - 1]) + size(line[i - 1]));

		if (gap < -tol)
			return (null);

		total += gap;
	}

	const	gap = total / (line.length - 1);
	const	clean = Math.abs(gap) <= tol ? 0 : gap;

	return (
		{
			mode: "lines",
			loose: true,
			parent: parent,
			major: row ? "row" : "column",
			lines: [line],
			order: line.slice(),
			a0: Math.min.apply(null, line.map(function(o){return (row ? o.y : o.x);})),
			b0: at(line[0]),
			gap_x: row ? clean : 0,
			gap_y: row ? 0 : clean,
			has_x: row,
			has_y: !row
		}
	);
}

/*
**	How far a lines arrangement's spacing may go below 0 in one direction:
**	to just short of a line (or an object in a line) no longer ending after
**	the one before it.
*/

function
	tidy_lines_least(grid, axis)
{
	const	across = grid.major === "column";
	const	is_major = (axis === "column") === across;
	let		least = Infinity;

	if (is_major)
	{
		if (grid.lines.length < 2)
			return (0);

		for (const line of grid.lines)
		{
			let		thick = 0;

			for (const object of line)
			{
				const	box = tidy_box(grid, object);

				thick = Math.max(thick, across ? box.width : box.height);
			}

			least = Math.min(least, thick);
		}
	}
	else
	{
		for (const line of grid.lines)
		{
			if (line.length < 2)
				continue ;

			for (const object of line)
			{
				const	box = tidy_box(grid, object);

				least = Math.min(least, across ? box.height : box.width);
			}
		}
	}

	return (least === Infinity ? 0 : -(least - 1));
}

/*
**	Where every object of a lines arrangement goes with its spacing: each
**	line as thick as its thickest object, one after another.
*/

function
	tidy_lines_places(grid)
{
	const	across = grid.major === "column";
	const	places = new Map();
	let		a = grid.a0;

	for (const line of grid.lines)
	{
		let		b = grid.b0;
		let		thick = 0;

		for (const object of line)
		{
			const	box = tidy_box(grid, object);

			const	own = grid.loose ? (across ? box.x : box.y) : a;

			places.set(object, across ? {x: own, y: b} : {x: b, y: own});
			b += (across ? box.height : box.width) + (across ? grid.gap_y : grid.gap_x);
			thick = Math.max(thick, across ? box.width : box.height);
		}

		a += thick + (across ? grid.gap_x : grid.gap_y);
	}

	return (places);
}

function
	tidy_lines_layout(grid, skip)
{
	const	places = tidy_lines_places(grid);

	for (const entry of places)
	{
		if (entry[0] === skip)
			continue ;

		tidy_put(grid, entry[0], entry[1].x, entry[1].y);
	}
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

	if (editor.selection.length >= 2 && editor.selection.length <= TIDY.most)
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

/*
**	The same in an arrangement's frame (turned within its parent).
*/

function
	tidy_fscreen(grid, x, y)
{
	const	frame = grid.frame;

	return (tidy_screen(grid.parent, x * frame.cos - y * frame.sin, x * frame.sin + y * frame.cos));
}

function
	tidy_fangle(grid)
{
	return (tidy_angle(grid.parent) + grid.frame.turn);
}

function
	tidy_frect(grid, x, y, width, height)
{
	const	a = tidy_fscreen(grid, x, y);
	const	b = tidy_fscreen(grid, x + width, y);
	const	d = tidy_fscreen(grid, x, y + height);

	return (
		{
			x: a.x,
			y: a.y,
			width: Math.hypot(b.x - a.x, b.y - a.y),
			height: Math.hypot(d.x - a.x, d.y - a.y),
			angle: tidy_fangle(grid)
		}
	);
}

function
	tidy_flocal(grid, client_x, client_y)
{
	const	frame = grid.frame;
	const	point = tidy_local(grid.parent, client_x, client_y);

	return (
		{
			x: point.x * frame.cos + point.y * frame.sin,
			y: -point.x * frame.sin + point.y * frame.cos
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

	/*
	**	Zoomed out until the selection is small on the screen, the handles
	**	hide like the spacing buttons do (not while one is being dragged).
	*/

	if (!editor.tidy && !editor_space_roomy(editor_frame()))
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

		if (typeof(pivot_clear_dots) === "function")
			pivot_clear_dots(out.dots);

		return (out);
	}

	const	grid = context.grid;

	if (grid.mode === "lines")
	{
		tidy_lines_zones(grid, out, thick, long);

		if (typeof(pivot_clear) === "function")
		{
			pivot_clear(out.pills);
			pivot_clear_dots(out.dots);
		}

		return (out);
	}

	const	parent = grid.parent;
	const	turn = tidy_fangle(grid);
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
			const	middle = tidy_fscreen(grid, x + grid.gap_x / 2, slot.y + grid.h / 2);
			const	band = tidy_frect(
				grid, x + Math.min(0, grid.gap_x), slot.y, Math.abs(grid.gap_x), grid.h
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
			const	middle = tidy_fscreen(grid, grid.x0 + span_x / 2, y + grid.gap_y / 2);
			const	band = tidy_frect(
				grid, grid.x0, y + Math.min(0, grid.gap_y), span_x, Math.abs(grid.gap_y)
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

		const	centre = tidy_fscreen(grid, slot.x + grid.w / 2, slot.y + grid.h / 2);

		out.dots.push({name: "tidy:dot:" + i, kind: "dot", index: i, cx: centre.x, cy: centre.y});
	}

	if (typeof(pivot_clear) === "function")
	{
		pivot_clear(out.pills);
		pivot_clear_dots(out.dots);
	}

	return (out);
}

/*
**	The handles of a lines arrangement: a long pill between neighbouring
**	lines (running their whole length), a short one between neighbours
**	inside a line, and a circle on every object.
*/

function
	tidy_lines_zones(grid, out, thick, long)
{
	const	parent = grid.parent;
	const	turn = tidy_fangle(grid);
	const	zoom = workspace.camera.zoom || 1;
	const	across = grid.major === "column";
	const	gap_major = across ? grid.gap_x : grid.gap_y;
	const	gap_minor_all = across ? grid.gap_y : grid.gap_x;
	const	axis_major = across ? "column" : "row";
	const	axis_minor = across ? "row" : "column";
	const	rect = function(a, b, size_a, size_b)
	{
		return (across ? tidy_frect(grid, a, b, size_a, size_b) : tidy_frect(grid, b, a, size_b, size_a));
	};
	const	point = function(a, b)
	{
		return (across ? tidy_fscreen(grid, a, b) : tidy_fscreen(grid, b, a));
	};
	const	info = grid.lines.map(
		function(line)
		{
			let		width = 0;
			let		reach = -Infinity;

			for (const object of line)
			{
				const	box = tidy_box(grid, object);

				width = Math.max(width, across ? box.width : box.height);
				reach = Math.max(reach, across ? box.y + box.height : box.x + box.width);
			}

			const	first = tidy_box(grid, line[0]);

			return ({start: across ? first.x : first.y, thick: width, reach: reach});
		}
	);
	const	span = Math.max.apply(null, info.map(function(line){return (line.reach);})) - grid.b0;

	for (let k = 0; k + 1 < info.length; k++)
	{
		const	a = info[k].start + info[k].thick;
		const	band = rect(a + Math.min(0, gap_major), grid.b0, Math.abs(gap_major), span);
		const	middle = point(a + gap_major / 2, grid.b0 + span / 2);

		band.axis = axis_major;
		band.at = "M" + k;
		out.bands.push(band);
		out.pills.push(
			{
				name: "tidy:" + axis_major + ":M" + k,
				kind: "gap",
				axis: axis_major,
				at: band.at,
				value: gap_major,
				cx: middle.x,
				cy: middle.y,
				width: thick,
				height: Math.max(long, span * zoom * TIDY.row_reach),
				angle: turn + (across ? 0 : 90)
			}
		);
	}

	for (let k = 0; k < grid.lines.length; k++)
	{
		const	line = grid.lines[k];

		for (let i = 1; i < line.length; i++)
		{
			const	prev = tidy_box(grid, line[i - 1]);
			const	b = across ? prev.y + prev.height : prev.x + prev.width;
			let		start = info[k].start;
			let		depth = info[k].thick;
			let		gap_minor = gap_minor_all;

			/*
			**	Loose: each gap its own, across where the two neighbours
			**	face each other (between their middles when they do not).
			*/

			if (grid.loose)
			{
				const	next = tidy_box(grid, line[i]);
				const	p0 = across ? prev.x : prev.y;
				const	p1 = p0 + (across ? prev.width : prev.height);
				const	n0 = across ? next.x : next.y;
				const	n1 = n0 + (across ? next.width : next.height);
				let		lo = Math.max(p0, n0);
				let		hi = Math.min(p1, n1);

				if (hi < lo)
				{
					lo = Math.min((p0 + p1) / 2, (n0 + n1) / 2);
					hi = Math.max((p0 + p1) / 2, (n0 + n1) / 2);
				}

				start = lo;
				depth = hi - lo;
				gap_minor = (across ? next.y : next.x) - b;
			}

			const	band = rect(start, b + Math.min(0, gap_minor), depth, Math.abs(gap_minor));
			const	middle = point(start + depth / 2, b + gap_minor / 2);

			band.axis = axis_minor;
			band.at = "m" + k + ":" + i;
			out.bands.push(band);
			out.pills.push(
				{
					name: "tidy:" + axis_minor + ":" + band.at,
					kind: "gap",
					axis: axis_minor,
					at: band.at,
					value: gap_minor,
					cx: middle.x,
					cy: middle.y,
					width: thick,
					height: long,
					angle: turn + (across ? 90 : 0)
				}
			);
		}
	}

	for (let i = 0; i < grid.order.length; i++)
	{
		const	object = grid.order[i];
		const	centre = tidy_centre(grid, object);

		out.dots.push(
			{name: "tidy:dot:" + i, kind: "dot", index: i, object: object, cx: centre.x, cy: centre.y}
		);
	}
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

		if (grid.lines)
			grid.lines = grid.lines.map(function(line){return (line.slice());});

		const	state = {
			context: {kind: "grid", grid: grid},
			kind: zone.kind === "gap" ? "gap" : "swap",
			owners: grid.order.slice(),
			before: grid.order.map(editor_capture_model)
		};

		if (state.kind === "gap")
		{
			const	turn = tidy_fangle(grid) * Math.PI / 180;
			const	axes = {
				ux: {x: Math.cos(turn), y: Math.sin(turn)},
				uy: {x: -Math.sin(turn), y: Math.cos(turn)}
			};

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
			const	object = zone.object || grid.order[zone.index];
			const	point = tidy_flocal(grid, event.clientX, event.clientY);
			const	box = tidy_box(grid, object);

			state.object = object;
			state.from = zone.index;
			state.index = zone.index;
			state.grab = {x: point.x - box.x, y: point.y - box.y};
		}

		editor.tidy = state;
	}
	else
		editor.tidy = tidy_flow_state(context, context.kids[zone.index], event.clientX, event.clientY);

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

	if (grid.mode === "lines")
	{
		tidy_lines_layout(grid, null);
		return ;
	}

	for (let i = 0; i < grid.order.length; i++)
	{
		const	slot = tidy_slot(grid, i);

		tidy_put(grid, grid.order[i], slot.x, slot.y);
	}
}

/*
**	Grids whose children sit in cells of their own (grid-column / grid-row
**	set on each, the loose grid Shift + A makes): their tracks, in the box's
**	own frame, the cell a point is in, and who is in a cell. Reordering such
**	a grid trades cells; the order in the document does not move anything.
*/

function
	tidy_grid_tracks(box)
{
	const	view = box.dom.ownerDocument.defaultView;
	const	style = view ? view.getComputedStyle(box.dom) : null;

	if (!style || !/grid/.test(style.display))
		return (null);

	const	px = function(value){return (parseFloat(value) || 0);};
	const	run = function(list, from, gap)
	{
		const	out = [];
		let		at = from;

		for (const size of (list && list !== "none" ? list.trim().split(/\s+/) : []))
		{
			out.push({start: at, size: px(size)});
			at += px(size) + gap;
		}

		return (out);
	};

	return (
		{
			columns: run(
				style.gridTemplateColumns,
				px(style.borderLeftWidth) + px(style.paddingLeft),
				px(style.columnGap)
			),
			rows: run(
				style.gridTemplateRows,
				px(style.borderTopWidth) + px(style.paddingTop),
				px(style.rowGap)
			)
		}
	);
}

function
	tidy_grid_cell_at(box, point)
{
	const	tracks = tidy_grid_tracks(box);

	if (!tracks || !tracks.columns.length || !tracks.rows.length)
		return (null);

	const	pick = function(list, value)
	{
		let		best = 0;
		let		near = Infinity;

		for (let i = 0; i < list.length; i++)
		{
			const	middle = list[i].start + list[i].size / 2;

			if (Math.abs(middle - value) < near)
			{
				near = Math.abs(middle - value);
				best = i;
			}
		}

		return (best + 1);
	};

	return ({column: pick(tracks.columns, point.x), row: pick(tracks.rows, point.y)});
}

function
	tidy_grid_cell_rect(box, cell)
{
	const	tracks = tidy_grid_tracks(box);
	const	column = tracks ? tracks.columns[cell.column - 1] : null;
	const	row = tracks ? tracks.rows[cell.row - 1] : null;

	if (!column || !row)
		return (null);

	return ({x: column.start, y: row.start, width: column.size, height: row.size});
}

function
	tidy_grid_cell_of(object)
{
	const	style = object && object.dom ? object.dom.style : null;
	const	column = style ? parseInt(style.gridColumnStart, 10) : NaN;
	const	row = style ? parseInt(style.gridRowStart, 10) : NaN;

	return (column > 0 && row > 0 ? {column: column, row: row} : null);
}

function
	tidy_grid_occupant(box, cell, except)
{
	for (const child of box.children)
	{
		const	at = child !== except && child.flow ? tidy_grid_cell_of(child) : null;

		if (at && at.column === cell.column && at.row === cell.row)
			return (child);
	}

	return (null);
}

function
	tidy_grid_put(object, cell)
{
	if (cell)
	{
		object.dom.style.gridColumn = String(cell.column);
		object.dom.style.gridRow = String(cell.row);
	}
	else
	{
		object.dom.style.removeProperty("grid-column");
		object.dom.style.removeProperty("grid-row");
	}
}

/*
**	Where every laid-out child of a box stands (order and cell), to put
**	back as it was (undo, cancel).
*/

function
	tidy_flow_snapshot(box)
{
	return (
		box.children.map(
			function(child)
			{
				return ({object: child, cell: tidy_grid_cell_of(child)});
			}
		)
	);
}

function
	tidy_flow_restore(box, snapshot)
{
	for (let i = 0; i < snapshot.length; i++)
	{
		const	entry = snapshot[i];

		tidy_flow_move(box, entry.object, i);

		if (entry.object.flow)
			tidy_grid_put(entry.object, entry.cell);
	}

	workspace_bake_objects([box]);
	editor_notify();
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
		const	both = (event.ctrlKey || event.metaKey) && grid.has_x && grid.has_y;

		/*
		**	On the canvas spacing may be negative (the objects overlap),
		**	down to just short of them landing on one another, where the
		**	arrangement would no longer have an order (for lines of mixed
		**	sizes, the smallest one sets how far).
		*/

		const	least = (
			grid.mode === "lines"
			? (
				both
				? Math.max(tidy_lines_least(grid, "column"), tidy_lines_least(grid, "row"))
				: tidy_lines_least(grid, state.axis)
			)
			: -((both ? Math.min(grid.w, grid.h) : (state.axis === "column" ? grid.w : grid.h)) - 1)
		);
		let		next = Math.max(
			least, state.start + (dx * state.out.x + dy * state.out.y) / zoom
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

	if (state.kind === "swap" && state.context.grid.mode === "lines")
	{
		tidy_lines_swap(state, event);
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
		const	point = tidy_flocal(grid, event.clientX, event.clientY);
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

		let		before = null;

		if (best !== state.index)
		{
			grid.order.splice(grid.order.indexOf(object), 1);
			grid.order.splice(best, 0, object);
			state.index = best;
			before = tidy_rects(
				grid.order
				.filter(function(other){return (other !== object);})
				.map(function(other){return (other.dom);})
			);
		}

		for (let i = 0; i < grid.order.length; i++)
		{
			const	other = grid.order[i];

			if (other === object)
				continue ;

			const	slot = tidy_slot(grid, i);

			tidy_put(grid, other, slot.x, slot.y);
		}

		tidy_put(grid, object, x, y);
		workspace_bake_objects(grid.order);

		if (before)
			tidy_glide(before);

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

	/*
	**	Dragged out past the container's edge, the child leaves the layout
	**	and moves freely like any object (and may be dropped elsewhere).
	*/

	const	slack = TIDY.leave / (workspace.camera.zoom || 1);

	if (
		point.x < -slack || point.y < -slack ||
		point.x > box.width + slack || point.y > box.height + slack
	)
	{
		tidy_flow_leave(state, event);
		return ;
	}

	kid.dom.style.translate = "";

	/*
	**	A grid of cells: the dragged child takes the cell under the pointer
	**	and the one that stood there takes the child's own cell. Cells passed
	**	over on the way go back as they were, so it is a swap of two.
	*/

	if (state.cells)
	{
		const	cell = tidy_grid_cell_at(box, point);
		const	from = tidy_grid_cell_of(kid);
		const	home = state.snapshot.find(function(entry){return (entry.object === kid);}).cell;

		if (cell && from && home && (cell.column !== from.column || cell.row !== from.row))
		{
			const	place = new Map();

			for (const entry of state.snapshot)
			{
				if (entry.object === kid || !entry.object.flow || !entry.cell)
					continue ;

				const	there = entry.cell.column === cell.column && entry.cell.row === cell.row;

				place.set(entry.object, there ? home : entry.cell);
			}

			const	moving = Array.from(place.keys()).filter(
				function(other)
				{
					const	now = tidy_grid_cell_of(other);
					const	to = place.get(other);

					return (!now || now.column !== to.column || now.row !== to.row);
				}
			);
			const	before = tidy_rects(moving.map(function(other){return (other.dom);}));

			tidy_grid_put(kid, cell);

			for (const other of moving)
				tidy_grid_put(other, place.get(other));

			tidy_glide(
				before,
				function()
				{
					if (editor.tidy === state)
						return ;

					workspace_bake_objects([box]);
					editor_notify();
				}
			);
		}

		const	spot = el_child_local(box.dom, kid.dom);

		state.shift = {
			x: point.x - state.grab.x - spot.x,
			y: point.y - state.grab.y - spot.y
		};
		kid.dom.style.translate = state.shift.x + "px " + state.shift.y + "px";
		workspace_bake_objects([box]);
		editor_notify();
		return ;
	}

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
	{
		const	before = tidy_rects(
			kids
			.filter(function(other){return (other !== kid);})
			.map(function(other){return (other.dom);})
		);

		tidy_flow_move(box, kid, box.children.indexOf(best));
		tidy_glide(
			before,
			function()
			{
				if (editor.tidy === state)
					return ;

				workspace_bake_objects([box]);
				editor_notify();
			}
		);
	}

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
**	A container's child dragged out of it: back to its place in the order
**	(the others gliding back), then an ordinary move takes over, which
**	lifts it out of the layout where it stood and carries it with the
**	pointer from the press on. One step in the history, as any move.
*/

function
	tidy_flow_leave(state, event)
{
	const	box = state.context.box;
	const	kid = state.object;
	const	kids = tidy_flow_children(box);
	const	before = tidy_rects(
		kids.filter(function(other){return (other !== kid);}).map(function(other){return (other.dom);})
	);

	kid.dom.style.translate = "";

	if (kid.dom.__tidy_glide)
		kid.dom.__tidy_glide.cancel();

	if (state.snapshot)
		tidy_flow_restore(box, state.snapshot);
	else if (box.children.indexOf(kid) !== state.from)
		tidy_flow_move(box, kid, state.from);

	editor.tidy = null;
	editor.tidy_hover = null;
	editor.selection = [kid];
	editor_move_begin(event);
	workspace_bake_objects([box]);
	tidy_glide(before);
	workspace.viewport.style.cursor = "";
	editor_notify();
}

/*
**	Reordering lines of mixed sizes: the object follows the pointer, and
**	when its middle comes over another object the two trade places, the
**	lines being laid out again (the dragged one excepted) with the spacing
**	kept. The one just traded with is left alone until the pointer has been
**	off it, so the two do not flip back and forth.
*/

function
	tidy_lines_swap(state, event)
{
	const	grid = state.context.grid;
	const	object = state.object;
	const	point = tidy_flocal(grid, event.clientX, event.clientY);

	tidy_put(grid, object, point.x - state.grab.x, point.y - state.grab.y);

	const	held = tidy_box(grid, object);
	const	cx = held.x + held.width / 2;
	const	cy = held.y + held.height / 2;
	let		target = null;

	for (const other of grid.order)
	{
		const	box = other === object ? null : tidy_box(grid, other);

		if (
			box &&
			cx >= box.x && cx <= box.x + box.width &&
			cy >= box.y && cy <= box.y + box.height
		)
		{
			target = other;
			break ;
		}
	}

	if (!target)
		state.last = null;
	else if (target === state.last)
		target = null;

	if (target)
	{
		const	find = function(item)
		{
			for (let k = 0; k < grid.lines.length; k++)
			{
				const	i = grid.lines[k].indexOf(item);

				if (i >= 0)
					return ([k, i]);
			}

			return (null);
		};
		const	a = find(object);
		const	b = find(target);
		const	before = tidy_rects(
			grid.order
			.filter(function(other){return (other !== object);})
			.map(function(other){return (other.dom);})
		);

		grid.lines[a[0]][a[1]] = target;
		grid.lines[b[0]][b[1]] = object;
		grid.order = [].concat.apply([], grid.lines);
		state.last = target;
		tidy_lines_layout(grid, object);
		workspace_bake_objects(grid.order);
		tidy_glide(before);
	}
	else
		workspace_bake_objects(grid.order);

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
		const	before = tidy_rects([kid.dom]);

		kid.dom.style.translate = "";
		tidy_glide(
			before,
			function()
			{
				workspace_bake_objects([box]);
				editor_notify();
			}
		);
		workspace_bake_objects([box]);

		const	after = tidy_flow_snapshot(box);
		const	moved = (
			from !== to ||
			after.some(
				function(entry, i)
				{
					const	was = state.snapshot[i] ? state.snapshot[i].cell : null;
					const	now = entry.cell;

					return (
						state.snapshot[i] === undefined || state.snapshot[i].object !== entry.object ||
						(!!was !== !!now) ||
						(was && now && (was.column !== now.column || was.row !== now.row))
					);
				}
			)
		);

		if (moved)
		{
			const	snapshot = state.snapshot;

			editor_history_push(
				{
					undo: function(){tidy_flow_restore(box, snapshot);},
					redo: function(){tidy_flow_restore(box, after);}
				}
			);
		}

		editor_notify();
		return ;
	}

	const	grid = state.context.grid;

	let		landing = null;

	if (state.kind === "swap" && grid.mode === "lines")
	{
		landing = tidy_rects([state.object.dom]);
		tidy_lines_layout(grid, null);
	}
	else if (state.kind === "swap")
	{
		const	slot = tidy_slot(grid, state.index);

		landing = tidy_rects([state.object.dom]);
		tidy_put(grid, state.object, slot.x, slot.y);
	}

	workspace_bake_objects(grid.order);

	if (landing)
		tidy_glide(landing);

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

		if (state.snapshot)
			tidy_flow_restore(state.context.box, state.snapshot);
		else
		{
			tidy_flow_move(state.context.box, state.object, state.from);
			workspace_bake_objects([state.context.box]);
		}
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
		centre = tidy_centre(context.grid, object);
	}

	out.dots.push({name: "tidy:dot:held", kind: "dot", cx: centre.x, cy: centre.y, hot: true});
	return (out);
}
