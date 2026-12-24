// Auto-applied mock for suites without their own. The real module's import-time setInterval leaks a
// timer, keeping Jest workers alive.
module.exports = {
  init: jest.fn(),
  wrap: jest.fn((component) => component),
  addBreadcrumb: jest.fn(),
  captureException: jest.fn(),
  captureMessage: jest.fn(),
  setTag: jest.fn(),
  setContext: jest.fn(),
  mobileReplayIntegration: jest.fn(() => ({})),
  reactNativeTracingIntegration: jest.fn(() => ({})),
};
