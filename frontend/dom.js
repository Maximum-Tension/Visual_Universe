function
	css_parse(value)
{
	if (!value)
		return (null);

	const	match = String(value).trim().match(/^(-?\d*\.?\d+)([a-z%]*)$/i);

	if (!match)
		return (null);

	return ({number: parseFloat(match[1]), unit: match[2] || "px"});
}


function
	css_round(value)
{
	const	rounded = Math.round(value);

	if (Math.abs(value - rounded) < 0.0005)
		return (rounded);

	return (Math.round(value * 1000) / 1000);
}


function
	css_unit_scale(element, property, unit)
{
	const	horizontal = property === "left" || property === "right" ||
		property === "width" || property === "marginLeft" ||
		property === "marginRight";

	const	view = element.ownerDocument.defaultView || window;

	switch (unit)
	{
		case "":
		case "px":
			return (1);

		case "%":
		{
			const	parent = element.offsetParent ||
				element.parentElement ||
				element.ownerDocument.documentElement;

			return ((horizontal ? parent.clientWidth : parent.clientHeight) / 100);
		}

		case "em":
			return (parseFloat(view.getComputedStyle(element).fontSize) || 0);

		case "ch":
		case "ex":
			return (el_font_metric(element, unit));

		case "rem":
			return (parseFloat(view.getComputedStyle(
				element.ownerDocument.documentElement).fontSize) || 0);

		case "vw":
			return (view.innerWidth / 100);

		case "vh":
			return (view.innerHeight / 100);

		case "vmin":
			return (Math.min(view.innerWidth, view.innerHeight) / 100);

		case "vmax":
			return (Math.max(view.innerWidth, view.innerHeight) / 100);

		default:
			return (null);
	}
}


function
	el_font_metric(element, unit)
{
	const	doc = element.ownerDocument;
	const	view = doc.defaultView;

	if (!view || !doc.body)
		return (null);

	const	style = view.getComputedStyle(element);
	const	probe = doc.createElement("span");

	probe.textContent = unit === "ex" ? "x" : "0";
	probe.style.cssText =
		"position:absolute;visibility:hidden;white-space:pre;" +
		"font-family:" + style.fontFamily + ";" +
		"font-size:" + style.fontSize + ";" +
		"font-weight:" + style.fontWeight + ";";

	doc.body.appendChild(probe);

	const	size = unit === "ex" ? probe.offsetHeight : probe.offsetWidth;

	doc.body.removeChild(probe);

	return (size || null);
}

function
	css_shift(element, property, origin, delta)
{
	const	parsed = css_parse(origin);

	if (parsed)
	{
		const	scale = css_unit_scale(element, property, parsed.unit);

		if (scale)
			return (css_round(parsed.number + delta / scale) + parsed.unit);
	}

	return (css_round(el_used(element, property) + delta) + "px");
}


function
	el_used(element, property)
{
	const	view = element.ownerDocument.defaultView;
	const	computed = view.getComputedStyle(element)[property];

	if (/px\s*$/.test(computed))
		return (parseFloat(computed) || 0);

	const	scale = el_scale(element);

	if (property === "left")
		return (element.offsetLeft / scale);

	if (property === "top")
		return (element.offsetTop / scale);

	if (property === "width")
		return (element.offsetWidth / scale);

	if (property === "height")
		return (element.offsetHeight / scale);

	return (parseFloat(computed) || 0);
}


function
	css_set(element, property, value)
{
	const	parsed = css_parse(element.style[property]);
	const	unit = parsed ? parsed.unit : "px";
	const	scale = css_unit_scale(element, property, unit);

	if (!scale)
		return (element.style[property] = css_round(value) + "px");

	return (element.style[property] = css_round(value / scale) + unit);
}


function
	el_scale(element)
{
	if (typeof workspace === "undefined")
		return (1);

	if (!element || element.ownerDocument !== document)
		return (1);

	return (workspace.baked_zoom || 1);
}

