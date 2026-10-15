
const	LAYOUT_AXES = [
	{start: "left", end: "right",  size: "width"},
	{start: "top",  end: "bottom", size: "height"}
];

function
	layout_margins(object)
{
	if (!object.dom || typeof(el_margins) !== "function")
		return ({top: 0, right: 0, bottom: 0, left: 0});

	if (object.margin_cached && object.margin_cache)
		return (object.margin_cache);

	return (el_margins(object.dom));
}

function
	layout_unit(value)
{
	const	text = String(value).trim();
	const	match = text.match(/^-?[\d.]+([a-z%]*)$/i);

	return (match ? (match[1] || "px").toLowerCase() : null);
}

function
	layout_scale(element, property, unit, parent_size)
{
	if (unit === "%")
		return (parent_size / 100);

	if (unit === "px" || unit === "")
		return (1);

	if (!element || typeof(css_unit_scale) !== "function")
		return (null);

	return (css_unit_scale(element, property, unit));
}

function
	layout_parse(value, parent_size, element, property)
{
	if (value === undefined || value === null || value === "auto")
		return (null);

	const	text = String(value).trim();
	const	calc = text.match(/^calc\(\s*(-?[\d.]+)%\s*([+-])\s*(-?[\d.]+)px\s*\)$/i);

	if (calc)
	{
		const	percent = parseFloat(calc[1]);
		const	offset = parseFloat(calc[3]) * (calc[2] === "-" ? -1 : 1);

		return (percent / 100 * parent_size + offset);
	}

	const	unit = layout_unit(text);
	const	number = parseFloat(text);

	if (isNaN(number))
		return (null);

	if (unit === null)
		return (null);

	const	scale = layout_scale(element, property, unit, parent_size);

	if (scale === null || scale === undefined)
		return (number);

	return (number * scale);
}

function
	layout_format(template, value, parent_size, element, property)
{
	const	text = (
		template === undefined || template === null
		? ""
		: String(template).trim()
	);
	const	calc = text.match(/^calc\(\s*(-?[\d.]+)%\s*([+-])\s*(-?[\d.]+)px\s*\)$/i);

	if (calc)
	{
		const	percent = parseFloat(calc[1]);
		const	offset = value - percent / 100 * parent_size;
		const	sign = offset < 0 ? "-" : "+";

		return ("calc(" + percent + "% " + sign + " " +
			Math.abs(layout_trim(offset)) + "px)");
	}

	const	unit = layout_unit(text);

	if (unit === null || unit === "px" || unit === "")
		return (layout_trim(value) + "px");

	const	scale = layout_scale(element, property, unit, parent_size);

	if (scale === null || scale === undefined)
		return (layout_trim(value, layout_places() + 2) + unit);

	if (!scale)
		return (unit === "%" ? "0%" : "0" + unit);

	return (layout_trim(value / scale, layout_places() + 2) + unit);
}

function
	layout_places()
{
	if (typeof(workspace) === "undefined" || !workspace.camera)
		return (2);

	const	scale = (workspace.camera.zoom || 1) * (workspace.dpr || 1);

	return (Math.max(2, Math.min(6, Math.ceil(Math.log10(scale)) + 2)));
}

function
	layout_trim(value, places)
{
	const	step = Math.pow(10, places === undefined ? layout_places() : places);

	return (Math.round(value * step) / step);
}

function
	layout_resolve_axis(css, axis, parent_size, fallback, element)
{
	const	start = layout_parse(css[axis.start], parent_size, element, axis.start);
	const	end = layout_parse(css[axis.end], parent_size, element, axis.end);
	const	size = layout_parse(css[axis.size], parent_size, element, axis.size);

	if (size !== null && start !== null)
		return ({position: start, size: size});

	if (size !== null && end !== null)
		return ({position: parent_size - end - size, size: size});

	if (start !== null && end !== null)
		return ({position: start, size: parent_size - start - end});

	if (size !== null)
		return ({position: 0, size: size});

	if (start !== null)
		return ({position: start, size: fallback});

	if (end !== null)
		return ({position: parent_size - end - fallback, size: fallback});

	return ({position: 0, size: fallback});
}

