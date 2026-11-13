/*
**	Cursors.
**
**	The editor's own pointer art (exported from the design file into
**	assets/cursors and read into cursors_art.js as VU_CURSOR_ART: name ->
**	{svg, x, y, w, h}, x / y being the pivot, the point that touches the
**	mouse) is drawn by dynamic_cursor, with a spring swing for the ones that
**	hang from a tip (arrows, hands, pens) and none for the ones held by
**	their middle (resize, turn, spacing, text, crosshair, zoom).
**
**	The editor keeps asking for cursors the CSS way. Plain keywords
**	(default, text, grab, ...) get their art below; cursors that turn with
**	what they point at (resizing, turning, corner radius, spacing) come from
**	cursor_css(), an inline SVG already turned, as url(...) x y, keyword.
**
**	Without the art (cursors_art.js missing or empty) nothing is replaced:
**	the browser's own cursors are used and cursor_css() gives keywords.
*/

const	CURSOR = {
	swing: "spring",
	step: 5,
	pad: 12,
	started: null,
	suspended: false,
	watching: false,
	cache: new Map()
};

const	CURSOR_KEYWORDS = {
	"default": "default",
	"wait": "loading_extra",
	"progress": "loading",
	"text": "text",
	"vertical-text": ["text", 90],
	"crosshair": "point",
	"cell": "point",
	"zoom-in": "zoom_plus",
	"zoom-out": "zoom_minus",
	"pointer": "hand_pointer",
	"grab": "hand_move",
	"grabbing": "hand_grab",
	"move": "move",
	"all-scroll": "move_omnidirectional",
	"copy": "default_duplicate",
	"alias": "default_duplicate",
	"ns-resize": ["resize", 0],
	"n-resize": ["resize", 0],
	"s-resize": ["resize", 0],
	"row-resize": ["resize", 0],
	"ew-resize": ["resize", 90],
	"e-resize": ["resize", 90],
	"w-resize": ["resize", 90],
	"col-resize": ["resize", 90],
	"nwse-resize": ["resize", -45],
	"nw-resize": ["resize", -45],
	"se-resize": ["resize", -45],
	"nesw-resize": ["resize", 45],
	"ne-resize": ["resize", 45],
	"sw-resize": ["resize", 45]
};

const	CURSOR_STILL = [
	"text", "point", "zoom_plus", "zoom_minus", "resize", "rotate",
	"corner_radius", "gap", "spacer", "loading_extra"
];

/*
**	How each turnable art is drawn, as the screen direction (degrees, 0 to
**	the right, 90 down) that it faces untouched: a cursor turned to face
**	another direction is turned by the difference.
**	  text           the I-beam, upright (90 = along y)
**	  resize         a double arrow, up and down (90 = along y)
**	  rotate         turning, drawn for the top right corner (-45)
**	  corner_radius  corner radius, drawn for the top left corner (-135)
**	  gap            a double arrow across a bar, left and right (0)
**	  spacer         padding / margin: an arrow off a bar, pointing left
**	                 (shown pointing in, from the side to the middle)
*/

const	CURSOR_FACING = {
	text: 90,
	resize: 90,
	rotate: -45,
	corner_radius: -135,
	gap: 0,
	spacer: 180
};

const	CURSOR_FALLBACK = {
	resize: "ns-resize",
	rotate: "crosshair",
	corner_radius: "pointer",
	gap: "ew-resize",
	spacer: "ew-resize",
	default_duplicate: "copy",
	move_duplicate: "copy"
};

/*
**	Thin art (the I-beam) gets a wider white edge, drawn under the fill, or
**	it is lost over dark text and the selection frame.
*/

const	CURSOR_HALO = {text: 2.5};

function
	cursor_art(name)
{
	const	art = (
		typeof(VU_CURSOR_ART) !== "undefined" && VU_CURSOR_ART && VU_CURSOR_ART[name]
		? VU_CURSOR_ART[name]
		: null
	);

	if (!art || !CURSOR_HALO[name] || art.edged)
		return (art);

	art.svg = art.svg.replace(
		/stroke-width="[^"]*"/g,
		'paint-order="stroke" stroke-width="' + CURSOR_HALO[name] + '"'
	);
	art.edged = true;
	return (art);
}

function
	cursor_has_art()
{
	return (typeof(VU_CURSOR_ART) !== "undefined" && !!VU_CURSOR_ART && !!VU_CURSOR_ART["default"]);
}

/*
**	Art that must not swing is marked inside its SVG: cursor_watch sees only
**	the url() on the viewport, and the move arrows come as url()s too.
*/

function
	cursor_mark(svg, swing)
{
	return (swing === false ? svg.replace(/^<svg\b/i, "<svg data-vu-still=\"\"") : svg);
}

