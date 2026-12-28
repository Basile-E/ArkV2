// Service catalogue for the ArkV2 installation. A placeholder is not an entitlement:
// it stays unavailable until a real self-hosted implementation is connected.
export const ARK_SERVICES = Object.freeze([
  { id: "organization", state: "available", icon: "library" },
  { id: "serverCatalog", state: "available", icon: "server" },
  { id: "cloudSaves", state: "planned", icon: "cloud" },
  { id: "achievements", state: "planned", icon: "trophy" },
  { id: "librarySync", state: "planned", icon: "refresh" },
  { id: "remoteDownloads", state: "planned", icon: "smartphone" },
  { id: "social", state: "planned", icon: "users" },
  { id: "reviews", state: "planned", icon: "message" },
  { id: "mods", state: "planned", icon: "puzzle" },
  { id: "trainers", state: "planned", icon: "zap" },
]);
export const servicePath = id =>
  id ? `/services?service=${encodeURIComponent(id)}` : "/services";
