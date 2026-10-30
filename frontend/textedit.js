
/*
**	Text editing the Sublime Text way, on top of the browser's own editing of
**	the text being edited (which still types for a single caret and does
**	IME, spelling, formatting keys and drag and drop):
**
**	  Ctrl + click / drag             add a caret / a selection
**	  Alt + drag, Shift + right drag  column selection (Ctrl: added to it)
**	  Ctrl + D                        the word, then its next occurrence
**	  Ctrl + K, Ctrl + D              skip this occurrence for the next
**	  Alt + F3                        every occurrence
**	  Ctrl + Shift + L                split the selection into lines
**	  Ctrl + Alt + Up / Down          a caret on the line above / below
**	  Ctrl + Shift + Backspace / Del  delete to the start / end of the line
**	  Ctrl + Shift + K                delete the whole line
**	  Ctrl + K, Ctrl + U / L          upper / lower case
**	  Escape                          back to one caret (again: stop editing)
**
**	Typing, deleting, Enter, paste, cut / copy and the arrow keys work at
**	every caret. Undo / redo inside an edit are kept here: the browser's own
**	history loses track as soon as a script changes the text.
**
**	Positions are offsets in the text as it reads (textedit_model): text as
**	it is, a <br> as a line break, a block inside the text (the <div>s the
**	browser's Enter makes) as starting a line. Enter types "\n" where the
**	text keeps line breaks (white-space: pre*, the editor's own texts) and a
**	<br> elsewhere. Editing such a text first flattens those <div>s and
**	<br>s into "\n" (put back as they were if nothing is changed).
*/

const	TEXTEDIT = {
	merge: 1000,		// ms within which typing is one undo step
	history: 500,		// undo steps kept per edit
	chord: 2000,		// ms Ctrl + K waits for its second key
	blocks: /^(DIV|P|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE|TABLE|TR|SECTION|ARTICLE|HEADER|FOOTER)$/,
	word: /[\p{L}\p{N}_]/u,
	highlight: "vu_multi",
	soft: "#089BF7",	// soft_selection's colour (its layer's opacity is in editor.css)
	multi_click: 500,
	fade: [0.1, 700, 150],	// the mouse cursor while typed text runs under it: opacity, ms to fade, ms back
	multi_click_unused: 0,	// ms between clicks that make a Ctrl + double / triple click
	settle: 120,		// ms after the camera stops before the selection is measured again
	soft_scale: 2.5,	// ...unless only zoomed in up to this much and moved little: left as it is
	soft_line: 60,		// px: the selection is drawn no bigger than lines this tall, then scaled
	caret: [2, 5, 1 / 26],	// caret width: least, most, and per pixel of its height
	format: {formatBold: "bold", formatItalic: "italic", formatUnderline: "underline", formatStrikeThrough: "strikeThrough"},
	nav: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]
};

/*
**	The text as it reads, and where each part of it is in the document:
**	segments {node, start, len} for text nodes and <br>s, {virtual} for the
**	line a block starts. A <br> that ends its block (or the text) is the
**	browser's placeholder for an empty last line: it reads as nothing.
*/

function
	textedit_model(root)
{
	const	segs = [];
	let		text = "";
	let		pending = false;
	let		tail_nl = false;
	const	keep = !!root.__vu_keep;

	/*
	**	Where line breaks are kept, a "\n" ending the text just before a
	**	block starts or ends is not drawn as a line of its own (the block's
	**	edge is the break): no virtual line there.
	*/

	const	edge = function()
	{
		pending = pending || (text.length > 0 && !(keep && tail_nl));
	};
	const	brk = function()
	{
		if (!pending)
			return ;

		segs.push({virtual: true, start: text.length, len: 1});
		text += "\n";
		pending = false;
		tail_nl = false;
	};
	const	visit = function(node)
	{
		for (let child = node.firstChild; child; child = child.nextSibling)
		{
			if (child.nodeType === 3)
			{
				if (!child.data.length)
					continue ;

				brk();
				segs.push({node: child, start: text.length, len: child.data.length});
				text += child.data;
				tail_nl = child.data.charCodeAt(child.data.length - 1) === 10;
			}
			else if (child.nodeType !== 1)
				continue ;
			else if (child.nodeName === "BR")
			{
				const	tail = textedit_placeholder(root, child);

				brk();
				segs.push({node: child, br: true, start: text.length, len: tail ? 0 : 1});

				if (!tail)
					text += "\n";

				tail_nl = false;
			}
			else if (TEXTEDIT.blocks.test(child.nodeName))
			{
				edge();
				visit(child);
				edge();
			}
			else
				visit(child);
		}
	};

	visit(root);
	return ({text: text, segs: segs});
}

function
	textedit_placeholder(root, br)
{
	for (let node = br; node && node !== root; node = node.parentNode)
	{
		for (let next = node.nextSibling; next; next = next.nextSibling)
		{
			if (next.nodeType === 1 || (next.nodeType === 3 && next.data.length))
				return (false);
		}

		if (node.parentNode !== root && TEXTEDIT.blocks.test(node.parentNode.nodeName))
			return (true);
	}

	return (true);
}

function
	textedit_index(node)
{
	let	index = 0;

	while ((node = node.previousSibling))
		index++;

	return (index);
}

function
	textedit_seg_start(seg)
{
	if (seg.node.nodeType === 3)
		return ({node: seg.node, offset: 0});

	return ({node: seg.node.parentNode, offset: textedit_index(seg.node)});
}

function
	textedit_seg_end(seg)
{
	if (seg.node.nodeType === 3)
		return ({node: seg.node, offset: seg.len});

	return ({node: seg.node.parentNode, offset: textedit_index(seg.node) + seg.len});
}

/*
**	Offset -> place in the document. Between two parts, the one before is
**	taken (typed text takes its style, as in the browser), except at the
**	start of a line, which belongs to the line.
*/

function
	textedit_point(model, root, offset)
{
	const	line_start = offset > 0 && model.text[offset - 1] === "\n";
	let		before = null;
	let		after = null;

	for (const seg of model.segs)
	{
		if (seg.virtual)
			continue ;

		const	end = seg.start + seg.len;

		if (seg.node.nodeType === 3 && offset > seg.start && offset < end)
			return ({node: seg.node, offset: offset - seg.start});

		if (seg.start > offset)
			break ;

		if (end === offset)
			before = seg;

		if (seg.start === offset && !after)
			after = seg;
	}

	if (line_start ? after : !before && after)
		return (textedit_seg_start(after));

	if (before)
		return (textedit_seg_end(before));

	return ({node: root, offset: offset > 0 ? root.childNodes.length : 0});
}

/*
**	Place in the document -> offset (null when it is not in the text).
*/

function
	textedit_offset(model, root, node, offset)
{
	if (!node || (node !== root && !root.contains(node)))
		return (null);

	if (node.nodeType === 3)
	{
		for (const seg of model.segs)
		{
			if (seg.node === node)
				return (seg.start + Math.min(offset, seg.len));
		}

		offset = 0;
	}

	const	range = root.ownerDocument.createRange();
	let		result = 0;

	for (const seg of model.segs)
	{
		if (seg.virtual)
			continue ;

		const	start = textedit_seg_start(seg);

		range.setStart(start.node, start.offset);
		range.collapse(true);

		if (range.comparePoint(node, offset) <= 0)
			return (seg.start);

		result = seg.start + seg.len;
	}

	return (result);
}

function
	textedit_start_of(sel)
{
	return (Math.min(sel.anchor, sel.head));
}

function
	textedit_end_of(sel)
{
	return (Math.max(sel.anchor, sel.head));
}

/*
**	Selections in order, overlapping ones (and carets on the same spot) as
**	one; the main one (where typing scrolls to) stays marked.
*/

function
	textedit_merge(sels)
{
	const	list = sels.slice().sort(
		function(a, b)
		{
			return (textedit_start_of(a) - textedit_start_of(b) || textedit_end_of(a) - textedit_end_of(b));
		}
	);
	const	out = [];

	for (const sel of list)
	{
		const	last = out[out.length - 1];
		const	start = textedit_start_of(sel);

		if (
			last && (
				start < textedit_end_of(last) ||
				(start === textedit_end_of(last) && (sel.anchor === sel.head || last.anchor === last.head))
			)
		)
		{
			const	end = Math.max(textedit_end_of(last), textedit_end_of(sel));

			last.anchor = textedit_start_of(last);
			last.head = end;
			last.primary = last.primary || sel.primary;
			continue ;
		}

		out.push({anchor: sel.anchor, head: sel.head, primary: !!sel.primary});
	}

	if (out.length && !out.some(function(sel){return (sel.primary);}))
		out[out.length - 1].primary = true;

	return (out);
}

function
	textedit_native_read(info, model)
{
	const	selection = info.doc.getSelection ? info.doc.getSelection() : null;
	const	root = info.object.dom;

	if (!selection || !selection.rangeCount || !selection.anchorNode)
		return (null);

	const	anchor = textedit_offset(model, root, selection.anchorNode, selection.anchorOffset);
	const	head = textedit_offset(model, root, selection.focusNode, selection.focusOffset);

	if (anchor === null || head === null)
		return (null);

	return ({anchor: anchor, head: head, primary: true});
}

function
	textedit_native_write(info, model, sel)
{
	const	selection = info.doc.getSelection ? info.doc.getSelection() : null;
	const	root = info.object.dom;

	if (!selection || !selection.setBaseAndExtent)
		return ;

	const	length = model.text.length;
	const	a = textedit_point(model, root, Math.max(0, Math.min(length, sel.anchor)));
	const	h = textedit_point(model, root, Math.max(0, Math.min(length, sel.head)));

	selection.setBaseAndExtent(a.node, a.offset, h.node, h.offset);
}

/*
**	The selections now: the list kept here while there are several, else
**	the browser's own selection.
*/

function
	textedit_current(info, model)
{
	const	te = info.te;

	if (te.sels.length > 1)
	{
		return (
			te.sels.map(
				function(sel)
				{
					return ({anchor: sel.anchor, head: sel.head, primary: sel.primary});
				}
			)
		);
	}

	const	own = textedit_native_read(info, model);

	return (own ? [own] : []);
}

function
	textedit_set(info, model, sels)
{
	const	te = info.te;
	const	length = model.text.length;
	const	merged = textedit_merge(
		sels.map(
			function(sel)
			{
				return (
					{
						anchor: Math.max(0, Math.min(length, sel.anchor)),
						head: Math.max(0, Math.min(length, sel.head)),
						primary: sel.primary
					}
				);
			}
		)
	);
	const	main = merged.find(function(sel){return (sel.primary);});

	te.sels = merged.length > 1 ? merged : [];
	te.version++;

	if (main)
		textedit_native_write(info, model, main);

	editor_notify();
}

/*
**	Undo / redo of the edit: snapshots of the text and its selections,
**	typing within TEXTEDIT.merge ms (and no caret moved) as one step.
*/

function
	textedit_snapshot(info)
{
	const	root = info.object.dom;

	return ({html: root.innerHTML, sels: textedit_current(info, textedit_model(root))});
}

function
	textedit_checkpoint(info, kind)
{
	const	te = info.te;
	const	now = Date.now();

	if (kind && kind === te.kind && !te.moved && now - te.time < TEXTEDIT.merge)
	{
		te.time = now;
		return ;
	}

	te.undo.push(textedit_snapshot(info));

	if (te.undo.length > TEXTEDIT.history)
		te.undo.shift();

	te.redo = [];
	te.kind = kind || "";
	te.time = now;
	te.moved = false;
}

function
	textedit_undo(info, back)
{
	const	te = info.te;
	const	from = back ? te.undo : te.redo;
	const	into = back ? te.redo : te.undo;
	const	root = info.object.dom;

	if (!from.length)
		return ;

	into.push(textedit_snapshot(info));

	const	snap = from.pop();

	root.innerHTML = snap.html;
	te.kind = "";
	te.moved = true;
	textedit_set(info, textedit_model(root), snap.sels);

	if (info.on_input)
		info.on_input();
}

/*
**	One change per selection, all at once: change(sel, text, index) gives
**	{from, to, insert} (or null to leave that one alone). The changes are
**	made from the last to the first, so the offsets of the ones before stay
**	right; each selection ends as a caret after what was put in, or (keep)
**	stays where it was on the new text.
*/