function
	cursor_turned(name, angle)
{
	const	art = cursor_art(name);

	if (!art)
		return (null);

	const	turn = ((Math.round((angle || 0) / CURSOR.step) * CURSOR.step) % 360 + 360) % 360;
	const	key = name + "@" + turn;

	if (CURSOR.cache.has(key))
		return (CURSOR.cache.get(key));

	const	swing = CURSOR_STILL.indexOf(name) >= 0 ? false : undefined;
	let		out = null;

	if (!turn)
		out = {src: cursor_mark(art.svg, swing), x: art.x, y: art.y, w: art.w, h: art.h, swing: swing};
	else
	{
		const	pad = CURSOR.pad;
		const	w = art.w + pad * 2;
		const	h = art.h + pad * 2;
		const	inner = art.svg.replace(/^[\s\S]*?<svg[^>]*>/i, "").replace(/<\/svg>\s*$/i, "");

		out = {
			src: cursor_mark(
				"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"" + w + "\" height=\"" + h +
				"\" viewBox=\"" + (-pad) + " " + (-pad) + " " + w + " " + h + "\" fill=\"none\">" +
				"<g transform=\"rotate(" + turn + " " + art.x + " " + art.y + ")\">" + inner + "</g></svg>",
				swing
			),
			x: art.x + pad,
			y: art.y + pad,
			w: w,
			h: h,
			swing: swing
		};
	}

	CURSOR.cache.set(key, out);
	return (out);
}

