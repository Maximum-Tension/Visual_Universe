
const	overlay = {
	dom: DOM.GET.ID("overlay"),
	pools: {}
};

/* See #ov_base in editor.css. */

(function()
{
	if (!overlay.dom || document.getElementById("ov_base"))
		return ;

	const	base = document.createElement("i");

	base.id = "ov_base";
	overlay.dom.insertBefore(base, overlay.dom.firstChild);
})();


function
	overlay_pool(name, className)
{
	if (!overlay.pools[name])
		overlay.pools[name] = {nodes: [], used: 0, className: className};

	return (overlay.pools[name]);
}


function
	overlay_take(name, className)
{
	const	pool = overlay_pool(name, className);

	let	node = pool.nodes[pool.used];

	if (!node)
	{
		node = document.createElement("div");
		node.className = className;
		overlay.dom.appendChild(node);
		pool.nodes.push(node);
	}

	if (node.ov_away)
	{
		node.style.visibility = "";

		if (node.ov_away === 2)
			node.style.display = "";

		node.ov_away = 0;
	}

	pool.used++;
	pool.reach = Math.max(pool.reach || 0, pool.used);

	return (node);
}


function
	overlay_reset()
{
	for (const name in overlay.pools)
		overlay.pools[name].used = 0;
}


/*
**	Nodes not used this time. The next few of each kind are only hidden
**	(visibility): they stay boxes of the page, and showing one again is a
**	repaint of the overlay. One taken out (display) and put back makes
**	Chrome decide every layer of the page anew, both times: a hover frame
**	coming and going as the pointer crosses objects did that on every
**	crossing. Those further on are taken out, so that thousands of spare
**	nodes (after a large selection) are not boxes to walk on every repaint.
**	Past pool.reach all are out already.
*/

const	OVERLAY_SPARE = 16;

function
	overlay_trim()
{
	for (const name in overlay.pools)
	{
		const	pool = overlay.pools[name];
		const	keep = Math.min(pool.nodes.length, pool.used + OVERLAY_SPARE);
		const	end = Math.min(pool.nodes.length, Math.max(pool.reach || 0, keep));

		for (let i = pool.used; i < end; i++)
		{
			const	node = pool.nodes[i];
			const	away = i < keep ? 1 : 2;

			if (node.ov_away === away)
				continue ;

			if (away === 1)
			{
				node.style.visibility = "hidden";

				if (node.ov_away === 2)
					node.style.display = "";
			}
			else
				node.style.display = "none";

			node.ov_away = away;
		}

		pool.reach = keep;
	}
}


/*
**	The upright stripe layer of a margin or padding band (see editor.css)
**	covers only the part of the band on the screen: zoomed in close, a band
**	can be tens of thousands of pixels across, and a layer that big (turned,
**	masked, blurred behind) is more than the graphics card will draw. The
**	layer is a square around the visible part, its side that part's
**	diagonal so it still covers it turned; its tiles are shifted so the
**	stripes stay put on the band as it moves. A band bigger than
**	OVERLAY_VAST on the screen also drops the blur behind it.
*/

const	OVERLAY_VAST = 4096;

/* See .ov_label in editor.css. */

function
	overlay_center(node, x)
{
	node.style.left = (x - OVERLAY_VAST) + "px";
	node.style.right = "calc(100% - " + (x + OVERLAY_VAST) + "px)";
}
const	OVERLAY_STRIPES = {tile: 0, reach: 32, view_w: 0, view_h: 0};

function
	overlay_var(node, name, value)
{
	if (node.style.getPropertyValue(name) !== value)
		node.style.setProperty(name, value);
}