function
	textedit_edit(info, change, kind)
{
	const	root = info.object.dom;
	const	model = textedit_model(root);
	const	sels = textedit_merge(textedit_current(info, model));

	if (!sels.length)
		return ;

	const	plans = sels.map(
		function(sel, index)
		{
			return ({sel: sel, change: change(sel, model.text, index)});
		}
	);

	if (!plans.some(function(plan){return (plan.change && (plan.change.from !== plan.change.to || plan.change.insert));}))
		return ;

	textedit_checkpoint(info, kind);

	for (let i = plans.length - 1; i >= 0; i--)
	{
		const	c = plans[i].change;

		if (c && (c.from !== c.to || c.insert))
			textedit_replace(info, c.from, c.to, c.insert || "");
	}

	textedit_clean(info);

	const	out = [];
	let		shift = 0;

	for (const plan of plans)
	{
		const	c = plan.change;

		if (!c)
		{
			out.push({anchor: plan.sel.anchor + shift, head: plan.sel.head + shift, primary: plan.sel.primary});
			continue ;
		}

		const	size = (c.insert || "").length;
		const	caret = c.from + shift + size;
		const	place = function(offset)
		{
			return (c.from + shift + Math.max(0, Math.min(size, offset - c.from)));
		};

		if (c.select)
			out.push({anchor: c.from + shift + c.select.anchor, head: c.from + shift + c.select.head, primary: plan.sel.primary});
		else if (c.keep)
			out.push({anchor: place(plan.sel.anchor), head: place(plan.sel.head), primary: plan.sel.primary});
		else
			out.push({anchor: caret, head: caret, primary: plan.sel.primary});
		shift += size - (c.to - c.from);
	}

	textedit_set(info, textedit_model(root), out);
	textedit_typed(info);

	if (info.on_input)
		info.on_input();
}

function
	textedit_replace(info, from, to, insert)
{
	const	root = info.object.dom;
	const	doc = info.doc;
	const	model = textedit_model(root);
	const	a = textedit_point(model, root, from);
	const	range = doc.createRange();

	range.setStart(a.node, a.offset);
	range.collapse(true);

	if (to > from)
	{
		const	b = textedit_point(model, root, to);

		range.setEnd(b.node, b.offset);
		range.deleteContents();
	}

	if (!insert)
		return ;

	if (info.te.keep || insert.indexOf("\n") < 0)
	{
		if (range.startContainer.nodeType === 3)
			range.startContainer.insertData(range.startOffset, insert);
		else
			range.insertNode(doc.createTextNode(insert));

		return ;
	}

	/*
	**	A text that folds line breaks into spaces gets <br>s; one ending the
	**	text would be the placeholder of an empty last line, so it gets one
	**	more to break the line.
	*/

	const	parts = doc.createDocumentFragment();

	insert.split("\n").forEach(
		function(part, index)
		{
			if (index)
				parts.appendChild(doc.createElement("br"));

			if (part)
				parts.appendChild(doc.createTextNode(part));
		}
	);

	const	last = parts.lastChild;

	range.insertNode(parts);

	if (last && last.nodeName === "BR" && textedit_placeholder(root, last))
		last.parentNode.insertBefore(doc.createElement("br"), last.nextSibling);
}

/*
**	After changes: text nodes joined, inline elements emptied by a deletion
**	dropped, and a text ending in a line break given the <br> it needs for
**	its last (empty) line to show.
*/

function
	textedit_clean(info)
{
	const	root = info.object.dom;
	const	doc = info.doc;
	const	empty = Array.from(root.querySelectorAll("*")).filter(
		function(node)
		{
			return (
				node.nodeName !== "BR" && !node.textContent &&
				!node.querySelector("br,img,svg,video,audio,iframe,canvas,input,object")
			);
		}
	);

	for (const node of empty.reverse())
	{
		if (!/^(IMG|SVG|VIDEO|AUDIO|IFRAME|CANVAS|INPUT|OBJECT|EMBED)$/i.test(node.nodeName))
			node.remove();
	}

	root.normalize();

	if (!info.te.keep)
		return ;

	const	text = textedit_model(root).text;
	let		last = root.lastChild;

	while (last && last.nodeType === 3 && !last.data.length)
		last = last.previousSibling;

	const	ends = text.length > 0 && text[text.length - 1] === "\n";
	const	tail = last && last.nodeName === "BR" ? last : null;

	if (ends && !tail)
		root.appendChild(doc.createElement("br"));
	else if (!ends && tail && text.length)
		tail.remove();
}

/*
**	The browser's <div>s and <br>s in a text that keeps line breaks, as the
**	"\n" they read as (a block with attributes keeps them on a <span>).
*/

function
	textedit_normalize(info)
{
	const	root = info.object.dom;
	const	doc = info.doc;
	const	model = textedit_model(root);
	const	blocks = Array.from(root.querySelectorAll("*")).filter(
		function(node){return (TEXTEDIT.blocks.test(node.nodeName));}
	);

	if (!blocks.length && !model.segs.some(function(seg){return (seg.br);}))
	{
		textedit_clean(info);
		return ;
	}

	const	html = root.innerHTML;

	model.segs.forEach(
		function(seg, index)
		{
			if (!seg.virtual)
				return ;

			const	next = model.segs.slice(index + 1).find(function(other){return (!other.virtual);});

			if (!next)
				return ;

			const	place = textedit_seg_start(next);

			if (place.node.nodeType === 3)
				place.node.insertData(0, "\n");
			else
				place.node.insertBefore(doc.createTextNode("\n"), place.node.childNodes[place.offset] || null);
		}
	);

	for (const seg of model.segs)
	{
		if (!seg.br)
			continue ;

		if (seg.len)
			seg.node.parentNode.replaceChild(doc.createTextNode("\n"), seg.node);
		else
			seg.node.remove();
	}

	for (const block of blocks.reverse())
	{
		let		into = block.parentNode;
		let		before = block;

		if (block.attributes.length)
		{
			const	span = doc.createElement("span");

			for (const attribute of Array.from(block.attributes))
				span.setAttribute(attribute.name, attribute.value);

			block.parentNode.insertBefore(span, block);
			into = span;
			before = null;
		}

		while (block.firstChild)
			into.insertBefore(block.firstChild, before);

		block.remove();
	}

	textedit_clean(info);

	if (textedit_model(root).text !== model.text)
		root.innerHTML = html;
}

/*
**	Words and characters: Ctrl + arrow stops at the ends of words and runs
**	of punctuation, and does not cross a line break (as in Figma: carets on
**	different lines stay on their lines); Ctrl + Backspace / Delete there
**	joins the lines (cross).
*/

function
	textedit_class(ch)
{
	if (ch === undefined)
		return (-1);

	if (ch === "\n")
		return (0);

	if (/\s/.test(ch))
		return (1);

	return (TEXTEDIT.word.test(ch) ? 2 : 3);
}

function
	textedit_word_right(text, offset, cross)
{
	if (offset >= text.length)
		return (text.length);

	if (text[offset] === "\n")
		return (cross ? offset + 1 : offset);

	while (offset < text.length && textedit_class(text[offset]) === 1)
		offset++;

	const	kind = textedit_class(text[offset]);

	if (kind <= 0)
		return (offset);

	while (offset < text.length && textedit_class(text[offset]) === kind)
		offset++;

	return (offset);
}

function
	textedit_word_left(text, offset, cross)
{
	if (offset <= 0)
		return (0);

	if (text[offset - 1] === "\n")
		return (cross ? offset - 1 : offset);

	while (offset > 0 && textedit_class(text[offset - 1]) === 1)
		offset--;

	const	kind = textedit_class(text[offset - 1]);

	if (kind <= 0)
		return (offset);

	while (offset > 0 && textedit_class(text[offset - 1]) === kind)
		offset--;

	return (offset);
}

function
	textedit_char_left(text, offset)
{
	if (offset <= 0)
		return (0);

	const	code = text.charCodeAt(offset - 1);

	return (code >= 0xDC00 && code <= 0xDFFF && offset > 1 ? offset - 2 : offset - 1);
}

function
	textedit_char_right(text, offset)
{
	if (offset >= text.length)
		return (text.length);

	const	code = text.charCodeAt(offset);

	return (code >= 0xD800 && code <= 0xDBFF && offset + 1 < text.length ? offset + 2 : offset + 1);
}

function
	textedit_line_start(text, offset)
{
	return (text.lastIndexOf("\n", offset - 1) + 1);
}

function
	textedit_line_end(text, offset)
{
	const	end = text.indexOf("\n", offset);

	return (end < 0 ? text.length : end);
}

function
	textedit_word_at(text, offset)
{
	let		start = offset;
	let		end = offset;

	while (start > 0 && TEXTEDIT.word.test(text[start - 1]))
		start--;

	while (end < text.length && TEXTEDIT.word.test(text[end]))
		end++;

	return ({start: start, end: end});
}

/*
**	The browser's own moves (by visual line, line edge) for one selection,
**	done on its selection and read back.
*/

function
	textedit_modify(info, model, sel, extend, direction, unit)
{
	const	selection = info.doc.getSelection ? info.doc.getSelection() : null;
	const	root = info.object.dom;

	if (!selection || !selection.modify)
		return (null);

	const	a = textedit_point(model, root, extend ? sel.anchor : sel.head);
	const	h = textedit_point(model, root, sel.head);

	selection.setBaseAndExtent(a.node, a.offset, h.node, h.offset);
	selection.modify(extend ? "extend" : "move", direction, unit);

	return (textedit_offset(model, root, selection.focusNode, selection.focusOffset));
}

function
	textedit_type(info, data, kind)
{
	textedit_edit(
		info,
		function(sel)
		{
			return ({from: textedit_start_of(sel), to: textedit_end_of(sel), insert: data});
		},
		kind
	);
}

function
	textedit_delete(info, type)
{
	const	back = /Backward$/.test(type);
	const	word = /Word/.test(type);
	const	line = /Line/.test(type);

	textedit_edit(
		info,
		function(sel, text)
		{
			const	start = textedit_start_of(sel);
			const	end = textedit_end_of(sel);

			if (start !== end)
				return ({from: start, to: end, insert: ""});

			const	other = (
				back
				? (word ? textedit_word_left(text, start, true) : line ? textedit_line_start(text, start) : textedit_char_left(text, start))
				: (word ? textedit_word_right(text, start, true) : line ? textedit_line_end(text, start) : textedit_char_right(text, start))
			);

			if (other === start)
				return (null);

			return ({from: Math.min(start, other), to: Math.max(start, other), insert: ""});
		},
		"delete"
	);
}

/*
**	Ctrl + Shift + Backspace / Delete: to the start / end of the line (at
**	the edge, the line break, joining the lines). Ctrl + Shift + K: the
**	whole lines the selections are on.
*/

function
	textedit_line_delete(info, step)
{
	textedit_edit(
		info,
		function(sel, text)
		{
			const	start = textedit_start_of(sel);
			const	end = textedit_end_of(sel);

			if (start !== end)
				return ({from: start, to: end, insert: ""});

			if (step < 0)
			{
				const	from = textedit_line_start(text, start);

				return (from < start ? {from: from, to: start, insert: ""} : start > 0 ? {from: start - 1, to: start, insert: ""} : null);
			}

			const	to = textedit_line_end(text, start);

			return (to > start ? {from: start, to: to, insert: ""} : start < text.length ? {from: start, to: start + 1, insert: ""} : null);
		},
		null
	);
}

/*
**	Sublime's line commands, every selection:
**	  Ctrl + Shift + Up / Down   the lines move past the line above / below
**	  Ctrl + Shift + D           a caret's line is doubled (the caret goes
**	                             with the copy), a selection is doubled
**	  Ctrl + L                   the selection grows to whole lines, a line
**	                             more each time
**	  Ctrl + Enter / + Shift     a new line below / above, same indent
**	  Ctrl + Shift + J           the lines are joined by single spaces
**	  Ctrl + ] / [               the lines are indented / unindented
**	(Lines rewritten this way are plain text for now: the styles inside
**	them come with the multi-style engine.)
*/

