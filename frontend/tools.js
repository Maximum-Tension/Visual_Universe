/*
**	The toolbox (top left) and the tool in use.
**
**	Only tools for what the editor can already make are listed. The rest of
**	the set in assets/tools (pen, brush, code, comments, inputs...) is left
**	out until it exists.
*/

const	TOOLS = {
	tool: "select",
	list: {
		select: {tip: "Move", key: "V"},
		hand: {tip: "Hand", key: "H", icon: "hand"},
		frame: {tip: "Frame", key: "F", icon: "frame", make: "group"},
		page: {tip: "Page", key: "", icon: "page", make: "page"},
		rectangle: {tip: "Rectangle", key: "R", icon: "rectangle", make: "group"},
		ellipse: {tip: "Ellipse", key: "O", icon: "ellypse", make: "group"},
		media: {tip: "Place image / video", key: "Ctrl+Shift+K", icon: "media", make: "media"},
		text: {tip: "Text", key: "T", icon: "text", make: "text"}
	},
	modes: [{name: "design", tip: "Design", icon: "design"}],
	groups: [
		{tools: ["select", "hand"], shown: "select"},
		{tools: ["page", "frame"], shown: "frame"},
		{tools: ["rectangle", "ellipse", "media"], shown: "rectangle"},
		{tools: ["text"], shown: "text"}
	],
	fill: {frame: "#FFFFFF", page: "#FFFFFF", rectangle: "#D9D9D9", ellipse: "#D9D9D9"},
	icons: {},
	buttons: [],
	panel: null,
	fly: null,
	hold: null,
	drag: null,
	files: null,
	fresh: null,
	threshold: 3
};

/*
**	There is no select icon in assets/tools yet: this is the default cursor
**	(assets/cursors/default.svg) drawn as an outline like the other icons.
*/

const	TOOLS_SELECT_SVG = (
	'<svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">' +
	'<path opacity="0.5" transform="translate(-9.7 -9.7)" d="M13.5519 14.7887C13.2971 14.0243 14.0243 ' +
	'13.2971 14.7887 13.5519L24.8176 16.8948C25.7091 17.192 25.7091 18.4529 24.8176 18.7501L23.9337 ' +
	'19.0447L21.9806 19.7756L25.633 23.3386C26.0229 23.719 26.0268 24.3447 25.6416 24.7299L24.7299 ' +
	'25.6416C24.3447 26.0268 23.719 26.0229 23.3386 25.633L19.7756 21.9806L19.0447 23.9337L18.7501 ' +
	'24.8176C18.4529 25.7091 17.192 25.7091 16.8948 24.8176L13.5519 14.7887Z" stroke="#EBEFF5" ' +
	'stroke-linecap="round" stroke-linejoin="round"/></svg>'
);

workspace.hand = false;

function
	tools_icon(name, holder)
{
	if (!name)
	{
		holder.innerHTML = TOOLS_SELECT_SVG;
		return ;
	}

	if (!TOOLS.icons[name])
	{
		TOOLS.icons[name] = fetch("assets/tools/" + name + ".svg").then(
			function(response)
			{
				return (response.ok ? response.text() : Promise.reject());
			}
		);
	}

	TOOLS.icons[name].then(
		function(text)
		{
			holder.innerHTML = text;
		},
		function()
		{
			const	img = document.createElement("img");

			img.src = "assets/tools/" + name + ".svg";
			img.alt = "";
			holder.textContent = "";
			holder.appendChild(img);
		}
	);
}

function
	tools_tip(name)
{
	const	tool = TOOLS.list[name];

	return (tool.key ? tool.tip + " (" + tool.key + ")" : tool.tip);
}

