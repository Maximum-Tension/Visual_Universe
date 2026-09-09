/*
**	Visual Universe -- geometry write tracer.
**	Paste the whole file into the DevTools console of the editor page.
**
**	  VU.watch()      arm the tracer on the current selection
**	  VU.watch(obj)   arm it on a specific object
**	  VU.report()     print everything captured, grouped by keystroke
**	  VU.off()        remove the tracer, restore the object
**
**	Typical run:
**	  1. click the <p> so it is selected
**	  2. VU.watch()
**	  3. press ArrowLeft three or four times
**	  4. VU.report()
*/

(function ()
{
"use strict";

const	NOISE = /trace|VU\.|Object\.set|at new Promise|<anonymous>:[0-9]+:[0-9]+\)$/;

const	VU = {
	object: null,
	log: [],
	mark: "init",
	seq: 0,
	armed: false,
	store: {x: 0, y: 0, width: 0, height: 0},
	hooks: []
};

function
	where()
{
	const	raw = (new Error()).stack || "";
	const	lines = raw.split("\n").slice(1);
	const	out = [];

	for (const line of lines)
	{
		const	name = (line.match(/at\s+([A-Za-z0-9_$.]+)/) || [])[1];

		if (!name || NOISE.test(name))
			continue;

		if (name === "where" || name === "note" || name === "set" ||
			name === "get" || name === "window." || name === "Object.set")
			continue;

		out.push(name);

		if (out.length >= 6)
			break;
	}

	return (out.length ? out.join(" < ") : "(top level / task)");
}

function
	margins()
{
	const	node = VU.object && VU.object.dom;

	if (!node || !node.ownerDocument || !node.ownerDocument.defaultView)
		return ({top: 0, left: 0});

	const	s = node.ownerDocument.defaultView.getComputedStyle(node);

	return ({
		top: parseFloat(s.marginTop) || 0,
		left: parseFloat(s.marginLeft) || 0
	});
}

function
	note(field, from, to)
{
	const	m = margins();
	const	delta = to - from;

	const	tag = field === "y" && m.top && Math.abs(Math.abs(delta) - m.top) < 0.51
		? "  <== equals margin-top (" + m.top + "px)"
		: (field === "x" && m.left &&
			Math.abs(Math.abs(delta) - m.left) < 0.51
			? "  <== equals margin-left (" + m.left + "px)"
			: "");

	VU.log.push({
		seq: VU.seq++,
		mark: VU.mark,
		field: field,
		from: from,
		to: to,
		delta: delta,
		tag: tag,
		via: where()
	});
}

function
	trap(field)
{
	VU.store[field] = VU.object[field];

	Object.defineProperty(VU.object, field, {
		configurable: true,
		enumerable: true,
		get: function () { return (VU.store[field]); },
		set: function (value)
		{
			const	from = VU.store[field];

			VU.store[field] = value;

			if (typeof value === "number" && typeof from === "number" &&
				Math.abs(value - from) > 0.001)
				note(field, from, value);
		}
	});
}

function
	untrap(field)
{
	const	value = VU.store[field];

	delete VU.object[field];
	VU.object[field] = value;
}

/*
**	Label each batch of writes with whatever the user just did, so the
**	report can be read as "one keystroke -> these writes".
*/

function
	stamp(name)
{
	VU.mark = name;
	VU.log.push({seq: VU.seq++, banner: name});
}

function
	wrap(name)
{
	const	fn = window[name];

	if (typeof fn !== "function")
	{
		VU.log.push({seq: VU.seq++, banner: "(absent) " + name});
		return ;
	}

	VU.hooks.push({name: name, fn: fn});

	window[name] = function ()
	{
		const	before = VU.object ? VU.object.y : null;
		const	out = fn.apply(this, arguments);
		const	after = VU.object ? VU.object.y : null;

		if (before !== null && after !== null && before !== after)
			VU.log.push({
				seq: VU.seq++, mark: VU.mark, blame: name,
				from: before, to: after
			});

		return (out);
	};
}

VU.watch = function (object)
{
	if (VU.armed)
		VU.off();

	VU.object = object ||
		(typeof editor !== "undefined" && editor.selection &&
			editor.selection.length ? editor.selection[0] : null);

	if (!VU.object)
	{
		console.log("%cNothing selected. Click the element first.",
			"color:#c8543d");
		return ;
	}

	VU.log = [];
	VU.seq = 0;

	trap("x");
	trap("y");

	for (const name of [
		"layout_resolve", "layout_commit", "layout_absorb", "layout_sync",
		"layout_default_object", "import_pin", "workspace_measure",
		"workspace_bake_object", "workspace_bake_objects", "workspace_bake"
	])
		wrap(name);

	VU.keys = function (event)
	{
		if (/^Arrow/.test(event.key))
			stamp("keydown " + event.key);
	};

	VU.down = function () { stamp("pointerdown"); };
	VU.up = function () { stamp("pointerup"); };

	window.addEventListener("keydown", VU.keys, true);
	window.addEventListener("pointerdown", VU.down, true);
	window.addEventListener("pointerup", VU.up, true);

	VU.armed = true;
	VU.mark = "armed";

	const	m = margins();

	console.log("%cVU tracer armed", "color:#3da06a;font-weight:bold");
	console.log("  object   :", VU.object.type, "#" + VU.object.id,
		VU.object.dom ? VU.object.dom.tagName : "-");
	console.log("  flow     :", !!VU.object.flow);
	console.log("  x, y     :", VU.object.x, VU.object.y);
	console.log("  css      :", VU.object.css
		? JSON.stringify(VU.object.css) : "(none)");
	console.log("  style.top:", VU.object.dom ? VU.object.dom.style.top : "-");
	console.log("  margins  : top " + m.top + "px, left " + m.left + "px");
	console.log("%c  now press ArrowLeft a few times, then run VU.report()",
		"color:#8a8a8a");
};

VU.report = function ()
{
	if (!VU.log.length)
	{
		console.log("nothing captured");
		return ;
	}

	console.log("%cVU trace -- " + VU.log.length + " entries",
		"color:#3d6fd8;font-weight:bold");

	for (const row of VU.log)
	{
		if (row.banner)
		{
			console.log("%c-- " + row.banner,
				"color:#c8543d;font-weight:bold");
			continue;
		}

		if (row.blame)
		{
			console.log("     [" + row.blame + "] net y " +
				row.from + " -> " + row.to);
			continue;
		}

		console.log("   " + row.field + ": " + row.from + " -> " + row.to +
			"   (" + (row.delta > 0 ? "+" : "") + row.delta + ")" + row.tag +
			"\n        via " + row.via);
	}

	const	m = margins();
	const	drift = VU.log.filter(function (r)
	{
		return (r.field === "y" && m.top &&
			Math.abs(Math.abs(r.delta) - m.top) < 0.51);
	});

	if (!drift.length)
	{
		console.log("%cNo write matching margin-top was seen.",
			"color:#3da06a");
		return ;
	}

	console.log("%cCulprit: " + drift.length + " write(s) of exactly " +
		m.top + "px on y", "color:#c8543d;font-weight:bold");

	const	tally = {};

	for (const row of drift)
		tally[row.via] = (tally[row.via] || 0) + 1;

	console.table(Object.keys(tally).map(function (via)
	{
		return ({call_path: via, times: tally[via]});
	}));
};

VU.off = function ()
{
	if (!VU.armed)
		return ;

	untrap("x");
	untrap("y");

	for (const hook of VU.hooks)
		window[hook.name] = hook.fn;

	VU.hooks = [];

	window.removeEventListener("keydown", VU.keys, true);
	window.removeEventListener("pointerdown", VU.down, true);
	window.removeEventListener("pointerup", VU.up, true);

	VU.armed = false;
	console.log("VU tracer removed");
};

/*
**	One-shot snapshot, useful on its own: shows whether the model position,
**	the css block, the inline style and the rendered box agree.
*/

VU.state = function (object)
{
	const	o = object || VU.object ||
		(typeof editor !== "undefined" && editor.selection
			? editor.selection[0] : null);

	if (!o || !o.dom)
	{
		console.log("no object");
		return ;
	}

	const	host = o.parent
		? (typeof workspace_page_host === "function"
			? (workspace_page_host(o.parent) || o.parent.dom)
			: o.parent.dom)
		: workspace.content;

	const	b = o.dom.getBoundingClientRect();
	const	f = host.getBoundingClientRect();
	const	scale = (workspace.baked_zoom || 1);
	const	m = margins();

	console.table([{
		"model x": o.x,
		"model y": o.y,
		"css.left": o.css ? o.css.left : "-",
		"css.top": o.css ? o.css.top : "-",
		"style.left": o.dom.style.left || "-",
		"style.top": o.dom.style.top || "-",
		"rendered x": Math.round((b.left - f.left) / scale * 10) / 10,
		"rendered y": Math.round((b.top - f.top) / scale * 10) / 10,
		"margin top": m.top,
		"margin left": m.left,
		"flow": !!o.flow,
		"position": getComputedStyle(o.dom).position
	}]);
};

window.VU = VU;

console.log("%cVU tracer loaded. Select the <p>, then run VU.watch()",
	"color:#3da06a;font-weight:bold");

})();
