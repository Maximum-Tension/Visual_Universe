
/*
**	Add auto layout (Shift + A), the way Figma does it, choosing the layout
**	that reproduces the arrangement most exactly:
**
**	  an even grid of same-size objects becomes a CSS grid (its columns at
**	  their size, its two spacings exact);
**
**	  objects in lines of mixed sizes (stacks side by side, or rows one
**	  under another, see tidy.js) become nested auto layout: a flex
**	  container across the lines holding one flex container per line, each
**	  spacing exact;
**
**	  objects standing roughly in rows and columns (not evenly) become a
**	  CSS grid of their rows and columns, each object in its own cell;
**
**	  anything else becomes a flex row or column: side by side makes a row,
**	  one above another a column; the spacing is the average gap between
**	  neighbours and the cross alignment is read from their edges.
**
**	Several objects (one parent) are wrapped in a new container where they
**	stand, which hugs them. One container with placed children, not yet
**	laying them out, becomes the layout itself: its padding is read from how
**	far they stand from its edges and its size is kept. Anything else alone
**	is wrapped.
**
**	Children already laid out by a flex parent are wrapped in a container
**	laid out by that parent in their place; children that stretch there
**	(flex: 1) hand their stretch to it and keep stretching inside.
**
**	One step in the history.
*/

const	AUTOLAYOUT = {
	tolerance: 1
};

/*
**	Whether an object already lays out its children (flex or grid).
*/

function
	autolayout_is_flex(object)
{
	if (!object || !object.dom || !object.dom.ownerDocument)
		return (false);

	const	view = object.dom.ownerDocument.defaultView;
	const	style = view ? view.getComputedStyle(object.dom) : null;

	return (!!style && /flex|grid/.test(style.display));
}

/*
**	How a set of boxes lies. Each item is {object, x, y, w, h} in its
**	parent's coordinates. The plan:
**
**	  {kind "grid", order, columns, size_w, size_h, gap_x, gap_y}
**	  {kind "lines", across ("row" | "column"), lines (items, in order),
**	   gap_across, gap_along}
**	  {kind "flex", direction, order, gap, align}
**
**	box is the bounding box of the items.
*/

function
	autolayout_plan(items)
{
	const	tol = AUTOLAYOUT.tolerance;
	let		min_x = Infinity, min_y = Infinity, max_x = -Infinity, max_y = -Infinity;
	let		widest = 0, tallest = 0;

	for (const item of items)
	{
		min_x = Math.min(min_x, item.x);
		min_y = Math.min(min_y, item.y);
		max_x = Math.max(max_x, item.x + item.w);
		max_y = Math.max(max_y, item.y + item.h);
		widest = Math.max(widest, item.w);
		tallest = Math.max(tallest, item.h);
	}

	const	box = {x: min_x, y: min_y, width: max_x - min_x, height: max_y - min_y};
	const	by_object = new Map(items.map(function(item){return ([item.object, item]);}));
	const	objects = items.map(function(item){return (item.object);});
	const	grid = (
		items.length > 1 && typeof(tidy_grid) === "function" && !objects[0].flow
		? tidy_grid(objects) : null
	);
	const	upright = grid && !grid.frame.turn && !grid.frame.bounds;
	const	whole = function(value){return (Math.max(0, Math.round(value)));};

	if (upright && grid.mode === "uniform" && grid.rows > 1 && grid.cols > 1)
	{
		return (
			{
				kind: "grid",
				box: box,
				order: grid.order.map(function(object){return (by_object.get(object));}),
				columns: grid.cols,
				size_w: grid.w,
				size_h: grid.h,
				gap_x: whole(grid.gap_x),
				gap_y: whole(grid.gap_y)
			}
		);
	}

	if (
		upright && grid.mode === "lines" && grid.lines.length > 1 &&
		grid.lines.some(function(line){return (line.length > 1);})
	)
	{
		const	columns = grid.major === "column";

		return (
			{
				kind: "lines",
				box: box,
				across: columns ? "row" : "column",
				lines: grid.lines.map(
					function(line)
					{
						return (line.map(function(object){return (by_object.get(object));}));
					}
				),
				gap_across: whole(columns ? grid.gap_x : grid.gap_y),
				gap_along: whole(columns ? grid.gap_y : grid.gap_x)
			}
		);
	}

	const	cells = autolayout_cells(items, box);

	if (cells)
		return (cells);

	const	plan = {kind: "flex", box: box, direction: "row", order: items.slice(), gap: 0, align: "flex-start"};

	if (items.length < 2)
		return (plan);

	const	row = (max_x - min_x) - widest >= (max_y - min_y) - tallest;

	plan.direction = row ? "row" : "column";
	plan.order.sort(
		function(a, b)
		{
			return (row ? (a.x + a.w / 2) - (b.x + b.w / 2) : (a.y + a.h / 2) - (b.y + b.h / 2));
		}
	);

	let		sum = 0;

	for (let i = 1; i < plan.order.length; i++)
	{
		const	a = plan.order[i - 1];
		const	b = plan.order[i];

		sum += row ? b.x - (a.x + a.w) : b.y - (a.y + a.h);
	}

	plan.gap = whole(sum / (plan.order.length - 1));

	const	same = function(pick)
	{
		const	first = pick(items[0]);

		return (items.every(function(item){return (Math.abs(pick(item) - first) <= tol);}));
	};

	if (same(function(item){return (row ? item.y : item.x);}))
		plan.align = "flex-start";
	else if (same(function(item){return (row ? item.y + item.h / 2 : item.x + item.w / 2);}))
		plan.align = "center";
	else if (same(function(item){return (row ? item.y + item.h : item.x + item.w);}))
		plan.align = "flex-end";

	return (plan);
}