function
	tools_build()
{
	const	panel = document.createElement("div");
	const	modes = document.createElement("div");
	const	column = document.createElement("div");

	panel.id = "vu_tools";
	modes.className = "vu_tools_panel";
	column.className = "vu_tools_panel vu_tools_col";

	for (const mode of TOOLS.modes)
	{
		const	button = document.createElement("button");

		button.className = "vu_tool on";
		button.title = mode.tip;
		tools_icon(mode.icon, button);
		modes.appendChild(button);
	}

	for (const group of TOOLS.groups)
	{
		const	button = document.createElement("button");

		button.className = "vu_tool";
		button.__group = group;
		button.appendChild(document.createElement("span"));

		if (group.tools.length > 1)
		{
			const	more = document.createElement("i");

			more.className = "vu_tool_more";
			button.appendChild(more);
		}

		button.addEventListener("pointerdown", tools_button_down);
		button.addEventListener("contextmenu", function(event){event.preventDefault();});
		column.appendChild(button);
		TOOLS.buttons.push(button);
	}

	panel.appendChild(modes);
	panel.appendChild(column);
	panel.addEventListener("pointerdown", function(event){event.stopPropagation();});
	panel.addEventListener("wheel", function(event){event.preventDefault();}, {passive: false});
	document.body.appendChild(panel);
	TOOLS.panel = panel;
	tools_paint();
}

function
	tools_paint()
{
	for (const button of TOOLS.buttons)
	{
		const	group = button.__group;
		const	name = group.shown;
		const	holder = button.firstChild;

		if (holder.__name !== name)
		{
			holder.__name = name;
			tools_icon(TOOLS.list[name].icon, holder);
		}

		button.title = tools_tip(name);
		button.classList.toggle("on", group.tools.indexOf(TOOLS.tool) >= 0);
	}
}

/*
**	A press picks the group's tool. Holding it, a right click or a press on
**	the corner mark opens the group's list instead.
*/

function
	tools_button_down(event)
{
	const	button = event.currentTarget;
	const	group = button.__group;

	event.preventDefault();
	tools_fly_close();

	if (group.tools.length < 2)
	{
		tools_set(group.shown);
		return ;
	}

	const	rect = button.getBoundingClientRect();
	const	corner = event.clientX > rect.right - 11 && event.clientY > rect.bottom - 11;

	if (event.button === 2 || corner)
	{
		tools_fly_open(button);
		return ;
	}

	tools_set(group.shown);
	clearTimeout(TOOLS.hold);
	TOOLS.hold = setTimeout(function(){tools_fly_open(button);}, 350);

	const	release = function()
	{
		clearTimeout(TOOLS.hold);
		window.removeEventListener("pointerup", release, true);
	};

	window.addEventListener("pointerup", release, true);
}

function
	tools_fly_open(button)
{
	const	group = button.__group;
	const	fly = document.createElement("div");
	const	rect = button.getBoundingClientRect();

	tools_fly_close();
	fly.className = "vu_tools_panel vu_tools_fly";
	fly.style.left = (rect.right + 8) + "px";
	fly.style.top = rect.top + "px";

	for (const name of group.tools)
	{
		const	item = document.createElement("div");
		const	icon = document.createElement("span");
		const	label = document.createElement("span");
		const	key = document.createElement("em");

		item.className = name === TOOLS.tool ? "vu_tools_item on" : "vu_tools_item";
		label.textContent = TOOLS.list[name].tip;
		key.textContent = TOOLS.list[name].key;
		tools_icon(TOOLS.list[name].icon, icon);
		item.append(icon, label, key);
		item.addEventListener(
			"pointerup",
			function()
			{
				tools_fly_close();
				tools_set(name);
			}
		);
		fly.appendChild(item);
	}

	fly.addEventListener("pointerdown", function(event){event.stopPropagation();});
	document.body.appendChild(fly);
	TOOLS.fly = fly;
	fly.style.cursor = tools_panel_cursor();
	setTimeout(function(){window.addEventListener("pointerdown", tools_fly_outside, true);}, 0);
}

function
	tools_fly_outside(event)
{
	if (TOOLS.fly && !TOOLS.fly.contains(event.target))
		tools_fly_close();
}

function
	tools_fly_close()
{
	window.removeEventListener("pointerdown", tools_fly_outside, true);

	if (TOOLS.fly)
		TOOLS.fly.remove();

	TOOLS.fly = null;
}

