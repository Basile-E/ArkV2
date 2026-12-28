# ArkV2 identity

The original ArkV2 icon is a geometric A/arch with a vessel-like bridge in mint and cyan on a dark navy tile. The design source is [ark-icon.svg](ark-icon.svg).

The application must use its bundled brand, not a remote logo or a previous Ascendara logo cached in localStorage. The PNG is shared by the renderer, tray and packaged resources. The ICNS and ICO are the native application icons.

To update the artwork, edit the SVG; export a transparent 512 × 512 PNG to `src/public/icon.png` and copy it to `electron/replay/logo.png`. Export a 1024 × 1024 PNG to create the multi-resolution `branding/ark-icon.icns` and `branding/ark-icon.ico` (16–256 px). Bump the matching brand query in the hook and HTML whenever the PNG changes; commit the generated files together. No artwork tools are required for normal builds.

The upstream assets under `readme/logo` and native-helper sources are retained for attribution and historical context; they are not the desktop app's identity.