/*
**	A loose grid: objects standing roughly in rows and columns (not evenly
**	enough for tidy.js), at least three of them filling at least half of a
**	lattice of two by two or more. Centres within half a typical object of
**	one another share a row (or a column). Each column is as wide as its
**	widest object and each row as tall as its tallest; the spacings are the
**	average gaps between them; every object keeps its own cell, holes and
**	all. {kind "cells", box, order, cells (item -> {row, column}), widths,
**	heights, gap_x, gap_y}, or null.
*/

function
	autolayout_cells(items, box)
{
	if (items.length < 3)
		return (null);

	const	median = function(values)
	{
		const	sorted = values.slice().sort(function(a, b){return (a - b);});

		return (sorted[Math.floor(sorted.length / 2)]);
	};
	const	cluster = function(pick, reach)
	{
		const	sorted = items.slice().sort(function(a, b){return (pick(a) - pick(b));});
		const	groups = [];

		for (const item of sorted)
		{
			const	last = groups[groups.length - 1];

			if (last && pick(item) - last.mean <= reach)
			{
				last.items.push(item);
				last.mean = last.items.reduce(function(sum, other){return (sum + pick(other));}, 0) / last.items.length;
			}
			else
				groups.push({items: [item], mean: pick(item)});
		}

		return (groups);
	};
	const	columns = cluster(
		function(item){return (item.x + item.w / 2);},
		median(items.map(function(item){return (item.w);})) / 2
	);
	const	rows = cluster(
		function(item){return (item.y + item.h / 2);},
		median(items.map(function(item){return (item.h);})) / 2
	);

	if (columns.length < 2 || rows.length < 2 || items.length * 2 < columns.length * rows.length)
		return (null);

	const	cells = new Map();
	const	taken = {};

	for (let c = 0; c < columns.length; c++)
	{
		for (const item of columns[c].items)
			cells.set(item, {row: -1, column: c});
	}

	for (let r = 0; r < rows.length; r++)
	{
		for (const item of rows[r].items)
		{
			const	cell = cells.get(item);
			const	key = r + ":" + cell.column;

			if (taken[key])
				return (null);

			taken[key] = true;
			cell.row = r;
		}
	}

	const	widths = columns.map(function(group){return (Math.max.apply(null, group.items.map(function(item){return (item.w);})));});
	const	heights = rows.map(function(group){return (Math.max.apply(null, group.items.map(function(item){return (item.h);})));});
	const	spacing = function(groups, start, size)
	{
		let		sum = 0;

		for (let k = 1; k < groups.length; k++)
		{
			const	end = Math.max.apply(null, groups[k - 1].items.map(function(item){return (start(item) + size(item));}));
			const	begin = Math.min.apply(null, groups[k].items.map(start));

			sum += begin - end;
		}

		return (Math.max(0, Math.round(sum / (groups.length - 1))));
	};
	const	order = items.slice().sort(
		function(a, b)
		{
			const	p = cells.get(a);
			const	q = cells.get(b);

			return (p.row - q.row || p.column - q.column);
		}
	);

	return (
		{
			kind: "cells",
			box: box,
			order: order,
			cells: cells,
			widths: widths.map(Math.round),
			heights: heights.map(Math.round),
			gap_x: spacing(columns, function(item){return (item.x);}, function(item){return (item.w);}),
			gap_y: spacing(rows, function(item){return (item.y);}, function(item){return (item.h);})
		}
	);
}