function
	tools_set(name)
{
	if (!TOOLS.list[name])
		return ;

	if (TOOLS.drag)
		tools_drag_stop();

	const	previous = TOOLS.tool;

	TOOLS.tool = name;
	TOOLS.files = null;

	for (const group of TOOLS.groups)
	{
		if (group.tools.indexOf(name) >= 0)
			group.shown = name;
	}

	if (name !== "select" && editor.editing_text)
		editor_text_edit_end();

	workspace.hand = name === "hand";
	workspace_space_sync();
	workspace.viewport.style.cursor = TOOLS.list[name].make ? tools_cursor() : "";
	TOOLS.panel.style.cursor = tools_panel_cursor();

	if (TOOLS.list[name].make && editor.hover)
	{
		editor.hover = null;
		editor_notify();
	}

	tools_paint();

	if (name === "media" && previous !== "media")
		tools_pick_files();
}

/*
**	The toolbox shows the tool's cursor too, so picking a tool shows it
**	at once.
*/

function
	tools_panel_cursor()
{
	if (TOOLS.tool === "hand")
		return ("grab");

	return (TOOLS.list[TOOLS.tool].make ? tools_cursor() : "");
}

function
	tools_cursor()
{
	return (typeof(cursor_css) === "function" ? cursor_css("point", 0, "crosshair") : "crosshair");
}

/*
**	The media tool asks for the files first, then places them where the
**	view is clicked.
*/

function
	tools_pick_files()
{
	const	input = document.createElement("input");

	input.type = "file";
	input.multiple = true;
	input.accept = "image/*,video/*,audio/*,.svg,.pdf";
	input.addEventListener(
		"change",
		function()
		{
			if (TOOLS.tool !== "media")
				return ;

			if (input.files && input.files.length)
				TOOLS.files = Array.prototype.slice.call(input.files);
			else
				tools_set("select");
		}
	);
	input.addEventListener(
		"cancel",
		function()
		{
			if (TOOLS.tool === "media")
				tools_set("select");
		}
	);
	input.click();
}

/*
**	Where a new object goes: into the group or page it is drawn on, or the
**	scope.
*/

function
	tools_parent(world)
{
	const	hit = TOOLS.tool === "page" ? null : editor_hit(world.x, world.y);

	if (
		hit && !hit.locked && (hit.type === "group" ||
		(hit.type === "page" && !hit.src && !hit.live))
	)
		return (hit);

	return (editor.scope || null);
}

function
	tools_hover(event)
{
	if (!TOOLS.list[TOOLS.tool].make || (TOOLS.tool === "media" && !TOOLS.files))
		return (false);

	workspace.viewport.style.cursor = tools_cursor();

	if (editor.hover)
	{
		editor.hover = null;
		editor_notify();
	}

	return (true);
}

function
	tools_press(event)
{
	const	tool = TOOLS.list[TOOLS.tool];

	if (!tool.make)
		return (false);

	if (TOOLS.tool === "media" && !TOOLS.files)
		return (false);

	if (editor.editing_text)
		editor_text_edit_end();

	event.preventDefault();

	const	world = workspace_screen_to_world(event.clientX, event.clientY);

	TOOLS.drag = {
		pointer: event.pointerId,
		start: world,
		client_x: event.clientX,
		client_y: event.clientY,
		parent: tools_parent(world),
		object: null,
		last: event
	};

	try
	{
		workspace.viewport.setPointerCapture(event.pointerId);
	}
	catch (error)
	{}

	window.addEventListener("pointermove", tools_drag_move, true);
	window.addEventListener("pointerup", tools_drag_up, true);
	window.addEventListener("pointercancel", tools_drag_up, true);
	window.addEventListener("keydown", tools_drag_keys, true);
	window.addEventListener("keyup", tools_drag_keys, true);
	return (true);
}

