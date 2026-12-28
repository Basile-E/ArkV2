// Local emulators and user-owned game files are available without a server.
const local = Object.freeze({
  allowed: true,
  loading: false,
  error: null,
  signedIn: false,
  retry: () => {},
});
export default function useRetroAccess() {
  return local;
}