/*
**	The items of a plan, in the order they are laid out.
*/

function
	autolayout_flat(plan)
{
	if (plan.kind === "lines")
		return ([].concat.apply([], plan.lines));

	return (plan.order);
}

/*
**	The content size a plan lays out (what a hugging container measures).
*/

function
	autolayout_hug(plan)
{
	if (plan.kind === "cells")
	{
		const	sum = function(list){return (list.reduce(function(a, b){return (a + b);}, 0));};

		return (
			{
				width: sum(plan.widths) + plan.gap_x * (plan.widths.length - 1),
				height: sum(plan.heights) + plan.gap_y * (plan.heights.length - 1)
			}
		);
	}

	if (plan.kind !== "flex")
		return ({width: plan.box.width, height: plan.box.height});

	const	row = plan.direction === "row";
	let		main = plan.gap * (plan.order.length - 1);
	let		cross = 0;

	for (const item of plan.order)
	{
		main += row ? item.w : item.h;
		cross = Math.max(cross, row ? item.h : item.w);
	}

	return (row ? {width: main, height: cross} : {width: cross, height: main});
}

/*
**	The declarations of a plan (camelCase, for object.style), plus padding.
*/

function
	autolayout_style(plan, padding)
{
	let		style = null;

	if (plan.kind === "grid")
	{
		style = {
			display: "grid",
			gridTemplateColumns: "repeat(" + plan.columns + ", " + Math.round(plan.size_w) + "px)",
			gridAutoRows: Math.round(plan.size_h) + "px",
			columnGap: plan.gap_x + "px",
			rowGap: plan.gap_y + "px",
			justifyContent: "start",
			alignContent: "start"
		};
	}
	else if (plan.kind === "cells")
	{
		style = {
			display: "grid",
			gridTemplateColumns: plan.widths.map(function(value){return (value + "px");}).join(" "),
			gridTemplateRows: plan.heights.map(function(value){return (value + "px");}).join(" "),
			columnGap: plan.gap_x + "px",
			rowGap: plan.gap_y + "px",
			justifyItems: "start",
			alignItems: "start",
			justifyContent: "start",
			alignContent: "start"
		};
	}
	else if (plan.kind === "lines")
	{
		style = {
			display: "flex",
			flexDirection: plan.across,
			alignItems: "flex-start",
			gap: plan.gap_across + "px"
		};
	}
	else
	{
		style = {
			display: "flex",
			flexDirection: plan.direction,
			alignItems: plan.align,
			gap: plan.gap + "px"
		};
	}

	if (padding)
	{
		style.paddingTop = padding.top + "px";
		style.paddingRight = padding.right + "px";
		style.paddingBottom = padding.bottom + "px";
		style.paddingLeft = padding.left + "px";
		style.boxSizing = "border-box";
	}

	return (style);
}

/*
**	A placed object's own style, made fit for being laid out: its place and
**	stacking dropped (the layout decides those), its size kept and not
**	squeezed.
*/

function
	autolayout_flow_style(object)
{
	const	style = object.dom.style;
	const	keep = object.dom.getAttribute("style") || "";
	const	probe = object.dom.ownerDocument.createElement("div");

	probe.setAttribute("style", keep);

	for (const name of ["position", "left", "top", "right", "bottom", "z-index", "inset"])
		probe.style.removeProperty(name);

	probe.style.flexShrink = "0";

	if (!probe.style.width)
		probe.style.width = Math.max(1, Math.round(object.width)) + "px";

	if (!probe.style.height)
		probe.style.height = Math.max(1, Math.round(object.height)) + "px";

	void style;
	return (probe.getAttribute("style") || "");
}

