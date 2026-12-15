// The dashboard (لوحة القيادة) used to live at «/», where the middleware redirects every
// visitor to /lookup — so its cards were never on screen. The page itself is unchanged;
// this route is what makes it reachable. «/» keeps going to the search page.
export { default } from '../page';
