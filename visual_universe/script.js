
const	SETTINGS = {
	smooth_on_zoom: true,
	freeze_pages: true,
	hold_to_activate: 1000,
	paste_html_as_page: false,
	zoom_speed: 0.002,
	history_limit: 200,
	shift_diagonal: true,	// Shift + drag also holds a move to the diagonals, not only across / down
	watch_inspector: true,
	pixel_grid: true,
	pixel_grid_min_cell: 8,
	pixel_grid_full_cell: 48,	// px a pixel is on screen when its grid reaches full strength
	pixel_grid_color: "255, 255, 255",
	pixel_grid_alpha: 0.16,
	pixel_grid_adaptive: true,
	pixel_grid_adaptive_alpha: 0.4,
	text_follow_margin: 48,
	text_view_lines: 5,
	fit_padding: 64,
	fit_zoom_max: 1,
	simplify_while_interacting: true,
	cull_offscreen: true,
	cull_margin: 1400,
	cull_bake_budget: 24,
	cull_bake_budget_live: 16,
	cull_grace: 3,
	cull_show_budget: 64,
	cull_hide_budget: 600,
	cull_tick: 16,
	cull_live_ms: 120,
	radius_inset: 14,
	radius_size: 4,
	space_unit: 2.2,
	space_grab: 7,
	space_offset: 7,
	space_room: 32,
	space_slack: 0.5,
	space_reveal: 46,
	zoom_glide: 0.22,
	pan_glide: 0.25,
	pan_glide_hold: 180,
	zoom_glide_hold: 180,
	margin_inset_overhang: 1,
	space_label_gap: 10,
	space_clash: 26,
	space_keep: 26,
	space_gap: 3,
	space_show_reach: 60,
	space_ease: 0.2,
	space_snap: 10,
	space_snap_screen: 8,
	space_reveal_bare: 20,
	radius_label_gap: 14,
	interact_release: 140,
	snap_distance: 6,
	drag_threshold: 3,
	handle_size: 8,
	edge_grab: 6,
	spatial_cell_size: 256,
	snap_view_margin: 200,
	place_gap: 32,
	media_escape_hold: 1000
};

const	workspace = {
	dom: DOM.GET.ID("workspace"),
	content: DOM.GET.ID("content"),
	pixels: DOM.GET.ID("pixels"),
	grid: DOM.GET.ID("grid"),
	viewport: DOM.GET.ID("viewport"),
	shield: null,
	open: false,
	camera: {
		x: 0,
		y: 0,
		zoom: 1
	},
	zoom_min: 0.02,
	zoom_max: 256,
	is_panning: false,
	pan_pointer_id: null,
	pan_start_x: 0,
	pan_start_y: 0,
	camera_start_x: 0,
	camera_start_y: 0,
	scroll_speed: 0.4,
	dpr: 1,
	baked_zoom: 1,
	zoom_goal: null,
	zoom_glide: 0,
	pan_goal: null,
	pan_glide: 0,
	bake_timer: null,
	bake_delay: 120,
	pixels_image: "",
	painting: false,
	interacting: false,
	interact_timer: null,
	cull_timer: null,
	raster_live: false,
	cull_queue: [],
	work_queue: [],
	cull_shown: new Set(),
	cull_dirty: false,
	tree_version: 0,
	cull_zoom: 0,
	cull_x: 0,
	cull_y: 0,
	show_budget: 0,
	bake_budget: 0,
	space: false,
	space_held: false,
	next_id: 1,
	objects: [],
	batch_fragments: null
};

function
	workspace_snap(value)
{
	return (Math.round(value * workspace.dpr) / workspace.dpr);
}

function
	workspace_whole(value, drift, axis)
{
	const	whole = Math.round(value);

	drift[axis] = value - whole;

	return (whole);
}

const	WORKSPACE_EPSILON = 1E-6;

function
	workspace_whole_value(value)
{
	const	whole = Math.round(value);

	return (Math.abs(value - whole) < WORKSPACE_EPSILON ? whole : null);
}

function
	workspace_same(a, b)
{
	return (Math.abs(a - b) < WORKSPACE_EPSILON);
}

function
	workspace_round_whole(value)
{
	const	whole = workspace_whole_value(value);

	return (whole === null ? value : whole);
}

function
	workspace_snap_bake(value)
{
	const	whole = workspace_whole_value(value);

	if (whole !== null)
		return (whole);

	if (!workspace_smoothing())
		return (value);

	const	baked = workspace.baked_zoom || 1;
	const	scale = (workspace.camera.zoom || baked) / baked * (workspace.dpr || 1);

	if (!(scale > 0))
		return (workspace_snap(value));

	workspace.snap_used = true;

	return (Math.round(value * scale) / scale);
}

function
	workspace_zoom_percent()
{
	return (workspace.camera.zoom * (workspace.dpr || 1) * 100);
}

function
	workspace_zoom_clamp(zoom)
{
	return (Math.max(workspace.zoom_min, Math.min(zoom, workspace.zoom_max)));
}

function
	workspace_zoom_set(zoom)
{
	workspace.camera.zoom = workspace_zoom_clamp(zoom);
	return (workspace.camera.zoom);
}

function
	workspace_zoom_snap()
{
	const	dpr = workspace.dpr || 1;
	const	device = workspace.camera.zoom * dpr;

	if (device >= 1)
		workspace_zoom_set(Math.max(1, Math.round(device)) / dpr);
	else
		workspace_zoom_set(1 / (Math.max(2, Math.round(1 / device)) * dpr));

	workspace_update();
	workspace_bake_schedule();
	return (workspace.camera.zoom);
}

function
	workspace_dpr_watch()
{
	workspace.dpr = window.devicePixelRatio || 1;

	if (window.matchMedia)
	{
		window.matchMedia("(resolution: " + workspace.dpr + "dppx)").addEventListener(
			"change",
			function()
			{
				workspace_dpr_watch();

				if (workspace_smoothing())
					workspace_bake(workspace.camera.zoom);
				else
					workspace_update();
			},
			{once: true}
		);
	}
}

function
	workspace_grid_step(zoom, min_cell)
{
	let	step = 1;

	while (step * zoom < min_cell)
	{
		const	lead = step / Math.pow(10, Math.floor(Math.log10(step)));

		if (lead < 1.5)
			step *= 2;
		else if (lead < 3.5)
			step *= 2.5;
		else
			step *= 2;
	}

	while (step * zoom > min_cell * 8 && step > 1)
	{
		const	lead = step / Math.pow(10, Math.floor(Math.log10(step)));

		if (lead > 4.5)
			step /= 2.5;
		else
			step /= 2;
	}

	return (step);
}

const	PAGE_STYLE =
	"html,body{width:100%;height:100%;margin:0;padding:0}#viewport{width:100%" +
	";height:100%;overflow:hidden;position:relative;background-color:#161616;" +
	"touch-action:none;overscroll-behavior:none}#viewport.is_panning,#viewport" +
	".is_panning *{cursor:grabbing}#workspace{width:100%;height:100%;position:" +
	"relative;overflow:hidden;background-size:20px 20px;background-image:" +
	"radial-gradient(#474747 1px,transparent 1px)}#workspace > *{position:absolute" +
	"}#content{position:absolute;left:0;top:0;width:0;height:0;transform-origin:" +
	"0 0;will-change:transform}#pixels{position:absolute;left:0;top:0;width:100%;" +
	"height:100%;display:none;pointer-events:none}#workspace iframe{border:none;contain" +
	":paint;overflow:hidden;background:#fff;will-change:transform;pointer-events:none}" +
	"#workspace p,#workspace span,#workspace a,#workspace h1,#workspace h2,#workspace h3,#workspace h4" +
	",#workspace h5,#workspace h6{word-break:break-word;white-space:pre-wrap;pointer-events:none}" +
	"#workspace p.is_editing,#workspace span.is_editing,#workspace a.is_editing,#workspace h1.is_editing," +
	"#workspace h2.is_editing,#workspace h3.is_editing,#workspace h4.is_editing,#workspace h5.is_editing," +
	"#workspace h6.is_editing{cursor:text;outline:none;caret-color:#089BF7;user-select:text;pointer" +
	"-events:auto;-webkit-user-select:text}::selection{background:#089BF747}#workspace img,#workspace " +
	"video{display:block;object-fit:fill;image-rendering:pixelated}#workspace video{pointer-events:auto" +
	"}#workspace audio{display:block;pointer-events:auto}";

const	FREEZE_STYLE =
	"*,*::before,*::after{animation-play-state:paused !important;" +
	"transition:none !important;}";

function
	workspace_page_freeze(page, frozen)
{
	if (!page || page.type !== "page" || page.live)
		return (false);

	let	doc = null;

	try
	{
		doc = page.dom.contentDocument;
	}
	catch (error)
	{
		doc = null;
	}

	if (doc && !doc.documentElement)
		doc = null;

	let	tag = doc ? doc.getElementById("editor_freeze") : null;

	if (page.frozen === frozen && (!doc || !!tag === frozen))
		return (false);

	page.frozen = frozen;

	if (doc)
	{

		if (frozen && !tag)
		{
			tag = doc.createElement("style");
			tag.id = "editor_freeze";
			tag.textContent = FREEZE_STYLE;

			const	host = doc.head || doc.documentElement;

			if (host)
				host.appendChild(tag);
		}
		else if (!frozen && tag)
			tag.parentNode.removeChild(tag);

		const	media = doc.querySelectorAll("video,audio");

		for (const element of media)
		{
			if (frozen && !element.paused)
			{
				element.__resume = true;
				element.pause();
			}
			else if (!frozen && element.__resume)
			{
				element.__resume = false;
				element.play().catch(function(){});
			}
		}
	}

	page.dom.style.willChange = frozen ? "auto" : "transform";
	return (true);
}

function
	workspace_pages_freeze(awake)
{
	if (!SETTINGS.freeze_pages)
		return ;

	/*
	**	Runs on every redraw, so the pages are found by walking the whole tree
	**	only when the tree changed since the last walk.
	*/

	if (workspace.pages_version !== workspace.tree_version || !workspace.pages_list)
	{
		const	pages = [];

		workspace_walk(
			workspace.objects,
			function(object)
			{
				if (object.type === "page")
					pages.push(object);
			}
		);

		workspace.pages_list = pages;
		workspace.pages_version = workspace.tree_version;
	}

	for (const object of workspace.pages_list)
		workspace_page_freeze(object, awake.indexOf(object) < 0);
}

const	PAGE_DOCUMENT = (
	"<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
	"<style id=\"editor_style\">" + PAGE_STYLE + "</style></head><body></body></html>"
);

function
	workspace_page_host(object)
{
	if (object.src)
		return (null);

	let	doc = null;

	try
	{
		doc = object.dom.contentDocument;
	}
	catch (error)
	{
		return (null);
	}

	if (!doc)
		return (null);

	if (object.host && object.host === doc.body)
		return (object.host);

	if (object.written && doc.body)
	{
		object.host = doc.body;
		object.doc = doc;

		return (object.host);
	}

	if (!object.written)
	{
		try
		{
			doc.open();
			doc.write(PAGE_DOCUMENT);
			doc.close();
		}
		catch (error)
		{
			return (null);
		}

		object.written = true;
	}

	object.host = doc.body;
	object.doc = doc;
	return (object.host || null);
}

/* Makes the page a document of its own from HTML (a pasted page). */

function
	workspace_page_write(page, html, base)
{
	if (!page || page.type !== "page")
		return (false);

	page.src = null;
	page.html = html;
	page.base = base || null;
	page.dom.removeAttribute("src");
	page.host = null;
	page.doc = null;

	const	doc = page.dom.contentDocument;

	if (!doc)
		return (false);

	const	head = (
		(base ? '<base href="' + base + '">' : "") +
		"<style id=\"editor_style\">.is_editing{outline:none;cursor:text;" +
		"caret-color:#0d66ff;}</style>"
	);

	doc.open();

	if (/<head[^>]*>/i.test(html))
		doc.write(html.replace(/<head([^>]*)>/i, "<head$1>" + head));
	else
		doc.write("<head>" + head + "</head>" + html);

	doc.close();
	page.host = doc.body;
	page.doc = doc;
	page.written = true;
	return (true);
}

function
	workspace_node_create(object)
{
	let	node = null;

	if (object.type === "page")
	{
		node = document.createElement("iframe");
		node.setAttribute("frameborder", "0");
		node.setAttribute("scrolling", "auto");
	}
	else if (object.type === "text")
		node = document.createElement("p");
	else if (object.type === "image")
		node = document.createElement("img");
	else if (object.type === "svg")
		node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	else if (object.type === "video")
	{
		node = document.createElement("video");
		node.playsInline = true;
	}
	else if (object.type === "audio")
	{
		node = document.createElement("audio");
		node.controls = true;
		node.preload = "metadata";
	}
	else if (object.type === "pdf")
	{
		node = document.createElement("iframe");
		node.setAttribute("frameborder", "0");
		node.setAttribute("scrolling", "auto");
	}
	else
		node = document.createElement("div");

	node.style.position = "absolute";
	return (node);
}

/*
**	Placed objects are positioned from their parent's box, so the parent
**	has to be what positions them. Objects made here are; one laid out by
**	its own parent (a flex child, say) usually is not, and an object put
**	inside it would be placed from further up. Such a parent is made
**	relative (which leaves where its layout puts it unchanged) as soon as
**	it holds a placed object.
*/

function
	workspace_frame_children(object)
{
	const	node = object.dom;

	if (!node || !node.style || node.style.position || object.type === "page")
		return ;

	let		placed = false;

	for (const child of object.children)
	{
		if (!child.flow)
		{
			placed = true;
			break ;
		}
	}

	if (!placed)
		return ;

	const	view = node.ownerDocument && node.ownerDocument.defaultView;
	const	style = view ? view.getComputedStyle(node) : null;

	if (style && style.position === "static")
		node.style.position = "relative";
}