function
	overlay_stripes(node, x, y, width, height, angle)
{
	if (!OVERLAY_STRIPES.tile)
	{
		OVERLAY_STRIPES.tile = parseFloat(
			getComputedStyle(document.documentElement).getPropertyValue("--space_tile")
		) || 16;
	}

	node.classList.toggle("is_vast", width > OVERLAY_VAST || height > OVERLAY_VAST);

	const	radians = angle * Math.PI / 180;
	const	c = Math.cos(radians);
	const	s = Math.sin(radians);
	const	reach = OVERLAY_STRIPES.reach;
	const	view_w = OVERLAY_STRIPES.view_w || window.innerWidth;
	const	view_h = OVERLAY_STRIPES.view_h || window.innerHeight;
	const	corners = [[-reach, -reach], [view_w + reach, -reach], [view_w + reach, view_h + reach], [-reach, view_h + reach]];
	let		x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;

	for (const corner of corners)
	{
		const	dx = corner[0] - x;
		const	dy = corner[1] - y;
		const	lx = dx * c + dy * s;
		const	ly = -dx * s + dy * c;

		x0 = Math.min(x0, lx);
		y0 = Math.min(y0, ly);
		x1 = Math.max(x1, lx);
		y1 = Math.max(y1, ly);
	}

	x0 = Math.max(0, x0);
	y0 = Math.max(0, y0);
	x1 = Math.min(width, x1);
	y1 = Math.min(height, y1);

	if (x1 <= x0 || y1 <= y0)
	{
		overlay_var(node, "--stripes_side", "0px");
		return ;
	}

	const	side = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) + 2;
	const	mx = (x0 + x1) / 2;
	const	my = (y0 + y1) / 2;
	const	border_left = parseFloat(node.style.borderLeftWidth) || 0;
	const	border_top = parseFloat(node.style.borderTopWidth) || 0;

	/*
	**	Where the square's corner lands on the screen (it is upright there),
	**	against the band's own corner: the tiles start that far back.
	*/

	const	tile = OVERLAY_STRIPES.tile;
	const	sx = mx * c - my * s - side / 2;
	const	sy = mx * s + my * c - side / 2;
	const	wrap = function(value){return (((-value % tile) + tile) % tile);};

	overlay_var(node, "--stripes_left", (mx - side / 2 - border_left) + "px");
	overlay_var(node, "--stripes_top", (my - side / 2 - border_top) + "px");
	overlay_var(node, "--stripes_side", side + "px");
	overlay_var(node, "--stripes_shift", wrap(sx) + "px " + wrap(sy) + "px");
}


/*
**	The frames here are outlines pulled inside their box (outline-offset
**	below 0), and such an outline does not fit in a box thinner than twice
**	the pull. Chrome then draws it outside the box, yet counts only the box
**	when it clears what was drawn: a marquee whose pointer crossed the point
**	it started from (a box a pixel wide for a moment) left pieces of its
**	outline behind. So no box is thinner than that, unless it is nothing at
**	all. pull is the outline-offset in px (1 unless given); Chrome counts in
**	whole device pixels, hence the ratio.
*/

function
	overlay_thick(size, pull)
{
	const	ratio = window.devicePixelRatio || 1;

	return (size > 0 ? Math.max(2 * (pull || 1) * Math.ceil(ratio) / ratio, size) : 0);
}

function
	overlay_box(node, x, y, width, height, angle, pull)
{
	width = overlay_thick(width, pull);
	height = overlay_thick(height, pull);
	node.style.left = x + "px";
	node.style.top = y + "px";
	node.style.width = width + "px";
	node.style.height = height + "px";
	node.style.transform = angle ? "rotate(" + angle + "deg)" : "";
	node.style.setProperty("--turn", (angle || 0) + "deg");
	overlay_stripes(node, x, y, width, height, angle || 0);
}


/*
**	Margin / padding being dragged: the edited edges at full strength and an
**	animated column of arrows in the band of the side under the pointer.
*/