function
	textedit_line_move(info, step)
{
	const	root = info.object.dom;
	const	model = textedit_model(root);
	const	text = model.text;
	const	sels = textedit_merge(textedit_current(info, model));
	const	blocks = [];

	for (const sel of sels)
	{
		const	start = textedit_start_of(sel);
		let		end = textedit_end_of(sel);

		if (end > start && text[end - 1] === "\n")
			end--;

		const	from = textedit_line_start(text, start);
		const	to = textedit_line_end(text, end);
		const	last = blocks[blocks.length - 1];

		if (last && from <= last.to + 1)
		{
			last.to = Math.max(last.to, to);
			last.sels.push(sel);
		}
		else
			blocks.push({from: from, to: to, sels: [sel]});
	}

	const	changes = [];
	const	out = [];

	for (const block of blocks)
	{
		const	lines = text.slice(block.from, block.to);
		let		shift = 0;

		if (step < 0 && block.from > 0)
		{
			const	above = textedit_line_start(text, block.from - 1);
			const	line = text.slice(above, block.from - 1);

			changes.push({from: above, to: block.to, insert: lines + "\n" + line});
			shift = -(line.length + 1);
		}
		else if (step > 0 && block.to < text.length)
		{
			const	below = textedit_line_end(text, block.to + 1);
			const	line = text.slice(block.to + 1, below);

			changes.push({from: block.from, to: below, insert: line + "\n" + lines});
			shift = line.length + 1;
		}

		for (const sel of block.sels)
			out.push({anchor: sel.anchor + shift, head: sel.head + shift, primary: sel.primary});
	}

	if (!changes.length)
		return ;

	textedit_checkpoint(info, null);

	for (let i = changes.length - 1; i >= 0; i--)
		textedit_replace(info, changes[i].from, changes[i].to, changes[i].insert);

	textedit_clean(info);
	textedit_set(info, textedit_model(root), out);

	if (info.on_input)
		info.on_input();
}

function
	textedit_line_double(info)
{
	textedit_edit(
		info,
		function(sel, text)
		{
			const	start = textedit_start_of(sel);
			const	end = textedit_end_of(sel);

			if (start !== end)
				return ({from: end, to: end, insert: text.slice(start, end), select: {anchor: 0, head: end - start}});

			const	from = textedit_line_start(text, start);
			const	to = textedit_line_end(text, start);
			const	at = 1 + (start - from);

			return ({from: to, to: to, insert: "\n" + text.slice(from, to), select: {anchor: at, head: at}});
		},
		null
	);
}

function
	textedit_line_select(info)
{
	const	model = textedit_model(info.object.dom);
	const	text = model.text;
	const	through = function(offset)
	{
		const	end = textedit_line_end(text, offset);

		return (end < text.length ? end + 1 : end);
	};

	textedit_set(
		info, model,
		textedit_current(info, model).map(
			function(sel)
			{
				const	start = textedit_start_of(sel);
				const	end = textedit_end_of(sel);
				const	whole = (
					end > start && start === textedit_line_start(text, start) &&
					(text[end - 1] === "\n" || end === text.length)
				);

				return (
					{
						anchor: textedit_line_start(text, start),
						head: whole ? (end < text.length ? through(end) : end) : through(end),
						primary: sel.primary
					}
				);
			}
		)
	);
	editor_text_follow(false);
}

function
	textedit_line_open(info, above)
{
	textedit_edit(
		info,
		function(sel, text)
		{
			const	from = textedit_line_start(text, sel.head);
			const	indent = /^[ \t]*/.exec(text.slice(from))[0];

			if (above)
				return ({from: from, to: from, insert: indent + "\n", select: {anchor: indent.length, head: indent.length}});

			const	to = textedit_line_end(text, sel.head);

			return ({from: to, to: to, insert: "\n" + indent, select: {anchor: indent.length + 1, head: indent.length + 1}});
		},
		"type"
	);
}

function
	textedit_line_join(info)
{
	textedit_edit(
		info,
		function(sel, text)
		{
			const	start = textedit_start_of(sel);
			const	end = textedit_end_of(sel);
			const	from = textedit_line_start(text, start);
			let		to = textedit_line_end(text, end);

			if (text.slice(from, to).indexOf("\n") < 0)
			{
				if (to >= text.length)
					return (null);

				to = textedit_line_end(text, to + 1);
			}

			const	block = text.slice(from, to);
			const	joined = block.replace(/[ \t]*\n[ \t]*/g, " ");
			const	first = block.search(/[ \t]*\n/);

			return ({from: from, to: to, insert: joined, select: {anchor: first, head: first}});
		},
		null
	);
}

function
	textedit_kill_lines(info)
{
	let		done = 0;

	textedit_edit(
		info,
		function(sel, text)
		{
			let		from = textedit_line_start(text, textedit_start_of(sel));
			let		to = textedit_line_end(text, textedit_end_of(sel));

			if (to < text.length)
				to++;
			else if (from > 0)
				from--;

			from = Math.max(from, done);

			if (to <= from)
				return (null);

			done = to;
			return ({from: from, to: to, insert: ""});
		},
		null
	);
}

/*
**	Ctrl + K, Ctrl + U / L: upper / lower case, every selection (a caret:
**	its word), the selections kept. In the text's own language when it has
**	one (lang), so a Turkish text gets İ / ı; else language-neutral.
*/

function
	textedit_case(info, upper)
{
	const	holder = info.object.dom.closest("[lang]");
	const	lang = holder && holder.lang ? holder.lang : null;

	textedit_edit(
		info,
		function(sel, text)
		{
			let		start = textedit_start_of(sel);
			let		end = textedit_end_of(sel);

			if (start === end)
			{
				const	word = textedit_word_at(text, start);

				start = word.start;
				end = word.end;
			}

			const	part = text.slice(start, end);
			const	turned = (
				lang
				? (upper ? part.toLocaleUpperCase(lang) : part.toLocaleLowerCase(lang))
				: (upper ? part.toUpperCase() : part.toLowerCase())
			);

			if (!part || turned === part)
				return (null);

			return ({from: start, to: end, insert: turned, keep: true});
		},
		null
	);
}

/*
**	Pasting at several carets: as many lines as carets go one to each,
**	else each caret gets all of it.
*/

function
	textedit_paste(info, data)
{
	const	text = String(data || "").replace(/\r\n?/g, "\n");
	const	lines = text.split("\n");
	const	count = info.te.sels.length;

	textedit_edit(
		info,
		function(sel, whole, index)
		{
			return (
				{
					from: textedit_start_of(sel),
					to: textedit_end_of(sel),
					insert: lines.length === count ? lines[index] : text
				}
			);
		},
		null
	);
}

/*
**	Ctrl + D: an empty selection grows to its word; then the next
**	occurrence of the main selection's text is added (after it, going round
**	to the start), as a whole word when it began as one. With skip (Ctrl + K
**	first) the main selection is let go of.
*/

function
	textedit_find(text, needle, from, whole, sels)
{
	const	size = needle.length;
	const	fits = function(at)
	{
		if (
			whole && (
				(at > 0 && TEXTEDIT.word.test(text[at - 1])) ||
				(at + size < text.length && TEXTEDIT.word.test(text[at + size]))
			)
		)
			return (false);

		return (
			!sels.some(
				function(sel)
				{
					return (textedit_start_of(sel) < at + size && textedit_end_of(sel) > at);
				}
			)
		);
	};

	for (let at = text.indexOf(needle, from); at >= 0; at = text.indexOf(needle, at + 1))
	{
		if (fits(at))
			return (at);
	}

	for (let at = text.indexOf(needle, 0); at >= 0 && at < from; at = text.indexOf(needle, at + 1))
	{
		if (fits(at))
			return (at);
	}

	return (-1);
}

function
	textedit_next(info, skip)
{
	const	te = info.te;
	const	model = textedit_model(info.object.dom);
	const	text = model.text;
	const	sels = textedit_current(info, model);

	if (!sels.length)
		return ;

	if (sels.every(function(sel){return (sel.anchor === sel.head);}))
	{
		const	grown = sels.map(
			function(sel)
			{
				const	word = textedit_word_at(text, sel.head);

				return (word.start < word.end ? {anchor: word.start, head: word.end, primary: sel.primary} : sel);
			}
		);
		const	main = grown.find(function(sel){return (sel.primary);}) || grown[0];

		te.needle = text.slice(textedit_start_of(main), textedit_end_of(main));
		te.whole = true;
		textedit_set(info, model, grown);
		editor_text_follow(false);
		return ;
	}

	const	main = sels.find(function(sel){return (sel.primary);}) || sels[sels.length - 1];
	const	needle = text.slice(textedit_start_of(main), textedit_end_of(main));

	if (!needle)
		return ;

	const	at = textedit_find(text, needle, textedit_end_of(main), te.whole && needle === te.needle, sels);

	if (at < 0)
		return ;

	const	out = sels
		.filter(function(sel){return (!(skip && sel.primary));})
		.map(function(sel){return ({anchor: sel.anchor, head: sel.head, primary: false});});

	out.push({anchor: at, head: at + needle.length, primary: true});
	textedit_set(info, model, out);
	editor_text_follow(false);
}

/*
**	Alt + F3: every occurrence of the main selection's text (of its word
**	when it is empty, as a whole word).
*/

function
	textedit_all(info)
{
	const	te = info.te;
	const	model = textedit_model(info.object.dom);
	const	text = model.text;
	const	sels = textedit_current(info, model);
	const	main = sels.find(function(sel){return (sel.primary);}) || sels[0];

	if (!main)
		return ;

	let		start = textedit_start_of(main);
	let		end = textedit_end_of(main);
	let		whole = te.whole && text.slice(start, end) === te.needle;

	if (start === end)
	{
		const	word = textedit_word_at(text, start);

		start = word.start;
		end = word.end;
		whole = true;
	}

	const	needle = text.slice(start, end);

	if (!needle)
		return ;

	const	out = [];

	for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length))
	{
		if (
			whole && (
				(at > 0 && TEXTEDIT.word.test(text[at - 1])) ||
				(at + needle.length < text.length && TEXTEDIT.word.test(text[at + needle.length]))
			)
		)
			continue ;

		out.push({anchor: at, head: at + needle.length, primary: at === start});
	}

	te.needle = needle;
	te.whole = whole;
	textedit_set(info, model, out);
}

/*
**	Ctrl + Shift + L: every line of a selection as a selection of its own.
*/

function
	textedit_split(info)
{
	const	model = textedit_model(info.object.dom);
	const	text = model.text;
	const	out = [];

	for (const sel of textedit_current(info, model))
	{
		const	start = textedit_start_of(sel);
		const	end = textedit_end_of(sel);
		let		from = start;

		if (start === end)
		{
			out.push(sel);
			continue ;
		}

		while (true)
		{
			const	cut = text.indexOf("\n", from);

			if (cut < 0 || cut >= end)
			{
				out.push({anchor: from, head: end, primary: false});
				break ;
			}

			out.push({anchor: from, head: cut, primary: false});
			from = cut + 1;

			if (from >= end)
				break ;
		}
	}

	if (out.length)
		out[out.length - 1].primary = true;

	textedit_set(info, model, out);
}

/*
**	Ctrl + Alt + Up / Down: every caret gets a copy on the line above (below),
**	at the same place along the line. Copies landing on carets already there
**	merge, so a column of carets grows by one line per press.
*/

function
	textedit_add_line(info, step)
{
	const	model = textedit_model(info.object.dom);
	const	sels = textedit_current(info, model);

	if (!sels.length)
		return ;

	const	frame = textedit_frame(info.object);
	const	out = sels.map(function(sel){return ({anchor: sel.anchor, head: sel.head, primary: false});});
	const	te = info.te;
	let		lead = null;

	/*
	**	Presses in a row keep each column's place along the line from the
	**	caret it began from: a short line in between puts its caret at its
	**	end, and the next line still lines up with the first (as in Sublime).
	*/

	const	goals = te.line_goals && te.line_goals_version === te.version ? te.line_goals : new Map();

	for (const sel of sels)
	{
		const	spot = textedit_spot(info, model, frame, sel.head);

		if (spot && !goals.has(sel.head))
			goals.set(sel.head, spot.x);

		const	goal = goals.has(sel.head) ? goals.get(sel.head) : (spot ? spot.x : null);
		let		head = textedit_modify(
			info, model, {anchor: sel.head, head: sel.head}, false, step < 0 ? "backward" : "forward", "line"
		);

		if (head === null || head === sel.head)
			continue ;

		const	there = spot ? textedit_spot(info, model, frame, head) : null;

		/*
		**	On the first (last) line the browser moves to its start (end):
		**	no line there to add to.
		*/

		if (there && Math.abs(there.y - spot.y) < Math.max(1, spot.height / 3))
			continue ;

		if (goal !== null)
		{
			const	along = textedit_along(info, model, frame, head, goal);

			if (along !== null)
				head = along;

			if (!goals.has(head))
				goals.set(head, goal);
		}

		out.push({anchor: head, head: head, primary: false});

		if (lead === null || (step < 0 ? head < lead : head > lead))
			lead = head;
	}

	if (lead === null)
	{
		textedit_set(info, model, sels);
		return ;
	}

	for (const sel of out)
		sel.primary = sel.head === lead && sel.anchor === lead;

	textedit_set(info, model, out);
	te.line_goals = goals;
	te.line_goals_version = te.version;
	editor_text_follow(false);
}

