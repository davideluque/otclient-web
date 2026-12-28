# Security

How the page, its server part and this repository are protected, and what the last check looked at. To run a site safely, follow the [safety list](hosting.md#safety-list).

**Found something?** Please don't open a public issue. Use [Report a vulnerability](https://github.com/davideluque/otclient-web/security/advisories/new): only the owner sees it.

## How a site is protected

| Part | Protection |
|---|---|
| The website | One password in front of everything, checked by nginx, over https only. Only the icon, the certificate renewal and the TV app's secret address are open without it. |
| The cookie after the password | Random, not readable by scripts, sent only over https. [New keys](hosting.md#change-the-password) lock out every browser at once. |
| The proxy between browser and game | It connects to one game server that the owner has set. A browser cannot choose another address or port. It accepts connections from its own site only, with limits for the number of connections, their size and their time. |
| The proxy on the server | Its own user without rights, a read-only system, and no way to other machines. |
| The game server, the accounts and the database | Set up so that only the same machine reaches them, never the internet. The [safety list](hosting.md#safety-list) says how to check it. |
| Making an account | Behind the website's password and off until the owner opens it. |
| Game passwords | The web version never saves them. The TV version saves one only if the player asks for it, and says that it is readable on that TV. |
| What other players write | Chat, names, letters and books are shown as plain text, never as part of the page. |
| Installing and updating | The package's checksum is compared before anything changes. If a step fails, the old version comes back. |
| The package | A check refuses keys, passwords, notes and game files that do not belong in it. |
| This repository | A pull request from outside runs with reading rights and without secrets. Checks for known holes in dependencies run on every pull request and once a day. |

The game's own login encryption uses a key that is public in every Open Tibia client. It protects nothing by itself, so the page needs https outside your own computer.

## The check of 28 December 2026

The code was read once, from two sides: what can somebody do without the website's password, and what can a player do who has it but wants more than their own account?

**Read:** the proxy, the nginx examples, the installer and the update, making an account from the page, everything the page puts on the screen or saves in the browser, addresses with extra parameters, the TV app and its scripts, the content of a finished package, the workflows on GitHub, the history of this repository and the dependencies.

**Result:** no critical problem. Critical means: getting in without the password, reading or changing somebody else's account, character or files, running something on the server, or a secret in the open. No known hole in the dependencies that run on a live site.

**Not part of it:** a finished server with its firewall, the game server itself, and attacks for real. The code was read, not attacked.

Smaller improvements are described in the pull requests that make them.
