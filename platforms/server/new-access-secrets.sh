#!/usr/bin/env bash
# Prints an nginx file with two fresh random secrets for the site's password
# gate (nginx-site.conf.example). otclient.sh stores it once in
# /etc/nginx/otclient/access.conf, readable by root only. To lock everybody out,
# write it again (docs/hosting.md).
#
# The cookie value proves that a browser already gave the password. The TV
# secret goes in the TV app's /enter/<secret> address. They differ so that a
# leaked TV address never reveals the cookie, and either can be replaced alone.
set -euo pipefail
# 128 bits each: unguessable, and short enough for nginx's default map_hash_bucket_size.
cookie="$(openssl rand -hex 16)"
tv="$(openssl rand -hex 16)"
cat <<CONF
# Secrets. Never commit or share this file.
# "off" disables the password prompt for a browser holding the cookie.
map \$cookie_otclient_gate \$otclient_realm {
    default "OTClient";
    "$cookie" off;
}
# Sent only to browsers that do not hold the cookie yet.
map \$otclient_realm \$otclient_set_cookie {
    default "otclient_gate=$cookie; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax";
    off "";
}
map \$uri \$otclient_enter_cookie {
    default "";
    "/enter/$tv" "otclient_gate=$cookie; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax";
}
CONF
