# My Jersey Production Studio

Production Studio occupies `/production-studio/` inside My Jersey Ecosystem. It displays the supplied stadium design, the real Input, Production and Export states, and owner-scoped jobs. The Cloudflare Worker uses `/api/studio/` for the UI contract.

The Workflow generates two 1,408 × 1,984 artwork images, locks the masters and obtains the vector reconstruction and Ghostscript proof using OpenAI Hosted Shell. The Worker audits each returned EPS, checks the 10 MB limit and publishes the previews, separate EPS files and Master ZIP only after successful preflight.

The Production stage identifies the main graphics on each locked master and traces every feature as one group. The Front and Back EPS downloads contain an unlocked named layer per group, with native CMYK paths inside. Use **File → Open** in desktop Illustrator and select a group in the Layers panel. The same EPS files are included in the Master ZIP.

The Master ZIP also contains a layered SVG for each panel. Inkscape opens these SVGs directly with the named layers, selectable feature groups and individual paths intact. The files use the same geometry and paint order as the EPS with sRGB soft-proof colors. Use the CMYK EPS for print production.

## Connect production

Use the original `My_Jersey_Studio_Setup.zip` and the Cloudflare account for `myjerseyecosystem`. Create a D1 database named `my-jersey-jobs` and a private R2 bucket for job artifacts. Configure Cloudflare Access for the Studio API under the ecosystem hostname and use the Access team's domain and application audience.

From the root of the ecosystem repository:

```bash
python3 scripts/prepare-production-studio.py My_Jersey_Studio_Setup.zip \
  --database-id YOUR_D1_ID --bucket YOUR_R2_BUCKET \
  --access-team-domain YOUR_TEAM.cloudflareaccess.com --access-aud YOUR_ACCESS_AUDIENCE
npm --prefix production-studio ci
npm --prefix production-studio run build
node scripts/build-cloudflare.mjs
npx wrangler d1 migrations apply DB --config wrangler.studio.jsonc --remote
npx wrangler secret put STUDIO_ARTWORK_PROMPT --config wrangler.studio.jsonc < production-studio/.runtime/approved-prompt.gz.b64
npx wrangler secret put OPENAI_API_KEY --config wrangler.studio.jsonc
npx wrangler deploy --config wrangler.studio.jsonc
```

The preparation command verifies the approved runtime, packages the tracing code from this checkout with its existing dependencies, and prepares the original artwork prompt for the Worker secret. Rerun preparation after updating the tracing code so the deployed Worker and hosted runtime use the same pipeline. Keep the generated runtime folder and account configuration out of Git.

The job needs access to OpenAI Images, Responses and Hosted Shell. Its Standard and Fast settings request the corresponding processing tier. Each output report records measured vector geometry and print preflight. Direct Illustrator import and printer-specific approval are separate checks.