function
	layout_resolve(object, parent_width, parent_height)
{
	if (!object.css)
		return ;

	const	x = layout_resolve_axis(
		object.css, LAYOUT_AXES[0], parent_width, object.width, object.dom
	);

	const	y = layout_resolve_axis(
		object.css, LAYOUT_AXES[1], parent_height, object.height, object.dom
	);

	const	margin = layout_margins(object);

	object.x = x.position + margin.left;
	object.y = y.position + margin.top;
	object.width = Math.max(1, x.size);
	object.height = Math.max(1, y.size);
}

function
	layout_resolve_list(list, parent_width, parent_height)
{
	for (const object of list)
	{
		layout_resolve(object, parent_width, parent_height);

		if (object.children.length)
			layout_resolve_list(object.children, object.width, object.height);
	}
}

function
	layout_commit_axis(css, axis, position, size, parent_size, element)
{
	const	has_start = css[axis.start] !== undefined && css[axis.start] !== null;
	const	has_end = css[axis.end] !== undefined && css[axis.end] !== null;
	const	has_size = css[axis.size] !== undefined && css[axis.size] !== null && css[axis.size] !== "auto";
	const	auto = css.auto && css.auto[axis.start];

	if (auto && !has_start && !has_end)
	{
		if (!has_size)
			css[axis.size] = layout_format(null, size, parent_size, element, axis.size);

		return ;
	}

	if (has_start)
	{
		css[axis.start] = layout_format(
			css[axis.start], position, parent_size, element, axis.start
		);
	}

	if (has_end)
	{
		css[axis.end] = layout_format(
			css[axis.end], parent_size - (position + size), parent_size,
			element, axis.end
		);
	}

	/*
	**	A size that hugs the content (max-content, fit-content, ...) stays
	**	so while the object is the size its content makes it; set to any
	**	other size (a resize), it becomes that size in pixels.
	*/

	const	hugging = has_size && typeof(css[axis.size]) === "string" && /content/.test(css[axis.size]);
	const	measured = hugging && element ? (axis.size === "width" ? element.offsetWidth : element.offsetHeight) : NaN;
	const	keeps = hugging && !(Math.abs(measured - size) > 0.5);

	if (has_size && !keeps)
	{
		css[axis.size] = layout_format(
			hugging ? null : css[axis.size], size, parent_size, element, axis.size
		);
	}

	if (!has_start && !has_end)
	{
		css[axis.start] = layout_format(
			null, position, parent_size, element, axis.start
		);
	}

	if (!has_size && !(has_start && has_end))
	{
		css[axis.size] = layout_format(
			null, size, parent_size, element, axis.size
		);
	}
}

function
	layout_commit(object)
{
	if (!object.css)
		return ;

	const	parent = object.parent;
	const	parent_width = parent ? parent.width : 0;
	const	parent_height = parent ? parent.height : 0;
	const	margin = layout_margins(object);

	layout_commit_axis(
		object.css, LAYOUT_AXES[0],
		object.x - margin.left, object.width, parent_width, object.dom
	);
	layout_commit_axis(
		object.css, LAYOUT_AXES[1],
		object.y - margin.top, object.height, parent_height, object.dom
	);
}

function
	layout_commit_tree(object)
{
	layout_commit(object);

	for (const child of object.children)
		layout_commit_tree(child);
}

function
	layout_default(x, y, width, height)
{
	return (
		{
			left: x + "px",
			top: y + "px",
			width: width + "px",
			height: height + "px"
		}
	);
}

function
	layout_default_object(object)
{
	const	edge = (
		object.dom && typeof(el_margins) === "function"
		? layout_margins(object)
		: {left: 0, top: 0}
	);

	return (
		layout_default(
			object.x - edge.left, object.y - edge.top,
			object.width, object.height
		)
	);
}

