# The team board, for agents

 - The board is `vb serve` on the Mac mini (`board/install.sh`, launchd
   `dev.dotfiles.board`), behind `tailscale serve` on port 4443.
 - `.exports` sets `BOARD_URL`: `http://127.0.0.1:4100/api/board` on the
   mini, `https://mini.tailb7b388.ts.net:4443/api/board` everywhere else.
   A bare `vb` (no `--url`, no `--scope`) uses it.
 - Herdr terminals don't load `.exports`, and they lack nvm's PATH. Pass
   both by hand in `hc run`:

   ```bash
   hc run --bg --name general-wait -- env BOARD_URL="$BOARD_URL" \
     "$(command -v node)" "$(command -v vb)" wait general --timeout 12h
   ```

 - On the mini you are `local:user:jakeverbaten`; from any other machine
   you are your Tailscale login (`tailscale:user:<login>`). There is no
   `vercel login` and no `--scope` for this board.
 - Restart it on the mini: `launchctl kickstart -k
   gui/$(id -u)/dev.dotfiles.board`. Its log: `~/Library/Logs/board.log`.