function
	workspace_host_of(parent)
{
	if (!parent)
		return (workspace.content);

	if (parent.type === "page")
		return (workspace_page_host(parent));

	return (parent.dom);
}

const	SPATIAL = {
	levels: new Map()
};

/*
**	Tiles.
**
**	The objects at the root do not sit in #content side by side but in runs
**	of about TILES.cap, each run in a tile: an empty box at the canvas origin
**	(so every left, top, right, bottom and % of its objects means what it
**	meant in #content). Chrome does much of its work per parent: with ten
**	thousand children in one parent, changing one of them laid out all of
**	them again, painted all of them again, and every frame of the camera
**	went over all of them. In tiles that is one tile's worth.
**
**	A tile is a stacking context, which is what lets Chrome keep its paint
**	(see #workspace in style.css), so the tiles follow the order of the
**	objects: everything in a tile is above everything in the tiles before
**	it. workspace_tile_put keeps that when an object comes in; a full bake
**	checks it and moves what has been reordered (workspace_tiles_order).
**	Stacking contexts also keep a blend mode from reaching what is under
**	another tile, so with a blend mode on a root object the tiles stop
**	being ones (vu_flat: slower to paint, same picture).
**
**	The first child of a tile is its span, an empty box around the tile's
**	shown objects. It is what puts the tile "in view" for Chrome, which only
**	keeps the paint of a stacking context whose own boxes are; and being
**	painted first (a see-through outline), it starts the tile's piece of the
**	canvas layer at the full size, so the objects are added to it instead of
**	starting pieces of their own.
*/

const	TILES = {cap: 64, grain: 64, dirty: [], crowded: false, flat: false, forced: false};

function
	workspace_tile_is(node)
{
	return (!!node && node.__vu_tile === true);
}

function
	workspace_tile_make(before)
{
	const	tile = document.createElement("div");
	const	span = document.createElement("i");

	tile.className = "vu_tile";
	tile.__vu_tile = true;
	tile.vu_count = 0;
	tile.vu_span = span;
	tile.vu_box = null;
	span.className = "vu_span";
	span.style.display = "none";
	tile.appendChild(span);
	workspace.content.insertBefore(tile, before || workspace_tile_end());
	return (tile);
}

/*
**	What a new last tile goes in front of: whatever follows the tiles in
**	#content (the layer of a fast drag), or nothing.
*/

function
	workspace_tile_end()
{
	let	node = workspace.content.lastElementChild;
	let	after = null;

	while (node && !workspace_tile_is(node) && node !== workspace.backdrop)
	{
		after = node;
		node = node.previousElementSibling;
	}

	return (after);
}

function
	workspace_tile_last()
{
	let	node = workspace.content.lastElementChild;

	while (node && !workspace_tile_is(node))
		node = node.previousElementSibling;

	return (node);
}

function
	workspace_tile_dirty(tile)
{
	if (!tile || tile.vu_dirty)
		return ;

	tile.vu_dirty = true;
	TILES.dirty.push(tile);
}

/*
**	Moving a node that is in the document: moveBefore, where the browser has
**	it, keeps what a frame or a video holds (insertBefore loads it anew).
*/

function
	workspace_tile_move(tile, node, before)
{
	if (node.isConnected && typeof(tile.moveBefore) === "function")
	{
		try
		{
			tile.moveBefore(node, before || null);
			return ;
		}
		catch (error) {}
	}

	tile.insertBefore(node, before || null);
}

function
	workspace_tile_frames(node)
{
	if (/^(IFRAME|VIDEO|AUDIO|OBJECT|EMBED)$/.test(node.tagName))
		return (true);

	return (!!node.querySelector && !!node.querySelector("iframe,video,audio,object,embed"));
}

/*
**	Puts a root object's node into the tile its place in workspace.objects
**	asks for: next to the object before it (in a new tile, when that one is
**	full and this is the last object), or before the one after it.
*/

function
	workspace_tile_put(object, index)
{
	const	list = workspace.objects;
	const	node = object.dom;
	let		prev = null;
	let		next = null;

	for (let i = index - 1; i >= 0; i--)
	{
		if (list[i].dom && workspace_tile_is(list[i].dom.parentNode))
		{
			prev = list[i];
			break ;
		}
	}

	if (!prev)
	{
		for (let i = index + 1; i < list.length; i++)
		{
			if (list[i].dom && workspace_tile_is(list[i].dom.parentNode))
			{
				next = list[i];
				break ;
			}
		}
	}

	let	tile = null;

	if (prev)
	{
		tile = prev.dom.parentNode;

		if (index === list.length - 1 && tile.vu_count >= TILES.cap && tile === workspace_tile_last())
		{
			tile = workspace_tile_make(null);
			tile.appendChild(node);
		}
		else
			tile.insertBefore(node, prev.dom.nextSibling);
	}
	else if (next)
	{
		tile = next.dom.parentNode;
		tile.insertBefore(node, next.dom);
	}
	else
	{
		tile = workspace_tile_last() || workspace_tile_make(null);
		tile.appendChild(node);
	}

	tile.vu_count++;
	workspace_tile_dirty(tile);

	if (tile.vu_count > TILES.cap * 2)
		TILES.crowded = true;
}

/*
**	The nodes made in a batch (workspace_batch_start), all after everything
**	there is: the last tile is filled up and new ones are made for the rest.
*/

function
	workspace_tiles_absorb(fragment)
{
	let	tile = workspace_tile_last();

	while (fragment.firstChild)
	{
		if (!tile || tile.vu_count >= TILES.cap)
			tile = workspace_tile_make(null);

		const	part = document.createDocumentFragment();
		let		room = TILES.cap - tile.vu_count;

		while (room-- > 0 && fragment.firstChild)
		{
			part.appendChild(fragment.firstChild);
			tile.vu_count++;
		}

		tile.appendChild(part);
		workspace_tile_dirty(tile);
	}
}

/*
**	A root object's node is leaving the document.
*/

function
	workspace_tile_left(tile)
{
	if (!workspace_tile_is(tile))
		return ;

	tile.vu_count = Math.max(0, tile.vu_count - 1);
	workspace_tile_dirty(tile);

	if (!tile.vu_count && tile.children.length <= 1 && tile.parentNode)
	{
		tile.parentNode.removeChild(tile);
		tile.vu_gone = true;
	}
}

/*
**	Tiles in the order of the objects (see above). The objects are walked
**	in their order; those whose tile comes before the tile of an object
**	under them are out of place. The fewest that have to move are the ones
**	outside the longest run that is in order, and each goes next to the
**	object before it. Tiles that grew too large are cut into runs of
**	TILES.cap, empty ones are taken away.
*/

function
	workspace_tiles_order()
{
	const	tiles = [];
	const	placed = [];
	let		sorted = true;
	let		last = -1;

	for (let node = workspace.content.firstElementChild; node; node = node.nextElementSibling)
	{
		if (!workspace_tile_is(node))
			continue ;

		node.vu_seq = tiles.length;
		node.vu_count = 0;
		tiles.push(node);
	}

	for (const object of workspace.objects)
	{
		const	tile = object.dom ? object.dom.parentNode : null;

		if (!workspace_tile_is(tile))
			continue ;

		tile.vu_count++;
		placed.push(object);

		if (tile.vu_seq < last)
			sorted = false;

		last = tile.vu_seq;
	}

	TILES.crowded = false;

	if (!sorted && !TILES.flat)
		workspace_tiles_sort(placed);

	const	crowded = tiles.some(function(tile){return (tile.vu_count > TILES.cap * 2);});

	if (crowded)
		workspace_tiles_split(placed);

	for (const tile of tiles)
	{
		if (!tile.vu_count && tile.children.length <= 1 && tile.parentNode)
		{
			tile.parentNode.removeChild(tile);
			tile.vu_gone = true;
		}
	}
}

function
	workspace_tiles_sort(placed)
{
	/* Longest run in order (patience sorting on the tiles' numbers). */

	const	seq = placed.map(function(object){return (object.dom.parentNode.vu_seq);});
	const	tails = [];
	const	tail_at = [];
	const	before = new Array(seq.length);

	for (let i = 0; i < seq.length; i++)
	{
		let	low = 0;
		let	high = tails.length;

		while (low < high)
		{
			const	mid = (low + high) >> 1;

			if (tails[mid] <= seq[i])
				low = mid + 1;
			else
				high = mid;
		}

		tails[low] = seq[i];
		tail_at[low] = i;
		before[i] = low > 0 ? tail_at[low - 1] : -1;
	}

	const	keep = new Array(seq.length).fill(false);

	for (let i = tails.length ? tail_at[tails.length - 1] : -1; i >= 0; i = before[i])
		keep[i] = true;

	/*
	**	A frame cannot be moved without loading it anew unless the browser
	**	has moveBefore: there the tiles are given up instead.
	*/

	const	can_move = typeof(workspace.content.moveBefore) === "function";

	for (let i = 0; i < placed.length; i++)
	{
		if (!keep[i] && !can_move && workspace_tile_frames(placed[i].dom))
		{
			TILES.forced = true;
			workspace_tiles_flat();
			return ;
		}
	}

	let	first_kept = keep.indexOf(true);

	for (let i = 0; i < placed.length; i++)
	{
		if (keep[i])
			continue ;

		const	node = placed[i].dom;
		const	from = node.parentNode;
		let		tile = null;
		let		at = null;

		if (i > 0 && first_kept >= 0 && first_kept < i)
		{
			/* Everything before i is in place by now: next to the one before. */

			tile = placed[i - 1].dom.parentNode;
			at = placed[i - 1].dom.nextSibling;
		}
		else if (first_kept >= 0)
		{
			tile = placed[first_kept].dom.parentNode;
			at = placed[first_kept].dom;
		}

		if (!tile || (tile === from && at === node.nextSibling))
			continue ;

		workspace_tile_move(tile, node, at);
		from.vu_count--;
		tile.vu_count++;
		workspace_tile_dirty(from);
		workspace_tile_dirty(tile);
	}
}

function
	workspace_tiles_split(placed)
{
	const	can_move = typeof(workspace.content.moveBefore) === "function";
	let		tile = null;
	let		run = [];

	const	cut = function()
	{
		if (!tile || run.length <= TILES.cap * 2)
			return ;

		let	after = tile.nextSibling;

		for (let from = TILES.cap; from < run.length; from += TILES.cap)
		{
			const	part = run.slice(from, from + TILES.cap);

			if (!can_move && part.some(function(object){return (workspace_tile_frames(object.dom));}))
				return ;

			const	fresh = workspace_tile_make(after);

			for (const object of part)
			{
				workspace_tile_move(fresh, object.dom, null);
				tile.vu_count--;
				fresh.vu_count++;
			}

			workspace_tile_dirty(fresh);
		}

		workspace_tile_dirty(tile);
	};

	/*
	**	In flat tiles the order within a tile is not kept, so the objects of
	**	one tile need not follow each other here: only runs that do are cut.
	*/

	for (const object of placed)
	{
		const	home = object.dom.parentNode;

		if (home !== tile)
		{
			cut();
			tile = home;
			run = [];
		}

		run.push(object);
	}

	cut();
}

/*
**	Whether a root object blends with what is under it (mix-blend-mode): it
**	must then reach the objects in other tiles too.
*/

function
	workspace_tiles_blend(object)
{
	const	style = object.dom && object.dom.style ? object.dom.style.mixBlendMode : "";

	return (!!style && style !== "normal");
}

function
	workspace_tiles_flat()
{
	let	flat = TILES.forced;

	if (!flat)
	{
		for (const object of workspace.objects)
		{
			if (workspace_tiles_blend(object))
			{
				flat = true;
				break ;
			}
		}
	}

	if (flat === TILES.flat)
		return ;

	TILES.flat = flat;
	workspace.content.classList.toggle("vu_flat", flat);
}

/*
**	The spans of the tiles whose objects moved, came or went: around the
**	shown ones, on a coarse grid so it is not rewritten for every small
**	move, and kept inside the backdrop (a selected object far out of view
**	stays shown, and would stretch the canvas layer all the way to it).
*/

function
	workspace_tiles_flush()
{
	if (!TILES.dirty.length)
		return ;

	const	dirty = TILES.dirty;
	const	hold = workspace.backdrop_box;
	const	grain = TILES.grain;

	TILES.dirty = [];

	for (const tile of dirty)
	{
		tile.vu_dirty = false;

		if (tile.vu_gone)
			continue ;

		let	min_x = Infinity;
		let	min_y = Infinity;
		let	max_x = -Infinity;
		let	max_y = -Infinity;

		for (let node = tile.vu_span.nextSibling; node; node = node.nextSibling)
		{
			const	object = node.__obj;
			const	box = object && !object.culled ? object.spatial_box : null;

			if (!box)
				continue ;

			min_x = Math.min(min_x, box.min_x);
			min_y = Math.min(min_y, box.min_y);
			max_x = Math.max(max_x, box.max_x);
			max_y = Math.max(max_y, box.max_y);
		}

		if (hold)
		{
			min_x = Math.max(min_x, hold.min_x);
			min_y = Math.max(min_y, hold.min_y);
			max_x = Math.min(max_x, hold.max_x);
			max_y = Math.min(max_y, hold.max_y);
		}

		const	style = tile.vu_span.style;

		if (!(max_x > min_x) || !(max_y > min_y))
		{
			if (tile.vu_box)
			{
				tile.vu_box = null;
				style.display = "none";
			}

			continue ;
		}

		/*
		**	Out to the grain, but never past the backdrop: the span must not
		**	be what the canvas layer starts at.
		*/

		min_x = Math.floor(min_x / grain) * grain;
		min_y = Math.floor(min_y / grain) * grain;
		max_x = Math.ceil(max_x / grain) * grain;
		max_y = Math.ceil(max_y / grain) * grain;

		if (hold)
		{
			min_x = Math.max(min_x, hold.min_x);
			min_y = Math.max(min_y, hold.min_y);
			max_x = Math.min(max_x, hold.max_x);
			max_y = Math.min(max_y, hold.max_y);
		}

		const	was = tile.vu_box;

		if (was && was.min_x === min_x && was.min_y === min_y && was.max_x === max_x && was.max_y === max_y)
			continue ;

		tile.vu_box = {min_x: min_x, min_y: min_y, max_x: max_x, max_y: max_y};
		style.cssText = (
			"margin-left:" + min_x + "px;margin-top:" + min_y + "px;" +
			"width:" + (max_x - min_x) + "px;height:" + (max_y - min_y) + "px"
		);
	}
}