function
	layout_declarations(object)
{
	const	rules = {position: "absolute"};

	if (!object.css)
		return ("");

	for (const key of ["left", "top", "right", "bottom", "width", "height"])
		if (object.css[key] !== undefined && object.css[key] !== null)
			rules[key] = object.css[key];

	if (object.rotation || object.flip_x || object.flip_y)
		rules.transform = workspace_spin(object);

	/*
	**	A pivot moved off the middle: transform-origin, and the translate that
	**	keeps the object where it is drawn.
	*/

	const	pivot = typeof(workspace_pivot_css) === "function" ? workspace_pivot_css(object, 1) : null;

	if (pivot)
	{
		rules["transform-origin"] = pivot.origin;

		if (rules.transform && pivot.shift)
			rules.transform = pivot.shift + " " + rules.transform;
	}

	if (object.color)
		rules.background = object.color;

	if (object.font_size !== undefined)
		rules["font-size"] = object.font_size + "px";

	if (object.radius)
		rules["border-radius"] = object.radius + "px";

	if (object.style)
	{
		for (const key in object.style)
		{
			rules[
				key.replace(
					/[A-Z]/g,
					function(c)
					{
						return ("-" + c.toLowerCase());
					}
				)
			] = object.style[key];
		}
	}

	const	parts = [];

	for (const key in rules)
		parts.push(key + ": " + rules[key]);

	return (parts.join("; "));
}

function
	layout_export_node(object, depth)
{
	const	pad = new Array(depth + 1).join("  ");
	const	style = layout_declarations(object);

	if (object.imported && object.dom && object.dom.cloneNode)
	{
		const	clone = object.dom.cloneNode(true);

		clone.classList.remove("obj");
		clone.classList.remove("obj_placed");
		clone.classList.remove("obj_" + object.type);

		if (object.flow)
			return (pad + clone.outerHTML);

		for (const key of LAYOUT_GEOMETRY)
			clone.style.removeProperty(key);

		const	own = clone.getAttribute("style") || "";

		clone.setAttribute("style", style + (own ? "; " + own : ""));
		return (pad + clone.outerHTML);
	}

	if (object.type === "image")
		return (pad + '<img src="' + (object.src || "") + '" style="' + style + '">');

	if (object.type === "video")
		return (pad + '<video src="' + (object.src || "") + '" style="' + style + '"></video>');

	const	tag = object.type === "text" ? "p" : "div";

	if (object.type === "text")
		return (pad + "<" + tag + ' style="' + style + '">' + object.dom.innerHTML + "</" + tag + ">");

	const	inner = [];

	for (const child of object.children)
		inner.push(layout_export_node(child, depth + 1));

	if (!inner.length)
		return (pad + "<div style=\"" + style + "\"></div>");

	return (pad + '<div style="' + style + '">\n' + inner.join("\n") + "\n" + pad + "</div>");
}

function
	layout_export(object)
{
	if (object.type !== "page")
		return (layout_export_node(object, 0));

	const	inner = [];

	for (const child of object.children)
		inner.push(layout_export_node(child, 3));

	return (
		'<!DOCTYPE html>\n<html>\n<head>\n  <meta charset="utf-8">\n' +
		'  <style>html,body{margin:0;padding:0;width:100%;height:100%;}</style>\n' +
		"</head>\n<body>\n" + inner.join("\n") + "\n</body>\n</html>"
	);
}

const	LAYOUT_MODES = ["start", "end", "stretch", "center", "scale"];

function
	layout_axis_of(name)
{
	return (name === "y" ? LAYOUT_AXES[1] : LAYOUT_AXES[0]);
}

function
	layout_mode(object, name)
{
	const	axis = layout_axis_of(name);
	const	css = object.css || {};
	const	start = css[axis.start];
	const	end = css[axis.end];
	const	size = css[axis.size];
	const	pct = function(value)
	{
		return (typeof(value) === "string" && value.slice(-1) === "%");
	};
	const	calc = function(value)
	{
		return (typeof(value) === "string" && value.indexOf("calc(") === 0);
	};

	if (start !== undefined && end !== undefined && (size === undefined || size === "auto"))
		return ("stretch");

	if (calc(start))
		return ("center");

	if (pct(start) || pct(size))
		return ("scale");

	if (end !== undefined && start === undefined)
		return ("end");

	return ("start");
}