function
	el_root(element)
{
	const	doc = element ? element.ownerDocument : null;

	if (!doc || doc === document)
		return (workspace.content);

	return (doc.body || doc.documentElement || workspace.content);
}


function
	el_world(element)
{
	if (!element || !element.ownerDocument)
		return ({x: 0, y: 0, width: 0, height: 0});

	let	x = 0;
	let	y = 0;
	let	node = element;

	const	root = el_root(element);

	while (node && node !== root)
	{
		const	box = el_offset_box(node);

		x += box.left;
		y += box.top;

		node = typeof node.offsetParent !== "undefined" && node.offsetParent
			? node.offsetParent
			: node.parentElement;
	}

	if (element.ownerDocument !== document)
	{
		const	frame = el_frame_of(element);

		if (frame && frame.contentWindow)
		{
			const	outer = el_world(frame);

			x += outer.x - (frame.contentWindow.pageXOffset || 0);
			y += outer.y - (frame.contentWindow.pageYOffset || 0);
		}
	}

	const	scale = el_scale(element);
	const	size = el_size_scale(element);
	const	own = el_offset_box(element);

	return ({
		x: x / scale,
		y: y / scale,
		width: own.width / size,
		height: own.height / size
	});
}


function
	el_size_scale(element)
{
	if (!element || element.ownerDocument !== document)
		return (1);

	if (element.tagName === "IFRAME")
		return (1);

	return (el_scale(element));
}

/*
**	The styles an exact bake depends on, as one string, so a record of the bake
**	can tell whether anything has written over them since.
*/

function
	el_bake_key(style)
{
	return ([style.left, style.top, style.right, style.bottom,
		style.width, style.height, style.transform].join("|"));
}

/*
**	The exact box workspace_bake_exact() placed, if it still stands.
**
**	offsetLeft and friends are whole numbers and ignore transforms, while the
**	bake carries every fraction in the transform, so reading the element back
**	through them lands the selection frame, the snapping and the model on
**	whole pixels again. The record is only used while the element still wears
**	the styles it was written with and the layout still agrees with it, so an
**	edit made from outside (the inspector, a stylesheet) is measured as usual.
*/

function
	el_baked_box(element)
{
	const	bake = element.__bake;

	if (!bake || typeof element.offsetWidth !== "number" || !element.style)
		return (null);

	if (el_bake_key(element.style) !== bake.key)
		return (null);

	if (!element.offsetParent || element.offsetParent !== element.parentElement)
		return (null);

	if (Math.abs(element.offsetLeft - bake.lx) >= 1 ||
		Math.abs(element.offsetTop - bake.ly) >= 1 ||
		Math.abs(element.offsetWidth - bake.bw) >= 1 ||
		Math.abs(element.offsetHeight - bake.bh) >= 1)
		return (null);

	return ({
		left: bake.left,
		top: bake.top,
		width: bake.width,
		height: bake.height
	});
}

function
	el_offset_box(element)
{
	const	baked = el_baked_box(element);

	if (baked)
		return (baked);

	if (typeof element.offsetWidth === "number")
		return ({
			left: element.offsetLeft,
			top: element.offsetTop,
			width: element.offsetWidth,
			height: element.offsetHeight
		});

	const	view = element.ownerDocument.defaultView;
	const	computed = view ? view.getComputedStyle(element) : null;

	const	width = computed ? parseFloat(computed.width) : NaN;
	const	height = computed ? parseFloat(computed.height) : NaN;
	const	left = computed ? parseFloat(computed.left) : NaN;
	const	top = computed ? parseFloat(computed.top) : NaN;

	if (!isNaN(width) && !isNaN(height) && !isNaN(left) && !isNaN(top))
		return ({left: left, top: top, width: width, height: height});

	const	rect = element.getBoundingClientRect();
	const	parent = element.parentElement;
	const	base = parent
		? parent.getBoundingClientRect()
		: {left: 0, top: 0};

	const	in_main_doc = element.ownerDocument === document;
	const	correction = in_main_doc && typeof workspace !== "undefined" &&
		workspace.camera && workspace.baked_zoom
		? workspace.camera.zoom / workspace.baked_zoom
		: 1;

	return ({
		left: (rect.left - base.left) / correction,
		top: (rect.top - base.top) / correction,
		width: rect.width / correction,
		height: rect.height / correction
	});
}

