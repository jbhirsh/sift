// On device, touch timestamps and performance.now() share a clock, and Sift judges presses by
// comparing them. Testing Library uses Date.now(), so performance.now() reads it too, even under
// fake timers. Holds for every test file.
performance.now = () => Date.now();
