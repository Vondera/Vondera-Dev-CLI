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
  font_face font_modify font_url format_address format_code default_errors payment_button payment_terms
  payment_type_svg_tag placeholder_svg_tag model_viewer_tag video_tag media_tag structured_data json url_param_escape
  customer_logout_link customer_register_link`, plus every standard Liquid filter.
- **Not supported yet** (they output their input unchanged): `pluralize highlight sort_by img_tag product_img_url
  collection_img_url article_img_url external_video_tag metafield_tag weight_with_unit color_mix
  color_saturate color_desaturate color_contrast hex_to_rgba md5 sha1 hmac_sha1 link_to_tag link_to_type
  url_for_type url_for_vendor default_pagination inline_asset_content camelize avatar login_button preload_tag
  highlight_active_tag item_count_for_variant line_items_for`.
- No Sass: `.scss.liquid` files are refused. Write plain CSS (custom properties are fine).
- **Always link through `routes`** (`routes.cart_url`, `routes.account_url`, `routes.account_login_url`,
  `routes.account_logout_url`, `routes.search_url`, …), never hard-coded paths. Account pages are the theme's when
  it ships `templates/customers/*` (see "Customer accounts"), else Vondera's own. Checkout and the order page are
  Vondera's and can't be themed.
- **Print every price with the money filters** (`money`, `money_with_currency`, …). They print
  `450.00 EGP`; Vondera's currency picker converts prices written that way, and only those.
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
- 3D models: a product with a `.glb` model has one more `product.media` entry after its photos, `media_type`
  `"model"`, whose `preview_image` is the first photo. Render it with `model_viewer_tag` or `media_tag` (arguments
  become `<model-viewer>` attributes: `auto_rotate: true`, `camera_controls: false`). The `model` setting type
  holds a model link. Vondera loads the viewer script on pages that show a model; don't add your own, and leave
  models out of HTML fetched later (quick view, section rendering), which doesn't get it.

## What Vondera adds to your pages (don't rebuild it)

The engine adds these itself, from the merchant's settings. Style them from your CSS; don't copy their markup.

- **SEO**: `page_title`, `page_description`, `canonical_url` and `page_image` carry the merchant's SEO. If your
  `<head>` prints no `og:` tags and no JSON-LD, the engine adds share tags (Open Graph, Twitter) and a product's
  JSON-LD; print your own (`{{ product | structured_data }}` in a `<script type="application/ld+json">`) and it
  steps back.
- **Product page**, around the main product's `{% form 'product' %}` (keep that form in the product template's
  main section, with its add-to-cart button):
  - inside the form: quantity offers (`.vd-offers`), kit pickers (`.vd-kit`) and personalization fields
    (`.vd-personalize`). They are line properties (`properties[_vd…]`), so **add to cart by posting the whole
    form** (`new FormData(form)` to `/cart/add.js`); a JSON body of `{ id, quantity }` drops them. Picked files
    are sent along by Vondera.
  - right after the form: the wishlist heart (`.vd-wishlist`) and "notify me" for sold-out variants
    (`.vd-stock-alert`).
  - after the main product section: reviews (`.vd-reviews`), with sorting and photo uploads.
- **Currency picker** (`.vd-currency-picker` with a `<select class="vd-currency">`), at the end of your footer
  when the store sells in several currencies. Display only: the cart and checkout charge the store's currency.
- **Language**: render Shopify's `{% form 'localization' %}` with a `language_code` select (the starter's
  `snippets/language-switcher.liquid`). Vondera switches the language on submit, including `form.submit()`.
- **Pixels and conversion events** (PageView, ViewContent, AddToCart): nothing to add.

## Forms

Vondera handles these `{% form %}` types in the browser; render them as on Shopify.

| Form | Fields | After it posts |
| --- | --- | --- |
| `product` | `id`, `quantity`, any `properties[Name]` | Line properties: keys starting with `_` are private; show the rest in the cart from `item.properties` (the starter's `snippets/line-properties.liquid`). |
| `customer` (newsletter) | `contact[email]` | The page reloads with `?customer_posted=true`: show a thank-you when `form.posted_successfully?`. Give the form an `id` so the page scrolls back to it. |
| `contact` | `contact[email]` (required), `contact[name]`, `contact[phone]`, `contact[body]`; any other `contact[…]` field is sent too | Emailed to the store owner; `?contact_posted=true` and `form.posted_successfully?` as above. |
| `localization` | `language_code`, `return_to` | The language changes and the page reloads. |
| `storefront_password` | `password` | Unlocks the store and reloads. |

- Errors show in a `<p class="form__message form-message form-message--error" data-vd-form-msg role="alert">`
  that Vondera adds before the form's first field; style those classes.
- **Cart note**: a `<textarea name="note">` saved with `POST /cart/update.js` `{ "note": "…" }`; read it back
  as `cart.note`. Give the theme its own setting for it (the starter's `show_cart_note`); a theme without one
  can follow the merchant's switch, `shop.vondera.cart.notes`.

## Customer accounts

Ship `templates/customers/login`, `register`, `reset_password` and `account` (`.json` or `.liquid`) and
Vondera serves them at `/signin`, `/signup`, `/reset-password` and `/profile`. Without `customers/login` the
store keeps Vondera's own account pages. Ship all four or none.

- **`customer` exists only on these four templates.** Every other page is cached and shared, so `customer` is
  nil there: link to `routes.account_url` and never print a shopper's name in the header.
- Show account links and wishlist hearts only when `shop.customer_accounts_enabled`.
- `customers/login`: `{% form 'customer_login' %}` with `customer[email]` and `customer[password]`. Put the
  password-reset form in the same template, `{% form 'recover_customer_password' %}` with `email`, shown at
  `#recover` (CSS `:target` works); it reloads with `?recover_posted=true#recover`. Vondera shows a bot check
  before it posts.
- `customers/register`: `{% form 'create_customer' %}` with `customer[first_name]`, `customer[last_name]`,
  `customer[email]`, `customer[password]` (6+ characters), **`customer[phone]` (required: orders are found by
  it)** and `customer[accepts_marketing]`. A form without a phone field gets one, copied from the email field.
  New customers are signed in and sent to `/profile`.
- `customers/reset_password`: `{% form 'reset_customer_password' %}` with `customer[password]` and
  `customer[password_confirmation]`; the reset token is in the page URL.
- `customers/account`:
  - `customer.first_name`, `last_name`, `name`, `email`, `phone`, `orders_count`, `total_spent`.
  - `customer.orders` (latest 20): `name`, `created_at`, `total_price`, `fulfillment_status_label`,
    `financial_status_label`, `cancelled`, `line_items`, and `customer_url` (the order's page).
  - One address: `customer.default_address` (`address1`, `city`) or nil. Edit it with
    `{% form 'customer_address', address %}` (`address[address1]`, `address[address2]`, `address[city]`), where
    `address` is `customer.default_address | default: customer.new_address`; `form.address1` and `form.city` hold
    the saved values.
  - `customer.wishlist`: products with `id`, `title`, `url`, `image`, `price`.
  - Sign out: a link to `routes.account_logout_url`.

## Wishlist

On product cards (and anywhere else), add a heart for signed-in shoppers:

```liquid
{%- if shop.customer_accounts_enabled -%}
  <button type="button" class="card__wishlist" data-vd-wishlist data-product-id="{{ product.id }}"
    aria-pressed="false" aria-label="{{ 'products.wishlist_add' | t }}"
    data-label-add="{{ 'products.wishlist_add' | t }}" data-label-remove="{{ 'products.wishlist_remove' | t }}"
    hidden>{%- render 'icon', name: 'heart' -%}</button>
{%- endif -%}
```

Keep it `hidden` (and `[hidden] { display: none }` in your CSS): pages are shared, so Vondera shows it only to
signed-in shoppers, sets `aria-pressed`, fills the icon's `<svg>`, and updates `aria-label` (or the text of a
`[data-vd-wishlist-label]` child). On the account page, wrap each `customer.wishlist` item in an element with
`data-vd-wishlist-item`: it is removed when the shopper un-hearts it.

## The merchant's store settings: `shop.vondera`

- `shop.vondera.cart.notes`: the merchant's cart-note switch (true/false).
- `shop.vondera.cart.free_shipping_goal`: the free-delivery threshold in the store currency (not cents), or nil.
  For a progress bar: `settings.your_threshold | default: shop.vondera.cart.free_shipping_goal | times: 100`,
  then compare with `cart.total_price`.
- `shop.vondera.header_options`, `footer_options`, `mobile_navigation`, `announcement_options`: the merchant's
  options from Vondera's own builder, as raw objects. Your theme's own settings come first; read these only as
  defaults.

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
  `routes.product_recommendations_url` (the merchant's upsell picks come first).
- Elements with `data-vd-cart-count` show the cart's item count; Vondera keeps them current after cart changes.
- Vanilla JS, no build step. Load scripts with `defer`; no render-blocking scripts in `<head>`.

## Quality bar (what reviewers check)

- No `theme check` errors; warnings fixed or explained.
- English and Arabic, phone and desktop, empty store and full store, signed in and signed out.
- No scripts, styles or fonts from other hosts unless essential, and never tracking or ads. A script from another
  host is a review warning that needs a reason.
- `loading="lazy"` on images below the fold, `width`/`height` (or `image_url` with a width) to avoid layout shift,
  meaningful `alt` text.
- Accessible: keyboard navigation, visible focus, labels on form fields, enough contrast.
- Limits: 256 KB per Liquid/JSON file, 5 MB per asset, 1,000 files, 50 MB in all.

## When you're done

Run `vondera theme check` and report its result. If the developer runs `vondera theme dev`, tell them which pages to
look at in the preview (in both English and Arabic). Don't push or submit.