/*
**	Everything an undo needs about an object: where it hangs, whether it is
**	laid out, its style (attribute and model) and its geometry.
*/

function
	autolayout_state(object)
{
	const	list = object.parent ? object.parent.children : workspace.objects;

	return (
		{
			object: object,
			present: !object.detached,
			parent: object.parent || null,
			index: list.indexOf(object),
			flow: !!object.flow,
			attr: object.dom.getAttribute("style") || "",
			style: object.style ? Object.assign({}, object.style) : null,
			css: object.css ? Object.assign({}, object.css) : null,
			flow_style: object.flow_style,
			x: object.x,
			y: object.y,
			width: object.width,
			height: object.height
		}
	);
}

function
	autolayout_quiet(object, change)
{
	workspace.painting = true;
	change();

	if (object.watcher)
		object.watcher.takeRecords();

	workspace.painting = false;
}

/*
**	Puts objects back the way states describe: first the ones that hang in
**	place (containers before their children), then the rest taken out.
*/

function
	autolayout_apply(states)
{
	for (const state of states)
	{
		const	object = state.object;

		if (!state.present)
			continue ;

		if (object.detached || object.parent !== state.parent)
		{
			if (!object.detached)
				workspace_object_detach(object);

			const	flow = object.flow;

			object.flow = false;
			workspace_object_attach(object, state.parent, state.index);
			object.flow = flow;
		}

		autolayout_quiet(
			object,
			function()
			{
				object.flow = state.flow;
				object.flow_style = state.flow_style;
				object.style = state.style ? Object.assign({}, state.style) : null;
				object.css = state.css ? Object.assign({}, state.css) : null;

				if (state.attr)
					object.dom.setAttribute("style", state.attr);
				else
					object.dom.removeAttribute("style");

				object.dom.classList.toggle("obj_placed", !state.flow);
				object.x = state.x;
				object.y = state.y;
				object.width = state.width;
				object.height = state.height;
			}
		);
	}

	/*
	**	A laid-out child's place in its parent is its place in the document:
	**	each restored parent's laid-out children are put in model order.
	*/

	const	hosts = new Set();

	for (const state of states)
	{
		if (state.present && state.flow && state.parent)
			hosts.add(state.parent);
	}

	for (const host of hosts)
		autolayout_order(host);

	for (const state of states)
	{
		if (!state.present && !state.object.detached)
			workspace_object_detach(state.object);
	}

	const	roots = new Set();

	for (const state of states)
	{
		if (state.present)
			roots.add(state.parent ? state.parent : state.object);
	}

	workspace_bake_objects(Array.from(roots));
	workspace_update();
}

function
	autolayout_order(host)
{
	const	node = host.dom;

	autolayout_quiet(
		host,
		function()
		{
			for (const child of host.children)
			{
				if (child.flow && child.dom && child.dom.parentNode === node)
					node.appendChild(child.dom);
			}
		}
	);
}

/*
**	Makes an object a laid-out child of a container, at the end.
*/

function
	autolayout_adopt(container, object)
{
	const	placed = !object.flow;
	const	style = placed ? autolayout_flow_style(object) : null;

	workspace_object_detach(object);
	object.flow = false;
	workspace_object_attach(object, container, container.children.length);

	autolayout_quiet(
		object,
		function()
		{
			if (placed)
			{
				object.dom.setAttribute("style", style);
				object.css = null;
			}

			object.flow = true;
			object.dom.classList.remove("obj_placed");
		}
	);
}

/*
**	The boxes of objects in their parent's coordinates.
*/

function
	autolayout_items(objects)
{
	return (
		objects.map(
			function(object)
			{
				return ({object: object, x: object.x, y: object.y, w: object.width, h: object.height});
			}
		)
	);
}

/*
**	A laid-out container inside another, at the end (for one line of a lines
**	plan).
*/

function
	autolayout_inner(outer, style)
{
	const	host = workspace_host_of(outer);
	const	node = host.ownerDocument.createElement("div");

	for (const key in style)
		node.style[key] = style[key];

	host.appendChild(node);
	return (workspace_object_wrap(node, "group", {flow: true, style: Object.assign({}, style)}, outer, outer.children.length));
}

