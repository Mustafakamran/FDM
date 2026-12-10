import "@testing-library/jest-dom/vitest";

// jsdom has no ResizeObserver; BrowsePane's list virtualization uses one to
// track the scroll container's height. A no-op stub is enough for tests.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

// Nor IntersectionObserver (the React Bits effects pause when off-screen).
if (typeof globalThis.IntersectionObserver === "undefined") {
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
}