/*
**	Tab: a tab character in place of each selection, or, for a selection
**	over several lines, a tab at the start of each of its lines. Shift +
**	Tab takes one indent (a tab, or up to four spaces) off the start of
**	the lines each selection touches. Selections stay on the text they
**	were on.
*/

function
	textedit_indent(info, out, rows)
{
	textedit_edit(
		info,
		function(sel, text)
		{
			const	start = textedit_start_of(sel);
			const	end = textedit_end_of(sel);
			const	block = text.slice(start, end).indexOf("\n") >= 0;

			if (!out && !block && !rows)
				return ({from: start, to: end, insert: "\t"});

			const	from = textedit_line_start(text, start);
			let		last = end > start && text[end - 1] === "\n" ? end - 1 : end;
			const	to = textedit_line_end(text, last);
			const	lines = text.slice(from, to).split("\n");
			const	cut = [];
			let		at = from;

			const	moved = lines.map(
				function(line)
				{
					const	lead = out ? (line[0] === "\t" ? 1 : (/^ {1,4}/.exec(line) || [""])[0].length) : 0;

					cut.push({at: at, lead: lead});
					at += line.length + 1;
					return (out ? line.slice(lead) : "\t" + line);
				}
			);
			const	map = function(offset)
			{
				let		shift = 0;

				for (const line of cut)
				{
					if (line.at >= offset && !(line.at === offset && out))
						break ;

					shift += out ? -Math.min(line.lead, offset - line.at) : 1;
				}

				return (offset - from + shift);
			};

			return ({from: from, to: to, insert: moved.join("\n"), select: {anchor: map(sel.anchor), head: map(sel.head)}});
		},
		"type"
	);
}

/*
**	Escape with several selections: the first one is kept (as in Sublime).
*/

function
	textedit_single(info)
{
	const	model = textedit_model(info.object.dom);
	const	first = info.te.sels[0];

	if (!first)
		return ;

	textedit_set(info, model, [{anchor: first.anchor, head: first.head, primary: true}]);
	editor_text_follow(false);
}

/*
**	Arrow keys, Home and End with several selections (with one, the browser
**	moves its own caret, except Ctrl + Left / Right, which are always done
**	here). Up / Down / Home / End use the browser's moves so they follow the
**	wrapped lines as drawn; Up / Down then put each caret back at the place
**	along the line it started from (kept while they are pressed in a row).
*/

function
	textedit_nav(info, event)
{
	const	key = event.key;

	if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].indexOf(key) < 0)
		return (false);

	const	command = event.ctrlKey || event.metaKey;
	const	extend = event.shiftKey;
	const	model = textedit_model(info.object.dom);
	const	text = model.text;
	const	sels = textedit_current(info, model);

	if (command && (key === "Home" || key === "End"))
	{
		const	to = key === "Home" ? 0 : text.length;

		textedit_set(
			info, model,
			sels.map(function(sel){return ({anchor: extend ? sel.anchor : to, head: to, primary: sel.primary});})
		);
		editor_text_follow(false);
		return (true);
	}

	const	te = info.te;
	const	vertical = key === "ArrowUp" || key === "ArrowDown";
	const	frame = vertical ? textedit_frame(info.object) : null;
	const	goals = vertical ? textedit_goals(info, model, sels, frame) : null;
	const	out = sels.map(
		function(sel, index)
		{
			const	start = textedit_start_of(sel);
			const	end = textedit_end_of(sel);
			let		head = sel.head;

			if (key === "ArrowLeft" || key === "ArrowRight")
			{
				const	left = key === "ArrowLeft";

				if (!extend && !command && start !== end)
					head = left ? start : end;
				else if (command)
					head = left ? textedit_word_left(text, sel.head, false) : textedit_word_right(text, sel.head, false);
				else
					head = left ? textedit_char_left(text, sel.head) : textedit_char_right(text, sel.head);
			}
			else
			{
				const	back = key === "ArrowUp" || key === "Home";
				const	moved = textedit_modify(
					info, model, sel, extend, back ? "backward" : "forward",
					key === "Home" || key === "End" ? "lineboundary" : "line"
				);

				if (moved !== null)
					head = moved;

				if (vertical && moved !== null && moved !== sel.head && goals[index] !== null)
				{
					const	along = textedit_along(info, model, frame, moved, goals[index]);

					if (along !== null)
						head = along;
				}
			}

			return ({anchor: extend ? sel.anchor : head, head: head, primary: sel.primary});
		}
	);

	textedit_set(info, model, out);

	if (vertical)
	{
		te.goals = goals;
		te.goal_version = te.version;
	}

	editor_text_follow(false);
	return (true);
}

/*
**	Where each caret stands along its line, in the text's own frame (so it
**	holds for turned text): the places Up / Down keep to.
*/

function
	textedit_spot(info, model, frame, offset)
{
	const	box = textedit_caret_box(info, model, offset);

	if (!box)
		return (null);

	const	a = textedit_lift(info, box.left, box.top);
	const	b = textedit_lift(info, Math.max(box.left, box.right), box.bottom);
	const	p = frame.local((a.x + b.x) / 2, (a.y + b.y) / 2);
	const	q = frame.local(a.x, a.y);
	const	r = frame.local(b.x, b.y);

	return ({x: p.x, y: p.y, height: Math.hypot(r.x - q.x, r.y - q.y)});
}

function
	textedit_goals(info, model, sels, frame)
{
	const	te = info.te;

	if (te.goals && te.goal_version === te.version && te.goals.length === sels.length)
		return (te.goals);

	return (
		sels.map(
			function(sel)
			{
				const	spot = textedit_spot(info, model, frame, sel.head);

				return (spot ? spot.x : null);
			}
		)
	);
}

/*
**	The offset on offset's line (as drawn, wrapping included) nearest to x,
**	measured along the line (the browser's point lookup only finds what is
**	on the screen).
*/

function
	textedit_along(info, model, frame, offset, x)
{
	const	text = model.text;
	const	spot = textedit_spot(info, model, frame, offset);

	if (!spot)
		return (null);

	const	same = Math.max(1, spot.height / 3);
	let		best = offset;
	let		near = Math.abs(spot.x - x);
	const	look = function(at)
	{
		const	other = textedit_spot(info, model, frame, at);

		if (!other || Math.abs(other.y - spot.y) > same)
			return (false);

		if (Math.abs(other.x - x) < near)
		{
			near = Math.abs(other.x - x);
			best = at;
		}

		return (true);
	};

	for (let at = offset - 1; at >= 0 && text[at] !== "\n"; at--)
	{
		if (!look(at))
			break ;
	}

	for (let at = offset + 1; at <= text.length && text[at - 1] !== "\n"; at++)
	{
		if (!look(at))
			break ;
	}

	return (best);
}

/*
**	Keys while a text is edited (editor_key_down asks here first). True when
**	the key was used.
*/

function
	textedit_key(event)
{
	const	info = editor.editing_text;

	if (!info || !info.te)
		return (false);

	const	te = info.te;
	const	key = event.key;
	const	lower = String(key).toLowerCase();
	const	command = event.ctrlKey || event.metaKey;
	const	several = te.sels.length > 1;

	if (["Control", "Meta", "Shift", "Alt", "AltGraph"].indexOf(key) >= 0)
		return (false);

	const	chord = !!te.chord && Date.now() - te.chord < TEXTEDIT.chord;

	te.chord = 0;

	if (TEXTEDIT.nav.indexOf(key) >= 0)
		te.moved = true;

	if (command && event.shiftKey && !event.altKey && (key === "ArrowUp" || key === "ArrowDown"))
	{
		event.preventDefault();
		textedit_line_move(info, key === "ArrowUp" ? -1 : 1);
		return (true);
	}

	if (command && event.shiftKey && !event.altKey && lower === "d")
	{
		event.preventDefault();
		textedit_line_double(info);
		return (true);
	}

	if (command && !event.shiftKey && !event.altKey && lower === "l")
	{
		event.preventDefault();
		textedit_line_select(info);
		return (true);
	}

	if (command && !event.altKey && key === "Enter")
	{
		event.preventDefault();
		textedit_line_open(info, event.shiftKey);
		return (true);
	}

	if (command && event.shiftKey && !event.altKey && lower === "j")
	{
		event.preventDefault();
		textedit_line_join(info);
		return (true);
	}

	/*
	**	By the key's place: on a Turkish keyboard these are Ğ and Ü.
	*/

	if (command && !event.shiftKey && !event.altKey && (event.code === "BracketRight" || event.code === "BracketLeft"))
	{
		event.preventDefault();
		textedit_indent(info, event.code === "BracketLeft", true);
		return (true);
	}

	if (key === "Tab" && !command && !event.altKey)
	{
		event.preventDefault();
		textedit_indent(info, event.shiftKey);
		return (true);
	}

	if (command && !event.altKey && (lower === "z" || lower === "y"))
	{
		event.preventDefault();
		textedit_undo(info, lower === "z" && !event.shiftKey);
		return (true);
	}

	if (command && event.shiftKey && !event.altKey && (key === "Backspace" || key === "Delete"))
	{
		event.preventDefault();
		textedit_line_delete(info, key === "Backspace" ? -1 : 1);
		return (true);
	}

	if (command && event.shiftKey && !event.altKey && lower === "k")
	{
		event.preventDefault();
		textedit_kill_lines(info);
		return (true);
	}

	if (command && !event.shiftKey && !event.altKey && lower === "k")
	{
		event.preventDefault();
		te.chord = Date.now();
		return (true);
	}

	if (chord && command && !event.shiftKey && !event.altKey && (lower === "u" || lower === "l"))
	{
		event.preventDefault();
		textedit_case(info, lower === "u");
		return (true);
	}

	if (command && !event.shiftKey && !event.altKey && lower === "d")
	{
		event.preventDefault();
		textedit_next(info, chord);
		return (true);
	}

	if (key === "F3" && event.altKey && !command)
	{
		event.preventDefault();
		textedit_all(info);
		return (true);
	}

	if (command && event.shiftKey && !event.altKey && lower === "l")
	{
		event.preventDefault();
		textedit_split(info);
		return (true);
	}

	if (command && event.altKey && (key === "ArrowUp" || key === "ArrowDown"))
	{
		event.preventDefault();
		textedit_add_line(info, key === "ArrowUp" ? -1 : 1);
		return (true);
	}

	if (key === "Escape" && several)
	{
		event.preventDefault();
		textedit_single(info);
		return (true);
	}

	if (
		(several || (command && !event.altKey && (key === "ArrowLeft" || key === "ArrowRight"))) &&
		textedit_nav(info, event)
	)
	{
		event.preventDefault();
		return (true);
	}

	return (false);
}

/*
**	What the browser is about to type or delete. Enter always types a line
**	break here (never a <div>), undo / redo are this file's own; with one
**	caret the rest is left to the browser, a snapshot taken first.
*/