function
	el_local(element)
{
	if (!element || !element.ownerDocument)
		return ({x: 0, y: 0, width: 0, height: 0});

	const	scale = el_scale(element);
	const	size = el_size_scale(element);
	const	box = el_offset_box(element);

	return ({
		x: box.left / scale,
		y: box.top / scale,
		width: box.width / size,
		height: box.height / size
	});
}

function
	el_margins(element)
{
	const	view = element && element.ownerDocument
		? element.ownerDocument.defaultView
		: null;

	if (!view)
		return ({top: 0, right: 0, bottom: 0, left: 0});

	const	style = view.getComputedStyle(element);
	const	scale = el_scale(element);

	return ({
		top: (parseFloat(style.marginTop) || 0) / scale,
		right: (parseFloat(style.marginRight) || 0) / scale,
		bottom: (parseFloat(style.marginBottom) || 0) / scale,
		left: (parseFloat(style.marginLeft) || 0) / scale
	});
}


function
	el_padding(element)
{
	const	view = element && element.ownerDocument
		? element.ownerDocument.defaultView
		: null;

	if (!view)
		return ({top: 0, right: 0, bottom: 0, left: 0});

	const	style = view.getComputedStyle(element);
	const	scale = el_scale(element);

	return ({
		top: (parseFloat(style.paddingTop) || 0) / scale,
		right: (parseFloat(style.paddingRight) || 0) / scale,
		bottom: (parseFloat(style.paddingBottom) || 0) / scale,
		left: (parseFloat(style.paddingLeft) || 0) / scale
	});
}


function
	el_box(element)
{
	const	border = el_world(element);
	const	margin = el_margins(element);

	return ({
		border: border,
		margin: margin,
		outer: {
			x: border.x - margin.left,
			y: border.y - margin.top,
			width: border.width + margin.left + margin.right,
			height: border.height + margin.top + margin.bottom
		}
	});
}


function
	el_rotation(element)
{
	if (!element || !element.style)
		return (0);

	const	transform = element.style.transform;

	if (!transform)
		return (0);

	const	spin = transform.match(/rotate\(\s*(-?[\d.]+)deg\s*\)/i);

	if (spin)
		return (parseFloat(spin[1]) || 0);

	const	matrix = transform.match(/matrix\(([^)]+)\)/i);

	if (matrix)
	{
		const	parts = matrix[1].split(",").map(parseFloat);

		return (Math.atan2(parts[1], parts[0]) * 180 / Math.PI);
	}

	return (0);
}


function
	el_rotate(element, degrees)
{
	const	value = css_round(degrees);

	if (!value)
		element.style.removeProperty("transform");
	else
		element.style.transform = "rotate(" + value + "deg)";
}


function
	el_host(element)
{
	if (!element)
		return (workspace.content);

	if (element.tagName === "IFRAME")
	{
		try
		{
			return (element.contentDocument.body);
		}
		catch (error)
		{
			return (null);
		}
	}

	return (element);
}


function
	el_frame_of(element)
{
	const	doc = element ? element.ownerDocument : null;
	const	view = doc ? doc.defaultView : null;

	return (view ? view.frameElement : null);
}

function
	el_parent(element)
{
	if (!element || !element.ownerDocument)
		return (null);

	const	root = el_root(element);
	const	parent = element.parentElement;

	if (!parent || parent === root)
	{
		if (element.ownerDocument !== document)
			return (el_frame_of(element));

		return (null);
	}

	if (parent.tagName === "BODY" && element.ownerDocument !== document)
		return (el_frame_of(element));

	return (parent);
}


