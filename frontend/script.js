
const   SETTINGS = {
        smooth_on_zoom: true,
        freeze_pages: true,
        hold_to_activate: 1000,
        paste_html_as_page: false,
        zoom_speed: 0.002,
        history_limit: 200,
        watch_inspector: true,
        pixel_grid: true,
        pixel_grid_min_cell: 8,
        pixel_grid_color: "255, 255, 255",
        pixel_grid_alpha: 0.16,
        fit_padding: 64,
        fit_zoom_max: 1,
        simplify_while_interacting: true,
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
        snap_view_margin: 200
};


const   workspace = {
        dom: DOM.GET.ID("workspace"),
        content: DOM.GET.ID("content"),
        pixels: DOM.GET.ID("pixels"),
        viewport: DOM.GET.ID("viewport"),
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

/*
**      Rounds a baked coordinate onto a device pixel, which is what keeps edges
**      crisp. Baked values are in the baked zoom's units, not the live one, so
**      the rounding has to be done in the scale the thing is actually drawn at:
**      rounding in baked units means that a view zoomed past the bake lands
**      everything on whole world units, which puts a whole pixel grid back under
**      anything trying to move by less than one.
*/

/*
**      Puts a coordinate on a whole pixel and hands the remainder to the caller's
**      drift, for the transform to carry.
*/

function
        workspace_whole(value, drift, axis)
{
        const   whole = Math.round(value);

        drift[axis] = value - whole;

        return (whole);
}

function
        workspace_snap_bake(value)
{
        if (!workspace_smoothing())
                return (value);

        const   baked = workspace.baked_zoom || 1;
        const   scale = (workspace.camera.zoom || baked) / baked *
                (workspace.dpr || 1);

        if (!(scale > 0))
                return (workspace_snap(value));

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
        const   dpr = workspace.dpr || 1;
        const   device = workspace.camera.zoom * dpr;

        if (device >= 1)
                workspace_zoom_set(Math.max(1, Math.round(device)) / dpr);
        else
                workspace_zoom_set(1 / (Math.max(2, Math.round(1 / device)) * dpr));

        workspace_update();

        return (workspace.camera.zoom);
}

function
        workspace_dpr_watch()
{
        workspace.dpr = window.devicePixelRatio || 1;

        if (window.matchMedia)
                window.matchMedia(
                        "(resolution: " + workspace.dpr + "dppx)"
                ).addEventListener(
                        "change",
                        function ()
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


function
        workspace_grid_step(zoom, min_cell)
{
        let     step = 1;

        while (step * zoom < min_cell)
        {
                const   lead = step / Math.pow(10, Math.floor(Math.log10(step)));

                if (lead < 1.5)
                        step *= 2;
                else if (lead < 3.5)
                        step *= 2.5;
                else
                        step *= 2;
        }

        while (step * zoom > min_cell * 8 && step > 1)
        {
                const   lead = step / Math.pow(10, Math.floor(Math.log10(step)));

                if (lead > 4.5)
                        step /= 2.5;
                else
                        step /= 2;
        }

        return (step);
}

const   PAGE_STYLE =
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
        "#workspace h6.is_editing{cursor:text;outline:none;caret-color:#0d66ff;user-select:text;pointer" +
        "-events:auto;-webkit-user-select:text}::selection{background:#0d66ff47}#workspace img,#workspace " +
        "video{display:block;object-fit:fill;image-rendering:pixelated}#workspace video{pointer-events:auto" +
        "}#workspace audio{display:block;pointer-events:auto}";

/*
        "html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;" +
        "background:#ffffff;font-family:sans-serif;}" +
        ".obj{position:absolute;box-sizing:border-box;margin:0;" +
        "transform-origin:50% 50%;user-select:none;-webkit-user-select:none;}" +
        ".obj_page{border:none;background:#fff;overflow:hidden;}" +
        ".obj_text{white-space:pre-wrap;word-break:break-word;}" +
        ".is_editing{outline:none;cursor:text;user-select:text;" +
        "-webkit-user-select:text;caret-color:#0d66ff;}" +
        ".obj_image,.obj_video{image-rendering:pixelated;display:block;object-fit:fill;}" +
        ".obj_audio{display:block;}" +
        ".obj_media{pointer-events:auto;}" +
        "::selection{background:rgba(13,102,255,0.28);}";
*/

const   FREEZE_STYLE =
        "*,*::before,*::after{animation-play-state:paused !important;" +
        "transition:none !important;}";


function
        workspace_page_freeze(page, frozen)
{
        if (!page || page.type !== "page" || page.live)
                return (false);

        let     doc = null;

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

        let     tag = doc ? doc.getElementById("editor_freeze") : null;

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

                        const   host = doc.head || doc.documentElement;

                        if (host)
                                host.appendChild(tag);
                }
                else if (!frozen && tag)
                        tag.parentNode.removeChild(tag);

                const   media = doc.querySelectorAll("video,audio");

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
                                element.play().catch(function () {});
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

        workspace_walk(workspace.objects, function (object)
        {
                if (object.type === "page")
                        workspace_page_freeze(object, awake.indexOf(object) < 0);
        });
}


const   PAGE_DOCUMENT =
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
        "<style id=\"editor_style\">" +
        PAGE_STYLE + "</style></head><body></body></html>";

function
        workspace_page_host(object)
{
        if (object.src)
                return (null);

        let     doc = null;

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


function
        workspace_node_create(object)
{
        let     node = null;

        if (object.type === "page")
        {
                node = document.createElement("iframe");
                node.setAttribute("frameborder", "0");
                node.setAttribute("scrolling", "auto");
        }
        else if (object.type === "text")
        {
                node = document.createElement("p");
        }
        else if (object.type === "image")
        {
                node = document.createElement("img");
        }
        else if (object.type === "svg")
        {
                node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        }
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
        {
                node = document.createElement("div");
        }

        node.style.position = "absolute";

        return (node);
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


const   SPATIAL = {
        levels: new Map()
};

function
        spatial_key_of(parent)
{
        return (parent || SPATIAL);
}

function
        spatial_level(parent)
{
        const   key = spatial_key_of(parent);

        let     level = SPATIAL.levels.get(key);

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
        let     max_bucket = 0;
        let     bucket_count = 0;

        for (const bucket of level.cells.values())
        {
                bucket_count++;

                if (bucket.length > max_bucket)
                        max_bucket = bucket.length;
        }

        if (!bucket_count)
                return ;

        const   target_max = 24;
        const   average_size = level.size_count
                ? level.size_total / level.size_count
                : SETTINGS.spatial_cell_size;
        const   floor = Math.max(16, average_size);

        let     new_size = level.cell_size;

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
        const   objects = new Set();

        for (const bucket of level.cells.values())
                for (const object of bucket)
                        objects.add(object);

        level.cells.clear();
        level.cell_size = new_size;

        for (const object of objects)
        {
                const   ids = spatial_cells_for_size(
                        object.spatial_box.min_x, object.spatial_box.min_y,
                        object.spatial_box.max_x, object.spatial_box.max_y,
                        new_size
                );

                for (const id of ids)
                {
                        let     bucket = level.cells.get(id);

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
        const   cx0 = Math.floor(min_x / size);
        const   cy0 = Math.floor(min_y / size);
        const   cx1 = Math.floor(max_x / size);
        const   cy1 = Math.floor(max_y / size);
        const   out = [];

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

        const   level = object.spatial_level;

        for (const id of object.spatial_cells)
        {
                const   bucket = level.cells.get(id);

                if (!bucket)
                        continue ;

                const   index = bucket.indexOf(object);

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
        spatial_remove(object);

        const   level = spatial_level(object.parent);
        const   ids = spatial_cells_for_size(
                min_x, min_y, max_x, max_y, level.cell_size
        );

        for (const id of ids)
        {
                let     bucket = level.cells.get(id);

                if (!bucket)
                {
                        bucket = [];
                        level.cells.set(id, bucket);
                }

                bucket.push(object);
        }

        object.spatial_level = level;
        object.spatial_cells = ids;
        object.spatial_box = {
                min_x: min_x, min_y: min_y, max_x: max_x, max_y: max_y
        };

        spatial_note_size(level, max_x - min_x, max_y - min_y);
}

function
        spatial_query(parent, min_x, min_y, max_x, max_y)
{
        const   level = SPATIAL.levels.get(spatial_key_of(parent));

        if (!level)
                return ([]);

        const   ids = spatial_cells_for_size(
                min_x, min_y, max_x, max_y, level.cell_size
        );
        const   seen = new Set();
        const   out = [];

        for (const id of ids)
        {
                const   bucket = level.cells.get(id);

                if (!bucket)
                        continue ;

                for (const object of bucket)
                {
                        if (seen.has(object))
                                continue ;

                        seen.add(object);
                        out.push(object);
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
                entry[0].appendChild(entry[1]);

        workspace.batch_fragments = null;
}

function
        workspace_object_attach(object, parent, index)
{
        const   host = workspace_host_of(parent);

        if (!host || !object || !object.dom)
                return (false);

        spatial_remove(object);

        object.parent = parent || null;

        const   list = parent ? parent.children : workspace.objects;

        if (index === undefined || index === null || index > list.length)
                index = list.length;

        list.splice(index, 0, object);

        const   settled = object.flow && object.dom.parentNode &&
                host.ownerDocument === object.dom.ownerDocument &&
                host.contains(object.dom);

        if (!settled && object.dom.parentNode !== host &&
                typeof import_carry === "function")
                import_carry(
                        object, object.dom.ownerDocument, host.ownerDocument
                );

        if (!settled && object.dom.parentNode !== host)
        {
                const   after = list[index + 1];

                if (after && after.dom && after.dom.parentNode === host)
                {
                        host.insertBefore(object.dom, after.dom);
                }
                else if (workspace.batch_fragments && host.ownerDocument === document)
                {
                        let     fragment = workspace.batch_fragments.get(host);

                        if (!fragment)
                        {
                                fragment = document.createDocumentFragment();
                                workspace.batch_fragments.set(host, fragment);
                        }

                        fragment.appendChild(object.dom);
                }
                else
                {
                        host.appendChild(object.dom);
                }
        }

        workspace.painting = true;

        if (object.dom.style.display === "none")
                object.dom.style.display = "";

        if (object.watcher)
                object.watcher.takeRecords();

        workspace.painting = false;

        object.detached = false;

        if (object.pages && typeof editor_page_restore === "function")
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
                object.dom.parentNode.removeChild(object.dom);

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

        const   list = object.parent ? object.parent.children : workspace.objects;
        const   index = list.indexOf(object);

        if (index >= 0)
                list.splice(index, 1);

        workspace.painting = true;

        if (typeof editor_page_snapshot === "function")
                object.pages = editor_page_snapshot(object);

        if (object.dom.parentNode)
                object.dom.parentNode.removeChild(object.dom);

        if (object.watcher)
                object.watcher.takeRecords();

        workspace.painting = false;

        object.detached = true;

        return (index);
}


function
        workspace_object_create(type, props, parent, index)
{
        const   object = {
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

        if (typeof layout_watch === "function")
                layout_watch(object);

        const   seed_css = !object.css;

        if (object.type === "text")
        {
                if (object.font_size === undefined)
                        object.font_size = 16;

                /*
                **      Applied up front so the css seed below measures the margin the
                **      element will really have (a <p> margin is 1em) instead of the
                **      margin it has at the inherited default size.
                */

                object.dom.style.fontSize = object.font_size + "px";
                object.dom.textContent = object.text !== undefined ? object.text : "";
        }

        if (object.color)
                object.dom.style.background = object.color;

        if (object.src)
                object.dom.src = object.src;

        if (object.style)
                for (const key in object.style)
                        object.dom.style[key] = object.style[key];

        workspace_object_attach(object, parent || null, index);

        /*
        **      Seeded after attach so el_margins() can actually read the element.
        */

        if (seed_css)
                object.css = layout_default_object(object);

        return (object);
}

function
        workspace_object_wrap(node, type, props, parent, index)
{
        const   object = {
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

        if (typeof layout_watch === "function")
                layout_watch(object);

        const   seed_css = !object.flow && !object.css;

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
        let     x = 0;
        let     y = 0;
        let     node = object;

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
        const   node = object.dom;

        if (!node || !node.getBoundingClientRect)
                return (false);

        const   parent = object.parent;

        const   host = parent
                ? (parent.type === "page" ? parent.host : parent.dom)
                : workspace.content;

        if (!host || !host.getBoundingClientRect)
                return (false);

        const   box = node.getBoundingClientRect();
        const   frame = host.getBoundingClientRect();

        if (!box.width && !box.height)
                return (false);

        const   scale = host.ownerDocument === document
                ? (workspace.camera.zoom || 1)
                : (workspace.baked_zoom || 1);

        const   view = host.ownerDocument.defaultView;
        const   style = view ? view.getComputedStyle(host) : null;

        const   edge = function (width, drawn)
        {
                if (!style)
                        return (0);

                const   kind = style.getPropertyValue(drawn);

                if (!kind || kind === "none" || kind === "hidden")
                        return (0);

                return (parseFloat(style.getPropertyValue(width)) || 0);
        };

        const   edge_x = edge("border-left-width", "border-left-style");
        const   edge_y = edge("border-top-width", "border-top-style");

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

        const   cx = x + width / 2;
        const   cy = y + height / 2;
        const   rad = rotation * Math.PI / 180;
        const   cos = Math.abs(Math.cos(rad));
        const   sin = Math.abs(Math.sin(rad));
        const   hw = (width * cos + height * sin) / 2;
        const   hh = (width * sin + height * cos) / 2;

        return ({min_x: cx - hw, min_y: cy - hh, max_x: cx + hw, max_y: cy + hh});
}

function
        workspace_bake_one(object, index, zoom, world_x, world_y, base_x, base_y,
                base_scale)
{
        if (!object.dom)
                return (null);

        if (object.flow)
        {
                workspace_measure(object);

                const   fx = world_x + object.x;
                const   fy = world_y + object.y;

                const   box = spatial_world_aabb(
                        fx, fy, object.width, object.height, object.rotation
                );

                spatial_update(object, box.min_x, box.min_y, box.max_x, box.max_y);

                return ({
                        ax: fx, ay: fy,
                        x0: workspace_snap_bake(fx * zoom),
                        y0: workspace_snap_bake(fy * zoom)
                });
        }

        const   ax = world_x + object.x;
        const   ay = world_y + object.y;

        const   spatial_box = spatial_world_aabb(
                ax, ay, object.width, object.height, object.rotation
        );

        spatial_update(object,
                spatial_box.min_x, spatial_box.min_y,
                spatial_box.max_x, spatial_box.max_y);

        const   x0 = workspace_snap_bake(ax * zoom);
        const   y0 = workspace_snap_bake(ay * zoom);
        const   x1 = workspace_snap_bake((ax + object.width)  * zoom);
        const   y1 = workspace_snap_bake((ay + object.height) * zoom);

        /*
        **      font-size has to be written before the margins are read: a <p> carries
        **      a 1em margin, so a text object baked at 32px has a 32px margin, not the
        **      16px the element had while it still wore the default size.
        */

        if (object.font_size !== undefined)
                object.dom.style.fontSize =
                        workspace_snap_bake(object.font_size * zoom) + "px";

        /*
        **      Anything the margin depends on has to be part of the cache key, or the
        **      cache keeps handing back a margin the element no longer has and every
        **      bake places the box off by the difference.
        */

        if (!object.margin_cached ||
                object.margin_cache_key !== object.css ||
                object.margin_cache_font !== object.font_size ||
                object.margin_cache_zoom !== zoom)
        {
                object.margin_cache = el_margins(object.dom);
                object.shell_cache = typeof el_shell === "function"
                        ? el_shell(object.dom)
                        : {x: 0, y: 0};
                object.margin_cache_key = object.css;
                object.margin_cache_font = object.font_size;
                object.margin_cache_zoom = zoom;
                object.margin_cached = true;
        }

        const   edge = object.margin_cache;

        /*
        **      object.width/height are the border box. style.width only means the
        **      border box under border-box sizing, so take the padding and border
        **      back off when the element is content-box.
        */

        const   shell = object.shell_cache || {x: 0, y: 0};
        const   css = object.css || {};
        const   style = object.dom.style;

        /*
        **      Anything left over after the position is put on a whole pixel, which
        **      the transform below carries instead. Laying an element out on a
        **      fraction is a request the renderer is free to round off, and at a big
        **      zoom it rounds off a whole world pixel at a time; a transform is not
        **      laid out at all, so the fraction survives to the screen.
        */

        const   drift = {x: 0, y: 0};

        const   pinned = function (start, end)
        {
                return (css[end] !== undefined && css[end] !== null &&
                        (css[start] === undefined || css[start] === null));
        };

        const   parent_w = object.parent ? object.parent.width : 0;
        const   parent_h = object.parent ? object.parent.height : 0;

        const   verbatim = zoom === 1 && base_x === 0 && base_y === 0 &&
                !workspace_is_frame(object);

        const   non_px = function (value)
        {
                return (typeof value === "string" && value !== "auto" &&
                        value.slice(-2) !== "px" &&
                        /[a-z%]$/i.test(value));
        };

        const   auto_axis = function (start)
        {
                return (css.auto && css.auto[start]);
        };

        const   emit = function (start, end, size, x_a, x_b, parent_size, m0, m1)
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

        /*
        **      Anything the stylesheet places for itself (a percentage, an auto
        **      axis) is left to the old path. Everything numeric is placed exactly.
        */

        const   loose = (workspace_is_frame(object) && zoom !== 1) ||
                (verbatim && (auto_axis("left") || auto_axis("top") ||
                        non_px(pinned("left", "right") ? css.right : css.left) ||
                        non_px(pinned("top", "bottom") ? css.bottom : css.top) ||
                        non_px(css.width) || non_px(css.height)));

        if (!loose)
                return (workspace_bake_exact(
                        object, index, zoom, ax, ay, x0, y0, x1, y1,
                        base_x, base_y, base_scale || WORKSPACE_UNIT,
                        edge, shell, pinned
                ));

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
                        style.left = workspace_whole(
                                x0 - base_x - edge.left * zoom, drift, "x"
                        ) + "px";
                }
        }

        if (!emit("top", "bottom", "height", y0, y1, parent_h))
        {
                if (pinned("top", "bottom"))
                {
                        style.removeProperty("top");
                        style.bottom =
                                (parent_h * zoom - (y1 - base_y) - edge.bottom * zoom) + "px";
                }
                else
                {
                        style.removeProperty("bottom");
                        style.top = workspace_whole(
                                y0 - base_y - edge.top * zoom, drift, "y"
                        ) + "px";
                }
        }

        style.zIndex = index;

        const   spin = object.rotation
                ? "rotate(" + object.rotation + "deg)"
                : "";

        if (workspace_is_frame(object) && zoom !== 1)
        {
                object.dom.style.width  =
                        Math.max(0, object.width - shell.x) + "px";
                object.dom.style.height =
                        Math.max(0, object.height - shell.y) + "px";
                object.dom.style.transformOrigin = "0 0";

                const   cx = object.width * zoom / 2;
                const   cy = object.height * zoom / 2;

                object.dom.style.transform = object.rotation
                        ? "translate(" + cx + "px, " + cy + "px) " +
                                "rotate(" + object.rotation + "deg) " +
                                "translate(" + (-cx) + "px, " + (-cy) + "px) " +
                                "scale(" + zoom + ")"
                        : "scale(" + zoom + ")";
        }
        else
        {
                if (verbatim && non_px(css.width))
                        object.dom.style.width = css.width;
                else
                        object.dom.style.width =
                                Math.max(0, (x1 - x0) - shell.x * zoom) + "px";

                if (verbatim && non_px(css.height))
                        object.dom.style.height = css.height;
                else
                        object.dom.style.height =
                                Math.max(0, (y1 - y0) - shell.y * zoom) + "px";

                if (workspace_is_frame(object))
                        object.dom.style.transformOrigin = "";

                /*
                **      The leftover fraction rides here, ahead of any rotation, so it is
                **      a plain nudge in the element's own frame.
                */

                const   nudge = (drift.x || drift.y)
                        ? "translate(" + drift.x + "px, " + drift.y + "px)"
                        : "";

                /*
                **      When auto-smooth is active and the element has a fractional-pixel
                **      drift (visible at high zoom / pixel-grid view), animate the nudge
                **      via CSS transition rather than jumping.  This only applies to
                **      elements that actually have a sub-pixel offset; zero-drift elements
                **      get no transition so they never lag behind during layout changes.
                */


                object.dom.style.transform = nudge && spin
                        ? nudge + " " + spin
                        : (nudge || spin);
        }

        if (object.radius_corners)
        {
                const   c = object.radius_corners;
                const   px = function (value)
                {
                        return (workspace_snap_bake((value || 0) * zoom) + "px");
                };

                object.dom.style.borderRadius =
                        px(c.nw) + " " + px(c.ne) + " " + px(c.se) + " " + px(c.sw);
        }
        else if (object.radius !== undefined)
                object.dom.style.borderRadius =
                        workspace_snap_bake(object.radius * zoom) + "px";

        return ({ax: ax, ay: ay, x0: x0, y0: y0});
}

/*
**      Exact placement.
**
**      The renderer lays a box out on whole layout pixels, and under the camera
**      scale one layout pixel is one world pixel, so any fraction in a size is
**      rounded off a whole world pixel at a time. The position already had the
**      same trouble and hands its fraction to the transform; the size does the
**      same here. The css box is written at a whole size and the transform
**      scales it back to the exact one, so the right and bottom edges land where
**      the model says rather than on the nearest pixel.
**
**      A scaled box scales its children with it, so they are laid out in its css
**      space: every length is divided by the parent's scale on the way in and
**      the transform puts it back. Each element's own scale only ever corrects
**      its own rounding, so nothing compounds down the tree.
**
**      Whole-pixel geometry comes out exactly as before: same styles, same
**      transform, no scale.
*/

const   WORKSPACE_UNIT = {x: 1, y: 1};

function
        workspace_fine()
{
        return (workspace.camera.zoom > 1);
}

function
        workspace_clean(value)
{
        return (Math.abs(value) < 1e-9 ? 0 : value);
}

function
        workspace_css_span(visual, rigid)
{
        const   whole = Math.round(visual);

        if (rigid || Math.abs(visual - whole) < 1e-6)
                return (visual);

        return (Math.max(1, whole));
}

/*
**      Frames hold a document of their own, and flow children are laid out by
**      the browser inside the box, so neither can be scaled without stretching
**      what is inside. Those keep a 1:1 css space and the old rounding.
*/

function
        workspace_rigid(object)
{
        if (workspace_is_frame(object))
                return (true);

        for (const child of object.children)
                if (child.flow)
                        return (true);

        return (false);
}

function
        workspace_bake_exact(object, index, zoom, ax, ay, x0, y0, x1, y1,
                base_x, base_y, scale_in, edge, shell, pinned)
{
        const   node = object.dom;
        const   style = node.style;
        const   sx = scale_in.x;
        const   sy = scale_in.y;

        const   parent_w = object.parent ? object.parent.width : 0;
        const   parent_h = object.parent ? object.parent.height : 0;

        /*
        **      Where the border box has to end up, in the parent's true units,
        **      measured from its padding edge, which is what left/top count from.
        */

        const   vx = x0 - base_x;
        const   vy = y0 - base_y;
        const   vw = Math.max(0, x1 - x0);
        const   vh = Math.max(0, y1 - y0);

        /*
        **      Zoomed out, a fraction of a world pixel is less than a screen pixel,
        **      so the element is drawn on whole pixels with no scale or nudge. The
        **      model keeps its exact numbers; only the drawing is coarse.
        */

        const   fine = workspace_fine();
        const   rigid = !fine || workspace_rigid(object);
        const   bw = workspace_css_span(vw, rigid);
        const   bh = workspace_css_span(vh, rigid);
        const   kx = bw === vw || !bw ? 1 : vw / bw;
        const   ky = bh === vh || !bh ? 1 : vh / bh;

        /*
        **      lx/ly are where the layout actually puts the border box, in the
        **      parent's css space. The transform makes up the difference.
        */

        let     lx = 0;
        let     ly = 0;

        if (pinned("left", "right"))
        {
                const   right = Math.round(
                        (parent_w * zoom - (vx + vw)) / sx - edge.right * zoom
                );

                style.removeProperty("left");
                style.right = right + "px";
                lx = parent_w * zoom / sx - right - edge.right * zoom - bw;
        }
        else
        {
                const   left = Math.round(vx / sx - edge.left * zoom);

                style.removeProperty("right");
                style.left = left + "px";
                lx = left + edge.left * zoom;
        }

        if (pinned("top", "bottom"))
        {
                const   bottom = Math.round(
                        (parent_h * zoom - (vy + vh)) / sy - edge.bottom * zoom
                );

                style.removeProperty("top");
                style.bottom = bottom + "px";
                ly = parent_h * zoom / sy - bottom - edge.bottom * zoom - bh;
        }
        else
        {
                const   top = Math.round(vy / sy - edge.top * zoom);

                style.removeProperty("bottom");
                style.top = top + "px";
                ly = top + edge.top * zoom;
        }

        style.zIndex = index;
        style.width = Math.max(0, bw - shell.x * zoom) + "px";
        style.height = Math.max(0, bh - shell.y * zoom) + "px";

        const   tx = fine ? workspace_clean(vx - sx * lx) : 0;
        const   ty = fine ? workspace_clean(vy - sy * ly) : 0;

        const   spin = object.rotation
                ? "rotate(" + object.rotation + "deg)"
                : "";

        const   plain = sx === 1 && sy === 1 && kx === 1 && ky === 1;

        let     transform = "";

        if (plain)
        {
                const   nudge = (tx || ty)
                        ? "translate(" + tx + "px, " + ty + "px)"
                        : "";

                transform = nudge && spin ? nudge + " " + spin : (nudge || spin);

                if (object.bake_origin || workspace_is_frame(object))
                        style.transformOrigin = "";

                object.bake_origin = false;
        }
        else
        {
                /*
                **      Read right to left: size the css box to the true one, turn
                **      it about its true centre, put it in place in the parent's
                **      true units, then step back into the parent's css units.
                */

                const   parts = [];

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

        /*
        **      Radii are written in the css space too, so they are divided by the
        **      scale to come out round, and the same size, once it is applied.
        */

        const   px = function (value, k)
        {
                return (workspace_snap_bake((value || 0) * zoom / k) + "px");
        };

        if (object.radius_corners)
        {
                const   c = object.radius_corners;
                const   row = function (k)
                {
                        return (px(c.nw, k) + " " + px(c.ne, k) + " " +
                                px(c.se, k) + " " + px(c.sw, k));
                };

                style.borderRadius = kx === ky ? row(kx) : row(kx) + " / " + row(ky);
        }
        else if (object.radius !== undefined)
                style.borderRadius = kx === ky
                        ? px(object.radius, kx)
                        : px(object.radius, kx) + " / " + px(object.radius, ky);

        /*
        **      What the element really is, for anything that measures it. The
        **      browser's offsetLeft and friends are whole numbers and know nothing
        **      of the transform, so read through them the fraction is lost again.
        **      el_offset_box() only trusts this while the styles are still the
        **      ones written here.
        */

        node.__bake = {
                key: el_bake_key(style),
                lx: lx, ly: ly, bw: bw, bh: bh,
                left: vx, top: vy, width: vw, height: vh
        };

        object.bake_k = {x: kx, y: ky};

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
                const   object = list[i];

                const   placed = workspace_bake_one(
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
        const   zoom = workspace.baked_zoom;
        const   parent = object.parent;

        let     wx = 0;
        let     wy = 0;
        let     node = parent;

        while (node)
        {
                wx += node.x;
                wy += node.y;
                node = node.parent;
        }

        layout_resolve(
                object,
                parent ? parent.width : 0,
                parent ? parent.height : 0
        );

        if (object.children.length)
                layout_resolve_list(object.children, object.width, object.height);

        const   list = parent ? parent.children : workspace.objects;
        const   index = list.indexOf(object);

        workspace.painting = true;

        /*
        **      Only the direct parent's css space matters here, and the parent is
        **      not being rebaked, so the scale it was last baked with still holds.
        */

        const   scale = parent && parent.type !== "page" && parent.bake_k
                ? parent.bake_k
                : WORKSPACE_UNIT;

        const   placed = workspace_bake_one(
                object, index, zoom, wx, wy,
                workspace_snap_bake(wx * zoom), workspace_snap_bake(wy * zoom),
                scale
        );

        if (placed && object.children.length &&
                !(object.type === "page" && !workspace_page_host(object)))
        {
                if (object.type === "page")
                        workspace_bake_list(object.children, 1, 0, 0, 0, 0);
                else
                        workspace_bake_list(
                                object.children, zoom,
                                placed.ax, placed.ay, placed.x0, placed.y0,
                                placed.k || WORKSPACE_UNIT
                        );
        }

        workspace_drain([object]);

        workspace.painting = false;
}

function
        workspace_bake_objects(objects)
{
        for (const object of objects)
                workspace_bake_subtree(object);

        workspace_update();
}


/*
**      Spacing we wrote ourselves is held in baked units, the same as every other
**      length on the element. When the bake scale moves, the element is relaid
**      out at the new one and those have to come with it: leaving them behind at
**      the old scale puts the element out by the difference, which reads as the
**      object creeping up or down the moment you zoom.
**
**      This runs across the tree before the layout is resolved, since resolving a
**      position adds the margin back on and would otherwise be reading the old
**      scale against the new one.
**
**      Only inline pixel values are touched. Spacing that comes from a stylesheet
**      is either in an em, which follows the font size the bake is already
**      rewriting, or it belongs to a page laid out at its own scale and is
**      nothing to do with this.
*/

const   SPACE_EDGES = [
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
                                const   ratio = zoom / object.space_scale;

                                for (const name of SPACE_EDGES)
                                {
                                        const   text = object.dom.style[name];

                                        if (!text || text.slice(-2) !== "px")
                                                continue ;

                                        const   value = parseFloat(text);

                                        if (!isFinite(value))
                                                continue ;

                                        object.dom.style[name] = (value * ratio) + "px";
                                }

                                object.space_scale = zoom;
                                object.margin_cached = false;
                        }
                }

                /*
                **      A page holds its own scale, so its contents are left alone.
                */

                if (object.children.length && object.type !== "page")
                        workspace_rescale_space(object.children, zoom);
        }
}

function
        workspace_bake(zoom)
{
        /*
        **      Always bake at world-coordinate scale (zoom = 1).  Visual zoom is
        **      driven entirely by the CSS transform on #content via workspace_update,
        **      so there is no need to resize every element on each zoom step.
        **      Smooth animation is handled by a CSS transition on the content
        **      transform rather than by touching every element's geometry.
        */

        zoom = 1;
        workspace.baked_zoom = 1;
        workspace.baked_fine = workspace_fine();

        workspace_rescale_space(workspace.objects, zoom);

        layout_resolve_list(workspace.objects, 0, 0);

        workspace.painting = true;
        workspace_bake_list(workspace.objects, zoom, 0, 0, 0, 0);

        workspace_drain(workspace.objects);

        workspace.painting = false;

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
                function ()
                {
                        workspace.bake_timer = null;
                        workspace_bake();
                        workspace_raster_refresh();
                },
                workspace.bake_delay
        );
}


/*
**      The content layer keeps whatever resolution it was last drawn at. Once a
**      zoom settles it is let go of for a frame so it is drawn again at the zoom
**      on screen: always with auto smoothing, and on the way out without it, so
**      nothing is left drawn at a deep zoom after zooming back out.
*/

function
        workspace_raster_refresh()
{
        const   zoom = workspace.camera.zoom;
        const   last = workspace.raster_zoom || 1;

        workspace.raster_peak = Math.max(workspace.raster_peak || 1, zoom);

        const   due = SETTINGS.smooth_on_zoom
                ? Math.abs(Math.log(zoom / last)) > 0.05
                : zoom < workspace.raster_peak * 0.9;

        if (!due)
                return ;

        workspace.raster_zoom = zoom;
        workspace.raster_peak = zoom;

        const   content = workspace.content;

        content.style.willChange = "auto";

        requestAnimationFrame(function ()
        {
                requestAnimationFrame(function ()
                {
                        content.style.willChange = "";
                });
        });
}


function
        workspace_bounds()
{
        let     min_x =  Infinity;
        let     min_y =  Infinity;
        let     max_x = -Infinity;
        let     max_y = -Infinity;
        let     found = false;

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
        const   view_w = workspace.viewport.clientWidth;
        const   view_h = workspace.viewport.clientHeight;

        if (view_w <= 0 || view_h <= 0)
        {
                requestAnimationFrame(workspace_fit);
                return ;
        }

        const   bounds = workspace_bounds();

        if (bounds === null)
        {
                workspace.camera.x    = -view_w / 2;
                workspace.camera.y    = -view_h / 2;

                workspace_zoom_set(1);

                workspace_bake(workspace.camera.zoom);
                return ;
        }

        const   world_w = bounds.max_x - bounds.min_x;
        const   world_h = bounds.max_y - bounds.min_y;
        const   avail_w = Math.max(1, view_w - SETTINGS.fit_padding * 2);
        const   avail_h = Math.max(1, view_h - SETTINGS.fit_padding * 2);
        const   zoom_w = world_w > 0 ? avail_w / world_w : Infinity;
        const   zoom_h = world_h > 0 ? avail_h / world_h : Infinity;

        let     zoom = Math.min(zoom_w, zoom_h);

        if (!isFinite(zoom))
                zoom = 1;

        zoom = Math.min(zoom, SETTINGS.fit_zoom_max);
        zoom = workspace_zoom_set(zoom);

        const   center_x = (bounds.min_x + bounds.max_x) / 2;
        const   center_y = (bounds.min_y + bounds.max_y) / 2;

        workspace.camera.x = center_x - (view_w / 2) / zoom;
        workspace.camera.y = center_y - (view_h / 2) / zoom;

        workspace_bake(workspace.camera.zoom);
}


function
        workspace_wheel_delta(event)
{
        let     scale = 1;

        if (event.deltaMode === 1)
                scale = 16;
        else if (event.deltaMode === 2)
                scale = workspace.viewport.clientHeight;

        return ({x: event.deltaX * scale, y: event.deltaY * scale});
}

function
        workspace_screen_to_world(client_x, client_y)
{
        const   rect = workspace.viewport.getBoundingClientRect();

        return ({
                x: workspace.camera.x + (client_x - rect.left) / workspace.camera.zoom,
                y: workspace.camera.y + (client_y - rect.top)  / workspace.camera.zoom
        });
}

function
        workspace_world_to_screen(world_x, world_y)
{
        const   zoom = workspace.camera.zoom;
        const   baked = workspace.baked_zoom || zoom;
        const   scale = zoom / baked;

        return ({
                x: workspace_snap(-workspace.camera.x * zoom) +
                        workspace_snap_bake(world_x * baked) * scale,
                y: workspace_snap(-workspace.camera.y * zoom) +
                        workspace_snap_bake(world_y * baked) * scale
        });
}

function
        workspace_visible_bounds(margin)
{
        const   rect = workspace.viewport.getBoundingClientRect();
        const   a = workspace_screen_to_world(rect.left, rect.top);
        const   b = workspace_screen_to_world(
                rect.left + rect.width, rect.top + rect.height
        );
        const   pad = (margin || 0) / workspace.camera.zoom;

        return ({
                min_x: a.x - pad, min_y: a.y - pad,
                max_x: b.x + pad, max_y: b.y + pad
        });
}


/*
**      Wheel zoom runs to a goal rather than landing on it. Each notch moves the
**      goal and a frame loop closes whatever is left of the distance by a fixed
**      fraction, which reads as an ease out: quick at first, settling at the end.
**      The world point under the pointer is held still throughout, so the view
**      still zooms where you are pointing.
*/

/*
**      Wheel scrolling runs to a goal the same way the zoom does: each notch adds
**      to where the view is headed and a frame loop closes what is left of the
**      distance by a fixed fraction, which reads as an ease out. Dragging the
**      view by hand is untouched, since a hand already has its own easing.
*/

function
        workspace_pan_glide(dx, dy)
{
        const   speed = workspace.scroll_speed / workspace.camera.zoom;

        const   held = workspace.pan_goal &&
                workspace.pan_goal.at + SETTINGS.pan_glide_hold > Date.now();

        const   from = held
                ? workspace.pan_goal
                : {x: workspace.camera.x, y: workspace.camera.y};

        workspace.pan_goal = {
                x: from.x + dx * speed,
                y: from.y + dy * speed,
                at: Date.now()
        };

        if (workspace.pan_glide)
                return ;

        const   step = function ()
        {
                const   aim = workspace.pan_goal;

                if (!aim)
                {
                        workspace.pan_glide = 0;
                        return ;
                }

                const   gx = aim.x - workspace.camera.x;
                const   gy = aim.y - workspace.camera.y;

                const   zoom = workspace.camera.zoom;

                /*
                **      Settled once what is left would not move the view by a whole
                **      device pixel.
                */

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

                workspace_interact(true);
                workspace_update();

                workspace.pan_glide = requestAnimationFrame(step);
        };

        workspace.pan_glide = requestAnimationFrame(step);
}

function
        workspace_zoom_glide(client_x, client_y, factor)
{
        /*
        **      A zoom takes the view over; any scroll still running would only fight
        **      it for the camera.
        */

        workspace.pan_goal = null;

        const   rect = workspace.viewport.getBoundingClientRect();

        const   goal = workspace.zoom_goal &&
                workspace.zoom_goal.at + SETTINGS.zoom_glide_hold > Date.now()
                ? workspace.zoom_goal.zoom
                : workspace.camera.zoom;

        workspace.zoom_goal = {
                zoom: workspace_zoom_clamp(goal * factor),
                x: client_x - rect.left,
                y: client_y - rect.top,
                world: workspace_screen_to_world(client_x, client_y),
                at: Date.now()
        };

        if (workspace.zoom_glide)
                return ;

        const   step = function ()
        {
                const   aim = workspace.zoom_goal;

                if (!aim)
                {
                        workspace.zoom_glide = 0;
                        return ;
                }

                const   gap = Math.log(aim.zoom / workspace.camera.zoom);

                /*
                **      Close on the goal in log space, so the same fraction of the way is
                **      covered whichever direction the wheel went.
                */

                const   next = Math.abs(gap) < 0.0005
                        ? aim.zoom
                        : workspace.camera.zoom * Math.exp(gap * SETTINGS.zoom_glide);

                workspace_zoom_set(next);

                workspace.camera.x = aim.world.x - aim.x / workspace.camera.zoom;
                workspace.camera.y = aim.world.y - aim.y / workspace.camera.zoom;

                workspace_interact(true);
                workspace_update();

                if (workspace.camera.zoom === aim.zoom)
                {
                        workspace.zoom_glide = 0;
                        workspace.zoom_goal = null;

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
        const   rect = workspace.viewport.getBoundingClientRect();
        const   mouse_x = client_x - rect.left;
        const   mouse_y = client_y - rect.top;

        const   world = workspace_screen_to_world(client_x, client_y);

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

        /*
        **      A hand on the view wins outright over anything still gliding.
        */

        workspace.pan_goal = null;
        workspace.zoom_goal = null;

        event.preventDefault();

        workspace.is_panning     = true;
        workspace.pan_pointer_id = event.pointerId;

        workspace.pan_start_x = event.clientX;
        workspace.pan_start_y = event.clientY;

        workspace.camera_start_x = workspace.camera.x;
        workspace.camera_start_y = workspace.camera.y;

        workspace.viewport.style.cursor = "";
        workspace.viewport.classList.add("is_panning");

        if (workspace.viewport.setPointerCapture)
                workspace.viewport.setPointerCapture(event.pointerId);
}


function
        workspace_pan_move(event)
{
        if (!workspace.is_panning)
                return ;

        const   dx = event.clientX - workspace.pan_start_x;
        const   dy = event.clientY - workspace.pan_start_y;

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

        workspace.viewport.classList.remove("is_panning");

        if (workspace.viewport.releasePointerCapture &&
                workspace.pan_pointer_id !== null &&
                workspace.viewport.hasPointerCapture(workspace.pan_pointer_id))
                workspace.viewport.releasePointerCapture(workspace.pan_pointer_id);

        workspace.pan_pointer_id = null;
}


workspace.viewport.addEventListener("pointerdown",   workspace_pan_start);
workspace.viewport.addEventListener("pointermove",   workspace_pan_move);
workspace.viewport.addEventListener("pointerup",     workspace_pan_end);
workspace.viewport.addEventListener("pointercancel", workspace_pan_end);

workspace.viewport.addEventListener(
        "auxclick",
        function (event)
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

        const   delta = workspace_wheel_delta(event);

        if (event.ctrlKey || event.metaKey)
        {
                workspace_zoom_glide(
                        event.clientX,
                        event.clientY,
                        Math.exp(-delta.y * SETTINGS.zoom_speed)
                );
                return ;
        }

        let     dx = delta.x;
        let     dy = delta.y;

        if (event.shiftKey && dx === 0)
        {
                dx = dy;
                dy = 0;
        }

        if (typeof editor_scroll_at === "function" &&
                editor_scroll_at(event.clientX, event.clientY, dx, dy))
                return ;

        workspace_pan_glide(dx, dy);
}


workspace.viewport.addEventListener("wheel", workspace_wheel, {passive: false});


function
        workspace_pixels_update(zoom, tx, ty)
{
        const   cell = zoom;
        const   min  = SETTINGS.pixel_grid_min_cell;

        if (!SETTINGS.pixel_grid)
        {
                workspace.pixels.style.display = "none";
                return ;
        }

        /*
        **      Left in the page and faded rather than dropped, so it comes and goes
        **      at the cell limit without a step. The alpha ramp below has already
        **      taken it to nothing by the time this bites, so nothing jumps.
        */

        workspace.pixels.style.display = "block";
        workspace.pixels.style.opacity = cell < min ? "0" : "1";

        if (cell < min)
                return ;

        const   ramp  = Math.min(1, (cell - min) / min);
        const   line  = 1 / workspace.dpr;
        const   color = "rgba(" + SETTINGS.pixel_grid_color + ", " +
                (SETTINGS.pixel_grid_alpha * ramp).toFixed(3) + ")";

        const   image =
                "linear-gradient(to right, " + color + " 0px, " + color + " " +
                        line + "px, transparent " + line + "px), " +
                "linear-gradient(to bottom, " + color + " 0px, " + color + " " +
                        line + "px, transparent " + line + "px)";

        if (image !== workspace.pixels_image)
        {
                workspace.pixels.style.backgroundImage = image;
                workspace.pixels_image = image;
        }

        workspace.pixels.style.backgroundSize = cell + "px " + cell + "px";
        workspace.pixels.style.backgroundPosition =
                (tx % cell) + "px " + (ty % cell) + "px";
}


function
        workspace_available_objects()
{
        const   bounds = workspace_visible_bounds(0);
        const   out = [];

        const   collect = function (list, region)
        {
                const   parent = list.length ? list[0].parent : null;
                const   candidates = typeof spatial_query === "function"
                        ? spatial_query(
                                parent, region.min_x, region.min_y,
                                region.max_x, region.max_y
                        )
                        : list;

                for (const object of candidates)
                {
                        if (list.indexOf(object) < 0)
                                continue ;

                        const   box = object.spatial_box;

                        if (!box)
                                continue ;

                        if (box.max_x < region.min_x || box.min_x > region.max_x ||
                                box.max_y < region.min_y || box.min_y > region.max_y)
                                continue ;

                        out.push(object);

                        if (!object.children || !object.children.length)
                                continue ;

                        if (object.type === "page")
                                collect(object.children, {
                                        min_x: region.min_x - box.min_x,
                                        min_y: region.min_y - box.min_y,
                                        max_x: region.max_x - box.min_x,
                                        max_y: region.max_y - box.min_y
                                });
                        else
                                collect(object.children, region);
                }
        };

        collect(workspace.objects, bounds);

        return (out);
}

function
        workspace_update()
{
        if (workspace.baked_fine !== undefined && !workspace.painting &&
                workspace_fine() !== workspace.baked_fine)
        {
                workspace_bake();
                return ;
        }

        const   zoom = workspace.camera.zoom;
        const   step = workspace_grid_step(zoom, 12);
        const   grid_size = step * zoom;
        const   scale = zoom / workspace.baked_zoom;
        const   tx = workspace_snap(-workspace.camera.x * zoom);
        const   ty = workspace_snap(-workspace.camera.y * zoom);

        workspace.dom.style.backgroundSize     = grid_size + "px " + grid_size + "px";
        workspace.dom.style.backgroundPosition =
                (tx % grid_size) + "px " + (ty % grid_size) + "px";
        workspace.content.style.transform =
                "translate(" + tx + "px, " + ty + "px) scale(" + scale + ")";

        workspace_pixels_update(zoom, tx, ty);

        if (typeof available_objects !== "undefined")
        {
                const   found = workspace_available_objects();

                available_objects.length = 0;

                for (const object of found)
                        available_objects.push(object);
        }

        if (typeof editor_notify === "function")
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
                        function () { workspace_interact(false); },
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
        workspace.viewport.style.cursor = "";

        if (active)
                workspace.viewport.classList.add("is_space");
        else
                workspace.viewport.classList.remove("is_space");
}


function
        workspace_space_busy()
{
        if (typeof editor === "undefined")
                return (false);

        return (!!editor.editing_text || editor.mode !== "idle" ||
                editor.pointer_id !== null);
}

function
        workspace_space_sync()
{
        workspace_space_apply(workspace.space_held && !workspace_space_busy());
}


function
        workspace_space_down(event)
{
        if (event.code !== "Space")
                return ;

        if (typeof editor !== "undefined" && editor.editing_text)
                return ;

        event.preventDefault();

        workspace.space_held = true;

        workspace_space_sync();

        /*
        **      Lands on the edit already under the pointer, so letting go of the
        **      whole-pixel grain shows up without having to jog the mouse first.
        */

        if (typeof editor_replay_pointer === "function")
                editor_replay_pointer();
}


function
        workspace_space_up(event)
{
        if (event.code !== "Space")
                return ;

        workspace.space_held = false;

        workspace_space_apply(false);

        if (typeof editor_replay_pointer === "function")
                editor_replay_pointer();
}


window.addEventListener("keydown", workspace_space_down);
window.addEventListener("keyup", workspace_space_up);
window.addEventListener("blur", function ()
{
        workspace.space_held = false;
        workspace_space_apply(false);
});

window.addEventListener("resize", workspace_update);

workspace_dpr_watch();
