# Inline SVG attachment renderer (Buzz plugin)

Draws attached `.svg` files inline in Buzz messages (and as a thumbnail in the composer) instead of a generic file card. Click one to open a larger view with light, dark and transparent backdrops.

Safety: the SVG is fetched (max 5 MB), checked to be an `<svg>` document, and shown through an `<img>` from a blob URL, so it runs no scripts and loads nothing external. Anything that fails falls back to the normal file card.

Install: Settings → Plugins → Manage plugins → Add → Browse, and pick this folder.