function
	el_children(element)
{
	const	host = el_host(element || workspace.content);

	if (!host)
		return ([]);

	return (Array.prototype.filter.call(host.children, el_is_editable));
}


function
	el_is_editable(element)
{
	if (!element || element.nodeType !== 1)
		return (false);

	if (element.tagName === "SCRIPT" || element.tagName === "STYLE" ||
		element.tagName === "LINK" || element.tagName === "META" ||
		element.tagName === "TITLE" || element.tagName === "HEAD")
		return (false);

	return (true);
}


function
	el_chain(element)
{
	const	chain = [];

	let	node = element;

	while (node)
	{
		chain.unshift(node);

		node = el_parent(node);
	}

	return (chain);
}


function
	el_is_text(element)
{
	return (Array.prototype.some.call(element.childNodes, function (node)
	{
		return (node.nodeType === 3 && node.textContent.trim() !== "");
	}));
}


function
	el_walk(element, visit)
{
	for (const child of el_children(element))
	{
		if (visit(child) === false)
			continue ;

		el_walk(child, visit);
	}
}


function
	el_margin_bands_local(element)
{
	const	m = el_margins(element);

	if (!m.top && !m.right && !m.bottom && !m.left)
		return ([]);

	const	box = el_local(element);
	const	bands = [];

	/*
	**	Each band keeps to the width or height of the box itself, so the four
	**	of them read as a cross with the corners left open rather than a ring
	**	that boxes the whole thing in.
	**
	**	A negative margin pulls the element over its neighbour instead of
	**	holding it off, so the band it describes falls inside the box rather
	**	than outside it. Those are marked inset, and are let a hair past the
	**	two ends of the side they belong to: standing slightly proud of the
	**	object is what tells you at a glance that the value went under zero
	**	rather than the band simply being a thin one on the outside.
	*/

	const	over = SETTINGS.margin_inset_overhang;

	const	push = function (band, negative)
	{
		if (!negative)
		{
			bands.push(band);
			return ;
		}

		band.inset = true;
		bands.push(band);
	};

	if (m.top)
		push(m.top > 0
			? {x: 0, y: -m.top, width: box.width, height: m.top}
			: {x: -over, y: 0, width: box.width + over * 2,
				height: -m.top},
			m.top < 0);

	if (m.bottom)
		push(m.bottom > 0
			? {x: 0, y: box.height, width: box.width, height: m.bottom}
			: {x: -over, y: box.height + m.bottom,
				width: box.width + over * 2, height: -m.bottom},
			m.bottom < 0);

	if (m.left)
		push(m.left > 0
			? {x: -m.left, y: 0, width: m.left, height: box.height}
			: {x: 0, y: -over, width: -m.left,
				height: box.height + over * 2},
			m.left < 0);

	if (m.right)
		push(m.right > 0
			? {x: box.width, y: 0, width: m.right, height: box.height}
			: {x: box.width + m.right, y: -over, width: -m.right,
				height: box.height + over * 2},
			m.right < 0);

	return (bands);
}

function
	el_margin_bands(element)
{
	const	box = el_box(element);
	const	m = box.margin;

	if (!m.top && !m.right && !m.bottom && !m.left)
		return ([]);

	const	b = box.border;
	const	bands = [];

	if (m.top)
		bands.push({x: b.x - m.left, y: b.y - m.top,
			width: b.width + m.left + m.right, height: m.top});

	if (m.bottom)
		bands.push({x: b.x - m.left, y: b.y + b.height,
			width: b.width + m.left + m.right, height: m.bottom});

	if (m.left)
		bands.push({x: b.x - m.left, y: b.y, width: m.left, height: b.height});

	if (m.right)
		bands.push({x: b.x + b.width, y: b.y, width: m.right,
			height: b.height});

	return (bands);
}


/*
**	Padding and gap bands, in the same local space el_margin_bands_local()
**	uses: origin at the element's own border box corner, world units, no
**	rotation applied. editor_project() lifts them to world coordinates, so
**	all three band kinds inherit the same parent-chain and rotation handling.
*/