function
	layout_set_mode(object, name, mode)
{
	if (!object.css || LAYOUT_MODES.indexOf(mode) < 0)
		return ;

	const	axis = layout_axis_of(name);
	const	parent = object.parent;
	const	parent_size = parent ? (name === "y" ? parent.height : parent.width) : 0;
	const	position = name === "y" ? object.y : object.x;
	const	size = name === "y" ? object.height : object.width;
	const	trailing = parent_size - (position + size);

	delete object.css[axis.start];
	delete object.css[axis.end];
	delete object.css[axis.size];

	if (mode === "start")
	{
		object.css[axis.start] = position + "px";
		object.css[axis.size] = size + "px";
	}
	else if (mode === "end")
	{
		object.css[axis.end] = trailing + "px";
		object.css[axis.size] = size + "px";
	}
	else if (mode === "stretch")
	{
		object.css[axis.start] = position + "px";
		object.css[axis.end] = trailing + "px";
	}
	else if (mode === "center")
	{
		const	offset = position - parent_size / 2;
		const	sign = offset < 0 ? "-" : "+";

		object.css[axis.start] = "calc(50% " + sign + " " + Math.abs(Math.round(offset * 100) / 100) + "px)";
		object.css[axis.size] = size + "px";
	}
	else
	{
		object.css[axis.start] = parent_size ? (Math.round(position / parent_size * 10000) / 100) + "%" : "0%";
		object.css[axis.size] = parent_size ? (Math.round(size / parent_size * 10000) / 100) + "%" : size + "px";
	}
}

const	LAYOUT_GEOMETRY = [
	"left", "top", "right", "bottom", "width", "height",
	"position", "z-index", "font-size", "transform", "transform-origin",
	"border-radius"
];

function
	layout_adopt_axis(css, axis, style)
{
	const	dom_start = style.getPropertyValue(axis.start).trim();
	const	dom_end = style.getPropertyValue(axis.end).trim();
	const	dom_size = style.getPropertyValue(axis.size).trim();
	const	live = function(value)
	{
		return (value !== "" && value !== "auto" ? value : null);
	};

	const	start = live(dom_start);
	const	end = live(dom_end);
	const	size = live(dom_size);

	if (start !== null)
		css[axis.start] = dom_start;
	else
		delete css[axis.start];

	if (end !== null)
		css[axis.end] = dom_end;
	else
		delete css[axis.end];

	if (dom_size === "auto")
		delete css[axis.size];
	else if (size !== null)
		css[axis.size] = dom_size;

	if (!css.auto)
		css.auto = {};

	css.auto[axis.start] = start === null && end === null;
}

function
	layout_absorb(object)
{
	if (!object.dom || !object.dom.style)
		return (false);

	if (object.flow)
		return (false);

	const	style = object.dom.style;
	const	live = el_local(object.dom);

	if (!object.css)
		object.css = {};

	layout_adopt_axis(object.css, LAYOUT_AXES[0], style);
	layout_adopt_axis(object.css, LAYOUT_AXES[1], style);
	object.x = live.x;
	object.y = live.y;
	object.width = Math.max(1, live.width);
	object.height = Math.max(1, live.height);
	layout_commit(object);

	if (object.imported)
		return (true);

	if (!object.style)
		object.style = {};

	for (const rule of String(style.cssText).split(";"))
	{
		const	split = rule.indexOf(":");

		if (split < 0)
			continue ;

		const	key = rule.slice(0, split).trim();
		const	value = rule.slice(split + 1).trim();

		if (!key || LAYOUT_GEOMETRY.indexOf(key) >= 0)
			continue ;

		object.style[key] = value;
	}

	return (true);
}

function
	layout_watch(object)
{
	if (!window.MutationObserver || object.watcher)
		return ;

	object.watcher = new MutationObserver(
		function()
		{
			object.margin_cached = false;

			if (workspace.painting)
				return ;

			if (typeof(editor) !== "undefined" && editor.mode !== "idle")
				return ;

			if (!layout_absorb(object))
				return ;

			workspace_bake_subtree(object);
			workspace_update();
		}
	);
	object.watcher.observe(
		object.dom,
		{
			attributes: true,
			attributeFilter: ["style", "class"]
		}
	);

	if (window.ResizeObserver && !object.sizer)
	{
		object.sizer = layout_sizer_for(object);
		object.sizer.observe(object.dom);
	}
}

