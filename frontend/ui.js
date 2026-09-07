
var	focus_object = null;
var	media_focused_object = null;

function
	on_object_focused()
{
	console.log("on_object_focused", focus_object);
}

function
	on_object_media_focused()
{
	console.log("on_object_media_focused", media_focused_object);
}

function
	ui_same_focus(a, b)
{
	if (a === b)
		return (true);

	if (!Array.isArray(a) || !Array.isArray(b))
		return (false);

	if (a.length !== b.length)
		return (false);

	for (let i = 0; i < a.length; i++)
		if (a[i] !== b[i])
			return (false);

	return (true);
}

function
	ui_selection_doms()
{
	if (typeof editor === "undefined")
		return (null);

	const	list = editor.selection || [];

	const	doms = list
		.map(function (object) { return (object.dom || null); })
		.filter(function (dom) { return (dom !== null); });

	if (!doms.length)
		return (null);

	if (doms.length === 1)
		return (doms[0]);

	return (doms);
}

function
	ui_sync_focus()
{
	const	next = ui_selection_doms();

	if (ui_same_focus(next, focus_object))
		return ;

	focus_object = next;
	on_object_focused();
}

function
	ui_sync_media_focus()
{
	const	next = (typeof editor !== "undefined" && editor.media &&
		editor.media.dom) ? editor.media.dom : null;

	if (next === media_focused_object)
		return ;

	media_focused_object = next;
	on_object_media_focused();
}

if (typeof editor_on_change === "function")
	editor_on_change(function ()
	{
		ui_sync_focus();
		ui_sync_media_focus();
	});
