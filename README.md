# mug-control
Got this cool self heating mug but the app sucks 

A one-page app that controls a VSITOO S6 Plus mug over Bluetooth. No account and no server: `index.html` is the whole app.

Bluetooth in a web page needs Bluefy on iPhone, or Chrome or Edge on Android and computers. On a phone the page has to be opened from an https address.

`node test/test.js` runs it against a simulated mug (needs Playwright).

## Protocol

Service `a3000000-0000-0000-0000-000000000000`, commands to `a3010000-…`, replies from `a3020000-…`.

| Command | Bytes |
|---|---|
| Version, status | `02`, `03` |
| Target temperature | `04` whole °C, hundredths |
| Auto Sleep | `05` hours (2 or 4) |
| Heating off, on | `06 00`, `06 01` |
| Night light | `07` R G B, `01` on or `00` off |
| Music mode | `09 00` to `09 05`, off is `09 16` |
| Heating light, charging light | `0B`, `0C`, then `00` or `01` |
| AI-Heat off, on, time left | `17 00`, `17 01`, `20` |

Status reply: `03`, unused, flags (1 heating, 4 and 8 empty, 16 charging), temperature (2 bytes), target (2), Auto Sleep hours, R, G, B, music mode, battery %, unused, sensor mV (2), battery mV (2), heating light, charging light, night light.

Worked out from [logix727/amug](https://github.com/logix727/amug), which was tested on a real S6 Plus, and [poypoy71140/tasse-vsitoo](https://github.com/poypoy71140/tasse-vsitoo), decoded from the official app's traffic.
