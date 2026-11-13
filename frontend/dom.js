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
	const	horizontal = (
		property === "left" || property === "right" ||
		property === "width" || property === "marginLeft" ||
		property === "marginRight"
	);
	const	view = element.ownerDocument.defaultView || window;

	switch (unit)
	{
		case (""):
		case ("px"):
			return (1);
		case ("%"):
		{
			const	parent = (
				element.offsetParent ||
				element.parentElement ||
				element.ownerDocument.documentElement
			);

			return ((horizontal ? parent.clientWidth : parent.clientHeight) / 100);
		}
		case ("em"):
			return (parseFloat(view.getComputedStyle(element).fontSize) || 0);
		case ("ch"):
		case ("ex"):
			return (el_font_metric(element, unit));
		case ("rem"):
			return (parseFloat(view.getComputedStyle(
				element.ownerDocument.documentElement).fontSize) || 0);
		case ("vw"):
			return (view.innerWidth / 100);
		case ("vh"):
			return (view.innerHeight / 100);
		case ("vmin"):
			return (Math.min(view.innerWidth, view.innerHeight) / 100);
		case ("vmax"):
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
	probe.style.cssText = (
		"position:absolute;visibility:hidden;white-space:pre;" +
		"font-family:" + style.fontFamily + ";" +
		"font-size:" + style.fontSize + ";" +
		"font-weight:" + style.fontWeight + ";"
	);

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
	if (typeof(workspace) === "undefined")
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

	let		x = 0;
	let		y = 0;
	let		node = element;
	const	root = el_root(element);

	while (node && node !== root)
	{
		/* A tile sits at the origin of the canvas: it adds nothing. */

		if (node.__vu_tile)
		{
			node = node.parentElement;
			continue ;
		}

		const	box = el_offset_box(node);

		x += box.left;
		y += box.top;
		node = (
			!box.trusted && typeof(node.offsetParent) !== "undefined" && node.offsetParent
			? node.offsetParent
			: node.parentElement
		);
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

	return (
		{
			x: x / scale,
			y: y / scale,
			width: own.width / size,
			height: own.height / size
		}
	);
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

function
	el_bake_key(style)
{
	return (
		[
			style.left,
			style.top,
			style.right,
			style.bottom,
			style.width,
			style.height,
			style.transform
		].join("|")
	);
}

function
	el_baked_box(element)
{
	const	bake = element.__bake;

	if (!bake || !("offsetWidth" in element) || !element.style)
		return (null);

	if (el_bake_key(element.style) !== bake.key)
		return (null);

	// A placed box sized in pixels is where its bake put it; checking that
	// against the layout would force a layout of the whole page.
	if (bake.trusted)
		return ({left: bake.left, top: bake.top, width: bake.width, height: bake.height, trusted: true});

	if (!element.offsetParent || element.offsetParent !== element.parentElement)
		return (null);

	if (
		Math.abs(element.offsetLeft - bake.lx) >= 1 ||
		Math.abs(element.offsetTop - bake.ly) >= 1 ||
		Math.abs(element.offsetWidth - bake.bw) >= 1 ||
		Math.abs(element.offsetHeight - bake.bh) >= 1
	)
		return (null);

	return (
		{
			left: bake.left,
			top: bake.top,
			width: bake.width,
			height: bake.height
		}
	);
}

/*
**	The size of a box turned by degrees, from the size of its bounding
**	rectangle on screen. Null near 45 degrees, where it cannot be told apart.
*/

function
	el_unturn_size(width, height, degrees)
{
	const	radians = (degrees || 0) * Math.PI / 180;
	const	c = Math.abs(Math.cos(radians));
	const	s = Math.abs(Math.sin(radians));

	if (s < 1E-9)
		return ({width: width, height: height});

	const	det = c * c - s * s;

	if (Math.abs(det) < 0.25)
		return (null);

	return (
		{
			width: (width * c - height * s) / det,
			height: (height * c - width * s) / det
		}
	);
}

/*
**	offsetLeft/Top/Width/Height, but where the box is actually painted.
**
**	A box laid out by its parent (a flex item 107.33px wide, say) sits on
**	fractions, and Chrome paints it with each edge rounded to a whole CSS
**	pixel of the page's own (unzoomed) space, on high-DPI screens too; the
**	canvas zoom then magnifies that. The offset properties are rounded too, but the left
**	edge and the width separately, so their sum can miss the painted right
**	edge by a whole pixel: at a high zoom a gap band drawn from them was a
**	pixel wider than the gap and started a pixel early.
**
**	So the exact box is read back from the rectangles the browser draws
**	(with the canvas zoom and any rotation of the boxes undone), and its
**	edges are rounded the way Chrome paints them. Objects the editor places
**	carry their own numbers (el_baked_box) and never get here.
**
**	The result is only trusted within a pixel of the offset values; past
**	that something else moved the box (a CSS transform, a scale on an
**	ancestor) and the plain offsets are used as before.
*/

function
	el_exact_box(element)
{
	const	parent = element.offsetParent;

	if (!parent || !element.getBoundingClientRect || !parent.getBoundingClientRect)
		return (null);

	const	doc = element.ownerDocument;
	const	scale = (
		doc === document && typeof(workspace) !== "undefined"
		? (workspace.content_scale || 1)
		: 1
	);
	let		turn_parent = 0;
	let		turn_child = 0;

	for (let node = parent; node && node !== doc.documentElement; node = node.parentElement)
		turn_parent += el_rotation(node);

	for (let node = element; node && node !== parent; node = node.parentElement)
		turn_child += el_rotation(node);

	turn_child += turn_parent;

	const	outer = parent.getBoundingClientRect();
	const	inner = element.getBoundingClientRect();
	const	frame = el_unturn_size(outer.width / scale, outer.height / scale, turn_parent);
	const	size = el_unturn_size(inner.width / scale, inner.height / scale, turn_child);

	if (!frame || !size)
		return (null);

	const	dx = ((inner.left + inner.width / 2) - (outer.left + outer.width / 2)) / scale;
	const	dy = ((inner.top + inner.height / 2) - (outer.top + outer.height / 2)) / scale;
	const	radians = -turn_parent * Math.PI / 180;
	const	ux = dx * Math.cos(radians) - dy * Math.sin(radians);
	const	uy = dx * Math.sin(radians) + dy * Math.cos(radians);
	const	view = doc.defaultView;
	const	style = view ? view.getComputedStyle(parent) : null;
	const	edge_left = style ? (parseFloat(style.borderLeftWidth) || 0) : 0;
	const	edge_top = style ? (parseFloat(style.borderTopWidth) || 0) : 0;
	const	left = frame.width / 2 + ux - size.width / 2 - edge_left;
	const	top = frame.height / 2 + uy - size.height / 2 - edge_top;
	/*
	**	Checked before rounding: offsetLeft and offsetWidth are each rounded
	**	on their own, so the painted width can rightly differ from
	**	offsetWidth by a pixel.
	*/

	if (
		Math.abs(left - element.offsetLeft) >= 1 ||
		Math.abs(top - element.offsetTop) >= 1 ||
		Math.abs(size.width - element.offsetWidth) >= 1 ||
		Math.abs(size.height - element.offsetHeight) >= 1
	)
		return (null);

	return (
		{
			left: Math.round(left),
			top: Math.round(top),
			width: Math.round(left + size.width) - Math.round(left),
			height: Math.round(top + size.height) - Math.round(top)
		}
	);
}

function
	el_offset_box(element)
{
	const	baked = el_baked_box(element);

	if (baked)
		return (baked);

	if (typeof(element.offsetWidth) === "number")
	{
		const	exact = el_exact_box(element);

		if (exact)
			return (exact);

		return (
			{
				left: element.offsetLeft,
				top: element.offsetTop,
				width: element.offsetWidth,
				height: element.offsetHeight
			}
		);
	}

	const	view = element.ownerDocument.defaultView;
	const	computed = view ? view.getComputedStyle(element) : null;
	let		width = computed ? parseFloat(computed.width) : NaN;
	let		height = computed ? parseFloat(computed.height) : NaN;
	let		left = computed ? parseFloat(computed.left) : NaN;
	let		top = computed ? parseFloat(computed.top) : NaN;

	/*
	**	No offset sizes (an <svg>): the computed size is the content box and
	**	the computed left / top are before the margin, while every other
	**	element gives its border box, past the margin. Padding, borders and
	**	margins are added, or each one written moves or shrinks it again.
	*/

	if (computed && computed.position !== "static")
	{
		left += parseFloat(computed.marginLeft) || 0;
		top += parseFloat(computed.marginTop) || 0;
	}

	if (computed && computed.boxSizing !== "border-box")
	{
		const	px = function(name){return (parseFloat(computed[name]) || 0);};

		width += px("paddingLeft") + px("paddingRight") + px("borderLeftWidth") + px("borderRightWidth");
		height += px("paddingTop") + px("paddingBottom") + px("borderTopWidth") + px("borderBottomWidth");
	}

	if (!isNaN(width) && !isNaN(height) && !isNaN(left) && !isNaN(top))
		return ({left: left, top: top, width: width, height: height});

	const	rect = element.getBoundingClientRect();
	const	parent = element.parentElement;
	const	base = parent ? parent.getBoundingClientRect() : {left: 0, top: 0};
	const	in_main_doc = element.ownerDocument === document;
	const	correction = (
		in_main_doc && typeof(workspace) !== "undefined" &&
		workspace.camera && workspace.baked_zoom ? workspace.camera.zoom / workspace.baked_zoom : 1
	);

	return (
		{
			left: (rect.left - base.left) / correction,
			top: (rect.top - base.top) / correction,
			width: rect.width / correction,
			height: rect.height / correction
		}
	);
}

function
	el_local(element)
{
	if (!element || !element.ownerDocument)
		return ({x: 0, y: 0, width: 0, height: 0});

	const	scale = el_scale(element);
	const	size = el_size_scale(element);
	const	box = el_offset_box(element);

	return (
		{
			x: box.left / scale,
			y: box.top / scale,
			width: box.width / size,
			height: box.height / size
		}
	);
}

const	EL_MARGIN_SIDES = ["margin-top", "margin-right", "margin-bottom", "margin-left"];

/*
**	Margins set in lengths, from the typed computed values: getComputedStyle
**	gives used margins, and for some sides of a box that means laying out the
**	whole page first (every frame of a drag, with thousands of objects).
**	Null when a side is a percentage or auto, which do need the layout.
*/

function
	el_typed_margins(element)
{
	if (typeof(element.computedStyleMap) !== "function")
		return (null);

	const	map = element.computedStyleMap();
	const	out = [];

	for (const name of EL_MARGIN_SIDES)
	{
		const	value = map.get(name);

		if (!value || value.unit !== "px")
			return (null);

		out.push(value.value);
	}

	return (out);
}

function
	el_margins(element)
{
	const	view = element && element.ownerDocument
		? element.ownerDocument.defaultView
		: null;

	if (!view)
		return ({top: 0, right: 0, bottom: 0, left: 0});

	const	scale = el_scale(element);
	const	typed = el_typed_margins(element);

	if (typed)
		return ({top: typed[0] / scale, right: typed[1] / scale, bottom: typed[2] / scale, left: typed[3] / scale});

	const	style = view.getComputedStyle(element);

	return (
		{
			top: (parseFloat(style.marginTop) || 0) / scale,
			right: (parseFloat(style.marginRight) || 0) / scale,
			bottom: (parseFloat(style.marginBottom) || 0) / scale,
			left: (parseFloat(style.marginLeft) || 0) / scale
		}
	);
}

function
	el_padding(element)
{
	const	view = (
		element && element.ownerDocument
		? element.ownerDocument.defaultView
		: null
	);

	if (!view)
		return ({top: 0, right: 0, bottom: 0, left: 0});

	const	style = view.getComputedStyle(element);
	const	scale = el_scale(element);

	return (
		{
			top: (parseFloat(style.paddingTop) || 0) / scale,
			right: (parseFloat(style.paddingRight) || 0) / scale,
			bottom: (parseFloat(style.paddingBottom) || 0) / scale,
			left: (parseFloat(style.paddingLeft) || 0) / scale
		}
	);
}

function
	el_box(element)
{
	const	border = el_world(element);
	const	margin = el_margins(element);

	return (
		{
			border: border,
			margin: margin,
			outer: {
				x: border.x - margin.left,
				y: border.y - margin.top,
				width: border.width + margin.left + margin.right,
				height: border.height + margin.top + margin.bottom
			}
		}
	);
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
	let		parent = element.parentElement;

	/* A tile (script.js) is not a parent: its objects are at the root. */

	if (parent && parent.__vu_tile)
		parent = parent.parentElement;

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

	if (typeof(workspace) !== "undefined" && host === workspace.content)
	{
		/* At the root the objects are inside the tiles (script.js). */

		const	out = [];

		for (const tile of host.children)
		{
			if (!tile.__vu_tile)
				continue ;

			for (const node of tile.children)
			{
				if (node !== tile.vu_span && el_is_editable(node))
					out.push(node);
			}
		}

		return (out);
	}

	return (Array.prototype.filter.call(host.children, el_is_editable));
}

function
	el_is_editable(element)
{
	if (!element || element.nodeType !== 1)
		return (false);

	if (
		element.tagName === "SCRIPT" || element.tagName === "STYLE" ||
		element.tagName === "LINK" || element.tagName === "META" ||
		element.tagName === "TITLE" || element.tagName === "HEAD"
	)
		return (false);

	return (true);
}

function
	el_chain(element)
{
	const	chain = [];
	let		node = element;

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
	return (
		Array.prototype.some.call(
			element.childNodes,
			function(node)
			{
				return (node.nodeType === 3 && node.textContent.trim() !== "");
			}
		)
	);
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
	const	over = SETTINGS.margin_inset_overhang;
	const	push = function(band, negative)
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
	{
		push(
			(
				m.top > 0
				? {x: 0, y: -m.top, width: box.width, height: m.top}
				: {x: -over, y: 0, width: box.width + over * 2, height: -m.top}
			),
			m.top < 0
		);
	}

	if (m.bottom)
	{
		push(
			(
				m.bottom > 0
				? {x: 0, y: box.height, width: box.width, height: m.bottom}
				: {x: -over, y: box.height + m.bottom, width: box.width + over * 2, height: -m.bottom}
			),
			m.bottom < 0
		);
	}

	if (m.left)
	{
		push(
			(
				m.left > 0
				? {x: -m.left, y: 0, width: m.left, height: box.height}
				: {x: 0, y: -over, width: -m.left, height: box.height + over * 2}
			),
			m.left < 0
		);
	}

	if (m.right)
	{
		push(
			(
				m.right > 0
				? {x: box.width, y: 0, width: m.right, height: box.height}
				: {x: box.width + m.right, y: -over, width: -m.right, height: box.height + over * 2}
			),
			m.right < 0
		);
	}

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
		bands.push({x: b.x - m.left, y: b.y - m.top, width: b.width + m.left + m.right, height: m.top});

	if (m.bottom)
		bands.push({x: b.x - m.left, y: b.y + b.height, width: b.width + m.left + m.right, height: m.bottom});

	if (m.left)
		bands.push({x: b.x - m.left, y: b.y, width: m.left, height: b.height});

	if (m.right)
		bands.push({x: b.x + b.width, y: b.y, width: m.right, height: b.height});

	return (bands);
}

function
	el_edge_values(element, prefix, suffix)
{
	const	view = element && element.ownerDocument ? element.ownerDocument.defaultView : null;

	if (!view)
		return ({top: 0, right: 0, bottom: 0, left: 0});

	const	style = view.getComputedStyle(element);
	const	scale = el_scale(element) || 1;
	const	read = function(side)
	{
		const	value = parseFloat(style.getPropertyValue(prefix + "-" + side + (suffix || "")));

		return ((value || 0) / scale);
	};

	return (
		{
			top: read("top"), right: read("right"),
			bottom: read("bottom"), left: read("left")
		}
	);
}

function
	el_padding(element)
{
	return (el_edge_values(element, "padding", ""));
}

/*
**	column-gap and row-gap as used ("normal" is 0 in flex and grid alike).
*/

function
	el_gaps(element)
{
	const	view = element && element.ownerDocument ? element.ownerDocument.defaultView : null;

	if (!view)
		return ({column: 0, row: 0});

	const	style = view.getComputedStyle(element);
	const	scale = el_scale(element) || 1;
	const	read = function(name)
	{
		const	value = style.getPropertyValue(name);

		if (!value || value === "normal")
			return (0);

		return ((parseFloat(value) || 0) / scale);
	};

	return ({column: read("column-gap"), row: read("row-gap")});
}

function
	el_borders(element)
{
	const	view = element && element.ownerDocument ? element.ownerDocument.defaultView : null;

	if (!view)
		return ({top: 0, right: 0, bottom: 0, left: 0});

	const	style = view.getComputedStyle(element);
	const	scale = el_scale(element) || 1;
	const	read = function(side)
	{
		const	kind = style.getPropertyValue("border-" + side + "-style");

		if (!kind || kind === "none" || kind === "hidden")
			return (0);

		return (
			(
				parseFloat(
					style.getPropertyValue("border-" + side + "-width")
				) || 0
			) / scale
		);
	};

	return (
		{
			top: read("top"), right: read("right"),
			bottom: read("bottom"), left: read("left")
		}
	);
}

function
	el_inner_local(element)
{
	const	box = el_local(element);
	const	edge = el_borders(element);

	return (
		{
			x: edge.left,
			y: edge.top,
			width: Math.max(0, box.width - edge.left - edge.right),
			height: Math.max(0, box.height - edge.top - edge.bottom)
		}
	);
}

function
	el_padding_ring_local(element)
{
	const	p = el_padding(element);

	if (!p.top && !p.right && !p.bottom && !p.left)
		return (null);

	const	inner = el_inner_local(element);

	if (!inner.width || !inner.height)
		return (null);

	const	across = p.left + p.right;
	const	down = p.top + p.bottom;
	const	fit_x = across > inner.width ? inner.width / across : 1;
	const	fit_y = down > inner.height ? inner.height / down : 1;

	return (
		{
			x: inner.x,
			y: inner.y,
			width: inner.width,
			height: inner.height,
			edge:
			{
				top: p.top * fit_y,
				right: p.right * fit_x,
				bottom: p.bottom * fit_y,
				left: p.left * fit_x
			}
		}
	);
}

function
	el_child_local(parent, child)
{
	const	scale = el_scale(parent) || 1;
	const	box = el_offset_box(child);
	const	size = el_size_scale(child) || 1;
	let		x = 0;
	let		y = 0;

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

	return (
		{
			x: x,
			y: y,
			width: box.width / size,
			height: box.height / size
		}
	);
}

function
	el_gap_children(element)
{
	const	view = element.ownerDocument.defaultView;
	const	out = [];

	for (const child of element.children)
	{
		const	style = view.getComputedStyle(child);

		if (style.display === "none" || style.position === "absolute" || style.position === "fixed")
			continue ;

		const	box = el_child_local(element, child);

		if (!box.width && !box.height)
			continue ;

		const	m = el_margins(child);

		out.push(
			{
				left: box.x - m.left,
				top: box.y - m.top,
				right: box.x + box.width + m.right,
				bottom: box.y + box.height + m.bottom
			}
		);
	}

	return (out);
}

function
	el_gap_rows(boxes)
{
	const	sorted = boxes.slice().sort(
		function(a, b)
		{
			return (a.top - b.top || a.left - b.left);
		}
	);

	const	rows = [];

	for (const box of sorted)
	{
		const	row = rows.length ? rows[rows.length - 1] : null;

		if (row && box.top < row.bottom - 0.5)
		{
			row.items.push(box);
			row.top = Math.min(row.top, box.top);
			row.bottom = Math.max(row.bottom, box.bottom);
			continue ;
		}

		rows.push({top: box.top, bottom: box.bottom, items: [box]});
	}

	for (const row of rows)
		row.items.sort(function(a, b){return (a.left - b.left);});

	return (rows);
}

/*
**	The gaps between the in-flow children of a flex or grid container, in
**	the container's own frame. Each band says which gap sets it: "column"
**	(between items side by side) or "row" (between lines).
**
**	all: also list the places where a gap is 0 (as bands with no width or
**	no height), so a handle can still be put there to open it.
*/

function
	el_gap_bands_local(element, all)
{
	if (
		!element || !element.ownerDocument ||
		!element.ownerDocument.defaultView || !element.children ||
		element.children.length < 2
	)
		return ([]);

	const	view = element.ownerDocument.defaultView;
	const	style = view.getComputedStyle(element);

	if (!/flex|grid/.test(style.display))
		return ([]);

	const	gap = function(name)
	{
		const	value = style.getPropertyValue(name);

		if (!value || value === "normal")
			return (0);

		return ((parseFloat(value) || 0) / (el_scale(element) || 1));
	};

	const	column_gap = gap("column-gap");
	const	row_gap = gap("row-gap");

	if (!all && !column_gap && !row_gap)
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

	const	least = all ? -0.5 : 0.5;

	if (column_gap || all)
	{
		for (const row of rows)
		{
			for (let i = 1; i < row.items.length; i++)
			{
				const	a = row.items[i - 1];
				const	b = row.items[i];
				const	span = b.left - a.right;

				if (span > least)
				{
					bands.push(
						{
							axis: "column",
							x: a.right,
							y: row.top,
							width: Math.max(0, span),
							height: row.bottom - row.top
						}
					);
				}
			}
		}
	}

	if (row_gap || all)
	{
		for (let i = 1; i < rows.length; i++)
		{
			const	span = rows[i].top - rows[i - 1].bottom;

			if (span > least)
			{
				bands.push(
					{
						axis: "row",
						x: content_x,
						y: rows[i - 1].bottom,
						width: content_w,
						height: Math.max(0, span)
					}
				);
			}
		}
	}

	return (bands);
}

function
	el_shell(element)
{
	const	view = (
		element && element.ownerDocument
		? element.ownerDocument.defaultView
		: null
	);

	if (!view)
		return ({x: 0, y: 0});

	if (view.getComputedStyle(element).boxSizing === "border-box")
		return ({x: 0, y: 0});

	const	p = el_padding(element);
	const	b = el_borders(element);

	return (
		{
			x: p.left + p.right + b.left + b.right,
			y: p.top + p.bottom + b.top + b.bottom
		}
	);
}
