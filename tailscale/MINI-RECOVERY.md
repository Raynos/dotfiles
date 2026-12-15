# Mini recovery notes

## Symptom: the mini is on but unreachable

The mini has FileVault on and `autorestart 1`. After a power cut it starts up
and waits at the FileVault unlock screen. Tailscale isn't running there. The
only thing running is an SSH server on the LAN that accepts a password only.

What you see: Tailscale says `mini` is offline, `ssh mini` times out, and on
the LAN every SSH key is rejected.

## Unlock it (from the home LAN)

1. Find it: `dns-sd -G v4 Jakes-Mac-Mini.local`. The unlock screen used .3
   and the running mini used .2.
2. `ssh jakeverbaten@<ip>` and type the mini's password. It prints
   "System successfully unlocked", then the connection hangs. Close it.
3. About 40s later key SSH and Tailscale are back (`ssh mini`). tailscaled is
   a root LaunchDaemon (`homebrew.mxcl.tailscale`), so nobody needs to log in.

For planned reboots: `sudo fdesetup authrestart` skips the unlock screen.

Screen Sharing is enabled (`open vnc://mini`).

## History

- 2026-12-07 ~13:00: power cut. Stuck at the unlock screen.
- 2026-12-12 04:31: second power cut. Still stuck.
- 2026-12-15: unlocked over LAN SSH.

## Plan: unlock it from anywhere over Tailscale (not done yet)

- [ ] Pick a relay: an always-on device at home that comes back by itself after
      a power cut, with no unlock or login, and runs Tailscale as a subnet
      router for 192.168.100.0/24. A Raspberry Pi on Ethernet or a router
      that runs Tailscale is best. Apple TV is unproven: it isn't known
      whether Tailscale comes back after a power cut.
- [ ] Give the mini a fixed address in the router (DHCP reservation) for
      both its unlock-screen and running interfaces.
- [ ] Turn off Tailscale key expiry for `mini` and the relay. Mini expires
      2027-05-13.
- [ ] Optional: a small UPS (battery backup).
- [ ] Test: pull power on the router, mini and relay together. Then unlock the
      mini from a phone over Tailscale alone.
