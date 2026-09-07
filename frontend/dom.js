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

function
	el_offset_box(element)
{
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

	if (m.top)
		bands.push({x: -m.left, y: -m.top,
			width: box.width + m.left + m.right, height: m.top});

	if (m.bottom)
		bands.push({x: -m.left, y: box.height,
			width: box.width + m.left + m.right, height: m.bottom});

	if (m.left)
		bands.push({x: -m.left, y: 0, width: m.left, height: box.height});

	if (m.right)
		bands.push({x: box.width, y: 0, width: m.right,
			height: box.height});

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