function
	overlay_space_drag(drag)
{
	for (const line of drag.lines)
	{
		const	node = overlay_take("space_line", "ov_space_line");
		const	dx = line.b.x - line.a.x;
		const	dy = line.b.y - line.a.y;

		node.style.left = line.a.x + "px";
		node.style.top = line.a.y + "px";
		node.style.width = Math.hypot(dx, dy) + "px";
		node.style.height = "0px";
		node.style.transform = "rotate(" + (Math.atan2(dy, dx) * 180 / Math.PI) + "deg)";
	}

	for (const band of drag.bands)
	{
		const	node = overlay_take("space_box", "ov_space_box");

		overlay_box(node, band.x, band.y, band.width, band.height, band.angle);
	}

	if (drag.arrows && drag.arrows.split)
	{
		overlay_gap_arrows(drag.kind, drag.arrows);
		return ;
	}

	if (drag.arrows)
	{
		const	node = overlay_take("space_arrows", "ov_space_arrows");
		const	arrows = drag.arrows;

		node.className = (
			"ov_space_arrows ov_space_arrows_" + drag.kind +
			(drag.arrows.still ? " ov_space_arrows_still" : "")
		);
		node.style.left = arrows.x + "px";
		node.style.top = arrows.y + "px";
		node.style.width = "";
		node.style.height = arrows.length + "px";
		node.style.setProperty("--tile", arrows.tile + "px");
		node.style.transform =
			"translate(-50%, -50%) rotate(" + arrows.angle + "deg)";
	}
}

/*
**	Hints of hidden buttons: a thin line where each pill would lie.
*/

function
	overlay_ghosts(zones)
{
	for (const zone of zones)
	{
		const	node = overlay_take("space_ghost", "ov_space_ghost");
		const	long = Math.max(zone.width, zone.height);

		node.className = "ov_space_ghost ov_space_ghost_" + zone.kind;
		node.style.left = (zone.cx - 1) + "px";
		node.style.top = (zone.cy - long / 2) + "px";
		node.style.width = "2px";
		node.style.height = long + "px";
		node.style.transform = "rotate(" + zone.angle + "deg)";
	}
}

/*
**	A gap being dragged: a diamond in the middle and a column of arrows on
**	each side of it, both running outwards (inwards, to a dotted mark, for
**	a negative spacing).
*/

function
	overlay_gap_arrows(kind, arrows)
{
	if (arrows.length)
		for (const side of [1, -1])
		{
			const	node = overlay_take("space_arrows", "ov_space_arrows");

			node.className = (
				"ov_space_arrows ov_space_arrows_" + kind +
				(arrows.still ? " ov_space_arrows_still" : "")
			);
			node.style.left = (arrows.x + arrows.out.x * arrows.reach * side) + "px";
			node.style.top = (arrows.y + arrows.out.y * arrows.reach * side) + "px";
			node.style.width = "";
			node.style.height = arrows.length + "px";
			node.style.setProperty("--tile", arrows.tile + "px");
			node.style.transform =
				"translate(-50%, -50%) rotate(" + (side > 0 ? arrows.angle : arrows.back) + "deg)";
		}

	if (arrows.diamond)
	{
		const	node = overlay_take("space_diamond", "ov_space_diamond");

		node.className = (
			"ov_space_diamond ov_space_diamond_" + kind +
			(arrows.mark === "join" ? " ov_space_join" : "")
		);
		node.style.left = arrows.x + "px";
		node.style.top = arrows.y + "px";
		node.style.width = arrows.diamond + "px";
		node.style.height = arrows.diamond + "px";
		node.style.transform = "translate(-50%, -50%) rotate(" + arrows.spin + "deg)";
	}
}

/*
**	A tidy selection (tidy.js): its gap bands, spacing pills, the circles in
**	the middle of its objects, and the arrows of a pill being dragged.
*/

function
	overlay_tidy(tidy)
{
	for (const band of tidy.bands)
	{
		const	node = overlay_take("gap", "ov_gap");

		node.classList.toggle("is_hot", !!band.hot);
		node.classList.toggle("is_held", !!band.held);
		node.classList.toggle("is_row", band.axis === "row");
		overlay_box(node, band.x, band.y, band.width, band.height, band.angle);
	}

	for (const pill of tidy.pills)
	{
		const	node = overlay_take("gap_handle", "ov_gap_handle");

		node.style.left = (pill.cx - pill.width / 2) + "px";
		node.style.top = (pill.cy - pill.height / 2) + "px";
		node.style.width = pill.width + "px";
		node.style.height = pill.height + "px";
		node.style.transform = "rotate(" + pill.angle + "deg)";
	}

	for (const dot of tidy.dots)
	{
		const	node = overlay_take("tidy_dot", "ov_tidy_dot");

		node.classList.toggle("is_hot", !!dot.hot);
		node.style.left = dot.cx + "px";
		node.style.top = dot.cy + "px";
	}

	if (tidy.arrows)
		overlay_gap_arrows("gap", tidy.arrows);
}