function
	tools_drag_stop()
{
	window.removeEventListener("pointermove", tools_drag_move, true);
	window.removeEventListener("pointerup", tools_drag_up, true);
	window.removeEventListener("pointercancel", tools_drag_up, true);
	window.removeEventListener("keydown", tools_drag_keys, true);
	window.removeEventListener("keyup", tools_drag_keys, true);

	const	drag = TOOLS.drag;

	TOOLS.drag = null;

	if (drag && drag.object && !drag.done)
	{
		workspace_object_detach(drag.object);
		editor_select([], false);
		workspace_bake();
	}
}

/*
**	The box from the press to the pointer, in the parent's space. Shift
**	keeps it square, Alt draws it from its middle.
*/

function
	tools_box(drag, event)
{
	const	now = workspace_screen_to_world(event.clientX, event.clientY);
	const	from = editor_to_local(drag.parent, drag.start.x, drag.start.y);
	const	to = editor_to_local(drag.parent, now.x, now.y);
	let		dx = to.x - from.x;
	let		dy = to.y - from.y;

	if (event.shiftKey)
	{
		const	side = Math.max(Math.abs(dx), Math.abs(dy));

		dx = (dx < 0 ? -1 : 1) * side;
		dy = (dy < 0 ? -1 : 1) * side;
	}

	let		x = Math.min(from.x, from.x + dx);
	let		y = Math.min(from.y, from.y + dy);
	let		width = Math.abs(dx);
	let		height = Math.abs(dy);

	if (event.altKey)
	{
		x = from.x - width;
		y = from.y - height;
		width *= 2;
		height *= 2;
	}

	return (
		{
			x: Math.round(x), y: Math.round(y),
			width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height))
		}
	);
}

function
	tools_props(name, box)
{
	const	props = {x: box.x, y: box.y, width: box.width, height: box.height};

	if (TOOLS.fill[name])
		props.color = TOOLS.fill[name];

	if (name === "ellipse")
		props.style = {borderRadius: "50%"};

	/*
	**	A text drawn as a box keeps that box (fixed_size): it wraps inside
	**	it instead of growing with what is typed.
	*/

	if (name === "text")
	{
		Object.assign(
			props,
			{
				text: "", font_size: 16, fixed_size: true,
				style: {color: tools_text_color(TOOLS.drag ? TOOLS.drag.parent : null), whiteSpace: "pre-wrap"}
			}
		);
	}

	return (props);
}

function
	tools_drag_move(event)
{
	const	drag = TOOLS.drag;

	if (!drag || event.pointerId !== drag.pointer)
		return ;

	drag.last = event;

	const	make = TOOLS.list[TOOLS.tool].make;

	if (make === "media")
		return ;

	if (
		!drag.object &&
		Math.hypot(event.clientX - drag.client_x, event.clientY - drag.client_y) < TOOLS.threshold
	)
		return ;

	const	box = tools_box(drag, event);

	if (!drag.object)
	{
		drag.object = workspace_object_create(make, tools_props(TOOLS.tool, box), drag.parent, undefined);
		editor_select([drag.object], false);
	}

	const	object = drag.object;

	object.x = box.x;
	object.y = box.y;
	object.width = box.width;
	object.height = box.height;
	layout_commit(object);
	workspace_bake_objects([object]);
	editor_notify();
}

function
	tools_drag_keys(event)
{
	if (event.key === "Escape" && event.type === "keydown")
	{
		event.preventDefault();
		event.stopPropagation();
		tools_drag_stop();
		return ;
	}

	if ((event.key === "Shift" || event.key === "Alt") && TOOLS.drag)
	{
		const	last = TOOLS.drag.last;

		event.preventDefault();
		tools_drag_move(
			{
				pointerId: TOOLS.drag.pointer,
				clientX: last.clientX, clientY: last.clientY,
				shiftKey: event.shiftKey, altKey: event.altKey
			}
		);
	}
}

