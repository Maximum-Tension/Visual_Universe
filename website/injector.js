/*
**	Visual Universe on any page. A bookmark with this address adds this
**	file to the page that is open:
**
**	javascript:void(document.documentElement.appendChild(document.createElement("script")).src="https://visual-universe.com/website/injector.js")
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

		if (!outside || typeof(workspace) === "undefined")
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
					transform: transform,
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

		outside.ready(
			{
				color: color,
				dots: dots,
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
		page: {width: 0, height: 0},
		camera: {x: 0, y: 0, zoom: 1},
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

		if (held)
			root.style.setProperty("transform", "none", "important");

		state.page.width = Math.max(root.clientWidth, 1);
		state.page.height = Math.max(scroller.scrollHeight, root.clientHeight, 1);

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
		outside_plate()
	{
		const	root = document.documentElement;
		let		plate = state.plate;

		if (!plate)
		{
			plate = state.plate = document.createElement("div");
			plate.setAttribute(INJECTOR.mark, "plate");
		}

		let	source = getComputedStyle(root);

		if (
			source.backgroundImage === "none" &&
			/^(transparent|rgba\(0, 0, 0, 0\))$/.test(source.backgroundColor) &&
			document.body
		)
			source = getComputedStyle(document.body);

		let	paint = "background-color: Canvas;";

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

		plate.style.cssText = (
			"all: initial; display: block; position: absolute; left: 0; top: 0;" +
			"z-index: -2147483647; pointer-events: none;" +
			"width: " + (window.innerWidth > state.page.width ? window.innerWidth : state.page.width) + "px;" +
			"height: " + state.page.height + "px;" + paint
		);

		if (plate.parentNode !== root)
			root.appendChild(plate);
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

	function
		outside_transform(transform)
	{
		outside_style(document.documentElement, "transform", transform);
	}

	/* The camera as this file moves it, while the editor does not. */

	function
		outside_camera(x, y, zoom)
	{
		state.camera.x = x;
		state.camera.y = y;
		state.camera.zoom = zoom;
		outside_transform(
			"translate(" + outside_snap(-x * zoom) + "px, " + outside_snap(-y * zoom) + "px) scale(" + zoom + ")"
		);
	}

	/*
	**	From one view to another, eased. The middle of the view goes in a
	**	straight line, the zoom by ratio (each step the same times closer).
	*/

	function
		outside_travel(to, done)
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
		outside_document(text, base)
	{
		const	doc = new DOMParser().parseFromString(text, "text/html");

		for (const node of doc.querySelectorAll(INJECTOR.skip.join(", ")))
			node.parentNode.removeChild(node);

		const	root = doc.createElement("base");
		const	last = doc.createElement("script");

		root.setAttribute("href", base);
		doc.head.insertBefore(root, doc.head.firstChild);
		last.setAttribute("src", state.url);
		doc.body.appendChild(last);
		return ("<!DOCTYPE html>" + doc.documentElement.outerHTML);
	}

	function
		outside_load()
	{
		if (state.loading || state.inside)
			return ;

		state.loading = true;
		state.failed = false;

		const	base = new URL(INJECTOR.editor, state.url).href;

		fetch(base + "index.html").then(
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
				frame.srcdoc = outside_document(text, base);
				outside_host().appendChild(frame);
			}
		).catch(
			function(error)
			{
				state.loading = false;
				state.failed = true;

				if (window.console)
					console.warn("Visual Universe could not be loaded here.", error);

				if (state.open && !state.busy)
					outside_leave();
			}
		);
	}

	/* The editor comes on screen: once it is loaded and the zoom is over. */

	function
		outside_show()
	{
		if (!state.open || state.busy || state.shown || !state.inside)
			return ;

		state.shown = true;
		state.color = state.inside.color || state.color;
		state.dots.image = state.inside.dots && state.inside.dots !== "none" ? state.inside.dots : "";
		state.inside.camera(state.camera.x, state.camera.y, state.camera.zoom);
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
		const	root = document.documentElement;
		const	host = outside_host();

		if (typeof(host.showPopover) !== "function")
		{
			if (window.console)
				console.warn("Visual Universe needs a newer browser for this (popover).");

			return ;
		}

		const	x = window.scrollX || 0;
		const	y = window.scrollY || 0;

		state.open = true;
		state.busy = true;
		state.kept = root.getAttribute("style");
		outside_measure();
		outside_plate();
		outside_style(root, "width", state.page.width + "px");
		outside_style(root, "overflow", "hidden");
		outside_style(root, "transform-origin", "0 0");
		state.dots.alpha = 0;
		outside_canvas();
		window.scrollTo({left: 0, top: 0, behavior: "instant"});
		outside_camera(x, y, 1);
		window.addEventListener("scroll", outside_scrolled, true);

		host.style.setProperty("display", "block", "important");

		try
		{
			host.showPopover();
		}
		catch (error) {}

		outside_load();

		const	zoom = INJECTOR.zoom;
		const	middle_x = x + window.innerWidth / 2;
		const	middle_y = y + window.innerHeight / 2;

		outside_travel(
			{
				x: middle_x - window.innerWidth / 2 / zoom,
				y: middle_y - window.innerHeight / 2 / zoom,
				zoom: zoom
			},
			function()
			{
				state.busy = false;

				if (state.failed)
					outside_leave();
				else
					outside_show();
			}
		);
	}

	/* The window itself must stay unscrolled: the camera does the moving. */

	function
		outside_scrolled()
	{
		if (state.open && (window.scrollX || window.scrollY))
			window.scrollTo({left: 0, top: 0, behavior: "instant"});
	}

	/*
	**	Back into the page: at the part of it in the middle of the view, as
	**	near as the page can scroll to. It ends at exactly what the page
	**	then shows by itself, so taking the camera off moves nothing.
	*/

	function
		outside_leave()
	{
		const	camera = state.camera;

		state.busy = true;

		if (state.frame)
		{
			state.frame.style.setProperty("pointer-events", "none", "important");
			state.frame.style.setProperty("opacity", "0", "important");
		}

		outside_measure();
		outside_plate();

		const	view_w = window.innerWidth;
		const	view_h = window.innerHeight;
		const	middle_x = camera.x + view_w / 2 / camera.zoom;
		const	middle_y = camera.y + view_h / 2 / camera.zoom;
		const	most_x = Math.max(0, state.page.width - Math.min(view_w, state.page.width));
		const	most_y = Math.max(0, state.page.height - view_h);
		const	to = {
			x: Math.max(0, Math.min(most_x, Math.round(middle_x - view_w / 2))),
			y: Math.max(0, Math.min(most_y, Math.round(middle_y - view_h / 2))),
			zoom: 1
		};

		const	go = function()
		{
			state.shown = false;
			outside_travel(
				to,
				function()
				{
					outside_restore(to);
				}
			);
		};

		if (state.shown)
			outside_dots_fade(0, go);
		else
			go();
	}

	function
		outside_restore(at)
	{
		const	root = document.documentElement;

		window.removeEventListener("scroll", outside_scrolled, true);

		/*
		**	Written first even when it is to be removed: Chrome writes a
		**	changed style back into the attribute late, and after a plain
		**	removal that would leave an empty style="" behind.
		*/

		root.setAttribute("style", state.kept || "");

		if (state.kept === null)
			root.removeAttribute("style");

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
			if (state.busy)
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
			outside_show();
		},

		/* The inside part: the editor's camera was written. */

		place: function(view)
		{
			if (!state.shown)
				return ;

			state.camera.x = view.x;
			state.camera.y = view.y;
			state.camera.zoom = view.zoom;
			outside_transform(view.transform);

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
