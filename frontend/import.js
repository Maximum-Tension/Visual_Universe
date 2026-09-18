
const	IMPORT = {
	serial: 0,
	font_text: "",
	ours: ["editor_style", "editor_freeze", "import_styles", "import_fonts"],
	page: null,
	hover: null,
	rect: null,
	depth: 6,
	skip: ["SCRIPT", "STYLE", "LINK", "META", "NOSCRIPT", "HEAD", "TITLE"],
	inline: [
		"SPAN", "A", "B", "I", "EM", "STRONG", "SMALL", "U", "S", "SUB",
		"SUP", "CODE", "BR", "SVG", "LABEL", "TIME", "ABBR", "MARK",
		"FONT", "WBR", "PICTURE", "Q", "CITE", "KBD", "SAMP", "VAR"
	],
};

function
	import_can(page)
{
	if (!page || page.type !== "page")
		return (false);

	try
	{
		return (!!page.dom.contentDocument && !!page.dom.contentDocument.body);
	}
	catch (error)
	{
		return (false);
	}
}

function
	import_set_html(page, html, base)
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
	import_scale()
{
	return (1);
}

function
	import_scroll(doc)
{
	if (!doc)
		return ({x: 0, y: 0});

	const	root = doc.documentElement || {};
	const	view = doc.defaultView;

	return (
		{
			x: (view ? view.pageXOffset : 0) || root.scrollLeft || 0,
			y: (view ? view.pageYOffset : 0) || root.scrollTop || 0
		}
	);
}

function
	import_rect(node, doc)
{
	const	rect = node.getBoundingClientRect();
	const	scroll = import_scroll(doc);
	const	scale = import_scale();

	return (
		{
			x: (rect.left + scroll.x) / scale,
			y: (rect.top + scroll.y) / scale,
			width: rect.width / scale,
			height: rect.height / scale
		}
	);
}

function
	import_inline(node)
{
	for (const child of node.children)
	{
		if (IMPORT.inline.indexOf(child.tagName.toUpperCase()) < 0)
			return (false);
	}

	return (true);
}

function
	import_fonts(doc)
{
	const	found = [];
	let		sheets = [];

	try
	{
		sheets = Array.prototype.slice.call(doc.styleSheets);
	}
	catch (error)
	{
		return ;
	}

	for (const sheet of sheets)
	{
		if (sheet.ownerNode && sheet.ownerNode.id === "editor_style")
			continue ;

		let	rules = null;

		try
		{
			rules = sheet.cssRules;
		}
		catch (error)
		{
			continue ;
		}

		if (!rules)
			continue ;

		for (const rule of rules)
			if (rule.type === 5)
				found.push(rule.cssText);
	}

	if (!found.length)
		return ;

	for (const text of found)
	{
		if (IMPORT.font_text.indexOf(text) < 0)
			IMPORT.font_text += text + "\n";
	}

	import_fonts_apply(document);
}

function
	import_style_tag(doc, id)
{
	if (!doc)
		return (null);

	let	tag = doc.getElementById(id);

	if (!tag)
	{
		tag = doc.createElement("style");
		tag.id = id;
		(doc.head || doc.documentElement).appendChild(tag);
	}

	return (tag);
}

function
	import_fonts_apply(doc)
{
	if (!IMPORT.font_text || !doc)
		return (false);

	const	tag = import_style_tag(doc, "import_fonts");

	if (!tag || tag.textContent === IMPORT.font_text)
		return (false);

	tag.textContent = IMPORT.font_text;
	return (true);
}

function
	import_kind(node)
{
	const	tag = node.tagName.toUpperCase();

	if (tag === "IMG")
		return ("image");

	if (tag === "VIDEO")
		return ("video");

	if (tag === "AUDIO")
		return ("audio");

	if (tag === "SVG")
		return ("text");

	if (!node.children.length && !node.textContent.trim())
		return ("group");

	if (import_inline(node))
		return ("text");

	return ("group");
}

function
	import_adopt(node, doc, parent, origin, depth, pin, source)
{
	if (IMPORT.skip.indexOf(node.tagName.toUpperCase()) >= 0)
		return (null);

	source = source || node;

	const	view = doc.defaultView;
	const	box = import_rect(source, doc);

	if (box.width < 1 || box.height < 1)
		return (null);

	import_fonts(doc);

	const	kind = import_kind(source);
	const	computed = view.getComputedStyle(source);
	const	scale = import_scale();

	const	props = {
		x: Math.round(origin.x),
		y: Math.round(origin.y),
		width: Math.round(box.width),
		height: Math.round(box.height),
		flow: !pin
	};

	if (kind === "text")
		props.font_size = Math.round((parseFloat(computed.fontSize) || 16) / scale);

	const	radius = parseFloat(computed.borderTopLeftRadius);

	if (radius)
		props.radius = Math.round(radius / scale);

	const	object = workspace_object_wrap(node, kind, props, parent, undefined);

	if (object && object.flow)
		workspace_measure(object);

	return (object);
}