/*
**	The eight space buttons live in the markup, one per side and kind, so
**	they are only moved and masked here rather than built on every focus.
*/

function
	overlay_space_node(side, kind)
{
	const	id = "space_" + side + "_" + kind;

	if (!overlay.spaces)
		overlay.spaces = {};

	if (!(id in overlay.spaces))
		overlay.spaces[id] = document.getElementById(id);

	return (overlay.spaces[id]);
}

function
	overlay_spaces(zones)
{
	const	shown = {};

	for (const zone of zones || [])
	{
		const	node = overlay_space_node(zone.side, zone.kind);

		if (!node)
			continue ;

		shown[zone.side + "_" + zone.kind] = true;

		/*
		**	Drawn as inline geometry rather than a masked image file, so the
		**	buttons still appear when index.html is opened straight off disk.
		**	Colour stays in the stylesheet through fill.
		*/

		if (node.dataset.art !== zone.view + zone.art.path)
		{
			node.setAttribute("viewBox", zone.view);
			node.firstElementChild.setAttribute("d", zone.art.path);
			node.dataset.art = zone.view + zone.art.path;
		}

		node.style.display = "";
		node.style.left = (zone.cx - zone.width / 2) + "px";
		node.style.top = (zone.cy - zone.height / 2) + "px";
		node.style.width = zone.width + "px";
		node.style.height = zone.height + "px";
		node.style.transform = "rotate(" + zone.angle + "deg)" +
			(zone.mirror ? " scaleX(-1)" : "");
	}

	for (const side of ["top", "right", "bottom", "left"])
		for (const kind of ["padding", "margin"])
		{
			if (shown[side + "_" + kind])
				continue ;

			const	node = overlay_space_node(side, kind);

			if (node)
				node.style.display = "none";
		}
}


