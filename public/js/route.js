// Hash routing, kept pure so it can be tested without a browser. The app's pages live at '#/overview', '#/live' and so on.
/** Read a location hash into a page name. Anything that is not a known page falls back to 'overview' with `valid: false` (an empty hash is not an error). */
export function parseRoute(hash, views) {
  const raw = String(hash || '').replace(/^#\/?/, '').split(/[?#]/)[0].replace(/\/+$/, '');
  const view = raw.toLowerCase();
  if (views.includes(view)) return { view, valid: true, raw };
  return { view: 'overview', valid: !raw, raw };
}
export const routeHash = view => '#/' + view;
