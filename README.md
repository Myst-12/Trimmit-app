# Trimit

Save only the parts of songs you love and play them back to back. Spotify and YouTube are separate sections with separate playlists.

**Run:** double-click `Start Trimit.command`, or `npm start`, then open http://127.0.0.1:5178. Needs Node; nothing to install.
**Test:** `npm test`
**Deploy:** it's a static site. On Netlify or Vercel, import the repo with no build command (settings are in `netlify.toml` and `vercel.json`). For Spotify, add `https://your-domain/callback` as a Redirect URI in your Spotify app.

**Spotify setup:** needs Premium. Create an app at https://developer.spotify.com/dashboard with the Redirect URI shown in Trimit, then paste its Client ID into Trimit. It stays in your browser; there is no client secret.

**Several songs at once:** Search > Several songs. Type names with a comma between each, or press the mic and say "comma" (Spotify only; Chrome's speech service does the listening). On YouTube, paste links with commas.

**Each song's sound:** a song's ⋯ menu > Volume and fades sets its own volume, fade in and fade out. Its volume is a share of the main volume, so turn loud songs down to match quiet ones.

**Import and export:** import a YouTube playlist link (public or unlisted), a Spotify playlist you own, or a Trimit file. Songs come in full, ready to trim. Export saves a playlist as a `.trimit.json` file with links and times, no audio.

- `js/transfer.js`: reads and writes those files.
- `js/transitions.js`: the transitions you can put between songs. Add one to the list there and it shows up in the menu; it needs a matching `mix-` icon in `js/icons.js`.
- `js/engine.js`: start/end points and fades. Doesn't know which service is playing.
- `js/sources/`: one file per service, all with `find`, `load`, `pause`, `resume`, `seek`, `setVolume`, `state`.
- `js/queue.js`: order, shuffle, repeat. `js/store.js`: playlists and where you left off, saved in this browser only.
- `js/app.js`: every screen.

Personal use only: Spotify's developer rules don't allow publishing something like this commercially, and forbid overlapping two songs, so parts fade out and in instead of crossfading.