function
	textedit_before(info, event)
{
	const	te = info.te;
	const	type = event.inputType || "";
	const	several = te.sels.length > 1;

	if (type === "historyUndo" || type === "historyRedo")
	{
		event.preventDefault();
		textedit_undo(info, type === "historyUndo");
		return ;
	}

	if (type === "insertParagraph" || type === "insertLineBreak")
	{
		event.preventDefault();
		textedit_newline(info);
		return ;
	}

	if (type === "insertCompositionText")
		return ;

	/*
	**	Paste is always taken as plain text, one caret too: the browser's
	**	own paste brings <div>s and styled copies of the text into it, and
	**	its line moves then lose their way in them.
	*/

	if (type === "insertFromPaste" || type === "insertFromPasteAsQuotation")
	{
		event.preventDefault();
		textedit_paste(info, event.dataTransfer ? event.dataTransfer.getData("text/plain") : "");
		return ;
	}

	if (!several)
	{
		textedit_checkpoint(info, type === "insertText" ? "type" : /^delete/.test(type) ? "delete" : null);
		return ;
	}

	if (type === "insertText" || type === "insertReplacementText")
	{
		event.preventDefault();
		textedit_type(
			info,
			event.data || (event.dataTransfer ? event.dataTransfer.getData("text/plain") : ""),
			"type"
		);
		return ;
	}

	if (/^delete/.test(type) && type !== "deleteByDrag")
	{
		event.preventDefault();
		textedit_delete(info, type === "deleteByCut" ? "deleteContentBackward" : type);
		return ;
	}

	if (TEXTEDIT.format[type])
	{
		if (te.formatting)
			return ;

		event.preventDefault();
		textedit_format(info, TEXTEDIT.format[type]);
		return ;
	}

	/*
	**	Anything else (a drop) is the browser's, for the main selection only.
	*/

	if (/^insert/.test(type))
	{
		textedit_checkpoint(info, null);
		te.sels = [];
		te.version++;
		editor_notify();
	}
}

/*
**	Bold / italic / underline / strike with several selections: each one
**	made the way the main one is turned (so they all end up alike), by the
**	browser's own command on each in turn. Carets are left alone.
*/

function
	textedit_format(info, command)
{
	const	te = info.te;
	const	root = info.object.dom;
	const	doc = info.doc;
	const	sels = te.sels.map(function(sel){return ({anchor: sel.anchor, head: sel.head, primary: sel.primary});});
	const	main = sels.find(function(sel){return (sel.primary);});

	if (!main || !doc.execCommand)
		return ;

	textedit_checkpoint(info, null);
	te.formatting = true;
	textedit_native_write(info, textedit_model(root), main);

	const	was = doc.queryCommandState(command);

	for (const sel of sels)
	{
		if (sel.anchor === sel.head)
			continue ;

		textedit_native_write(info, textedit_model(root), sel);

		if (doc.queryCommandState(command) === was)
			doc.execCommand(command, false, null);
	}

	te.formatting = false;
	textedit_set(info, textedit_model(root), sels);

	if (info.on_input)
		info.on_input();
}

/*
**	Cut / copy with several selections: their texts, one per line.
*/

function
	textedit_clip(info, event)
{
	const	te = info.te;

	if (te.sels.length < 2 || !event.clipboardData)
		return ;

	const	model = textedit_model(info.object.dom);
	const	parts = te.sels.map(
		function(sel)
		{
			return (model.text.slice(textedit_start_of(sel), textedit_end_of(sel)));
		}
	);

	if (parts.every(function(part){return (!part);}))
		return ;

	event.preventDefault();
	event.clipboardData.setData("text/plain", parts.join("\n"));

	if (event.type === "cut")
	{
		textedit_edit(
			info,
			function(sel){return ({from: textedit_start_of(sel), to: textedit_end_of(sel), insert: ""});},
			null
		);
	}
}

/*
**	A composition (IME, dead keys) is typed by the browser at the main caret
**	and cannot be stopped; when it ends, what it made is typed at the other
**	carets too.
*/

function
	textedit_compose(info, event)
{
	const	te = info.te;

	if (event.type === "compositionstart")
	{
		if (te.sels.length > 1)
		{
			textedit_checkpoint(info, "type");
			te.compose = te.sels.map(function(sel){return ({anchor: sel.anchor, head: sel.head, primary: sel.primary});});
		}

		return ;
	}

	const	before = te.compose;
	const	data = event.data || "";

	te.compose = null;

	if (!before || !data)
		return ;

	const	main = before.find(function(sel){return (sel.primary);});
	const	start = textedit_start_of(main);
	const	delta = data.length - (textedit_end_of(main) - start);
	const	moved = before.map(
		function(sel)
		{
			if (sel === main)
				return ({anchor: start + data.length, head: start + data.length, primary: true});

			const	shift = textedit_start_of(sel) >= textedit_end_of(main) ? delta : 0;

			return ({anchor: sel.anchor + shift, head: sel.head + shift, primary: false});
		}
	);

	te.sels = moved;
	te.moved = false;
	te.time = Date.now();
	textedit_edit(
		info,
		function(sel)
		{
			if (sel.primary)
				return (null);

			return ({from: textedit_start_of(sel), to: textedit_end_of(sel), insert: data});
		},
		"type"
	);
}

/*
**	The pointer on the text being edited: Ctrl adds a caret (dragging, a
**	selection); Alt + drag or Shift + right drag selects a column (Ctrl keeps
**	the ones there are). A plain press goes back to one caret and is the
**	browser's.
*/

/*
**	A pointer event's place in the editor's own window: inside a page its
**	coordinates are the page's.
*/

function
	textedit_lift(info, x, y)
{
	const	frame = info.doc !== document && info.doc.defaultView ? info.doc.defaultView.frameElement : null;

	if (!frame)
		return ({x: x, y: y});

	const	rect = frame.getBoundingClientRect();
	const	scale = frame.offsetWidth ? rect.width / frame.offsetWidth : 1;

	return ({x: rect.left + x * scale, y: rect.top + y * scale});
}

function
	textedit_top(info, event)
{
	return (textedit_lift(info, event.clientX, event.clientY));
}

function
	textedit_at(info, model, client_x, client_y)
{
	const	range = editor_text_range_at(info.object, client_x, client_y);

	if (!range)
		return (textedit_at_measured(info, model, client_x, client_y));

	return (textedit_offset(model, info.object.dom, range.startContainer, range.startOffset));
}

/*
**	The same found by measuring instead of the browser's point lookup,
**	which fails where something else covers the text (the toolbox) or it is
**	off the screen: the line level with the point, then the place along it.
*/

function
	textedit_at_measured(info, model, client_x, client_y)
{
	const	text = model.text;
	const	frame = textedit_frame(info.object);
	const	at = frame.local(client_x, client_y);
	let		best = null;
	let		gap = Infinity;

	for (let start = 0; start <= text.length;)
	{
		let		end = text.indexOf("\n", start);

		if (end < 0)
			end = text.length;

		/*
		**	Each visual line of this line (it may wrap): its first offset
		**	and height, found where the drawn y changes.
		*/

		let		line = start;
		let		spot = textedit_spot(info, model, frame, start);

		for (let offset = start + 1; offset <= end + 1 && spot; offset++)
		{
			const	next = offset <= end ? textedit_spot(info, model, frame, offset) : null;

			if (next && Math.abs(next.y - spot.y) < Math.max(1, spot.height / 3))
				continue ;

			const	far = Math.abs(at.y - spot.y);

			if (far < gap)
			{
				gap = far;
				best = line;
			}

			line = offset;
			spot = next;
		}

		start = end + 1;
	}

	return (best === null ? null : textedit_along(info, model, frame, best, at.x));
}

function
	textedit_down(info, event)
{
	const	te = info.te;
	const	root = info.object.dom;

	if (!root.contains(event.target))
		return ;

	const	command = event.ctrlKey || event.metaKey;
	const	column = (event.button === 0 && event.altKey) || (event.button === 2 && event.shiftKey);
	const	add = event.button === 0 && command && !event.altKey;
	const	plain = event.button === 0 && !command && !event.altKey;

	te.moved = true;

	if (!column && !add && !plain)
		return ;

	const	model = textedit_model(root);
	const	point = textedit_top(info, event);
	const	at = textedit_at(info, model, point.x, point.y);

	if (at === null && !column)
		return ;

	/*
	**	Plain presses are this file's too (the browser's drag selection lost
	**	its way off the text and fought any correction). One on a selected
	**	stretch drags it (textedit_move).
	*/

	event.preventDefault();
	event.stopPropagation();
	te.pressed = true;

	/*
	**	A press on a selected stretch drags it (with Ctrl, a copy: Ctrl is
	**	read again while dragging, so it can be let go of on the way). Not
	**	the next click of a double / triple click, which grows the selection.
	*/

	const	clicking = (
		te.last_add && Date.now() - te.last_add.time < TEXTEDIT.multi_click &&
		Math.hypot(point.x - te.last_add.x, point.y - te.last_add.y) < 5
	);

	if ((plain || add) && !event.shiftKey && !clicking)
	{
		const	own = textedit_current(info, model).find(
			function(sel)
			{
				return (sel.anchor !== sel.head && at > Math.min(sel.anchor, sel.head) && at < Math.max(sel.anchor, sel.head));
			}
		);

		if (own)
		{
			te.drag = {
				kind: "move",
				add: add,
				from: Math.min(own.anchor, own.head),
				to: Math.max(own.anchor, own.head),
				at: at,
				x: event.clientX,
				y: event.clientY,
				id: event.pointerId,
				moved: false
			};

			try
			{
				root.setPointerCapture(event.pointerId);
			}
			catch (error)
			{}

			return ;
		}
	}

	/*
	**	Ctrl + double click adds the word, Ctrl + triple click the line (as
	**	in Sublime); the caret the first click added gives way to it.
	*/

	const	last = te.last_add;
	const	now = Date.now();
	const	again = (
		!column && !event.shiftKey && last && last.add === add && now - last.time < TEXTEDIT.multi_click &&
		Math.hypot(point.x - last.x, point.y - last.y) < 5
	);
	const	clicks = again ? Math.min(3, last.clicks + 1) : 1;
	let		keep = command ? textedit_current(info, model).map(function(sel){return ({anchor: sel.anchor, head: sel.head, primary: false});}) : [];
	let		start = again && last.start !== undefined ? last.start : at;

	/*
	**	Shift + press: the selection runs on from where it was anchored.
	*/

	if (plain && event.shiftKey)
	{
		const	current = textedit_current(info, model);
		const	main = current.find(function(sel){return (sel.primary);}) || current[0];

		if (main)
			start = main.anchor;
	}

	if (again)
	{
		const	made = last.made;
		const	index = keep.findIndex(function(sel){return (made && sel.anchor === made.anchor && sel.head === made.head);});

		if (index >= 0)
			keep.splice(index, 1);
	}

	te.last_add = column ? null : {add: add, time: now, x: point.x, y: point.y, clicks: clicks, made: null};
	te.drag = {
		kind: column ? "column" : "add",
		unit: clicks === 3 ? "line" : clicks === 2 ? "word" : "char",
		keep: keep,
		start: start,
		x: point.x,
		y: point.y,
		id: event.pointerId
	};

	if (te.last_add)
		te.last_add.start = te.drag.start;

	try
	{
		root.setPointerCapture(event.pointerId);
	}
	catch (error)
	{}

	textedit_drag(info, event);
}

function
	textedit_drag(info, event)
{
	const	te = info.te;
	const	drag = te.drag;

	if (!drag || event.pointerId !== drag.id)
		return ;

	if (drag.kind === "move")
	{
		textedit_move_drag(info, event);
		return ;
	}

	const	model = textedit_model(info.object.dom);
	const	point = textedit_top(info, event);
	let		made = [];

	if (drag.kind === "add")
	{
		const	near = textedit_near(info, model, point.x, point.y);
		const	at = near !== null ? near : textedit_at(info, model, point.x, point.y);

		made = [textedit_unit(model.text, drag.unit, drag.start, at === null ? drag.start : at)];

		if (te.last_add)
			te.last_add.made = made[0];
	}
	else
		made = textedit_column(info, model, drag.x, drag.y, point.x, point.y);

	if (!made.length)
		return ;

	textedit_set(info, model, drag.keep.concat(made));
}

/*
**	A selection from one offset to another by characters, whole words or
**	whole lines (with their line break), as a drag after one, two or three
**	clicks makes it.
*/

function
	textedit_unit(text, unit, from, to)
{
	const	forward = to >= from;

	if (unit === "word")
	{
		const	a = textedit_word_at(text, from);
		const	b = textedit_word_at(text, to);

		return (
			forward
			? {anchor: a.start, head: b.end, primary: true}
			: {anchor: a.end, head: b.start, primary: true}
		);
	}

	if (unit === "line")
	{
		const	end = function(offset)
		{
			const	line = textedit_line_end(text, offset);

			return (line < text.length ? line + 1 : line);
		};

		return (
			forward
			? {anchor: textedit_line_start(text, from), head: end(to), primary: true}
			: {anchor: end(from), head: textedit_line_start(text, to), primary: true}
		);
	}

	return ({anchor: from, head: to, primary: true});
}

