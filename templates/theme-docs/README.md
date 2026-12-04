# {{THEME_NAME}}

A Liquid theme for [Vondera](https://vondera.app) stores, started from Vondera's starter theme with the
[Vondera CLI](https://github.com/Vondera/Vondera-Dev-CLI). It uses Shopify's Online Store 2.0 layout and
renders on Vondera's Liquid engine.

> Working with an AI assistant? Point it at [AI_INSTRUCTIONS.md](AI_INSTRUCTIONS.md) first.
> `AGENTS.md` and `CLAUDE.md` already do, for tools that read them.

## Daily loop

```bash
vondera login                                   # once
vondera theme dev                               # syncs every save to your Test Flight store, prints a preview link
vondera theme check                             # the same report Vondera's reviewers see
vondera theme push --create --name "{{THEME_NAME}}"   # first time: creates the theme, uploads version 1 as a draft
vondera theme push --notes "What changed"       # later: a new draft version (and the listing, when it changed)
vondera theme submit --notes "First release"    # sends the newest version to review
```

Other commands: `theme preview` (a fresh 2-hour preview link), `theme pull [version]`, `theme package` (a zip for
the portal), `theme list`, `theme open`, `theme categories`. `vondera help theme` explains each one.

Creating themes, uploading versions and previewing need an approved developer account; `theme check` works for
everyone.

## What Vondera adds

Your theme gets these from the merchant's store settings, with no code of its own: SEO and share tags,
quantity offers, kits, personalization, reviews, "notify me", wishlist hearts, a currency picker and pixels.
The starter also shows how to use what Vondera handles for you: newsletter and contact forms, customer account
pages (`templates/customers/`), line properties and cart notes. [AI_INSTRUCTIONS.md](AI_INSTRUCTIONS.md) lists
each one, with the markup and classes to style.

## vondera.theme.json

```json
{
  "theme_id": "aurora",
  "store_id": "<your Test Flight store id>",
  "listing": {
    "description": "What merchants read in the theme library.",
    "thumbnail": "listing/thumbnail.png",
    "screenshots": ["listing/home.png", "listing/product.png"],
    "categories": ["fashion"]
  }
}
```

- `theme_id`: set by `theme push --create`, or by hand. `--theme` overrides it.
- `store_id`: the Test Flight store `theme dev` and `theme preview` use (`vondera stores` lists yours). `--store` overrides it.
- `listing` (optional): sent by `theme push` when it changed. Images are https URLs or local .png/.jpg/.webp/.gif
  files of up to 2 MB; keep them in `listing/`, outside the theme folders. Thumbnail 3:2, at least 1200×800;
  up to 10 screenshots; up to 3 categories from `vondera theme categories`. Fields you leave out keep their current
  value, so you can also edit the listing in the Developers Portal. There is no demo store link: merchants preview
  the theme live on their own store.

## Folders

Only these folders are theme source; everything else here (this README, `listing/`, `node_modules/`) is never uploaded.

| Folder | What goes there |
| --- | --- |
| `layout/` | `theme.liquid` wraps every page (`password.liquid` the password page). |
| `templates/` | JSON templates: which sections a page type shows (`index`, `product`, `collection`, `cart`, …). |
| `sections/` | Sections merchants add, remove and set up, each with a `{% schema %}`. `header-group.json` and `footer-group.json` are section groups. |
| `snippets/` | Partials for `{% render %}`. |
| `assets/` | CSS, JS, images and fonts (`{{ 'file' \| asset_url }}`). |
| `config/` | `settings_schema.json` (theme settings) and `settings_data.json` (their values). |
| `locales/` | Translations: `en.default.json` and `ar.json`. |

Required files: `layout/theme.liquid`, `templates/index.json`, `templates/product.json`,
`config/settings_schema.json` and a default locale. Limits: 1,000 files, 50 MB in all, 256 KB per Liquid or JSON
file, 5 MB per asset.

## Before you submit

- `vondera theme check` shows no errors; fix warnings or explain them in the submit notes.
- Works in English and Arabic (right-to-left), on phones and desktops, in an empty store and a full one,
  signed in and signed out.
- No scripts or styles from other hosts unless essential; no tracking or ads.
- Images below the fold lazy-load; scripts load with `defer`.
- Only your own code and assets, or ones you're licensed to sell. Copies of other themes are rejected.

## Learn more

- Themes guide: the Themes page of the Vondera Developers Portal docs.
- CLI reference: `vondera help theme`.
