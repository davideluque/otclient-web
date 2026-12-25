# Where to host the game (Denmark + Spain)

[hosting.md](hosting.md) explains **how** to install the client next to a Canary server on a Linux machine. This page explains **where** to put it and why, for two players: one in Denmark and one in Spain. The goal is the lowest lag at no cost.

Status on 2026-12-23: the research is done and the region and machine type are **not yet confirmed**. The latency figures below are **estimates**. Replace them with measurements as you take them (see [Measure the real lag](#measure-the-real-lag)), and date every change. Tracking issue: #708.

## Decision so far

- **Start with the Oracle account the owner already has.** The owner believes its home region is **Stockholm** (`eu-stockholm-1`). This is from memory and has not been checked in the console.
- Stockholm is very good for Denmark and acceptable for Spain (estimated 45–65 ms). Tibia 7.6 moves one tile at a time, so that should be playable.
- Frankfurt or Paris would be fairer to both players. Free machines run only in the home region, and the home region cannot be changed, so that would need a different account. Oracle allows one free account per person (see [Sources](#sources)). Move only if playing from Stockholm feels bad.
- **Everything runs on one machine**: nginx, the static client, the WebSocket proxy, the OT server and MariaDB. Splitting them adds network time to every step.
- **The game is now Canary** (25 December 2026). Its containers run on Arm, so [The catch](#the-catch-arm-or-1-gb) below is about the older 7.6 server only. In a test with 20 players Canary used about 1.6 GB of memory and little processor time, so the 1 GB machine is still too small.
- **Not decided:** the machine type.

## Latency by location (estimates)

> **These are estimates from distance, not measurements.** They assume fibre at roughly 200 km per millisecond, with real routes 1.5–2× longer than a straight line. Replace each cell with a measured value and its date.

| Location | Denmark round trip | Spain round trip | Notes |
|---|---|---|---|
| Frankfurt or Paris | ~15–30 ms | ~25–35 ms | Fair for both |
| Amsterdam | ~15–25 ms | ~30–40 ms | Also good |
| Madrid | ~45–55 ms | ~5–15 ms | Best for Spain only |
| **Stockholm** (owner's account, to confirm) | ~10–20 ms | ~45–65 ms | Best for Denmark, acceptable for Spain |
| The owner's own computer in Denmark | ~0–5 ms | ~45–60 ms | Must stay on. The friend needs a private network (such as Tailscale) or an open port |
| US East | ~90–130 ms | ~90–130 ms | Makes sense only with players in Latin America |

An earlier search (June 2026) recommended US East because the group then included players in Latin America. For Denmark and Spain only, that is the wrong choice. If that group plays again, Europe gives them roughly 180–220 ms (also an estimate).

## Free options

Checked 2026-12-23. Oracle facts were checked against Oracle's own pages. The Google Cloud and Hetzner rows come from #708 and were not checked again.

| Option | Free in Europe? | Limits |
|---|---|---|
| **Oracle Always Free** | **Yes**, but only in the account's home region | Ampere A1 (Arm): 1,500 OCPU hours and 9,000 GB hours a month, which is 2 OCPU and 12 GB running all month. AMD `VM.Standard.E2.1.Micro`: up to two, each 1/8 OCPU and 1 GB. 200 GB block storage in total. 10 TB outgoing traffic a month |
| Google Cloud free tier | **No.** The free `e2-micro` runs only in Oregon, Iowa and South Carolina | 30 GB disk, 1 GB outgoing traffic a month |
| The owner's computer | Yes | Must stay on; see the table above |
| Hetzner (paid fallback) | No | About €4–5 a month in June 2026; check again. Normal x86 processor, no capacity problems |

The owner remembers Google Cloud doing best in an earlier search. No record of it was found. If it relied on Google's trial credit for new customers, that credit runs out. If you find that research, add it here.

### Oracle rules that matter

- **Home region only.** "You must create the Always Free compute instances in your home region." The home region is chosen at sign-up, and Oracle says you cannot change it. Free accounts can subscribe to only one region.
- **One free account per person.** Oracle's FAQ says creating more than one is prohibited. A second account in Frankfurt or Paris would have to belong to someone else, the friend for example, or be a paid account.
- **The Arm allowance was halved in 2026**, from 4 OCPU and 24 GB to 2 OCPU and 12 GB. Older guides are out of date. Reports disagree on the effective date (June or August 2026). Users report that Arm instances above the new limit were disabled. Oracle's FAQ says such instances are disabled and then deleted after 30 days unless the account is upgraded.
- **Idle reclaim.** Oracle may reclaim a free instance if, over 7 days, 95th-percentile CPU is below 20%, network use is below 20%, and on A1 shapes memory use is below 20%. A two-player game may look idle, so keep backups off the machine.
- **Capacity.** "Out of host capacity" means no free shapes are available in the home region at the moment. Try another availability domain or try again later.
- **Two firewalls.** Traffic must be allowed in the VCN security list and in the instance's own firewall (iptables or firewalld).
- **Upgrading to Pay As You Go** keeps the Always Free resources free and charges only for usage above them. It cannot be undone.

### The existing Oracle machine

The Oracle machine the development agents run on reported these values on 2026-12-23: `aarch64` (Ampere A1), 4 CPUs, 23 GiB memory, and a 45 GB disk that is 93% full. This matches the old free maximum of 4 OCPU and 24 GB, which is **twice the current free allowance**. Since it is still running, the account has probably been upgraded to Pay As You Go, and the extra 2 OCPU and 12 GB may be billed. Alternatively, Oracle has not yet enforced the limit on it. **The owner must check the account type and the billing page.** The region was not checked; cloud metadata was not queried.

## The catch: Arm or 1 GB

This section is about the 7.6 server, checked on 2026-12-23. Canary runs on Arm without emulation.

### The game server does not run natively on Arm today

The Jamera server image on `master` of the server repository is amd64 only. `docker/docker-compose.yml` sets `platform: linux/amd64`, and on Arm hosts it runs under qemu emulation. A source check (read-only, 2026-12-23) found:

- **The x86 code is not the blocker.** The only x86 assembly (`exception.cpp`) is compiled only on Windows, and the Linux register dump is inside `__EXCEPTION_TRACER__`, which is defined only with `__USE_MINIDUMP__`. Nothing else uses x86 intrinsics or `-march` flags.
- **The blocker is the old toolchain.** The compose file records that the 2017 autoconf build on Ubuntu 18.04 fails to link on aarch64 (`adrp` relocation truncated in `items.o`, regardless of GCC 7 or 8, `-fPIC` or `-O` level).
- **A native build exists in draft.** Server PR [#103](https://github.com/santi1584/jameraServer76/pull/103) ("build: run the game natively on amd64 and arm64 Ubuntu 24.04", tracking [#72](https://github.com/santi1584/jameraServer76/issues/72)) builds on Ubuntu 24.04 with GCC 13. It reports that a native arm64 image linked and passed 89/89 game tests on the shipped map, plus ASan/UBSan. The PR says to land #101, #109 and #110 first, and its release and sanitizer results on amd64 are still required. It is a draft and is not merged.

Emulation costs:

- **CPU time.** qemu translates every instruction. That shows up as server turnaround in the latency breakdown, even on a fast network.
- **Fragility.** The qemu handler is registered at boot. On the existing machine it disappeared on 2026-08-12, and the game container crash-looped with `exec format error` until the handler was reinstalled with `docker run --privileged --rm tonistiigi/binfmt --install amd64`. A hosted server needs that step after every reboot, for example in a systemd unit.

### The AMD micro is x86 but has 1 GB

The server repository's `AGENTS.md` says the full world needs **about 2.6 GiB per server**. That is more than the micro's 1 GB on its own, before MariaDB, nginx and the proxy. Swap on a 1/8 OCPU machine would make lag worse. **The AMD micro is not realistic for the full map.** It would work only with a much smaller map. Measure that before relying on it.

### Options

| Option | Cost | Work | Risk |
|---|---|---|---|
| **A. A1 Arm + native build** (land server #103 and its prerequisites) | Free within 2 OCPU / 12 GB | Review and merge the server PRs, then rebuild on the host | Draft PR; amd64 results still required |
| **B. A1 Arm + amd64 emulation** (today's image) | Free within 2 OCPU / 12 GB | None now | CPU cost under load; handler lost on reboot |
| C. AMD micro (x86, 1 GB) | Free | Smaller map or heavy tuning | Full world does not fit |
| D. Paid x86 VPS (Hetzner, Frankfurt or Nuremberg) | About €4–5 a month | Ordinary Docker install | Not free; fairer location for Spain |

**Recommendation:** A. Until it lands, B is acceptable for a test, provided the qemu handler is installed at boot and the measurements below show server turnaround staying low with two players fighting.

## Measure the real lag

### 1. Network round trip, before deploying

From Denmark and from Spain, on the connection you play on, in the evening, several times:

```sh
ping -c 20 <server address>     # if ICMP is allowed in the security list
mtr -rwc 50 <server address>    # shows where along the route the time goes
```

To compare regions without an account there, use public per-region test endpoints, or a speed-test server in that city. Note the tool and the date next to each number.

### 2. In the game, with the latency breakdown

The playtest tooling from #679 splits each step's delay by hop ([playtest.md](playtest.md#latency-breakdown-which-hop-costs-the-lag)).

- **LG TV against the hosted site:** package the TV app for the site (`TV_ORIGIN=https://<site> npm run tv:package && npm run tv:install`, see [tv/README.md](tv/README.md#play-without-the-mac)). Then launch with `TV_ORIGIN=https://<site> npm run tv:launch -- --live --playtest --metrics`. On the Mac's own server, `npm run tv:play -- --playtest --metrics` gives a local baseline.
- **Phone or desktop browser:** open `https://<site>/jamera.html?playtest=1&metrics=1`.
- Walk for a few minutes, including single steps from standing still, then fight together.
- The hosted proxy saves results only when `PLAYTEST_FILE` is set in `/etc/otclient/proxy.env`. Copy `/var/lib/otclient/playtest.jsonl` to a checkout and run `npm run playtest:report -- <file>`.

How to read it when the proxy runs on the server:

| Row | What it is for a hosted game |
|---|---|
| TV ↔ proxy RTT | The player's internet round trip to the server. This is the location cost |
| proxy ↔ server | Game server turnaround on the same machine. Emulation cost shows up here |
| step confirm | What the player feels when taking a step |

Read the proxy ↔ server row with care. Issue #689 shows that it is inflated by packets the server never answers, even at the median. Until #689 is fixed, use **step confirm minus RTT** as the server-side figure, and ignore a "biggest contributor" verdict that names the server turnaround.

Record for each player: date, time, connection (Wi-Fi or cable), and p50/p90 for RTT and step confirm. Add them to the latency table above.

## Steps for the owner

1. **Confirm the home region** in the top bar of the Oracle console. Write it here.
2. **Check the account type and billing** (Always Free or Pay As You Go) and whether the 4 OCPU / 24 GB machine is being charged or flagged. Resize it to 2 OCPU / 12 GB or less if it must stay free.
3. **Find the machine type** on any candidate machine: `uname -m` (`aarch64` = Arm, `x86_64` = AMD), `nproc`, `free -h`, `df -h`. Write only those facts here, never addresses or keys. Free disk space first: the existing machine has about 3 GB free.
4. For the 7.6 server only: **choose between options A and B**. Canary needs neither.
5. **Measure the network round trip** from Denmark and Spain (step 1 above). Compare Stockholm with Frankfurt and Paris.
6. **Install** with [hosting.md](hosting.md), after the checklist below.
7. **Play together for 30 minutes** with `--playtest --metrics` (step 2 above). Record each player's numbers here.
8. **Decide**: stay in Stockholm, or move, and write the reason and date here.

## Before a friend connects

- Test accounts of the game server get new, long passwords, or go. The 7.6 server also ships with known database passwords and the account `1` / `1`.
- [hosting.md](hosting.md#settings) shows how to let in only some home addresses. These change from time to time. Choose between such a list and open access with a strong password.
- Only 443 and 80 (for the certificate) are public. The game, the database and the proxy stay on 127.0.0.1.
- Check the certificate on the LG TV first. It may not trust Let's Encrypt (see [Play without the Mac](tv/README.md#play-without-the-mac)).
- Set up a daily database backup that is copied off the machine, and restore it once to prove it works.
- Never put real addresses, passwords or keys in this public repository.

## Sources

Checked 2026-12-23.

- Oracle, Always Free resources: <https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm>
- Oracle, regions and region identifiers: <https://docs.oracle.com/en-us/iaas/Content/General/Concepts/regions.htm>
- Oracle, managing regions ("Can I change my home region?" "No."): <https://docs.oracle.com/en-us/iaas/Content/Identity/regions/managingregions.htm>
- Oracle Cloud Free Tier FAQ (one account per person, capacity errors, over-limit A1 instances, Pay As You Go): <https://www.oracle.com/cloud/free/faq/>
- InfoQ on the 2026 A1 cut: <https://infoq.com/news/2026/07/oracle-cloud-free-tier-limits/>
- Google Cloud free features (from #708, not checked again): <https://docs.cloud.google.com/free/docs/free-cloud-features>
- Server repository: `docker/docker-compose.yml`, `docker/Dockerfile` and `AGENTS.md` on `master`; draft PR [#103](https://github.com/santi1584/jameraServer76/pull/103)
- This repository: [hosting.md](hosting.md), [playtest.md](playtest.md), [tv/README.md](tv/README.md), #679, #689, #708