/*
**	One ResizeObserver for every object. The browser checks each observer
**	instance on every frame, so thousands of them (one per object) cost
**	time even when nothing changes; a single shared one does not. Each
**	object still gets a handle with observe, unobserve and disconnect.
*/

const	LAYOUT_SIZER = {
	observer: null,
	targets: new Map()
};

function
	layout_sizer_fire(entries)
{
	if (workspace.painting)
		return ;

	if (typeof(editor) !== "undefined" && editor.mode !== "idle")
		return ;

	let	changed = false;

	for (const entry of entries)
	{
		const	object = LAYOUT_SIZER.targets.get(entry.target);

		if (object && object.dom === entry.target && layout_sync(object))
			changed = true;
	}

	if (changed)
		workspace_update();
}

function
	layout_sizer_for(object)
{
	if (!LAYOUT_SIZER.observer)
		LAYOUT_SIZER.observer = new ResizeObserver(layout_sizer_fire);

	const	observer = LAYOUT_SIZER.observer;
	const	nodes = new Set();

	return (
		{
			observe: function(node)
			{
				nodes.add(node);
				LAYOUT_SIZER.targets.set(node, object);
				observer.observe(node);
			},
			unobserve: function(node)
			{
				nodes.delete(node);
				LAYOUT_SIZER.targets.delete(node);
				observer.unobserve(node);
			},
			disconnect: function()
			{
				for (const node of nodes)
				{
					LAYOUT_SIZER.targets.delete(node);
					observer.unobserve(node);
				}

				nodes.clear();
			}
		}
	);
}

function
	layout_sync(object)
{
	if (!object.dom || !object.dom.ownerDocument || object.flow)
		return (false);

	if (!object.dom.isConnected)
		return (false);

	const	live = el_local(object.dom);

	if (!live.width && !live.height)
		return (false);

	const	bake = object.dom.__bake;
	const	base = (
		bake
		? {x: bake.left, y: bake.top, width: bake.width, height: bake.height}
		: object
	);

	const	off_x = Math.abs(live.x - base.x) >= 0.5;
	const	off_y = Math.abs(live.y - base.y) >= 0.5;
	const	off_w = Math.abs(live.width - base.width) >= 0.5;
	const	off_h = Math.abs(live.height - base.height) >= 0.5;

	if (!off_x && !off_y && !off_w && !off_h)
		return (false);

	/*
	**	A turned box that only changed size (its content grew or shrank)
	**	keeps its turned corner in place (editor_settle).
	*/

	if (
		object.rotation && !off_x && !off_y &&
		typeof(editor_settle) === "function" && editor_settle(object)
	)
	{
		if (typeof(editor_notify) === "function")
			editor_notify();

		return (true);
	}

	if (off_x)
		object.x = live.x;

	if (off_y)
		object.y = live.y;

	if (off_w)
		object.width = live.width;

	if (off_h)
		object.height = live.height;

	layout_commit(object);

	/*
	**	Baked again, so that what finds objects under the pointer (the
	**	spatial index) knows its new size too.
	*/

	if (typeof(workspace_bake_subtree) === "function")
		workspace_bake_subtree(object);

	if (typeof(editor_notify) === "function")
		editor_notify();

	return (true);
}

function
	layout_poll()
{
	if (!SETTINGS.watch_inspector)
		return ;

	if (workspace.painting)
		return ;

	if (typeof(editor) === "undefined" || editor.mode !== "idle")
		return ;

	const	seen = [];

	for (const object of editor.selection)
		seen.push(object);

	if (editor.hover && seen.indexOf(editor.hover) < 0)
		seen.push(editor.hover);

	let	changed = false;

	for (const object of seen)
		if (layout_sync(object))
			changed = true;

	if (changed)
		workspace_update();
}

if (typeof(window) !== "undefined")
	window.setInterval(layout_poll, 250);
