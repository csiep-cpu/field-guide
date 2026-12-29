# field guide

Every spot you've read about (Eater, The Infatuation, Reddit, Instagram, Beli, friends, Google Maps lists), on one map, tagged with **why** it's there.

Plain HTML + JS, no build step. Data stays in the browser (localStorage); back it up from the ··· menu.

- **import**: paste a link or text. Claude (`claude-opus-5-5`, your own API key, stored only in your browser) pulls out the places; each one is matched to a real map point via Photon / OpenStreetMap (free); you review, then save. Places you already have get the new source added instead of a duplicate.
- **+ add**: search one place by name.
- **google maps saves**: Google Takeout `Saved/*.csv` lists and `Saved Places.json`.
- **send to google maps**: one place opens in the Google Maps app; a whole city/filter downloads as `.kml` for Google My Maps.
- Map: MapLibre + OpenFreeMap (free, no key).

Run locally: `python3 -m http.server 8766` then open http://localhost:8766
