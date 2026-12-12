# Seller app (first version)

Sellers sign in with Google, create a shop, add products and share a link. Buyers order without signing in.
Runs on Cloudflare Workers with a D1 database.

## Set up from an iPad
1. In Cloudflare: Workers & Pages, Create, import this GitHub repository. Name it `seller-app`, leave the build command empty, deploy command `npx wrangler deploy`.
2. In Google Cloud Console: create an OAuth client ID of type "Web application". Add your app's address (for example `https://seller-app.yourname.workers.dev`) under Authorized JavaScript origins.
3. In Cloudflare: the seller-app Worker, Settings, Variables and Secrets, add `GOOGLE_CLIENT_ID` with that client ID.

## Not built yet
Product photos, the 149 rupee subscription and free trial, admin screen, terms and privacy pages.

## Test
`npm test` (Node 22 or later).