function
	el_edge_values(element, prefix, suffix)
{
	const	view = element && element.ownerDocument
		? element.ownerDocument.defaultView
		: null;

	if (!view)
		return ({top: 0, right: 0, bottom: 0, left: 0});

	const	style = view.getComputedStyle(element);
	const	scale = el_scale(element) || 1;

	const	read = function (side)
	{
		const	value = parseFloat(
			style.getPropertyValue(prefix + "-" + side + (suffix || ""))
		);

		return ((value || 0) / scale);
	};

	return ({
		top: read("top"), right: read("right"),
		bottom: read("bottom"), left: read("left")
	});
}

function
	el_padding(element)
{
	return (el_edge_values(element, "padding", ""));
}

function
	el_borders(element)
{
	const	view = element && element.ownerDocument
		? element.ownerDocument.defaultView
		: null;

	if (!view)
		return ({top: 0, right: 0, bottom: 0, left: 0});

	const	style = view.getComputedStyle(element);
	const	scale = el_scale(element) || 1;

	const	read = function (side)
	{
		const	kind = style.getPropertyValue("border-" + side + "-style");

		if (!kind || kind === "none" || kind === "hidden")
			return (0);

		return ((parseFloat(
			style.getPropertyValue("border-" + side + "-width")
		) || 0) / scale);
	};

	return ({
		top: read("top"), right: read("right"),
		bottom: read("bottom"), left: read("left")
	});
}

/*
**	The area the border box encloses once the border itself is taken off.
*/

function
	el_inner_local(element)
{
	const	box = el_local(element);
	const	edge = el_borders(element);

	return ({
		x: edge.left,
		y: edge.top,
		width: Math.max(0, box.width - edge.left - edge.right),
		height: Math.max(0, box.height - edge.top - edge.bottom)
	});
}

/*
**	The padding as one continuous frame rather than four separate strips.
**	Cutting the ring into bands meant whichever pair owned the corners left
**	the other pair stopping short of the surfaces it belongs to, so the ring
**	is handed over whole: the box it encloses plus how thick it is on each
**	side, and the overlay draws it with borders so the corners mitre.
*/

function
	el_padding_ring_local(element)
{
	const	p = el_padding(element);

	if (!p.top && !p.right && !p.bottom && !p.left)
		return (null);

	const	inner = el_inner_local(element);

	if (!inner.width || !inner.height)
		return (null);

	/*
	**	Pinched back if the two sides between them ask for more than there is,
	**	so the frame stays inside the element rather than folding over itself.
	*/

	const	across = p.left + p.right;
	const	down = p.top + p.bottom;

	const	fit_x = across > inner.width ? inner.width / across : 1;
	const	fit_y = down > inner.height ? inner.height / down : 1;

	return ({
		x: inner.x, y: inner.y,
		width: inner.width, height: inner.height,
		edge: {
			top: p.top * fit_y, right: p.right * fit_x,
			bottom: p.bottom * fit_y, left: p.left * fit_x
		}
	});
}

/*
**	Child border box, expressed in the parent's border box local space.
**	offsetLeft/offsetTop are measured from the offsetParent's padding edge,
**	so when the parent is the offsetParent the border has to be added back,
**	and when it is not, both share an offsetParent and the difference is
**	already what we want.
*/

function
	el_child_local(parent, child)
{
	const	scale = el_scale(parent) || 1;
	const	box = el_offset_box(child);
	const	size = el_size_scale(child) || 1;

	let	x = 0;
	let	y = 0;

	if (child.offsetParent === parent)
	{
		const	edge = el_borders(parent);

		x = box.left / scale + edge.left;
		y = box.top / scale + edge.top;
	}
	else
	{
		const	own = el_offset_box(parent);

		x = (box.left - own.left) / scale;
		y = (box.top - own.top) / scale;
	}

	return ({
		x: x, y: y,
		width: box.width / size,
		height: box.height / size
	});
}