function
	tools_drag_up(event)
{
	const	drag = TOOLS.drag;

	if (!drag || event.pointerId !== drag.pointer)
		return ;

	const	name = TOOLS.tool;
	const	make = TOOLS.list[name].make;
	let		object = drag.object;

	drag.done = true;
	tools_drag_stop();

	if (event.type === "pointercancel")
	{
		if (object)
		{
			workspace_object_detach(object);
			workspace_bake();
		}

		return ;
	}

	const	local = editor_to_local(drag.parent, drag.start.x, drag.start.y);

	if (make === "media")
	{
		const	files = TOOLS.files;

		tools_set("select");
		editor_place_files(files, drag.parent, local, false);
		return ;
	}

	if (make === "text")
	{
		tools_set("select");

		if (object)
			tools_text_start(object, drag.client_x, drag.client_y);
		else
			tools_text(drag.parent, local, event);

		return ;
	}

	if (!object)
	{
		const	size = name === "page" ? MEDIA_SIZE.page : {width: 100, height: 100};

		object = workspace_object_create(
			make,
			tools_props(name, {x: Math.round(local.x), y: Math.round(local.y), width: size.width, height: size.height}),
			drag.parent, undefined
		);
	}

	tools_record(object);
	tools_set("select");
	workspace_bake();
	editor_select([object], false);
}

function
	tools_record(object)
{
	const	parent = object.parent;
	const	list = parent ? parent.children : workspace.objects;
	const	index = list.indexOf(object);

	editor_history_push(
		{
			undo: function(){workspace_object_detach(object);},
			redo: function(){workspace_object_attach(object, parent, index);}
		}
	);
}

/*
**	A click with the text tool starts an empty text there, in edit. Left
**	empty, it is taken away again with its history.
*/

function
	tools_text(parent, local, event)
{
	const	object = workspace_object_create(
		"text",
		{
			x: Math.round(local.x), y: Math.round(local.y), width: 1, height: 20,
			text: "", font_size: 16, style: {color: tools_text_color(parent), whiteSpace: "pre"}
		},
		parent, undefined
	);

	tools_text_start(object, event.clientX, event.clientY);
}

function
	tools_text_color(parent)
{
	return (parent ? "#000000" : "#FFFFFF");
}

function
	tools_text_start(object, client_x, client_y)
{
	tools_record(object);
	TOOLS.fresh = {object: object, mark: editor.history_index};
	workspace_bake();
	editor_select([object], false);
	editor_text_edit_start(object, client_x, client_y);
}

function
	tools_text_done(object)
{
	const	fresh = TOOLS.fresh;

	if (!fresh || fresh.object !== object)
		return ;

	TOOLS.fresh = null;

	if (object.dom.textContent.length)
		return ;

	workspace_object_detach(object);

	if (editor.history_index >= fresh.mark && editor.history[fresh.mark])
	{
		editor.history.length = fresh.mark;
		editor.history_index = fresh.mark - 1;
	}

	editor.selection = editor.selection.filter(function(item){return (item !== object);});
	workspace_bake();
}

function
	tools_key(event)
{
	if (editor.editing_text || event.repeat || event.altKey)
		return ;

	const	target = event.target;

	if (
		target && (target.isContentEditable ||
		/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || ""))
	)
		return ;

	const	command = event.ctrlKey || event.metaKey;

	if (event.key === "Escape")
	{
		if (TOOLS.fly)
		{
			tools_fly_close();
			event.preventDefault();
			event.stopPropagation();
			return ;
		}

		if (TOOLS.tool !== "select" && !TOOLS.drag)
		{
			event.preventDefault();
			event.stopPropagation();
			tools_set("select");
		}

		return ;
	}

	if (command && event.shiftKey && event.code === "KeyK")
	{
		event.preventDefault();
		event.stopPropagation();
		tools_set("media");
		return ;
	}

	if (command || event.shiftKey)
		return ;

	const	name = {
		KeyV: "select", KeyH: "hand", KeyF: "frame", KeyR: "rectangle",
		KeyO: "ellipse", KeyT: "text"
	}[event.code];

	if (!name)
		return ;

	event.preventDefault();
	tools_set(name);
}

window.addEventListener("keydown", tools_key, true);
tools_build();