/*
**	Where a drag off the text points: the place on the line level with the
**	pointer (the browser alone finds only line ends there), or the start
**	(end) of the text above (below) it. Null over the text.
*/

function
	textedit_near(info, model, client_x, client_y)
{
	const	object = info.object;
	const	frame = textedit_frame(object);
	const	at = frame.local(client_x, client_y);
	const	w = object.width;
	const	h = object.height;

	if (at.x >= 0 && at.x <= w && at.y >= 0 && at.y <= h)
		return (null);

	if (at.y < 0)
		return (0);

	if (at.y > h)
		return (model.text.length);

	const	inset = Math.min(2, w / 4);
	const	point = frame.client(Math.max(inset, Math.min(w - inset, at.x)), at.y);
	const	found = textedit_at(info, model, point.x, point.y);

	return (found !== null ? found : textedit_at_measured(info, model, point.x, point.y));
}

/*
**	Typing with the mouse over the text fades the mouse cursor (slowly), so
**	it does not sit on what is being written; moving the mouse brings it
**	back.
*/

function
	textedit_fade(te, on)
{
	if (!!te.faded === on)
		return ;

	te.faded = on;

	if (typeof(CURSOR) !== "undefined" && CURSOR.started && CURSOR.started.set_fade)
		CURSOR.started.set_fade(on ? TEXTEDIT.fade[0] : 1, on ? TEXTEDIT.fade[1] : TEXTEDIT.fade[2]);
}

function
	textedit_mouse_moved(info, event)
{
	const	te = info.te;
	const	point = textedit_top(info, event);
	const	was = te.mouse;

	te.mouse = point;

	if (te.faded && was && Math.hypot(point.x - was.x, point.y - was.y) > 2)
		textedit_fade(te, false);
}

function
	textedit_typed(info)
{
	const	te = info.te;

	if (!te || !te.mouse || te.faded)
		return ;

	const	world = workspace_screen_to_world(te.mouse.x, te.mouse.y);

	if (editor_inside_object(info.object, world.x, world.y))
		textedit_fade(te, true);
}

/*
**	Enter keeps the line's indent (as in Sublime): the new line starts with
**	the tabs / spaces the line began with. On a line holding nothing but
**	that indent, the indent moves down with the caret instead of being left
**	behind on the empty line.
*/

function
	textedit_newline(info)
{
	textedit_edit(
		info,
		function(sel, text)
		{
			const	start = textedit_start_of(sel);
			const	end = textedit_end_of(sel);
			const	from = textedit_line_start(text, start);
			const	before = text.slice(from, start);
			const	indent = /^[ \t]*/.exec(before)[0];

			if (indent.length && indent === before)
				return ({from: from, to: end, insert: "\n" + indent});

			return ({from: start, to: end, insert: "\n" + indent});
		},
		"type"
	);
}

function
	textedit_up(info, event)
{
	const	te = info.te;

	if (!te.drag || event.pointerId !== te.drag.id)
		return ;

	const	drag = te.drag;

	te.drag = null;
	te.menu = Date.now();

	if (drag.kind === "move")
		textedit_move_drop(info, drag, event);

	editor_text_follow(false);
}

/*
**	Dragging the selected stretch: a caret shows where it would land; let
**	go, it moves there (Ctrl: a copy goes there), styles and all, as one
**	step in the undo. A press that never moved puts the caret there.
*/

function
	textedit_move_cursor(copy)
{
	const	name = copy ? "default_duplicate" : "default";
	const	cursor = typeof(cursor_css) === "function" ? cursor_css(name, null, copy ? "copy" : "default") : (copy ? "copy" : "default");

	workspace.viewport.style.setProperty("--vu_text_cursor", cursor);
	workspace.viewport.style.cursor = cursor;
}

function
	textedit_move_drag(info, event)
{
	const	te = info.te;
	const	drag = te.drag;

	if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < SETTINGS.drag_threshold)
		return ;

	const	point = textedit_top(info, event);

	if (!drag.moved)
	{
		drag.moved = true;
		drag.cursor = workspace.viewport.style.getPropertyValue("--vu_text_cursor");
		textedit_ghost_start(info, drag);
	}

	drag.copy = event.ctrlKey || event.metaKey;
	drag.point = point;
	te.drop = textedit_drop_at(info, drag, point);
	textedit_ghost_place(drag, point);
	textedit_move_cursor(drag.copy);
	editor_notify();
}

/*
**	Another text, seen from the one edited: enough of an edit's info to
**	read and measure it (its own white-space decides its line breaks).
*/

function
	textedit_other(object)
{
	const	root = object.dom;
	const	view = root.ownerDocument.defaultView;
	const	style = view ? view.getComputedStyle(root) : null;

	root.__vu_keep = !!style && /^(pre|pre-wrap|pre-line|break-spaces)$/.test(style.whiteSpace);
	return ({object: object, doc: root.ownerDocument});
}

/*
**	The text under a point of the canvas, however deep (top first), or
**	null over anything else.
*/

function
	textedit_text_at(wx, wy, skip)
{
	const	walk = function(list)
	{
		const	ordered = editor_spatial_ordered(list, wx, wy, 4);

		for (let i = ordered.length - 1; i >= 0; i--)
		{
			const	object = ordered[i];

			if (object === skip || object.locked || !editor_inside_object(object, wx, wy))
				continue ;

			if (object.type === "text")
				return (object);

			if (object.type === "page" && object.src)
				return (null);

			return (object.children.length ? walk(object.children) : null);
		}

		return (null);
	};

	return (walk(workspace.objects));
}

/*
**	Where dragged text would go: {object, offset} into a text (the one
**	edited, or another under the pointer), or {object: null, world} onto
**	the canvas, where it becomes a text of its own.
*/

function
	textedit_drop_at(info, drag, point)
{
	const	te = info.te;
	const	world = workspace_screen_to_world(point.x, point.y);

	if (editor_inside_object(info.object, world.x, world.y))
	{
		const	model = textedit_model(info.object.dom);
		const	at = textedit_at(info, model, point.x, point.y);

		if (at === null || (!drag.copy && at > drag.from && at < drag.to))
			return (null);

		return ({object: info.object, offset: at});
	}

	const	target = textedit_text_at(world.x, world.y, info.object);

	if (target)
	{
		const	other = textedit_other(target);
		const	model = textedit_model(target.dom);
		const	at = textedit_at_measured(other, model, point.x, point.y);

		return (at === null ? null : {object: target, offset: at});
	}

	return ({object: null, world: world});
}

/*
**	A see-through copy of the dragged text rides with the pointer, held
**	where it was picked up.
*/

function
	textedit_ghost_start(info, drag)
{
	const	model = textedit_model(info.object.dom);
	const	a = textedit_point(model, info.object.dom, drag.from);
	const	b = textedit_point(model, info.object.dom, drag.to);
	const	range = info.doc.createRange();

	range.setStart(a.node, a.offset);
	range.setEnd(b.node, b.offset);

	const	view = info.doc.defaultView;
	const	style = view.getComputedStyle(info.object.dom);
	const	scale = workspace.camera.zoom || 1;
	const	ghost = document.createElement("div");
	const	box = textedit_caret_box(info, model, drag.from);
	const	corner = box ? textedit_lift(info, box.left, box.top) : {x: drag.x, y: drag.y};
	const	press = textedit_lift(info, drag.x, drag.y);

	ghost.id = "vu_text_ghost";
	ghost.style.cssText = (
		"position:fixed;left:0;top:0;pointer-events:none;z-index:2000;opacity:0.5;margin:0;" +
		"white-space:" + style.whiteSpace + ";" +
		"font-family:" + style.fontFamily + ";font-weight:" + style.fontWeight + ";font-style:" + style.fontStyle + ";" +
		"font-size:" + (parseFloat(style.fontSize) * scale) + "px;" +
		"line-height:" + (style.lineHeight === "normal" ? "normal" : (parseFloat(style.lineHeight) * scale) + "px") + ";" +
		"color:" + style.color + ";"
	);
	ghost.appendChild(range.cloneContents());
	document.body.appendChild(ghost);
	drag.ghost = ghost;
	drag.grab = {x: press.x - corner.x, y: press.y - corner.y};
}

function
	textedit_ghost_place(drag, point)
{
	if (drag.ghost)
		drag.ghost.style.transform = "translate(" + (point.x - drag.grab.x) + "px, " + (point.y - drag.grab.y) + "px)";
}

function
	textedit_move_drop(info, drag, event)
{
	const	te = info.te;
	const	root = info.object.dom;
	const	drop = te.drop;

	te.drop = null;

	if (drag.ghost)
		drag.ghost.remove();

	if (drag.moved)
	{
		if (drag.cursor)
			workspace.viewport.style.setProperty("--vu_text_cursor", drag.cursor);
		else
			workspace.viewport.style.removeProperty("--vu_text_cursor");

		workspace.viewport.style.cursor = "";
	}

	let		model = textedit_model(root);

	if (!drag.moved)
	{
		if (!drag.add)
			textedit_set(info, model, [{anchor: drag.at, head: drag.at, primary: true}]);

		return ;
	}

	const	copy = event.ctrlKey || event.metaKey;

	if (!drop || (drop.object === info.object && !copy && drop.offset >= drag.from && drop.offset <= drag.to))
	{
		editor_notify();
		return ;
	}

	/*
	**	The piece: taken out of this text (one step of its undo) or copied.
	*/

	if (!copy)
		textedit_checkpoint(info, null);

	const	a = textedit_point(model, root, drag.from);
	const	b = textedit_point(model, root, drag.to);
	const	range = info.doc.createRange();

	range.setStart(a.node, a.offset);
	range.setEnd(b.node, b.offset);

	const	piece = copy ? range.cloneContents() : range.extractContents();
	const	size = drag.to - drag.from;
	const	mark = editor.history_index;

	if (drop.object === info.object)
	{
		if (copy)
			textedit_checkpoint(info, null);

		const	place = !copy && drop.offset > drag.to ? drop.offset - size : drop.offset;

		model = textedit_model(root);

		const	at = textedit_point(model, root, place);
		const	put = info.doc.createRange();

		put.setStart(at.node, at.offset);
		put.collapse(true);
		put.insertNode(piece);
		textedit_clean(info);
		textedit_set(info, textedit_model(root), [{anchor: place, head: place + size, primary: true}]);
	}
	else
	{
		if (!copy)
		{
			textedit_clean(info);
			textedit_set(info, textedit_model(root), [{anchor: drag.from, head: drag.from, primary: true}]);
		}

		if (drop.object)
			textedit_drop_into(drop.object, drop.offset, piece);
		else
			textedit_drop_new(info, drag, piece);
	}

	if (info.on_input)
		info.on_input();

	/*
	**	All of it moved out: the empty text left behind goes too (ending the
	**	edit takes an empty text away).
	*/

	if (!copy && drop.object !== info.object && !root.textContent.length)
	{
		editor_text_edit_end();

		/*
		**	The drop, the emptied text and its removal are one step back.
		*/

		const	steps = editor.history.splice(mark + 1, editor.history_index - mark);

		editor.history_index = mark;
		editor_history_push(
			{
				undo: function(){for (let i = steps.length - 1; i >= 0; i--) steps[i].undo();},
				redo: function(){for (const step of steps) step.redo();},
				discard: function(){for (const step of steps) if (step.discard) step.discard();}
			}
		);
	}
}

/*
**	Into another text (not being edited): one step of the editor's history.
*/

function
	textedit_drop_into(object, offset, piece)
{
	const	root = object.dom;
	const	before = root.innerHTML;
	const	model = textedit_model(root);
	const	at = textedit_point(model, root, offset);
	const	put = root.ownerDocument.createRange();

	put.setStart(at.node, at.offset);
	put.collapse(true);
	put.insertNode(root.ownerDocument.importNode(piece, true));
	root.normalize();

	const	after = root.innerHTML;
	const	apply = function(html)
	{
		root.innerHTML = html;
		editor_text_fit(object);
		workspace_bake_objects([object]);
	};

	apply(after);
	editor_history_push({undo: function(){apply(before);}, redo: function(){apply(after);}});
}

