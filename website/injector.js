/*
**	Visual Universe on any page. A bookmark with this address adds this
**	file to the page that is open:
**
**	javascript:void(document.documentElement.appendChild(document.createElement("script")).src="https://visual-universe.com/website/injector.js?t="+Date.now())
**
**	The ?t= of the click makes every address new, so the newest files are
**	loaded, never a cached copy.
**
**	The first click zooms out of the page into the workspace, the next one
**	zooms back in. The page on the canvas is the page itself: it is not
**	copied and not put in a frame. The editor is the one in a frame: it
**	runs as it is, in a see-through frame over the page (a document of its
**	own, so its names and styles never meet the page's), and this file
**	keeps the page moving with the editor's camera.
**
**	This file is loaded twice: by the page (the outside part) and, as the
**	last script in the editor's frame, by the editor (the inside part).
**	Everything that is only about being on someone else's page is here,
**	nothing of it is in the editor.
*/

(function()
{
	const	INJECTOR = {
		editor: "../visual_universe/",	/* where the editor is, from this file */
		mark: "data-visual-universe",
		zoom: 0.6,					/* how far the first click zooms out */
		travel: 650,				/* ms, zooming out and back in */
		fade: 260,					/* ms, the editor appearing and leaving */
		color: "#161616",			/* the workspace, until the editor tells its own */
		inline: [					/* what a text may have inside it and stay a text */
			"SPAN", "A", "B", "I", "EM", "STRONG", "SMALL", "U", "S", "SUB",
			"SUP", "CODE", "BR", "LABEL", "TIME", "ABBR", "MARK", "FONT",
			"WBR", "Q", "CITE", "KBD", "SAMP", "VAR"
		],
		leave: ["SCRIPT", "STYLE", "LINK", "META", "NOSCRIPT", "HEAD", "TITLE"],
		skip: [						/* of the editor's head, not wanted in the frame */
			"title", "base", "link[rel=icon]", "link[rel=canonical]",
			"meta[name]", "script:not([src])"
		]
	};

	/*
	**	========================================================================
	**	The inside part: in the editor's frame, after the editor's own files.
	**	========================================================================
	*/

	function
		inside_frame()
	{
		try
		{
			const	frame = window.frameElement;

			return (frame && frame.getAttribute(INJECTOR.mark) === "frame" ? frame : null);
		}
		catch (error)
		{
			return (null);
		}
	}

	function
		inside_start()
	{
		const	outside = window.parent.visual_universe_injector;

		/* The editor's files may have been stopped by the page (its id "workspace" is still there). */

		if (!outside || typeof(workspace_camera_write) !== "function")
			return ;

		const	color = getComputedStyle(workspace.viewport).backgroundColor;
		const	dots = getComputedStyle(workspace.grid).backgroundImage;

		/*
		**	The frame has to be see-through, and the dot grid would lie over
		**	the page: the outside part draws both under the page instead.
		*/

		workspace.viewport.style.setProperty("background-color", "transparent", "important");
		workspace.grid.style.setProperty("display", "none", "important");

		/* The page follows every move of the editor's camera. */

		const	camera_write = workspace_camera_write;
		const	content_hint = workspace_content_hint;

		workspace_camera_write = function(transform)
		{
			const	ratio = workspace.dpr || 1;
			const	zoom = workspace.camera.zoom;
			const	cell = workspace.grid.grid_cell || 20;
			const	tx = workspace_snap(-workspace.camera.x * zoom);
			const	ty = workspace_snap(-workspace.camera.y * zoom);

			camera_write(transform);
			outside.place(
				{
					tx: tx,
					ty: ty,
					x: workspace.camera.x,
					y: workspace.camera.y,
					zoom: zoom,
					cell: cell,
					dx: Math.round((((tx % cell) + cell) % cell) * ratio) / ratio,
					dy: Math.round((((ty % cell) + cell) % cell) * ratio) / ratio
				}
			);
		};

		/* And is drawn anew when the editor's own canvas is (a zoom). */

		workspace_content_hint = function()
		{
			content_hint();
			outside.hint(!!workspace.content_plain);
		};

		const	page = inside_page(outside);

		outside.ready(
			{
				color: color,
				dots: dots,
				page: page.dom,

				/* Nothing is left half done when the editor leaves the screen. */

				rest: function()
				{
					if (editor.editing_text)
						editor_text_edit_end();

					if (editor.media)
						editor_media_end();
				},
				focus_end: function()
				{
					editor_media_end();
					editor_sync_media_focus();
				},
				scrolled: function()
				{
					EDITOR_SCROLL_CACHE.map = null;
					workspace_bake_subtree(page);
					editor_notify();
				},
				wheel: function(event)
				{
					workspace.shield.dispatchEvent(
						new WheelEvent(
							"wheel",
							Object.assign({bubbles: true, cancelable: true}, event)
						)
					);
				},
				size: function(width, height)
				{
					if (page.width !== width || page.height !== height)
					{
						page.width = width;
						page.height = height;
						layout_commit(page);
						workspace_bake_objects([page]);
						editor_notify();
					}
				},
				camera: function(x, y, zoom)
				{
					workspace.zoom_goal = null;
					workspace.pan_goal = null;
					workspace.camera.x = x;
					workspace.camera.y = y;
					workspace_zoom_set(zoom);
					workspace_bake(workspace.camera.zoom);
					workspace_update();
					outside.hint(!!workspace.content_plain);
				}
			}
		);
	}

	/*
	**	The page as an object of the editor. To the editor it is one of its
	**	own pages: a frame on the canvas with a document in it. The frame is
	**	an empty one that is never seen, and the document it answers with
	**	is the page's (the outside part makes the page measure like one, see
	**	outside_mask).
	*/

	function
		inside_page(outside)
	{
		const	view = window.parent;
		const	doc = view.document;
		const	size = outside.size();
		const	page = workspace_object_create(
			"page", {x: 0, y: 0, width: size.width, height: size.height}, null
		);

		Object.defineProperty(page.dom, "contentDocument", {configurable: true, get: function(){return (doc);}});
		Object.defineProperty(page.dom, "contentWindow", {configurable: true, get: function(){return (view);}});

		/*
		**	Never seen: by a rule, not by its style, which the editor reads
		**	back as the object's own (a style changed from outside).
		*/

		const	rule = document.createElement("style");

		rule.textContent = "iframe[" + INJECTOR.mark + "=\"page\"]{visibility:hidden !important}";
		document.head.appendChild(rule);
		page.dom.setAttribute(INJECTOR.mark, "page");
		page.written = true;
		page.host = doc.body;
		page.doc = doc;
		page.injected = true;

		/*
		**	The editor writes a new document into a page it thinks is empty,
		**	puts back its HTML after some moves and stops its animations
		**	while it is not worked in. None of that may happen to this one.
		*/

		const	page_host = workspace_page_host;
		const	page_freeze = workspace_page_freeze;
		const	page_snapshot = editor_page_snapshot;

		workspace_page_host = function(object)
		{
			if (object !== page)
				return (page_host(object));

			page.written = true;
			page.host = doc.body;
			page.doc = doc;
			return (page.host);
		};

		workspace_page_freeze = function(object, frozen)
		{
			return (object === page ? false : page_freeze(object, frozen));
		};

		editor_page_snapshot = function(object)
		{
			return (page_snapshot(object).filter(function(entry){return (entry.object !== page);}));
		};

		/*
		**	The page itself does not turn (a window does not): no turning
		**	handles, no pivot point, no turning by value while it is
		**	selected. What is in it turns as anything else does.
		*/

		const	in_page = function(object)
		{
			return (object === page);
		};
		const	page_picked = function()
		{
			return (editor.selection.indexOf(page) >= 0);
		};
		const	rotate_zones = editor_rotate_zones;
		const	set_rotation = editor_set_rotation;

		editor_rotate_zones = function(frame)
		{
			return (page_picked() ? [] : rotate_zones(frame));
		};

		editor_set_rotation = function(object, degrees)
		{
			return (in_page(object) ? undefined : set_rotation(object, degrees));
		};

		if (typeof(pivot_shown) === "function")
		{
			const	shown = pivot_shown;

			pivot_shown = function()
			{
				return (page_picked() ? false : shown());
			};
		}

		/* Where it is and how wide: the real page follows. */

		let	told = "";

		editor_on_change(
			function()
			{
				/* Its corner: measured from what it is in, not inside it (that is scrolled). */

				const	at = page.parent ? editor_to_world(page.parent, page.x, page.y) : {x: page.x, y: page.y};
				const	now = [at.x, at.y, page.width, page.height, page.detached ? 1 : 0].join(" ");

				if (now === told)
					return ;

				told = now;
				outside.pose({x: at.x, y: at.y, width: page.width, height: page.height, gone: !!page.detached});
			}
		);

		/*
		**	A text of the page in edit takes the mouse itself, and so does
		**	the whole page while it is focused (in use, like a page in a
		**	frame of the editor).
		*/

		let	edited = null;

		editor_on_change(
			function()
			{
				const	text = editor.editing_text ? editor.editing_text.object.dom : null;
				let		now = text && text.ownerDocument === doc ? text : null;

				if (!now && editor.media === page)
					now = doc.documentElement;

				/*
				**	The mouse is the page's while it is focused: what the editor
				**	last had under it is no longer under it.
				*/

				if (editor.media === page && editor.hover)
				{
					editor.hover = null;
					requestAnimationFrame(editor_notify);
				}

				if (now === edited)
					return ;

				edited = now;
				outside.through(now);
			}
		);

		/*
		**	What is in the page becomes an object when the pointer reaches
		**	it, with everything it is inside of: before the editor looks at
		**	the move or the press itself.
		*/

		/*
		**	A double click on the page that the editor does nothing with
		**	(not on a text, an image or a video of it) focuses the page.
		*/

		workspace.viewport.addEventListener(
			"dblclick",
			function(event)
			{
				setTimeout(
					function()
					{
						if (editor.media || editor.editing_text || page.detached)
							return ;

						const	world = workspace_screen_to_world(event.clientX, event.clientY);
						let		hit = editor_hit(world.x, world.y);

						if (hit && hit.type === "text")
							return ;

						while (hit && hit !== page)
							hit = hit.parent;

						if (hit !== page && !editor_inside_object(page, world.x, world.y))
							return ;

						editor_select([page], false);
						editor_media_start(page);
					},
					0
				);
			}
		);

		/*
		**	And nothing is drawn as hovered while it is focused, whatever set
		**	it (the overlay is built from editor.hover each frame).
		*/

		const	overlay = editor_overlay;

		editor_overlay = function()
		{
			if (editor.media === page)
			{
				editor.hover = null;
				editor.space_hover = null;
			}

			return (overlay());
		};

		const	pointer_move = editor_pointer_move;

		editor_pointer_move = function(event)
		{
			/*
			**	While the page is focused the mouse is the page's. The editor
			**	still replays its last known pointer (a modifier key let go):
			**	that place is not under the mouse any more, nothing is hovered.
			*/

			if (editor.media === page)
			{
				if (editor.hover)
				{
					editor.hover = null;
					editor_notify();
				}

				return ;
			}

			inside_reach(page, event);
			pointer_move(event);
		};

		workspace.viewport.addEventListener(
			"pointerdown",
			function(event)
			{
				inside_reach(page, event);
			},
			true
		);
		return (page);
	}

	function
		inside_kind(node)
	{
		const	tag = node.tagName.toUpperCase();

		if (tag === "IMG")
			return ("image");

		if (tag === "VIDEO")
			return ("video");

		if (tag === "AUDIO")
			return ("audio");

		if (tag === "SVG" || tag === "CANVAS" || tag === "IFRAME")
			return ("group");

		if (!node.children.length)
			return (node.textContent.trim() ? "text" : "group");

		for (const child of node.children)
		{
			if (INJECTOR.inline.indexOf(child.tagName.toUpperCase()) < 0)
				return ("group");
		}

		return ("text");
	}

	/*
	**	The object of an element of the page. Those above it are made first,
	**	and those beside it with it: the editor puts an object back in the
	**	page by its place among the objects of its parent (an undo, a move),
	**	which is only the place it had if all of them are objects.
	*/

	function
		inside_wrap(node, parent, made)
	{
		const	view = node.ownerDocument.defaultView;
		const	kind = inside_kind(node);
		const	props = {x: 0, y: 0, width: 1, height: 1, flow: true};
		let		index = 0;

		if (kind === "text")
			props.font_size = Math.round(parseFloat(view.getComputedStyle(node).fontSize) || 16);

		/* In the order of the page, among what is already an object. */

		for (const other of parent.children)
		{
			if (other.dom && (other.dom.compareDocumentPosition(node) & 4))
				index++;
		}

		const	object = workspace_object_wrap(node, kind, props, parent, index);

		if (object)
		{
			workspace_measure(object);
			made.push(object);
		}
	}

	/*
	**	What can become an object: what is drawn, and has no transform
	**	written in its own style. The editor keeps an object's turn there
	**	and writes it anew, so the page's own one (a slider's place, say)
	**	would be lost the moment the pointer came by. Such an element, and
	**	what is in it, stays as the page made it.
	*/

	function
		inside_drawn(node)
	{
		if (INJECTOR.leave.indexOf(node.tagName.toUpperCase()) >= 0)
			return (false);

		if (node.style && (node.style.transform || node.style.transformOrigin))
			return (false);

		const	box = node.getBoundingClientRect();

		return (box.width > 0 || box.height > 0);
	}

	function
		inside_adopt(page, node, made)
	{
		if (node.__obj)
			return (node.__obj);

		const	above = node.parentElement;

		if (!above)
			return (null);

		const	parent = above === page.host ? page : inside_adopt(page, above, made);

		if (!parent)
			return (null);

		if (!inside_drawn(node))
			return (null);

		for (const child of above.children)
		{
			if (!child.__obj && inside_drawn(child))
				inside_wrap(child, parent, made);
		}

		return (node.__obj || null);
	}

	function
		inside_reach(page, event)
	{
		if (page.detached || event.ctrlKey || event.metaKey)
			return ;

		if (event.type === "pointermove" && (editor.mode !== "idle" || event.buttons))
			return ;

		if (editor.editing_text || editor.media || workspace.is_panning || workspace.space)
			return ;

		const	doc = page.doc;
		const	stack = window.parent.visual_universe_injector.under(event.clientX, event.clientY);
		let		node = null;

		for (const found of stack)
		{
			if (found === doc.documentElement || found === doc.body)
				break ;

			node = found;
			break ;
		}

		if (!node)
			return ;

		/* Nothing inside a drawing is taken apart. */

		if (node.ownerSVGElement)
			node = node.ownerSVGElement;

		if (node.__obj)
			return ;

		/* Only where the page is on top: not under something on the canvas. */

		const	world = workspace_screen_to_world(event.clientX, event.clientY);
		const	hit = editor_hit(world.x, world.y);
		let		up = hit;

		while (up && up !== page)
			up = up.parent;

		if (hit && up !== page)
			return ;

		const	made = [];

		inside_adopt(page, node, made);

		/*
		**	Baking an object bakes what is in it, so only the older objects
		**	that got new ones in them are baked, once each.
		*/

		const	fresh = new Set(made);
		const	baked = new Set();

		for (const object of made)
		{
			if (!fresh.has(object.parent) && !baked.has(object.parent))
			{
				baked.add(object.parent);
				workspace_bake_subtree(object.parent);
			}
		}
	}

	if (inside_frame())
	{
		inside_start();
		return ;
	}

	/*
	**	========================================================================
	**	The outside part: in the page.
	**	========================================================================
	*/

	if (window.visual_universe_injector)
	{
		window.visual_universe_injector.toggle();
		return ;
	}

	const	script = document.currentScript;
	const	state = {
		url: script && script.src ? script.src : "",
		open: false,		/* in the workspace (or on the way there) */
		busy: false,		/* zooming */
		shown: false,		/* the editor is on screen */
		failed: false,
		loading: false,
		inside: null,		/* what the inside part gave to ready() */
		host: null,
		frame: null,
		plate: null,
		kept: null,			/* the page's own style="" of <html> */
		page: {width: 0, height: 0, wide: 0},	/* the document: laid out at width, height and wide as it runs */
		box: {width: 0, height: 0},	/* the page's window on the canvas (its object's size) */
		scroll: {x: 0, y: 0},		/* the page scrolled inside its window */
		extra: 0,					/* the scroll bar's place, kept covered while zooming */
		scroll_told: 0,
		origin: {x: 0, y: 0},		/* where the page is on the canvas */
		gone: false,				/* the page was deleted from the canvas */
		camera: {x: 0, y: 0, zoom: 1},
		view: {x: 0, y: 0, zoom: 1},	/* of the page: on screen = in the page * zoom + x, y */
		mask: null,
		paint: null,				/* the page's own background, as the plate paints it */
		under: null,				/* the browser's own elementsFromPoint, while masked */
		through: null,				/* the text the mouse is let through to */
		guarded: false,				/* the page's own presses are held back meanwhile */
		pressed: false,
		frame_own: null,
		sized: false,				/* the width of <html> is this file's */
		gutter: 0,					/* the width of the scroll bar the page had */
		watch: null,
		still: true,		/* the page is not held as a layer */
		color: INJECTOR.color,
		dots: {image: "", cell: 20, dx: 0, dy: 0, alpha: 0},
		frame_id: 0
	};

	function
		outside_ease(t)
	{
		return (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
	}

	function
		outside_snap(value)
	{
		const	ratio = window.devicePixelRatio || 1;

		return (Math.round(value * ratio) / ratio);
	}

	function
		outside_style(node, name, value)
	{
		node.style.setProperty(name, value, "important");
	}

	/*
	**	The size of the page as it is laid out, not as it is shown: the
	**	camera's transform is taken off for the reading.
	*/

	function
		outside_measure()
	{
		const	root = document.documentElement;
		const	scroller = document.scrollingElement || root;
		const	held = root.style.getPropertyValue("transform");
		const	plate = state.plate && state.plate.parentNode ? state.plate : null;

		/* Without the plate too: it is as high as the page was. */

		if (held)
			root.style.setProperty("transform", "none", "important");

		if (plate)
			plate.style.setProperty("display", "none", "important");

		/* The width is the window's until this file has set one. */

		if (!state.sized)
			state.page.width = Math.max(root.clientWidth, 1);

		state.page.height = Math.max(scroller.scrollHeight, 1);

		/* The window's own scroll width is never less than the window. */

		state.page.wide = scroller.scrollWidth > window.innerWidth ? scroller.scrollWidth : state.page.width;

		if (plate)
			plate.style.setProperty("display", "block", "important");

		if (held)
			root.style.setProperty("transform", held, "important");
	}

	/*
	**	What the page shows behind everything is drawn by the browser on the
	**	whole window (from <html>, or from <body> when <html> has none), and
	**	the workspace needs that place. The plate is the same background as
	**	a box of the page's size, under the page's content.
	*/

	function
		outside_paint()
	{
		const	root = document.documentElement;
		let	source = getComputedStyle(root);

		if (
			source.backgroundImage === "none" &&
			/^(transparent|rgba\(0, 0, 0, 0\))$/.test(source.backgroundColor) &&
			document.body
		)
			source = getComputedStyle(document.body);

		/* Nothing painted: the window's own colour, light or dark as the page asks. */

		let	paint = "background-color: Canvas; color-scheme: " + getComputedStyle(root).colorScheme + ";";

		if (
			source.backgroundImage !== "none" ||
			!/^(transparent|rgba\(0, 0, 0, 0\))$/.test(source.backgroundColor)
		)
			paint = (
				"background-color: " + source.backgroundColor + ";" +
				"background-image: " + source.backgroundImage + ";" +
				"background-size: " + source.backgroundSize + ";" +
				"background-repeat: " + source.backgroundRepeat + ";" +
				"background-position: " + source.backgroundPosition + ";"
			);

		return (paint);
	}

	function
		outside_plate()
	{
		const	root = document.documentElement;
		let		plate = state.plate;

		if (!plate)
		{
			plate = state.plate = document.createElement("div");
			plate.setAttribute(INJECTOR.mark, "plate");
		}

		/*
		**	Read once, on the way in: after that <html> carries the
		**	workspace's background, which must not be copied.
		*/

		if (!state.open || state.paint === null)
			state.paint = outside_paint();

		const	paint = state.paint;

		plate.style.cssText = (
			"all: initial; display: block; position: absolute; left: 0; top: 0;" +
			"z-index: -2147483647; pointer-events: none;" +
			"visibility: " + (state.gone ? "hidden" : "visible") + ";" +
			paint
		);

		if (plate.parentNode !== root)
			root.appendChild(plate);

		outside_clip();
	}

	/* The workspace behind the page: its colour, and its dots. */

	function
		outside_canvas()
	{
		const	root = document.documentElement;
		const	dots = state.dots;
		let		image = "none";

		if (dots.image && dots.alpha > 0)
		{
			image = dots.image;

			if (dots.alpha < 1)
				image = image.replace(
					/rgb\((\d+), (\d+), (\d+)\)/,
					"rgba($1, $2, $3, " + dots.alpha.toFixed(3) + ")"
				);
		}

		outside_style(root, "background-color", state.color);
		outside_style(root, "background-image", image);
		outside_style(root, "background-repeat", "repeat");
		outside_style(root, "background-attachment", "scroll");
		outside_style(root, "background-size", dots.cell + "px " + dots.cell + "px");
		outside_style(root, "background-position", dots.dx + "px " + dots.dy + "px");
	}

	/*
	**	The camera's transform (as the editor writes it on its own canvas),
	**	and then the page's own place on that canvas.
	*/

	function
		outside_view(tx, ty, zoom)
	{
		const	root = document.documentElement;
		const	origin = state.origin;
		const	scroll = state.scroll;
		const	shift_x = origin.x - scroll.x;
		const	shift_y = origin.y - scroll.y;
		let		transform = "translate(" + tx + "px, " + ty + "px) scale(" + zoom + ")";

		if (shift_x || shift_y)
			transform += " translate(" + shift_x + "px, " + shift_y + "px)";

		state.view.zoom = zoom;
		state.view.x = tx + origin.x * zoom;
		state.view.y = ty + origin.y * zoom;
		state.view.tx = tx;
		state.view.ty = ty;
		outside_style(root, "transform", transform);

		outside_clip();
	}

	/*
	**	Only the page's window of it is shown, as in a frame. The cut is on
	**	<body>, not on <html>: cut, <html> would no longer give its
	**	background (the workspace) to the whole window. The plate is laid
	**	on the window alone.
	*/

	function
		outside_clip()
	{
		const	body = document.body;
		const	scroll = state.scroll;
		const	width = state.box.width + state.extra;
		const	height = state.box.height;

		if (state.plate)
		{
			state.plate.style.setProperty("left", scroll.x + "px", "important");
			state.plate.style.setProperty("top", scroll.y + "px", "important");
			state.plate.style.setProperty("width", width + "px", "important");
			state.plate.style.setProperty("height", height + "px", "important");
			state.plate.style.setProperty("background-position", (-scroll.x) + "px " + (-scroll.y) + "px", "important");
		}

		if (!body)
			return ;

		if (state.body_kept === undefined)
			state.body_kept = body.getAttribute("style");

		/* In the body's own place: where it is in the page, from the top left. */

		const	left = scroll.x - body.offsetLeft;
		const	top = scroll.y - body.offsetTop;

		outside_style(
			body, "clip-path",
			"polygon(" + left + "px " + top + "px, " + (left + width) + "px " + top + "px, " +
			(left + width) + "px " + (top + height) + "px, " + left + "px " + (top + height) + "px)"
		);
	}

	/*
	**	The page scrolled inside its window, by the wheel, its own scripts
	**	or the keys. The editor is told once a frame: what it measured in
	**	the page has moved.
	*/

	function
		outside_scroll_to(x, y)
	{
		const	most_x = Math.max(0, state.page.wide - state.box.width);
		const	most_y = Math.max(0, state.page.height - state.box.height);

		x = Math.round(Math.max(0, Math.min(most_x, x || 0)));
		y = Math.round(Math.max(0, Math.min(most_y, y || 0)));

		if (x === state.scroll.x && y === state.scroll.y)
			return ;

		state.scroll.x = x;
		state.scroll.y = y;
		outside_plate();
		outside_view(state.view.tx, state.view.ty, state.view.zoom);
		window.dispatchEvent(new Event("scroll"));

		if (state.scroll_told || !state.shown || !state.inside)
			return ;

		state.scroll_told = requestAnimationFrame(
			function()
			{
				state.scroll_told = 0;

				if (state.shown && state.inside)
					state.inside.scrolled();
			}
		);
	}

	/* The camera as this file moves it, while the editor does not. */

	function
		outside_camera(x, y, zoom)
	{
		state.camera.x = x;
		state.camera.y = y;
		state.camera.zoom = zoom;
		outside_view(outside_snap(-x * zoom), outside_snap(-y * zoom), zoom);
	}

	/*
	**	To the page, and to the editor reading the page, the camera is not
	**	there: boxes are measured as the page laid them out, as if it were
	**	unzoomed and unscrolled at the corner of the window. That is what a
	**	page inside a frame of the editor measures like, and what the
	**	page's own scripts expect. Taken off again on the way out.
	*/

	function
		outside_mask(on)
	{
		if (on === !!state.mask)
			return ;

		if (!on)
		{
			for (const entry of state.mask.slice().reverse())
			{
				if (entry.own)
					Object.defineProperty(entry.owner, entry.name, entry.own);
				else
					delete entry.owner[entry.name];
			}

			state.mask = null;
			state.under = null;
			return ;
		}

		const	kept = [];
		const	view = state.view;
		const	ours = function(node)
		{
			return (!!state.host && !!node && node.nodeType === 1 && state.host.contains(node));
		};
		const	local = function(rect)
		{
			return (
				new DOMRect(
					(rect.left - view.x) / view.zoom, (rect.top - view.y) / view.zoom,
					rect.width / view.zoom, rect.height / view.zoom
				)
			);
		};
		const	locals = function(list)
		{
			const	out = Array.prototype.map.call(list, local);

			out.item = function(index){return (out[index] || null);};
			return (out);
		};
		const	swap = function(owner, name, make)
		{
			const	own = Object.getOwnPropertyDescriptor(owner, name);

			if (!own || typeof(own.value) !== "function")
				return (null);

			kept.push({owner: owner, name: name, own: own});
			owner[name] = make(own.value);
			return (own.value);
		};

		/* Boxes: from the window to the page. */

		swap(
			Element.prototype, "getBoundingClientRect",
			function(own)
			{
				return (function(){return (ours(this) ? own.call(this) : local(own.call(this)));});
			}
		);
		swap(
			Element.prototype, "getClientRects",
			function(own)
			{
				return (function(){return (ours(this) ? own.call(this) : locals(own.call(this)));});
			}
		);
		swap(
			Range.prototype, "getBoundingClientRect",
			function(own)
			{
				return (function(){return (local(own.call(this)));});
			}
		);
		swap(
			Range.prototype, "getClientRects",
			function(own)
			{
				return (function(){return (locals(own.call(this)));});
			}
		);

		/* Points that are asked about: from the page to the window. */

		const	asked = function(own)
		{
			return (
				function(x, y)
				{
					const	rest = Array.prototype.slice.call(arguments, 2);

					return (own.apply(this, [x * view.zoom + view.x, y * view.zoom + view.y].concat(rest)));
				}
			);
		};

		swap(Document.prototype, "elementFromPoint", asked);
		state.under = swap(Document.prototype, "elementsFromPoint", asked);
		swap(Document.prototype, "caretRangeFromPoint", asked);
		swap(Document.prototype, "caretPositionFromPoint", asked);

		/*
		**	Where the mouse is, as the page hears it (a press let through to
		**	a text that is edited): from the window to the page. Only what
		**	the mouse itself did, not events a script made up.
		*/

		const	heard = function(name, axis, scrolled)
		{
			const	own = Object.getOwnPropertyDescriptor(MouseEvent.prototype, name);

			if (!own || !own.get)
				return ;

			kept.push({owner: MouseEvent.prototype, name: name, own: own});
			Object.defineProperty(
				MouseEvent.prototype, name,
				{
					configurable: true,
					enumerable: own.enumerable,
					get: function()
					{
						const	value = own.get.call(this);

						if (!this.isTrusted || ours(this.target))
							return (value);

						if (!axis)
							return (value / view.zoom);

						return ((value - view[axis]) / view.zoom + (scrolled ? state.scroll[scrolled] : 0));
					}
				}
			);
		};

		heard("clientX", "x");
		heard("clientY", "y");
		heard("pageX", "x", "x");
		heard("pageY", "y", "y");
		heard("x", "x");
		heard("y", "y");
		heard("movementX", null);
		heard("movementY", null);

		/* The window's scroll is the page's scroll inside its window. */

		const	own_of = function(name)
		{
			return (
				Object.getOwnPropertyDescriptor(window, name) ||
				Object.getOwnPropertyDescriptor(Window.prototype, name) || null
			);
		};
		const	place = function(name, descriptor)
		{
			kept.push({owner: window, name: name, own: Object.getOwnPropertyDescriptor(window, name) || null});
			descriptor.configurable = true;
			Object.defineProperty(window, name, descriptor);
		};

		for (const name of ["scrollX", "pageXOffset", "scrollY", "pageYOffset"])
		{
			const	axis = name.indexOf("X") >= 0 ? "x" : "y";

			if (own_of(name))
				place(name, {get: function(){return (state.scroll[axis]);}});
		}

		const	scroll_call = function(by)
		{
			return (
				function(a, b)
				{
					let	x = a;
					let	y = b;

					if (a && typeof(a) === "object")
					{
						x = a.left;
						y = a.top;
					}

					if (by)
						outside_scroll_to(state.scroll.x + (x || 0), state.scroll.y + (y || 0));
					else
						outside_scroll_to(x === undefined ? state.scroll.x : x, y === undefined ? state.scroll.y : y);
				}
			);
		};

		state.own_scroll = own_of("scrollTo") ? own_of("scrollTo").value : null;
		place("scrollTo", {writable: true, value: scroll_call(false)});
		place("scroll", {writable: true, value: scroll_call(false)});
		place("scrollBy", {writable: true, value: scroll_call(true)});
		state.mask = kept;
	}

	/*
	**	The page answers as the editor's frame for it while the editor is
	**	on screen (window.frameElement), which is how the editor finds the
	**	frame a page's content belongs to.
	*/

	function
		outside_framed(on)
	{
		if (on === !!state.frame_own)
			return ;

		if (on)
		{
			state.frame_own = {own: Object.getOwnPropertyDescriptor(window, "frameElement")};
			Object.defineProperty(
				window, "frameElement",
				{configurable: true, get: function(){return (state.inside ? state.inside.page : null);}}
			);
			return ;
		}

		if (state.frame_own.own)
			Object.defineProperty(window, "frameElement", state.frame_own.own);
		else
			delete window.frameElement;

		state.frame_own = null;
	}

	/*
	**	From one view to another, eased. The middle of the view goes in a
	**	straight line, the zoom by ratio (each step the same times closer).
	*/

	function
		outside_travel(to, done, each)
	{
		const	from = {x: state.camera.x, y: state.camera.y, zoom: state.camera.zoom};
		const	half_w = window.innerWidth / 2;
		const	half_h = window.innerHeight / 2;
		const	from_x = from.x + half_w / from.zoom;
		const	from_y = from.y + half_h / from.zoom;
		const	to_x = to.x + half_w / to.zoom;
		const	to_y = to.y + half_h / to.zoom;
		const	root = document.documentElement;
		let		start = 0;

		outside_style(root, "will-change", "transform");
		state.still = false;

		const	step = function(now)
		{
			if (!start)
				start = now;

			const	t = Math.min(1, (now - start) / INJECTOR.travel);
			const	e = outside_ease(t);
			const	zoom = from.zoom * Math.pow(to.zoom / from.zoom, e);
			const	x = from_x + (to_x - from_x) * e;
			const	y = from_y + (to_y - from_y) * e;

			if (each)
				each(t < 1 ? e : 1);

			if (t < 1)
			{
				outside_camera(x - half_w / zoom, y - half_h / zoom, zoom);
				state.frame_id = requestAnimationFrame(step);
				return ;
			}

			outside_camera(to.x, to.y, to.zoom);
			root.style.removeProperty("will-change");
			state.still = true;
			done();
		};

		state.frame_id = requestAnimationFrame(step);
	}

	/* The dots come and go with the editor. */

	function
		outside_dots_fade(to, done)
	{
		const	from = state.dots.alpha;
		let		start = 0;

		const	step = function(now)
		{
			if (!start)
				start = now;

			const	t = Math.min(1, (now - start) / INJECTOR.fade);

			state.dots.alpha = from + (to - from) * t;
			outside_canvas();

			if (t < 1)
			{
				requestAnimationFrame(step);
				return ;
			}

			if (done)
				done();
		};

		requestAnimationFrame(step);
	}

	/*
	**	========================================================================
	**	The editor's frame.
	**	========================================================================
	*/

	/*
	**	Over the page and never inside it: the host is shown in the top
	**	layer (popover), the one place a transform on <html> does not reach.
	*/

	function
		outside_host()
	{
		if (state.host)
			return (state.host);

		const	host = state.host = document.createElement("div");

		host.setAttribute(INJECTOR.mark, "host");
		host.setAttribute("popover", "manual");
		host.style.cssText = (
			"all: initial; display: none; position: fixed; left: 0; top: 0;" +
			"width: 100%; height: 100%; margin: 0; border: 0; padding: 0;" +
			"overflow: hidden; background: transparent;"
		);
		document.documentElement.appendChild(host);
		return (host);
	}

	/*
	**	The editor's own index.html says what the editor is made of. It is
	**	read from there, so nothing has to be kept the same by hand: without
	**	its demo scene (the scripts written in the page), with every address
	**	counted from the editor's folder, and this file as the last script.
	*/

	function
		outside_document(text, base, stamp)
	{
		const	doc = new DOMParser().parseFromString(text, "text/html");

		for (const node of doc.querySelectorAll(INJECTOR.skip.join(", ")))
			node.parentNode.removeChild(node);

		/*
		**	Every address written out in full, so the editor's files do not
		**	need the <base> (a page may forbid one). The <base> is still
		**	given, as text, for what the editor fetches by itself.
		*/

		for (const node of doc.querySelectorAll("script[src], link[href], img[src]"))
		{
			const	name = node.hasAttribute("src") ? "src" : "href";

			const	address = new URL(node.getAttribute(name), base);

			/* The bookmark's stamp (?t=...) on the editor's own files too: always the newest. */

			if (stamp && !address.search && address.href.indexOf(base) === 0)
				address.search = stamp;

			node.setAttribute(name, address.href);
		}

		const	last = doc.createElement("script");

		last.setAttribute("src", state.url);
		doc.body.appendChild(last);

		const	html = doc.documentElement.outerHTML;

		return ("<!DOCTYPE html>" + html.replace(/<head([^>]*)>/i, '<head$1><base href="' + base + '">'));
	}

	function
		outside_load()
	{
		if (state.loading || state.inside)
			return ;

		state.loading = true;

		const	base = new URL(INJECTOR.editor, state.url).href;
		const	stamp = state.url ? new URL(state.url).search : "";

		fetch(base + "index.html" + stamp, {cache: stamp ? "no-store" : "default"}).then(
			function(response)
			{
				if (!response.ok)
					throw new Error("index.html: " + response.status);

				return (response.text());
			}
		).then(
			function(text)
			{
				const	frame = state.frame = document.createElement("iframe");

				frame.setAttribute(INJECTOR.mark, "frame");
				frame.setAttribute("title", "Visual Universe");
				frame.style.cssText = (
					"all: initial; display: block; position: absolute; left: 0; top: 0;" +
					"width: 100%; height: 100%; border: 0; background: transparent;" +
					"color-scheme: light; opacity: 0; pointer-events: none;" +
					"transition: opacity " + INJECTOR.fade + "ms ease;"
				);
				/*
				**	Its scripts have all run by its load. If the editor has not
				**	said it is ready by then, the page did not let them run.
				*/

				frame.addEventListener(
					"load",
					function()
					{
						if (!state.inside && frame.srcdoc)
							outside_failed("the page does not allow its scripts");
					}
				);
				frame.srcdoc = outside_document(text, base, stamp);
				outside_host().appendChild(frame);
			}
		).catch(
			function(error)
			{
				outside_failed(error);
			}
		);
	}

	/*
	**	The editor cannot run on this page: nothing happens, but a line in
	**	the console. It is tried again on the next click.
	*/

	function
		outside_failed(why)
	{
		state.loading = false;
		state.want = false;

		if (window.console)
			console.warn("Visual Universe cannot open on this page:", why);

		if (state.frame && state.frame.parentNode)
			state.frame.parentNode.removeChild(state.frame);

		state.frame = null;

		if (state.host)
			state.host.style.setProperty("display", "none", "important");

		outside_notice("This website does not let Visual Universe open on it.");
	}

	/*
	**	A short message at the top of the window, gone by itself. It is in
	**	the top layer (over everything of the page) and styled from script:
	**	a page that forbids style="" in its HTML still allows that.
	*/

	function
		outside_notice(text)
	{
		const	box = document.createElement("div");
		const	set = function(name, value)
		{
			box.style.setProperty(name, value, "important");
		};

		box.setAttribute(INJECTOR.mark, "notice");
		box.setAttribute("popover", "manual");
		box.setAttribute("role", "status");
		box.textContent = text;
		set("all", "initial");
		set("position", "fixed");
		set("top", "16px");
		set("left", "50%");
		set("transform", "translateX(-50%)");
		set("margin", "0");
		set("padding", "10px 16px");
		set("border", "1px solid rgba(255, 255, 255, 0.14)");
		set("border-radius", "10px");
		set("background", "#1E1E1E");
		set("color", "#ECECEC");
		set("font", "14px/1.4 Arial, sans-serif");
		set("box-shadow", "0 6px 24px rgba(0, 0, 0, 0.35)");
		set("z-index", "2147483647");
		set("transition", "opacity .3s ease");
		document.documentElement.appendChild(box);

		try
		{
			box.showPopover();
		}
		catch (error) {}

		setTimeout(function(){set("opacity", "0");}, 3500);
		setTimeout(function(){box.remove();}, 3900);
	}

	/* The editor comes on screen: once it is loaded and the zoom is over. */

	function
		outside_show()
	{
		if (!state.open || state.busy || state.shown || !state.inside)
			return ;

		const	camera = {x: state.camera.x, y: state.camera.y, zoom: state.camera.zoom};

		state.shown = true;
		outside_framed(true);
		state.color = state.inside.color || state.color;
		state.dots.image = state.inside.dots && state.inside.dots !== "none" ? state.inside.dots : "";

		/*
		**	The camera first: from here every move the editor makes is the
		**	page's too, a bake for the page's size among them.
		*/

		state.inside.camera(camera.x, camera.y, camera.zoom);
		state.inside.size(state.box.width, state.box.height);
		/*
		**	From here the frame takes the mouse, not the host around it: the
		**	host has to be out of the way when the mouse is let through to
		**	the page (it only stops the page being pressed during the zoom).
		*/

		state.host.style.setProperty("pointer-events", "none", "important");
		state.frame.style.setProperty("pointer-events", "auto", "important");
		state.frame.style.setProperty("opacity", "1", "important");
		outside_dots_fade(1, null);

		try
		{
			state.frame.contentWindow.focus();
		}
		catch (error) {}
	}

	/*
	**	========================================================================
	**	The mouse let through to the page (a text being edited).
	**	========================================================================
	*/

	/*
	**	Presses outside the text end the edit (the editor hears them on the
	**	document). They must do nothing else: not follow a link, not press a
	**	button of the page. Heard on <html>, after the editor.
	*/

	/*
	**	Heard on the window, before the editor hears the press on the
	**	document: by the time the edit has ended, the press is known.
	*/

	function
		outside_press()
	{
		state.pressed = true;
	}

	/* A point of the page (as the page hears it) out of the page's window. */

	function
		outside_beyond(event)
	{
		return (
			event.clientX < 0 || event.clientY < 0 ||
			event.clientX > state.box.width || event.clientY > state.box.height
		);
	}

	function
		outside_guard(event)
	{
		const	text = state.through;
		const	whole = text === document.documentElement;
		const	away = !text || (whole ? outside_beyond(event) : !text.contains(event.target));

		/* A press out of the focused page ends the focus. */

		if (whole && away && event.type === "pointerdown" && state.inside)
			state.inside.focus_end();

		if (away)
		{
			event.preventDefault();
			event.stopPropagation();
		}

		/*
		**	The press that ended the edit is let run out before the frame
		**	takes the mouse again, or its release and click would land on
		**	whatever comes under the pointer next.
		*/

		if (event.type === "pointerup" || event.type === "pointercancel")
		{
			state.pressed = false;

			if (!text)
				setTimeout(outside_through_end, 0);
		}
	}

	/* The wheel away from the text still moves the camera. */

	/* Can this element scroll on, the way the wheel turns? */

	function
		outside_can_scroll(node, dx, dy)
	{
		for (; node && node.nodeType === 1 && node !== document.body && node !== document.documentElement; node = node.parentElement)
		{
			const	style = getComputedStyle(node);
			const	y_ok = /(auto|scroll|overlay)/.test(style.overflowY) && node.scrollHeight > node.clientHeight;
			const	x_ok = /(auto|scroll|overlay)/.test(style.overflowX) && node.scrollWidth > node.clientWidth;

			if (y_ok && ((dy > 0 && node.scrollTop + node.clientHeight < node.scrollHeight - 1) || (dy < 0 && node.scrollTop > 0)))
				return (true);

			if (x_ok && ((dx > 0 && node.scrollLeft + node.clientWidth < node.scrollWidth - 1) || (dx < 0 && node.scrollLeft > 0)))
				return (true);
		}

		return (false);
	}

	function
		outside_wheel(event)
	{
		const	text = state.through;

		if (!state.inside)
			return ;

		/*
		**	On the focused page the wheel is the page's: what can scroll
		**	under it scrolls, else the page in its window. With Ctrl the
		**	editor zooms (it listens on the page itself).
		*/

		if (text === document.documentElement && !outside_beyond(event))
		{
			if (event.ctrlKey || event.metaKey)
				return ;

			const	unit = event.deltaMode === 1 ? 16 : (event.deltaMode === 2 ? state.box.height : 1);
			let		dx = event.deltaX * unit;
			let		dy = event.deltaY * unit;

			if (event.shiftKey && !dx)
			{
				dx = dy;
				dy = 0;
			}

			if (outside_can_scroll(event.target, dx, dy))
				return ;

			event.preventDefault();
			outside_scroll_to(state.scroll.x + dx, state.scroll.y + dy);
			return ;
		}

		if (text && text !== document.documentElement && text.contains(event.target))
			return ;

		const	own = state.mask ? state.mask.filter(function(entry){return (entry.owner === MouseEvent.prototype);}) : [];
		const	read = function(name)
		{
			for (const entry of own)
			{
				if (entry.name === name)
					return (entry.own.get.call(event));
			}

			return (event[name]);
		};

		event.preventDefault();
		event.stopPropagation();
		state.inside.wheel(
			{
				clientX: read("clientX"), clientY: read("clientY"),
				deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode,
				ctrlKey: event.ctrlKey, metaKey: event.metaKey,
				shiftKey: event.shiftKey, altKey: event.altKey
			}
		);
	}

	/* The keys that scroll a page, on the focused page (not while typing in it). */

	function
		outside_keys(event)
	{
		if (state.through !== document.documentElement || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey)
			return ;

		const	target = event.target;

		if (
			target && target.nodeType === 1 &&
			(target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
		)
			return ;

		const	page = state.box.height * 0.9;
		const	steps = {
			ArrowDown: [0, 40], ArrowUp: [0, -40], ArrowRight: [40, 0], ArrowLeft: [-40, 0],
			PageDown: [0, page], PageUp: [0, -page],
			Home: [0, -Infinity], End: [0, Infinity]
		};
		const	step = steps[event.key];

		if (!step || outside_can_scroll(target, step[0], step[1]))
			return ;

		event.preventDefault();
		outside_scroll_to(
			state.scroll.x + step[0],
			step[1] === Infinity ? state.page.height : (step[1] === -Infinity ? 0 : state.scroll.y + step[1])
		);
	}

	const	OUTSIDE_GUARDED = [
		"pointerdown", "pointerup", "pointercancel", "mousedown", "mouseup",
		"click", "auxclick", "dblclick", "contextmenu"
	];

	function
		outside_through_end()
	{
		const	root = document.documentElement;

		if (state.through || !state.guarded)
			return ;

		state.guarded = false;
		state.pressed = false;

		for (const name of OUTSIDE_GUARDED)
			root.removeEventListener(name, outside_guard, true);

		window.removeEventListener("pointerdown", outside_press, true);
		window.removeEventListener("keydown", outside_keys, false);
		window.removeEventListener("wheel", outside_wheel, {capture: true, passive: false});

		if (!state.frame || !state.shown)
			return ;

		state.frame.style.setProperty("pointer-events", "auto", "important");

		/* The keys go back to the editor with the mouse. */

		try
		{
			state.frame.contentWindow.focus();
		}
		catch (error) {}
	}

	function
		outside_through(node)
	{
		const	root = document.documentElement;

		if (node === state.through)
			return ;

		state.through = node;

		if (node)
		{
			if (!state.guarded)
			{
				state.guarded = true;

				for (const name of OUTSIDE_GUARDED)
					root.addEventListener(name, outside_guard, true);

				window.addEventListener("pointerdown", outside_press, true);
				window.addEventListener("keydown", outside_keys, false);
				window.addEventListener("wheel", outside_wheel, {capture: true, passive: false});
			}

			if (state.frame && state.shown)
				state.frame.style.setProperty("pointer-events", "none", "important");

			/* The focused page takes the keys too. */

			if (node === root)
			{
				try
				{
					if (state.frame)
						state.frame.blur();

					window.focus();
				}
				catch (error) {}
			}

			return ;
		}

		if (!state.pressed)
			outside_through_end();
	}

	/*
	**	========================================================================
	**	In and out.
	**	========================================================================
	*/

	/*
	**	The page stops scrolling and is held where it was by the camera
	**	instead, so nothing moves at the start. Its width is kept as it was
	**	with the scroll bar, or everything in it would shift when that goes.
	*/

	function
		outside_enter()
	{
		const	host = outside_host();

		if (typeof(host.showPopover) !== "function")
		{
			if (window.console)
				console.warn("Visual Universe needs a newer browser for this (popover).");

			return ;
		}

		/*
		**	The editor is loaded first, unseen, and only then does the page
		**	zoom out: where the page forbids it, nothing at all happens.
		*/

		if (!state.inside)
		{
			state.want = true;
			host.style.setProperty("display", "block", "important");
			host.style.setProperty("visibility", "hidden", "important");
			host.style.setProperty("pointer-events", "none", "important");
			outside_load();
			return ;
		}

		outside_go();
	}

	function
		outside_go()
	{
		const	root = document.documentElement;
		const	host = outside_host();

		state.open = true;
		state.busy = true;
		state.kept = root.getAttribute("style");
		state.gutter = Math.max(0, window.innerWidth - root.clientWidth);
		state.extra = state.gutter;
		state.scroll.x = window.scrollX || 0;
		state.scroll.y = window.scrollY || 0;
		state.box.width = Math.max(root.clientWidth, 1);
		state.box.height = Math.max(root.clientHeight, 1);
		outside_measure();
		outside_plate();
		outside_style(root, "width", state.page.width + "px");
		state.sized = true;
		outside_style(root, "overflow", "hidden");
		outside_style(root, "transform-origin", "0 0");
		state.dots.alpha = 0;
		outside_canvas();
		window.scrollTo({left: 0, top: 0, behavior: "instant"});
		outside_camera(state.origin.x, state.origin.y, 1);
		outside_mask(true);
		window.addEventListener("scroll", outside_scrolled, true);

		/* The page grows and shrinks as it is edited: its object and plate follow. */

		if (document.body && typeof(ResizeObserver) === "function")
		{
			state.watch = new ResizeObserver(outside_grown);
			state.watch.observe(document.body);
		}

		host.style.setProperty("display", "block", "important");
		host.style.setProperty("visibility", "visible", "important");
		host.style.setProperty("pointer-events", "auto", "important");

		try
		{
			host.showPopover();
		}
		catch (error) {}

		const	zoom = INJECTOR.zoom;
		const	middle_x = state.origin.x + window.innerWidth / 2;
		const	middle_y = state.origin.y + window.innerHeight / 2;

		outside_travel(
			{
				x: middle_x - window.innerWidth / 2 / zoom,
				y: middle_y - window.innerHeight / 2 / zoom,
				zoom: zoom
			},
			function()
			{
				state.busy = false;
				outside_show();
			},
			function(e)
			{
				/* The scroll bar's place is covered at first, and goes. */

				state.extra = state.gutter * (1 - e);
			}
		);
	}

	function
		outside_grown()
	{
		if (!state.open || state.busy)
			return ;

		const	height = state.page.height;
		const	wide = state.page.wide;

		outside_measure();

		if (state.page.height === height && state.page.wide === wide)
			return ;

		outside_plate();
		outside_scroll_to(state.scroll.x, state.scroll.y);
	}

	/* The window itself must stay unscrolled: the camera does the moving. */

	function
		outside_scrolled()
	{
		const	scroller = document.scrollingElement || document.documentElement;

		if (state.open && (scroller.scrollLeft || scroller.scrollTop))
		{
			scroller.scrollLeft = 0;
			scroller.scrollTop = 0;
		}
	}

	/*
	**	Back into the page: the camera goes to the page's window, which at
	**	the same time grows or shrinks back to the browser's window, so it
	**	ends at exactly what the page then shows by itself and taking the
	**	camera off moves nothing.
	*/

	function
		outside_leave()
	{
		const	root = document.documentElement;

		state.busy = true;

		if (state.inside && state.shown)
			state.inside.rest();

		outside_through(null);
		state.pressed = false;
		outside_through_end();

		if (state.host)
			state.host.style.setProperty("pointer-events", "auto", "important");

		if (state.frame)
		{
			state.frame.style.setProperty("pointer-events", "none", "important");
			state.frame.style.setProperty("opacity", "0", "important");
		}

		outside_measure();
		outside_plate();

		const	from = {width: state.box.width, height: state.box.height};
		const	size = {
			width: Math.max(window.innerWidth - state.gutter, 1),
			height: Math.max(window.innerHeight, 1)
		};
		const	to = {x: state.origin.x, y: state.origin.y, zoom: 1};

		const	resize = function(e)
		{
			const	width = Math.round(from.width + (size.width - from.width) * e);

			state.box.height = from.height + (size.height - from.height) * e;
			state.extra = state.gutter * e;

			if (width !== state.page.width)
			{
				state.box.width = width;
				state.page.width = width;
				outside_style(root, "width", width + "px");
				outside_measure();
			}

			outside_plate();
		};

		const	go = function()
		{
			state.shown = false;
			outside_travel(
				to,
				function()
				{
					outside_restore();
				},
				resize
			);
		};

		if (state.shown)
			outside_dots_fade(0, go);
		else
			go();
	}

	function
		outside_restore()
	{
		const	at = {x: state.scroll.x, y: state.scroll.y};

		const	root = document.documentElement;

		window.removeEventListener("scroll", outside_scrolled, true);

		if (state.watch)
		{
			state.watch.disconnect();
			state.watch = null;
		}

		outside_mask(false);
		outside_framed(false);
		state.sized = false;
		state.paint = null;

		/*
		**	Written first even when it is to be removed: Chrome writes a
		**	changed style back into the attribute late, and after a plain
		**	removal that would leave an empty style="" behind.
		*/

		root.setAttribute("style", state.kept || "");

		if (state.kept === null)
			root.removeAttribute("style");

		if (document.body && state.body_kept !== undefined)
		{
			document.body.setAttribute("style", state.body_kept || "");

			if (state.body_kept === null)
				document.body.removeAttribute("style");
		}

		state.body_kept = undefined;

		if (state.plate && state.plate.parentNode)
			state.plate.parentNode.removeChild(state.plate);

		if (state.host)
		{
			try
			{
				state.host.hidePopover();
			}
			catch (error) {}

			state.host.style.setProperty("display", "none", "important");
		}

		window.scrollTo({left: at.x, top: at.y, behavior: "instant"});
		window.focus();
		state.open = false;
		state.busy = false;
	}

	/*
	**	========================================================================
	**	What the bookmark and the inside part call.
	**	========================================================================
	*/

	window.visual_universe_injector = {
		toggle: function()
		{
			if (state.busy || state.loading)
				return ;

			if (state.open)
				outside_leave();
			else
				outside_enter();
		},

		/* The inside part: the editor is loaded. */

		ready: function(inside)
		{
			state.inside = inside;
			state.loading = false;

			if (state.want)
			{
				state.want = false;
				outside_go();
			}
		},

		/* The inside part: the editor's camera was written. */

		place: function(view)
		{
			if (!state.shown)
				return ;

			state.camera.x = view.x;
			state.camera.y = view.y;
			state.camera.zoom = view.zoom;
			outside_view(view.tx, view.ty, view.zoom);

			if (
				state.dots.cell !== view.cell ||
				state.dots.dx !== view.dx || state.dots.dy !== view.dy
			)
			{
				state.dots.cell = view.cell;
				state.dots.dx = view.dx;
				state.dots.dy = view.dy;
				outside_canvas();
			}
		},

		/* The inside part: the size of the page, for its object. */

		size: function()
		{
			return ({width: state.box.width, height: state.box.height});
		},

		/*
		**	The inside part: the page's object was moved, made wider or
		**	narrower, or deleted from the canvas (and brought back). The
		**	page goes where it went, is laid out at its width, and is not
		**	shown while it is deleted.
		*/

		pose: function(pose)
		{
			const	root = document.documentElement;

			state.origin.x = pose.x;
			state.origin.y = pose.y;
			state.gone = pose.gone;

			if (!state.shown)
				return ;

			outside_style(root, "visibility", pose.gone ? "hidden" : "visible");

			if (state.plate)
				state.plate.style.setProperty("visibility", pose.gone ? "hidden" : "visible", "important");

			state.box.height = Math.max(1, pose.height);

			if (Math.round(pose.width) !== state.page.width && pose.width >= 1)
			{
				state.page.width = Math.round(pose.width);
				outside_style(root, "width", state.page.width + "px");
				outside_measure();
			}

			state.box.width = state.page.width;
			outside_plate();
			outside_view(state.view.tx, state.view.ty, state.view.zoom);
			outside_scroll_to(state.scroll.x, state.scroll.y);
		},

		/*
		**	The inside part: what the page has under a point of the window,
		**	the topmost first, without the editor's own frame.
		*/

		under: function(x, y)
		{
			const	found = state.under ? state.under.call(document, x, y) : document.elementsFromPoint(x, y);

			return (
				Array.prototype.filter.call(
					found,
					function(node)
					{
						return (node !== state.plate && !(state.host && state.host.contains(node)));
					}
				)
			);
		},

		/*
		**	The inside part: a text of the page is being edited (or no
		**	longer is). The editor works on the text's own document then,
		**	so the mouse is let through the editor's frame to the page.
		*/

		through: function(node)
		{
			outside_through(node || null);
		},

		/*
		**	The inside part: the editor holds its canvas as a layer to move
		**	(false), or draws it anew at every step (true). The page does
		**	the same, to be as sharp and as quick as the canvas over it.
		*/

		hint: function(plain)
		{
			if (!state.shown || state.still === plain)
				return ;

			state.still = plain;

			if (plain)
				document.documentElement.style.removeProperty("will-change");
			else
				outside_style(document.documentElement, "will-change", "transform");
		}
	};

	if (script && script.parentNode)
		script.parentNode.removeChild(script);

	window.visual_universe_injector.toggle();
})();
