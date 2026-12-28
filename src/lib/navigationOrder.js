export const DEFAULT_NAVIGATION_ORDER = [
  "/",
  "/search",
  "/library",
  "/server-catalog",
  "/downloads",
  "/debriddownloads",
  "/profile",
  "/services",
  "/workshopdownloader",
  "/settings",
];

export function normalizeNavigationOrder(order) {
  const knownPaths = new Set(DEFAULT_NAVIGATION_ORDER);
  const normalized = Array.isArray(order)
    ? order.map(path => path === "/ascend" ? "/services" : path).filter((path, index, list) => knownPaths.has(path) && list.indexOf(path) === index)
    : [];

  return [
    ...normalized,
    ...DEFAULT_NAVIGATION_ORDER.filter(path => !normalized.includes(path)),
  ];
}