/*
**	Onto the canvas: a new text where the piece was let go, in the same
**	type as the text it came from.
*/

function
	textedit_drop_new(info, drag, piece)
{
	const	source = info.object;
	const	view = info.doc.defaultView;
	const	style = view.getComputedStyle(source.dom);
	const	corner = workspace_screen_to_world(drag.point.x - drag.grab.x, drag.point.y - drag.grab.y);
	const	parent = editor_container_at(corner.x, corner.y, []) || editor.scope || null;
	const	local = editor_to_local(parent, corner.x, corner.y);
	const	object = workspace_object_create(
		"text",
		{
			x: Math.round(local.x), y: Math.round(local.y), width: 1, height: 1, text: "",
			font_size: source.font_size || parseFloat(style.fontSize) || 16,
			style: {
				color: style.color, whiteSpace: style.whiteSpace, fontFamily: style.fontFamily,
				fontWeight: style.fontWeight, fontStyle: style.fontStyle
			}
		},
		parent, undefined
	);

	object.dom.appendChild(object.dom.ownerDocument.importNode(piece, true));

	/*
	**	As wide as its longest line (made 1px wide, a wrapping text would
	**	stand one letter per line).
	*/

	const	held = object.dom.style.width;

	object.dom.style.width = "max-content";

	const	natural = object.dom.getBoundingClientRect().width / (workspace.content_scale || 1);

	object.dom.style.width = held;
	object.width = Math.ceil(natural) + 1;
	layout_commit(object);
	workspace_bake_objects([object]);
	editor_text_fit(object);
	workspace_bake_objects([object]);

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
**	The text's own frame (turned and placed as the object is): its local
**	coordinates from and to the screen, so a column runs along its lines.
*/

function
	textedit_frame(object)
{
	const	points = editor_project(object, [{x: 0, y: 0}, {x: 1, y: 0}, {x: 0, y: 1}]);
	const	o = points[0];
	const	ux = {x: points[1].x - o.x, y: points[1].y - o.y};
	const	uy = {x: points[2].x - o.x, y: points[2].y - o.y};
	const	det = (ux.x * uy.y - ux.y * uy.x) || 1;
	const	view = workspace_viewport_rect();

	return (
		{
			local: function(client_x, client_y)
			{
				const	world = workspace_screen_to_world(client_x, client_y);
				const	dx = world.x - o.x;
				const	dy = world.y - o.y;

				return ({x: (dx * uy.y - dy * uy.x) / det, y: (ux.x * dy - ux.y * dx) / det});
			},
			client: function(x, y)
			{
				const	screen = workspace_world_to_screen(o.x + ux.x * x + uy.x * y, o.y + ux.y * x + uy.y * y);

				return ({x: screen.x + view.left, y: screen.y + view.top});
			}
		}
	);
}

/*
**	A column from one corner to the other: on each line it crosses, from
**	the press's side to the pointer's (a line too short ends in a caret at
**	its end). Lines are found by sampling down the column, so mixed sizes
**	and wrapped lines count as they are drawn.
*/

function
	textedit_column(info, model, x0, y0, x1, y1)
{
	const	frame = textedit_frame(info.object);
	const	from = frame.local(x0, y0);
	const	to = frame.local(x1, y1);
	const	view = info.doc.defaultView;
	const	style = view ? view.getComputedStyle(info.object.dom) : null;
	let		line = style ? parseFloat(style.lineHeight) : NaN;

	if (!(line > 0))
		line = (style ? parseFloat(style.fontSize) || 16 : 16) * 1.2;

	const	step = Math.max(1, line / 3);
	const	top = Math.min(from.y, to.y);
	const	bottom = Math.max(from.y, to.y);
	const	seen = {};
	const	out = [];
	const	sample = function(y)
	{
		const	a = frame.client(from.x, y);
		const	b = frame.client(to.x, y);
		const	anchor = textedit_at(info, model, a.x, a.y);
		const	head = textedit_at(info, model, b.x, b.y);

		if (anchor === null || head === null || seen[anchor + ":" + head])
			return ;

		seen[anchor + ":" + head] = true;
		out.push({anchor: anchor, head: head, primary: false});
	};

	for (let y = top; y < bottom; y += step)
		sample(y);

	sample(bottom);

	if (out.length)
		out[to.y >= from.y ? out.length - 1 : 0].primary = true;

	return (out);
}

/*
**	Drawing: with several selections the browser's caret is hidden and all
**	the carets are drawn on the overlay (turned with the text, blinking
**	together, restarted by every change). Selections are drawn soft and
**	round by soft_selection (js/soft_selection.js) for a text in the
**	editor's own document, all of them; inside a page (another document)
**	the browser paints the main one and the others are highlights.
*/

function
	textedit_soft_layer()
{
	let		layer = document.getElementById("vu_soft");

	if (!layer && typeof(overlay) !== "undefined" && overlay.dom)
	{
		layer = document.createElement("div");
		layer.id = "vu_soft";
		overlay.dom.insertBefore(layer, document.getElementById("vu_carets"));
	}

	return (layer);
}

function
	textedit_soft_ranges(info)
{
	const	te = info.te;

	if (!te || te.sels.length < 2)
		return ([]);

	const	root = info.object.dom;
	const	model = textedit_model(root);

	return (
		te.sels
		.filter(function(sel){return (!sel.primary && sel.anchor !== sel.head);})
		.map(
			function(sel)
			{
				const	a = textedit_point(model, root, textedit_start_of(sel));
				const	b = textedit_point(model, root, textedit_end_of(sel));
				const	range = info.doc.createRange();

				range.setStart(a.node, a.offset);
				range.setEnd(b.node, b.offset);
				return (range);
			}
		)
	);
}

function
	textedit_layer()
{
	let		layer = document.getElementById("vu_carets");

	if (!layer && typeof(overlay) !== "undefined" && overlay.dom)
	{
		layer = document.createElement("div");
		layer.id = "vu_carets";
		overlay.dom.appendChild(layer);
	}

	return (layer);
}

function
	textedit_to_world(info, x, y)
{
	if (info.doc === document)
		return (workspace_screen_to_world(x, y));

	const	page = editor_page_chain(info.object)[0];
	const	scroll = page ? editor_page_scroll(page) : {x: 0, y: 0};

	return (page ? editor_to_world(page, x + scroll.x, y + scroll.y) : {x: x, y: y});
}

/*
**	The caret's box on the screen of its document. An empty line has no
**	box of its own: the line break ending it (or the placeholder <br> of an
**	empty last line) stands in. Both are as thin as a caret already, so
**	their box is taken whole: on turned text it is the slanted outline of
**	that thin line, whose middle and diagonal are the caret's.
*/

function
	textedit_caret_box(info, model, offset)
{
	const	doc = info.doc;
	const	root = info.object.dom;
	const	range = doc.createRange();
	const	first = function()
	{
		const	list = range.getClientRects();

		return (list.length ? list[0] : null);
	};
	const	place = textedit_point(model, root, offset);

	range.setStart(place.node, place.offset);
	range.collapse(true);

	let		box = first();

	if (!box && model.text[offset] === "\n")
	{
		const	next = textedit_point(model, root, offset + 1);

		range.setEnd(next.node, next.offset);
		box = first();
	}

	if (!box && place.node.nodeType === 1 && place.node.childNodes[place.offset] && place.node.childNodes[place.offset].nodeName === "BR")
		box = place.node.childNodes[place.offset].getBoundingClientRect();

	if (!box && offset > 0)
	{
		const	back = textedit_point(model, root, textedit_char_left(model.text, offset));

		range.setStart(back.node, back.offset);
		range.setEnd(place.node, place.offset);
		box = first();

		/*
		**	The character before, its far edge (upright text only: turned,
		**	its middle is the nearest there is).
		*/

		if (box && !(editor_world_angle(info.object) % 360))
			box = {left: box.right, right: box.right, top: box.top, bottom: box.bottom};
	}

	return (box);
}

/*
**	The camera follows the carets: they are all kept in view while typing
**	(their box on the screen, textedit_follow_box), and when they do not fit
**	in it the camera glides out until they do, centred on them (never in).
**	A lone caret is measured here too: on an empty line the browser gives
**	no box for it, and the editor's own fallback was the whole text.
*/

function
	textedit_carets_world()
{
	const	info = editor.editing_text;
	const	te = info && info.te ? info.te : null;

	if (!te)
		return (null);

	const	model = textedit_model(info.object.dom);
	const	sels = textedit_current(info, model);
	let		out = null;

	for (const sel of sels)
	{
		const	box = textedit_caret_box(info, model, sel.head);

		if (!box)
			continue ;

		for (const corner of [[box.left, box.top], [box.right, box.bottom]])
		{
			const	w = textedit_to_world(info, corner[0], corner[1]);

			if (!out)
				out = {left: w.x, top: w.y, right: w.x, bottom: w.y};

			out.left = Math.min(out.left, w.x);
			out.top = Math.min(out.top, w.y);
			out.right = Math.max(out.right, w.x);
			out.bottom = Math.max(out.bottom, w.y);
		}
	}

	return (out);
}

function
	textedit_follow_box()
{
	const	world = textedit_carets_world();

	if (!world)
		return (null);

	const	a = workspace_world_to_screen(world.left, world.top);
	const	b = workspace_world_to_screen(world.right, world.bottom);

	return ({left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y)});
}

function
	textedit_fit_carets()
{
	const	world = textedit_carets_world();

	if (!world || typeof(workspace_zoom_glide) !== "function")
		return (false);

	const	zoom = workspace.camera.zoom || 1;
	const	view = workspace_viewport_rect();
	const	w = (world.right - world.left) * zoom;
	const	h = (world.bottom - world.top) * zoom;
	const	factor = Math.min(1, view.width * 0.8 / Math.max(1, w), view.height * 0.8 / Math.max(1, h));

	if (factor >= 0.999)
		return (false);

	editor_camera_zoom_on((world.left + world.right) / 2, (world.top + world.bottom) / 2, factor);
	return (true);
}

/*
**	While only the camera moves, the soft selection layer follows it with a
**	transform (its drawing, goo filter and all, is not redone every frame).
**
**	It is never drawn bigger than lines TEXTEDIT.soft_line px tall: past
**	that zoom it is drawn for a camera at that zoom (same middle) and scaled
**	up, soft, like a picture. Drawing it huge was slow and gave it tiny
**	corners. TEXTEDIT.settle ms after the camera stops it is drawn again
**	only when parts of the view were left out of the drawing, or the zoom it
**	would be drawn at has gone down, or up more than TEXTEDIT.soft_scale.
*/

function
	textedit_soft_zoom(info)
{
	const	te = info.te;

	if (!te.soft_font)
	{
		const	view = info.doc.defaultView;
		const	size = view ? parseFloat(view.getComputedStyle(info.object.dom).fontSize) : 0;

		te.soft_font = (size || 16) * 1.2;
	}

	return (Math.min(workspace.camera.zoom, TEXTEDIT.soft_line / te.soft_font));
}

function
	textedit_soft_draw(info, changed)
{
	info.te.soft.refresh(true, changed);
}

/*
**	Every drawing (soft_selection's own too) measures under the drawing
**	camera: the canvas is put under it in on_render and back in on_measured,
**	in the same task, so that frame is never painted.
*/

function
	textedit_soft_measure(info)
{
	const	te = info.te;
	const	camera = workspace.camera;
	const	zoom = textedit_soft_zoom(info);
	const	content = workspace.content;

	textedit_soft_layer().style.transform = "";

	if (zoom >= camera.zoom || !content)
	{
		te.soft_camera = {x: camera.x, y: camera.y, zoom: camera.zoom};
		return ;
	}

	const	view = workspace_viewport_rect();
	const	virtual = {
		x: camera.x + view.width / 2 * (1 / camera.zoom - 1 / zoom),
		y: camera.y + view.height / 2 * (1 / camera.zoom - 1 / zoom),
		zoom: zoom
	};

	te.soft_held = content.style.transform;
	content.style.transform = (
		"translate(" + (-virtual.x * zoom) + "px, " + (-virtual.y * zoom) + "px) " +
		"scale(" + zoom / (workspace.baked_zoom || 1) + ")"
	);
	te.soft_camera = virtual;
}

function
	textedit_soft_measured(info)
{
	const	te = info.te;

	if (te.soft_held !== null && te.soft_held !== undefined)
	{
		workspace.content.style.transform = te.soft_held;
		te.soft_held = null;
	}

	te.soft_seen = null;
	textedit_soft_place(te);
}