function
	el_gap_children(element)
{
	const	view = element.ownerDocument.defaultView;
	const	out = [];

	for (const child of element.children)
	{
		const	style = view.getComputedStyle(child);

		if (style.display === "none" ||
			style.position === "absolute" || style.position === "fixed")
			continue;

		const	box = el_child_local(element, child);

		if (!box.width && !box.height)
			continue;

		const	m = el_margins(child);

		out.push({
			left: box.x - m.left,
			top: box.y - m.top,
			right: box.x + box.width + m.right,
			bottom: box.y + box.height + m.bottom
		});
	}

	return (out);
}

/*
**	Rows are found by cross axis overlap rather than by reading the flex or
**	grid model, so one routine covers row, column, wrap and grid alike.
*/

function
	el_gap_rows(boxes)
{
	const	sorted = boxes.slice().sort(function (a, b)
	{
		return (a.top - b.top || a.left - b.left);
	});

	const	rows = [];

	for (const box of sorted)
	{
		const	row = rows.length ? rows[rows.length - 1] : null;

		if (row && box.top < row.bottom - 0.5)
		{
			row.items.push(box);
			row.top = Math.min(row.top, box.top);
			row.bottom = Math.max(row.bottom, box.bottom);
			continue;
		}

		rows.push({top: box.top, bottom: box.bottom, items: [box]});
	}

	for (const row of rows)
		row.items.sort(function (a, b) { return (a.left - b.left); });

	return (rows);
}

function
	el_gap_bands_local(element)
{
	if (!element || !element.ownerDocument ||
		!element.ownerDocument.defaultView || !element.children ||
		element.children.length < 2)
		return ([]);

	const	view = element.ownerDocument.defaultView;
	const	style = view.getComputedStyle(element);

	if (!/flex|grid/.test(style.display))
		return ([]);

	const	gap = function (name)
	{
		const	value = style.getPropertyValue(name);

		if (!value || value === "normal")
			return (0);

		return ((parseFloat(value) || 0) / (el_scale(element) || 1));
	};

	const	column_gap = gap("column-gap");
	const	row_gap = gap("row-gap");

	if (!column_gap && !row_gap)
		return ([]);

	const	boxes = el_gap_children(element);

	if (boxes.length < 2)
		return ([]);

	const	inner = el_inner_local(element);
	const	pad = el_padding(element);

	const	content_x = inner.x + pad.left;
	const	content_w = Math.max(0, inner.width - pad.left - pad.right);

	const	rows = el_gap_rows(boxes);
	const	bands = [];

	if (column_gap)
		for (const row of rows)
			for (let i = 1; i < row.items.length; i++)
			{
				const	a = row.items[i - 1];
				const	b = row.items[i];
				const	span = b.left - a.right;

				if (span > 0.5)
					bands.push({
						x: a.right, y: row.top,
						width: span, height: row.bottom - row.top
					});
			}

	if (row_gap)
		for (let i = 1; i < rows.length; i++)
		{
			const	span = rows[i].top - rows[i - 1].bottom;

			if (span > 0.5)
				bands.push({
					x: content_x, y: rows[i - 1].bottom,
					width: content_w, height: span
				});
		}

	return (bands);
}


/*
**	How much wider than its css width/height the element actually renders.
**	Under border-box nothing is added; under content-box the padding and
**	border sit outside the declared size, so a bake that writes the border
**	box straight into style.width inflates the element by this much, and the
**	next measure feeds the inflated value back in.
*/

function
	el_shell(element)
{
	const	view = element && element.ownerDocument
		? element.ownerDocument.defaultView
		: null;

	if (!view)
		return ({x: 0, y: 0});

	if (view.getComputedStyle(element).boxSizing === "border-box")
		return ({x: 0, y: 0});

	const	p = el_padding(element);
	const	b = el_borders(element);

	return ({
		x: p.left + p.right + b.left + b.right,
		y: p.top + p.bottom + b.top + b.bottom
	});
}
