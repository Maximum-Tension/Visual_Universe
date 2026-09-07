
var		focus_object = null;
var		media_focused_object = null;
const	available_objects = [];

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