function
	textedit_soft_place(te)
{
	const	camera = workspace.camera;
	const	base = te.soft_camera;

	textedit_soft_layer().style.transform = (
		!base || (base.x === camera.x && base.y === camera.y && base.zoom === camera.zoom) ? "" :
		"translate(" + (base.x - camera.x) * camera.zoom + "px, " + (base.y - camera.y) * camera.zoom + "px) " +
		"scale(" + camera.zoom / base.zoom + ")"
	);
}

function
	textedit_soft_stale(info)
{
	const	te = info.te;
	const	base = te.soft_camera;
	const	now = workspace.camera;
	const	view = workspace_viewport_rect();
	const	want = textedit_soft_zoom(info);

	if (!base || want < base.zoom * 0.999 || want > base.zoom * TEXTEDIT.soft_scale)
		return (true);

	/*
	**	What was drawn: a screen around the drawing camera's view each way
	**	(soft_selection leaves out what is further).
	*/

	const	w = view.width / base.zoom;
	const	h = view.height / base.zoom;

	return (
		now.x < base.x - w || now.y < base.y - h ||
		now.x + view.width / now.zoom > base.x + 2 * w ||
		now.y + view.height / now.zoom > base.y + 2 * h
	);
}

function
	textedit_soft_follow(info)
{
	const	te = info.te;
	const	camera = workspace.camera;
	const	base = te.soft_camera;

	if (te.soft_drawn !== te.version || !base)
	{
		te.soft_drawn = te.version;
		textedit_soft_draw(info, true);
		return ;
	}

	if (te.soft_seen && te.soft_seen.x === camera.x && te.soft_seen.y === camera.y && te.soft_seen.zoom === camera.zoom)
		return ;

	te.soft_seen = {x: camera.x, y: camera.y, zoom: camera.zoom};
	textedit_soft_place(te);

	if (te.soft_timer)
		clearTimeout(te.soft_timer);

	te.soft_timer = setTimeout(
		function()
		{
			te.soft_timer = 0;

			if (info.te === te && te.soft && textedit_soft_stale(info))
				textedit_soft_draw(info, false);
		},
		TEXTEDIT.settle
	);
}

/*
**	The carets are the editor's own while a text is edited (the browser's is
**	hidden): as wide as the text is big on the screen, turned with it,
**	blinking together and restarted by every change.
*/

function
	textedit_render()
{
	const	info = editor.editing_text;
	const	te = info && info.te ? info.te : null;
	const	layer = textedit_layer();

	if (!layer)
		return ;

	if (!te)
	{
		for (const node of layer.children)
			node.style.display = "none";

		return ;
	}

	if (te.soft)
		textedit_soft_follow(info);

	const	root = info.object.dom;
	const	model = textedit_model(root);
	const	angle = editor_world_angle(info.object);
	const	zoom = workspace.camera.zoom || 1;
	const	edges = textedit_edges(info.object);
	let		used = 0;

	if (!root.hasAttribute("data-vu-carets"))
		root.setAttribute("data-vu-carets", "");

	const	marks = textedit_current(info, model).map(function(sel){return ({sel: sel, info: info, model: model, angle: angle});});

	if (te.drop && te.drop.object)
	{
		const	other = te.drop.object === info.object ? info : textedit_other(te.drop.object);

		marks.push(
			{
				sel: {anchor: te.drop.offset, head: te.drop.offset, drop: true},
				info: other,
				model: other === info ? model : textedit_model(other.object.dom),
				angle: editor_world_angle(other.object)
			}
		);
	}

	for (const mark of marks)
	{
		const	sel = mark.sel;
		const	box = textedit_caret_box(mark.info, mark.model, sel.head);

		if (!box)
			continue ;

		const	a = textedit_to_world(mark.info, box.left, box.top);
		const	b = textedit_to_world(mark.info, Math.max(box.left, box.right), box.bottom);
		const	length = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y) * zoom);
		const	width = Math.max(TEXTEDIT.caret[0], Math.min(TEXTEDIT.caret[1], length * TEXTEDIT.caret[2]));
		const	middle = workspace_world_to_screen((a.x + b.x) / 2, (a.y + b.y) / 2);
		let		node = layer.children[used];

		if (!node)
		{
			node = document.createElement("div");
			node.className = "vu_caret";
			layer.appendChild(node);
		}

		node.style.display = "";
		node.style.left = (middle.x - width / 2) + "px";
		node.style.top = (middle.y - length / 2) + "px";
		node.style.width = width + "px";
		node.style.height = length + "px";
		node.style.transform = mark.angle ? "rotate(" + mark.angle + "deg)" : "";
		node.classList.toggle("vu_caret_drop", !!sel.drop);
		node.classList.toggle(
			"vu_caret_lit",
			sel.anchor !== sel.head || edges((a.x + b.x) / 2, (a.y + b.y) / 2, width / 2 + 2)
		);
		used++;
	}

	for (let i = used; i < layer.children.length; i++)
		layer.children[i].style.display = "none";

	if (te.drawn === te.version)
		return ;

	te.drawn = te.version;
	layer.setAttribute("data-blink", layer.getAttribute("data-blink") === "a" ? "b" : "a");

	if (te.soft)
		return ;

	const	ranges = [];

	for (const sel of te.sels)
	{
		if (sel.primary || sel.anchor === sel.head)
			continue ;

		const	a = textedit_point(model, root, textedit_start_of(sel));
		const	b = textedit_point(model, root, textedit_end_of(sel));
		const	range = info.doc.createRange();

		range.setStart(a.node, a.offset);
		range.setEnd(b.node, b.offset);
		ranges.push(range);
	}

	if (ranges.length || te.painted)
		textedit_paint(info, ranges);
}

/*
**	A caret on the left or right side of the text's frame is drawn lit (as
**	over a selection), or it is lost in the frame's own blue line. Answers
**	whether a world point is within reach screen pixels of those sides.
*/

function
	textedit_edges(object)
{
	const	points = editor_project(object, [{x: 0, y: 0}, {x: 1, y: 0}, {x: 0, y: 1}]);
	const	o = points[0];
	const	ux = {x: points[1].x - o.x, y: points[1].y - o.y};
	const	uy = {x: points[2].x - o.x, y: points[2].y - o.y};
	const	det = (ux.x * uy.y - ux.y * uy.x) || 1;
	const	scale = Math.hypot(ux.x, ux.y) * (workspace.camera.zoom || 1);

	return (
		function(x, y, reach)
		{
			const	dx = x - o.x;
			const	dy = y - o.y;
			const	local = (dx * uy.y - dy * uy.x) / det;

			return (Math.min(Math.abs(local), Math.abs(object.width - local)) * scale < reach);
		}
	);
}

function
	textedit_paint(info, ranges)
{
	const	view = info.doc.defaultView;

	info.te.painted = ranges.length > 0;

	if (!view || !view.CSS || !view.CSS.highlights || typeof(view.Highlight) !== "function")
		return ;

	if (!ranges.length)
		view.CSS.highlights.delete(TEXTEDIT.highlight);
	else
		view.CSS.highlights.set(TEXTEDIT.highlight, new view.Highlight(...ranges));
}

function
	textedit_start(info)
{
	const	root = info.object.dom;
	const	view = info.doc.defaultView;
	const	style = view ? view.getComputedStyle(root) : null;
	const	te = {
		sels: [],
		undo: [],
		redo: [],
		kind: "",
		time: 0,
		moved: true,
		whole: false,
		needle: "",
		chord: 0,
		drag: null,
		menu: 0,
		compose: null,
		version: 0,
		drawn: -1,
		painted: false,
		goals: null,
		goal_version: -1,
		formatting: false,
		soft: null,
		soft_drawn: -1,
		soft_camera: null,
		soft_timer: 0,
		keep: !!style && /^(pre|pre-wrap|pre-line|break-spaces)$/.test(style.whiteSpace),
		normal: "",
		on: {}
	};

	info.te = te;
	root.__vu_keep = te.keep;

	if (editor.text_press && Date.now() - editor.text_press.time < TEXTEDIT.multi_click)
		te.last_add = {add: false, time: editor.text_press.time, x: editor.text_press.x, y: editor.text_press.y, clicks: 1, made: null};

	editor.text_press = null;

	if (te.keep)
		textedit_normalize(info);

	te.normal = root.innerHTML;
	te.on = {
		before: function(event){textedit_before(info, event);},
		down: function(event){textedit_down(info, event);},
		move: function(event)
		{
			textedit_mouse_moved(info, event);
			textedit_drag(info, event);
		},
		input: function(){textedit_typed(info);},
		up: function(event){textedit_up(info, event);},
		menu: function(event)
		{
			if (te.drag || Date.now() - te.menu < 400)
				event.preventDefault();
		},
		clip: function(event)
		{
			if (root.contains(event.target) || event.target === info.doc || event.target === info.doc.body)
				textedit_clip(info, event);
		},
		compose: function(event){textedit_compose(info, event);},
		selection: function()
		{
			if (te.sels.length < 2)
			{
				te.version++;
				editor_notify();
				return ;
			}

			if (te.drag)
				return ;

			const	model = textedit_model(root);
			const	own = textedit_native_read(info, model);
			const	main = te.sels.find(function(sel){return (sel.primary);});

			if (!own || !main || (own.anchor === main.anchor && own.head === main.head))
				return ;

			main.anchor = own.anchor;
			main.head = own.head;
			te.moved = true;

			const	merged = textedit_merge(te.sels);

			te.sels = merged.length > 1 ? merged : [];
			te.version++;
			editor_notify();
		}
	};

	root.addEventListener("beforeinput", te.on.before);
	root.addEventListener("input", te.on.input);
	root.addEventListener("compositionstart", te.on.compose);
	root.addEventListener("compositionend", te.on.compose);
	info.doc.addEventListener("pointerdown", te.on.down, true);
	info.doc.addEventListener("pointermove", te.on.move, true);
	info.doc.addEventListener("pointerup", te.on.up, true);
	info.doc.addEventListener("pointercancel", te.on.up, true);
	info.doc.addEventListener("contextmenu", te.on.menu, true);
	info.doc.addEventListener("copy", te.on.clip, true);
	info.doc.addEventListener("cut", te.on.clip, true);
	info.doc.addEventListener("selectionchange", te.on.selection);

	if (info.doc === document && typeof(soft_selection) !== "undefined")
	{
		root.setAttribute("data-selection", "");
		te.soft = soft_selection.start(
			{
				color: TEXTEDIT.soft,
				container: textedit_soft_layer(),
				ranges: function(){return (textedit_soft_ranges(info));},
				watch_dom: false,
				animations: false,
				on_render: function(){textedit_soft_measure(info);},
				on_measured: function(){textedit_soft_measured(info);}
			}
		);
	}
}

function
	textedit_end(info)
{
	const	te = info.te;

	if (!te)
		return ;

	const	root = info.object.dom;

	root.removeEventListener("beforeinput", te.on.before);
	root.removeEventListener("input", te.on.input);
	textedit_fade(te, false);
	root.removeEventListener("compositionstart", te.on.compose);
	root.removeEventListener("compositionend", te.on.compose);
	info.doc.removeEventListener("pointerdown", te.on.down, true);
	info.doc.removeEventListener("pointermove", te.on.move, true);
	info.doc.removeEventListener("pointerup", te.on.up, true);
	info.doc.removeEventListener("pointercancel", te.on.up, true);
	info.doc.removeEventListener("contextmenu", te.on.menu, true);
	info.doc.removeEventListener("copy", te.on.clip, true);
	info.doc.removeEventListener("cut", te.on.clip, true);
	info.doc.removeEventListener("selectionchange", te.on.selection);

	te.sels = [];
	textedit_paint(info, []);
	root.removeAttribute("data-vu-carets");

	if (te.soft_timer)
		clearTimeout(te.soft_timer);

	if (te.soft)
	{
		te.soft.stop();
		te.soft = null;
		textedit_soft_layer().style.transform = "";
		root.removeAttribute("data-selection");
	}

	/*
	**	Nothing changed: the text goes back exactly as it was, unflattened.
	*/

	if (root.innerHTML === te.normal && te.normal !== info.before)
		root.innerHTML = info.before;

	info.te = null;
	textedit_render();
}
