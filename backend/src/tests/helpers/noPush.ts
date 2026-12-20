// Import right after "dotenv/config" in tests that go through routes which notify real people
// (e.g. "new leave request" to the office): with no VAPID keys the notifications module never
// sends a phone push. The in-app rows a test causes are removed by the test itself.
process.env.VAPID_PUBLIC_KEY = ""; // empty, not deleted: a later dotenv load never overrides a set value
process.env.VAPID_PRIVATE_KEY = "";
export {};