/*
**	Lays a plan's objects out in a container (already styled for it):
**	adopted in order, each line of a lines plan in a container of its own.
**	Returns the containers made inside.
*/

function
	autolayout_fill(container, plan)
{
	const	made = [];

	if (plan.kind === "lines")
	{
		const	along = plan.across === "row" ? "column" : "row";

		for (const line of plan.lines)
		{
			if (line.length === 1)
			{
				autolayout_adopt(container, line[0].object);
				continue ;
			}

			const	inner = autolayout_inner(
				container,
				{display: "flex", flexDirection: along, alignItems: "flex-start", gap: plan.gap_along + "px", flexShrink: "0"}
			);

			made.push(inner);

			for (const item of line)
				autolayout_adopt(inner, item.object);

			autolayout_order(inner);
		}
	}
	else
	{
		for (const item of plan.order)
		{
			autolayout_adopt(container, item.object);

			/*
			**	A loose grid places each object in its own cell (there may
			**	be holes before it).
			*/

			if (plan.kind === "cells")
			{
				const	cell = plan.cells.get(item);
				const	object = item.object;

				autolayout_quiet(
					object,
					function()
					{
						object.dom.style.gridColumn = String(cell.column + 1);
						object.dom.style.gridRow = String(cell.row + 1);
					}
				);
			}
		}
	}

	autolayout_order(container);
	return (made);
}

/*
**	The states of a filled container and everything in it, outer first.
*/

function
	autolayout_states(container, made, plan)
{
	const	states = [autolayout_state(container)];

	for (const inner of made)
		states.push(autolayout_state(inner));

	for (const item of autolayout_flat(plan))
		states.push(autolayout_state(item.object));

	return (states);
}

/*
**	Wrapping objects of one parent in a new container.
*/

function
	autolayout_wrap(objects)
{
	const	parent = objects[0].parent || null;
	const	list = parent ? parent.children : workspace.objects;
	const	flow = objects.every(function(object){return (object.flow);});
	const	items = autolayout_items(objects);
	const	plan = autolayout_plan(items);
	const	first = Math.min.apply(null, objects.map(function(object){return (list.indexOf(object));}));
	const	before = autolayout_flat(plan).map(function(item){return (autolayout_state(item.object));});
	const	style = autolayout_style(plan, null);
	let		container = null;

	if (flow)
	{
		/*
		**	Inside a flex parent: a laid-out container in the first one's
		**	place. Children that stretch there hand their stretch to it, and
		**	those without a size across stretch inside it too.
		*/

		const	host = workspace_host_of(parent);
		const	node = host.ownerDocument.createElement("div");
		const	at = list[first];
		const	view = host.ownerDocument.defaultView;
		let		grow = 0;
		let		loose = false;

		for (const object of objects)
		{
			const	computed = view ? view.getComputedStyle(object.dom) : null;
			const	across = plan.kind === "flex" && plan.direction === "column" ? "width" : "height";

			grow += computed ? (parseFloat(computed.flexGrow) || 0) : 0;

			if (!object.dom.style[across])
				loose = true;
		}

		/*
		**	Its starting size is the spacing inside it, so what is shared out
		**	is the same room the children shared before.
		*/

		const	basis = plan.kind === "flex" ? plan.gap * (objects.length - 1) : 0;

		Object.assign(style, grow > 0 ? {flex: grow + " 1 " + basis + "px"} : {flexShrink: "0"});

		if (loose && style.alignItems)
			style.alignItems = "stretch";

		for (const key in style)
			node.style[key] = style[key];

		host.insertBefore(node, at && at.dom && at.dom.parentNode === host ? at.dom : null);
		container = workspace_object_wrap(node, "group", {flow: true, style: Object.assign({}, style)}, parent, first);
	}
	else
	{
		const	hug = autolayout_hug(plan);

		container = workspace_object_create(
			"group",
			{
				x: Math.round(plan.box.x),
				y: Math.round(plan.box.y),
				width: Math.max(1, Math.round(hug.width)),
				height: Math.max(1, Math.round(hug.height)),
				style: style
			},
			parent,
			first
		);

		/*
		**	It hugs its content, like a Figma auto layout frame: it grows and
		**	shrinks as children join or leave (a resize makes it fixed).
		*/

		if (container.css)
		{
			container.css.width = "max-content";
			container.css.height = "max-content";
		}
	}

	const	made = autolayout_fill(container, plan);

	if (flow)
		autolayout_order(parent);

	workspace_bake_objects([parent || container]);
	workspace_update();

	const	after = autolayout_states(container, made, plan);
	const	gone = after.slice(0, 1 + made.length).map(
		function(state){return (Object.assign({}, state, {present: false}));}
	);
	const	undo_states = before.concat(gone);
	const	objects_in = autolayout_flat(plan).map(function(item){return (item.object);});

	editor_history_push(
		{
			undo: function(){autolayout_apply(undo_states); editor.selection = objects_in.slice();},
			redo: function(){autolayout_apply(after); editor.selection = [container];}
		}
	);

	return (container);
}

