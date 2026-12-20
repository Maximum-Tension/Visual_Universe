/******************************************************************************\
# JS - script                                    #       Maximum Tension       #
################################################################################
#                                                #      -__            __-     #
# Teoman Deniz                                   #  :    :!1!-_    _-!1!:    : #
# maximum-tension.com                            #  ::                      :: #
#                                                #  :!:    : :: : :  :  ::::!: #
# +.....................++.....................+ #   :!:: :!:!1:!:!::1:::!!!:  #
# : C - Maximum Tension :: Create - 2026/12/20 : #   ::!::!!1001010!:!11!!::   #
# :---------------------::---------------------: #   :!1!!11000000000011!!:    #
# : License - All rights:: Update - 2026/12/20 : #    ::::!!!1!!1!!!1!!!::     #
# +.....................++.....................+ #       ::::!::!:::!::::      #
\******************************************************************************/

const	bookmark_link = document.getElementById("bookmark_link");
const	bookmark_hint = document.getElementById("bookmark_hint");
const	tutorial = document.getElementById("tutorial");
const	tutorial_image = document.getElementById("tutorial_image");
const	tutorial_shade = document.getElementById("tutorial_shade");

/*
** THE BOOKMARK BUTTON IS FOR DRAGGING TO THE BAR. CLICKED HERE, IT WOULD OPEN
** THE EDITOR ON THIS PAGE: IT SHOWS THE TUTORIAL INSTEAD
*/

function
	tutorial_open()
{
	/* THE GIF IS 2 MB: LOADED THE FIRST TIME IT IS SHOWN */

	if (!tutorial_image.getAttribute("src"))
		tutorial_image.setAttribute("src", tutorial_image.getAttribute("data-src"));

	tutorial.hidden = false;
	tutorial_shade.hidden = false;
	bookmark_link.classList.add("lifted");
	bookmark_hint.classList.add("lit");

	/* ROOM FOR THE GIF ABOVE THE BUTTON */

	const	room = tutorial.getBoundingClientRect().top;

	if (room < 16)
		window.scrollBy({top: room - 16, behavior: "smooth"});
}

function
	tutorial_close()
{
	tutorial.hidden = true;
	tutorial_shade.hidden = true;
	bookmark_link.classList.remove("lifted");
}

function
	bookmark_clicked(event)
{
	event.preventDefault();
	tutorial_open();
}

/* A PRESS ANYWHERE BUT THE BUTTON PUTS THE PAGE BACK */

function
	tutorial_pressed(event)
{
	if (tutorial_shade.hidden || bookmark_link.contains(event.target))
		return ;

	tutorial_close();
}

function
	tutorial_key(event)
{
	if (event.key === "Escape" && !tutorial_shade.hidden)
		tutorial_close();
}

function
	main()
{
	if (
		bookmark_link === null ||
		bookmark_hint === null ||
		tutorial === null ||
		tutorial_image === null ||
		tutorial_shade === null
	)
		return ;

	bookmark_link.addEventListener("click", bookmark_clicked);
	bookmark_link.addEventListener("dragend", tutorial_close);
	document.addEventListener("pointerdown", tutorial_pressed, true);
	document.addEventListener("keydown", tutorial_key);
}

main();