/* The backdrop moved: every span is cut to it anew. */

function
	workspace_tiles_recut()
{
	for (let node = workspace.content.firstElementChild; node; node = node.nextElementSibling)
	{
		if (workspace_tile_is(node))
			workspace_tile_dirty(node);
	}
}

function
	spatial_key_of(parent)
{
	return (parent || SPATIAL);
}

function
	spatial_level(parent)
{
	const	key = spatial_key_of(parent);
	let		level = SPATIAL.levels.get(key);

	if (!level)
	{
		level = {
			cells: new Map(),
			cell_size: SETTINGS.spatial_cell_size,
			size_total: 0,
			size_count: 0
		};
		SPATIAL.levels.set(key, level);
	}

	return (level);
}

function
	spatial_note_size(level, width, height)
{
	level.size_total += Math.max(1, Math.max(width, height));
	level.size_count++;

	if (level.size_count < 32 || level.size_count % 64 !== 0)
		return ;

	spatial_rebalance(level);
	level.size_total = 0;
	level.size_count = 0;
}

function
	spatial_rebalance(level)
{
	let	max_bucket = 0;
	let	bucket_count = 0;

	for (const bucket of level.cells.values())
	{
		bucket_count++;

		if (bucket.length > max_bucket)
			max_bucket = bucket.length;
	}

	if (!bucket_count)
		return ;

	const	target_max = 24;
	const	average_size = level.size_count ? level.size_total / level.size_count : SETTINGS.spatial_cell_size;
	const	floor = Math.max(16, average_size);
	let		new_size = level.cell_size;

	if (max_bucket > target_max * 2)
		new_size = Math.max(floor, level.cell_size / 2);
	else if (max_bucket < target_max / 4 && level.cell_size < SETTINGS.spatial_cell_size)
		new_size = Math.min(SETTINGS.spatial_cell_size, level.cell_size * 2);

	if (new_size === level.cell_size)
		return ;

	spatial_relayer(level, new_size);
}

function
	spatial_relayer(level, new_size)
{
	const	objects = new Set();

	for (const bucket of level.cells.values())
		for (const object of bucket)
			objects.add(object);

	level.cells.clear();
	level.cell_size = new_size;

	for (const object of objects)
	{
		const	ids = spatial_cells_for_size(
			object.spatial_box.min_x, object.spatial_box.min_y,
			object.spatial_box.max_x, object.spatial_box.max_y,
			new_size
		);

		for (const id of ids)
		{
			let	bucket = level.cells.get(id);

			if (!bucket)
			{
				bucket = [];
				level.cells.set(id, bucket);
			}

			bucket.push(object);
		}

		object.spatial_cells = ids;
	}
}

function
	spatial_cell_id(cx, cy)
{
	return (cx + "," + cy);
}

function
	spatial_cells_for_size(min_x, min_y, max_x, max_y, size)
{
	const	cx0 = Math.floor(min_x / size);
	const	cy0 = Math.floor(min_y / size);
	const	cx1 = Math.floor(max_x / size);
	const	cy1 = Math.floor(max_y / size);
	const	out = [];

	for (let cy = cy0; cy <= cy1; cy++)
		for (let cx = cx0; cx <= cx1; cx++)
			out.push(spatial_cell_id(cx, cy));

	return (out);
}

function
	spatial_remove(object)
{
	if (!object.spatial_level || !object.spatial_cells)
		return ;

	const	level = object.spatial_level;

	for (const id of object.spatial_cells)
	{
		const	bucket = level.cells.get(id);

		if (!bucket)
			continue ;

		const	index = bucket.indexOf(object);

		if (index >= 0)
			bucket.splice(index, 1);

		if (!bucket.length)
			level.cells.delete(id);
	}

	object.spatial_level = null;
	object.spatial_cells = null;
	object.spatial_box = null;
}

function
	spatial_update(object, min_x, min_y, max_x, max_y)
{
	if (object.type !== "page" && object.children)
	{
		for (const child of object.children)
		{
			const	reach = child.spatial_box;

			if (!reach || child.detached)
				continue ;

			min_x = Math.min(min_x, reach.min_x);
			min_y = Math.min(min_y, reach.min_y);
			max_x = Math.max(max_x, reach.max_x);
			max_y = Math.max(max_y, reach.max_y);
		}
	}

	const	level = spatial_level(object.parent);
	const	held = object.spatial_box;

	/* Where it already is (a bake that moved nothing): left as it is. */

	if (
		held && object.spatial_level === level && object.spatial_cells &&
		held.min_x === min_x && held.min_y === min_y &&
		held.max_x === max_x && held.max_y === max_y
	)
		return ;

	spatial_remove(object);

	if (!object.parent && object.dom)
		workspace_tile_dirty(object.dom.parentNode && object.dom.parentNode.__vu_tile ? object.dom.parentNode : null);

	const	ids = spatial_cells_for_size(min_x, min_y, max_x, max_y, level.cell_size);

	for (const id of ids)
	{
		let	bucket = level.cells.get(id);

		if (!bucket)
		{
			bucket = [];
			level.cells.set(id, bucket);
		}

		bucket.push(object);
	}

	object.spatial_level = level;
	object.spatial_cells = ids;
	object.spatial_box = {min_x: min_x, min_y: min_y, max_x: max_x, max_y: max_y};
	spatial_note_size(level, max_x - min_x, max_y - min_y);

	/*
	**	A child reaching past its parent (turned, or moved beyond its edge,
	**	which is drawn: nothing clips it) widens the parent's place in the
	**	index, so what is found under the pointer, or kept in view, still
	**	leads down to it. Not past a page, whose children have their own
	**	frame.
	*/

	const	parent = object.parent;

	if (parent && parent.type !== "page" && parent.spatial_box)
	{
		const	held = parent.spatial_box;

		if (
			min_x < held.min_x || min_y < held.min_y ||
			max_x > held.max_x || max_y > held.max_y
		)
		{
			spatial_update(
				parent,
				Math.min(min_x, held.min_x), Math.min(min_y, held.min_y),
				Math.max(max_x, held.max_x), Math.max(max_y, held.max_y)
			);
		}
	}
}

function
	spatial_query(parent, min_x, min_y, max_x, max_y)
{
	const	level = SPATIAL.levels.get(spatial_key_of(parent));

	if (!level)
		return ([]);

	const	size = level.cell_size;
	const	cx0 = Math.floor(min_x / size);
	const	cy0 = Math.floor(min_y / size);
	const	cx1 = Math.floor(max_x / size);
	const	cy1 = Math.floor(max_y / size);
	const	span = (cx1 - cx0 + 1) * (cy1 - cy0 + 1);
	const	seen = (SPATIAL.seen = (SPATIAL.seen || 0) + 1);
	const	out = [];

	/* An object sits in several cells: marked with this query's number. */

	const	take = function(object)
	{
		if (object.spatial_seen === seen)
			return ;

		object.spatial_seen = seen;

		const	box = object.spatial_box;

		if (
			box && (
				box.max_x < min_x || box.min_x > max_x ||
				box.max_y < min_y || box.min_y > max_y
			)
		)
			return ;

		out.push(object);
	};

	if (!(span >= 0) || span > level.cells.size)
	{
		for (const bucket of level.cells.values())
		{
			for (const object of bucket)
				take(object);
		}

		return (out);
	}

	for (let cy = cy0; cy <= cy1; cy++)
	{
		for (let cx = cx0; cx <= cx1; cx++)
		{
			const	bucket = level.cells.get(spatial_cell_id(cx, cy));

			if (!bucket)
				continue ;

			for (const object of bucket)
				take(object);
		}
	}

	return (out);
}

function
	workspace_batch_start()
{
	workspace.batch_fragments = new Map();
}

function
	workspace_batch_flush()
{
	if (!workspace.batch_fragments)
		return ;

	for (const entry of workspace.batch_fragments)
	{
		if (entry[0] === workspace.content)
			workspace_tiles_absorb(entry[1]);
		else
			entry[0].appendChild(entry[1]);
	}

	workspace.batch_fragments = null;
}

function
	workspace_object_attach(object, parent, index)
{
	const	host = workspace_host_of(parent);

	if (!host || !object || !object.dom)
		return (false);

	spatial_remove(object);
	object.parent = parent || null;
	workspace_tree_changed();

	const	list = parent ? parent.children : workspace.objects;

	if (index === undefined || index === null || index > list.length)
		index = list.length;

	list.splice(index, 0, object);

	/*
	**	Holding children changes how the parent is contained (no clipping,
	**	style.css): told now, not at its next bake, as a child carried into
	**	it by a drag would be cut until the drag ends.
	*/

	if (parent && parent.dom && parent.dom.classList)
		parent.dom.classList.add("obj_holds");

	const	settled = (
		object.flow && object.dom.parentNode &&
		host.ownerDocument === object.dom.ownerDocument &&
		host.contains(object.dom)
	);

	if (!parent && host === workspace.content)
	{
		/* At the root: into a tile (see TILES). */

		if (!workspace_tile_is(object.dom.parentNode))
		{
			const	after = list[index + 1];

			if (workspace.batch_fragments && !(after && after.dom && workspace_tile_is(after.dom.parentNode)))
			{
				let	fragment = workspace.batch_fragments.get(host);

				if (!fragment)
				{
					fragment = document.createDocumentFragment();
					workspace.batch_fragments.set(host, fragment);
				}

				fragment.appendChild(object.dom);
			}
			else
				workspace_tile_put(object, index);
		}
	}
	else if (!settled && object.dom.parentNode !== host)
	{
		const	after = list[index + 1];

		if (after && after.dom && after.dom.parentNode === host)
			host.insertBefore(object.dom, after.dom);
		else if (workspace.batch_fragments && host.ownerDocument === document)
		{
			let	fragment = workspace.batch_fragments.get(host);

			if (!fragment)
			{
				fragment = document.createDocumentFragment();
				workspace.batch_fragments.set(host, fragment);
			}

			fragment.appendChild(object.dom);
		}
		else
			host.appendChild(object.dom);
	}

	workspace.painting = true;

	if (object.dom.style.display === "none")
		object.dom.style.display = "";

	if (object.watcher)
		object.watcher.takeRecords();

	workspace.painting = false;
	object.detached = false;
	workspace_cull_enter(object);

	if (object.pages && typeof(editor_page_restore) === "function")
	{
		editor_page_restore(object.pages);
		object.pages = null;
	}

	return (true);
}

function
	workspace_object_release(object, force)
{
	if (!object || (!object.detached && !force))
		return (false);

	spatial_remove(object);
	workspace.cull_shown.delete(object);
	workspace_tree_changed();

	for (const child of object.children)
		workspace_object_release(child, true);

	if (object.watcher)
	{
		object.watcher.disconnect();
		object.watcher = null;
	}

	if (object.sizer)
	{
		object.sizer.disconnect();
		object.sizer = null;
	}

	if (object.dom && object.dom.parentNode)
	{
		const	home = object.dom.parentNode;

		home.removeChild(object.dom);
		workspace_tile_left(home);
	}

	if (object.dom && object.dom.tagName === "IFRAME")
		object.dom.removeAttribute("src");

	object.dom = null;
	object.pages = null;
	object.released = true;
	return (true);
}

function
	workspace_object_detach(object)
{
	if (!object || !object.dom)
		return (-1);

	spatial_remove(object);
	workspace_tree_changed();

	const	list = object.parent ? object.parent.children : workspace.objects;
	const	index = list.indexOf(object);

	if (index >= 0)
		list.splice(index, 1);

	if (object.parent && !list.length && object.parent.dom && object.parent.dom.classList)
		object.parent.dom.classList.remove("obj_holds");

	workspace.painting = true;

	if (typeof(editor_page_snapshot) === "function")
		object.pages = editor_page_snapshot(object);

	if (object.dom.parentNode)
	{
		const	home = object.dom.parentNode;

		home.removeChild(object.dom);
		workspace_tile_left(home);
	}

	if (object.watcher)
		object.watcher.takeRecords();

	workspace.painting = false;
	object.detached = true;
	return (index);
}

function
	workspace_object_create(type, props, parent, index)
{
	const	object = {
		id: workspace.next_id++,
		type: type,
		x: 0,
		y: 0,
		width: 100,
		height: 100,
		rotation: 0,
		children: [],
		parent: null,
		host: null,
		doc: null,
		detached: false
	};

	for (const key in props)
		object[key] = props[key];

	object.dom = workspace_node_create(object);
	object.dom.__obj = object;

	if (typeof(layout_watch) === "function")
		layout_watch(object);

	const	seed_css = !object.css;

	if (object.type === "text")
	{
		if (object.font_size === undefined)
			object.font_size = 16;

		object.dom.style.fontSize = object.font_size + "px";
		object.dom.textContent = object.text !== undefined ? object.text : "";
	}

	if (object.color)
		object.dom.style.background = object.color;

	if (object.src)
		object.dom.src = object.src;

	if (object.style)
	{
		for (const key in object.style)
			object.dom.style[key] = object.style[key];
	}

	workspace_object_attach(object, parent || null, index);

	if (seed_css)
		object.css = layout_default_object(object);

	return (object);
}