/*
**	Making a container with placed children lay them out itself.
*/

function
	autolayout_flexify(container)
{
	const	kids = container.children.filter(function(child){return (!child.detached);});
	const	plan = autolayout_plan(autolayout_items(kids));
	const	before = [autolayout_state(container)].concat(
		autolayout_flat(plan).map(function(item){return (autolayout_state(item.object));})
	);
	const	box = plan.box;
	const	padding = {
		top: Math.max(0, Math.round(box.y)),
		left: Math.max(0, Math.round(box.x)),
		right: Math.max(0, Math.round(container.width - (box.x + box.width))),
		bottom: Math.max(0, Math.round(container.height - (box.y + box.height)))
	};
	const	style = autolayout_style(plan, padding);

	autolayout_quiet(
		container,
		function()
		{
			container.style = Object.assign({}, container.style || {}, style);

			for (const key in style)
				container.dom.style[key] = style[key];
		}
	);

	const	made = autolayout_fill(container, plan);

	workspace_bake_objects([container]);
	workspace_update();

	const	after = autolayout_states(container, made, plan);
	const	undo_states = before.concat(
		after.slice(1, 1 + made.length).map(function(state){return (Object.assign({}, state, {present: false}));})
	);

	editor_history_push(
		{
			undo: function(){autolayout_apply(undo_states); editor.selection = [container];},
			redo: function(){autolayout_apply(after); editor.selection = [container];}
		}
	);

	return (container);
}

/*
**	Shift + A. Returns true when something was done.
*/

function
	autolayout_add()
{
	if (editor.mode !== "idle" || editor.editing_text || editor.media)
		return (false);

	const	selection = editor.selection.filter(function(object){return (!object.locked && !object.detached);});

	if (!selection.length)
		return (false);

	const	parent = selection[0].parent || null;

	for (const object of selection)
	{
		if ((object.parent || null) !== parent || object.type === "page" || !object.dom)
			return (false);
	}

	if (selection.length > 1 && selection.some(function(object){return (object.flow);}) &&
		!selection.every(function(object){return (object.flow);}))
		return (false);

	const	lone = selection.length === 1 ? selection[0] : null;
	let		result = null;

	if (
		lone && lone.children.length && !lone.flow && !autolayout_is_flex(lone) &&
		lone.children.every(function(child){return (!child.flow && child.type !== "page");})
	)
		result = autolayout_flexify(lone);
	else
		result = autolayout_wrap(selection);

	editor.selection = result ? [result] : selection;

	if (typeof(editor_history_settle) === "function")
		editor_history_settle();

	editor_notify();
	return (!!result);
}

/*
**	Dropping into a layout. An object dragged over a flex or grid container
**	joins its layout on release, at the place the pointer points to; a blue
**	line shows that place meanwhile. An object that came out of a layout
**	gets back exactly the style it had there (flex: 1 and all); any other is
**	laid out at its size.
**
**	Over a child of the layout, it goes into that child; only near the
**	child's edges along the layout (AUTOLAYOUT_DROP_EDGE of its size, at
**	most AUTOLAYOUT_DROP_REACH screen pixels) does it join the layout beside
**	it, so that tight layouts can still be dropped into between children.
*/

const	AUTOLAYOUT_DROP_EDGE = 0.25;
const	AUTOLAYOUT_DROP_REACH = 16;