function
	overlay_render()
{
	const	data = editor_overlay();

	// The overlay fills the viewport, whose size is kept (reading the
	// overlay's own would lay out the page after every move).
	const	view = workspace_viewport_rect();

	OVERLAY_STRIPES.view_w = view.width;
	OVERLAY_STRIPES.view_h = view.height;

	overlay_reset();

	if (data.scope)
	{
		const	node = overlay_take("scope", "ov_scope");

		node.style.transformOrigin = "0 0";

		overlay_box(node, data.scope.x, data.scope.y,
			data.scope.width, data.scope.height, data.scope.angle || 0);
	}

	if (data.pick)
	{
		const	node = overlay_take("pick", "ov_pick");

		overlay_box(node, data.pick.x, data.pick.y,
			data.pick.width, data.pick.height, 0);
	}

	if (data.drop)
	{
		const	node = overlay_take("drop", "ov_drop");

		node.style.transformOrigin = "0 0";

		overlay_box(node, data.drop.x, data.drop.y,
			data.drop.width, data.drop.height, data.drop.angle || 0);
	}

	if (data.hover && !data.editing)
	{
		const	node = overlay_take("hover", "ov_hover");

		node.style.transformOrigin = "0 0";

		overlay_box(node, data.hover.x, data.hover.y,
			data.hover.width, data.hover.height, data.hover.angle);
	}

	if (!data.editing)
		for (const rect of data.rects)
		{
			const	node = overlay_take("rect", "ov_rect");

			overlay_box(node, rect.x, rect.y, rect.width, rect.height, rect.angle);
		}

	if (!data.editing)
		for (const flat of data.flats)
		{
			const	node = overlay_take("flat", "ov_flat");

			overlay_box(node, flat.x, flat.y, flat.width, flat.height, 0);
		}

	if (data.margins && !data.editing)
		for (const band of data.margins)
		{
			/*
			**	An inset band lies over the element itself, so it is outlined
			**	rather than shaded and does not bury what it sits on.
			*/

			const	node = band.inset
				? overlay_take("margin_inset", "ov_margin ov_margin_inset")
				: overlay_take("margin", "ov_margin");

			node.classList.toggle("is_hot", !!band.hot);

			overlay_box(node, band.x, band.y, band.width, band.height,
				band.angle);
		}

	/*
	**	Padding sits inside the border box and gap inside the content box, so
	**	they are drawn after margin to keep the outer-to-inner stacking.
	*/

	if (data.paddings && !data.editing)
		for (const ring of data.paddings)
		{
			const	node = overlay_take("padding", "ov_padding");

			node.classList.toggle("is_hot", !!ring.hot);

			/*
			**	Drawn as borders on one box, so the four sides each run the
			**	whole way to their own surfaces and meet at mitred corners.
			*/

			node.style.borderTopWidth = ring.edge.top + "px";
			node.style.borderRightWidth = ring.edge.right + "px";
			node.style.borderBottomWidth = ring.edge.bottom + "px";
			node.style.borderLeftWidth = ring.edge.left + "px";

			overlay_box(node, ring.x, ring.y, ring.width, ring.height,
				ring.angle);
		}

	if (data.gaps && !data.editing)
		for (const band of data.gaps)
		{
			const	node = overlay_take("gap", "ov_gap");

			node.classList.toggle("is_hot", !!band.hot);
			node.classList.toggle("is_held", !!band.held);
			node.classList.toggle("is_row", band.axis === "row");

			overlay_box(node, band.x, band.y, band.width, band.height,
				band.angle, band.held ? 2 : 1);
		}

	if (data.space_drag && !data.editing)
		overlay_space_drag(data.space_drag);

	if (data.tidy && !data.editing)
		overlay_tidy(data.tidy);

	if (data.space_focus && !data.editing)
	{
		const	focus = data.space_focus;
		const	node = overlay_take("space_focus", "ov_space_focus");

		node.className = "ov_space_focus ov_space_focus_" + focus.kind;
		overlay_box(node, focus.x, focus.y, focus.width, focus.height, focus.angle);
	}

	if (data.frame && data.frame.bounds && !data.using)
	{
		const	bounds = overlay_take("frame_bounds", "ov_frame_bounds");

		overlay_box(bounds, data.frame.bounds.x, data.frame.bounds.y,
			data.frame.bounds.width, data.frame.bounds.height, 0);
	}

	if (data.frame)
	{
		const	node = overlay_take(
			data.using ? "using" : "frame",
			data.using ? "ov_using" : "ov_frame"
		);

		overlay_box(node, data.frame.x, data.frame.y,
			data.frame.width, data.frame.height, data.frame.angle);
	}

	if (data.frame && !data.editing && !data.using)
	{
		for (const handle of data.handles)
		{
			const	dot = overlay_take("handle", "ov_handle");

			dot.style.left = handle.x + "px";
			dot.style.top = handle.y + "px";
			dot.style.width = handle.width + "px";
			dot.style.height = handle.height + "px";
			dot.style.transform = data.frame.angle
				? "rotate(" + data.frame.angle + "deg)"
				: "";
		}

		for (const zone of data.radii)
		{
			const	dot = overlay_take("radius", "ov_radius");

			dot.style.left = (zone.cx - zone.radius) + "px";
			dot.style.top = (zone.cy - zone.radius) + "px";
			dot.style.width = (zone.radius * 2) + "px";
			dot.style.height = (zone.radius * 2) + "px";
			dot.style.transform = "";
		}

		const	label = data.mode === "space" ? null : overlay_take("label", "ov_label");

		if (label)
		{

		label.textContent = data.mode === "rotate"
			? Math.round(data.rotation) + "\u00b0"
			: Math.round(data.frame.world_width) + " \u00d7 " +
				Math.round(data.frame.world_height);

		/*
		**	Cleared past the bottom space buttons rather than sat at a fixed
		**	drop from the frame, so the badge never lands on top of them when
		**	a margin pushes them further out.
		*/

		let	under = data.frame.bottom;

		for (const zone of data.spaces || [])
		{
			const	span = Math.max(zone.width, zone.height) / 2;

			under = Math.max(under, zone.cy + span);
		}

		overlay_center(label, data.frame.cx);
		label.style.top = (under + 8) + "px";
		}
	}

	if (data.insert)
	{
		const	line = overlay_take("insert", "ov_insert");
		const	dx = data.insert.x2 - data.insert.x1;
		const	dy = data.insert.y2 - data.insert.y1;

		line.style.left = data.insert.x1 + "px";
		line.style.top = data.insert.y1 + "px";
		line.style.width = Math.max(1, Math.hypot(dx, dy)) + "px";
		line.style.transform = "rotate(" + (Math.atan2(dy, dx) * 180 / Math.PI) + "deg) translateY(-50%)";
	}

	if (data.pivot && !data.editing && !data.using)
	{
		const	node = overlay_take("pivot", "ov_pivot");
		const	size = data.pivot.size;

		node.style.left = (data.pivot.x - size / 2) + "px";
		node.style.top = (data.pivot.y - size / 2) + "px";
		node.style.width = size + "px";
		node.style.height = size + "px";
		node.classList.toggle("is_held", !!data.pivot.held);
	}

	if (data.radius_hover && !data.editing && !data.using)
	{
		const	label = overlay_take("radius_label", "ov_radius_label");
		const	hover = data.radius_hover;

		label.textContent = "Radius " + Math.round(hover.value);
		label.style.left = hover.x + "px";
		label.style.top = hover.y + "px";
		label.style.transform =
			"translate(" + (hover.dir_x >= 0 ? "0%" : "-100%") + ", " +
			(hover.dir_y >= 0 ? "0%" : "-100%") + ")";
	}

	for (const guide of data.guides)
	{
		if (guide.axis === "line")
		{
			const	line = overlay_take("guide_line", "ov_guide ov_guide_line");
			const	dx = guide.x2 - guide.x1;
			const	dy = guide.y2 - guide.y1;

			line.style.left = guide.x1 + "px";
			line.style.top = guide.y1 + "px";
			line.style.width = Math.hypot(dx, dy) + "px";
			line.style.height = "1px";
			line.style.transformOrigin = "0 0.5px";
			line.style.transform = "rotate(" + (Math.atan2(dy, dx) * 180 / Math.PI) + "deg)";

			const	marks = [{x: guide.x1, y: guide.y1}, {x: guide.x2, y: guide.y2}].concat(guide.marks || []);

			for (const mark of marks)
			{
				const	cross = overlay_take("guide_cross", "ov_guide_cross");

				cross.style.left = mark.x + "px";
				cross.style.top = mark.y + "px";
			}

			continue ;
		}

		const	node = overlay_take(
			"guide", "ov_guide ov_guide_" + guide.axis
		);

		if (guide.axis === "x")
		{
			node.style.left = guide.at + "px";
			node.style.top = Math.min(guide.from, guide.to) + "px";
			node.style.width = "1px";
			node.style.height = Math.abs(guide.to - guide.from) + "px";
		}
		else
		{
			node.style.left = Math.min(guide.from, guide.to) + "px";
			node.style.top = guide.at + "px";
			node.style.width = Math.abs(guide.to - guide.from) + "px";
			node.style.height = "1px";
		}

		node.style.transform = "";

		const	ends = guide.axis === "x"
			? [{x: guide.at, y: guide.from}, {x: guide.at, y: guide.to}]
			: [{x: guide.from, y: guide.at}, {x: guide.to, y: guide.at}];

		for (const value of (guide.crossings || []))
			ends.push(guide.axis === "x"
				? {x: guide.at, y: value}
				: {x: value, y: guide.at});

		for (const end of ends)
		{
			const	cross = overlay_take("guide_cross", "ov_guide_cross");

			cross.style.left = end.x + "px";
			cross.style.top = end.y + "px";
		}
	}

	for (const measure of data.measures)
	{
		const	line = overlay_take(
			measure.dashed ? "measure_dash" : "measure",
			measure.dashed ? "ov_measure_dash" : "ov_measure"
		);
		const	horizontal = Math.abs(measure.x2 - measure.x1) >=
			Math.abs(measure.y2 - measure.y1);

		const	x = Math.min(measure.x1, measure.x2);
		const	y = Math.min(measure.y1, measure.y2);

		line.style.left = x + "px";
		line.style.top = y + "px";
		line.style.width = (horizontal ? Math.abs(measure.x2 - measure.x1) : 1) + "px";
		line.style.height = (horizontal ? 1 : Math.abs(measure.y2 - measure.y1)) + "px";
		line.style.transform = "";

		if (measure.dashed)
		{
			line.style.borderTop = horizontal
				? "1px dashed #FD3549" : "none";
			line.style.borderLeft = horizontal
				? "none" : "1px dashed #FD3549";

			continue ;
		}

		const	caps = [[measure.x1, measure.y1], [measure.x2, measure.y2]];

		for (const cap of caps)
		{
			const	node = overlay_take("cap", "ov_measure_cap");

			node.style.left = (cap[0] - (horizontal ? 0 : 3)) + "px";
			node.style.top = (cap[1] - (horizontal ? 3 : 0)) + "px";
			node.style.width = (horizontal ? 1 : 7) + "px";
			node.style.height = (horizontal ? 7 : 1) + "px";
			node.style.transform = "";
		}

		const	label = overlay_take("measure_label", "ov_measure_label");

		label.textContent = measure.value;
		label.style.left = ((measure.x1 + measure.x2) / 2) + "px";
		label.style.top = ((measure.y1 + measure.y2) / 2 +
			(horizontal ? -9 : 0)) + "px";
	}

	for (const box of data.loading || [])
	{
		const	node = overlay_take("busy", "ov_busy");

		overlay_box(node, box.x, box.y, box.width, box.height, 0);
	}

	if (data.busy)
	{
		const	node = overlay_take("busy", "ov_busy");

		overlay_box(node, data.busy.x, data.busy.y,
			data.busy.width, data.busy.height, 0);
	}

	if (data.marquee)
	{
		const	node = overlay_take("marquee", "ov_marquee");

		overlay_box(node, data.marquee.x, data.marquee.y,
			data.marquee.width, data.marquee.height, 0);
	}

	if (!data.editing)
	{
		overlay_ghosts(data.space_ghosts || []);
		overlay_ghosts(data.tidy ? data.tidy.ghosts || [] : []);
	}

	overlay_spaces(data.editing ? null : data.spaces);

	/*
	**	Gap buttons: plain pills, one per gap, as many as there are gaps.
	*/

	if (!data.editing)
		for (const zone of data.spaces || [])
		{
			if (zone.kind !== "gap")
				continue ;

			const	node = overlay_take("gap_handle", "ov_gap_handle");

			node.style.left = (zone.cx - zone.width / 2) + "px";
			node.style.top = (zone.cy - zone.height / 2) + "px";
			node.style.width = zone.width + "px";
			node.style.height = zone.height + "px";
			node.style.transform = "rotate(" + zone.angle + "deg)";
		}

	/*
	**	Readout of the value being changed, off the corner of the pointer.
	*/

	if (data.space_label)
	{
		const	tag = overlay_take("space_label",
			"ov_space_label ov_space_label_" + data.space_label.kind);

		tag.className = "ov_space_label ov_space_label_" +
			data.space_label.kind;

		tag.textContent = data.space_label.value;

		tag.style.left = (data.space_label.x - SETTINGS.space_label_gap) + "px";
		tag.style.top = (data.space_label.y - SETTINGS.space_label_gap) + "px";
	}

	overlay_trim();

	if (typeof(textedit_render) === "function")
		textedit_render();
}


editor_on_change(overlay_render);
overlay_render();
