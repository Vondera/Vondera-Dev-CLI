# Instructions for AI assistants working on this theme

This folder is a **Vondera** Liquid theme ({{THEME_NAME}}). It looks like a Shopify Online Store 2.0 theme, and
most Shopify knowledge applies, but it renders on **Vondera's own Liquid engine**, not Shopify. Read this whole file
before you change anything, and follow it over what you know about Shopify.

## Ground rules

1. **Verify every change with `vondera theme check`** (run it in this folder). It is the same check Vondera's
   reviewers and the upload use. Errors block an upload. A warning such as `filter "x" isn't supported yet` means
   that filter outputs its input unchanged on Vondera: don't use it.
2. **Never run `vondera theme push`, `vondera theme submit` or `vondera theme pull --yes` unless the developer
   asks.** Push uploads a version, submit sends it to review, and pull overwrites local files. `theme check` and
   `theme dev` are safe: dev only updates a private development copy on the developer's Test Flight store.
3. **Keep the theme source inside the seven folders** `layout/ templates/ sections/ snippets/ assets/ config/
   locales/`. Nothing else is uploaded. File names use only letters, digits, `.`, `_` and `-`. Outside `assets/`
   only `.liquid` and `.json` files are allowed; `assets/` takes `.liquid .css .js .json .map .svg .png .jpg .jpeg
   .gif .webp .avif .ico .woff .woff2 .ttf .otf .eot`.
4. **Don't break the required files**: `layout/theme.liquid`, `templates/index.json`, `templates/product.json`,
   `config/settings_schema.json`, `locales/en.default.json`.
5. **Don't edit `vondera.theme.json`'s `theme_id` or `listing_pushed`** unless asked. `listing_pushed` is written
   by the CLI.
6. **Don't copy code, images or fonts from other themes** (Shopify's Dawn, paid themes, anything else). Reviewers
   reject copies. Write it yourself or use assets the developer has a licence for.

## Liquid on Vondera

- Tags: the standard Liquid tags plus `form`, `paginate`, `style`, `section`, `sections`, `render`, `layout`,
  `schema`, `stylesheet`, `javascript`. Use `render`, not the deprecated `include`. Any other tag fails the check.
- Globals available everywhere, including inside `{% render %}`: `settings shop routes request localization cart
  customer linklists collections all_products pages blogs articles template theme content_for_header
  content_for_layout canonical_url page_title page_description handle current_page`.
- Supported Shopify filters: `asset_url image_url image_tag img_url file_img_url stylesheet_tag script_tag link_to
  link_to_vendor within handle handleize money money_with_currency money_without_currency
  money_without_trailing_zeros t time_tag color_darken color_lighten color_modify color_to_hex color_to_rgb
  font_face font_modify format_address format_code default_errors payment_button payment_terms
  payment_type_svg_tag placeholder_svg_tag model_viewer_tag url_param_escape customer_logout_link
  customer_register_link`, plus every standard Liquid filter.
- **Not supported yet** (they output their input unchanged): `pluralize highlight sort_by img_tag product_img_url
  collection_img_url article_img_url video_tag media_tag external_video_tag metafield_tag structured_data
  weight_with_unit font_url color_mix color_saturate color_desaturate color_contrast hex_to_rgba md5 sha1
  hmac_sha1 link_to_tag url_for_type url_for_vendor default_pagination inline_asset_content`.
- No Sass: `.scss.liquid` files are refused. Write plain CSS (custom properties are fine).
- **Always link through `routes`** (`routes.cart_url`, `routes.account_url`, `routes.search_url`, …), never
  hard-coded paths. Accounts are Vondera's own pages (`/profile`, `/signin`, `/signup`). Checkout is Vondera's and
  can't be themed.
- **Variant ids are opaque strings, not numbers.** Pass them through exactly as received; never `| plus: 0` them or
  parse them as integers in JavaScript.
- Collection sorting supports only `manual`, `best-selling`, `created-descending`, `price-ascending`,
  `price-descending`.
- Fonts: `font_picker` settings use Vondera's font handles, `<family>_<n|i><weight/100>`, for example `cairo_n4`,
  `poppins_n7`, `inter_n4`, `playfair_display_n7`, `almarai_n4`. Those load automatically. Shopify handles such as
  `futura_n4` don't exist here and fall back to the stack's fallback fonts. Arabic-friendly families: Cairo,
  Almarai, Changa, El Messiri, Noto Sans, Lateef, Scheherazade New.

## Sections and settings

- Every section has one `{% schema %}` with valid JSON in Shopify's shape: `name`, `settings`, `blocks`,
  `presets`. Every setting needs a `type` and (except `header`/`paragraph`) a unique `id`; every block a `type`.
- Every section a JSON template or section group places must exist in `sections/`, and `order` may only list ids
  that are in `sections`.
- Use `{% stylesheet %}` / `{% javascript %}` in sections, or assets, for CSS and JS.
- Merchants edit text in the theme editor, so put user-facing text in settings or in `locales/` with the `t` filter.
  **Add every new locale key to both `locales/en.default.json` and `locales/ar.json`.**
- Settings must have sensible defaults, so a new store with no products, collections or images still looks
  finished. Guard against blanks (`{% if section.settings.image != blank %}`) and show placeholders.

## Right-to-left (Arabic) stores

Many Vondera stores are Arabic. `layout/theme.liquid` sets `<html dir>` from `localization.language.iso_code`;
keep it. In CSS use logical properties (`margin-inline-start`, `padding-inline`, `inset-inline-end`,
`border-inline-start`, `text-align: start`) instead of `left`/`right`, so layouts mirror without extra CSS. Flip
directional icons (arrows, chevrons) with `[dir="rtl"]` where needed.

## JavaScript and the cart

- Theme JS can use the Shopify Ajax cart on the same session: `GET /cart.js`, `POST /cart/add.js`
  (`{ items: [{ id, quantity }] }`), `POST /cart/change.js`, `POST /cart/update.js`, `POST /cart/clear.js`.
  Build URLs from `routes` (the starter exposes them as `window.vdTheme.routes`).
- Cart endpoints don't return bundled sections: after a change, fetch the sections you need with `?sections=`
  (Section Rendering, `?section_id=` for one).
- Predictive search: `routes.predictive_search_url` (products only). Recommendations:
  `routes.product_recommendations_url`.
- Vanilla JS, no build step. Load scripts with `defer`; no render-blocking scripts in `<head>`.

## Quality bar (what reviewers check)

- No `theme check` errors; warnings fixed or explained.
- English and Arabic, phone and desktop, empty store and full store.
- No scripts, styles or fonts from other hosts unless essential, and never tracking or ads. A script from another
  host is a review warning that needs a reason.
- `loading="lazy"` on images below the fold, `width`/`height` (or `image_url` with a width) to avoid layout shift,
  meaningful `alt` text.
- Accessible: keyboard navigation, visible focus, labels on form fields, enough contrast.
- Limits: 256 KB per Liquid/JSON file, 5 MB per asset, 1,000 files, 50 MB in all.

## When you're done

Run `vondera theme check` and report its result. If the developer runs `vondera theme dev`, tell them which pages to
look at in the preview (in both English and Arabic). Don't push or submit.