function
	import_pin(object)
{
	if (!object || !object.flow || !object.dom)
		return (false);

	workspace_measure(object);
	object.flow = false;
	object.x = Math.round(object.x);
	object.y = Math.round(object.y);
	object.width = Math.max(1, Math.round(object.width));
	object.height = Math.max(1, Math.round(object.height));
	object.css = layout_default_object(object);
	workspace_bake_subtree(object);
	workspace_update();
	return (true);
}

function
	import_css_urls(text, base)
{
	if (!base)
		return (text);

	return (
		text.replace(
			/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
			function(whole, quote, target)
			{
				if (/^(data:|blob:|https?:|#)/i.test(target))
					return (whole);

				try
				{
					return ("url(\"" + new URL(target, base).href + "\")");
				}
				catch (error)
				{
					return (whole);
				}
			}
		)
	);
}

function
	import_absolutize(clone, base)
{
	if (!base)
		return ;

	const	fix = function(element, attribute)
	{
		const	value = element.getAttribute(attribute);

		if (!value || /^(data:|blob:|https?:|#|mailto:)/i.test(value))
			return ;

		try
		{
			element.setAttribute(attribute, new URL(value, base).href);
		}
		catch (error) {}
	};

	const	all = [clone].concat(Array.prototype.slice.call(clone.querySelectorAll("*")));

	for (const element of all)
	{
		if (element.hasAttribute("src"))
			fix(element, "src");

		if (element.hasAttribute("href"))
			fix(element, "href");

		if (element.hasAttribute("poster"))
			fix(element, "poster");

		if (element.hasAttribute("srcset"))
		{
			const	parts = element.getAttribute("srcset").split(",");

			element.setAttribute(
				"srcset",
				parts.map(
					function(entry)
					{
						const	bits = entry.trim().split(/\s+/);

						try
						{
							bits[0] = new URL(bits[0], base).href;
						}
						catch (error) {}

						return (bits.join(" "));
					}
				).join(", ")
			);
		}

		if (element.style && element.style.cssText)
			element.style.cssText = import_css_urls(element.style.cssText, base);
	}
}

function
	import_disarm(node)
{
	const	saved = [];
	const	all = [node].concat(Array.prototype.slice.call(node.querySelectorAll("*")));

	for (const element of all)
	{
		const	drop = [];

		for (const attribute of element.attributes)
		{
			if (attribute.name.indexOf("on") === 0)
				drop.push(attribute.name);
		}

		for (const name of drop)
		{
			saved.push(
				{
					node: element,
					name: name,
					value: element.getAttribute(name)
				}
			);
			element.removeAttribute(name);
		}
	}

	const	scripts = node.querySelectorAll("script");

	for (const script of scripts)
		script.parentNode.removeChild(script);

	return (saved);
}

function
	import_rearm(saved)
{
	if (!saved)
		return (false);

	for (const entry of saved)
		entry.node.setAttribute(entry.name, entry.value);

	return (true);
}

function
	import_carry(object, doc, target)
{
	if (!object || !object.dom || !doc)
		return (false);

	const	node = object.dom;

	if (node.nodeType !== 1)
		return (false);

	target = target || document;
	import_fonts_apply(target);
	object.disarmed = import_disarm(node);
	import_absolutize(node, node.baseURI || doc.baseURI);
	return (true);
}

function
	import_resync(object)
{
	if (!object || !object.dom)
		return (false);

	if (object.flow)
	{
		workspace_measure(object);
		workspace_update();
		return (true);
	}

	const	node = object.dom;
	const	view = node.ownerDocument ? node.ownerDocument.defaultView : null;

	if (!view)
		return (false);

	const	computed = view.getComputedStyle(node);
	const	scale = workspace.baked_zoom || 1;
	const	width = parseFloat(computed.width) / scale;
	const	height = parseFloat(computed.height) / scale;

	if (width > 0)
		object.width = Math.round(width);

	if (height > 0)
		object.height = Math.round(height);

	layout_commit(object);
	workspace_bake_subtree(object);
	workspace_update();
	return (true);
}

function
	import_move(event)
{
	if (!IMPORT.page)
		return ;

	const	doc = IMPORT.page.doc;
	const	node = doc.elementFromPoint(event.clientX, event.clientY);

	if (!node || node === doc.body || node === doc.documentElement)
		return ;

	IMPORT.hover = node;

	const	box = import_rect(node, doc);
	const	base = editor_to_world(IMPORT.page, 0, 0);

	IMPORT.rect = {
		x: base.x + box.x, y: base.y + box.y,
		width: box.width, height: box.height
	};
	editor_notify();
}

function
	import_take(event)
{
	if (!IMPORT.page || !IMPORT.hover)
		return ;

	event.preventDefault();
	event.stopPropagation();

	const	page = IMPORT.page;
	const	source = IMPORT.hover;
	const	doc = page.doc;
	const	box = import_rect(source, doc);
	const	base = editor_to_world(page, 0, 0);
	const	node = source.cloneNode(true);

	import_absolutize(node, source.baseURI || doc.baseURI);

	const	object = import_adopt(
		node, doc, null,
		{x: base.x + box.x, y: base.y + box.y}, 0, true, source
	);

	import_cancel();

	if (!object)
		return ;

	const	list = workspace.objects;
	const	index = list.indexOf(object);

	editor_history_push(
		{
			undo: function(){workspace_object_detach(object);},
			redo: function(){workspace_object_attach(object, null, index);}
		}
	);
	layout_commit(object);
	workspace_bake();
	editor_select([object], false);
}

function
	import_load_url(page, target, endpoint)
{
	const	route = (endpoint || "/proxy") + "?url=" + encodeURIComponent(target);

	return (
		fetch(route).then(
			function(response)
			{
				if (!response.ok)
					throw new Error("proxy returned " + response.status);

				return (response.text());
			}
		).then(
			function(html)
			{
				const	loaded = import_set_html(page, html, target);

				workspace_bake();
				return (loaded);
			}
		)
	);
}

function
	import_probe(page, wx, wy)
{
	if (!page || page.type !== "page" || !import_can(page))
		return (null);

	const	doc = page.dom.contentDocument;
	const	base = editor_to_world(page, 0, 0);
	const	scroll = import_scroll(doc);
	const	scale = import_scale();
	const	node = doc.elementFromPoint(
		(wx - base.x) * scale - scroll.x,
		(wy - base.y) * scale - scroll.y
	);

	if (!node || node === doc.body || node === doc.documentElement)
		return (null);

	if (node.__obj)
		return (null);

	const	box = import_rect(node, doc);

	if (box.width < 1 || box.height < 1)
		return (null);

	return (
		{
			node: node,
			doc: doc,
			page: page,
			rect: {
				x: base.x + box.x, y: base.y + box.y,
				width: box.width, height: box.height
			},
			local: {x: box.x, y: box.y}
		}
	);
}

function
	import_take_at(page, wx, wy)
{
	const	found = import_probe(page, wx, wy);

	if (!found)
		return (null);

	const	object = import_adopt(
		found.node, found.doc, page, found.local, 0, false
	);

	if (!object)
		return (null);

	const	index = page.children.indexOf(object);

	editor_history_push(
		{
			undo: function(){workspace_object_detach(object);},
			redo: function(){workspace_object_attach(object, page, index);}
		}
	);
	layout_commit(object);
	IMPORT.rect = null;
	workspace_bake();
	return (object);
}

function
	import_absorb(page)
{
	if (!import_can(page))
		return (null);

	const	doc = page.dom.contentDocument;
	const	originals = Array.prototype.slice.call(doc.body.children);
	const	made = [];

	for (const node of originals)
	{
		const	box = import_rect(node, doc);
		const	object = import_adopt(node, doc, page, {x: box.x, y: box.y}, 0, false);

		if (object)
			made.push(object);
	}

	for (const object of made)
		layout_commit(object);

	workspace_bake();
	editor_notify();
	return (made);
}

function
	import_pick(page)
{
	if (!import_can(page))
		return (false);

	import_cancel();
	IMPORT.page = page;
	page.doc = page.dom.contentDocument;
	page.dom.style.pointerEvents = "auto";
	page.doc.addEventListener("pointermove", import_move, true);
	page.doc.addEventListener("pointerdown", import_take, true);
	page.doc.addEventListener("click", import_swallow, true);
	workspace.viewport.classList.add("is_picking");
	return (true);
}

function
	import_swallow(event)
{
	if (!IMPORT.page)
		return ;

	event.preventDefault();
	event.stopPropagation();
}

function
	import_cancel()
{
	if (!IMPORT.page)
		return ;

	const	doc = IMPORT.page.doc;

	if (doc)
	{
		doc.removeEventListener("pointermove", import_move, true);
		doc.removeEventListener("pointerdown", import_take, true);
		doc.removeEventListener("click", import_swallow, true);
	}

	IMPORT.page = null;
	IMPORT.hover = null;
	IMPORT.rect = null;
	workspace.viewport.classList.remove("is_picking");
	editor_pages_lock();
	editor_notify();
}
