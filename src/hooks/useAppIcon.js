// One bundled brand, available before React mounts and without network access.
// Never restore a remote Ascendara logo from the previous release's cache.
export const APP_ICON = "icon.png?brand=ark-v1";

export function useAppIcon() {
  return APP_ICON;
}