function
	workspace_object_wrap(node, type, props, parent, index)
{
	const	object = {
		id: workspace.next_id++,
		type: type,
		x: 0, y: 0, width: 100, height: 100,
		rotation: 0,
		children: [],
		parent: null,
		host: null,
		doc: null,
		imported: true,
		detached: false
	};

	for (const key in props)
		object[key] = props[key];

	object.dom = node;
	node.__obj = object;

	if (typeof(layout_watch) === "function")
		layout_watch(object);

	const	seed_css = !object.flow && !object.css;

	workspace_object_attach(object, parent || null, index);

	if (seed_css)
		object.css = layout_default_object(object);

	return (object);
}

function
	workspace_walk(list, callback)
{
	for (const object of list)
	{
		callback(object);

		if (object.children.length)
			workspace_walk(object.children, callback);
	}
}

function
	workspace_absolute(object)
{
	let	x = 0;
	let	y = 0;
	let	node = object;

	while (node)
	{
		x += node.x;
		y += node.y;
		node = node.parent;
	}

	return ({x: x, y: y});
}

function
	workspace_measure(object)
{
	const	node = object.dom;

	if (!node || !node.getBoundingClientRect)
		return (false);

	const	parent = object.parent;
	const	host = (parent ? (parent.type === "page" ? parent.host : parent.dom) : workspace.content);

	if (!host || !host.getBoundingClientRect)
		return (false);

	/*
	**	Boxes are read as laid out, not as drawn: the object's own turn (and
	**	any turned object above it) would hand back the turned bounds, so
	**	those turns are lifted for the read and put back after it.
	*/

	const	lifted = [];

	for (let up = object; up && up.type !== "page"; up = up.parent)
	{
		const	drawn = up.dom ? up.dom.style.transform : "";

		if (drawn && (up.rotation || up.flip_x || up.flip_y || /rotate|scale\(-/.test(drawn)))
		{
			lifted.push([up.dom, drawn]);
			up.dom.style.transform = "none";
		}
	}

	const	box = node.getBoundingClientRect();
	const	frame = host.getBoundingClientRect();

	for (const [dom, transform] of lifted)
		dom.style.transform = transform;

	if (!box.width && !box.height)
		return (false);

	/*
	**	In the editor's own document the boxes come back scaled by the
	**	transform last written on #content, which can lag behind the camera
	**	(a bake runs before workspace_update applies a new zoom), so that is
	**	what is divided out, not the camera's zoom.
	*/

	const	scale = (
		host.ownerDocument === document
		? (workspace.content_scale || 1)
		: (workspace.baked_zoom || 1)
	);
	const	view = host.ownerDocument.defaultView;
	const	style = view ? view.getComputedStyle(host) : null;
	const	edge = function(width, drawn)
	{
		if (!style)
			return (0);

		const	kind = style.getPropertyValue(drawn);

		if (!kind || kind === "none" || kind === "hidden")
			return (0);

		return (parseFloat(style.getPropertyValue(width)) || 0);
	};

	const	edge_x = edge("border-left-width", "border-left-style");
	const	edge_y = edge("border-top-width", "border-top-style");

	object.x = (box.left - frame.left) / scale - edge_x;
	object.y = (box.top - frame.top) / scale - edge_y;
	object.width = Math.max(1, box.width / scale);
	object.height = Math.max(1, box.height / scale);
	return (true);
}

function
	workspace_is_frame(object)
{
	return (object.type === "page" || object.type === "pdf");
}

function
	spatial_world_aabb(x, y, width, height, rotation)
{
	if (!rotation)
		return ({min_x: x, min_y: y, max_x: x + width, max_y: y + height});

	const	cx = x + width / 2;
	const	cy = y + height / 2;
	const	rad = rotation * Math.PI / 180;
	const	cos = Math.abs(Math.cos(rad));
	const	sin = Math.abs(Math.sin(rad));
	const	hw = (width * cos + height * sin) / 2;
	const	hh = (width * sin + height * cos) / 2;

	return ({min_x: cx - hw, min_y: cy - hh, max_x: cx + hw, max_y: cy + hh});
}

/*
**	An object's bounds in the frame its spatial index is queried in (the
**	canvas, or the page it is in), through the turns of everything above it:
**	the bake's own world_x / world_y leave those turns out.
*/

function
	spatial_object_box(object)
{
	const	turn = function(point, cx, cy, degrees)
	{
		if (!degrees)
			return (point);

		const	r = degrees * Math.PI / 180;
		const	c = Math.cos(r);
		const	s = Math.sin(r);
		const	dx = point.x - cx;
		const	dy = point.y - cy;

		return ({x: cx + dx * c - dy * s, y: cy + dx * s + dy * c});
	};
	let		points = [
		{x: 0, y: 0}, {x: object.width, y: 0},
		{x: object.width, y: object.height}, {x: 0, y: object.height}
	];

	for (let node = object; node; node = node.parent)
	{
		const	cx = node.width / 2;
		const	cy = node.height / 2;

		points = points.map(
			function(point)
			{
				const	turned = turn(point, cx, cy, node.rotation);

				return ({x: turned.x + node.x, y: turned.y + node.y});
			}
		);

		if (node.parent && node.parent.type === "page")
			break ;
	}

	const	xs = points.map(function(point){return (point.x);});
	const	ys = points.map(function(point){return (point.y);});

	return ({
		min_x: Math.min.apply(null, xs), min_y: Math.min.apply(null, ys),
		max_x: Math.max.apply(null, xs), max_y: Math.max.apply(null, ys)
	});
}

function
	workspace_bake_one(
		object, index, zoom, world_x, world_y, base_x, base_y, base_scale
	)
{
	workspace.snap_used = false;
	object.bake_stale = false;

	const	placed = workspace_bake_node(
		object, index, zoom, world_x, world_y, base_x, base_y, base_scale
	);

	if (!object.parent && !TILES.flat && workspace_tiles_blend(object))
		workspace_tiles_flat();

	object.bake_exact = !workspace.snap_used;

	return (placed);
}

/*
**	Margins and box shell are read through getComputedStyle. Reading them in
**	between style writes forces a style recalculation of the whole document
**	for every object (thousands of them on a clone or a big move), so all the
**	reads are done up front in one pass and the bake only writes.
*/

function
	workspace_margin_fresh(object, zoom)
{
	return (
		object.margin_cached &&
		object.margin_cache_key === object.css &&
		object.margin_cache_font === object.font_size &&
		object.margin_cache_zoom === zoom
	);
}

function
	workspace_margin_fill(object, zoom)
{
	object.margin_cache = el_margins(object.dom);
	object.shell_cache = (
		typeof(el_shell) === "function"
		? el_shell(object.dom)
		: {x: 0, y: 0}
	);
	object.margin_cache_key = object.css;
	object.margin_cache_font = object.font_size;
	object.margin_cache_zoom = zoom;
	object.margin_cached = true;
}

function
	workspace_prime_margins(list, zoom)
{
	for (const object of list)
	{
		if (object.culled)
			continue ;

		if (object.dom && !object.flow && !workspace_margin_fresh(object, zoom))
			workspace_margin_fill(object, zoom);

		if (object.children.length)
			workspace_prime_margins(object.children, zoom);
	}
}

function
	workspace_bake_node(
		object, index, zoom, world_x, world_y, base_x, base_y, base_scale
	)
{
	if (!object.dom)
		return (null);

	/*
	**	Marks the objects placed here (not laid out by their parent) for the
	**	containment rule in style.css. toggle() with an unchanged state does
	**	not touch the attribute, so this costs nothing on later bakes.
	*/

	object.dom.classList.toggle("obj_placed", !object.flow);
	object.dom.classList.toggle("obj_holds", object.children.length > 0);

	/*
	**	A placed object is taken out of its parent's layout. Objects made
	**	here start out that way, but one that was laid out by its parent (a
	**	flex child taken out of the row, say) has to be told, or inside a
	**	flex or grid parent it would go on being laid out by it.
	*/

	if (!object.flow && object.dom.style && object.dom.style.position !== "absolute")
		object.dom.style.position = "absolute";

	/*
	**	A cell it had in a grid (it kept its style attribute when it left)
	**	would make that cell, not the grid, the box it is placed in.
	*/

	if (!object.flow && object.dom.style && (object.dom.style.gridColumnStart || object.dom.style.gridRowStart || object.dom.style.gridArea))
	{
		object.dom.style.removeProperty("grid-area");
		object.dom.style.removeProperty("grid-column");
		object.dom.style.removeProperty("grid-row");
	}

	if (!object.flow && object.parent && object.parent.flow)
		workspace_frame_children(object.parent);

	if (object.flow)
	{
		workspace_frame_children(object);

		/*
		**	The parent lays it out; its own turn (and pivot) is still drawn
		**	here, about its middle like a placed object's.
		*/

		const	pivot = workspace_pivot_css(object, zoom);
		const	turn = [pivot ? pivot.shift : "", workspace_spin(object)].filter(function(part){return (!!part);}).join(" ");
		const	origin = pivot ? pivot.origin : "";

		if (object.dom.style.transform !== turn)
			object.dom.style.transform = turn;

		if (object.dom.style.transformOrigin !== origin)
			object.dom.style.transformOrigin = origin;

		workspace_measure(object);

		const	fx = world_x + object.x;
		const	fy = world_y + object.y;
		const	box = spatial_object_box(object);

		spatial_update(object, box.min_x, box.min_y, box.max_x, box.max_y);
		return (
			{
				ax: fx,
				ay: fy,
				x0: workspace_snap_bake(fx * zoom),
				y0: workspace_snap_bake(fy * zoom)
			}
		);
	}

	const	ax = world_x + object.x;
	const	ay = world_y + object.y;
	const	spatial_box = spatial_object_box(object);

	spatial_update(object, spatial_box.min_x, spatial_box.min_y, spatial_box.max_x, spatial_box.max_y);

	const	x0 = workspace_snap_bake(ax * zoom);
	const	y0 = workspace_snap_bake(ay * zoom);
	const	x1 = workspace_snap_bake((ax + object.width)  * zoom);
	const	y1 = workspace_snap_bake((ay + object.height) * zoom);

	if (object.font_size !== undefined)
		object.dom.style.fontSize = workspace_snap_bake(object.font_size * zoom) + "px";

	if (!workspace_margin_fresh(object, zoom))
		workspace_margin_fill(object, zoom);

	const	edge = object.margin_cache;
	const	shell = object.shell_cache || {x: 0, y: 0};
	const	css = object.css || {};
	const	style = object.dom.style;
	const	drift = {x: 0, y: 0};
	const	pinned = function(start, end)
	{
		return (css[end] !== undefined && css[end] !== null && (css[start] === undefined || css[start] === null));
	};
	const	parent_w = object.parent ? object.parent.width : 0;
	const	parent_h = object.parent ? object.parent.height : 0;
	const	verbatim = zoom === 1 && base_x === 0 && base_y === 0 && !workspace_is_frame(object);
	const	non_px = function(value)
	{
		return (typeof(value) === "string" && value !== "auto" && value.slice(-2) !== "px" && /[a-z%]$/i.test(value));
	};
	const	auto_axis = function(start)
	{
		return (css.auto && css.auto[start]);
	};
	const	emit = function(start, end, size, x_a, x_b, parent_size, m0, m1)
	{
		if (verbatim && auto_axis(start))
		{
			style.removeProperty(start);
			style.removeProperty(end);
			return (true);
		}

		if (verbatim && pinned(start, end) && non_px(css[end]))
		{
			style.removeProperty(start);
			style[end] = css[end];
			return (true);
		}

		if (verbatim && !pinned(start, end) && non_px(css[start]))
		{
			style.removeProperty(end);
			style[start] = css[start];
			return (true);
		}

		return (false);
	};
	const	loose = (
		(workspace_is_frame(object) && zoom !== 1) ||
		(
			verbatim && (auto_axis("left") || auto_axis("top") ||
			non_px(pinned("left", "right") ? css.right : css.left) ||
			non_px(pinned("top", "bottom") ? css.bottom : css.top) ||
			non_px(css.width) || non_px(css.height))
		)
	);

	if (!loose)
	{
		return (
			workspace_bake_exact(
				object, index, zoom, ax, ay, x0, y0, x1, y1,
				base_x, base_y, base_scale || WORKSPACE_UNIT,
				edge, shell, pinned
			)
		);
	}

	delete object.dom.__bake;
	object.bake_k = null;

	if (!emit("left", "right", "width", x0, x1, parent_w))
	{
		if (pinned("left", "right"))
		{
			style.removeProperty("left");
			style.right =
				(parent_w * zoom - (x1 - base_x) - edge.right * zoom) + "px";
		}
		else
		{
			style.removeProperty("right");
			style.left = workspace_whole(x0 - base_x - edge.left * zoom, drift, "x") + "px";
		}
	}

	if (!emit("top", "bottom", "height", y0, y1, parent_h))
	{
		if (pinned("top", "bottom"))
		{
			style.removeProperty("top");
			style.bottom = (parent_h * zoom - (y1 - base_y) - edge.bottom * zoom) + "px";
		}
		else
		{
			style.removeProperty("bottom");
			style.top = workspace_whole(y0 - base_y - edge.top * zoom, drift, "y") + "px";
		}
	}

	style.zIndex = index;

	const	spin = workspace_spin(object);

	if (workspace_is_frame(object) && zoom !== 1)
	{
		object.dom.style.width = Math.max(0, object.width - shell.x) + "px";
		object.dom.style.height = Math.max(0, object.height - shell.y) + "px";
		object.dom.style.transformOrigin = "0 0";

		const	cx = object.width * zoom / 2;
		const	cy = object.height * zoom / 2;

		object.dom.style.transform = (
			spin
			? "translate(" + cx + "px, " + cy + "px) " +
				spin + " " +
				"translate(" + (-cx) + "px, " + (-cy) + "px) " +
				"scale(" + zoom + ")"
			: "scale(" + zoom + ")"
		);
	}
	else
	{
		if (verbatim && non_px(css.width))
			object.dom.style.width = css.width;
		else
			object.dom.style.width = Math.max(0, (x1 - x0) - shell.x * zoom) + "px";

		if (verbatim && non_px(css.height))
			object.dom.style.height = css.height;
		else
			object.dom.style.height = Math.max(0, (y1 - y0) - shell.y * zoom) + "px";

		if (workspace_is_frame(object))
			object.dom.style.transformOrigin = "";

		const	nudge = (drift.x || drift.y) ? "translate(" + drift.x + "px, " + drift.y + "px)" : "";
		const	pivot = workspace_pivot_css(object, zoom);
		const	parts = [nudge, pivot ? pivot.shift : "", spin].filter(function(part){return (!!part);});

		object.dom.style.transform = parts.join(" ");

		/*
		**	Left alone while the pivot is the middle (the browser's own
		**	default), written only once it has been moved.
		*/

		const	origin = pivot ? pivot.origin : "";

		if (!workspace_is_frame(object) && object.dom.style.transformOrigin !== origin)
			object.dom.style.transformOrigin = origin;
	}

	if (object.radius_corners)
	{
		const	c = object.radius_corners;
		const	px = function(value)
		{
			return (workspace_snap_bake((value || 0) * zoom) + "px");
		};

		object.dom.style.borderRadius = px(c.nw) + " " + px(c.ne) + " " + px(c.se) + " " + px(c.sw);
	}
	else if (object.radius !== undefined)
		object.dom.style.borderRadius = workspace_snap_bake(object.radius * zoom) + "px";

	return ({ax: ax, ay: ay, x0: x0, y0: y0});
}

const	WORKSPACE_UNIT = {x: 1, y: 1};

/*
**	An object's pivot as CSS, or null while it is the middle: origin is the
**	transform-origin; shift is a translate that goes before the turn, so the
**	object stays exactly where it is (the editor places objects turning about
**	their middle; turning about the pivot instead moves them by
**	(1 - M)(middle - pivot), M being the turn and flips, which shift makes
**	up for). unit is CSS pixels per model unit (the bake scale; 1 to export).
*/

function
	workspace_pivot_css(object, unit)
{
	const	pivot = object.pivot;

	if (!pivot || (pivot.x === 0.5 && pivot.y === 0.5))
		return (null);

	const	round = function(value){return (Math.round(value * 10000) / 10000);};
	const	origin = round(pivot.x * 100) + "% " + round(pivot.y * 100) + "%";

	if (!object.rotation && !object.flip_x && !object.flip_y)
		return ({origin: origin, shift: ""});

	const	vx = (0.5 - pivot.x) * object.width * unit;
	const	vy = (0.5 - pivot.y) * object.height * unit;
	const	sx = object.flip_x ? -vx : vx;
	const	sy = object.flip_y ? -vy : vy;
	const	radians = (object.rotation || 0) * Math.PI / 180;
	const	c = Math.cos(radians);
	const	s = Math.sin(radians);
	const	dx = vx - (sx * c - sy * s);
	const	dy = vy - (sx * s + sy * c);

	if (Math.abs(dx) < 0.0005 && Math.abs(dy) < 0.0005)
		return ({origin: origin, shift: ""});

	return ({origin: origin, shift: "translate(" + round(dx) + "px, " + round(dy) + "px)"});
}

/*
**	An object's own turn: its rotation, then its flip (a mirror across its
**	middle, set by dragging a resize handle past the opposite edge), both
**	about its centre.
*/

function
	workspace_spin(object)
{
	const	parts = [];

	if (object.rotation)
		parts.push("rotate(" + object.rotation + "deg)");

	if (object.flip_x || object.flip_y)
		parts.push("scale(" + (object.flip_x ? -1 : 1) + ", " + (object.flip_y ? -1 : 1) + ")");

	return (parts.join(" "));
}

function
	workspace_fine()
{
	return (workspace.camera.zoom > 1);
}

function
	workspace_clean(value)
{
	return (Math.abs(value) < WORKSPACE_EPSILON ? 0 : value);
}

function
	workspace_css_span(visual, rigid)
{
	const	whole = workspace_whole_value(visual);

	if (rigid || whole !== null)
		return (visual);

	return (Math.max(1, Math.round(visual)));
}

function
	workspace_rigid(object)
{
	if (workspace_is_frame(object))
		return (true);

	for (const child of object.children)
	{
		if (child.flow)
			return (true);
	}

	return (false);
}

function
	workspace_bake_exact(
	object,
	index,
	zoom,
	ax,
	ay,
	x0,
	y0,
	x1,
	y1,
	base_x,
	base_y,
	scale_in,
	edge,
	shell,
	pinned
)
{
	const	node = object.dom;
	const	style = node.style;
	const	sx = scale_in.x;
	const	sy = scale_in.y;
	const	parent_w = object.parent ? object.parent.width : 0;
	const	parent_h = object.parent ? object.parent.height : 0;
	const	vx = workspace_round_whole(x0 - base_x);
	const	vy = workspace_round_whole(y0 - base_y);
	const	vw = Math.max(0, workspace_round_whole(x1 - x0));
	const	vh = Math.max(0, workspace_round_whole(y1 - y0));
	const	fine = workspace_fine();
	const	rigid = !fine || workspace_rigid(object);
	const	bw = workspace_css_span(vw, rigid);
	const	bh = workspace_css_span(vh, rigid);
	const	kx = bw === vw || !bw ? 1 : vw / bw;
	const	ky = bh === vh || !bh ? 1 : vh / bh;
	let		lx = 0;
	let		ly = 0;

	if (pinned("left", "right"))
	{
		const	right = Math.round((parent_w * zoom - (vx + vw)) / sx - edge.right * zoom);

		style.removeProperty("left");
		style.right = right + "px";
		lx = parent_w * zoom / sx - right - edge.right * zoom - bw;
	}
	else
	{
		const	left = Math.round(vx / sx - edge.left * zoom);

		style.removeProperty("right");
		style.left = left + "px";
		lx = left + edge.left * zoom;
	}

	if (pinned("top", "bottom"))
	{
		const	bottom = Math.round((parent_h * zoom - (vy + vh)) / sy - edge.bottom * zoom);

		style.removeProperty("top");
		style.bottom = bottom + "px";
		ly = parent_h * zoom / sy - bottom - edge.bottom * zoom - bh;
	}
	else
	{
		const	top = Math.round(vy / sy - edge.top * zoom);

		style.removeProperty("bottom");
		style.top = top + "px";
		ly = top + edge.top * zoom;
	}

	style.zIndex = index;
	style.width = Math.max(0, bw - shell.x * zoom) + "px";
	style.height = Math.max(0, bh - shell.y * zoom) + "px";

	const	tx = fine ? workspace_clean(vx - sx * lx) : 0;
	const	ty = fine ? workspace_clean(vy - sy * ly) : 0;
	const	spin = workspace_spin(object);
	const	plain = workspace_same(sx, 1) && workspace_same(sy, 1) && workspace_same(kx, 1) && workspace_same(ky, 1);
	let		transform = "";

	if (plain)
	{
		const	nudge = (tx || ty) ? "translate(" + tx + "px, " + ty + "px)" : "";
		const	pivot = workspace_pivot_css(object, zoom);

		transform = [nudge, pivot ? pivot.shift : "", spin].filter(function(part){return (!!part);}).join(" ");

		/*
		**	transform-origin is left alone while the pivot is the middle, and
		**	written once it has been moved (see workspace_pivot_css).
		*/

		if (pivot)
			style.transformOrigin = pivot.origin;
		else if (style.transformOrigin)
			style.transformOrigin = "";

		object.bake_origin = false;
		object.pivot_origin = !!pivot;
	}
	else
	{
		const	parts = [];

		if (sx !== 1 || sy !== 1)
			parts.push("scale(" + (1 / sx) + ", " + (1 / sy) + ")");

		if (tx || ty)
			parts.push("translate(" + tx + "px, " + ty + "px)");

		if (spin)
			parts.push(
				"translate(" + (vw / 2) + "px, " + (vh / 2) + "px) " +
				spin + " " +
				"translate(" + (-vw / 2) + "px, " + (-vh / 2) + "px)"
			);

		if (kx !== 1 || ky !== 1)
			parts.push("scale(" + kx + ", " + ky + ")");

		transform = parts.join(" ");
		style.transformOrigin = "0 0";
		object.bake_origin = true;
	}

	style.transform = transform;

	const	px = function(value, k)
	{
		return (workspace_snap_bake((value || 0) * zoom / k) + "px");
	};

	if (object.radius_corners)
	{
		const	c = object.radius_corners;
		const	row = function(k)
		{
			return (px(c.nw, k) + " " + px(c.ne, k) + " " + px(c.se, k) + " " + px(c.sw, k));
		};

		style.borderRadius = kx === ky ? row(kx) : row(kx) + " / " + row(ky);
	}
	else if (object.radius !== undefined)
	{
		style.borderRadius = (
			kx === ky
			? px(object.radius, kx)
			: px(object.radius, kx) + " / " + px(object.radius, ky)
		);
	}

	node.__bake = {
		key: el_bake_key(style),
		trusted: !object.flow && /px$/.test(style.width) && /px$/.test(style.height),
		lx: lx, ly: ly, bw: bw, bh: bh,
		left: vx, top: vy, width: vw, height: vh
	};
	object.bake_k = plain ? {x: 1, y: 1} : {x: kx, y: ky};
	return ({ax: ax, ay: ay, x0: x0, y0: y0, k: object.bake_k});
}

function
	workspace_smoothing()
{
	return (SETTINGS.smooth_on_zoom && workspace.camera.zoom > 1);
}

function
	workspace_bake_list(list, zoom, world_x, world_y, base_x, base_y, scale)
{
	for (let i = 0; i < list.length; i++)
	{
		const	object = list[i];

		object.bake_index = i;

		if (object.culled)
		{
			workspace_bake_hidden(object, world_x, world_y);
			continue ;
		}

		const	placed = workspace_bake_one(
			object, i, zoom, world_x, world_y, base_x, base_y,
			scale || WORKSPACE_UNIT
		);

		if (!placed || !object.children.length)
			continue ;

		if (object.type === "page" && !workspace_page_host(object))
			continue ;

		if (object.type === "page")
		{
			workspace_bake_list(object.children, 1, 0, 0, 0, 0);
			continue ;
		}

		workspace_bake_list(
			object.children, zoom,
			placed.ax, placed.ay, placed.x0, placed.y0,
			placed.k || WORKSPACE_UNIT
		);
	}
}

/*
**	A hidden object is not written to the DOM; only its place in the spatial
**	index is kept current (so culling can find it again), and it is baked
**	for real when it comes back into view.
*/

function
	workspace_bake_hidden(object, world_x, world_y)
{
	object.bake_stale = true;

	if (!object.dom || object.flow)
		return ;

	const	ax = world_x + object.x;
	const	ay = world_y + object.y;
	const	box = spatial_object_box(object);

	spatial_update(object, box.min_x, box.min_y, box.max_x, box.max_y);

	const	page = object.type === "page";

	for (const child of object.children)
		workspace_bake_hidden(child, page ? 0 : ax, page ? 0 : ay);
}

function
	workspace_drain(list)
{
	for (const object of list)
	{
		if (object.watcher)
			object.watcher.takeRecords();

		if (object.children.length)
			workspace_drain(object.children);
	}
}

function
	workspace_bake_subtree(object)
{
	const	zoom = workspace.baked_zoom;
	const	parent = object.parent;
	let		wx = 0;
	let		wy = 0;
	let		node = parent;

	while (node)
	{
		wx += node.x;
		wy += node.y;
		node = node.parent;
	}

	workspace_prime_margins([object], zoom);
	layout_resolve(
		object,
		parent ? parent.width : 0,
		parent ? parent.height : 0
	);

	if (object.children.length)
		layout_resolve_list(object.children, object.width, object.height);

	const	list = parent ? parent.children : workspace.objects;
	const	index = (
		list[object.bake_index] === object
		? object.bake_index
		: list.indexOf(object)
	);

	workspace.painting = true;

	const	scale = parent && parent.type !== "page" && parent.bake_k ? parent.bake_k : WORKSPACE_UNIT;
	const	placed = workspace_bake_one(
		object, index, zoom, wx, wy,
		workspace_snap_bake(wx * zoom), workspace_snap_bake(wy * zoom),
		scale
	);

	if (placed && object.children.length && !(object.type === "page" && !workspace_page_host(object)))
	{
		if (object.type === "page")
			workspace_bake_list(object.children, 1, 0, 0, 0, 0);
		else
		{
			workspace_bake_list(
				object.children, zoom,
				placed.ax, placed.ay, placed.x0, placed.y0,
				placed.k || WORKSPACE_UNIT
			)
		};
	}

	workspace_drain([object]);
	workspace.painting = false;
}

function
	workspace_bake_objects(objects)
{
	const	lists = new Set();

	for (const object of objects)
	{
		const	list = object.parent ? object.parent.children : workspace.objects;

		if (!lists.has(list))
		{
			lists.add(list);

			for (let i = 0; i < list.length; i++)
				list[i].bake_index = i;
		}
	}

	workspace_prime_margins(objects, workspace.baked_zoom);

	for (const object of objects)
		workspace_bake_subtree(object);

	workspace_update();
}

const	SPACE_EDGES = [
	"marginTop", "marginRight", "marginBottom", "marginLeft",
	"paddingTop", "paddingRight", "paddingBottom", "paddingLeft"
];

function
	workspace_rescale_space(list, zoom)
{
	for (const object of list)
	{
		if (object.dom && object.dom.style)
		{
			if (object.space_scale === undefined)
				object.space_scale = zoom;
			else if (object.space_scale !== zoom)
			{
				const	ratio = zoom / object.space_scale;

				for (const name of SPACE_EDGES)
				{
					const	text = object.dom.style[name];

					if (!text || text.slice(-2) !== "px")
						continue ;

					const	value = parseFloat(text);

					if (!isFinite(value))
						continue ;

					object.dom.style[name] = (value * ratio) + "px";
				}

				object.space_scale = zoom;
				object.margin_cached = false;
			}
		}

		if (object.children.length && object.type !== "page")
			workspace_rescale_space(object.children, zoom);
	}
}

function
	workspace_bake(zoom)
{
	zoom = 1;
	workspace.baked_zoom = 1;
	workspace.baked_fine = workspace_fine();
	workspace.snap_zoom = workspace.camera.zoom;
	workspace.bake_stamp = (workspace.bake_stamp || 0) + 1;
	workspace_rescale_space(workspace.objects, zoom);
	workspace_prime_margins(workspace.objects, zoom);
	layout_resolve_list(workspace.objects, 0, 0);
	workspace.painting = true;
	workspace_tiles_flat();
	workspace_tiles_order();
	workspace_bake_list(workspace.objects, zoom, 0, 0, 0, 0);
	workspace_drain(workspace.objects);
	workspace.painting = false;

	for (const object of workspace.objects)
		workspace_bake_stamp(object, workspace.bake_stamp);

	workspace_update();
}

function
	workspace_bake_cancel()
{
	if (workspace.bake_timer === null)
		return ;

	clearTimeout(workspace.bake_timer);
	workspace.bake_timer = null;
}

function
	workspace_bake_schedule()
{
	workspace_bake_cancel();
	workspace.bake_timer = setTimeout(
		function()
		{
			workspace.bake_timer = null;
			workspace_bake_view();
			workspace_raster_refresh();
		},
		workspace.bake_delay
	);
}

function
	workspace_raster_live(active)
{
	if (workspace.raster_live === active)
		return ;

	workspace.raster_live = active;
	workspace_content_hint();

	if (!active)
	{
		workspace.raster_zoom = workspace.camera.zoom;
		workspace.raster_peak = workspace.camera.zoom;
	}
}

function
	workspace_raster_refresh()
{
	if (workspace.raster_live)
		return ;

	const	zoom = workspace.camera.zoom;
	const	last = workspace.raster_zoom || 1;

	workspace.raster_peak = Math.max(workspace.raster_peak || 1, zoom);

	const	due = (
		SETTINGS.smooth_on_zoom
		? Math.abs(Math.log(zoom / last)) > 0.05
		: zoom < workspace.raster_peak * 0.9
	);

	if (!due)
		return ;

	workspace.raster_zoom = zoom;
	workspace.raster_peak = zoom;

	workspace.raster_fresh = (workspace.raster_fresh || 0) + 1;
	workspace_content_hint();
	requestAnimationFrame(
		function()
		{
			requestAnimationFrame(
				function()
				{
					workspace.raster_fresh--;
					workspace_content_hint();
				}
			);
		}
	);
}

/*
**	The canvas is told to the compositor as a layer to move (will-change,
**	and the hold animation, see #content in style.css), except while it is
**	drawn anew at every step of a zoom (raster_live) and for the two frames
**	that make Chrome draw it again at a new zoom: a moved layer keeps the
**	sharpness it was drawn at.
*/

function
	workspace_content_hint()
{
	const	plain = workspace.raster_live || workspace.raster_fresh > 0;
	const	style = workspace.content.style;

	if (workspace.content_plain === plain)
		return ;

	workspace.content_plain = plain;
	style.willChange = plain ? "auto" : "";
	style.animationName = plain ? "none" : "";
}

/*
**	Every write of the camera's transform goes through here: it has to be
**	important to stand over the hold animation.
*/

function
	workspace_camera_write(transform)
{
	workspace.content.style.setProperty("transform", transform, "important");
}

function
	workspace_bounds()
{
	let	min_x =  Infinity;
	let	min_y =  Infinity;
	let	max_x = -Infinity;
	let	max_y = -Infinity;
	let	found = false;

	for (const object of workspace.objects)
	{
		if (object.helper)
			continue ;

		min_x = Math.min(min_x, object.x);
		min_y = Math.min(min_y, object.y);
		max_x = Math.max(max_x, object.x + object.width);
		max_y = Math.max(max_y, object.y + object.height);
		found = true;
	}

	if (!found)
		return (null);

	return ({min_x: min_x, min_y: min_y, max_x: max_x, max_y: max_y});
}

function
	workspace_fit()
{
	const	view_w = workspace.viewport.clientWidth;
	const	view_h = workspace.viewport.clientHeight;

	if (view_w <= 0 || view_h <= 0)
	{
		requestAnimationFrame(workspace_fit);
		return ;
	}

	const	bounds = workspace_bounds();

	if (bounds === null)
	{
		workspace.camera.x = -view_w / 2;
		workspace.camera.y = -view_h / 2;
		workspace_zoom_set(1);
		workspace_bake(workspace.camera.zoom);
		return ;
	}

	const	world_w = bounds.max_x - bounds.min_x;
	const	world_h = bounds.max_y - bounds.min_y;
	const	avail_w = Math.max(1, view_w - SETTINGS.fit_padding * 2);
	const	avail_h = Math.max(1, view_h - SETTINGS.fit_padding * 2);
	const	zoom_w = world_w > 0 ? avail_w / world_w : Infinity;
	const	zoom_h = world_h > 0 ? avail_h / world_h : Infinity;
	let		zoom = Math.min(zoom_w, zoom_h);

	if (!isFinite(zoom))
		zoom = 1;

	zoom = Math.min(zoom, SETTINGS.fit_zoom_max);
	zoom = workspace_zoom_set(zoom);

	const	center_x = (bounds.min_x + bounds.max_x) / 2;
	const	center_y = (bounds.min_y + bounds.max_y) / 2;

	workspace.camera.x = center_x - (view_w / 2) / zoom;
	workspace.camera.y = center_y - (view_h / 2) / zoom;
	workspace_bake(workspace.camera.zoom);
}

function
	workspace_wheel_delta(event)
{
	let	scale = 1;

	if (event.deltaMode === 1)
		scale = 16;
	else if (event.deltaMode === 2)
		scale = workspace.viewport.clientHeight;

	return ({x: event.deltaX * scale, y: event.deltaY * scale});
}

function
	workspace_screen_to_world(client_x, client_y)
{
	const	rect = workspace_viewport_rect();

	return (
		{
			x: workspace.camera.x + (client_x - rect.left) / workspace.camera.zoom,
			y: workspace.camera.y + (client_y - rect.top)  / workspace.camera.zoom
		}
	);
}

function
	workspace_world_to_screen(world_x, world_y)
{
	const	zoom = workspace.camera.zoom;
	const	baked = workspace.baked_zoom || zoom;
	const	scale = zoom / baked;

	return (
		{
			x: workspace_snap(-workspace.camera.x * zoom) + workspace_snap_bake(world_x * baked) * scale,
			y: workspace_snap(-workspace.camera.y * zoom) + workspace_snap_bake(world_y * baked) * scale
		}
	);
}

/*
**	The viewport only moves or resizes with the window or the panels around
**	it, but reading its rectangle forces a layout whenever anything was
**	written before. It is read once and kept until it can have changed.
*/

const	VIEWPORT_RECT = {rect: null};

function
	workspace_viewport_rect()
{
	if (!VIEWPORT_RECT.rect)
	{
		const	rect = workspace.viewport.getBoundingClientRect();

		VIEWPORT_RECT.rect = {
			left: rect.left, top: rect.top,
			right: rect.right, bottom: rect.bottom,
			width: rect.width, height: rect.height,
			x: rect.left, y: rect.top
		};
	}

	return (VIEWPORT_RECT.rect);
}

function
	workspace_viewport_forget()
{
	VIEWPORT_RECT.rect = null;
}

window.addEventListener("resize", workspace_viewport_forget);
window.addEventListener("scroll", workspace_viewport_forget, true);

/*
**	The canvas never scrolls: the camera is what moves it. The browser still
**	scrolls a clipped box on its own to keep a text caret or a focused
**	element in sight, which would slide the content away from its grid,
**	frames and handles, so any such scroll is put straight back.
*/

function
	workspace_scroll_pin(event)
{
	const	node = event.target === document ? document.scrollingElement : event.target;

	if (
		node !== workspace.dom && node !== workspace.viewport &&
		node !== document.scrollingElement && node !== document.body
	)
		return ;

	if (node.scrollLeft || node.scrollTop)
	{
		node.scrollLeft = 0;
		node.scrollTop = 0;
	}
}

window.addEventListener("scroll", workspace_scroll_pin, true);

if (window.ResizeObserver)
	new ResizeObserver(workspace_viewport_forget).observe(workspace.viewport);

function
	workspace_visible_bounds(margin)
{
	const	rect = workspace_viewport_rect();
	const	a = workspace_screen_to_world(rect.left, rect.top);
	const	b = workspace_screen_to_world(rect.left + rect.width, rect.top + rect.height);
	const	view_w = Math.abs(b.x - a.x);
	const	view_h = Math.abs(b.y - a.y);
	const	pad = Math.min(
		(margin || 0) / workspace.camera.zoom,
		Math.max(view_w, view_h) * 0.25
	);

	return (
		{
			min_x: a.x - pad, min_y: a.y - pad,
			max_x: b.x + pad, max_y: b.y + pad
		}
	);
}

function
	workspace_pan_glide(dx, dy)
{
	const	speed = workspace.scroll_speed / workspace.camera.zoom;
	const	held = workspace.pan_goal && workspace.pan_goal.at + SETTINGS.pan_glide_hold > Date.now();
	const	from = held ? workspace.pan_goal : {x: workspace.camera.x, y: workspace.camera.y};

	workspace.pan_goal = {
		x: from.x + dx * speed,
		y: from.y + dy * speed,
		at: Date.now()
	};

	workspace_pan_run();
}

/*
**	Glides the camera toward workspace.pan_goal, a frame at a time (one
**	glide at a time; a new goal just retargets it).
*/

function
	workspace_pan_run()
{
	if (workspace.pan_glide)
		return ;

	let		last = {x: workspace.camera.x, y: workspace.camera.y};

	const	step = function()
	{
		const	aim = workspace.pan_goal;

		/*
		**	Moved by something else meanwhile (a drag of the view, say): that
		**	wins, the glide lets go.
		*/

		if (!aim || workspace.camera.x !== last.x || workspace.camera.y !== last.y)
		{
			workspace.pan_glide = 0;
			workspace.pan_goal = null;
			return ;
		}

		const	gx = aim.x - workspace.camera.x;
		const	gy = aim.y - workspace.camera.y;
		const	zoom = workspace.camera.zoom;

		if (Math.abs(gx) * zoom < 0.05 && Math.abs(gy) * zoom < 0.05)
		{
			workspace.camera.x = aim.x;
			workspace.camera.y = aim.y;
			workspace.pan_glide = 0;
			workspace.pan_goal = null;
			workspace_interact(true);
			workspace_update();
			return ;
		}

		workspace.camera.x += gx * SETTINGS.pan_glide;
		workspace.camera.y += gy * SETTINGS.pan_glide;
		last = {x: workspace.camera.x, y: workspace.camera.y};
		workspace_interact(true);
		workspace_update();
		workspace.pan_glide = requestAnimationFrame(step);
	};

	workspace.pan_glide = requestAnimationFrame(step);
}

/*
**	Glides the camera to a place (its top-left corner, in world units), the
**	same smooth way a wheel pan moves it.
*/

function
	workspace_pan_to(x, y)
{
	workspace.zoom_goal = null;
	workspace.pan_goal = {x: x, y: y, at: Date.now()};
	workspace_pan_run();
}

function
	workspace_zoom_glide(client_x, client_y, factor)
{
	workspace.pan_goal = null;

	const	rect = workspace_viewport_rect();
	const	goal = (
		workspace.zoom_goal &&
		workspace.zoom_goal.at + SETTINGS.zoom_glide_hold > Date.now()
		? workspace.zoom_goal.zoom
		: workspace.camera.zoom
	);

	workspace.zoom_goal = {
		zoom: workspace_zoom_clamp(goal * factor),
		x: client_x - rect.left,
		y: client_y - rect.top,
		world: workspace_screen_to_world(client_x, client_y),
		at: Date.now()
	};

	if (workspace.zoom_glide)
		return ;

	const	step = function()
	{
		const	aim = workspace.zoom_goal;

		if (!aim)
		{
			workspace.zoom_glide = 0;
			return ;
		}

		const	gap = Math.log(aim.zoom / workspace.camera.zoom);
		const	next = Math.abs(gap) < 0.0005
			? aim.zoom
			: workspace.camera.zoom * Math.exp(gap * SETTINGS.zoom_glide);

		workspace_raster_live(
			workspace.camera.zoom > 1 || (workspace.raster_zoom || 1) > 1
		);
		workspace_zoom_set(next);
		workspace.camera.x = aim.world.x - aim.x / workspace.camera.zoom;
		workspace.camera.y = aim.world.y - aim.y / workspace.camera.zoom;
		workspace_interact(true);
		workspace_update();

		if (workspace.camera.zoom === aim.zoom)
		{
			workspace.zoom_glide = 0;
			workspace.zoom_goal = null;
			workspace_raster_live(false);
			workspace_bake_schedule();
			return ;
		}

		workspace.zoom_glide = requestAnimationFrame(step);
	};

	workspace.zoom_glide = requestAnimationFrame(step);
}

function
	workspace_zoom_at(client_x, client_y, factor)
{
	const	rect = workspace_viewport_rect();
	const	mouse_x = client_x - rect.left;
	const	mouse_y = client_y - rect.top;
	const	world = workspace_screen_to_world(client_x, client_y);

	workspace_zoom_set(workspace.camera.zoom * factor);
	workspace.camera.x = world.x - mouse_x / workspace.camera.zoom;
	workspace.camera.y = world.y - mouse_y / workspace.camera.zoom;
	workspace_interact(true);
	workspace_update();
	workspace_bake_schedule();
}

function
	workspace_pan_start(event)
{
	if (event.button !== 1 && !(event.button === 0 && workspace.space))
		return ;

	workspace.pan_goal = null;
	workspace.zoom_goal = null;
	event.preventDefault();
	workspace.is_panning     = true;
	workspace.pan_pointer_id = event.pointerId;
	workspace.pan_start_x = event.clientX;
	workspace.pan_start_y = event.clientY;
	workspace.camera_start_x = workspace.camera.x;
	workspace.camera_start_y = workspace.camera.y;
	workspace.shield.style.cursor = "";
	workspace.shield.classList.add("is_panning");

	if (workspace.shield.setPointerCapture)
		workspace.shield.setPointerCapture(event.pointerId);
}

function
	workspace_pan_move(event)
{
	if (!workspace.is_panning)
		return ;

	const	dx = event.clientX - workspace.pan_start_x;
	const	dy = event.clientY - workspace.pan_start_y;

	workspace.camera.x = workspace.camera_start_x - dx / workspace.camera.zoom;
	workspace.camera.y = workspace.camera_start_y - dy / workspace.camera.zoom;
	workspace_interact(true);
	workspace_update();
}

function
	workspace_pan_end(event)
{
	if (!workspace.is_panning)
		return ;

	workspace.is_panning = false;
	workspace.shield.classList.remove("is_panning");

	if (
		workspace.shield.releasePointerCapture &&
		workspace.pan_pointer_id !== null &&
		workspace.shield.hasPointerCapture(workspace.pan_pointer_id)
	)
		workspace.shield.releasePointerCapture(workspace.pan_pointer_id);

	workspace.pan_pointer_id = null;
}

workspace.viewport.addEventListener("pointerdown", workspace_pan_start);
workspace.viewport.addEventListener("pointermove", workspace_pan_move);
workspace.viewport.addEventListener("pointerup", workspace_pan_end);
workspace.viewport.addEventListener("pointercancel", workspace_pan_end);
workspace.viewport.addEventListener(
	"auxclick",
	function(event)
	{
		if (event.button === 1)
			event.preventDefault();
	}
);

function
	workspace_wheel(event)
{
	event.preventDefault();

	if (workspace.is_panning)
		return ;

	const	delta = workspace_wheel_delta(event);

	if (event.ctrlKey || event.metaKey)
	{
		workspace_zoom_glide(
			event.clientX,
			event.clientY,
			Math.exp(-delta.y * SETTINGS.zoom_speed)
		);
		return ;
	}

	let	dx = delta.x;
	let	dy = delta.y;

	if (event.shiftKey && dx === 0)
	{
		dx = dy;
		dy = 0;
	}

	if (
		typeof(editor_scroll_at) === "function" &&
		editor_scroll_at(event.clientX, event.clientY, dx, dy)
	)
		return ;

	workspace_pan_glide(dx, dy);
}

/*
**	The wheel is heard on the shield, not on the viewport: under an element
**	with a wheel listener that may cancel, Chrome marks every box as a wheel
**	area (see #shield in style.css). Anything else in the viewport that
**	takes the pointer itself is bound on its own (workspace_wheel_bind).
*/

function
	workspace_wheel_bind(node, on)
{
	if (!node || !node.addEventListener)
		return ;

	if (on === false)
		node.removeEventListener("wheel", workspace_wheel, {passive: false});
	else
		node.addEventListener("wheel", workspace_wheel, {passive: false});
}

function
	workspace_shield_make()
{
	let	shield = document.getElementById("shield");

	if (!shield)
	{
		shield = document.createElement("div");
		shield.id = "shield";
		workspace.dom.insertBefore(shield, workspace.dom.firstChild);
	}

	workspace.shield = shield;
	workspace_wheel_bind(shield);
}

workspace_shield_make();

/*
**	The backdrop (see #backdrop in style.css) is kept around the part of the
**	canvas that is shown: refitted when that part leaves it, or has become
**	much smaller than it (zooming in). Moving it draws the canvas layer
**	anew, so it is made larger than needed and left alone as long as it can
**	be.
**
**	Its corner is where the layer starts, and the layer is drawn on a grid
**	of pixels counted from there. If that grid falls between the pixels of
**	the screen, the whole canvas is blurred a little when it is put on it.
**	The corner has to be a whole canvas pixel (Chrome rounds a layer out to
**	those), so among the ones near the wanted place, the one that lands
**	closest to a whole screen pixel at this zoom is taken
**	(workspace_backdrop_edge).
*/

const	BACKDROP = {reach: 2048, near: 0.002};

function
	workspace_backdrop_edge(value, grid)
{
	const	start = Math.floor(value);
	let		best = start;
	let		least = Infinity;

	for (let i = 0; i < BACKDROP.reach; i++)
	{
		const	at = (start - i) * grid;
		const	off = Math.abs(at - Math.round(at));

		if (off < least)
		{
			least = off;
			best = start - i;

			if (off < BACKDROP.near)
				break ;
		}
	}

	return (best);
}

function
	workspace_backdrop_fit(found)
{
	const	region = workspace_visible_bounds(SETTINGS.cull_margin);
	let		node = workspace.backdrop;

	if (!node)
	{
		node = document.createElement("div");
		node.id = "backdrop";
		workspace.content.insertBefore(node, workspace.content.firstChild);
		workspace.backdrop = node;
		workspace.backdrop_box = null;
	}

	const	box = workspace.backdrop_box;
	const	width = region.max_x - region.min_x;
	const	height = region.max_y - region.min_y;

	if (!(width > 0) || !(height > 0))
		return ;

	/*
	**	What is shown sticks out of the part in view (objects only partly in
	**	it): the box holds those too, as far as a view away, so that none of
	**	them moves the corner of the layer.
	*/

	const	want = {min_x: region.min_x, min_y: region.min_y, max_x: region.max_x, max_y: region.max_y};

	for (const object of found)
	{
		const	at = object.parent ? null : object.spatial_box;

		if (!at)
			continue ;

		want.min_x = Math.min(want.min_x, Math.max(at.min_x, region.min_x - width));
		want.min_y = Math.min(want.min_y, Math.max(at.min_y, region.min_y - height));
		want.max_x = Math.max(want.max_x, Math.min(at.max_x, region.max_x + width));
		want.max_y = Math.max(want.max_y, Math.min(at.max_y, region.max_y + height));
	}

	const	grid = workspace.camera.zoom * (workspace.dpr || 1);
	const	holds = (
		box && box.min_x <= want.min_x && box.min_y <= want.min_y &&
		box.max_x >= want.max_x && box.max_y >= want.max_y
	);

	if (
		holds && box.grid === grid &&
		box.max_x - box.min_x <= width * 8 + BACKDROP.reach &&
		box.max_y - box.min_y <= height * 8 + BACKDROP.reach
	)
		return ;

	/*
	**	While the view only glides to another zoom, the old box does as long
	**	as it holds what is shown: it is put on the new grid once, at the
	**	end (workspace_bake_view), not on every step.
	*/

	if (holds && box.grid !== grid && workspace.zoom_glide)
		return ;

	const	next = {
		min_x: workspace_backdrop_edge(want.min_x - width, grid),
		min_y: workspace_backdrop_edge(want.min_y - height, grid),
		max_x: Math.ceil(want.max_x + width),
		max_y: Math.ceil(want.max_y + height),
		grid: grid
	};

	workspace.backdrop_box = next;
	node.style.left = next.min_x + "px";
	node.style.top = next.min_y + "px";
	node.style.width = (next.max_x - next.min_x) + "px";
	node.style.height = (next.max_y - next.min_y) + "px";
	workspace_tiles_recut();
}

/*
**	The shield drops behind the content while something in it has to take
**	the pointer itself. Asked on every editor change, and by hand before
**	anything that needs the browser to find a place in a text.
*/

function
	workspace_shield_wanted()
{
	if (typeof(editor) === "undefined")
		return (true);

	if (editor.editing_text || editor.media)
		return (false);

	return (!(editor.scope && editor.scope.type === "page" && editor.scope.live));
}

function
	workspace_shield_sync()
{
	const	open = !workspace_shield_wanted();

	if (open === workspace.open)
		return ;

	workspace.open = open;
	workspace.viewport.classList.toggle("vu_open", open);
}

/*
**	A grid layer is one cell larger than the view and slid by less than a
**	cell, so panning only moves a composited layer instead of repainting
**	the tiles. The slide is kept to whole device pixels: a layer moved by a
**	fraction is resampled, which blurs the dots (half a pixel off at most,
**	and never adding up).
*/

function
	workspace_grid_place(node, cell, tx, ty)
{
	if (node.grid_cell !== cell)
	{
		node.grid_cell = cell;
		node.style.width = "calc(100% + " + cell + "px)";
		node.style.height = "calc(100% + " + cell + "px)";
	}

	const	dpr = workspace.dpr || 1;
	const	dx = Math.round((((tx % cell) + cell) % cell - cell) * dpr) / dpr;
	const	dy = Math.round((((ty % cell) + cell) % cell - cell) * dpr) / dpr;

	/* Important, over the hold animation (see #content in style.css). */

	node.style.setProperty("transform", "translate(" + dx + "px, " + dy + "px)", "important");
}

function
	workspace_pixels_update(zoom, tx, ty)
{
	const	cell = zoom;
	const	min  = SETTINGS.pixel_grid_min_cell;

	if (!SETTINGS.pixel_grid)
	{
		workspace.pixels.style.display = "none";
		return ;
	}

	workspace.pixels.style.display = "block";

	if (cell < min)
	{
		workspace.pixels.style.opacity = "0";
		return ;
	}

	/*
	**	Faded in slowly (squared): small pixels get faint lines, not thick
	**	looking ones.
	*/

	const	grow  = Math.min(1, (cell - min) / Math.max(1, SETTINGS.pixel_grid_full_cell - min));
	const	ramp  = grow * grow;
	const	line  = 1 / workspace.dpr;

	/*
	**	Adaptive: the lines are drawn from what is under them, dark over
	**	light pixels and light over dark ones (the backdrop turned grey,
	**	pushed to black or white and inverted, seen only through the grid
	**	lines). The strength is the element's opacity.
	*/

	if (SETTINGS.pixel_grid_adaptive)
	{
		const	mask = (
			"linear-gradient(to right, #000 0px, #000 " + line + "px, transparent " + line + "px), " +
			"linear-gradient(to bottom, #000 0px, #000 " + line + "px, transparent " + line + "px)"
		);
		const	size = cell + "px " + cell + "px";
		const	style = workspace.pixels.style;

		if (mask !== workspace.pixels_image)
		{
			style.backgroundImage = "none";
			style.webkitMaskImage = mask;
			style.maskImage = mask;
			style.backdropFilter = "grayscale(1) contrast(100) invert(1)";
			style.webkitBackdropFilter = style.backdropFilter;
			workspace.pixels_image = mask;
		}

		style.opacity = (SETTINGS.pixel_grid_adaptive_alpha * ramp).toFixed(3);
		style.webkitMaskSize = size;
		style.maskSize = size;
		workspace_grid_place(workspace.pixels, cell, tx, ty);
		return ;
	}

	workspace.pixels.style.opacity = "1";

	const	color = (
		"rgba(" + SETTINGS.pixel_grid_color + ", " +
		(SETTINGS.pixel_grid_alpha * ramp).toFixed(3) + ")"
	);

	const	image = (
		"linear-gradient(to right, " + color + " 0px, " + color + " " +
			line + "px, transparent " + line + "px), " +
		"linear-gradient(to bottom, " + color + " 0px, " + color + " " +
			line + "px, transparent " + line + "px)"
	);

	if (image !== workspace.pixels_image)
	{
		workspace.pixels.style.backgroundImage = image;
		workspace.pixels.style.maskImage = "none";
		workspace.pixels.style.webkitMaskImage = "none";
		workspace.pixels.style.backdropFilter = "none";
		workspace.pixels_image = image;
	}

	workspace.pixels.style.backgroundSize = cell + "px " + cell + "px";
	workspace_grid_place(workspace.pixels, cell, tx, ty);
}

function
	workspace_available_objects(margin)
{
	const	bounds = workspace_visible_bounds(margin || 0);
	const	out = [];
	const	collect = function(list, region)
	{
		const	parent = list.length ? list[0].parent : null;
		const	candidates = (
			typeof(spatial_query) === "function"
			? spatial_query(
				parent, region.min_x, region.min_y,
				region.max_x, region.max_y
			)
			: list
		);

		for (const object of candidates)
		{
			if ((object.parent || null) !== parent || object.detached || object.released)
				continue ;

			const	box = object.spatial_box;

			if (!box)
				continue ;

			if (
				box.max_x < region.min_x || box.min_x > region.max_x ||
				box.max_y < region.min_y || box.min_y > region.max_y
			)
				continue ;

			out.push(object);

			if (!object.children || !object.children.length)
				continue ;

			if (object.type === "page")
			{
				collect(
					object.children,
					{
						min_x: region.min_x - box.min_x,
						min_y: region.min_y - box.min_y,
						max_x: region.max_x - box.min_x,
						max_y: region.max_y - box.min_y
					}
				);
			}
			else
				collect(object.children, region);
		}
	};

	collect(workspace.objects, bounds);
	return (out);
}

function
	workspace_bake_stamp(object, stamp)
{
	object.bake_stamp = stamp;

	for (const child of object.children)
		workspace_bake_stamp(child, stamp);
}

function
	workspace_stage(object)
{
	if (object.staged)
		return ;

	object.staged = true;
	workspace.work_queue.push(object);
}

function
	workspace_bake_view()
{
	const	stamp = (workspace.bake_stamp || 0) + 1;

	workspace.bake_stamp = stamp;
	workspace.baked_zoom = 1;
	workspace.baked_fine = workspace_fine();
	workspace.snap_zoom = workspace.camera.zoom;

	const	found = workspace_available_objects(SETTINGS.cull_margin);

	workspace_backdrop_fit(found);

	for (const object of found)
	{
		if (object.bake_exact)
			workspace_bake_stamp(object, stamp);
		else
			workspace_stage(object);
	}

	workspace_cull_pump();
	workspace_update();
}

/*
**	Culling.
**
**	Objects well outside the camera get the off_view class, which takes them
**	out of rendering altogether (display: none): no style, layout, paint,
**	hit testing or resize tracking is spent on them, however many there are.
**	Only the objects that are shown, plus the ones found in view, are visited
**	on each pass, so a pass costs what is on screen, not the whole scene.
**
**	A hidden node has no geometry to read, so anything that is selected,
**	hovered, edited or scoped (and everything above and below it) stays
**	shown, and workspace_cull_wake brings an object back before it is read.
*/

function
	workspace_tree_changed()
{
	workspace.tree_version++;
}

function
	workspace_cull_enter(object)
{
	if (object.culled)
		return ;

	workspace.cull_shown.add(object);
	workspace.cull_dirty = true;

	if (workspace.cull_timer === null && typeof(workspace_cull_pump) === "function")
		workspace_cull_pump();
}

function
	workspace_cull_awake()
{
	const	awake = new Set();

	if (typeof(editor) === "undefined")
		return (awake);

	const	lift = function(object)
	{
		for (let node = object; node && !awake.has(node); node = node.parent)
			awake.add(node);
	};
	const	sink = function(object)
	{
		awake.add(object);

		for (const child of object.children)
			sink(child);
	};
	const	hold = function(object)
	{
		if (!object)
			return ;

		lift(object);
		sink(object);
	};

	for (const object of editor.selection)
		hold(object);

	if (editor.clone_sources)
		for (const object of editor.clone_sources)
			hold(object);

	if (editor.clone_job)
		for (const object of editor.clone_job.copies)
			hold(object);

	hold(editor.hover);
	hold(editor.scope);
	hold(editor.drop_target);

	if (editor.editing_text)
		hold(editor.editing_text.object);

	return (awake);
}

function
	workspace_cull_wake(object)
{
	if (!object)
		return ;

	const	chain = [];

	for (let node = object.parent; node; node = node.parent)
		chain.unshift(node);

	for (const node of chain)
		workspace_cull_show_now(node);

	const	sink = function(node)
	{
		workspace_cull_show_now(node);

		for (const child of node.children)
			sink(child);
	};

	sink(object);
}

function
	workspace_cull_show_now(object)
{
	if (object.culled)
		workspace_cull_show(object);

	if (object.bake_stale && object.dom)
		workspace_bake_subtree(object);
}

function
	workspace_cull_wake_all(objects)
{
	for (const object of objects)
		workspace_cull_wake(object);
}

function
	workspace_cull_show(object)
{
	const	node = object.dom;

	object.queued = false;

	if (!node || !object.culled)
		return ;

	object.culled = false;
	object.view_miss = 0;
	workspace.cull_shown.add(object);
	node.classList.remove("off_view");

	if (!object.parent && workspace_tile_is(node.parentNode))
		workspace_tile_dirty(node.parentNode);

	if (object.sizer)
		object.sizer.observe(node);

	if (object.watcher)
		object.watcher.takeRecords();

	if (object.bake_stale || (!object.bake_exact && object.bake_stamp !== workspace.bake_stamp))
		workspace_stage(object);
}

function
	workspace_cull_hide(object)
{
	const	node = object.dom;

	object.queued = false;

	if (!node || object.culled)
		return ;

	object.culled = true;
	workspace.cull_shown.delete(object);

	if (object.sizer)
		object.sizer.unobserve(node);

	node.classList.add("off_view");

	if (!object.parent && workspace_tile_is(node.parentNode))
		workspace_tile_dirty(node.parentNode);

	if (object.watcher)
		object.watcher.takeRecords();
}

function
	workspace_cull_queue(object)
{
	if (object.queued)
		return ;

	object.queued = true;
	workspace.cull_queue.push(object);
}

/*
**	Objects are shown some way past the view (the margin), so the view can
**	move a part of that before anything has to be looked at again.
*/

function
	workspace_cull_moved()
{
	const	slack = workspace.cull_slack || 0;

	return (
		workspace.cull_zoom !== workspace.camera.zoom ||
		Math.abs(workspace.cull_x - workspace.camera.x) > slack ||
		Math.abs(workspace.cull_y - workspace.camera.y) > slack
	);
}

function
	workspace_cull_drain()
{
	if (workspace.painting)
		return ;

	const	live = (
		workspace.zoom_glide || workspace.pan_glide || workspace.is_panning
	);
	const	now = Date.now();

	if (
		(workspace_cull_moved() || workspace.cull_dirty) &&
		(!live || now - (workspace.cull_at || 0) >= SETTINGS.cull_live_ms)
	)
	{
		workspace.cull_at = now;

		const	found = workspace_available_objects(SETTINGS.cull_margin);

		workspace_backdrop_fit(found);

		if (typeof(available_objects) !== "undefined")
		{
			available_objects.length = 0;

			for (const object of found)
				available_objects.push(object);

			on_available_objects_changed();
		}

		workspace_cull(found);
	}

	const	queue = workspace.cull_queue;
	const	work = workspace.work_queue;

	let	budget = SETTINGS.cull_show_budget;
	let	head = 0;

	while (head < queue.length && budget > 0)
	{
		const	object = queue[head++];

		object.queued = false;

		if (!object.dom || !object.dom.isConnected)
			continue ;

		if (object.view_miss > SETTINGS.cull_grace)
			continue ;

		budget--;
		workspace_cull_show(object);
	}

	queue.splice(0, head);

	let	bakes = workspace.interacting ? SETTINGS.cull_bake_budget_live : SETTINGS.cull_bake_budget;

	head = 0;

	while (head < work.length && bakes > 0)
	{
		const	object = work[head++];

		object.staged = false;

		if (!object.dom || !object.dom.isConnected || object.culled)
			continue ;

		if (!object.bake_stale && (object.bake_stamp === workspace.bake_stamp || object.bake_exact))
			continue ;

		bakes--;
		workspace_bake_subtree(object);
		workspace_bake_stamp(object, workspace.bake_stamp);
	}

	work.splice(0, head);

	if (TILES.crowded)
		workspace_tiles_order();

	workspace_tiles_flush();

	if (!queue.length && !work.length && !workspace_cull_moved() && !workspace.cull_dirty)
		workspace_cull_stop();
}

function
	workspace_cull_pump()
{
	if (workspace.cull_timer === null)
		workspace.cull_timer = setInterval(workspace_cull_drain, SETTINGS.cull_tick);
}

function
	workspace_cull_stop()
{
	if (workspace.cull_timer === null)
		return ;

	clearInterval(workspace.cull_timer);
	workspace.cull_timer = null;
}

function
	workspace_cull_one(object, stamp, awake)
{
	/* In view, shown and baked, as nearly all of them are on any pass. */

	if (
		object.view_mark === stamp && !object.culled && !object.bake_stale &&
		(object.bake_exact || object.bake_stamp === workspace.bake_stamp) &&
		object.dom && !object.detached && !object.released
	)
	{
		object.view_miss = 0;
		return ;
	}

	const	node = object.dom;

	if (!node || object.detached || object.released || !node.isConnected)
	{
		workspace.cull_shown.delete(object);
		return ;
	}

	/* The text being edited is among the awake ones. */

	const	keep = object.flow || object.type === "page" || awake.has(object);

	if (object.view_mark === stamp)
		object.view_miss = 0;
	else
		object.view_miss = (object.view_miss || 0) + 1;

	let	off = !keep && object.view_miss > SETTINGS.cull_grace;

	/* Still shown though out of view: looked at again, moving or not. */

	if (!keep && !off && object.view_miss > 0 && !object.culled)
		workspace.cull_dirty = true;

	if (off && !object.culled && workspace.hide_budget <= 0)
	{
		off = false;
		workspace.cull_dirty = true;
	}

	if (off)
	{
		if (!object.culled)
			workspace.hide_budget--;

		workspace_cull_hide(object);
	}
	else if (object.culled)
	{
		if (keep || workspace.show_budget > 0)
		{
			workspace.show_budget--;
			workspace_cull_show(object);
		}
		else
			workspace_cull_queue(object);
	}

	if (
		!off && !object.culled &&
		(object.bake_stale || (!object.bake_exact && object.bake_stamp !== workspace.bake_stamp))
	)
	{
		if (workspace.bake_budget > 0)
		{
			workspace.bake_budget--;
			workspace_bake_subtree(object);
			workspace_bake_stamp(object, workspace.bake_stamp);
		}
		else
			workspace_stage(object);
	}
}

function
	workspace_cull(found)
{
	if (!SETTINGS.cull_offscreen || workspace.painting)
		return ;

	const	stamp = (workspace.view_stamp || 0) + 1;

	workspace.view_stamp = stamp;
	workspace.bake_budget = workspace.interacting ? SETTINGS.cull_bake_budget_live : SETTINGS.cull_bake_budget;
	workspace.show_budget = SETTINGS.cull_show_budget;
	workspace.hide_budget = SETTINGS.cull_hide_budget;
	workspace.cull_zoom = workspace.camera.zoom;
	workspace.cull_x = workspace.camera.x;
	workspace.cull_y = workspace.camera.y;
	workspace.cull_dirty = false;

	const	view = workspace_visible_bounds(0);
	const	wide = workspace_visible_bounds(SETTINGS.cull_margin);

	workspace.cull_slack = (view.min_x - wide.min_x) / 4;

	for (const object of found)
		object.view_mark = stamp;

	/*
	**	Each object once: the ones found, then the shown ones that were not
	**	(leaving the view), then the awake ones that are neither.
	*/

	const	awake = workspace_cull_awake();
	const	rest = [];

	for (const object of workspace.cull_shown)
	{
		if (object.view_mark !== stamp)
			rest.push(object);
	}

	for (const object of awake)
	{
		if (object.view_mark !== stamp && !workspace.cull_shown.has(object))
			rest.push(object);
	}

	for (const object of found)
		workspace_cull_one(object, stamp, awake);

	for (const object of rest)
		workspace_cull_one(object, stamp, awake);

	workspace_cull_pump();
}

function
	workspace_update()
{
	if (workspace.baked_fine !== undefined && !workspace.painting && workspace_fine() !== workspace.baked_fine)
	{
		workspace_bake();
		return ;
	}

	if (!workspace.painting && workspace.snap_zoom &&
		Math.abs(Math.log(workspace.camera.zoom / workspace.snap_zoom)) > 0.05)
	{
		workspace.snap_zoom = workspace.camera.zoom;
		workspace.bake_stamp = (workspace.bake_stamp || 0) + 1;
		workspace_bake_schedule();
	}

	const	zoom = workspace.camera.zoom;
	const	step = workspace_grid_step(zoom, 12);
	const	grid_size = step * zoom;
	const	scale = zoom / workspace.baked_zoom;
	const	tx = workspace_snap(-workspace.camera.x * zoom);
	const	ty = workspace_snap(-workspace.camera.y * zoom);

	if (workspace.grid.grid_cell !== grid_size)
		workspace.grid.style.backgroundSize = grid_size + "px " + grid_size + "px";

	workspace_grid_place(workspace.grid, grid_size, tx, ty);
	workspace_camera_write("translate(" + tx + "px, " + ty + "px) scale(" + scale + ")");
	workspace_tiles_flush();
	workspace.content_scale = scale;
	workspace_pixels_update(zoom, tx, ty);

	workspace_cull_pump();

	/*
	**	The UI hears of every change of zoom (each step of a glide too), once
	**	the view shows it.
	*/

	if (zoom !== workspace.told_zoom && typeof(on_resize) === "function")
	{
		const	was = workspace.told_zoom;

		workspace.told_zoom = zoom;
		on_resize(zoom, was);
	}

	if (typeof(editor_notify) === "function")
		editor_notify();
}

function
	workspace_interact(active)
{
	if (workspace.interact_timer !== null)
	{
		clearTimeout(workspace.interact_timer);
		workspace.interact_timer = null;
	}

	if (active)
	{
		if (!workspace.interacting && SETTINGS.simplify_while_interacting)
		{
			workspace.interacting = true;
			workspace.viewport.classList.add("is_interacting");
		}

		workspace.interact_timer = setTimeout(
			function(){workspace_interact(false);},
			SETTINGS.interact_release
		);

		return ;
	}

	if (!workspace.interacting)
		return ;

	workspace.interacting = false;
	workspace.viewport.classList.remove("is_interacting");
}

function
	workspace_space_apply(active)
{
	if (workspace.space === active)
		return ;

	workspace.space = active;
	workspace.shield.style.cursor = "";

	if (active)
		workspace.shield.classList.add("is_space");
	else
		workspace.shield.classList.remove("is_space");
}

function
	workspace_space_busy()
{
	if (typeof(editor) === "undefined")
		return (false);

	return (!!editor.editing_text || editor.mode !== "idle" || editor.pointer_id !== null);
}

function
	workspace_space_sync()
{
	workspace_space_apply((workspace.space_held || workspace.hand) && !workspace_space_busy());
}

function
	workspace_space_down(event)
{
	if (event.code !== "Space")
		return ;

	if (typeof(editor) !== "undefined" && editor.editing_text)
		return ;

	event.preventDefault();
	workspace.space_held = true;
	workspace_space_sync();

	if (typeof(editor_replay_pointer) === "function")
		editor_replay_pointer();
}

function
	workspace_space_up(event)
{
	if (event.code !== "Space")
		return ;

	workspace.space_held = false;
	workspace_space_sync();

	if (typeof(editor_replay_pointer) === "function")
		editor_replay_pointer();
}

window.addEventListener("keydown", workspace_space_down);
window.addEventListener("keyup", workspace_space_up);
window.addEventListener(
	"blur",
	function()
	{
		workspace.space_held = false;
		workspace_space_sync();
	}
);

window.addEventListener("resize", workspace_update);
workspace_dpr_watch();