function
	cursor_css(name, facing, fallback)
{
	const	base = CURSOR_FACING[name];
	const	angle = (facing === undefined || facing === null || base === undefined) ? 0 : facing - base;
	const	turned = CURSOR.started ? cursor_turned(name, angle) : null;
	const	keyword = fallback || CURSOR_FALLBACK[name] || "default";

	if (!turned)
		return (keyword);

	if (!turned.css)
	{
		turned.css = (
			"url(\"data:image/svg+xml;charset=utf-8," +
			encodeURIComponent(turned.src).replace(/'/g, "%27").replace(/\(/g, "%28").replace(/\)/g, "%29") +
			"\") " + turned.x + " " + turned.y + ", " + keyword
		);
	}

	return (turned.css);
}

const	CURSOR_COMPASS = {
	e: 0, se: 45, s: 90, sw: 135, w: 180, nw: -135, n: -90, ne: -45
};

function
	cursor_facing(frame, compass)
{
	return ((frame && frame.angle ? frame.angle : 0) + (CURSOR_COMPASS[compass] || 0));
}

function
	cursor_watch()
{
	/* The cursor is set on the shield (see #shield in style.css). */

	const	node = document.getElementById("shield") || document.getElementById("viewport");

	if (!node || typeof(MutationObserver) === "undefined")
		return ;

	let		shown = node.style.cursor;
	const	sync = function()
	{
		const	still = /^url\(/.test(node.style.cursor || "") && node.style.cursor.indexOf("data-vu-still") >= 0;

		if (node.style.cursor !== shown)
		{
			shown = node.style.cursor;

			if (CURSOR.started && CURSOR.started.update)
				CURSOR.started.update();
		}

		const	now = node.style.getPropertyValue("--cursor-swing") === "off";

		if (still && !now)
			node.style.setProperty("--cursor-swing", "off");
		else if (!still && now)
			node.style.removeProperty("--cursor-swing");
	};

	new MutationObserver(sync).observe(node, {attributes: true, attributeFilter: ["style"]});
	sync();
}

function
	cursor_start()
{
	if (CURSOR.started || !cursor_has_art() || typeof(dynamic_cursor) === "undefined")
		return (null);

	const	cursors = {};

	for (const keyword in CURSOR_KEYWORDS)
	{
		const	pick = CURSOR_KEYWORDS[keyword];
		const	name = Array.isArray(pick) ? pick[0] : pick;
		const	turn = Array.isArray(pick) ? pick[1] : 0;
		const	art = cursor_turned(name, turn);

		if (!art)
			continue ;

		cursors[keyword] = {src: art.src, x: art.x, y: art.y, w: art.w, h: art.h};

		if (art.swing === false)
			cursors[keyword].swing = false;
	}

	CURSOR.started = dynamic_cursor.start(
		{
			cursors: cursors,
			swing: CURSOR.swing,
			fallback: "native"
		}
	);

	if (!CURSOR.watching)
	{
		CURSOR.watching = true;

		if (document.readyState === "loading")
			document.addEventListener("DOMContentLoaded", cursor_watch);
		else
			cursor_watch();

		document.addEventListener("pointermove", cursor_track, true);
		document.addEventListener("pointerover", cursor_media_check, true);
	}

	return (CURSOR.started);
}

function
	cursor_suspend(on)
{
	if (on && CURSOR.started)
	{
		CURSOR.started.stop();
		CURSOR.started = null;
		CURSOR.suspended = true;
	}
	else if (!on && CURSOR.suspended)
	{
		CURSOR.suspended = false;
		cursor_start();
	}
}

const	CURSOR_EDGE = {near: 6, speed: 0.15, wait: 120, timer: 0, x: 0, y: 0, t: 0};

function
	cursor_media_check(event)
{
	const	media = typeof(editor) !== "undefined" && editor.media ? editor.media.dom : null;
	const	target = event.target;
	let		over = !!media && !!target && (media === target || (!!media.contains && media.contains(target)));

	if (!over && media && target && target.tagName === "IFRAME" && media.ownerDocument !== document)
		over = media.ownerDocument.defaultView && media.ownerDocument.defaultView.frameElement === target;

	if (over !== CURSOR.suspended)
		cursor_suspend(over);
}

const	CURSOR_SHAKE = {
	max: 3,				// largest size, times the usual
	turns: 4,			// turns back within `window` ms that make a shake
	window: 700,
	stroke: 24,			// px a stroke has to cover before a turn counts
	speed: 0.9,			// px / ms a stroke has to reach
	grow: 0.0011,		// size gained per px of shaking
	settle: 260,		// ms to shrink by about two thirds once still
	hold: 140,			// ms after the last shake before shrinking starts
	sx: 0, sy: 0,		// stroke so far (signed) along x and y
	turns_at: [],
	energy: 0,
	shaken: 0,
	frame: 0,
	last: 0
};

function
	cursor_shake_move(dx, dy, dt, now)
{
	const	shake = CURSOR_SHAKE;
	const	speed = Math.hypot(dx, dy) / Math.max(1, dt);
	const	turned = function(stroke, d)
	{
		return (stroke !== 0 && d !== 0 && Math.sign(stroke) !== Math.sign(d) && Math.abs(stroke) >= shake.stroke);
	};

	if (turned(shake.sx, dx) || turned(shake.sy, dy))
	{
		if (speed >= shake.speed * 0.5)
			shake.turns_at.push(now);

		if (turned(shake.sx, dx))
			shake.sx = 0;

		if (turned(shake.sy, dy))
			shake.sy = 0;
	}
	else
	{
		if (Math.sign(shake.sx) !== Math.sign(dx) && dx)
			shake.sx = 0;

		if (Math.sign(shake.sy) !== Math.sign(dy) && dy)
			shake.sy = 0;
	}

	shake.sx += dx;
	shake.sy += dy;

	while (shake.turns_at.length && now - shake.turns_at[0] > shake.window)
		shake.turns_at.shift();

	if (shake.turns_at.length >= shake.turns && speed >= shake.speed)
	{
		shake.energy = Math.min(shake.max - 1, shake.energy + Math.hypot(dx, dy) * shake.grow);
		shake.shaken = now;
		cursor_shake_run();
	}
}

function
	cursor_shake_step(now)
{
	const	shake = CURSOR_SHAKE;
	const	dt = shake.last ? Math.min(64, now - shake.last) : 16;

	shake.frame = 0;
	shake.last = now;

	if (performance.now() - shake.shaken > shake.hold)
		shake.energy *= Math.exp(-dt / shake.settle);

	if (shake.energy < 0.005)
		shake.energy = 0;

	if (CURSOR.started && CURSOR.started.set_scale)
		CURSOR.started.set_scale(1 + shake.energy);

	if (shake.energy > 0)
		shake.frame = requestAnimationFrame(cursor_shake_step);
	else
		shake.last = 0;
}

function
	cursor_shake_run()
{
	if (!CURSOR_SHAKE.frame && typeof(requestAnimationFrame) === "function")
		CURSOR_SHAKE.frame = requestAnimationFrame(cursor_shake_step);
}

function
	cursor_track(event)
{
	cursor_media_check(event);

	const	edge = CURSOR_EDGE;
	const	now = event.timeStamp || Date.now();
	const	dt = Math.max(1, now - edge.t);
	const	vx = (event.clientX - edge.x) / dt;
	const	vy = (event.clientY - edge.y) / dt;
	const	w = window.innerWidth;
	const	h = window.innerHeight;
	const	leaving = (
		(event.clientY >= h - edge.near && vy > edge.speed) ||
		(event.clientY <= edge.near && vy < -edge.speed) ||
		(event.clientX >= w - edge.near && vx > edge.speed) ||
		(event.clientX <= edge.near && vx < -edge.speed)
	);

	if (edge.t && event.pointerType !== "touch")
		cursor_shake_move(event.clientX - edge.x, event.clientY - edge.y, dt, performance.now());

	edge.x = event.clientX;
	edge.y = event.clientY;
	edge.t = now;

	if (edge.timer)
	{
		clearTimeout(edge.timer);
		edge.timer = 0;
	}

	if (leaving && CURSOR.started)
	{
		edge.timer = setTimeout(
			function()
			{
				edge.timer = 0;

				if (typeof(PointerEvent) === "function")
					document.dispatchEvent(new PointerEvent("pointerout", {relatedTarget: null}));
			},
			edge.wait
		);
	}
}

cursor_start();
