// La demande est passée telle quelle : l'addon voit l'adresse courte et fabrique ses liens avec elle.
export default { fetch: (request, env) => env.ADDON.fetch(request) };