function
	autolayout_drop_target(container, wx, wy)
{
	if (!container || container.type === "page")
		return (null);

	if (autolayout_is_flex(container))
		return (container);

	const	parent = container.parent;

	if (
		!container.flow || !parent || parent.type === "page" ||
		container.children.length || !autolayout_is_flex(parent)
	)
		return (null);

	if (typeof(wx) !== "number" || typeof(wy) !== "number")
		return (parent);

	const	view = parent.dom.ownerDocument.defaultView;
	const	style = view ? view.getComputedStyle(parent.dom) : null;
	const	grid = !!style && /grid/.test(style.display);
	const	column = !!style && /column/.test(style.flexDirection);
	const	local = editor_to_local(container, wx, wy);
	const	zoom = workspace.camera.zoom || 1;
	const	near = function(at, size)
	{
		const	band = Math.min(size * AUTOLAYOUT_DROP_EDGE, AUTOLAYOUT_DROP_REACH / zoom);

		return (at < band || at > size - band);
	};
	const	along_x = grid || !column;
	const	along_y = grid || column;

	if ((along_x && near(local.x, container.width)) || (along_y && near(local.y, container.height)))
		return (parent);

	return (null);
}

/*
**	Where in a layout the pointer (world) points: {index among the laid-out
**	children left there, line (world) to show}. Worked out in the box's own
**	frame, so a turned box (or one inside a turned parent) gets its line
**	turned with it.
*/

function
	autolayout_drop_slot(box, objects, wx, wy)
{
	const	kids = (typeof(tidy_flow_children) === "function" ? tidy_flow_children(box) : []).filter(
		function(kid){return (objects.indexOf(kid) < 0);}
	);
	const	view = box.dom.ownerDocument.defaultView;
	const	style = view ? view.getComputedStyle(box.dom) : null;
	const	grid = !!style && /grid/.test(style.display);
	const	wrap = grid || (!!style && style.flexWrap === "wrap");
	const	row = grid || !style || !/column/.test(style.flexDirection);
	const	rects = kids.map(
		function(kid){return ({x: kid.x, y: kid.y, width: kid.width, height: kid.height});}
	);
	const	local = editor_to_local(box, wx, wy);

	wx = local.x;
	wy = local.y;

	/*
	**	A grid of cells: the drop goes into the cell under the pointer (the
	**	line runs along its start).
	*/

	if (
		typeof(tidy_grid_cell_at) === "function" &&
		kids.some(function(kid){return (!!tidy_grid_cell_of(kid));})
	)
	{
		const	cell = tidy_grid_cell_at(box, local);
		const	rect = cell ? tidy_grid_cell_rect(box, cell) : null;

		if (rect)
		{
			const	a = editor_to_world(box, rect.x - 2, rect.y);
			const	b = editor_to_world(box, rect.x - 2, rect.y + rect.height);

			return ({index: kids.length, cell: cell, line: {x1: a.x, y1: a.y, x2: b.x, y2: b.y}});
		}
	}

	let		index = 0;

	for (let i = 0; i < rects.length; i++)
	{
		const	r = rects[i];
		const	cx = r.x + r.width / 2;
		const	cy = r.y + r.height / 2;
		let		before = false;

		if (wrap)
			before = wy > r.y + r.height || (wy >= r.y && cx < wx);
		else
			before = row ? cx < wx : cy < wy;

		if (before)
			index = i + 1;
	}

	/*
	**	The line: between the two neighbours, or just outside the first or
	**	last one, or along the start of an empty layout.
	*/

	let		line = null;

	if (!rects.length)
	{
		const	box_rect = {x: 0, y: 0, width: box.width, height: box.height};

		line = row
			? {x1: box_rect.x + 2, y1: box_rect.y, x2: box_rect.x + 2, y2: box_rect.y + box_rect.height}
			: {x1: box_rect.x, y1: box_rect.y + 2, x2: box_rect.x + box_rect.width, y2: box_rect.y + 2};
	}
	else if (row)
	{
		const	prev = index > 0 ? rects[index - 1] : null;
		const	next = index < rects.length ? rects[index] : null;
		const	same = (
			prev && next &&
			(!wrap || Math.abs((prev.y + prev.height / 2) - (next.y + next.height / 2)) < Math.min(prev.height, next.height) / 2)
		);
		let		at = 0;
		let		span = null;

		if (same)
		{
			at = (prev.x + prev.width + next.x) / 2;
			span = next;
		}
		else if (next)
		{
			at = next.x - 2;
			span = next;
		}
		else
		{
			at = prev.x + prev.width + 2;
			span = prev;
		}

		line = {x1: at, y1: span.y, x2: at, y2: span.y + span.height};
	}
	else
	{
		const	prev = index > 0 ? rects[index - 1] : null;
		const	next = index < rects.length ? rects[index] : null;
		const	at = prev && next ? (prev.y + prev.height + next.y) / 2 : (next ? next.y - 2 : prev.y + prev.height + 2);
		const	span = next || prev;

		line = {x1: span.x, y1: at, x2: span.x + span.width, y2: at};
	}

	const	a = editor_to_world(box, line.x1, line.y1);
	const	b = editor_to_world(box, line.x2, line.y2);

	return ({index: index, line: {x1: a.x, y1: a.y, x2: b.x, y2: b.y}});
}

