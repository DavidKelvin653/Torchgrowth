/** Phones share into the installed app, where public/sw.js keeps the content on the phone. Without it the content is dropped here unread, and the page asks to paste it. */
const go = () => new Response(null, { status: 303, headers: { location: "/share", "cache-control": "no-store" } });
export const POST = go;
export const GET = go;
