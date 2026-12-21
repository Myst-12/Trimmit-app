#!/bin/zsh -l
# Double-click to run Trimit. Close the window to stop it.
cd "${0:A:h}"
(sleep 1; open "http://127.0.0.1:5178") &
node serve.mjs
