
const	http = require("http");
const	path = require("path");
const	fs = require("fs");
const	url_module = require("url");


const	PORT = process.env.PORT || 8080;
const	HOST = process.env.HOST || "127.0.0.1";
const	ROOT = path.join(__dirname, "frontend");

const	TYPES = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".mp4": "video/mp4",
	".webm": "video/webm"
};

const	AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
	"AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";


function
	send(response, status, type, body)
{
	response.writeHead(status, {
		"Content-Type": type,
		"Access-Control-Allow-Origin": "*",
		"Cache-Control": "no-store"
	});

	response.end(body);
}


function
	serve_static(request, response, pathname)
{
	if (pathname === "/" || pathname === "")
		pathname = "/index.html";

	const	target = path.join(ROOT, path.normalize(pathname));

	/*
	**	path.normalize collapses "..", so anything that still escapes
	**	ROOT after normalising was a traversal attempt.
	*/
	if (target.indexOf(ROOT) !== 0)
		return (send(response, 403, "text/plain", "forbidden"));

	fs.readFile(target, function (error, data)
	{
		if (error)
			return (send(response, 404, "text/plain", "not found"));

		const	type = TYPES[path.extname(target).toLowerCase()] ||
			"application/octet-stream";

		send(response, 200, type, data);
	});
}


function
	absolute(reference, base)
{
	try
	{
		return (new URL(reference, base).href);
	}
	catch (error)
	{
		return (null);
	}
}


/*
**	Must return an ABSOLUTE url pointing back at this server. The
**	document also carries a <base href> aimed at the remote site, so a
**	root-relative "/asset?..." would resolve against the remote host
**	and 404. The base still covers anything the rewriter misses.
*/
function
	proxied(reference, base, origin)
{
	const	full = absolute(reference, base);

	if (!full || full.indexOf("data:") === 0 || full.indexOf("blob:") === 0)
		return (reference);

	return (origin + "/asset?url=" + encodeURIComponent(full));
}


function
	rewrite_css(text, base, origin)
{
	return (text.replace(
		/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
		function (whole, quote, reference)
		{
			return ("url(" + quote +
				proxied(reference, base, origin) + quote + ")");
		}
	));
}


function
	rewrite_html(text, base, origin)
{
	/*
	**	Subresource integrity hashes will never match once assets come
	**	back through the proxy, and a meta CSP would block them.
	*/
	text = text.replace(/\sintegrity=(["'])[^"']*\1/gi, "");
	text = text.replace(/\scrossorigin(=(["'])[^"']*\2)?/gi, "");
	text = text.replace(
		/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, ""
	);

	text = text.replace(
		/(<link\b[^>]*?\shref=)(["'])([^"']+)\2/gi,
		function (whole, head, quote, reference)
		{
			return (head + quote + proxied(reference, base, origin) + quote);
		}
	);

	text = text.replace(
		/(<(?:script|img|source|video|audio|iframe)\b[^>]*?\ssrc=)(["'])([^"']+)\2/gi,
		function (whole, head, quote, reference)
		{
			return (head + quote + proxied(reference, base, origin) + quote);
		}
	);

	text = text.replace(
		/(\ssrcset=)(["'])([^"']+)\2/gi,
		function (whole, head, quote, list)
		{
			const	parts = list.split(",").map(function (entry)
			{
				const	bits = entry.trim().split(/\s+/);

				bits[0] = proxied(bits[0], base, origin);

				return (bits.join(" "));
			});

			return (head + quote + parts.join(", ") + quote);
		}
	);

	/*
	**	<style> blocks and inline style attributes carry url() too,
	**	and the tag rewrites above never touch them.
	*/
	text = text.replace(
		/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
		function (whole, open, body, close)
		{
			return (open + rewrite_css(body, base, origin) + close);
		}
	);

	text = text.replace(
		/\sstyle=(["'])([^"']*url\([^"']*)\1/gi,
		function (whole, quote, body)
		{
			return (" style=" + quote +
				rewrite_css(body, base, origin) + quote);
		}
	);

	const	tag = '<base href="' + base + '">';

	if (/<head[^>]*>/i.test(text))
		return (text.replace(/<head([^>]*)>/i, "<head$1>" + tag));

	return (tag + text);
}


async function
	fetch_remote(target)
{
	return (await fetch(target, {
		redirect: "follow",
		headers: {
			"User-Agent": AGENT,
			"Accept": "*/*",
			"Accept-Language": "en-US,en;q=0.9"
		}
	}));
}


async function
	serve_proxy(request, response, query)
{
	const	target = query.url;

	if (!target)
		return (send(response, 400, "text/plain", "missing url"));

	try
	{
		const	remote = await fetch_remote(target);
		const	text = await remote.text();

		const	origin = "http://" + (request.headers.host || "localhost:" + PORT);

		send(response, 200, "text/html; charset=utf-8",
			rewrite_html(text, remote.url || target, origin));
	}
	catch (error)
	{
		send(response, 502, "text/plain", "proxy failed: " + error.message);
	}
}


async function
	serve_asset(request, response, query)
{
	const	target = query.url;

	if (!target)
		return (send(response, 400, "text/plain", "missing url"));

	try
	{
		const	remote = await fetch_remote(target);
		const	type = remote.headers.get("content-type") ||
			"application/octet-stream";

		if (type.indexOf("text/css") >= 0)
		{
			const	text = await remote.text();
			const	origin = "http://" +
				(request.headers.host || "localhost:" + PORT);

			return (send(response, 200, type,
				rewrite_css(text, remote.url || target, origin)));
		}

		const	buffer = Buffer.from(await remote.arrayBuffer());

		send(response, 200, type, buffer);
	}
	catch (error)
	{
		send(response, 502, "text/plain", "asset failed: " + error.message);
	}
}


const	server = http.createServer(function (request, response)
{
	const	parsed = url_module.parse(request.url, true);

	if (parsed.pathname === "/proxy")
		return (serve_proxy(request, response, parsed.query));

	if (parsed.pathname === "/asset")
		return (serve_asset(request, response, parsed.query));

	serve_static(request, response, parsed.pathname);
});


server.listen(PORT, HOST, function ()
{
	console.log("editor   http://localhost:" + PORT + "/");
	console.log("serving  " + ROOT);
});