/*
**	Makes objects (already children of the box, placed) laid-out children of
**	it, in order, before the laid-out child now at index.
*/

function
	autolayout_join(box, objects, index, cell)
{
	const	kids = (typeof(tidy_flow_children) === "function" ? tidy_flow_children(box) : []).filter(
		function(kid){return (objects.indexOf(kid) < 0);}
	);
	const	before = kids[index] || null;
	const	host = workspace_host_of(box);
	const	list = box.children;

	for (const object of objects)
	{
		if (object.parent !== box || object.flow || !object.dom)
			continue ;

		const	style = (
			typeof(object.flow_style) === "string"
			? object.flow_style
			: autolayout_flow_style(object)
		);

		list.splice(list.indexOf(object), 1);
		list.splice(before ? list.indexOf(before) : list.length, 0, object);

		autolayout_quiet(
			object,
			function()
			{
				if (style)
					object.dom.setAttribute("style", style);
				else
					object.dom.removeAttribute("style");

				object.css = null;
				object.flow = true;
				object.dom.classList.remove("obj_placed");
			}
		);

		autolayout_quiet(
			box,
			function()
			{
				if (before && before.dom && before.dom.parentNode === host)
					host.insertBefore(object.dom, before.dom);
				else
				{
					const	last = kids.length ? kids[kids.length - 1].dom : null;

					host.insertBefore(object.dom, last && last.parentNode === host ? last.nextSibling : null);
				}
			}
		);
	}

	/*
	**	Into a cell of a grid of cells: the first object takes it; one that
	**	was there moves to the nearest empty cell (or wherever the grid puts
	**	it, when there is none).
	*/

	if (cell && objects.length && typeof(tidy_grid_put) === "function")
	{
		const	first = objects[0];
		const	other = tidy_grid_occupant(box, cell, first);

		tidy_grid_put(first, cell);

		for (let i = 1; i < objects.length; i++)
			tidy_grid_put(objects[i], null);

		if (other)
			tidy_grid_put(other, autolayout_free_cell(box, cell));
	}

	workspace_tree_changed();
	workspace_bake_objects([box]);

	if (typeof(editor_settle) === "function")
		editor_settle(box);

	workspace_update();
}

/*
**	The empty cell of a grid of cells nearest a cell, or null.
*/

function
	autolayout_free_cell(box, near)
{
	const	tracks = tidy_grid_tracks(box);
	let		best = null;
	let		gap = Infinity;

	if (!tracks)
		return (null);

	for (let row = 1; row <= tracks.rows.length; row++)
	{
		for (let column = 1; column <= tracks.columns.length; column++)
		{
			const	cell = {column: column, row: row};
			const	away = Math.hypot(column - near.column, row - near.row);

			if (away < gap && !tidy_grid_occupant(box, cell, null))
			{
				gap = away;
				best = cell;
			}
		}
	}

	return (best);
}

/*
**	The insertion line on the screen while dragging over a layout, or null.
*/

function
	autolayout_drop_line()
{
	const	drop = editor.flow_drop;

	if (!drop || editor.mode !== "move")
		return (null);

	const	slot = autolayout_drop_slot(drop.box, editor.selection, drop.x, drop.y);
	const	a = workspace_world_to_screen(slot.line.x1, slot.line.y1);
	const	b = workspace_world_to_screen(slot.line.x2, slot.line.y2);

	return ({x1: a.x, y1: a.y, x2: b.x, y2: b.y});
}
