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

/*
** THE BOOKMARK BUTTON IS FOR DRAGGING TO THE BAR. CLICKED HERE, IT WOULD OPEN
** THE EDITOR ON THIS PAGE: IT SHOWS HOW TO USE IT INSTEAD
*/

function
	bookmark_clicked(event)
{
	event.preventDefault();
	bookmark_link.classList.remove("shake");
	void (bookmark_link.offsetWidth);
	bookmark_link.classList.add("shake");
	bookmark_hint.classList.add("lit");
}

function
	main()
{
	if (
		bookmark_link === null ||
		bookmark_hint === null
	)
		return ;

	bookmark_link.addEventListener("click", bookmark_clicked);
}

main();
