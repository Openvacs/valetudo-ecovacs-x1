---
title: Ecovacs
category: Installation
order: 12
---
# Ecovacs

This page covers rooting the **Ecovacs DEEBOT X1 Omni** (ModelID `ecovacs.1vxt52`, codename
`ZJ2102`, Horizon X3M SoC) for this fork. Before you start, check the
[supported robots](/pages/general/supported-robots/) page and be aware that **a factory reset
will be required** at some point during this process.

Other Ecovacs models are not covered here yet - the password algorithm below is shared across
known Ecovacs devices, but the UART pinout, debug-shell trigger and partition layout have only
been confirmed on the X1 Omni.

<div class="section-box">

## UART shell

### Requirements

- A 3.3V USB-TTL serial adapter (**do not use a 5V adapter** - it can damage the mainboard)
- Dupont jumper cables
- A Phillips screwdriver and plastic pry tools to open the robot
- A PC running Debian (or any Linux live USB/DVD) with `screen` or PuTTY, per
  [rooting essentials](/pages/general/rooting-essentials/)
- PowerShell 7+ (pwsh), to run the password-derivation script below. Windows PowerShell
  (`powershell.exe`) also works since the script only uses `[System.Security.Cryptography.SHA256]`
  and `[Convert]::ToBase64String`, both available since .NET 2.0.

#### High-level overview

Like most Ecovacs devices, the X1 Omni's firmware spawns a root login shell on its internal UART
header once it boots. There is no physical button or jumper to enable this - it is simply always
there, guarded only by a password. The hard part is reaching the header (it is on the mainboard,
under the top cover) and deriving that password, not bypassing any additional protection.

{% alert "warning" %}
Opening the robot and probing the mainboard **will void your warranty** and carries a real risk
of bricking the device if you short something while it's powered. Disconnect the main battery
connector before probing around with a multimeter, and only reconnect power once your wiring is
confirmed.
{% endalert %}

#### Phase 0: Preparation

{% alert "note" %}
A factory reset (Settings -> Robot Reset, or holding the robot's physical reset button) is good
practice before you start, so the password you derive below matches the device's current serial
and you have a clean baseline to compare against.
{% endalert %}

Write down the robot's **full serial number**, printed on a label underneath the dust bin
(format like `E05S00000E1FPBMC0000`). Only the **last 8 characters** are used by the password
algorithm, but keep the full value for reference.

#### Phase 1: Connecting to the Robot

Open the robot by removing the dust bin, side brush and the screws underneath, then carefully
unclip the top cover to expose the mainboard. Locate the UART header (4 pins: GND, TX, RX, and
usually an unused/VCC pin - **do not connect the VCC pin**, the adapter's own 3.3V rail is not
needed and is not consistently the same net as the board's).

Connect your USB-TTL adapter:

| Adapter pin | Robot UART pin |
|---|---|
| GND | GND |
| TX | RX |
| RX | TX |

Cross TX/RX as usual (the adapter's TX goes to the robot's RX, and vice versa). Leave VCC
disconnected - the robot is powered by its own battery/dock, not by the adapter.

#### Phase 2: Logging in

With the adapter plugged into your PC, open a serial terminal at **115200 baud, 8N1, no flow
control**:

```sh
screen /dev/ttyUSB0 115200
```

(On Windows, use PuTTY or `Microsoft.PowerShell.Serial`/`System.IO.Ports.SerialPort` against the
adapter's COM port at the same settings.)

Power on the robot (or let it boot normally). You'll see kernel boot output followed by a login
prompt:

```
deboot login:
```

Log in as `root`:

```
deboot login: root
Password:
```

Derive the password for your serial number using the script in this fork's `scripts/` directory
([`New-EcovacsRootPassword.ps1`](https://github.com/Openvacs/valetudo-ecovacs-x1/blob/ecovacs-x1-port/scripts/New-EcovacsRootPassword.ps1)):

```powershell
./scripts/New-EcovacsRootPassword.ps1 -Serial "<your full serial number>"
```

This prints a single Base64 password - paste it at the `Password:` prompt (most terminals support
pasting into a serial session; if yours doesn't, type it manually). A successful login looks
like:

```
login[xxx]: root login on 'ttyS0'
~ #
```

<details>
<summary>How the password is derived</summary>

Reverse-engineered by Dennis Giese / Braelynn Luedtke (DEF CON 32) for the Ecovacs device
family, and confirmed by this fork against a live X1 Omni over UART:

```
payload   = codename + sharedKey + last-8-of-serial + "\n"
hexDigest = SHA256(payload) as lowercase hex
password  = Base64( hexDigest + "-\n" )
```

- `sharedKey` is hardcoded and identical across known Ecovacs models:
  `d4:3d:7e:fa:12:5d:C8:02:8F:0A:E2:F5`
- `codename` is a model-specific firmware/project identifier. For the X1 Omni it is
  `zj2102-x3-t10` (this is the script's default). For other Ecovacs models it will differ -
  run the script with `-TryAllKnownCodenames` to print candidates for a short list of known and
  previously-considered values.

If you root a different Ecovacs model and find its working codename, please open a PR against
`$KnownCodenames` in the script so future users don't have to brute-force it again.

</details>

#### Phase 3: Persistence and Valetudo

Once you have root over UART, see [`ECOVACS-FORK.md`](https://github.com/Openvacs/valetudo-ecovacs-x1/blob/ecovacs-x1-port/ECOVACS-FORK.md#deploying-to-the-robot)
in this fork for:

- setting up SSH (dropbear) so you don't need the UART cable for every session,
- transferring and running the self-built Valetudo binary from `/data/valetudo`,
- and the boot-hook supervisor that keeps it running across reboots.

{% alert "important" %}
`/data` on the X1 Omni is small (~149 MiB). Back up the stock binary by renaming it
(`mv`, not `cp` - there isn't room for both) rather than copying it, and keep
`/usr/local/bin/valetudo` (the baked, flashed copy) untouched as your rollback path:
removing `/data/valetudo` and rebooting returns you to stock.
{% endalert %}

</div>
