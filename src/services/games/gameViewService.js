// View tracking and public counters are not collected in ArkV2.
export default {
  getCount: () => null,
  subscribe: () => () => {},
  observe: () => () => {},
  loadCounts: async () => {},
};
