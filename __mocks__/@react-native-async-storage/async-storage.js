// Root-level Jest mock for async-storage, auto-applied (like the Sentry mock).
//
// v3's `./jest` in-memory store uses plain functions. Suites need jest.fn() to assert calls and
// inject failures, so wrap its methods and keep official behavior.
const actual = jest.requireActual('@react-native-async-storage/async-storage/jest');

const store = actual.default;
const legacy = Object.fromEntries(Object.keys(store).map((method) => [method, jest.fn(store[method])]));

module.exports = {
  __esModule: true,
  default: legacy,
  createAsyncStorage: actual.createAsyncStorage,
  clearAllMockStorages: actual.clearAllMockStorages,
};
